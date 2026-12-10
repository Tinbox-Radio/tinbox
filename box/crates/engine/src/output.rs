//! Where the audio goes, and the thread that takes it there.
//!
//! The [`Pump`] runs on its own thread: it takes frames from the ring a chunk at a time
//! and hands them to the [`Output`], which takes them at the pace of the sound card. When
//! the ring is empty the pump hands over silence, so the output is never kept waiting and
//! its pace stays the measure of time. After every chunk the pump notes when it went and
//! how far the ring's frames have come ([`Progress`]); from that the feeder works out at
//! what time of day a frame it renders now will be heard.
//!
//! Once it runs the pump allocates nothing, takes no lock and waits for nothing but the
//! output (`tests/no_alloc.rs` holds it to that). Starting the output's command again
//! after it stopped is the exception.

use std::{
    fmt, io,
    io::Write,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
    },
};

use crate::{
    clock::Clock,
    ring::Reader,
    timing::{CHANNELS, frames_to_ns},
};

/// Frames the pump moves at a time: ten milliseconds.
pub const CHUNK: usize = 480;

/// An output that takes audio faster than the clock goes (a file, a command that does not
/// play) is held to the clock after this many frames of head start. A sound card's buffer
/// is smaller, so a real output never notices.
const HEAD_START: u64 = 24_000;

/// Held to the clock means a thousandth faster than it, so that the pace of a real output
/// whose card runs a little fast is still the card's and not this limit's.
const HELD_PER_1000: u64 = 1_001;

/// Takes the engine's audio.
pub trait Output: Send {
    /// Takes interleaved stereo frames at 48 kHz and returns when there is room for more.
    /// An error means these frames went nowhere; the next ones may be offered all the same.
    fn write(&mut self, samples: &[f32]) -> io::Result<()>;

    /// Frames between `write` returning and the last of its frames being heard, when the
    /// output is taking audio at its own pace.
    fn latency(&self) -> u64;
}

impl<O: Output + ?Sized> Output for Box<O> {
    fn write(&mut self, samples: &[f32]) -> io::Result<()> {
        (**self).write(samples)
    }

    fn latency(&self) -> u64 {
        (**self).latency()
    }
}

/// An output nobody hears: it takes frames at the pace of the machine's clock. For a box
/// on the bench without a sound card, and for tests.
///
/// Like a sound card it does not play faster to make up for time that was lost: when it
/// was kept waiting for longer than [`NullOutput::LOST_NS`], it goes on from where it is.
pub struct NullOutput {
    clock: Arc<dyn Clock>,
    /// When the first frames came, and how many have come since.
    started: Option<u64>,
    frames: u64,
}

impl fmt::Debug for NullOutput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NullOutput")
            .field("started", &self.started)
            .field("frames", &self.frames)
            .finish_non_exhaustive()
    }
}

impl NullOutput {
    /// Being this late is time lost, not made up for. Nanoseconds.
    pub const LOST_NS: u64 = 50_000_000;

    #[must_use]
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            clock,
            started: None,
            frames: 0,
        }
    }
}

impl Output for NullOutput {
    fn write(&mut self, samples: &[f32]) -> io::Result<()> {
        let now = self.clock.now().mono_ns;
        let started = *self.started.get_or_insert(now);
        self.frames = self
            .frames
            .saturating_add((samples.len() / CHANNELS) as u64);
        let played = frames_to_ns(self.frames);
        let due = started.saturating_add(played);
        if now > due.saturating_add(Self::LOST_NS) {
            self.started = Some(now.saturating_sub(played));
        } else {
            self.clock.sleep_until(due);
        }
        Ok(())
    }

    fn latency(&self) -> u64 {
        0
    }
}

/// How long a command that stopped is left alone before it is started again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Backoff {
    /// After the first stop. Nanoseconds.
    pub first_ns: u64,
    /// Each stop in a row doubles the wait, up to this.
    pub most_ns: u64,
}

impl Default for Backoff {
    fn default() -> Self {
        Self {
            first_ns: 250_000_000,
            most_ns: 8_000_000_000,
        }
    }
}

/// A command that has taken this many frames since it started is working: the next time it
/// stops, the wait starts small again. Five seconds.
const WORKING: u64 = 240_000;

