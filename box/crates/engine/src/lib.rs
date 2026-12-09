//! The Tinbox audio engine.
//!
//! Rules (see box/CLAUDE.md): no allocation, locking or I/O on the audio thread;
//! every queue is bounded; time is passed in, never read from the wall clock inside
//! scheduling logic, so tests run a whole day on a simulated clock.

pub mod timing;

pub use tinbox_control::CONTROL_PROTOCOL_VERSION;

/// The engine's version, reported over the control socket.
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
