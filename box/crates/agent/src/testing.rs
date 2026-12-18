//! A made-up cloud for the agent's tests: it checks signatures and tokens the way the real
//! one does, serves what a test puts in it, and fails when a test says so.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::missing_panics_doc,
    reason = "tests report problems by panicking"
)]

use std::{
    cell::RefCell,
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    rc::Rc,
    time::Duration,
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, NaiveDate, TimeDelta, Utc};
use ed25519_dalek::{Signature as RawSignature, Verifier, VerifyingKey};
use serde_json::json;
use sha2::{Digest, Sha256 as Hasher};
use tinbox_contract::{
    box_v1::{
        AccessReply, AccessRequest, Challenge, ChallengeRequest, Clip, DayLog, DevicePlan,
        EnrolReply, EnrolRequest, FeedEdition, LiveAsk, Manifest, OutboxAck, OutboxBatch, Sha256,
        TokenReply, TokenRequest,
    },
    sign_in_message,
};

use crate::{
    cloud::{Body, Cloud, CloudError, FileReply, ManifestReply},
    identity::{Identity, Keys},
};

pub const BOX: &str = "box_01jeb7k4tq9v3m2x8c5n0p6r1a";
pub const STATION: &str = "stn_01jeb7k4tq9v3m2x8c5n0p6r1b";

/// The instant the made-up cloud starts at: Monday 11 January 2027, 06:00 UTC.
pub fn t0() -> DateTime<Utc> {
    "2027-01-11T06:00:00Z".parse().unwrap()
}

pub fn date(text: &str) -> NaiveDate {
    text.parse().unwrap()
}

/// A way the next request of a kind goes wrong.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fault {
    Unreachable,
    Unauthorised,
    Refused(u16, &'static str),
    /// A file's bytes stop coming after this many (of this answer).
    DropAfter(usize),
    /// A file arrives whole with one byte changed.
    Corrupt,
    /// A file goes on for this many bytes after its end.
    Longer(usize),
    /// The cloud does what is asked and its answer gets lost on the way.
    LostAnswer,
    /// The cloud answers an outbox batch with this number, whatever it holds.
    Ack(u64),
}

#[derive(Debug)]
pub struct Inner {
    /// What the cloud's clock says, for the expiry of what it hands out.
    pub now: DateTime<Utc>,
    pub token_life: TimeDelta,
    /// Enrolment codes that still work, and the box each makes.
    pub codes: HashMap<String, String>,
    /// The public key of every enrolled box.
    pub boxes: HashMap<String, [u8; 32]>,
    tokens: HashSet<String>,
    issued: u32,
    manifest: Option<(Manifest, String)>,
    changes: u32,
    pub days: BTreeMap<NaiveDate, DayLog>,
    pub files: HashMap<String, Vec<u8>>,
    /// Every request, in order: `manifest`, `day 2027-01-11`, `file <first 8> from 0`, ...
    pub calls: Vec<String>,
    faults: VecDeque<(&'static str, Fault)>,
    /// A file comes in pieces of this many bytes.
    pub piece: usize,
    /// What boxes reported: the entries of every outbox, by its name and their numbers.
    pub outboxes: BTreeMap<String, BTreeMap<u64, serde_json::Value>>,
    /// A batch with an entry about one of these items is refused whole.
    pub refused_items: HashSet<String>,
    /// When each batch that arrived said it left, by the box's clock.
    pub sent_at: Vec<DateTime<Utc>>,
    /// Answering a sign-in takes the cloud this long.
    pub sign_in_takes: Duration,
    /// The system each sign-in said the box started, in order.
    pub systems: Vec<Option<String>>,
    /// Whether someone listens to the box: what `live` and every part are answered.
    pub listening: bool,
    /// The parts of the live sound that arrived, in order.
    pub live_parts: Vec<Vec<u8>>,
    /// When each of them said it played, in the same order.
    pub live_played: Vec<Option<DateTime<Utc>>>,
    /// Taking a part takes the cloud this long.
    pub live_part_takes: Duration,
    /// How the box is reached, as `access` answers it; `None`: the cloud offers no such thing
    /// (404).
    pub access: Option<AccessReply>,
    /// Every tunnel key the box sent, in order.
    pub tunnel_keys: Vec<String>,
}

/// The made-up cloud. Clones are the same cloud, so a test keeps one to look and change.
#[derive(Debug, Clone)]
pub struct FakeCloud(Rc<RefCell<Inner>>);

impl Default for FakeCloud {
    fn default() -> Self {
        Self(Rc::new(RefCell::new(Inner {
            now: t0(),
            token_life: TimeDelta::minutes(50),
            codes: HashMap::new(),
            boxes: HashMap::new(),
            tokens: HashSet::new(),
            issued: 0,
            manifest: None,
            changes: 0,
            days: BTreeMap::new(),
            files: HashMap::new(),
            calls: Vec::new(),
            faults: VecDeque::new(),
            piece: 1000,
            outboxes: BTreeMap::new(),
            systems: Vec::new(),
            refused_items: HashSet::new(),
            sent_at: Vec::new(),
            sign_in_takes: Duration::ZERO,
            listening: false,
            live_parts: Vec::new(),
            live_played: Vec::new(),
            live_part_takes: Duration::ZERO,
            access: None,
            tunnel_keys: Vec::new(),
        })))
    }
}

impl FakeCloud {
    /// A cloud that knows one box, and that box's identity.
    pub fn with_box() -> (Self, Identity) {
        let cloud = Self::default();
        let keys = Keys::generate().unwrap();
        cloud.enrolled(BOX, &keys);
        let identity = Identity {
            cloud: "https://cloud.tinbox.test".into(),
            box_id: BOX.parse().unwrap(),
            station_id: STATION.into(),
            name: "Rack".into(),
            keys,
        };
        (cloud, identity)
    }

