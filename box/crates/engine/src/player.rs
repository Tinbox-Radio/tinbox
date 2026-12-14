//! The player: turns the log into sound, a block at a time.
//!
//! [`Player::render`] is given the instant of the block's first frame and fills the block.
//! It never reads a clock, so a whole day can be rendered in minutes and every start can be
//! checked to the frame. It runs on the thread that feeds the sound card's buffer, not on
//! the sound card's own thread: it opens files and may allocate.
//!
//! What it does, at the frame it becomes true:
//!
//! - The entry on air reaches its segue point: the next entry starts at full level while
//!   the old one plays out to its cue out.
//! - A fixed start comes: everything on air has faded over [`Settings::cut_fade`] and stops,
//!   and the fixed entry starts on that frame.
//! - A file ends before its segue point, or breaks: the next entry starts on that frame.
//! - Nothing of the log may play (it ran out before a fixed start, a day without a log, a
//!   run of files that do not open): the emergency list plays. A fixed start cuts it like
//!   anything else; a log that comes back without one waits for the song's segue point.

use std::{collections::VecDeque, fmt, sync::Arc};

use crate::{
    log::{Clip, Content, Entry, Fallback, Log},
    sequence::{Sequencer, Step},
    source::{ClipSource, Library},
    timing::{CHANNELS, FrameTime, SAMPLE_RATE},
    voice::{Cut, Voice},
};

/// Voices that play out after their segue point, at most. One more pushes the oldest out.
pub const TAILS: usize = 4;

/// Events kept until someone takes them. One more pushes the oldest out and is counted.
pub const EVENTS: usize = 1_024;

/// Entries in a row that may be skipped at once because their files do not open. After
/// that each one keeps its place in time, so a box that lost its files does not run
/// through the day's log in a second.
const QUICK_SKIPS: u32 = 3;

/// How many entries may start (and end at once, or not open) on one frame before a frame
/// of sound is made anyway.
const ROUNDS: usize = 64;

/// Emergency clips tried in a row before the box is silent.
const FILLER_TRIES: u32 = 3;

/// A voice stopped after its cut has passed fades out over this, from the level it had
/// come down to: ten milliseconds.
const DECLICK: u64 = 480;

/// How the player behaves around a start. In frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Settings {
    /// The fade-out before a fixed start; it ends on the start's frame. Zero cuts hard.
    pub cut_fade: u64,
    /// Nothing starts when a fixed start would cut it sooner than this.
    pub min_play: u64,
    /// A gap shorter than this stays silent; a longer one gets the emergency list.
    pub min_fill: u64,
    /// A reserve fits before a fixed start when it would be cut by no more than this.
    pub fit_slack: u64,
}

impl Default for Settings {
    fn default() -> Self {
        let second = u64::from(SAMPLE_RATE);
        Self {
            cut_fade: second * 3 / 2,
            min_play: second * 3 / 4,
            min_fill: second,
            // The schedule generator's own tolerance for a song that fits.
            fit_slack: second * 10,
        }
    }
}

/// Which part of an entry a clip is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// The clip of a clip entry.
    Clip,
    /// A bulletin slot's intro.
    Intro,
    /// A bulletin that is good by its slot's rule.
    Bulletin,
    /// A bulletin that is too old, played because the slot says so.
    StaleBulletin,
    /// A bulletin slot's outro.
    Outro,
    /// The clip a bulletin slot plays without a bulletin.
    Fallback,
    /// A clip of the emergency list; it belongs to no entry.
    Filler,
}

/// A clip that went on air, or was meant to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Aired {
    /// The log entry. `None` for the emergency list.
    pub entry: Option<Arc<str>>,
    pub part: Part,
    pub item_id: Arc<str>,
    /// Which bulletin, for a bulletin.
    pub edition_id: Option<Arc<str>>,
}

/// How a clip left the air.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ending {
    /// It reached its segue point, or the end of its audio before that.
    Complete,
    /// It was cut: by a fixed start, or by the engine being stopped.
    Trimmed,
    /// Its file broke while it played.
    Failed,
}

