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
//! - [`render`] and [`cli`]: a stretch of a day into a file, without a sound card.
//!
//! The loop that feeds a sound card in real time is not here yet.

pub mod cli;
pub mod log;
pub mod player;
pub mod render;
pub mod sequence;
pub mod source;
pub mod timing;
pub mod voice;

#[cfg(test)]
mod testing;

pub use tinbox_control::CONTROL_PROTOCOL_VERSION;

/// The engine's version, reported over the control socket.
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