    pub fn inner(&self) -> std::cell::RefMut<'_, Inner> {
        self.0.borrow_mut()
    }

    pub fn enrolled(&self, box_id: &str, keys: &Keys) {
        let public = URL_SAFE_NO_PAD
            .decode(keys.public_key().unwrap().as_str())
            .unwrap()
            .try_into()
            .unwrap();
        self.inner().boxes.insert(box_id.to_owned(), public);
    }

    /// The next request whose name starts with `what` goes wrong this way. Several wait in
    /// line.
    pub fn fail(&self, what: &'static str, fault: Fault) {
        self.inner().faults.push_back((what, fault));
    }

    /// Whatever was still set to fail works again.
    pub fn works_again(&self) {
        self.inner().faults.clear();
    }

    /// Every token handed out so far stops working.
    pub fn end_tokens(&self) {
        self.inner().tokens.clear();
    }

    /// Puts a manifest in place; its tag changes.
    pub fn publish(&self, manifest: Manifest) {
        let mut inner = self.inner();
        inner.changes += 1;
        let etag = format!("\"m{}\"", inner.changes);
        inner.manifest = Some((manifest, etag));
    }

    /// Stores bytes under their SHA-256 and says what that is.
    pub fn store(&self, bytes: &[u8]) -> Sha256 {
        let name = sha256_of(bytes);
        self.inner().files.insert(name.to_string(), bytes.to_vec());
        name
    }

    pub fn calls(&self) -> Vec<String> {
        self.inner().calls.clone()
    }

    /// The requests made since the last look.
    pub fn take_calls(&self) -> Vec<String> {
        std::mem::take(&mut self.inner().calls)
    }

    fn begin(&self, call: String) -> Result<Option<Fault>, CloudError> {
        let mut inner = self.inner();
        let at = inner
            .faults
            .iter()
            .position(|(what, _)| call.starts_with(what));
        inner.calls.push(call);
        let Some(fault) = at.and_then(|at| inner.faults.remove(at)).map(|(_, f)| f) else {
            return Ok(None);
        };
        match fault {
            Fault::Unreachable => Err(CloudError::Unreachable("no connection".into())),
            Fault::Unauthorised => Err(CloudError::Unauthorised),
            Fault::Refused(status, code) => Err(CloudError::Refused {
                status,
                code: code.into(),
            }),
            other => Ok(Some(other)),
        }
    }

    fn signed_in(&self, token: &str) -> Result<(), CloudError> {
        if self.inner().tokens.contains(token) {
            Ok(())
        } else {
            Err(CloudError::Unauthorised)
        }
    }
}

pub fn sha256_of(bytes: &[u8]) -> Sha256 {
    crate::store::hex_of(&Hasher::digest(bytes))
        .parse()
        .unwrap()
}

