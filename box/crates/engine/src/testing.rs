//! Made-up audio for the tests: signals whose every sample is known, and a library of them.

use std::{collections::HashMap, sync::Arc};

use crate::{
    log::{Clip, Content, Edition, Entry, Start},
    source::{ClipSource, Library, SourceError},
    timing::{CHANNELS, FrameTime},
};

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