/// How long a command gets to play out and leave after its input is closed.
const LEAVE_NS: u64 = 2_000_000_000;

/// A command that plays what it reads: 32-bit floats, little-endian, interleaved stereo at
/// 48 kHz, on its standard input. On the box that is `pw-cat`, which hands the audio to
/// `PipeWire`. The command is what keeps the pace: it reads as fast as the card plays.
///
/// A command that stops is started again, after a wait that grows while it keeps stopping.
pub struct CommandOutput {
    command: String,
    clock: Arc<dyn Clock>,
    backoff: Backoff,
    latency: u64,
    child: Option<Child>,
    pipe: Option<ChildStdin>,
    /// The chunk as bytes; kept, so that writing allocates nothing.
    bytes: Vec<u8>,
    /// Not started again before this instant.
    retry_at: u64,
    wait_ns: u64,
    /// Frames the running command has taken.
    taken: u64,
    starts: u64,
}

impl fmt::Debug for CommandOutput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CommandOutput")
            .field("command", &self.command)
            .field("running", &self.pipe.is_some())
            .field("starts", &self.starts)
            .finish_non_exhaustive()
    }
}

impl CommandOutput {
    /// What sits between a write and the ear, with the audio going through a pipe to
    /// `pw-cat`: the pipe itself (64 KiB, 8,192 frames) and about 30 ms in `PipeWire`.
    /// To be measured on the box with its own card; `run --latency-ms` overrides it.
    pub const LATENCY: u64 = 9_600;

    /// `command` is run by `sh`. Nothing is started until the first frames come.
    #[must_use]
    pub fn new(command: impl Into<String>, clock: Arc<dyn Clock>) -> Self {
        let backoff = Backoff::default();
        Self {
            command: command.into(),
            clock,
            backoff,
            latency: Self::LATENCY,
            child: None,
            pipe: None,
            bytes: vec![0; CHUNK * CHANNELS * 4],
            retry_at: 0,
            wait_ns: backoff.first_ns,
            taken: 0,
            starts: 0,
        }
    }

    #[must_use]
    pub const fn with_backoff(mut self, backoff: Backoff) -> Self {
        self.backoff = backoff;
        self.wait_ns = backoff.first_ns;
        self
    }

    #[must_use]
    pub const fn with_latency(mut self, frames: u64) -> Self {
        self.latency = frames;
        self
    }

    /// How often the command was started.
    #[must_use]
    pub const fn starts(&self) -> u64 {
        self.starts
    }

    fn start(&mut self) -> io::Result<()> {
        self.starts = self.starts.saturating_add(1);
        self.taken = 0;
        // `exec`, so that the command takes the shell's place: ending the child ends the
        // command itself and not a shell around it.
        let mut command = Command::new("sh");
        command
            .arg("-c")
            .arg(format!("exec {}", self.command))
            .stdin(Stdio::piped());
        // What systemd says to its service is for the engine alone, not for the command.
        for name in tinbox_system::ENVIRONMENT {
            command.env_remove(name);
        }
        let mut child = command.spawn()?;
        self.pipe = child.stdin.take();
        self.child = Some(child);
        Ok(())
    }