/// Why an entry did not play.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    /// A later entry's start time came first.
    Overtaken,
    /// A bulletin slot without a bulletin it may play, and nothing to play instead.
    NoBulletin,
}

/// What happened, for the record of what was played.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// A clip's first frame is at `at`.
    Started { at: FrameTime, what: Aired },
    /// A clip handed over at `at`, `played` frames after it started. Its tail after the
    /// segue point is not counted.
    Ended {
        at: FrameTime,
        what: Aired,
        started: FrameTime,
        played: u64,
        how: Ending,
    },
    /// A clip did not open, or broke while playing (then an `Ended` follows).
    Failed {
        at: FrameTime,
        what: Aired,
        why: String,
    },
    /// An entry did not play at all.
    Skipped {
        at: FrameTime,
        entry: Arc<str>,
        reserve: bool,
        why: Skip,
    },
    /// Nothing can play: no log entry may start and the emergency list is empty or broken.
    Silence { at: FrameTime },
}

impl fmt::Display for Part {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Clip => "clip",
            Self::Intro => "intro",
            Self::Bulletin => "bulletin",
            Self::StaleBulletin => "stale bulletin",
            Self::Outro => "outro",
            Self::Fallback => "fallback",
            Self::Filler => "emergency",
        })
    }
}

impl fmt::Display for Aired {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} {}", self.part, self.item_id)?;
        if let Some(edition) = &self.edition_id {
            write!(f, " edition {edition}")?;
        }
        if let Some(entry) = &self.entry {
            write!(f, " of {entry}")?;
        }
        Ok(())
    }
}

/// One line for a person reading a render's report.
impl fmt::Display for Event {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Started { at, what } => write!(f, "{at:?} started {what}"),
            Self::Ended {
                at,
                what,
                played,
                how,
                ..
            } => {
                let how = match how {
                    Ending::Complete => "ended",
                    Ending::Trimmed => "was cut",
                    Ending::Failed => "broke",
                };
                let ms = played / crate::timing::FRAMES_PER_MS;
                write!(f, "{at:?} {how} {what} after {ms} ms")
            }
            Self::Failed { at, what, why } => write!(f, "{at:?} failed {what}: {why}"),
            Self::Skipped {
                at,
                entry,
                reserve,
                why,
            } => {
                let why = match why {
                    Skip::Overtaken => "a later start came first",
                    Skip::NoBulletin => "no bulletin to play",
                };
                let reserve = if *reserve { " (reserve)" } else { "" };
                write!(f, "{at:?} skipped {entry}{reserve}: {why}")
            }
            Self::Silence { at } => write!(f, "{at:?} silent: nothing to play"),
        }
    }
}

struct OnAir {
    voice: Voice,
    what: Aired,
    started: FrameTime,
}

/// A part of the entry on air that has not started.
struct Queued {
    what: Aired,
    clip: Clip,
    /// Opened ahead: a bulletin's file is opened before its intro plays.
    source: Option<Box<dyn ClipSource>>,
}

/// Plays a log through a library.
pub struct Player<L> {
    library: L,
    settings: Settings,
    sequencer: Sequencer,
    /// The clip the next one follows.
    on_air: Option<OnAir>,
    /// Clips past their segue point, playing out.
    tails: Vec<Voice>,
    /// The rest of the entry on air.
    queue: VecDeque<Queued>,
    /// The log is not asked before this instant, except by a fixed start.
    hold: Option<FrameTime>,
    /// Entries in a row of which nothing opened.
    failures: u32,
    filler_next: u64,
    /// The emergency list gave nothing; try again at `retry_filler`.
    silent: bool,
    retry_filler: FrameTime,
    events: VecDeque<Event>,
    lost_events: u64,
    scratch: Vec<f32>,
}

