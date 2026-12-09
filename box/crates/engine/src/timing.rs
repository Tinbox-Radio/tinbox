//! Sample-accurate time arithmetic. Fixed items must start on the sample.
//!
//! The engine counts in frames at [`SAMPLE_RATE`], never in milliseconds or wall-clock
//! types: a millisecond is exactly 48 frames, so every instant the cloud names (whole
//! milliseconds) is a whole frame and nothing is ever rounded.

use std::fmt;

use chrono::{DateTime, Utc};

/// Output sample rate. One rate everywhere; files are resampled when they are opened.
pub const SAMPLE_RATE: u32 = 48_000;

/// Output channels. Everything is stereo; a mono file plays on both sides.
pub const CHANNELS: usize = 2;

/// Frames in one millisecond.
pub const FRAMES_PER_MS: u64 = (SAMPLE_RATE as u64) / 1_000;

/// Milliseconds to a sample offset at [`SAMPLE_RATE`]. Exact for whole milliseconds.
#[must_use]
pub const fn ms_to_samples(ms: u64) -> u64 {
    ms.saturating_mul(SAMPLE_RATE as u64) / 1_000
}

/// Sample offset to whole milliseconds, rounded down.
#[must_use]
pub const fn samples_to_ms(samples: u64) -> u64 {
    samples / FRAMES_PER_MS
}

/// Nanoseconds in a number of frames, rounded down. A frame is 20,833 and a third.
#[must_use]
pub fn frames_to_ns(frames: u64) -> u64 {
    let ns = u128::from(frames) * 1_000_000_000 / u128::from(SAMPLE_RATE);
    u64::try_from(ns).unwrap_or(u64::MAX)
}

/// Frames in a span of nanoseconds, to the nearest frame (a half goes away from zero). A
/// negative span gives a negative count.
#[must_use]
pub fn ns_to_frames(ns: i64) -> i64 {
    let scaled = i128::from(ns) * i128::from(SAMPLE_RATE);
    let frames = (scaled + scaled.signum() * 500_000_000) / 1_000_000_000;
    // A span of nanoseconds holds 20,000 times fewer frames: it always fits.
    i64::try_from(frames).unwrap_or(0)
}

/// An instant: frames since the Unix epoch at [`SAMPLE_RATE`].
///
/// The year 2026 is about 8.5e13 frames; a `u64` lasts twelve million years.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct FrameTime(pub u64);

impl FrameTime {
    /// The instant a number of milliseconds after the Unix epoch.
    #[must_use]
    pub const fn from_unix_ms(ms: u64) -> Self {
        Self(ms.saturating_mul(FRAMES_PER_MS))
    }

    /// Whole milliseconds since the Unix epoch, rounded down.
    #[must_use]
    pub const fn unix_ms(self) -> u64 {
        self.0 / FRAMES_PER_MS
    }

    /// This instant, `frames` later.
    #[must_use]
    pub const fn plus(self, frames: u64) -> Self {
        Self(self.0.saturating_add(frames))
    }

    /// Frames from `earlier` to this instant; zero when `earlier` is not earlier.
    #[must_use]
    pub const fn since(self, earlier: Self) -> u64 {
        self.0.saturating_sub(earlier.0)
    }

    /// This instant moved by `frames`, later or (negative) earlier. Never before 1970.
    #[must_use]
    pub const fn shifted(self, frames: i64) -> Self {
        Self(self.0.saturating_add_signed(frames))
    }

    /// Frames from `other` to this instant: negative when this one is the earlier.
    #[must_use]
    pub fn offset_from(self, other: Self) -> i64 {
        let frames = i128::from(self.0) - i128::from(other.0);
        i64::try_from(frames).unwrap_or(if frames > 0 { i64::MAX } else { i64::MIN })
    }

    /// The instant as the wire's timestamp. An instant chrono cannot hold becomes the epoch.
    #[must_use]
    pub fn to_utc(self) -> DateTime<Utc> {
        i64::try_from(self.unix_ms())
            .ok()
            .and_then(DateTime::from_timestamp_millis)
            .unwrap_or_default()
    }
}

