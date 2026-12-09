//! The day log as the engine holds it: the contract's [`DayLog`](box_v1::DayLog) with every
//! duration in frames and every instant in [`FrameTime`].
//!
//! The engine never refuses a log. A value that makes no sense is bent into one that does
//! (cue points out of order, a start time earlier than the one before it), because a box
//! that plays something slightly wrong is better than a box that plays nothing.

use std::sync::Arc;

use tinbox_contract::box_v1;

use crate::timing::{FRAMES_PER_MS, FrameTime};

/// The loudest and the quietest a clip may be played, in decibels. The contract has the
/// same limits; they are applied again here so that no number from outside reaches the mixer
/// unchecked.
const GAIN_DB_RANGE: (f64, f64) = (-60.0, 30.0);

/// One file as it is played.
#[derive(Debug, Clone, PartialEq)]
pub struct Clip {
    /// The library item, for the record of what was played.
    pub item_id: Arc<str>,
    /// The file, by the SHA-256 of its bytes.
    pub sha256: Arc<str>,
    /// First frame played, counted in the decoded audio at 48 kHz.
    pub cue_in: u64,
    /// The frame at which the next entry starts. Never before `cue_in`, never after `cue_out`.
    pub segue: u64,
    /// The frame after the last one played.
    pub cue_out: u64,
    /// Linear gain.
    pub gain: f32,
    /// Turn the right channel over (a file whose channels are out of phase).
    pub flip_right: bool,
}

impl Clip {
    /// Frames from the start of the clip until the next entry starts.
    #[must_use]
    pub const fn until_segue(&self) -> u64 {
        self.segue.saturating_sub(self.cue_in)
    }

    /// Frames from the start of the clip to its end.
    #[must_use]
    pub const fn length(&self) -> u64 {
        self.cue_out.saturating_sub(self.cue_in)
    }
}

impl From<&box_v1::Clip> for Clip {
    fn from(clip: &box_v1::Clip) -> Self {
        let cue_in = clip.cue_in_ms.saturating_mul(FRAMES_PER_MS);
        let cue_out = clip.cue_out_ms.saturating_mul(FRAMES_PER_MS).max(cue_in);
        let segue = clip
            .segue_ms
            .saturating_mul(FRAMES_PER_MS)
            .clamp(cue_in, cue_out);
        Self {
            item_id: Arc::from(clip.item_id.as_str()),
            sha256: Arc::from(clip.sha256.as_str()),
            cue_in,
            segue,
            cue_out,
            gain: gain_from_db(clip.gain_db),
            flip_right: clip.flip_right,
        }
    }
}

/// Decibels to a linear factor, inside the range a clip may have. Not a number: unity.
#[must_use]
pub fn gain_from_db(db: f64) -> f32 {
    if db.is_nan() {
        return 1.0;
    }
    let db = db.clamp(GAIN_DB_RANGE.0, GAIN_DB_RANGE.1);
    #[expect(
        clippy::cast_possible_truncation,
        reason = "between 0.001 and 32, well inside f32"
    )]
    let gain = 10f64.powf(db / 20.0) as f32;
    gain
}

/// When an entry starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Start {
    /// When the entry before it reaches its segue point.
    Follow,
    /// At this instant, on the sample; what is on air is cut.
    Fixed(FrameTime),
    /// When the entry on air at this instant ends, or earlier when everything before it
    /// has played.
    Soft(FrameTime),
}

impl Start {
    /// The instant a fixed or soft start names.
    #[must_use]
    pub const fn anchor(self) -> Option<FrameTime> {
        match self {
            Self::Follow => None,
            Self::Fixed(at) | Self::Soft(at) => Some(at),
        }
    }
}

/// What plays in a bulletin slot without a good bulletin.
#[derive(Debug, Clone, PartialEq)]
pub enum Fallback {
    /// Nothing; the next entry starts at once.
    Skip,
    /// The newest bulletin there is, however old.
    Stale,
    /// This clip.
    Clip(Clip),
}

/// A slot for the newest edition of a feed, chosen when the slot comes up.
#[derive(Debug, Clone, PartialEq)]
pub struct Bulletin {
    pub feed_id: Arc<str>,
    /// How long the slot usually takes, for a box that starts in the middle of a day.
    pub expected: u64,
    /// An edition is good when the cloud received it at or after this instant. `None`: any
    /// edition is good.
    pub fresh_from: Option<FrameTime>,
    pub fallback: Fallback,
    /// Played before and after a bulletin, not around the fallback clip.
    pub intro: Option<Clip>,
    pub outro: Option<Clip>,
}

/// What an entry plays.
#[derive(Debug, Clone, PartialEq)]
pub enum Content {
    Clip(Clip),
    Bulletin(Bulletin),
}

/// One line of the log.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// The same id across versions of the log where it stands for the same planned play.
    pub id: Arc<str>,
    pub start: Start,
    /// Planned past the next fixed start: not missed when it does not play.
    pub reserve: bool,
    pub content: Content,
}