impl<L> fmt::Debug for Player<L> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Player")
            .field("settings", &self.settings)
            .field("cursor", &self.sequencer.cursor())
            .field("on_air", &self.on_air.as_ref().map(|on| &on.what))
            .field("tails", &self.tails.len())
            .field("hold", &self.hold)
            .field("events", &self.events.len())
            .field("lost_events", &self.lost_events)
            .finish_non_exhaustive()
    }
}

impl<L: Library> Player<L> {
    #[must_use]
    pub fn new(library: L, settings: Settings) -> Self {
        Self {
            library,
            settings,
            sequencer: Sequencer::new(),
            on_air: None,
            tails: Vec::with_capacity(TAILS + 1),
            queue: VecDeque::with_capacity(3),
            hold: None,
            failures: 0,
            filler_next: 0,
            silent: false,
            retry_filler: FrameTime(0),
            events: VecDeque::with_capacity(EVENTS),
            lost_events: 0,
            scratch: Vec::new(),
        }
    }

    /// The library, to give it new bulletins or another emergency list.
    pub const fn library(&mut self) -> &mut L {
        &mut self.library
    }

    /// The log and the place in it.
    #[must_use]
    pub const fn sequencer(&self) -> &Sequencer {
        &self.sequencer
    }

    /// What the next entry follows: the clip on air, not the ones playing out under it.
    #[must_use]
    pub fn on_air(&self) -> Option<&Aired> {
        self.on_air.as_ref().map(|on| &on.what)
    }

    /// Puts the days the box has in place, in their order: today, and tomorrow when it is
    /// there, so that the last song of a day runs into the next day without a gap. See
    /// [`load_entries`](Self::load_entries).
    pub fn load(&mut self, days: &[&Log], now: FrameTime) {
        let entries = days
            .iter()
            .flat_map(|day| day.entries.iter().cloned())
            .collect();
        let not_before = days.first().map_or(now, |day| day.starts_at);
        self.load_entries(entries, not_before, now);
    }

    /// Puts a log in place: the first one, or a new version while the old one plays. What
    /// is on air plays on. The place in the new log is the entry after the one on air; a
    /// log that does not have it is entered by the time, see [`Sequencer::replace`].
    pub fn load_entries(&mut self, entries: Vec<Entry>, not_before: FrameTime, now: FrameTime) {
        self.sequencer.replace(entries, not_before, now);
        self.hold = None;
        self.failures = 0;
    }

    /// The clock has jumped (it was set, or the output stood still for a while): finds the
    /// place in the log again by the time, as a box that starts in the middle of a day
    /// does. What is on air plays on; see [`Sequencer::seek`] for what follows it.
    ///
    /// Blocks may then go on from any instant, earlier or later than the last one. For a
    /// step of a few milliseconds this is not needed: every rule holds across it.
    pub fn resync(&mut self, now: FrameTime) {
        self.sequencer.seek(now);
        self.hold = None;
        self.failures = 0;
        // By the old clock; on the new one that instant may be hours away.
        self.retry_filler = FrameTime(0);
    }

    /// The engine is stopping: the clip on air ends at `now`, cut, and nothing plays after
    /// it. `now` is the instant the next block would have had, so the clip's `played` runs
    /// to there: what was rendered, of which the last half second or so (the frames still
    /// on their way to the output) is heard by nobody.
    ///
    /// What plays out under the clip on air has said its end already. An engine that is
    /// ended without being asked says nothing: its last clip started and never ended.
    pub fn stop(&mut self, now: FrameTime) {
        if let Some(on) = self.on_air.take() {
            self.emit(Event::Ended {
                at: now,
                what: on.what,
                started: on.started,
                played: on.voice.played(),
                how: Ending::Trimmed,
            });
        }
        self.tails.clear();
        self.queue.clear();
    }

    /// Takes the oldest event that has not been taken.
    pub fn pop_event(&mut self) -> Option<Event> {
        self.events.pop_front()
    }