/// A file's bytes, different for every `seed`, `len` long.
pub fn bytes_of(seed: u8, len: usize) -> Vec<u8> {
    (0..len)
        .map(|index| seed.wrapping_add(u8::try_from(index % 251).unwrap()))
        .collect()
}

/// A file's bytes as the made-up cloud sends them.
#[derive(Debug)]
pub struct FakeBody {
    data: Vec<u8>,
    at: usize,
    piece: usize,
    drop_at: Option<usize>,
}

impl Body for FakeBody {
    async fn chunk(&mut self, into: &mut Vec<u8>) -> Result<bool, CloudError> {
        into.clear();
        if self.drop_at.is_some_and(|drop_at| self.at >= drop_at) {
            return Err(CloudError::Unreachable("the connection broke".into()));
        }
        if self.at >= self.data.len() {
            return Ok(false);
        }
        let mut end = (self.at + self.piece).min(self.data.len());
        if let Some(drop_at) = self.drop_at {
            end = end.min(drop_at);
        }
        into.extend_from_slice(&self.data[self.at..end]);
        self.at = end;
        Ok(true)
    }
}

impl Cloud for FakeCloud {
    type Body = FakeBody;

    async fn enrol(&self, request: &EnrolRequest) -> Result<EnrolReply, CloudError> {
        self.begin("enrol".into())?;
        let mut inner = self.inner();
        let Some(box_id) = inner.codes.remove(request.code.as_str()) else {
            return Err(CloudError::Refused {
                status: 400,
                code: "code_not_valid".into(),
            });
        };
        let public = URL_SAFE_NO_PAD
            .decode(request.public_key.as_str())
            .unwrap()
            .try_into()
            .unwrap();
        inner.boxes.insert(box_id.clone(), public);
        Ok(
            serde_json::from_value(
                json!({ "boxId": box_id, "stationId": STATION, "name": "Rack" }),
            )
            .unwrap(),
        )
    }

    async fn challenge(&self, request: &ChallengeRequest) -> Result<Challenge, CloudError> {
        self.begin("challenge".into())?;
        let mut inner = self.inner();
        inner.issued += 1;
        let nonce = format!(
            "c1.{}.made-up-nonce.{}",
            inner.issued,
            request.box_id.as_str()
        );
        let expires = inner.now + TimeDelta::seconds(120);
        Ok(serde_json::from_value(json!({ "nonce": nonce, "expiresAt": expires })).unwrap())
    }

    async fn token(&self, request: &TokenRequest) -> Result<TokenReply, CloudError> {
        self.begin("token".into())?;
        let takes = self.inner().sign_in_takes;
        if !takes.is_zero() {
            tokio::time::sleep(takes).await;
        }
        let mut inner = self.inner();
        inner.systems.push(
            request
                .system_version
                .as_ref()
                .map(|v| v.as_str().to_owned()),
        );
        let signed = inner
            .boxes
            .get(request.box_id.as_str())
            .and_then(|public| VerifyingKey::from_bytes(public).ok())
            .is_some_and(|key| {
                let raw: [u8; 64] = URL_SAFE_NO_PAD
                    .decode(request.signature.as_str())
                    .unwrap()
                    .try_into()
                    .unwrap();
                key.verify(
                    &sign_in_message(&request.box_id, &request.nonce),
                    &RawSignature::from_bytes(&raw),
                )
                .is_ok()
            });
        if !signed || !request.nonce.ends_with(request.box_id.as_str()) {
            return Err(CloudError::Unauthorised);
        }
        inner.issued += 1;
        let token = format!("t1.made-up.{}", inner.issued);
        inner.tokens.insert(token.clone());
        let expires = inner.now + inner.token_life;
        Ok(serde_json::from_value(json!({ "token": token, "expiresAt": expires })).unwrap())
    }

    async fn manifest(&self, token: &str, etag: Option<&str>) -> Result<ManifestReply, CloudError> {
        self.begin(match etag {
            Some(etag) => format!("manifest if not {etag}"),
            None => "manifest".into(),
        })?;
        self.signed_in(token)?;
        let inner = self.inner();
        let Some((manifest, tag)) = &inner.manifest else {
            return Err(CloudError::Unreachable("it answered 503".into()));
        };
        if etag == Some(tag.as_str()) {
            return Ok(ManifestReply::Same);
        }
        Ok(ManifestReply::New {
            manifest: Box::new(manifest.clone()),
            etag: Some(tag.clone()),
        })
    }