impl Entry {
    /// How long the entry is expected to be on air before the next one starts. Only used
    /// to guess where the day is when the box starts in the middle of it.
    #[must_use]
    pub fn expected(&self) -> u64 {
        match &self.content {
            Content::Clip(clip) => clip.until_segue(),
            Content::Bulletin(bulletin) => bulletin.expected,
        }
    }
}

/// The newest bulletin of a feed.
#[derive(Debug, Clone, PartialEq)]
pub struct Edition {
    pub feed_id: Arc<str>,
    pub edition_id: Arc<str>,
    /// When the cloud received it; a bulletin's age counts from here.
    pub received_at: FrameTime,
    pub clip: Clip,
}

impl From<&box_v1::FeedEdition> for Edition {
    fn from(edition: &box_v1::FeedEdition) -> Self {
        Self {
            feed_id: Arc::from(edition.feed_id.as_str()),
            edition_id: Arc::from(edition.edition_id.as_str()),
            received_at: FrameTime::from(edition.received_at.0),
            clip: Clip::from(&edition.clip),
        }
    }
}

/// One broadcast day.
#[derive(Debug, Clone, PartialEq)]
pub struct Log {
    pub station_id: Arc<str>,
    /// The station's calendar day, `YYYY-MM-DD`.
    pub date: Arc<str>,
    pub version: u64,
    pub starts_at: FrameTime,
    pub ends_at: FrameTime,
    pub entries: Vec<Entry>,
}

impl From<&box_v1::DayLog> for Log {
    fn from(log: &box_v1::DayLog) -> Self {
        let mut entries: Vec<Entry> = log.entries.iter().map(Entry::from).collect();
        put_anchors_in_order(&mut entries);
        Self {
            station_id: Arc::from(log.station_id.as_str()),
            date: Arc::from(log.date.0.format("%Y-%m-%d").to_string()),
            version: log.version.get(),
            starts_at: FrameTime::from(log.starts_at.0),
            ends_at: FrameTime::from(log.ends_at.0),
            entries,
        }
    }
}

impl From<&box_v1::LogEntry> for Entry {
    fn from(entry: &box_v1::LogEntry) -> Self {
        match entry {
            box_v1::LogEntry::ClipEntry(entry) => Self {
                id: Arc::from(entry.id.as_str()),
                start: Start::from(&entry.start),
                reserve: entry.reserve,
                content: Content::Clip(Clip::from(&entry.clip)),
            },
            box_v1::LogEntry::BulletinEntry(entry) => Self {
                id: Arc::from(entry.id.as_str()),
                start: Start::from(&entry.start),
                reserve: entry.reserve,
                content: Content::Bulletin(Bulletin {
                    feed_id: Arc::from(entry.feed_id.as_str()),
                    expected: entry.expected_ms.saturating_mul(FRAMES_PER_MS),
                    fresh_from: entry.fresh_from.as_ref().map(|at| FrameTime::from(at.0)),
                    fallback: Fallback::from(&entry.fallback),
                    intro: entry.intro.as_ref().map(Clip::from),
                    outro: entry.outro.as_ref().map(Clip::from),
                }),
            },
        }
    }
}

impl From<&box_v1::LogStart> for Start {
    fn from(start: &box_v1::LogStart) -> Self {
        match start {
            box_v1::LogStart::Follow(_) => Self::Follow,
            box_v1::LogStart::Fixed(fixed) => Self::Fixed(FrameTime::from(fixed.at.0)),
            box_v1::LogStart::Soft(soft) => Self::Soft(FrameTime::from(soft.at.0)),
        }
    }
}

impl From<&box_v1::BulletinFallback> for Fallback {
    fn from(fallback: &box_v1::BulletinFallback) -> Self {
        match fallback {
            box_v1::BulletinFallback::Skip(_) => Self::Skip,
            box_v1::BulletinFallback::Stale(_) => Self::Stale,
            box_v1::BulletinFallback::Clip(with) => Self::Clip(Clip::from(&with.clip)),
        }
    }
}