    /// How many events were pushed out because nobody took them. Never goes down.
    #[must_use]
    pub const fn lost_events(&self) -> u64 {
        self.lost_events
    }

    /// Fills `out` (interleaved stereo at 48 kHz) with what plays from the instant `at`.
    /// Blocks follow each other: the next `at` is this one plus the frames of `out`, give
    /// or take the few milliseconds by which the engine's time is kept on the clock (the
    /// sound goes on without a break; only what is still to start moves). After a larger
    /// step, call [`resync`](Self::resync) first.
    pub fn render(&mut self, at: FrameTime, out: &mut [f32]) {
        out.fill(0.0);
        let frames = out.len() / CHANNELS;
        if self.scratch.len() < frames * CHANNELS {
            self.scratch.resize(frames * CHANNELS, 0.0);
        }
        let mut done = 0;
        let mut stalled = 0;
        while done < frames {
            let now = at.plus(done as u64);
            self.settle(now);

            let cut = self.cut();
            let mut span = (frames - done) as u64;
            if let Some(cut) = cut.filter(|cut| *cut > now) {
                span = span.min(cut.since(now));
            }
            match &self.on_air {
                Some(on) => span = span.min(on.voice.frames_to_segue().max(1)),
                None if self.retry_filler > now => span = span.min(self.retry_filler.since(now)),
                None => {}
            }
            let span = usize::try_from(span).map_or(frames - done, |span| span.max(1));
            let fade = cut.filter(|_| self.settings.cut_fade > 0).map(|cut| Cut {
                frames_until: cut.since(now),
                fade: self.settings.cut_fade,
            });

            let mixed = self.mix(&mut out[done * CHANNELS..(done + span) * CHANNELS], fade);
            done += mixed;
            // A file that ends on the frame it starts makes no sound and no progress; the
            // next round starts what follows it. This only guards against that never ending.
            stalled = if mixed == 0 { stalled + 1 } else { 0 };
            if stalled > ROUNDS {
                done += 1;
                stalled = 0;
            }
        }
        for sample in out {
            *sample = if sample.is_finite() {
                sample.clamp(-1.0, 1.0)
            } else {
                0.0
            };
        }
    }

    /// The instant everything on air stops: the next fixed start, or the end of a hold.
    fn cut(&self) -> Option<FrameTime> {
        match (self.sequencer.next_cut(), self.hold) {
            (Some(cut), Some(hold)) => Some(cut.min(hold)),
            (cut, hold) => cut.or(hold),
        }
    }

    /// Does everything that is due at `now`, until the clip on air has frames to play.
    fn settle(&mut self, now: FrameTime) {
        for _ in 0..ROUNDS {
            self.hand_over(now);
            self.stop_at_cut(now);
            self.ask_the_log(now);
            self.fill(now);
            let again = self.on_air.as_ref().is_some_and(|on| on.voice.at_segue());
            if !again {
                break;
            }
        }
    }

    /// The clip on air has reached its segue point: it plays out and makes room.
    fn hand_over(&mut self, now: FrameTime) {
        if !self.on_air.as_ref().is_some_and(|on| on.voice.at_segue()) {
            return;
        }
        let Some(on) = self.on_air.take() else {
            return;
        };
        let how = match on.voice.failure() {
            Some(e) => {
                let why = e.to_string();
                self.emit(Event::Failed {
                    at: now,
                    what: on.what.clone(),
                    why,
                });
                Ending::Failed
            }
            None => Ending::Complete,
        };
        self.retire(on, now, how, None);
    }

