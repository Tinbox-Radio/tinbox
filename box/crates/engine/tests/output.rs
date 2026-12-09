//! The output that is a command, on real processes: what it is given, what happens when
//! it stops, and that it is gone when the engine lets go of it.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    reason = "tests report problems by panicking"
)]

use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
};

use tinbox_engine::{
    clock::{Clock, Reading, SystemClock},
    output::{Backoff, CommandOutput, Output},
    timing::FrameTime,
};

/// A clock that only moves when the test moves it, or when something waits on it.
#[derive(Debug, Default)]
struct Manual(AtomicU64);

impl Clock for Manual {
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

fn scratch(name: &str) -> PathBuf {
    let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("output-{name}"));
    let _ = std::fs::remove_file(&path);
    path
}

#[test]
fn the_command_gets_the_frames_as_little_endian_floats() {
    let file = scratch("floats.raw");
    let clock = Arc::new(SystemClock::new());
    let mut output = CommandOutput::new(format!("cat > {}", file.display()), clock);
    assert_eq!(output.latency(), 9_600);
    assert_eq!(output.starts(), 0);

    let samples = [0.0f32, 1.0, -1.0, 0.5, -0.25, 0.125, 1e-3, -1e-3];
    output.write(&samples).unwrap();
    output.write(&samples[..4]).unwrap();
    assert_eq!(output.starts(), 1);
    // Closes the command's input and waits for it to have written everything.
    output.stop();

    let bytes = std::fs::read(&file).unwrap();
    let heard: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|four| f32::from_le_bytes([four[0], four[1], four[2], four[3]]))
        .collect();
    let mut expected = samples.to_vec();
    expected.extend_from_slice(&samples[..4]);
    assert_eq!(
        heard.iter().map(|s| s.to_bits()).collect::<Vec<_>>(),
        expected.iter().map(|s| s.to_bits()).collect::<Vec<_>>()
    );
    std::fs::remove_file(&file).unwrap();
}

/// Writes until the output refuses: a command that has ended refuses at once, one that
/// has not read yet refuses when it ends (its pipe is full by then, or it ends first).
fn write_until_refused(output: &mut CommandOutput) {
    let chunk = [0.0f32; 960];
    for _ in 0..100_000 {
        if output.write(&chunk).is_err() {
            return;
        }
    }
    panic!("the command never stopped taking audio");
}

#[test]
fn a_command_that_stops_is_started_again_after_a_wait_that_grows() {
    let clock = Arc::new(Manual::default());
    let backoff = Backoff {
        first_ns: 1_000,
        most_ns: 3_000,
    };
    let mut output =
        CommandOutput::new("true", Arc::clone(&clock) as Arc<dyn Clock>).with_backoff(backoff);
    let chunk = [0.0f32; 960];

    write_until_refused(&mut output);
    assert_eq!(output.starts(), 1);
    // Not before the wait is over, however often it is asked.
    for _ in 0..10 {
        assert!(output.write(&chunk).is_err());
    }
    assert_eq!(output.starts(), 1);

    clock.sleep_until(1_000);
    write_until_refused(&mut output);
    assert_eq!(output.starts(), 2);

    // It stopped twice in a row: now the wait is twice as long.
    clock.sleep_until(2_999);
    assert!(output.write(&chunk).is_err());
    assert_eq!(output.starts(), 2);
    clock.sleep_until(3_000);
    write_until_refused(&mut output);
    assert_eq!(output.starts(), 3);

    // And never longer than the most: 3,000 from here, not 4,000.
    clock.sleep_until(5_999);
    assert!(output.write(&chunk).is_err());
    assert_eq!(output.starts(), 3);
    clock.sleep_until(6_000);
    write_until_refused(&mut output);
    assert_eq!(output.starts(), 4);
}

#[test]
fn a_command_that_cannot_be_found_is_tried_again_like_one_that_stopped() {
    let clock = Arc::new(Manual::default());
    let mut output = CommandOutput::new(
        "/nowhere/tinbox-no-such-player",
        Arc::clone(&clock) as Arc<dyn Clock>,
    );
    write_until_refused(&mut output);
    assert_eq!(output.starts(), 1);
    assert!(output.write(&[0.0; 960]).is_err());
    assert_eq!(output.starts(), 1);
    clock.sleep_until(250_000_000);
    write_until_refused(&mut output);
    assert_eq!(output.starts(), 2);
}

#[test]
fn a_command_that_does_not_leave_by_itself_is_ended() {
    let clock = Arc::new(Manual::default());
    // `sleep` never reads its input and does not end when it is closed.
    let mut output = CommandOutput::new("sleep 600", Arc::clone(&clock) as Arc<dyn Clock>);
    output.write(&[0.0; 960]).unwrap();
    assert_eq!(output.starts(), 1);
    // Returns once the command is gone: two seconds of this clock, which pass at once.
    output.stop();
    assert!(clock.now().mono_ns >= 2_000_000_000);
    // Dropping what is already stopped does nothing more.
    drop(output);
}
