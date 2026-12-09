//! The Tinbox box agent: the box's single line to the cloud.
//!
//! Outbound only: HTTPS plus one WebSocket "something changed" poke. Desired state
//! comes down as a manifest; as-run, readings and alarms go up through a SQLite outbox
//! with sequence numbers. Scaffold: only the outbox acknowledgement rule lives here so far.

pub mod outbox;

pub use tinbox_contract::BOX_API_PREFIX;

pub const AGENT_VERSION: &str = env!("CARGO_PKG_VERSION");