    /// A fixed start or the end of a hold has come: everything on air stops.
    fn stop_at_cut(&mut self, now: FrameTime) {
        let Some(cut) = self.cut().filter(|cut| *cut <= now) else {
            return;
        };
        // On time, what was still sounding has faded to nothing and stops dead. Late, it
        // goes on down from where it was: its full level when a log came with a fixed start
        // already past, nearly nothing when the clock was set a little ahead over the cut.
        let late = cut < now;
        if late {
            for tail in &mut self.tails {
                tail.fade_out_after_cut(DECLICK);
            }
        } else {
            self.tails.clear();
        }
        if let Some(mut on) = self.on_air.take() {
            if late {
                on.voice.fade_out_after_cut(DECLICK);
            } else {
                on.voice.fade_out(0);
            }
            self.retire(on, now, Ending::Trimmed, None);
        }
        self.queue.clear();
        if self.hold.is_some_and(|hold| hold <= now) {
            self.hold = None;
        }
    }

    /// Starts what the log says starts now, when nothing of the log is on air.
    fn ask_the_log(&mut self, now: FrameTime) {
        // A song of the emergency list is not cut when the log comes back (a box that has
        // just been given its days, a day log that arrives late): the log goes on at the
        // song's segue point. Only a fixed start cuts it, as it cuts anything on air.
        if self.on_air.is_some() {
            return;
        }
        let fixed_due = self.sequencer.next_cut().is_some_and(|cut| cut <= now);
        if self.hold.is_some_and(|hold| now < hold) && !fixed_due {
            return;
        }
        self.hold = None;
        // A fixed start so near that what would start now is cut at once: better nothing.
        // What ends by the cut on its own (a short ident before the news) does start.
        let min_play = self.settings.min_play;
        let too_close = |cut: Option<FrameTime>, needs: u64| {
            cut.filter(|cut| cut.since(now) < min_play && needs > cut.since(now))
        };

        for _ in 0..ROUNDS {
            if let Some(next) = self.queue.front() {
                // The rest of the entry on air.
                let needs = next.clip.until_segue();
                if let Some(cut) = too_close(self.sequencer.next_cut(), needs) {
                    self.hold = Some(cut);
                    return;
                }
                if self.start_from_queue(now) {
                    return;
                }
            }
            match self.sequencer.decide(now) {
                Step::Empty => return,
                Step::Wait { until } => {
                    self.hold = Some(until);
                    return;
                }
                Step::Play { index } => {
                    let index = self.reserve_that_fits(index, now);
                    let needs = self
                        .sequencer
                        .entries()
                        .get(index)
                        .map_or(0, Entry::expected);
                    if let Some(cut) = too_close(self.sequencer.cut_after(index), needs) {
                        self.hold = Some(cut);
                        return;
                    }
                    self.begin(index, now);
                    if self.on_air.is_some() || self.hold.is_some() {
                        return;
                    }
                }
            }
        }
    }

    /// A reserve that a fixed start would cut gives way to the first reserve after it that
    /// ends by that start (give or take [`Settings::fit_slack`]); the ones passed over are
    /// said to be overtaken. When none fits, the first plays and is cut. Only reserves are
    /// passed over: they are planned past the hour's end to be dropped, entries before them
    /// are not.
    fn reserve_that_fits(&self, index: usize, now: FrameTime) -> usize {
        let entries = self.sequencer.entries();
        let Some(cut) = self.sequencer.cut_after(index) else {
            return index;
        };
        let room = cut.since(now).saturating_add(self.settings.fit_slack);
        let song = |entry: &Entry| entry.reserve && matches!(entry.content, Content::Clip(_));
        let fits = |entry: &Entry| entry.expected() <= room;
        match entries.get(index) {
            Some(entry) if song(entry) && !fits(entry) => {}
            _ => return index,
        }
        for (later, entry) in entries.iter().enumerate().skip(index + 1) {
            if !song(entry) || self.sequencer.cut_after(later) != Some(cut) {
                break;
            }
            if fits(entry) {
                return later;
            }
        }
        index
    }

