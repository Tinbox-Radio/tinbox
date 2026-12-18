//! The cloud over HTTPS.
//!
//! One client for the life of the agent. Every wait has an end: connecting, each read, and
//! every request that is not a file as a whole. An answer is read up to a limit, so nothing
//! the other side sends can fill the box's memory.

use std::{fmt, time::Duration};

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use reqwest::{
    Client, Method, RequestBuilder, Response, StatusCode, Url,
    header::{AUTHORIZATION, CONTENT_RANGE, CONTENT_TYPE, ETAG, IF_NONE_MATCH, RANGE},
    redirect,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tinbox_contract::{
    BOX_API_PREFIX,
    box_v1::{
        AccessReply, AccessRequest, Challenge, ChallengeRequest, DayLog, EnrolReply, EnrolRequest,
        LiveAsk, Manifest, OutboxAck, OutboxBatch, Sha256, TokenReply, TokenRequest,
    },
};

use crate::{
    AGENT_VERSION,
    cloud::{Body, Cloud, CloudError, FileReply, ManifestReply},
};

/// Reaching the cloud's address may take this long.
const CONNECT: Duration = Duration::from_secs(10);
/// The longest silence in the middle of an answer.
const READ: Duration = Duration::from_secs(30);
/// A request that is not a file, from the first byte sent to the last received.
const REQUEST: Duration = Duration::from_mins(1);
/// A part of the live sound is a second of it: one that takes longer than this is late anyway.
const LIVE_REQUEST: Duration = Duration::from_secs(10);
/// The answer to a question about listening is a few bytes.
const LIVE_ANSWER: usize = 1024;
/// How a box is reached: a tunnel and fifty keys at most.
const ACCESS_ANSWER: usize = 256 * 1024;

/// A day's log is refused by the engine over 16 MiB; nothing small is larger.
const SMALL_ANSWER: usize = 16 * 1024 * 1024;
/// A manifest that lists 200,000 files is about 20 MiB.
const MANIFEST_ANSWER: usize = 64 * 1024 * 1024;
/// As much of an answer that says no as is read to find its code.
const ERROR_ANSWER: usize = 64 * 1024;

/// Why an address cannot be the cloud's.
#[derive(Debug)]
pub enum AddressError {
    NotAnAddress(String),
    /// Only HTTPS, except to this machine itself (a test, a bench).
    NotSecure(String),
    Client(String),
}

impl fmt::Display for AddressError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAnAddress(why) => write!(f, "this is not an address: {why}"),
            Self::NotSecure(address) => write!(
                f,
                "{address} is not https: the cloud is only spoken to over https"
            ),
            Self::Client(why) => write!(f, "cannot set up the connection: {why}"),
        }
    }
}

impl std::error::Error for AddressError {}

/// The cloud at an address such as `https://app.tinbox.example`.
#[derive(Debug, Clone)]
pub struct HttpCloud {
    /// Without a slash at the end.
    base: String,
    client: Client,
}

impl HttpCloud {
    pub fn new(address: &str) -> Result<Self, AddressError> {
        let url = Url::parse(address).map_err(|e| AddressError::NotAnAddress(e.to_string()))?;
        let local = matches!(
            url.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
        );
        match url.scheme() {
            "https" => {}
            "http" if local => {}
            _ => return Err(AddressError::NotSecure(address.to_owned())),
        }
        if url.query().is_some() || url.fragment().is_some() || !url.username().is_empty() {
            return Err(AddressError::NotAnAddress(
                "only a scheme, a host and a path".into(),
            ));
        }
        let mut builder = Client::builder()
            .user_agent(format!("tinbox-agent/{AGENT_VERSION}"))
            .connect_timeout(CONNECT)
            .read_timeout(READ)
            // The token goes to the address the box enrolled at and nowhere else.
            .redirect(redirect::Policy::none())
            .https_only(!local);
        if local {
            // This machine is never behind the proxy the environment names.
            builder = builder.no_proxy();
        }
        let client = builder
            .build()
            .map_err(|e| AddressError::Client(e.to_string()))?;
        Ok(Self {
            base: address.trim_end_matches('/').to_owned(),
            client,
        })
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        self.client
            .request(method, format!("{}{BOX_API_PREFIX}{path}", self.base))
    }

