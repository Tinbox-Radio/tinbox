//! The Tinbox box agent: the box's single line to the cloud.
//!
//! Outbound only, over HTTPS. What the box should hold comes down as a manifest and is
//! fetched into the folders the engine plays from ([`sync`]); what aired, readings and
//! alarms go up through an outbox with sequence numbers (to come: only the rule of its
//! acknowledgement is here so far). The engine never waits for the agent: it plays what
//! is on the disk, and the agent only ever adds whole things to it.
//!
//! - [`identity`], [`enrol`]: who this box is, and how it became that.
//! - [`cloud`], [`http`], [`session`]: the requests of `/box/v1`, over HTTPS, signed in.
//! - [`plan`] (pure), [`store`], [`sync`]: what to fetch first, where it is kept, and the
//!   work of keeping in step.
//! - [`cli`]: the commands.

pub mod backoff;
pub mod cli;
pub mod cloud;
pub mod enrol;
pub mod http;
pub mod identity;
pub mod outbox;
pub mod plan;
pub mod session;
pub mod store;
pub mod sync;
#[cfg(test)]
pub(crate) mod testing;

pub use tinbox_contract::BOX_API_PREFIX;

pub const AGENT_VERSION: &str = env!("CARGO_PKG_VERSION");