    /// Takes the entry at `index` from the log and starts its first part.
    fn begin(&mut self, index: usize, now: FrameTime) {
        let cursor = self.sequencer.cursor();
        let Self {
            sequencer,
            events,
            lost_events,
            ..
        } = self;
        for skipped in sequencer.entries().get(cursor..index).unwrap_or_default() {
            push(
                events,
                lost_events,
                Event::Skipped {
                    at: now,
                    entry: Arc::clone(&skipped.id),
                    reserve: skipped.reserve,
                    why: Skip::Overtaken,
                },
            );
        }
        let Some(entry) = self.sequencer.entries().get(index).cloned() else {
            return;
        };
        self.sequencer.take(index);

        let should_sound = self.expand(&entry, now);
        if self.start_from_queue(now) {
            self.failures = 0;
            return;
        }
        if should_sound {
            self.failures = self.failures.saturating_add(1);
            if self.failures > QUICK_SKIPS {
                // Too many in a row: this one keeps its place in time, with the
                // emergency list on air, and the next one is tried when it would have ended.
                let place = entry.expected().max(self.settings.min_fill);
                self.hold = Some(now.plus(place));
            }
        }
    }

    /// Lines up the parts of an entry. Returns whether the entry should make sound: a
    /// bulletin slot without a bulletin and with nothing to play instead should not.
    fn expand(&mut self, entry: &Entry, now: FrameTime) -> bool {
        let part = |part: Part, clip: &Clip, edition_id: Option<&Arc<str>>| Aired {
            entry: Some(Arc::clone(&entry.id)),
            part,
            item_id: Arc::clone(&clip.item_id),
            edition_id: edition_id.cloned(),
        };
        let bulletin = match &entry.content {
            Content::Clip(clip) => {
                self.queue.push_back(Queued {
                    what: part(Part::Clip, clip, None),
                    clip: clip.clone(),
                    source: None,
                });
                return true;
            }
            Content::Bulletin(bulletin) => bulletin,
        };

        let newest = self.library.edition(&bulletin.feed_id);
        let chosen = newest.and_then(|edition| {
            let good = bulletin
                .fresh_from
                .is_none_or(|from| edition.received_at >= from);
            if good {
                Some((Part::Bulletin, edition))
            } else if matches!(bulletin.fallback, Fallback::Stale) {
                Some((Part::StaleBulletin, edition))
            } else {
                None
            }
        });
        // The bulletin's file is opened now: an intro must not announce a bulletin that
        // then does not play.
        let mut broken = false;
        let opened = chosen.and_then(|(kind, edition)| {
            let what = part(kind, &edition.clip, Some(&edition.edition_id));
            match self.library.open(&edition.clip) {
                Ok(source) => Some((what, edition.clip, source)),
                Err(e) => {
                    broken = true;
                    self.emit(Event::Failed {
                        at: now,
                        what,
                        why: e.to_string(),
                    });
                    None
                }
            }
        });

        match (opened, &bulletin.fallback) {
            (Some((what, clip, source)), _) => {
                if let Some(intro) = &bulletin.intro {
                    self.queue.push_back(Queued {
                        what: part(Part::Intro, intro, None),
                        clip: intro.clone(),
                        source: None,
                    });
                }
                self.queue.push_back(Queued {
                    what,
                    clip,
                    source: Some(source),
                });
                if let Some(outro) = &bulletin.outro {
                    self.queue.push_back(Queued {
                        what: part(Part::Outro, outro, None),
                        clip: outro.clone(),
                        source: None,
                    });
                }
                true
            }
            (None, Fallback::Clip(clip)) => {
                self.queue.push_back(Queued {
                    what: part(Part::Fallback, clip, None),
                    clip: clip.clone(),
                    source: None,
                });
                true
            }
            (None, Fallback::Skip | Fallback::Stale) => {
                self.emit(Event::Skipped {
                    at: now,
                    entry: Arc::clone(&entry.id),
                    reserve: entry.reserve,
                    why: Skip::NoBulletin,
                });
                broken
            }
        }
    }

