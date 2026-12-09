//! The engine running: one thread renders, one feeds the output, and everything that
//! happens is said in a line.
//!
//! The thread that calls [`run`] renders ([`Feeder`]) and looks at the state folder
//! ([`StateFolder`]) every few seconds; a second thread moves the audio to the output
//! ([`Pump`]). Between them is the ring: about half a second rendered ahead, which is the
//! time the rendering side may be held up (a file that opens slowly, a day log being read)
//! before anyone hears it. A third thread writes what goes on air and what left it to the
//! journal ([`Journal`]), when the engine is given a folder for it.

use std::{
    io::{self, Write},
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

use crate::{
    ENGINE_VERSION,
    clock::{Clock, SystemClock},
    feeder::{Feeder, Note, Settings, Stats},
    journal::{Journal, Limits},
    output::{CommandOutput, NullOutput, Output, Progress, Pump},
    player::{self, Player},
    render::BLOCK,
    ring::ring,
    source::DiskLibrary,
    state::{Change, StateFolder},
    timing::{FRAMES_PER_MS, FrameTime},
};

/// Where the audio goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sink {
    /// Nowhere, at the pace of the machine's clock.
    Null,
    /// Into this command's standard input, see [`CommandOutput`].
    Command(String),
}

/// What [`run`] needs to know.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Live {
    /// The folder the agent writes the day logs, bulletins and emergency list to.
    pub state: PathBuf,
    /// The folder of audio files, named by their SHA-256.
    pub media: PathBuf,
    pub sink: Sink,
    /// The folder what goes on air and what left it is written to, for the agent to
    /// report. `None`: nothing is written down.
    pub journal: Option<PathBuf>,
    /// Frames between the output taking a frame and the ear. `None`: what the output says.
    pub latency: Option<u64>,
    /// Frames rendered ahead of the output.
    pub buffer: usize,
    /// Chunks of silence the output is given to find its pace before the first block.
    pub settle: u64,
    /// Stop by itself after this many nanoseconds. `None`: run until told to stop.
    pub run_for_ns: Option<u64>,
    /// How long the output side gets to end when the engine stops. An output command
    /// gets two seconds of it to play out; one that takes nothing any more is left behind.
    pub let_go_ns: u64,
}

impl Live {
    /// Half a second rendered ahead.
    pub const BUFFER: usize = 24_000;

    #[must_use]
    pub fn new(state: impl Into<PathBuf>, media: impl Into<PathBuf>, sink: Sink) -> Self {
        Self {
            state: state.into(),
            media: media.into(),
            sink,
            journal: None,
            latency: None,
            buffer: Self::BUFFER,
            settle: Settings::default().settle,
            run_for_ns: None,
            let_go_ns: 5_000_000_000,
        }
    }
}

/// The state folder is looked at this often.
const LOOK_EVERY_NS: u64 = 5_000_000_000;

/// With the ring full, the rendering side sleeps this long before it looks again.
const IDLE_NS: u64 = 5_000_000;

/// Runs the engine until `stop` is set (or [`Live::run_for_ns`] has passed), writing a
/// line to `out` for everything that happens. A line that cannot be written is dropped:
/// the engine does not stop playing because nobody reads its report.
///
/// An error means the engine could not start its second thread, lost it, or could not
/// get it to end.
pub fn run(live: &Live, stop: &AtomicBool, out: &mut dyn Write) -> io::Result<Stats> {
    let clock = Arc::new(SystemClock::new());
    let for_output: Arc<dyn Clock> = Arc::clone(&clock) as Arc<dyn Clock>;
    let output: Box<dyn Output> = match &live.sink {
        Sink::Null => Box::new(NullOutput::new(for_output)),
        Sink::Command(command) => Box::new(CommandOutput::new(command.clone(), for_output)),
    };
    let latency = live.latency.unwrap_or_else(|| output.latency());
    // Room for two blocks at least, or the ring could never take one while it plays.
    let buffer = live.buffer.max(2 * BLOCK);
    say(
        out,
        format_args!(
            "tinbox-engine {ENGINE_VERSION}: state {}, media {}, output {}, {} ms to the ear, {} ms rendered ahead",
            live.state.display(),
            live.media.display(),
            match &live.sink {
                Sink::Null => "null",
                Sink::Command(command) => command,
            },
            latency / FRAMES_PER_MS,
            buffer as u64 / FRAMES_PER_MS,
        ),
    );

    let (writer, reader) = ring(buffer);
    let progress = Arc::new(Progress::default());
    let mut pump = Pump::new(
        reader,
        output,
        Arc::clone(&clock) as Arc<dyn Clock>,
        Arc::clone(&progress),
    );
    let pump_stop = Arc::new(AtomicBool::new(false));
    let pumping = thread::Builder::new()
        .name("tinbox-output".to_owned())
        .spawn({
            let pump_stop = Arc::clone(&pump_stop);
            // The pump goes when the thread ends, and its output with it.
            move || pump.run(&pump_stop)
        })?;

    let settings = Settings {
        latency,
        settle: live.settle,
        ..Settings::default()
    };
    let player = Player::new(DiskLibrary::new(&live.media), player::Settings::default());
    let mut feeder = Feeder::new(player, writer, progress, settings);
    let mut folder = StateFolder::new(&live.state);
    let mut next_look = 0;
    // Without a journal the engine plays all the same: what airs is what matters.
    let mut journal = live.journal.as_deref().and_then(|folder| {
        Journal::start(folder, Limits::default())
            .inspect_err(|e| say(out, format_args!("journal: cannot start: {e}")))
            .ok()
    });
    let mut unwritten = 0;

    let mut lost = false;
    loop {
        let now = clock.now();
        let over = live.run_for_ns.is_some_and(|ns| now.mono_ns >= ns);
        if over || stop.load(Ordering::Relaxed) {
            break;
        }
        if pumping.is_finished() {
            lost = true;
            break;
        }
        if feeder.settled() && now.mono_ns >= next_look {
            next_look = now.mono_ns.saturating_add(LOOK_EVERY_NS);
            let at = feeder.instant(now);
            take_in(folder.poll(at), feeder.player(), at, out);
            if let Some(journal) = journal.as_mut() {
                say_troubles(journal, &mut unwritten, out);
            }
        }
        let blocks = feeder.step(now, |note| {
            if let (Note::Played(event), Some(journal)) = (&note, journal.as_mut()) {
                journal.note(event);
            }
            say(out, format_args!("{note}"));
        });
        if blocks == 0 {
            clock.sleep_until(now.mono_ns.saturating_add(IDLE_NS));
        }
    }

    pump_stop.store(true, Ordering::Relaxed);
    if let Some(mut journal) = journal.take() {
        // Ends the journal's thread once it has written what it was given.
        journal.finish();
        say_troubles(&mut journal, &mut unwritten, out);
    }
    let stats = feeder.stats();
    say(out, format_args!("stopped: {stats:?}"));
    // The output side may be in the middle of handing a chunk to an output that takes
    // nothing any more; it cannot be told to stop there.
    let deadline = clock.now().mono_ns.saturating_add(live.let_go_ns);
    while !pumping.is_finished() {
        let now = clock.now().mono_ns;
        if now >= deadline {
            return Err(io::Error::other("the output does not let go"));
        }
        clock.sleep_until(now.saturating_add(IDLE_NS));
    }
    if lost || pumping.join().is_err() {
        return Err(io::Error::other("the output thread ended by itself"));
    }
    Ok(stats)
}