    async fn post<Q: Serialize, A: DeserializeOwned>(
        &self,
        path: &str,
        body: &Q,
    ) -> Result<A, CloudError> {
        let response = send(self.request(Method::POST, path).json(body).timeout(REQUEST)).await?;
        match response.status() {
            StatusCode::OK => json(response, SMALL_ANSWER).await,
            _ => Err(refusal(response).await),
        }
    }
}

/// What went wrong before any answer came. The text never holds the token: it is a header.
fn unreachable(error: &reqwest::Error) -> CloudError {
    let what = if error.is_timeout() {
        "no answer in time"
    } else if error.is_connect() {
        "no connection"
    } else {
        "the connection broke"
    };
    CloudError::Unreachable(what.to_owned())
}

async fn send(request: RequestBuilder) -> Result<Response, CloudError> {
    request.send().await.map_err(|e| unreachable(&e))
}

/// Reads an answer to its end, or to `limit`.
async fn bytes(mut response: Response, limit: usize) -> Result<Vec<u8>, CloudError> {
    let mut all = Vec::new();
    while let Some(piece) = response.chunk().await.map_err(|e| unreachable(&e))? {
        if all.len() + piece.len() > limit {
            return Err(CloudError::Broken(format!(
                "an answer of more than {limit} bytes"
            )));
        }
        all.extend_from_slice(&piece);
    }
    Ok(all)
}

async fn json<A: DeserializeOwned>(response: Response, limit: usize) -> Result<A, CloudError> {
    let all = bytes(response, limit).await?;
    serde_json::from_slice(&all).map_err(|e| CloudError::Broken(e.to_string()))
}

/// The API's way of saying no: `{ "error": { "code": ..., "message": ... } }`.
#[derive(Deserialize)]
struct Refusal {
    error: RefusalBody,
}

#[derive(Deserialize)]
struct RefusalBody {
    code: String,
}

/// What an answer that is not the hoped-for one means.
async fn refusal(response: Response) -> CloudError {
    let status = response.status();
    if status == StatusCode::UNAUTHORIZED {
        return CloudError::Unauthorised;
    }
    if status.is_server_error()
        || status == StatusCode::TOO_MANY_REQUESTS
        || status == StatusCode::REQUEST_TIMEOUT
    {
        return CloudError::Unreachable(format!("it answered {}", status.as_u16()));
    }
    if !status.is_client_error() {
        // A redirect, or a success that is not the one the contract names.
        return CloudError::Broken(format!("an answer of {}", status.as_u16()));
    }
    let code = match bytes(response, ERROR_ANSWER).await {
        Ok(all) => serde_json::from_slice::<Refusal>(&all)
            .map(|refusal| refusal.error.code)
            .unwrap_or_default(),
        Err(_) => String::new(),
    };
    CloudError::Refused {
        status: status.as_u16(),
        code,
    }
}

/// A file's bytes as they arrive.
#[derive(Debug)]
pub struct HttpBody(Response);

impl Body for HttpBody {
    async fn chunk(&mut self, into: &mut Vec<u8>) -> Result<bool, CloudError> {
        into.clear();
        match self.0.chunk().await.map_err(|e| unreachable(&e))? {
            Some(piece) => {
                into.extend_from_slice(&piece);
                Ok(true)
            }
            None => Ok(false),
        }
    }
}

impl Cloud for HttpCloud {
    type Body = HttpBody;

    async fn enrol(&self, request: &EnrolRequest) -> Result<EnrolReply, CloudError> {
        self.post("/enrol", request).await
    }

    async fn challenge(&self, request: &ChallengeRequest) -> Result<Challenge, CloudError> {
        self.post("/challenge", request).await
    }

    async fn token(&self, request: &TokenRequest) -> Result<TokenReply, CloudError> {
        self.post("/token", request).await
    }