    /// Starts the first queued part that opens. `false` when none is left.
    fn start_from_queue(&mut self, now: FrameTime) -> bool {
        while let Some(queued) = self.queue.pop_front() {
            let source = match queued.source {
                Some(source) => Ok(source),
                None => self.library.open(&queued.clip),
            };
            match source {
                Ok(source) => {
                    self.put_on_air(Voice::new(&queued.clip, source), queued.what, now);
                    return true;
                }
                Err(e) => self.emit(Event::Failed {
                    at: now,
                    what: queued.what,
                    why: e.to_string(),
                }),
            }
        }
        false
    }

    /// With nothing on air and a gap worth filling, starts the emergency list.
    fn fill(&mut self, now: FrameTime) {
        if self.on_air.is_some() || now < self.retry_filler {
            return;
        }
        let gap_ends = self.cut();
        if gap_ends.is_some_and(|end| end.since(now) < self.settings.min_fill) {
            return;
        }
        for _ in 0..FILLER_TRIES {
            let Some(clip) = self.library.filler(self.filler_next) else {
                break;
            };
            self.filler_next = self.filler_next.wrapping_add(1);
            let what = Aired {
                entry: None,
                part: Part::Filler,
                item_id: Arc::clone(&clip.item_id),
                edition_id: None,
            };
            match self.library.open(&clip) {
                Ok(source) => {
                    self.put_on_air(Voice::new(&clip, source), what, now);
                    return;
                }
                // Said once per silence, not at every try.
                Err(e) if !self.silent => self.emit(Event::Failed {
                    at: now,
                    what,
                    why: e.to_string(),
                }),
                Err(_) => {}
            }
        }
        if !self.silent {
            self.silent = true;
            self.emit(Event::Silence { at: now });
        }
        self.retry_filler = now.plus(u64::from(SAMPLE_RATE));
    }

    fn put_on_air(&mut self, voice: Voice, what: Aired, now: FrameTime) {
        // Nothing is on air here: what was has reached its segue point or been cut. Should
        // that ever change, the old clip fades out rather than stopping dead.
        if let Some(old) = self.on_air.take() {
            self.retire(old, now, Ending::Trimmed, Some(self.settings.cut_fade));
        }
        self.emit(Event::Started {
            at: now,
            what: what.clone(),
        });
        self.on_air = Some(OnAir {
            voice,
            what,
            started: now,
        });
        self.silent = false;
    }

    /// Takes a clip off the air and says so. It plays out as it is, or fades over `fade`
    /// frames when one is given (none of it is left at zero).
    fn retire(&mut self, mut on: OnAir, now: FrameTime, how: Ending, fade: Option<u64>) {
        self.emit(Event::Ended {
            at: now,
            what: on.what,
            started: on.started,
            played: on.voice.played(),
            how,
        });
        if let Some(fade) = fade {
            on.voice.fade_out(fade);
        }
        self.push_tail(on.voice);
    }

    fn push_tail(&mut self, voice: Voice) {
        if voice.finished() {
            return;
        }
        if self.tails.len() >= TAILS {
            self.tails.remove(0);
        }
        self.tails.push(voice);
    }

    fn emit(&mut self, event: Event) {
        push(&mut self.events, &mut self.lost_events, event);
    }

    /// Adds every voice to `out`. Returns how many frames stand: fewer than `out` holds
    /// when the clip on air ran out of audio, and what follows it must start there.
    fn mix(&mut self, out: &mut [f32], cut: Option<Cut>) -> usize {
        let scratch = &mut self.scratch[..out.len()];
        let mut frames = out.len() / CHANNELS;
        if let Some(on) = &mut self.on_air {
            frames = on.voice.mix(out, scratch, cut);
        }
        let stands = &mut out[..frames * CHANNELS];
        for tail in &mut self.tails {
            tail.mix(stands, scratch, cut);
        }
        self.tails.retain(|tail| !tail.finished());
        frames
    }
}

fn push(events: &mut VecDeque<Event>, lost: &mut u64, event: Event) {
    if events.len() >= EVENTS {
        events.pop_front();
        *lost = lost.saturating_add(1);
    }
    events.push_back(event);
}

#[cfg(test)]
mod tests;