impl From<DateTime<Utc>> for FrameTime {
    /// An instant before 1970 becomes the epoch.
    fn from(at: DateTime<Utc>) -> Self {
        Self::from_unix_ms(u64::try_from(at.timestamp_millis()).unwrap_or(0))
    }
}

impl fmt::Debug for FrameTime {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let within = self.0 % FRAMES_PER_MS;
        write!(
            f,
            "{}+{within}",
            self.to_utc().format("%Y-%m-%dT%H:%M:%S%.3fZ")
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whole_milliseconds_round_trip() {
        for ms in [0, 1, 999, 3_600_000, 86_400_000] {
            assert_eq!(samples_to_ms(ms_to_samples(ms)), ms);
        }
    }

    #[test]
    fn one_day_fits_comfortably() {
        assert_eq!(ms_to_samples(86_400_000), 4_147_200_000);
    }

    #[test]
    fn an_instant_of_the_cloud_is_a_whole_frame() {
        let at = DateTime::parse_from_rfc3339("2026-12-09T13:00:00.123Z")
            .map(|at| at.with_timezone(&Utc))
            .unwrap_or_default();
        let frame = FrameTime::from(at);
        assert_eq!(frame.0 % FRAMES_PER_MS, 0);
        assert_eq!(frame.to_utc(), at);
        assert_eq!(format!("{frame:?}"), "2026-12-09T13:00:00.123Z+0");
        assert_eq!(format!("{:?}", frame.plus(5)), "2026-12-09T13:00:00.123Z+5");
    }

    #[test]
    fn arithmetic_never_wraps() {
        let late = FrameTime(u64::MAX - 1);
        assert_eq!(late.plus(10), FrameTime(u64::MAX));
        assert_eq!(FrameTime(5).since(FrameTime(9)), 0);
        assert_eq!(FrameTime(9).since(FrameTime(5)), 4);
        assert_eq!(FrameTime::from_unix_ms(u64::MAX), FrameTime(u64::MAX));
    }

    #[test]
    fn frames_and_nanoseconds_convert_without_drifting() {
        assert_eq!(frames_to_ns(0), 0);
        assert_eq!(frames_to_ns(3), 62_500);
        assert_eq!(frames_to_ns(48_000), 1_000_000_000);
        // A year of frames is a year of nanoseconds, not a frame less.
        let year = 365 * 86_400;
        assert_eq!(frames_to_ns(year * 48_000), year * 1_000_000_000);
        assert_eq!(frames_to_ns(u64::MAX), u64::MAX);

        assert_eq!(ns_to_frames(1_000_000_000), 48_000);
        assert_eq!(ns_to_frames(-1_000_000_000), -48_000);
        // To the nearest frame, away from zero on a half.
        assert_eq!(ns_to_frames(10_000), 0);
        assert_eq!(ns_to_frames(10_417), 1);
        assert_eq!(ns_to_frames(-10_417), -1);
        assert_eq!(ns_to_frames(31_250), 2);
    }

    #[test]
    fn an_instant_moves_both_ways_and_stops_at_the_ends() {
        assert_eq!(FrameTime(100).shifted(-30), FrameTime(70));
        assert_eq!(FrameTime(100).shifted(30), FrameTime(130));
        assert_eq!(FrameTime(100).shifted(-300), FrameTime(0));
        assert_eq!(FrameTime(u64::MAX).shifted(1), FrameTime(u64::MAX));
        assert_eq!(FrameTime(70).offset_from(FrameTime(100)), -30);
        assert_eq!(FrameTime(100).offset_from(FrameTime(70)), 30);
        assert_eq!(FrameTime(u64::MAX).offset_from(FrameTime(0)), i64::MAX);
        assert_eq!(FrameTime(0).offset_from(FrameTime(u64::MAX)), i64::MIN);
    }

    #[test]
    fn an_instant_before_1970_is_the_epoch() {
        let early = DateTime::from_timestamp_millis(-5).unwrap_or_default();
        assert_eq!(FrameTime::from(early), FrameTime(0));
    }
}
