//! The Tinbox audio engine: plays the day log, on the sample.
//!
//! Rules (see box/CLAUDE.md): no allocation, locking or I/O on the audio thread;
//! every queue is bounded; time is passed in, never read from the wall clock inside
//! scheduling logic, so tests run a whole day on a simulated clock.
//!
//! From the log to sound:
//!
//! - [`log`]: the contract's day log, in frames.
//! - [`sequence`]: what plays next. Pure.
//! - [`source`]: where the audio comes from: files through the one decoder, at 48 kHz.
//! - [`voice`] and [`player`]: the mix, a block at a time, for a given instant.
//! - [`render`]: a stretch of a day into a file, without a sound card.
//!
//! And in real time:
//!
//! - [`ring`]: the buffer between rendering and the output.
//! - [`output`]: where the audio goes, and the thread that takes it there.
//! - [`clock`] and [`discipline`]: the machine's clocks, and keeping the engine's count
//!   of frames on them.
//! - [`feeder`]: renders each block for the instant at which it will be heard.
//! - [`state`]: the folder of day logs, bulletins and emergency list the agent writes.
//! - [`live`]: the two threads, running.
//! - [`cli`]: the commands.

pub mod cli;
pub mod clock;
pub mod discipline;
pub mod feeder;
pub mod journal;
pub mod live;
pub mod log;
pub mod output;
pub mod player;
pub mod render;
pub mod ring;
pub mod sequence;
pub mod source;
pub mod state;
pub mod timing;
pub mod voice;

#[cfg(test)]
mod testing;

pub use tinbox_control::CONTROL_PROTOCOL_VERSION;

/// The engine's version, reported over the control socket.
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
