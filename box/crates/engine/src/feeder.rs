//! The side that renders: keeps the ring filled with what the player makes, each block
//! for the instant at which it will be heard.
//!
//! [`Feeder::step`] is one round: it is told what the clocks show, renders as many blocks
//! as the ring has room for and says what happened. The thread around it ([`crate::live`])
//! only calls it and sleeps, so the whole of the engine's behaviour in real time can be
//! tested here on made-up clocks and a made-up sound card.
//!
//! The instant of a block comes from the output's progress and the clock, through the
//! [`Discipline`]: a frame given to the ring now is heard when the frames before it have
//! gone through the output, plus what sits between the output and the ear.

use std::{fmt, sync::Arc};

use crate::{
    clock::Reading,
    discipline::{Correction, Discipline, Tuning},
    output::Progress,
    player::{Event, Player},
    render::BLOCK,
    ring::Writer,
    source::Library,
    timing::{CHANNELS, FRAMES_PER_MS, FrameTime, SAMPLE_RATE, ns_to_frames},
};

/// How the feeder behaves.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Settings {
    pub tuning: Tuning,
    /// Frames between the output taking a frame and that frame being heard.
    pub latency: u64,
    /// Chunks the output must have been offered before anything is rendered. They go out
    /// as silence while the output finds its pace, so that the first block's instant is
    /// read against an output that runs. A hundred chunks are a second. One block of
    /// silence then goes through the ring itself, to see when its frames come out.
    pub settle: u64,
    /// When the time is set anew by more than this, the place in the log is found again
    /// by the time, as after a start. Frames.
    pub resync: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            tuning: Tuning::default(),
            latency: 0,
            settle: 100,
            resync: 10 * u64::from(SAMPLE_RATE),
        }
    }
}

/// What a round has to say.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Note {
    /// The first block was rendered, for this instant.
    OnTheClock { at: FrameTime },
    /// Something started, ended, failed or was skipped.
    Played(Event),
    /// The engine's time was set anew, `by` frames later (or, negative, earlier): the
    /// clock was set, or the output stood still. `resynced` says the place in the log was
    /// found again by the time.
    TimeSet {
        by: i64,
        at: FrameTime,
        resynced: bool,
    },
    /// Silence went out because the ring was empty: nothing was rendered in time.
    RanDry { frames: u64 },
    /// The output refuses audio. What is rendered meanwhile is heard by nobody.
    OutputDown,
    /// The output takes audio again.
    OutputUp,
}

impl fmt::Display for Note {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let ms = |frames: u64| frames / FRAMES_PER_MS;
        match self {
            Self::OnTheClock { at } => write!(f, "{at:?} on the clock"),
            Self::Played(event) => event.fmt(f),
            Self::TimeSet { by, at, resynced } => {
                let way = if *by < 0 { "back" } else { "ahead" };
                write!(f, "{at:?} time set {way} by {} ms", ms(by.unsigned_abs()))?;
                if *resynced {
                    f.write_str(": place in the log found again by the time")?;
                }
                Ok(())
            }
            Self::RanDry { frames } => {
                write!(f, "nothing rendered in time: {} ms of silence", ms(*frames))
            }
            Self::OutputDown => f.write_str("the output refuses audio"),
            Self::OutputUp => f.write_str("the output takes audio again"),
        }
    }
}

/// How the engine stands, in numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Stats {
    /// Frames rendered.
    pub rendered: u64,
    /// Frames of silence that went out because the ring was empty, since the first frame.
    pub ran_dry: u64,
    /// Frames the time was moved in small steps, both ways added up.
    pub slipped: u64,
    /// Times the time was set anew.
    pub time_sets: u64,
    /// Chunks the output refused.
    pub refused: u64,
    /// Events nobody took in time.
    pub lost_events: u64,
}