    async fn day(&self, token: &str, date: NaiveDate) -> Result<Option<DayLog>, CloudError> {
        self.begin(format!("day {date}"))?;
        self.signed_in(token)?;
        Ok(self.inner().days.get(&date).cloned())
    }

    async fn file(
        &self,
        token: &str,
        sha256: &Sha256,
        from: u64,
    ) -> Result<FileReply<FakeBody>, CloudError> {
        let fault = self.begin(format!("file {} from {from}", &sha256[..8]))?;
        self.signed_in(token)?;
        let inner = self.inner();
        let Some(stored) = inner.files.get(sha256.as_str()) else {
            return Ok(FileReply::Missing);
        };
        let from = usize::try_from(from).unwrap();
        if from > 0 && from >= stored.len() {
            return Ok(FileReply::PastEnd);
        }
        let mut data = stored[from..].to_vec();
        let mut drop_at = None;
        match fault {
            Some(Fault::DropAfter(n)) => drop_at = Some(n),
            Some(Fault::Corrupt) => {
                if let Some(last) = data.last_mut() {
                    *last ^= 0xff;
                }
            }
            Some(Fault::Longer(n)) => data.extend(std::iter::repeat_n(0_u8, n)),
            _ => {}
        }
        let body = FakeBody {
            data,
            at: 0,
            piece: inner.piece,
            drop_at,
        };
        Ok(if from == 0 {
            FileReply::Whole(body)
        } else {
            FileReply::Rest(body)
        })
    }

    async fn outbox(&self, token: &str, batch: &OutboxBatch) -> Result<OutboxAck, CloudError> {
        let entries = serde_json::to_value(&batch.entries).unwrap();
        let entries = entries.as_array().unwrap();
        let seq = |entry: &serde_json::Value| entry["seq"].as_u64().unwrap();
        let fault = self.begin(format!(
            "outbox {}..{}",
            entries.first().map_or(0, seq),
            entries.last().map_or(0, seq)
        ))?;
        self.signed_in(token)?;
        let mut inner = self.inner();
        if entries.is_empty() || batch.box_id.as_str() != BOX {
            return Err(CloudError::Refused {
                status: 400,
                code: "not_valid".into(),
            });
        }
        let refused = entries.iter().any(|entry| {
            entry["itemId"]
                .as_str()
                .is_some_and(|item| inner.refused_items.contains(item))
        });
        if refused {
            return Err(CloudError::Refused {
                status: 400,
                code: "entry_not_valid".into(),
            });
        }
        inner.sent_at.push(batch.sent_at.0);
        let held = inner
            .outboxes
            .entry(batch.outbox_id.to_string())
            .or_default();
        for entry in entries {
            // What the cloud has stays as it is.
            held.entry(seq(entry)).or_insert_with(|| entry.clone());
        }
        let highest = held.keys().next_back().copied().unwrap_or(0);
        match fault {
            Some(Fault::LostAnswer) => Err(CloudError::Unreachable("the connection broke".into())),
            Some(Fault::Ack(number)) => Ok(OutboxAck {
                highest_seq: number,
            }),
            _ => Ok(OutboxAck {
                highest_seq: highest,
            }),
        }
    }

    async fn access(
        &self,
        token: &str,
        request: &AccessRequest,
    ) -> Result<AccessReply, CloudError> {
        let key = request.tunnel_key.as_str().to_owned();
        self.begin(format!("access {}", &key[..8]))?;
        self.signed_in(token)?;
        let mut inner = self.inner();
        inner.tunnel_keys.push(key);
        inner.access.clone().ok_or_else(|| CloudError::Refused {
            status: 404,
            code: "not_found".into(),
        })
    }

    async fn live(&self, token: &str) -> Result<LiveAsk, CloudError> {
        self.begin("live?".into())?;
        self.signed_in(token)?;
        Ok(LiveAsk {
            send: self.inner().listening,
        })
    }

