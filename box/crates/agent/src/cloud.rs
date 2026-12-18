//! The cloud, as the agent sees it: the requests of `/box/v1` and the ways each can end.
//!
//! Everything else in the agent talks to this trait, so all of it is tested against a
//! made-up cloud that fails on purpose. [`crate::http::HttpCloud`] is the real one.

use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use tinbox_contract::box_v1::{
    AccessReply, AccessRequest, Challenge, ChallengeRequest, DayLog, EnrolReply, EnrolRequest,
    LiveAsk, Manifest, OutboxAck, OutboxBatch, Sha256, TokenReply, TokenRequest,
};

/// Why a request got no usable answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloudError {
    /// No answer, or the service is in trouble: no network, a timeout, a connection that
    /// dropped, an answer in the 500s. Trying again later is right.
    Unreachable(String),
    /// The cloud does not take this token or this signature (401): the token ran out, or the
    /// box was taken away or enrolled again elsewhere.
    Unauthorised,
    /// The cloud understood and said no (another answer in the 400s). `code` is the one the
    /// API gives, such as `code_not_valid`, or empty.
    Refused { status: u16, code: String },
    /// The answer is not what the contract says. Trying again will not help until one side
    /// changes.
    Broken(String),
}

impl fmt::Display for CloudError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreachable(why) => write!(f, "the cloud cannot be reached: {why}"),
            Self::Unauthorised => f.write_str("the cloud does not know this box (any more)"),
            Self::Refused { status, code } if code.is_empty() => {
                write!(f, "the cloud refused the request ({status})")
            }
            Self::Refused { status, code } => {
                write!(f, "the cloud refused the request ({status} {code})")
            }
            Self::Broken(why) => write!(f, "the cloud's answer is not understood: {why}"),
        }
    }
}

impl std::error::Error for CloudError {}

/// The answer to asking for the manifest.
#[derive(Debug)]
pub enum ManifestReply {
    /// Nothing changed since the tag that was sent along.
    Same,
    New {
        manifest: Box<Manifest>,
        /// The tag to send along next time; `None` when the cloud gave none.
        etag: Option<String>,
    },
}

/// The answer to asking for a file.
#[derive(Debug)]
pub enum FileReply<B> {
    /// The whole file from its first byte, whatever was asked for.
    Whole(B),
    /// The rest of the file from the byte that was asked for.
    Rest(B),
    /// The cloud has no such file for this box.
    Missing,
    /// The file ends before the byte that was asked for.
    PastEnd,
}

/// The bytes of an answer as they come in.
#[allow(
    async_fn_in_trait,
    reason = "the agent runs on one thread; nothing here is sent across threads"
)]
pub trait Body {
    /// Puts the next piece into `into`, in place of what it held. False at the end.
    async fn chunk(&mut self, into: &mut Vec<u8>) -> Result<bool, CloudError>;
}

/// The requests of `/box/v1` a box makes. `token` is what [`Cloud::token`] answered.
#[allow(
    async_fn_in_trait,
    reason = "the agent runs on one thread; nothing here is sent across threads"
)]
pub trait Cloud {
    type Body: Body;

    async fn enrol(&self, request: &EnrolRequest) -> Result<EnrolReply, CloudError>;
    async fn challenge(&self, request: &ChallengeRequest) -> Result<Challenge, CloudError>;
    async fn token(&self, request: &TokenRequest) -> Result<TokenReply, CloudError>;
    /// Everything the box should hold. With the tag of the manifest it has, the answer is
    /// [`ManifestReply::Same`] when nothing changed.
    async fn manifest(&self, token: &str, etag: Option<&str>) -> Result<ManifestReply, CloudError>;
    /// One day's log, or `None` when the cloud has none for that day.
    async fn day(&self, token: &str, date: NaiveDate) -> Result<Option<DayLog>, CloudError>;
    /// A file's bytes from byte `from` on.
    async fn file(
        &self,
        token: &str,
        sha256: &Sha256,
        from: u64,
    ) -> Result<FileReply<Self::Body>, CloudError>;
    /// Entries of the box's outbox. The answer is the highest number the cloud holds of
    /// that outbox; an entry it had already changes nothing.
    async fn outbox(&self, token: &str, batch: &OutboxBatch) -> Result<OutboxAck, CloudError>;
    /// Whether someone listens to the box now, so that it should send what it plays.
    async fn live(&self, token: &str) -> Result<LiveAsk, CloudError>;
    /// A part of what the box plays, as MP3, with when its first byte came from the encoder
    /// (what played then) where that is known. The answer says whether to go on sending.
    async fn live_part(
        &self,
        token: &str,
        sound: Vec<u8>,
        played_at: Option<DateTime<Utc>>,
    ) -> Result<LiveAsk, CloudError>;
    /// The public key of the box's tunnel; the answer is how the box is reached from afar.
    /// A cloud that offers no such thing answers 404 ([`CloudError::Refused`]).
    async fn access(&self, token: &str, request: &AccessRequest)
    -> Result<AccessReply, CloudError>;
}