/// See the module's text.
pub struct Feeder<L> {
    player: Player<L>,
    writer: Writer,
    progress: Arc<Progress>,
    discipline: Discipline,
    settings: Settings,
    block: Vec<f32>,
    /// Frames given to the ring: what was rendered, and the silence that leads it in.
    rendered: u64,
    /// The silence that leads in has been given to the ring.
    led_in: bool,
    /// The output's count of silence when the ring's first frames had gone out: silence
    /// before that is the settling, not a fault.
    dry_from: Option<u64>,
    dry_said: u64,
    /// The output's counts at the last round, to see it stop and come back.
    refused: u64,
    written: u64,
    down: bool,
}

impl<L> fmt::Debug for Feeder<L> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Feeder")
            .field("settings", &self.settings)
            .field("rendered", &self.rendered)
            .field("discipline", &self.discipline)
            .field("down", &self.down)
            .finish_non_exhaustive()
    }
}

impl<L: Library> Feeder<L> {
    #[must_use]
    pub fn new(
        player: Player<L>,
        writer: Writer,
        progress: Arc<Progress>,
        settings: Settings,
    ) -> Self {
        Self {
            player,
            writer,
            progress,
            discipline: Discipline::new(settings.tuning),
            settings,
            block: vec![0.0; BLOCK * CHANNELS],
            rendered: 0,
            led_in: false,
            dry_from: None,
            dry_said: 0,
            refused: 0,
            written: 0,
            down: false,
        }
    }

    /// The player, to give it a log, bulletins or another emergency list.
    pub const fn player(&mut self) -> &mut Player<L> {
        &mut self.player
    }

    /// The output has been offered enough for rendering to start: the next rounds lead
    /// in and render. Time to give the player its log.
    #[must_use]
    pub fn settled(&self) -> bool {
        self.discipline.locked() || self.offered() >= self.settings.settle
    }

    /// The instant the next block gets, as things stand at `now`.
    #[must_use]
    pub fn instant(&self, now: Reading) -> FrameTime {
        self.discipline
            .epoch()
            .unwrap_or_else(|| self.measure(now))
            .plus(self.rendered)
    }

    #[must_use]
    pub fn stats(&self) -> Stats {
        Stats {
            rendered: self.rendered,
            ran_dry: self.dry_said,
            slipped: self.discipline.slipped(),
            time_sets: self.discipline.jumps(),
            refused: self.progress.failures(),
            lost_events: self.player.lost_events(),
        }
    }

    /// When the first frame ever given to the ring is heard, going by the output's
    /// progress and the clocks right now.
    fn measure(&self, now: Reading) -> FrameTime {
        let mono = i64::try_from(now.mono_ns).unwrap_or(i64::MAX);
        let since = self.progress.origin_ns().saturating_sub(mono);
        now.wall
            .shifted(ns_to_frames(since))
            .plus(self.settings.latency)
    }

    /// One round: renders what fits in the ring, for the instants at which it will be
    /// heard. Returns the blocks rendered; with none there is nothing to do for a while.
    pub fn step(&mut self, now: Reading, mut say: impl FnMut(Note)) -> usize {
        self.watch_the_output(&mut say);
        if !self.discipline.locked() {
            if !self.settled() {
                return 0;
            }
            // Until frames of the ring go out, nothing says when one given to it now
            // will be heard: the output may be in the middle of a chunk of its own
            // silence. So a block of silence goes first, and the first block of sound
            // gets its instant once the output has begun on that.
            if !self.led_in {
                self.block.fill(0.0);
                let frames = self.writer.push(&self.block);
                self.rendered = self.rendered.saturating_add(frames as u64);
                self.led_in = true;
                return 0;
            }
            if self.progress.taken() == 0 {
                return 0;
            }
        }
        let mut blocks = 0;
        while self.writer.free() >= BLOCK {
            let tick = self.discipline.next(self.rendered, self.measure(now));
            match tick.correction {
                Correction::Locked => say(Note::OnTheClock { at: tick.at }),
                Correction::Jump(by) => {
                    let resynced = by.unsigned_abs() > self.settings.resync;
                    if resynced {
                        self.player.resync(tick.at);
                    }
                    say(Note::TimeSet {
                        by,
                        at: tick.at,
                        resynced,
                    });
                }
                Correction::None | Correction::Slip(_) => {}
            }
            self.player.render(tick.at, &mut self.block);
            self.writer.push(&self.block);
            self.rendered = self.rendered.saturating_add(BLOCK as u64);
            while let Some(event) = self.player.pop_event() {
                say(Note::Played(event));
            }
            blocks += 1;
        }
        blocks
    }

