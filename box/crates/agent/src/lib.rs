//! The Tinbox box agent: the box's single line to the cloud.
//!
//! Outbound only, over HTTPS. What the box should hold comes down as a manifest and is
//! fetched into the folders the engine plays from ([`sync`]); what aired, and how the box
//! itself is doing ([`vitals`]), goes up through an outbox with sequence numbers
//! ([`reports`]). The engine never waits for the agent: it plays what is on the disk and
//! writes down what it played, and the agent only ever adds whole things to the one and
//! reads the other.
//!
//! - [`identity`], [`enrol`]: who this box is, and how it became that.
//! - [`cloud`], [`http`], [`session`]: the requests of `/box/v1`, over HTTPS, signed in.
//! - [`room`], [`plan`] (pure), [`store`], [`sync`]: what the disk is kept for, what to
//!   fetch first, where it is kept, and the work of keeping in step.
//! - [`journal`], [`outbox`], [`reports`]: reading what the engine played, keeping it
//!   until the cloud has it, and the work of sending it.
//! - [`vitals`]: the box's own disk, memory, heat, load and uptime, and which of those
//!   numbers are worth sending.
//! - [`devices`], [`snmp`]: the station's devices (an encoder, a transmitter, a UPS): which
//!   of their numbers are worth sending, and asking for them over SNMP.
//! - [`live`]: what the box plays, sent to the cloud while someone listens to it from afar.
//! - [`cli`]: the commands.

pub mod access;
pub mod backoff;
pub mod cli;
pub mod cloud;
pub mod devices;
pub mod enrol;
pub mod http;
pub mod identity;
pub mod journal;
pub mod live;
pub mod os_release;
pub mod outbox;
pub mod plan;
pub mod reports;
pub mod room;
pub mod session;
pub mod snmp;
pub mod store;
pub mod sync;
pub mod systems;
#[cfg(test)]
pub(crate) mod testing;
pub mod vitals;

pub use tinbox_contract::BOX_API_PREFIX;

pub const AGENT_VERSION: &str = env!("CARGO_PKG_VERSION");
