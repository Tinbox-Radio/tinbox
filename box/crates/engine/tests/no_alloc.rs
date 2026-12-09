//! The side that feeds the output allocates nothing once it runs: box/CLAUDE.md says so,
//! and this file's allocator counts every time it would not be true.
//!
//! Only in a debug build: the counting allocator is switched off in a release build.

#![cfg(debug_assertions)]
#![allow(
    clippy::panic,
    clippy::unwrap_used,
    reason = "tests report problems by panicking"
)]

use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use assert_no_alloc::{AllocDisabler, assert_no_alloc, violation_count};
use tinbox_engine::{
    clock::{Clock, Reading},
    output::{CHUNK, CommandOutput, NullOutput, Output, Progress, Pump},
    ring::ring,
    timing::FrameTime,
};

#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

/// A clock on which a wait is over at once.
#[derive(Debug, Default)]
struct Quick(AtomicU64);

impl Clock for Quick {
    fn now(&self) -> Reading {
        Reading {
            mono_ns: self.0.load(Ordering::SeqCst),
            wall: FrameTime(0),
        }
    }

    fn sleep_until(&self, mono_ns: u64) {
        self.0.fetch_max(mono_ns, Ordering::SeqCst);
    }
}

/// Runs a pump for a few seconds of audio with the ring full, half full and empty, and
/// returns how often it allocated.
fn allocations_of(output: impl Output) -> u32 {
    let clock = Arc::new(Quick::default());
    let (mut writer, reader) = ring(4 * CHUNK);
    let progress = Arc::new(Progress::default());
    let mut pump = Pump::new(reader, output, clock, Arc::clone(&progress));
    let chunk = vec![0.25f32; CHUNK * 2];

    // The first chunks may allocate: the output starts its command with them.
    for _ in 0..5 {
        writer.push(&chunk);
        pump.step();
    }
    let before = violation_count();
    assert_no_alloc(|| {
        for round in 0..300 {
            match round % 3 {
                0 => writer.push(&chunk),
                1 => writer.push(&chunk[..CHUNK]),
                _ => 0,
            };
            pump.step();
        }
    });
    assert_eq!(progress.writes(), 305);
    assert!(progress.silent() > 0);
    violation_count() - before
}

#[test]
fn the_pump_allocates_nothing_into_an_output_nobody_hears() {
    let clock = Arc::new(Quick::default());
    assert_eq!(allocations_of(NullOutput::new(clock)), 0);
}

#[test]
fn the_pump_allocates_nothing_into_a_command() {
    let clock = Arc::new(Quick::default());
    let output = CommandOutput::new("cat > /dev/null", clock);
    assert_eq!(allocations_of(output), 0);
}

#[test]
fn the_allocator_of_this_file_does_notice_an_allocation() {
    let before = violation_count();
    let kept = assert_no_alloc(|| vec![1u8; 64]);
    assert_eq!(kept.len(), 64);
    assert!(violation_count() > before);
}