/// Fixed and soft starts must not go back in time down the log: the sequencer finds the
/// start that is due by walking forward until one is still to come. A start earlier than
/// the one before it is moved up to it.
pub fn put_anchors_in_order(entries: &mut [Entry]) {
    let mut latest = FrameTime(0);
    for entry in entries {
        match &mut entry.start {
            Start::Follow => {}
            Start::Fixed(at) | Start::Soft(at) => {
                if *at < latest {
                    *at = latest;
                }
                latest = *at;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOLDEN: &str = include_str!("../../../../packages/contract/fixtures/DayLog.json");
    const EDITION: &str = include_str!("../../../../packages/contract/fixtures/FeedEdition.json");

    fn golden() -> Log {
        let log: box_v1::DayLog = serde_json::from_str(GOLDEN).unwrap();
        Log::from(&log)
    }

    #[test]
    fn the_golden_day_log_becomes_frames() {
        let wire: box_v1::DayLog = serde_json::from_str(GOLDEN).unwrap();
        let log = golden();
        assert_eq!(log.entries.len(), wire.entries.len());
        assert_eq!(&*log.date, wire.date.0.to_string());
        assert_eq!(log.starts_at, FrameTime::from(wire.starts_at.0));
        assert!(log.ends_at > log.starts_at);

        let (
            box_v1::LogEntry::ClipEntry(first),
            Entry {
                start: Start::Fixed(at),
                content: Content::Clip(clip),
                ..
            },
        ) = (&wire.entries[0], &log.entries[0])
        else {
            panic!("the fixture starts with a clip at a fixed time");
        };
        let box_v1::LogStart::Fixed(wire_start) = &first.start else {
            panic!("the fixture starts with a clip at a fixed time");
        };
        assert_eq!(*at, FrameTime::from(wire_start.at.0));
        assert!(*at >= log.starts_at && *at < log.ends_at);
        assert_eq!(clip.cue_in, first.clip.cue_in_ms * 48);
        assert_eq!(clip.segue, first.clip.segue_ms * 48);
        assert_eq!(clip.cue_out, first.clip.cue_out_ms * 48);
        assert_eq!(clip.length(), clip.cue_out - clip.cue_in);
        assert_eq!(log.entries[0].expected(), clip.segue - clip.cue_in);
    }

    #[test]
    fn a_bulletin_slot_keeps_its_rules() {
        let log = golden();
        let bulletins: Vec<&Bulletin> = log
            .entries
            .iter()
            .filter_map(|entry| match &entry.content {
                Content::Bulletin(bulletin) => Some(bulletin),
                Content::Clip(_) => None,
            })
            .collect();
        assert_eq!(bulletins.len(), 3);
        assert!(matches!(bulletins[0].fallback, Fallback::Clip(_)));
        assert!(bulletins[0].intro.is_some());
        assert!(bulletins[0].fresh_from.is_some());
        assert!(matches!(bulletins[1].fallback, Fallback::Stale));
        assert!(matches!(bulletins[2].fallback, Fallback::Skip));
        assert!(bulletins.iter().all(|bulletin| bulletin.expected > 0));
    }

    #[test]
    fn an_edition_becomes_frames() {
        let wire: box_v1::FeedEdition = serde_json::from_str(EDITION).unwrap();
        let edition = Edition::from(&wire);
        assert_eq!(&*edition.feed_id, wire.feed_id.as_str());
        assert_eq!(edition.received_at, FrameTime::from(wire.received_at.0));
        assert_eq!(edition.clip.cue_out, wire.clip.cue_out_ms * 48);
    }

    #[test]
    fn gain_is_decibels_inside_the_range() {
        assert!((gain_from_db(0.0) - 1.0).abs() < 1e-6);
        assert!((gain_from_db(-6.0) - 0.501_187).abs() < 1e-5);
        assert!((gain_from_db(20.0) - 10.0).abs() < 1e-4);
        assert!((gain_from_db(-200.0) - 0.001).abs() < 1e-6);
        assert!((gain_from_db(200.0) - 31.622_776).abs() < 1e-3);
        assert!((gain_from_db(f64::NAN) - 1.0).abs() < 1e-6);
        assert!((gain_from_db(f64::INFINITY) - 31.622_776).abs() < 1e-3);
    }

    fn wire_clip(cue_in_ms: u64, segue_ms: u64, cue_out_ms: u64) -> box_v1::Clip {
        serde_json::from_value(serde_json::json!({
            "itemId": "itm_1",
            "sha256": "a".repeat(64),
            "cueInMs": cue_in_ms,
            "segueMs": segue_ms,
            "cueOutMs": cue_out_ms,
            "gainDb": -1.5,
            "flipRight": false,
        }))
        .unwrap()
    }

    #[test]
    fn cue_points_out_of_order_are_bent_into_order() {
        let clip = Clip::from(&wire_clip(1_000, 500, 800));
        assert_eq!(
            (clip.cue_in, clip.segue, clip.cue_out),
            (48_000, 48_000, 48_000)
        );
        assert_eq!(clip.length(), 0);

        let clip = Clip::from(&wire_clip(1_000, 9_000, 3_000));
        assert_eq!(
            (clip.cue_in, clip.segue, clip.cue_out),
            (48_000, 144_000, 144_000)
        );
        assert_eq!(clip.until_segue(), 96_000);
    }

    fn entry(id: &str, start: Start) -> Entry {
        Entry {
            id: Arc::from(id),
            start,
            reserve: false,
            content: Content::Clip(Clip::from(&wire_clip(0, 1_000, 1_000))),
        }
    }

    #[test]
    fn a_start_that_goes_back_in_time_is_moved_up() {
        let mut entries = vec![
            entry("a", Start::Fixed(FrameTime(1_000))),
            entry("b", Start::Follow),
            entry("c", Start::Soft(FrameTime(400))),
            entry("d", Start::Fixed(FrameTime(2_000))),
            entry("e", Start::Fixed(FrameTime(1_500))),
        ];
        put_anchors_in_order(&mut entries);
        let starts: Vec<Start> = entries.iter().map(|entry| entry.start).collect();
        assert_eq!(
            starts,
            [
                Start::Fixed(FrameTime(1_000)),
                Start::Follow,
                Start::Soft(FrameTime(1_000)),
                Start::Fixed(FrameTime(2_000)),
                Start::Fixed(FrameTime(2_000)),
            ]
        );
    }
}
