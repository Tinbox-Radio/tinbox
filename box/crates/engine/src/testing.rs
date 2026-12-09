//! Made-up audio for the tests: signals whose every sample is known, and a library of them.

use std::{
    collections::HashMap,
    fmt::Write as _,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};

use crate::{
    clock::{Clock, Reading},
    log::{Clip, Content, Edition, Entry, Start},
    output::Output,
    source::{ClipSource, Library, SourceError},
    timing::{CHANNELS, FrameTime, ns_to_frames},
};

/// Clocks that only move when a test moves them, or when something waits on them: a wait
/// is over at once and the time is then what was waited for.
#[derive(Debug, Clone)]
pub struct FakeClock {
    mono_ns: Arc<AtomicU64>,
    /// What the time of day was when the forward-only clock showed zero, in frames.
    wall_at_zero: Arc<AtomicU64>,
}

impl FakeClock {
    /// Clocks that show zero and the time of day `wall`.
    pub fn new(wall: FrameTime) -> Self {
        Self {
            mono_ns: Arc::new(AtomicU64::new(0)),
            wall_at_zero: Arc::new(AtomicU64::new(wall.0)),
        }
    }

    pub fn mono_ns(&self) -> u64 {
        self.mono_ns.load(Ordering::SeqCst)
    }

    pub fn advance_ns(&self, ns: u64) {
        self.mono_ns.fetch_add(ns, Ordering::SeqCst);
    }

    /// Sets the time of day, as chrony does when it finds the clock wrong: `frames` later
    /// or (negative) earlier. The forward-only clock does not notice.
    pub fn step_wall(&self, frames: i64) {
        let wall = FrameTime(self.wall_at_zero.load(Ordering::SeqCst)).shifted(frames);
        self.wall_at_zero.store(wall.0, Ordering::SeqCst);
    }
}

impl Clock for FakeClock {
    fn now(&self) -> Reading {
        let mono_ns = self.mono_ns();
        let passed = ns_to_frames(i64::try_from(mono_ns).unwrap());
        Reading {
            mono_ns,
            wall: FrameTime(self.wall_at_zero.load(Ordering::SeqCst)).shifted(passed),
        }
    }

    fn sleep_until(&self, mono_ns: u64) {
        self.mono_ns.fetch_max(mono_ns, Ordering::SeqCst);
    }
}

/// What a made-up file sounds like.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Signal {
    /// The same value in every sample.
    Level(f32),
    /// Each frame holds its own number in the file, see [`Signal::count`].
    Count,
}

impl Signal {
    /// The value of frame `frame` of a counting file.
    #[expect(clippy::cast_precision_loss, reason = "below 2^20, exact in f32")]
    pub fn count(frame: u64) -> f32 {
        (frame % (1 << 20)) as f32 / (1 << 20) as f32
    }
}

/// A made-up file.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Tone {
    signal: Signal,
    frames: u64,
    breaks_at: Option<u64>,
}

impl Tone {
    pub const fn new(signal: Signal, frames: u64) -> Self {
        Self {
            signal,
            frames,
            breaks_at: None,
        }
    }

    /// Reading past this frame of the file fails.
    pub const fn breaking_at(mut self, frame: u64) -> Self {
        self.breaks_at = Some(frame);
        self
    }

    pub const fn source(self, cue_in: u64) -> ToneSource {
        ToneSource {
            tone: self,
            at: cue_in,
        }
    }
}

#[derive(Debug)]
pub struct ToneSource {
    tone: Tone,
    at: u64,
}

impl ClipSource for ToneSource {
    fn read(&mut self, out: &mut [f32]) -> Result<usize, SourceError> {
        let asked = (out.len() / CHANNELS) as u64;
        let frames = asked.min(self.tone.frames.saturating_sub(self.at));
        if self.tone.breaks_at.is_some_and(|at| self.at + frames > at) {
            return Err(SourceError::Missing);
        }
        for (frame, n) in out.chunks_exact_mut(CHANNELS).zip(0..frames) {
            let value = match self.tone.signal {
                Signal::Level(level) => level,
                Signal::Count => Signal::count(self.at + n),
            };
            frame.fill(value);
        }
        self.at += frames;
        Ok(usize::try_from(frames).unwrap())
    }
}

/// A library of made-up files, found by the name that stands in for their SHA-256.
#[derive(Debug, Default)]
pub struct Shelf {
    tones: HashMap<Arc<str>, Tone>,
    editions: HashMap<Arc<str>, Edition>,
    filler: Vec<Clip>,
    /// Every file opened, in order.
    pub opened: Vec<Arc<str>>,
}

impl Shelf {
    pub fn new() -> Self {
        Self::default()
    }

    /// Puts a file on the shelf.
    pub fn put(&mut self, name: &str, tone: Tone) -> &mut Self {
        self.tones.insert(Arc::from(name), tone);
        self
    }

    /// Takes a file off the shelf: opening it fails from now on.
    pub fn remove(&mut self, name: &str) {
        self.tones.remove(name);
    }

    /// Puts a constant file on the shelf and returns the clip that plays all of it.
    pub fn level(&mut self, name: &str, level: f32, frames: u64) -> Clip {
        self.put(name, Tone::new(Signal::Level(level), frames));
        clip(name, 0, frames, frames)
    }

    pub fn set_edition(&mut self, feed: &str, id: &str, received_at: FrameTime, clip: Clip) {
        self.editions.insert(
            Arc::from(feed),
            Edition {
                feed_id: Arc::from(feed),
                edition_id: Arc::from(id),
                received_at,
                clip,
            },
        );
    }

    pub fn set_filler(&mut self, filler: Vec<Clip>) {
        self.filler = filler;
    }
}