fn say(out: &mut dyn Write, line: std::fmt::Arguments<'_>) {
    let _ = writeln!(out, "{line}");
}

/// Says what went wrong in the journal since the last look, and how many lines are lost
/// when that number has changed.
fn say_troubles(journal: &mut Journal, unwritten: &mut u64, out: &mut dyn Write) {
    let (problems, lost) = journal.troubles();
    for problem in problems {
        say(out, format_args!("journal: {problem}"));
    }
    if lost != *unwritten {
        *unwritten = lost;
        say(
            out,
            format_args!("journal: {lost} lines not written since the engine started"),
        );
    }
}

/// Gives the player what a look at the state folder found changed.
fn take_in(change: Change, player: &mut Player<DiskLibrary>, at: FrameTime, out: &mut dyn Write) {
    for problem in &change.problems {
        say(out, format_args!("cannot take in {problem}"));
    }
    if let Some(editions) = change.editions {
        say(out, format_args!("bulletins: {} feeds", editions.len()));
        player.library().set_editions(editions);
    }
    if let Some(filler) = change.filler {
        say(out, format_args!("emergency list: {} clips", filler.len()));
        player.library().set_filler(filler);
    }
    if let Some(days) = change.days {
        let names: Vec<String> = days
            .iter()
            .map(|day| {
                format!(
                    "{} v{} ({} entries)",
                    day.date,
                    day.version,
                    day.entries.len()
                )
            })
            .collect();
        let names = if names.is_empty() {
            "none".to_owned()
        } else {
            names.join(", ")
        };
        say(out, format_args!("{at:?} log: {names}"));
        player.load(&days.iter().collect::<Vec<_>>(), at);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        source::Library,
        testing::{Scratch, clip_json, day_json},
    };

    const NOON: FrameTime = FrameTime::from_unix_ms(1_796_817_600_000);

    #[test]
    fn what_the_folder_holds_reaches_the_player_and_is_said() {
        let scratch = Scratch::new("live-take-in");
        scratch.put(
            "days/2026-12-09.json",
            &day_json(
                "2026-12-09",
                2,
                NOON,
                NOON.plus(86_400 * 48_000),
                &["a", "b", "c"],
            ),
        );
        scratch.put("filler.json", &format!("[{}]", clip_json("x")));
        scratch.put("days/2026-12-10.json", "{");
        let mut folder = StateFolder::new(scratch.path());
        let mut player = Player::new(DiskLibrary::new("/nowhere"), player::Settings::default());
        let mut out = Vec::new();

        // A second and a half in: the first entry's second has started, so the day goes
        // on with the third.
        let at = NOON.plus(72_000);
        take_in(folder.poll(at), &mut player, at, &mut out);
        assert_eq!(
            String::from_utf8(out).unwrap(),
            "cannot take in days/2026-12-10.json: EOF while parsing an object at line 1 column 1\n\
             bulletins: 0 feeds\n\
             emergency list: 1 clips\n\
             2026-12-09T12:00:01.500Z+0 log: 2026-12-09 v2 (3 entries)\n"
        );
        assert_eq!(player.sequencer().entries().len(), 3);
        assert_eq!(player.sequencer().cursor(), 2);
        assert_eq!(&*player.library().filler(0).unwrap().item_id, "x");

        // Nothing new: nothing said, nothing loaded.
        let mut out = Vec::new();
        take_in(folder.poll(at), &mut player, at, &mut out);
        assert!(out.is_empty());

        // The day is taken away.
        scratch.remove("days/2026-12-09.json");
        take_in(folder.poll(at), &mut player, at, &mut out);
        assert_eq!(
            String::from_utf8(out).unwrap(),
            "2026-12-09T12:00:01.500Z+0 log: none\n"
        );
        assert!(player.sequencer().entries().is_empty());
    }
}
