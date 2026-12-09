//! Keeping the engine's time on the clock.
//!
//! The engine counts frames; the sound card decides how fast they go. A card's crystal is
//! off by a few seconds a day, so "frame n" and "the time of day at which frame n is
//! heard" drift apart: left alone, the news fixed at 08:00:00 would start a second early
//! by the weekend. The discipline keeps the two together. Block by block it is told when
//! the first frame ever rendered would be heard, going by the latest measurement of the
//! output's progress against the clock. It smooths that, and when the engine's time is
//! off it moves it by a few frames before the next block.
//!
//! Moving the time never touches a sound that is playing. It only moves what is still to
//! start: the news starts a few frames earlier or later against the song before it, and on
//! the second against the clock.
//!
//! Pure: no clock is read here, so a test can drift a card for a simulated week.

use crate::timing::FrameTime;

/// How the discipline behaves. In frames, but for `smoothing`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Tuning {
    /// The share of each new measurement in the running error. Small, because a single
    /// measurement is off by as much as the output takes in one gulp (ten milliseconds
    /// either way through `PipeWire`), and the time must not run after that.
    pub smoothing: f64,
    /// A running error up to this is left alone.
    pub deadband: u64,
    /// The most the time is moved before one block.
    pub max_slip: u64,
    /// A measurement this far from the running error is more than the output's gulps can
    /// explain: something moved at once (silence went out for want of frames). After
    /// [`Tuning::STEP_RUN`] of them in a row the running error is set to the measurement,
    /// and the time is brought there `max_slip` at a time.
    pub step: u64,
    /// A measurement further off than this is not drift: the clock was set, or the output
    /// stood still.
    pub jump: u64,
    /// Measurements must be that far off for this many rendered frames before the time
    /// jumps after them. One odd measurement is not followed.
    pub patience: u64,
}

impl Default for Tuning {
    fn default() -> Self {
        Self {
            // The running error takes about 200 blocks (17 seconds) to come round. A card
            // that is 100 parts in a million off is then followed 2 to 4 ms behind.
            smoothing: 0.005,
            // Two milliseconds.
            deadband: 96,
            // Five milliseconds: with blocks of 85 ms that is six per cent, hundreds of
            // times what a crystal is off, so the time is back on the clock in seconds.
            max_slip: 240,
            // Thirty milliseconds, three times the largest gulp.
            step: 1_440,
            // A quarter of a second.
            jump: 12_000,
            // A second.
            patience: 48_000,
        }
    }
}

impl Tuning {
    /// Measurements in a row that must be a [`step`](Self::step) off before they are
    /// believed at once.
    pub const STEP_RUN: u32 = 3;
}

/// What the discipline did to the time before a block.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Correction {
    None,
    /// The first block: the time was taken from the measurements.
    Locked,
    /// Moved by this many frames, later (positive) or earlier.
    Slip(i64),
    /// Set anew, this many frames from where it was.
    Jump(i64),
}

/// The answer for one block.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tick {
    /// The instant at which the block's first frame is heard.
    pub at: FrameTime,
    pub correction: Correction,
}

/// See the module's text.
#[derive(Debug, Clone)]
pub struct Discipline {
    tuning: Tuning,
    /// The instant at which the first frame ever rendered is (or was) heard, as the engine
    /// has it. `None` until the first block.
    epoch: Option<FrameTime>,
    /// The running error: how many frames later the measurements say the epoch is.
    error: f64,
    /// A correction is under way: it goes on until the error is gone, not only until it
    /// is back inside the deadband.
    correcting: bool,
    /// The count of rendered frames at the first of a run of measurements that are a
    /// jump away.
    far_since: Option<u64>,
    /// Measurements in a row that were a step away from the running error.
    step_run: u32,
    slipped: u64,
    jumps: u64,
}

impl Discipline {
    #[must_use]
    pub const fn new(tuning: Tuning) -> Self {
        Self {
            tuning,
            epoch: None,
            error: 0.0,
            correcting: false,
            far_since: None,
            step_run: 0,
            slipped: 0,
            jumps: 0,
        }
    }

    /// The first block has been given its instant.
    #[must_use]
    pub const fn locked(&self) -> bool {
        self.epoch.is_some()
    }

    /// The instant at which the first frame ever rendered is heard, as the engine has it.
    #[must_use]
    pub const fn epoch(&self) -> Option<FrameTime> {
        self.epoch
    }