impl Library for Shelf {
    fn open(&mut self, clip: &Clip) -> Result<Box<dyn ClipSource>, SourceError> {
        self.opened.push(Arc::clone(&clip.sha256));
        let tone = self.tones.get(&clip.sha256).ok_or(SourceError::Missing)?;
        Ok(Box::new(tone.source(clip.cue_in)))
    }

    fn edition(&mut self, feed_id: &str) -> Option<Edition> {
        self.editions.get(feed_id).cloned()
    }

    fn filler(&mut self, n: u64) -> Option<Clip> {
        let count = u64::try_from(self.filler.len()).ok()?;
        let index = usize::try_from(n.checked_rem(count)?).ok()?;
        self.filler.get(index).cloned()
    }
}

/// A clip of the file `name`, which is also its item.
pub fn clip(name: &str, cue_in: u64, segue: u64, cue_out: u64) -> Clip {
    Clip {
        item_id: Arc::from(name),
        sha256: Arc::from(name),
        cue_in,
        segue,
        cue_out,
        gain: 1.0,
        flip_right: false,
    }
}

/// A log entry that plays `clip`, with the clip's name as its id.
pub fn entry(start: Start, clip: Clip) -> Entry {
    Entry {
        id: Arc::clone(&clip.item_id),
        start,
        reserve: false,
        content: Content::Clip(clip),
    }
}

/// A folder of a test's own, removed when the test is done.
#[derive(Debug)]
pub struct Scratch(PathBuf);

impl Scratch {
    /// `name` tells the tests' folders apart; two tests must not share one.
    pub fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("tinbox-engine-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    /// Writes a file the way the agent does: whole, under another name, then moved into
    /// place.
    pub fn put(&self, name: &str, text: &str) {
        let path = self.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let new = path.with_extension("new");
        fs::write(&new, text).unwrap();
        fs::rename(&new, &path).unwrap();
    }

    pub fn remove(&self, name: &str) {
        fs::remove_file(self.0.join(name)).unwrap();
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A name that stands in for a SHA-256 on the wire: the name's own bytes in hex, filled up
/// with zeros.
pub fn sha_of(name: &str) -> String {
    let mut hex = String::new();
    for byte in name.bytes() {
        write!(hex, "{byte:02x}").unwrap();
    }
    format!("{hex:0<64}")
}

/// The contract's JSON for a clip that plays one second of the item `name`.
pub fn clip_json(name: &str) -> String {
    format!(
        r#"{{"itemId":"{name}","sha256":"{}","cueInMs":0,"segueMs":1000,"cueOutMs":1000,"gainDb":0,"flipRight":false}}"#,
        sha_of(name)
    )
}

/// The contract's JSON for a day log whose entries follow each other, one per name.
pub fn day_json(
    date: &str,
    version: u32,
    starts: FrameTime,
    ends: FrameTime,
    names: &[&str],
) -> String {
    let stamp = |at: FrameTime| at.to_utc().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let entries: Vec<String> = names
        .iter()
        .map(|name| {
            format!(
                r#"{{"kind":"clip","id":"{name}","start":{{"kind":"follow"}},"reserve":false,"clip":{}}}"#,
                clip_json(name)
            )
        })
        .collect();
    format!(
        r#"{{"stationId":"stn_test","date":"{date}","version":{version},"startsAt":"{}","endsAt":"{}","entries":[{}]}}"#,
        stamp(starts),
        stamp(ends),
        entries.join(",")
    )
}

/// A made-up sound card: an output that keeps what it gets and remembers when. Each write
/// takes `takes_ns` on the fake clock, which is how a card sets the pace; a frame counts
/// as heard the moment its write returns.
#[derive(Debug, Clone)]
pub struct Card {
    clock: FakeClock,
    takes_ns: Arc<AtomicU64>,
    refuses: Arc<AtomicBool>,
    heard: Arc<Mutex<Vec<f32>>>,
    /// The time of day at which each write returned, and the frames it brought.
    returns: Arc<Mutex<Vec<(FrameTime, usize)>>>,
}

impl Card {
    pub fn new(clock: &FakeClock, takes_ns: u64) -> Self {
        Self {
            clock: clock.clone(),
            takes_ns: Arc::new(AtomicU64::new(takes_ns)),
            refuses: Arc::default(),
            heard: Arc::default(),
            returns: Arc::default(),
        }
    }

    /// From now on the card takes nothing (or takes audio again).
    pub fn refuse(&self, refuses: bool) {
        self.refuses.store(refuses, Ordering::SeqCst);
    }

    /// Everything the card took, interleaved.
    pub fn heard(&self) -> Vec<f32> {
        self.heard.lock().unwrap().clone()
    }

    /// The time of day at which the `frame`-th frame the card took was heard.
    pub fn heard_at(&self, frame: usize) -> FrameTime {
        let mut first = 0;
        for (returned, frames) in self.returns.lock().unwrap().iter() {
            if frame < first + frames {
                let before_the_end = (first + frames - 1 - frame) as u64;
                return FrameTime(returned.0 - before_the_end);
            }
            first += frames;
        }
        panic!("the card never took frame {frame}");
    }
}

impl Output for Card {
    fn write(&mut self, samples: &[f32]) -> std::io::Result<()> {
        if self.refuses.load(Ordering::SeqCst) {
            return Err(std::io::ErrorKind::BrokenPipe.into());
        }
        self.clock.advance_ns(self.takes_ns.load(Ordering::SeqCst));
        self.heard.lock().unwrap().extend_from_slice(samples);
        self.returns
            .lock()
            .unwrap()
            .push((self.clock.now().wall, samples.len() / CHANNELS));
        Ok(())
    }

    fn latency(&self) -> u64 {
        0
    }
}