    async fn live_part(
        &self,
        token: &str,
        sound: Vec<u8>,
        played_at: Option<DateTime<Utc>>,
    ) -> Result<LiveAsk, CloudError> {
        let fault = self.begin(format!("live part {}", sound.len()))?;
        self.signed_in(token)?;
        let takes = self.inner().live_part_takes;
        if !takes.is_zero() {
            tokio::time::sleep(takes).await;
        }
        let mut inner = self.inner();
        let send = inner.listening;
        if send {
            inner.live_parts.push(sound);
            inner.live_played.push(played_at);
        }
        match fault {
            Some(Fault::LostAnswer) => Err(CloudError::Unreachable("the connection broke".into())),
            _ => Ok(LiveAsk { send }),
        }
    }
}

/// A clip that plays the file of that name.
pub fn clip(sha256: &Sha256) -> Clip {
    serde_json::from_value(json!({
        "itemId": format!("itm_{}", &sha256[..12]),
        "sha256": sha256,
        "cueInMs": 0,
        "segueMs": 178_000,
        "cueOutMs": 180_000,
        "gainDb": -1.5,
        "flipRight": false,
    }))
    .unwrap()
}

/// A day's log that plays these files one after the other, and has a news slot whose
/// intro and fallback are the given files.
pub fn day_log(
    day: &str,
    version: u64,
    songs: &[&Sha256],
    news: Option<(&Sha256, &Sha256)>,
) -> DayLog {
    let mut entries: Vec<serde_json::Value> = songs
        .iter()
        .enumerate()
        .map(|(index, sha256)| {
            json!({
                "kind": "clip",
                "id": format!("sen_{index}"),
                "start": { "kind": "follow" },
                "reserve": false,
                "clip": clip(sha256),
            })
        })
        .collect();
    if let Some((intro, fallback)) = news {
        entries.push(json!({
            "kind": "bulletin",
            "id": "sen_news",
            "start": { "kind": "follow" },
            "reserve": false,
            "feedId": "fed_news",
            "expectedMs": 180_000,
            "freshFrom": null,
            "fallback": { "kind": "clip", "clip": clip(fallback) },
            "intro": clip(intro),
            "outro": null,
        }));
    }
    serde_json::from_value(json!({
        "stationId": STATION,
        "date": day,
        "version": version,
        "startsAt": format!("{day}T00:00:00Z"),
        "endsAt": format!("{}T00:00:00Z", date(day).succ_opt().unwrap()),
        "entries": entries,
    }))
    .unwrap()
}

pub fn edition(feed: &str, id: &str, sha256: &Sha256) -> FeedEdition {
    serde_json::from_value(json!({
        "feedId": feed,
        "editionId": id,
        "receivedAt": "2027-01-11T05:55:00Z",
        "clip": clip(sha256),
    }))
    .unwrap()
}

/// A manifest for these days (date and version), bulletins and emergency list, that lists
/// every file the made-up cloud stores under the names given.
pub fn manifest(
    days: &[(&str, u64)],
    editions: &[FeedEdition],
    filler: &[&Sha256],
    files: &[(&Sha256, usize)],
) -> Manifest {
    serde_json::from_value(json!({
        "stationId": STATION,
        "playerVersion": null,
        "days": days.iter().map(|(date, version)| json!({ "date": date, "version": version })).collect::<Vec<_>>(),
        "editions": editions,
        "filler": filler.iter().map(|sha256| clip(sha256)).collect::<Vec<_>>(),
        "files": files.iter().map(|(sha256, size)| json!({ "sha256": sha256, "sizeBytes": size })).collect::<Vec<_>>(),
        "devices": [],
        "system": null,
    }))
    .unwrap()
}

/// The community of every made-up device: a word no test should ever find printed.
pub const COMMUNITY: &str = "s3cret-word-of-the-mast";

/// A device for the box to read, as the cloud lists one: asked every ten seconds with
/// version 2c at an address nobody has (192.0.2.10), for these numbers (metric and OID),
/// each as the device gives it and sent at any change.
pub fn device(id: &str, readings: &[(&str, &str)]) -> DevicePlan {
    serde_json::from_value(json!({
        "deviceId": id,
        "host": "192.0.2.10",
        "port": 161,
        "snmp": { "version": "v2c", "community": COMMUNITY },
        "everyS": 10,
        "readings": readings
            .iter()
            .map(|(metric, oid)| json!({ "metric": metric, "oid": oid, "scale": 1.0, "offset": 0.0, "step": 0.0 }))
            .collect::<Vec<_>>(),
    }))
    .unwrap()
}