    /// Frames the time was moved in small steps so far, both directions added up.
    #[must_use]
    pub const fn slipped(&self) -> u64 {
        self.slipped
    }

    /// How often the time was set anew.
    #[must_use]
    pub const fn jumps(&self) -> u64 {
        self.jumps
    }

    /// The running error in frames, to the nearest.
    #[must_use]
    pub fn error(&self) -> i64 {
        whole(self.error)
    }

    /// The instant of the block that starts `rendered` frames after the first frame ever
    /// rendered. `measured` is when that first frame would be heard, going by the output's
    /// progress and the clock right now.
    pub fn next(&mut self, rendered: u64, measured: FrameTime) -> Tick {
        let Some(epoch) = self.epoch else {
            // One measurement, so up to a gulp of the output off; the running error
            // brings that in over the first minute.
            self.epoch = Some(measured);
            return Tick {
                at: measured.plus(rendered),
                correction: Correction::Locked,
            };
        };

        let off = measured.offset_from(epoch);
        let (epoch, correction) = if off.unsigned_abs() > self.tuning.jump {
            let since = *self.far_since.get_or_insert(rendered);
            if rendered.saturating_sub(since) >= self.tuning.patience {
                self.far_since = None;
                self.step_run = 0;
                self.error = 0.0;
                self.correcting = false;
                self.jumps = self.jumps.saturating_add(1);
                (measured, Correction::Jump(off))
            } else {
                // Not believed yet, and kept out of the running error.
                (epoch, Correction::None)
            }
        } else {
            self.far_since = None;
            if (float(off) - self.error).abs() > float(self.tuning.step.cast_signed()) {
                self.step_run = self.step_run.saturating_add(1);
            } else {
                self.step_run = 0;
            }
            if self.step_run >= Tuning::STEP_RUN {
                self.step_run = 0;
                self.error = float(off);
            } else {
                self.error += self.tuning.smoothing * (float(off) - self.error);
            }
            if self.error.abs() > float(self.tuning.deadband.cast_signed()) {
                self.correcting = true;
            }
            let limit = self.tuning.max_slip.cast_signed();
            let step = if self.correcting {
                whole(self.error).clamp(-limit, limit)
            } else {
                0
            };
            if step == 0 {
                self.correcting = false;
                (epoch, Correction::None)
            } else {
                self.error -= float(step);
                self.slipped = self.slipped.saturating_add(step.unsigned_abs());
                (epoch.shifted(step), Correction::Slip(step))
            }
        };
        self.epoch = Some(epoch);
        Tick {
            at: epoch.plus(rendered),
            correction,
        }
    }
}