    /// The engine is stopping: what is on air ends here, and that is said. Nothing is
    /// rendered after this. See [`Player::stop`].
    pub fn stop(&mut self, now: Reading, mut say: impl FnMut(Note)) {
        let at = self.instant(now);
        self.player.stop(at);
        while let Some(event) = self.player.pop_event() {
            say(Note::Played(event));
        }
    }

    /// Chunks the output was offered, taken or refused: while this number moves, the
    /// output side of the engine does.
    #[must_use]
    pub fn offered(&self) -> u64 {
        self.progress
            .writes()
            .saturating_add(self.progress.failures())
    }

    fn watch_the_output(&mut self, say: &mut impl FnMut(Note)) {
        let refused = self.progress.failures();
        let written = self.progress.writes();
        if refused > self.refused {
            if !self.down {
                self.down = true;
                say(Note::OutputDown);
            }
        } else if self.down && written > self.written {
            self.down = false;
            say(Note::OutputUp);
        }
        self.refused = refused;
        self.written = written;

        if self.progress.taken() == 0 {
            return;
        }
        // Read after the ring's count: the pump adds a chunk's silence before it counts
        // the chunk's frames, so the silence in the chunk that brought the ring's first
        // frames is in this number and is not taken for a fault.
        let silent = self.progress.silent();
        let from = *self.dry_from.get_or_insert(silent);
        let dry = silent.saturating_sub(from);
        if dry > self.dry_said {
            say(Note::RanDry {
                frames: dry - self.dry_said,
            });
            self.dry_said = dry;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        clock::Clock,
        log::{Entry, Start},
        output::{CHUNK, Pump},
        player,
        ring::ring,
        testing::{Card, FakeClock, Shelf, entry},
    };

    /// 9 December 2026, 12:00 UTC, when the made-up clocks start.
    const NOON: FrameTime = FrameTime::from_unix_ms(1_796_817_600_000);
    const TEN_MS: u64 = 10_000_000;
    const SECOND: u64 = 48_000;

    /// An engine on made-up clocks: a feeder, a pump and a card, run in turns on one
    /// thread. The card sets the pace: every chunk it takes moves the clocks.
    struct Sim {
        clock: FakeClock,
        feeder: Feeder<Shelf>,
        pump: Pump<Card>,
        card: Card,
        notes: Vec<Note>,
    }

    impl Sim {
        /// `takes_ns` is how long the card takes over a chunk of ten milliseconds.
        fn new(shelf: Shelf, entries: Vec<Entry>, takes_ns: u64, settings: Settings) -> Self {
            let clock = FakeClock::new(NOON);
            let (writer, reader) = ring(24_000);
            let card = Card::new(&clock, takes_ns);
            let progress = Arc::new(Progress::default());
            let pump = Pump::new(
                reader,
                card.clone(),
                Arc::new(clock.clone()),
                Arc::clone(&progress),
            );
            let mut player = Player::new(shelf, player::Settings::default());
            player.load_entries(entries, NOON, NOON);
            Self {
                clock,
                feeder: Feeder::new(player, writer, progress, settings),
                pump,
                card,
                notes: Vec::new(),
            }
        }

        /// One round of each side.
        fn turn(&mut self) {
            let notes = &mut self.notes;
            self.feeder.step(self.clock.now(), |note| notes.push(note));
            self.pump.step();
        }

        /// Runs until the clocks show `frames` past noon.
        fn run_to(&mut self, frames: u64) {
            while self.clock.now().wall < NOON.plus(frames) {
                self.turn();
            }
        }

        /// The pump goes on for `chunks` while nothing is rendered: the rendering thread
        /// is held up, by a slow disk say.
        fn stall(&mut self, chunks: usize) {
            for _ in 0..chunks {
                self.pump.step();
            }
        }

        /// The time of day at which the first frame at `level` was heard.
        fn first_heard(&self, level: f32) -> FrameTime {
            let heard = self.card.heard();
            let frame = heard
                .chunks_exact(CHANNELS)
                .position(|pair| pair[0].to_bits() == level.to_bits())
                .expect("that level was never heard");
            self.card.heard_at(frame)
        }

        fn said(&self) -> Vec<String> {
            self.notes
                .iter()
                .filter(|note| !matches!(note, Note::Played(_)))
                .map(|note| match note {
                    Note::OnTheClock { .. } => "on the clock".to_owned(),
                    Note::TimeSet { by, resynced, .. } => format!("set {by} {resynced}"),
                    Note::RanDry { frames } => format!("dry {frames}"),
                    Note::OutputDown => "down".to_owned(),
                    Note::OutputUp => "up".to_owned(),
                    Note::Played(_) => String::new(),
                })
                .collect()
        }

        /// What started, by item.
        fn started(&self) -> Vec<(String, FrameTime)> {
            self.notes
                .iter()
                .filter_map(|note| match note {
                    Note::Played(Event::Started { at, what }) => {
                        Some((what.item_id.to_string(), *at))
                    }
                    _ => None,
                })
                .collect()
        }
    }

    fn settings() -> Settings {
        Settings {
            settle: 10,
            ..Settings::default()
        }
    }

    /// A long song, and the news fixed at `news_at` frames past noon.
    fn song_then_news(news_at: u64) -> (Shelf, Vec<Entry>) {
        let mut shelf = Shelf::new();
        let entries = vec![
            entry(Start::Follow, shelf.level("song", 0.5, 4_000 * SECOND)),
            entry(
                Start::Fixed(NOON.plus(news_at)),
                shelf.level("news", 0.75, 60 * SECOND),
            ),
        ];
        (shelf, entries)
    }

    #[test]
    fn nothing_is_rendered_until_the_output_has_found_its_pace() {
        let (shelf, entries) = song_then_news(5 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        assert!(!sim.feeder.settled());
        for _ in 0..10 {
            sim.turn();
        }
        // Ten chunks of silence went out. The eleventh round gives the ring a block of
        // silence; the twelfth, with the output begun on that, renders.
        assert_eq!(sim.feeder.stats().rendered, 0);
        assert!(sim.feeder.settled());
        sim.turn();
        assert_eq!(sim.feeder.stats().rendered, BLOCK as u64);
        assert!(sim.notes.is_empty());
        sim.turn();
        assert_eq!(sim.feeder.stats().rendered, 5 * BLOCK as u64);
        // The ring's first frame went out a tenth of a second past noon, so the first
        // frame of sound, a block later, is for a block after that.
        let first = NOON.plus(10 * CHUNK as u64).plus(BLOCK as u64);
        assert_eq!(sim.notes[0], Note::OnTheClock { at: first });
        assert_eq!(sim.started(), [("song".to_owned(), first)]);
        // The silence of settling is not a fault.
        sim.run_to(SECOND);
        assert_eq!(sim.said(), ["on the clock"]);
        assert_eq!(sim.feeder.stats().ran_dry, 0);
    }

    #[test]
    fn what_is_rendered_for_an_instant_is_heard_at_that_instant() {
        let (shelf, entries) = song_then_news(5 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        sim.run_to(6 * SECOND);
        // The song's first frame was rendered for the instant it then went out at.
        let song = sim.first_heard(0.5);
        assert_eq!(sim.started()[0].1.offset_from(song).abs(), 1);
        // And the news starts at 12:00:05, to the frame the card heard it at.
        let news = sim.first_heard(0.75);
        assert_eq!(news.offset_from(NOON.plus(5 * SECOND)).abs(), 1);
        assert_eq!(sim.started()[1], ("news".to_owned(), NOON.plus(5 * SECOND)));
        assert_eq!(sim.feeder.stats().slipped, 0);
    }

    #[test]
    fn what_sits_between_the_output_and_the_ear_is_counted_in() {
        let (shelf, entries) = song_then_news(5 * SECOND);
        let latency = 9_600;
        let with_latency = Settings {
            latency,
            ..settings()
        };
        let mut sim = Sim::new(shelf, entries, TEN_MS, with_latency);
        sim.run_to(6 * SECOND);
        // The card of the test hears a frame when it takes it; a real one 200 ms later.
        let taken = sim.first_heard(0.75);
        let heard = taken.plus(latency);
        assert_eq!(heard.offset_from(NOON.plus(5 * SECOND)).abs(), 1);
    }

    #[test]
    fn a_card_that_runs_slow_still_starts_the_news_on_the_second() {
        // A hundredth of a per cent slow, as far off as cards come: after five minutes
        // the count of frames is 30 ms (1,440 frames) behind the clock.
        let (shelf, entries) = song_then_news(300 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS + 1_000, settings());
        sim.run_to(301 * SECOND);
        let news = sim.first_heard(0.75);
        let off = news.offset_from(NOON.plus(300 * SECOND));
        assert!(off.abs() <= 240, "{off} frames off");
        let stats = sim.feeder.stats();
        assert!(stats.slipped > 1_100 && stats.slipped < 1_500, "{stats:?}");
        assert_eq!(stats.time_sets, 0);
        assert_eq!(sim.said(), ["on the clock"]);
    }

    #[test]
    fn a_card_that_runs_fast_still_starts_the_news_on_the_second() {
        let (shelf, entries) = song_then_news(300 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS - 1_000, settings());
        sim.run_to(301 * SECOND);
        let news = sim.first_heard(0.75);
        let off = news.offset_from(NOON.plus(300 * SECOND));
        assert!(off.abs() <= 240, "{off} frames off");
        assert_eq!(sim.feeder.stats().time_sets, 0);
    }

    #[test]
    fn rendering_that_is_held_up_makes_silence_and_the_time_is_brought_back() {
        let (shelf, entries) = song_then_news(20 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        sim.run_to(2 * SECOND);
        // Held up for 0.7 s: the ring has half a second, so 0.2 s of silence go out.
        sim.stall(70);
        sim.run_to(21 * SECOND);

        let said = sim.said();
        assert_eq!(said[0], "on the clock");
        let dry: u64 = sim
            .notes
            .iter()
            .filter_map(|note| match note {
                Note::RanDry { frames } => Some(*frames),
                _ => None,
            })
            .sum();
        assert!((8_000..=12_000).contains(&dry), "{dry} frames of silence");
        assert_eq!(sim.feeder.stats().ran_dry, dry);
        assert!(
            said[1..].iter().all(|line| line.starts_with("dry")),
            "{said:?}"
        );
        // Everything is heard that much later than it was rendered for; within the
        // eighteen seconds to the news the time is back on the clock.
        let news = sim.first_heard(0.75);
        let off = news.offset_from(NOON.plus(20 * SECOND));
        assert!(off.abs() <= 240, "{off} frames off");
    }

    #[test]
    fn a_clock_that_is_set_is_followed_and_the_place_in_the_log_found_again() {
        let mut shelf = Shelf::new();
        let hour = 3_600 * SECOND;
        // An hour of songs of a minute, and then an hour more.
        let entries: Vec<Entry> = (0..120)
            .map(|n| {
                let name = format!("song{n}");
                entry(Start::Follow, shelf.level(&name, 0.5, 60 * SECOND))
            })
            .collect();
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        sim.run_to(5 * SECOND);
        assert_eq!(sim.started().len(), 1);

        // chrony finds the box an hour behind and sets its clock.
        sim.clock.step_wall(i64::try_from(hour).unwrap());
        sim.run_to(hour + 70 * SECOND);

        let said = sim.said();
        assert_eq!(said.len(), 2, "{said:?}");
        assert!(
            said[1].starts_with("set 1728") && said[1].ends_with("true"),
            "{said:?}"
        );
        // The song on air plays on to its end; then comes the song whose minute starts
        // next by the new time, not the fifty-nine in between.
        let started = sim.started();
        assert_eq!(started[0].0, "song0");
        assert_eq!(started[1].0, "song61");
        assert_eq!(started.len(), 2);
        assert_eq!(sim.feeder.stats().time_sets, 1);
    }

    #[test]
    fn a_small_step_of_the_clock_moves_the_time_without_touching_the_log() {
        let (shelf, entries) = song_then_news(30 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        sim.run_to(5 * SECOND);
        // Two seconds ahead: more than a slip, less than a new start.
        sim.clock.step_wall(2 * 48_000);
        sim.run_to(31 * SECOND);
        assert_eq!(sim.said(), ["on the clock", "set 96000 false"]);
        let news = sim.first_heard(0.75);
        assert!(news.offset_from(NOON.plus(30 * SECOND)).abs() <= 2);
    }

    #[test]
    fn an_output_that_refuses_is_said_once_and_its_return_too() {
        let (shelf, entries) = song_then_news(600 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        sim.run_to(2 * SECOND);
        sim.card.refuse(true);
        sim.run_to(5 * SECOND);
        sim.card.refuse(false);
        sim.run_to(8 * SECOND);
        assert_eq!(sim.said(), ["on the clock", "down", "up"]);
        assert_eq!(sim.feeder.stats().refused, 300);
        // The engine's time went on while nobody heard it: no silence, no jump.
        assert_eq!(sim.feeder.stats().ran_dry, 0);
        assert_eq!(sim.feeder.stats().time_sets, 0);
    }

    #[test]
    fn an_output_that_never_starts_does_not_stop_the_engine() {
        let (shelf, entries) = song_then_news(3 * SECOND);
        let mut sim = Sim::new(shelf, entries, TEN_MS, settings());
        sim.card.refuse(true);
        sim.run_to(4 * SECOND);
        assert_eq!(sim.said(), ["down", "on the clock"]);
        // The day goes on, so that the output joins it in the right place.
        let started: Vec<String> = sim.started().into_iter().map(|(item, _)| item).collect();
        assert_eq!(started, ["song", "news"]);
        assert!(sim.card.heard().is_empty());
    }

    #[test]
    fn a_note_reads_as_a_line() {
        let at = NOON;
        let lines = [
            Note::OnTheClock { at },
            Note::TimeSet {
                by: -96_000,
                at,
                resynced: false,
            },
            Note::TimeSet {
                by: 172_800_000,
                at,
                resynced: true,
            },
            Note::RanDry { frames: 9_600 },
            Note::OutputDown,
            Note::OutputUp,
            Note::Played(Event::Silence { at }),
        ]
        .map(|note| note.to_string());
        assert_eq!(
            lines,
            [
                "2026-12-09T12:00:00.000Z+0 on the clock",
                "2026-12-09T12:00:00.000Z+0 time set back by 2000 ms",
                "2026-12-09T12:00:00.000Z+0 time set ahead by 3600000 ms: place in the log found again by the time",
                "nothing rendered in time: 200 ms of silence",
                "the output refuses audio",
                "the output takes audio again",
                "2026-12-09T12:00:00.000Z+0 silent: nothing to play",
            ]
        );
    }
}
