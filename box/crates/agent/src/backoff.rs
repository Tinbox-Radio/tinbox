//! How long to wait before trying again: longer after every failure in a row, up to a
//! limit, and never the same for two boxes, so a cloud that comes back is not met by
//! every box at once.

use std::time::Duration;

/// The wait after the first failure.
pub const FIRST: Duration = Duration::from_secs(2);
/// No wait is longer than this (before the spread).
pub const LONGEST: Duration = Duration::from_mins(5);

/// Failures in a row, and the wait that follows from them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Backoff {
    failures: u32,
}

impl Backoff {
    /// The wait after one more failure: 2 s, 4 s, 8 s and so on up to 5 minutes, spread by
    /// a fifth either way. `random` is any number; the same number gives the same wait.
    pub fn next(&mut self, random: u32) -> Duration {
        let doubled = FIRST.saturating_mul(1_u32.checked_shl(self.failures).unwrap_or(u32::MAX));
        self.failures = self.failures.saturating_add(1).min(31);
        // 800 to 1200 thousandths, in whole numbers: the middle number gives the wait itself.
        let thousandths = 800 + ((u64::from(random) * 401) >> 32);
        doubled
            .min(LONGEST)
            .saturating_mul(u32::try_from(thousandths).unwrap_or(1000))
            / 1000
    }

    /// Something worked: the next failure is a first one again.
    pub const fn reset(&mut self) {
        self.failures = 0;
    }

    #[must_use]
    pub const fn failing(&self) -> bool {
        self.failures > 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The number that gives a wait without spread.
    const MIDDLE: u32 = u32::MAX / 2;

    fn secs(wait: Duration) -> u64 {
        assert_eq!(
            wait.subsec_nanos(),
            0,
            "{wait:?} is not a whole number of seconds"
        );
        wait.as_secs()
    }

    #[test]
    fn every_failure_in_a_row_doubles_the_wait_up_to_five_minutes() {
        let mut backoff = Backoff::default();
        let waits: Vec<u64> = (0..10).map(|_| secs(backoff.next(MIDDLE))).collect();
        assert_eq!(waits, [2, 4, 8, 16, 32, 64, 128, 256, 300, 300]);
        assert!(backoff.failing());
    }

    #[test]
    fn a_success_starts_the_count_again() {
        let mut backoff = Backoff::default();
        backoff.next(MIDDLE);
        backoff.next(MIDDLE);
        backoff.reset();
        assert!(!backoff.failing());
        assert_eq!(secs(backoff.next(MIDDLE)), 2);
    }

    #[test]
    fn the_wait_is_spread_by_a_fifth_either_way() {
        let wait = |random| {
            let mut backoff = Backoff::default();
            backoff.next(random);
            backoff.next(random)
        };
        assert_eq!(wait(0), Duration::from_millis(3200));
        assert_eq!(wait(u32::MAX), Duration::from_millis(4800));
        // Every number in between gives a wait in between, and a larger number never a
        // shorter wait.
        let mut before = wait(0);
        for random in (0..=u32::MAX).step_by(9_999_991) {
            let now = wait(random);
            assert!(now >= before && now <= Duration::from_millis(4800));
            before = now;
        }
    }

    #[test]
    fn a_box_that_fails_for_a_year_still_waits_five_minutes() {
        let mut backoff = Backoff::default();
        let mut last = Duration::ZERO;
        for _ in 0..200_000 {
            last = backoff.next(MIDDLE);
        }
        assert_eq!(secs(last), 300);
    }
}