    /// The command stopped taking audio: makes sure it is gone, and sets the wait.
    fn give_up(&mut self) {
        self.pipe = None;
        if let Some(mut child) = self.child.take() {
            // Usually it has ended by itself; one that only closed its input is ended.
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
        if self.taken >= WORKING {
            self.wait_ns = self.backoff.first_ns;
        }
        self.retry_at = self.clock.now().mono_ns.saturating_add(self.wait_ns);
        self.wait_ns = self.wait_ns.saturating_mul(2).min(self.backoff.most_ns);
    }

    /// Closes the command's input, lets it play out what it holds and leave, and ends it
    /// when it has not left in two seconds.
    pub fn stop(&mut self) {
        self.pipe = None;
        let Some(mut child) = self.child.take() else {
            return;
        };
        let deadline = self.clock.now().mono_ns.saturating_add(LEAVE_NS);
        loop {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            let now = self.clock.now().mono_ns;
            if now >= deadline {
                break;
            }
            self.clock.sleep_until(now.saturating_add(20_000_000));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Output for CommandOutput {
    fn write(&mut self, samples: &[f32]) -> io::Result<()> {
        if self.pipe.is_none() {
            if self.clock.now().mono_ns < self.retry_at {
                // A kind alone: making this error allocates nothing.
                return Err(io::ErrorKind::NotConnected.into());
            }
            if let Err(e) = self.start() {
                self.give_up();
                return Err(e);
            }
        }
        let Some(pipe) = self.pipe.as_mut() else {
            return Err(io::ErrorKind::NotConnected.into());
        };
        self.bytes.resize(samples.len() * 4, 0);
        for (bytes, sample) in self.bytes.chunks_exact_mut(4).zip(samples) {
            bytes.copy_from_slice(&sample.to_le_bytes());
        }
        match pipe.write_all(&self.bytes) {
            Ok(()) => {
                self.taken = self.taken.saturating_add((samples.len() / CHANNELS) as u64);
                Ok(())
            }
            Err(e) => {
                self.give_up();
                Err(e)
            }
        }
    }

    fn latency(&self) -> u64 {
        self.latency
    }
}

impl Drop for CommandOutput {
    fn drop(&mut self) {
        self.stop();
    }
}

/// How far the pump is, for the feeder to read. Each number is written by the pump alone.
#[derive(Debug, Default)]
pub struct Progress {
    origin_ns: AtomicI64,
    taken: AtomicU64,
    silent: AtomicU64,
    writes: AtomicU64,
    failures: AtomicU64,
}

impl Progress {
    /// When the first frame the ring ever gave went into the output, going by the latest
    /// chunk: the forward-only clock at the moment the output had taken that chunk, less
    /// the time the ring's frames up to there last. A steady output keeps this where it
    /// is; a card that runs slow moves it later little by little; silence handed over for
    /// want of frames moves it later by as long as the silence was.
    #[must_use]
    pub fn origin_ns(&self) -> i64 {
        self.origin_ns.load(Ordering::Relaxed)
    }

    /// Frames of the ring handed to the output.
    #[must_use]
    pub fn taken(&self) -> u64 {
        self.taken.load(Ordering::Relaxed)
    }

    /// Frames of silence handed over because the ring was empty.
    #[must_use]
    pub fn silent(&self) -> u64 {
        self.silent.load(Ordering::Relaxed)
    }

    /// Chunks the output took.
    #[must_use]
    pub fn writes(&self) -> u64 {
        self.writes.load(Ordering::Relaxed)
    }

    /// Chunks the output refused.
    #[must_use]
    pub fn failures(&self) -> u64 {
        self.failures.load(Ordering::Relaxed)
    }
}

/// Moves the audio from the ring to the output. See the module's text.
pub struct Pump<O> {
    reader: Reader,
    output: O,
    clock: Arc<dyn Clock>,
    progress: Arc<Progress>,
    chunk: Vec<f32>,
    /// When the first chunk went, and how many frames have gone since, silence included.
    started: Option<u64>,
    written: u64,
    /// Frames of the ring among them.
    taken: u64,
}

impl<O> fmt::Debug for Pump<O> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Pump")
            .field("written", &self.written)
            .field("taken", &self.taken)
            .finish_non_exhaustive()
    }
}

impl<O: Output> Pump<O> {
    #[must_use]
    pub fn new(reader: Reader, output: O, clock: Arc<dyn Clock>, progress: Arc<Progress>) -> Self {
        Self {
            reader,
            output,
            clock,
            progress,
            chunk: vec![0.0; CHUNK * CHANNELS],
            started: None,
            written: 0,
            taken: 0,
        }
    }

    /// The output, to stop it or ask it something.
    pub const fn output(&mut self) -> &mut O {
        &mut self.output
    }

    /// Moves chunks until `stop` is set.
    pub fn run(&mut self, stop: &AtomicBool) {
        while !stop.load(Ordering::Relaxed) {
            self.step();
        }
    }

    /// Moves one chunk: what the ring has, and silence for the rest.
    pub fn step(&mut self) {
        let got = self.reader.pop(&mut self.chunk);
        self.chunk[got * CHANNELS..].fill(0.0);

        let now = self.clock.now().mono_ns;
        let started = *self.started.get_or_insert(now);
        let after = self.written.saturating_add(CHUNK as u64);
        if let Some(held) = after.checked_sub(HEAD_START) {
            let due = frames_to_ns(held) / HELD_PER_1000 * 1_000;
            self.clock.sleep_until(started.saturating_add(due));
        }

        if self.output.write(&self.chunk).is_ok() {
            self.progress.writes.fetch_add(1, Ordering::Relaxed);
        } else {
            self.progress.failures.fetch_add(1, Ordering::Relaxed);
            // Time goes on while the output is away, at about the clock's pace.
            let now = self.clock.now().mono_ns;
            self.clock
                .sleep_until(now.saturating_add(frames_to_ns(CHUNK as u64)));
        }

        self.written = after;
        self.taken = self.taken.saturating_add(got as u64);
        let now = self.clock.now().mono_ns;
        let origin = i128::from(now) - i128::from(frames_to_ns(self.taken));
        self.progress
            .origin_ns
            .store(i64::try_from(origin).unwrap_or(i64::MAX), Ordering::Relaxed);
        // The silence first: whoever sees the ring's frames move has its count for that
        // chunk already.
        self.progress
            .silent
            .fetch_add((CHUNK - got) as u64, Ordering::Relaxed);
        self.progress.taken.store(self.taken, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        ring::{Writer, ring},
        testing::{Card, FakeClock},
        timing::FrameTime,
    };

    const TEN_MS: u64 = 10_000_000;

    fn rig(takes_ns: u64) -> (Writer, Pump<Card>, Card, FakeClock, Arc<Progress>) {
        let clock = FakeClock::new(FrameTime(0));
        let (writer, reader) = ring(48_000);
        let tape = Card::new(&clock, takes_ns);
        let progress = Arc::new(Progress::default());
        let pump = Pump::new(
            reader,
            tape.clone(),
            Arc::new(clock.clone()),
            Arc::clone(&progress),
        );
        (writer, pump, tape, clock, progress)
    }

    fn level(value: f32, frames: usize) -> Vec<f32> {
        vec![value; frames * CHANNELS]
    }

    #[test]
    fn frames_go_from_the_ring_to_the_output_and_silence_when_it_is_empty() {
        let (mut writer, mut pump, tape, _clock, progress) = rig(TEN_MS);
        writer.push(&level(0.5, 700));
        pump.step();
        pump.step();
        pump.step();

        let heard = tape.heard();
        assert_eq!(heard.len(), 3 * CHUNK * CHANNELS);
        assert!(
            heard[..700 * 2]
                .iter()
                .all(|s| s.to_bits() == 0.5f32.to_bits())
        );
        assert!(
            heard[700 * 2..]
                .iter()
                .all(|s| s.to_bits() == 0f32.to_bits())
        );
        assert_eq!(progress.taken(), 700);
        assert_eq!(progress.silent(), 3 * 480 - 700);
        assert_eq!(progress.writes(), 3);
        assert_eq!(progress.failures(), 0);
    }

    #[test]
    fn a_steady_output_keeps_the_origin_where_it_is() {
        let (mut writer, mut pump, _tape, clock, progress) = rig(TEN_MS);
        clock.advance_ns(5_000_000_000);
        for _ in 0..50 {
            writer.push(&level(0.5, CHUNK));
            pump.step();
            // The first chunk went in at five seconds and was taken ten milliseconds on;
            // every chunk since took as long as it lasts.
            assert_eq!(progress.origin_ns(), 5_000_000_000);
        }
    }

    #[test]
    fn silence_for_want_of_frames_moves_the_origin_later_by_as_long_as_it_lasted() {
        let (mut writer, mut pump, _tape, _clock, progress) = rig(TEN_MS);
        for _ in 0..10 {
            writer.push(&level(0.5, CHUNK));
            pump.step();
        }
        assert_eq!(progress.origin_ns(), 0);
        // Three chunks with nothing in the ring, then half a chunk.
        pump.step();
        pump.step();
        pump.step();
        assert_eq!(progress.origin_ns(), 30_000_000);
        writer.push(&level(0.5, CHUNK / 2));
        pump.step();
        assert_eq!(progress.origin_ns(), 35_000_000);
        // And it stays there once the frames come again.
        for _ in 0..10 {
            writer.push(&level(0.5, CHUNK));
            pump.step();
        }
        assert_eq!(progress.origin_ns(), 35_000_000);
        assert_eq!(progress.silent(), 3 * 480 + 240);
    }

    #[test]
    fn a_card_that_runs_slow_moves_the_origin_later_little_by_little() {
        // Every chunk takes a hundredth of a per cent longer than it lasts.
        let (mut writer, mut pump, _tape, _clock, progress) = rig(TEN_MS + 1_000);
        for _ in 0..1_000 {
            writer.push(&level(0.5, CHUNK));
            pump.step();
        }
        assert_eq!(progress.origin_ns(), 1_000_000);
    }

    #[test]
    fn an_output_that_takes_everything_at_once_is_held_to_the_clock() {
        let (mut writer, mut pump, tape, clock, progress) = rig(0);
        // Ten seconds of audio.
        for _ in 0..1_000 {
            writer.push(&level(0.5, CHUNK));
            pump.step();
        }
        assert_eq!(tape.heard().len(), 480_000 * CHANNELS);
        assert_eq!(progress.silent(), 0);
        // Half a second of head start, the rest a thousandth faster than the clock.
        let passed = clock.mono_ns();
        let expected = 9_500_000_000 * 1_000 / 1_001;
        assert!(passed.abs_diff(expected) < 1_000, "{passed}");
    }

    #[test]
    fn an_output_that_refuses_is_counted_and_time_goes_on() {
        let (mut writer, mut pump, tape, clock, progress) = rig(TEN_MS);
        tape.refuse(true);
        for _ in 0..30 {
            writer.push(&level(0.5, CHUNK));
            pump.step();
        }
        assert_eq!(progress.failures(), 30);
        assert_eq!(progress.writes(), 0);
        assert_eq!(progress.taken(), 30 * 480);
        assert_eq!(clock.mono_ns(), 30 * TEN_MS);
        assert!(tape.heard().is_empty());

        tape.refuse(false);
        writer.push(&level(0.5, CHUNK));
        pump.step();
        assert_eq!(progress.writes(), 1);
        assert_eq!(tape.heard().len(), CHUNK * CHANNELS);
    }

    #[test]
    fn the_pump_stops_when_told() {
        let (_writer, mut pump, tape, _clock, _progress) = rig(TEN_MS);
        let stop = AtomicBool::new(true);
        pump.run(&stop);
        assert!(tape.heard().is_empty());
    }

    #[test]
    fn an_output_nobody_hears_takes_frames_at_the_pace_of_the_clock() {
        let clock = FakeClock::new(FrameTime(0));
        clock.advance_ns(7_000_000);
        let mut output = NullOutput::new(Arc::new(clock.clone()));
        assert_eq!(output.latency(), 0);
        for _ in 0..100 {
            output.write(&level(0.0, CHUNK)).unwrap();
        }
        assert_eq!(clock.mono_ns(), 7_000_000 + 1_000_000_000);
        // Behind (the thread was kept from running): no wait until it has caught up.
        clock.advance_ns(25_000_000);
        output.write(&level(0.0, CHUNK)).unwrap();
        output.write(&level(0.0, CHUNK)).unwrap();
        assert_eq!(clock.mono_ns(), 7_000_000 + 1_025_000_000);
        output.write(&level(0.0, CHUNK)).unwrap();
        assert_eq!(clock.mono_ns(), 7_000_000 + 1_030_000_000);
    }

    #[test]
    fn an_output_nobody_hears_does_not_make_up_for_lost_time() {
        let clock = FakeClock::new(FrameTime(0));
        let mut output = NullOutput::new(Arc::new(clock.clone()));
        for _ in 0..100 {
            output.write(&level(0.0, CHUNK)).unwrap();
        }
        assert_eq!(clock.mono_ns(), 1_000_000_000);
        // The machine stood still for two seconds: a card would not play those 200 chunks
        // in a rush afterwards, and neither does this.
        clock.advance_ns(2_000_000_000);
        output.write(&level(0.0, CHUNK)).unwrap();
        assert_eq!(clock.mono_ns(), 3_000_000_000);
        for _ in 0..100 {
            output.write(&level(0.0, CHUNK)).unwrap();
        }
        assert_eq!(clock.mono_ns(), 4_000_000_000);
    }
}
