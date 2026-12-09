//! The clocks the engine reads, in one place. Everything else is told the time, so a test
//! can make a day pass in a second and say exactly what the clocks showed.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::timing::FrameTime;

/// Both clocks, read together.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reading {
    /// Nanoseconds on a clock that only goes forward and is never set.
    pub mono_ns: u64,
    /// The time of day, which the box keeps on the second with chrony. It can be set.
    pub wall: FrameTime,
}

/// Where the engine's two threads get the time and wait for it.
pub trait Clock: Send + Sync {
    fn now(&self) -> Reading;

    /// Returns when the forward-only clock shows `mono_ns`: at once when it already does.
    fn sleep_until(&self, mono_ns: u64);
}

/// The machine's clocks.
#[derive(Debug, Clone, Copy)]
pub struct SystemClock {
    started: Instant,
}

impl SystemClock {
    #[must_use]
    pub fn new() -> Self {
        Self {
            started: Instant::now(),
        }
    }
}

impl Default for SystemClock {
    fn default() -> Self {
        Self::new()
    }
}

impl Clock for SystemClock {
    fn now(&self) -> Reading {
        let mono_ns = u64::try_from(self.started.elapsed().as_nanos()).unwrap_or(u64::MAX);
        // A clock set before 1970 reads as 1970; the discipline then follows it back.
        let since_1970 = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let frames = since_1970.as_nanos() * 48 / 1_000_000;
        Reading {
            mono_ns,
            wall: FrameTime(u64::try_from(frames).unwrap_or(u64::MAX)),
        }
    }

    fn sleep_until(&self, mono_ns: u64) {
        let now = u64::try_from(self.started.elapsed().as_nanos()).unwrap_or(u64::MAX);
        if let Some(wait) = mono_ns.checked_sub(now).filter(|wait| *wait > 0) {
            std::thread::sleep(Duration::from_nanos(wait));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timing::SAMPLE_RATE;

    #[test]
    fn the_machines_clocks_go_forward_and_know_the_year() {
        let clock = SystemClock::new();
        let first = clock.now();
        // A wait for an instant that has passed returns at once.
        clock.sleep_until(0);
        clock.sleep_until(first.mono_ns + 2_000_000);
        let second = clock.now();
        assert!(second.mono_ns >= first.mono_ns + 2_000_000);
        assert!(second.wall >= first.wall);
        // After 2025, before 2100.
        let year = u64::from(SAMPLE_RATE) * 86_400 * 365;
        assert!(first.wall.0 > 55 * year && first.wall.0 < 131 * year);
    }
}