    async fn manifest(&self, token: &str, etag: Option<&str>) -> Result<ManifestReply, CloudError> {
        let mut request = self
            .request(Method::GET, "/manifest")
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .timeout(REQUEST);
        if let Some(etag) = etag {
            request = request.header(IF_NONE_MATCH, etag);
        }
        let response = send(request).await?;
        match response.status() {
            StatusCode::NOT_MODIFIED => Ok(ManifestReply::Same),
            StatusCode::OK => {
                let etag = response
                    .headers()
                    .get(ETAG)
                    .and_then(|value| value.to_str().ok())
                    .map(str::to_owned);
                let manifest: Manifest = json(response, MANIFEST_ANSWER).await?;
                Ok(ManifestReply::New {
                    manifest: Box::new(manifest),
                    etag,
                })
            }
            _ => Err(refusal(response).await),
        }
    }

    async fn day(&self, token: &str, date: NaiveDate) -> Result<Option<DayLog>, CloudError> {
        let request = self
            .request(Method::GET, &format!("/days/{date}"))
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .timeout(REQUEST);
        let response = send(request).await?;
        match response.status() {
            StatusCode::OK => Ok(Some(json(response, SMALL_ANSWER).await?)),
            StatusCode::NOT_FOUND => Ok(None),
            _ => Err(refusal(response).await),
        }
    }

    async fn file(
        &self,
        token: &str,
        sha256: &Sha256,
        from: u64,
    ) -> Result<FileReply<HttpBody>, CloudError> {
        // No limit on the whole request: a file takes as long as the line needs. A line
        // that goes silent is ended by the read timeout.
        let mut request = self
            .request(Method::GET, &format!("/files/{}", sha256.as_str()))
            .header(AUTHORIZATION, format!("Bearer {token}"));
        if from > 0 {
            request = request.header(RANGE, format!("bytes={from}-"));
        }
        let response = send(request).await?;
        match response.status() {
            StatusCode::OK => Ok(FileReply::Whole(HttpBody(response))),
            StatusCode::PARTIAL_CONTENT => {
                let starts_where_asked = response
                    .headers()
                    .get(CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok())
                    .is_some_and(|range| range.starts_with(&format!("bytes {from}-")));
                if starts_where_asked {
                    Ok(FileReply::Rest(HttpBody(response)))
                } else {
                    Err(CloudError::Broken(
                        "a part of a file that is not the part asked for".into(),
                    ))
                }
            }
            StatusCode::NOT_FOUND => Ok(FileReply::Missing),
            StatusCode::RANGE_NOT_SATISFIABLE => Ok(FileReply::PastEnd),
            _ => Err(refusal(response).await),
        }
    }

    async fn outbox(&self, token: &str, batch: &OutboxBatch) -> Result<OutboxAck, CloudError> {
        let request = self
            .request(Method::POST, "/outbox")
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .json(batch)
            .timeout(REQUEST);
        let response = send(request).await?;
        match response.status() {
            StatusCode::OK => json(response, SMALL_ANSWER).await,
            _ => Err(refusal(response).await),
        }
    }

    async fn access(
        &self,
        token: &str,
        request: &AccessRequest,
    ) -> Result<AccessReply, CloudError> {
        let request = self
            .request(Method::POST, "/access")
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .json(request)
            .timeout(LIVE_REQUEST);
        let response = send(request).await?;
        match response.status() {
            StatusCode::OK => json(response, ACCESS_ANSWER).await,
            _ => Err(refusal(response).await),
        }
    }

    async fn live(&self, token: &str) -> Result<LiveAsk, CloudError> {
        let request = self
            .request(Method::GET, "/live")
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .timeout(LIVE_REQUEST);
        let response = send(request).await?;
        match response.status() {
            StatusCode::OK => json(response, LIVE_ANSWER).await,
            _ => Err(refusal(response).await),
        }
    }

    async fn live_part(
        &self,
        token: &str,
        sound: Vec<u8>,
        played_at: Option<DateTime<Utc>>,
    ) -> Result<LiveAsk, CloudError> {
        let mut request = self
            .request(Method::POST, "/live")
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .header(CONTENT_TYPE, "audio/mpeg");
        if let Some(at) = played_at {
            request = request.header(
                crate::live::PLAYED_AT_HEADER,
                at.to_rfc3339_opts(SecondsFormat::Millis, true),
            );
        }
        let request = request.body(sound).timeout(LIVE_REQUEST);
        let response = send(request).await?;
        match response.status() {
            StatusCode::OK => json(response, LIVE_ANSWER).await,
            _ => Err(refusal(response).await),
        }
    }
}