#[expect(
    clippy::cast_precision_loss,
    reason = "errors are thousands of frames at most, exact in f64"
)]
const fn float(frames: i64) -> f64 {
    frames as f64
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "a float cast saturates; the value is a few thousand frames"
)]
fn whole(frames: f64) -> i64 {
    frames.round() as i64
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    const BLOCK: u64 = 4_096;
    /// Any instant will do.
    const T0: FrameTime = FrameTime(86_400 * 48_000 * 20_000);

    /// A stream of numbers between -1 and 1 that is the same in every run.
    struct Noise(u64);

    impl Noise {
        #[expect(clippy::cast_precision_loss, reason = "24 bits, exact in f64")]
        fn next(&mut self) -> f64 {
            self.0 = self
                .0
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            ((self.0 >> 40) as f64 / f64::from(1 << 23)) - 1.0
        }
    }

    #[test]
    fn the_first_block_takes_its_instant_from_the_measurement() {
        let mut discipline = Discipline::new(Tuning::default());
        assert!(!discipline.locked());
        let tick = discipline.next(0, T0);
        assert_eq!(
            tick,
            Tick {
                at: T0,
                correction: Correction::Locked
            }
        );
        assert!(discipline.locked());
        assert_eq!(discipline.epoch(), Some(T0));
        // From there every block follows the one before.
        let tick = discipline.next(BLOCK, T0);
        assert_eq!(
            tick,
            Tick {
                at: T0.plus(BLOCK),
                correction: Correction::None
            }
        );
    }

    #[test]
    fn measurements_that_jitter_around_the_truth_do_not_move_the_time_much() {
        let mut discipline = Discipline::new(Tuning::default());
        let mut noise = Noise(7);
        let mut rendered = 0;
        discipline.next(rendered, T0);
        // Ten hours of blocks, each measurement up to 10 ms off either way.
        for _ in 0..420_000 {
            rendered += BLOCK;
            let measured = T0.shifted(whole(noise.next() * 480.0));
            let tick = discipline.next(rendered, measured);
            assert!(!matches!(tick.correction, Correction::Jump(_)));
            let off = tick.at.offset_from(T0.plus(rendered));
            assert!(off.abs() <= 144, "{off} frames off after {rendered}");
        }
        assert_eq!(discipline.jumps(), 0);
        // Less than a tenth of a second moved in ten hours.
        assert!(discipline.slipped() < 4_800, "{}", discipline.slipped());
    }

    #[test]
    fn a_card_that_runs_slow_is_followed_a_few_frames_at_a_time() {
        let tuning = Tuning::default();
        let mut discipline = Discipline::new(tuning);
        let mut noise = Noise(3);
        let mut rendered = 0;
        discipline.next(rendered, T0);
        let mut largest = 0;
        // A day at 100 parts in a million: every frame is heard a little later than the
        // count says, 8.6 seconds by the end of the day.
        for _ in 0..1_012_500 {
            rendered += BLOCK;
            let drift = i64::try_from(rendered / 10_000).unwrap();
            let truth = T0.shifted(drift);
            let measured = truth.shifted(whole(noise.next() * 480.0));
            let tick = discipline.next(rendered, measured);
            if let Correction::Slip(step) = tick.correction {
                assert!(step.unsigned_abs() <= tuning.max_slip);
            }
            assert!(!matches!(tick.correction, Correction::Jump(_)));
            largest = largest.max(tick.at.offset_from(truth.plus(rendered)).abs());
        }
        // Never more than five milliseconds from the clock.
        assert!(largest <= 240, "{largest} frames off at the worst");
        // The steps add up to the drift, and a little more for following the jitter.
        let drifted = rendered / 10_000;
        let slipped = discipline.slipped();
        assert!(
            slipped >= drifted - 240 && slipped < drifted + drifted / 10,
            "{slipped} of {drifted}"
        );
    }

    #[test]
    fn a_card_that_runs_fast_is_followed_the_other_way() {
        let mut discipline = Discipline::new(Tuning::default());
        let mut rendered = 0;
        discipline.next(rendered, T0);
        for _ in 0..50_000 {
            rendered += BLOCK;
            let truth = T0.shifted(-i64::try_from(rendered / 10_000).unwrap());
            let tick = discipline.next(rendered, truth);
            let off = tick.at.offset_from(truth.plus(rendered));
            assert!(off.abs() <= 240, "{off}");
        }
        assert!(discipline.slipped() > 15_000);
    }

    #[test]
    fn a_correction_goes_on_until_the_error_is_gone() {
        let tuning = Tuning {
            smoothing: 1.0,
            ..Tuning::default()
        };
        let mut discipline = Discipline::new(tuning);
        discipline.next(0, T0);
        // 500 frames late: two steps of the most allowed, then the rest.
        let truth = T0.shifted(500);
        let steps: Vec<Correction> = (1..=4)
            .map(|block| discipline.next(block * BLOCK, truth).correction)
            .collect();
        assert_eq!(
            steps,
            [
                Correction::Slip(240),
                Correction::Slip(240),
                Correction::Slip(20),
                Correction::None
            ]
        );
        assert_eq!(discipline.epoch(), Some(truth));
        assert_eq!(discipline.slipped(), 500);
        assert_eq!(discipline.error(), 0);
    }

    #[test]
    fn an_error_inside_the_deadband_is_left_alone() {
        let tuning = Tuning {
            smoothing: 1.0,
            ..Tuning::default()
        };
        let mut discipline = Discipline::new(tuning);
        discipline.next(0, T0);
        for block in 1..100 {
            let tick = discipline.next(block * BLOCK, T0.shifted(-96));
            assert_eq!(tick.correction, Correction::None);
        }
        assert_eq!(discipline.error(), -96);
        assert_eq!(discipline.slipped(), 0);
    }

    #[test]
    fn a_step_that_stands_is_brought_in_at_full_speed() {
        let mut discipline = Discipline::new(Tuning::default());
        discipline.next(0, T0);
        // A fifth of a second of silence went out: everything is heard that much later.
        let truth = T0.shifted(9_600);
        let mut corrections = Vec::new();
        for block in 1..=45 {
            corrections.push(discipline.next(block * BLOCK, truth).correction);
        }
        // Two measurements are weighed like any other; the third is believed, and the
        // time is there forty blocks (3.4 seconds) later.
        assert!(corrections[..2].iter().all(|c| *c == Correction::None));
        assert!(
            corrections[2..42]
                .iter()
                .all(|c| *c == Correction::Slip(240))
        );
        assert!(corrections[42..].iter().all(|c| *c == Correction::None));
        assert_eq!(discipline.epoch(), Some(truth));
        assert_eq!(discipline.jumps(), 0);
    }

    #[test]
    fn two_odd_measurements_do_not_make_a_step() {
        let mut discipline = Discipline::new(Tuning::default());
        discipline.next(0, T0);
        for block in 1..=20 {
            let measured = if block <= 2 { T0.shifted(5_000) } else { T0 };
            let tick = discipline.next(block * BLOCK, measured);
            assert_eq!(tick.correction, Correction::None);
        }
        // They pulled the running error like any measurement and were not believed whole.
        assert!(discipline.error() < 96);
        assert_eq!(discipline.slipped(), 0);
    }

    #[test]
    fn one_odd_measurement_is_not_followed() {
        let mut discipline = Discipline::new(Tuning::default());
        discipline.next(0, T0);
        let tick = discipline.next(BLOCK, T0.shifted(3_000_000));
        assert_eq!(tick.at, T0.plus(BLOCK));
        assert_eq!(tick.correction, Correction::None);
        // It left no trace in the running error either.
        for block in 2..200 {
            let tick = discipline.next(block * BLOCK, T0);
            assert_eq!(tick.correction, Correction::None);
        }
        assert_eq!(discipline.error(), 0);
        assert_eq!(discipline.jumps(), 0);
    }

    #[test]
    fn a_clock_that_was_set_is_followed_after_a_second() {
        let mut discipline = Discipline::new(Tuning::default());
        discipline.next(0, T0);
        // The clock goes back by an hour.
        let hour = 3_600 * 48_000;
        let truth = T0.shifted(-hour);
        let mut corrections = Vec::new();
        for block in 1..=13 {
            let tick = discipline.next(block * BLOCK, truth);
            corrections.push(tick.correction);
            if tick.correction == Correction::None {
                assert_eq!(tick.at, T0.plus(block * BLOCK));
            } else {
                assert_eq!(tick.at, truth.plus(block * BLOCK));
            }
        }
        // 48,000 frames after the first measurement that was off: the thirteenth block.
        assert!(corrections[..12].iter().all(|c| *c == Correction::None));
        assert_eq!(corrections[12], Correction::Jump(-hour));
        assert_eq!(discipline.jumps(), 1);
        assert_eq!(discipline.epoch(), Some(truth));
        assert_eq!(
            discipline.next(14 * BLOCK, truth).correction,
            Correction::None
        );
    }

    #[test]
    fn a_jump_must_stand_without_a_break_to_be_followed() {
        let mut discipline = Discipline::new(Tuning::default());
        discipline.next(0, T0);
        let far = T0.shifted(100_000);
        for block in 1..200 {
            // Every tenth measurement is back on the clock.
            let measured = if block % 10 == 0 { T0 } else { far };
            let tick = discipline.next(block * BLOCK, measured);
            assert_eq!(tick.correction, Correction::None);
        }
        assert_eq!(discipline.jumps(), 0);
    }

    proptest! {
        #[test]
        fn the_time_never_moves_by_more_than_a_step_without_a_jump(
            offs in prop::collection::vec(-20_000i64..20_000, 1..400),
            blocks in prop::collection::vec(1u64..10_000, 400),
        ) {
            let tuning = Tuning::default();
            let mut discipline = Discipline::new(tuning);
            let mut rendered = 0;
            let mut last = discipline.next(rendered, T0).at;
            for (off, block) in offs.iter().zip(&blocks) {
                rendered += block;
                let tick = discipline.next(rendered, T0.shifted(*off));
                let moved = tick.at.offset_from(last.plus(*block));
                match tick.correction {
                    Correction::None => prop_assert_eq!(moved, 0),
                    Correction::Slip(step) => {
                        prop_assert_eq!(moved, step);
                        prop_assert!(step != 0 && step.unsigned_abs() <= tuning.max_slip);
                    }
                    Correction::Jump(by) => {
                        prop_assert_eq!(moved, by);
                        prop_assert!(by.unsigned_abs() > tuning.jump);
                    }
                    Correction::Locked => prop_assert!(false, "locked twice"),
                }
                last = tick.at;
            }
        }
    }
}
