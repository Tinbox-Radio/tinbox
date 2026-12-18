//! The same golden messages the TypeScript tests parse must parse here and
//! serialise back to identical JSON.

#![allow(
    clippy::panic,
    reason = "test helpers report fixture problems by panicking"
)]

use std::{fs, path::PathBuf};

use serde::{Serialize, de::DeserializeOwned};
use tinbox_contract::BOX_SOURCE;
use tinbox_contract::box_v1::{
    AccessReply, AccessRequest, AirEnding, AirPart, AudioAnalysis, AudioUnreadableReason,
    BoxMetric, BulletinFallback, Challenge, ChallengeRequest, DayLog, EnrolReply, EnrolRequest,
    FeedEdition, LiveAsk, LogEntry, LogStart, Manifest, Metric, OutboxAck, OutboxBatch,
    OutboxEntry, TokenReply, TokenRequest,
};

fn fixture(name: &str) -> serde_json::Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join(format!("../../../packages/contract/fixtures/{name}.json"));
    let text = fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {name}: {e}"))
}

fn round_trip<T: Serialize + DeserializeOwned>(name: &str) -> T {
    let json = fixture(name);
    let value: T = serde_json::from_value(json.clone())
        .unwrap_or_else(|e| panic!("{name} does not match the Rust types: {e}"));
    let back = serde_json::to_value(&value).unwrap_or_else(|e| panic!("serialise {name}: {e}"));
    assert_eq!(back, json, "{name} changed on a round trip");
    value
}

#[test]
fn enrolment_round_trips() {
    let asked: EnrolRequest = round_trip("EnrolRequest");
    assert_eq!(asked.public_key.len(), 43);
    let told: EnrolReply = round_trip("EnrolReply");
    assert!(told.box_id.starts_with("box_"));
}

#[test]
fn signing_in_round_trips() {
    let asked: ChallengeRequest = round_trip("ChallengeRequest");
    let challenge: Challenge = round_trip("Challenge");
    let answer: TokenRequest = round_trip("TokenRequest");
    assert_eq!(answer.box_id, asked.box_id);
    assert_eq!(answer.nonce, challenge.nonce);
    assert_eq!(answer.signature.len(), 86);
    let token: TokenReply = round_trip("TokenReply");
    assert!(!token.token.is_empty());
}

#[test]
fn manifest_round_trips() {
    let m: Manifest = round_trip("Manifest");
    assert_eq!(m.days.len(), 2);
    assert_eq!(m.player_version, None);
    assert_eq!(m.editions.len(), 1);
    assert_eq!(m.filler.len(), 1);
    // Every file the editions and the emergency list name is in the list of files.
    for sha in m
        .editions
        .iter()
        .map(|edition| &edition.clip.sha256)
        .chain(m.filler.iter().map(|clip| &clip.sha256))
    {
        assert!(m.files.iter().any(|file| &file.sha256 == sha));
    }
    // A device the box reads: where it is, how to ask, and which numbers.
    let device = &m.devices[0];
    assert_eq!(device.host.as_str(), "192.0.2.20");
    assert_eq!(device.port.get(), 161);
    assert_eq!(device.every_s, 30);
    assert_eq!(device.snmp.community.as_str(), "example");
    assert_eq!(device.readings.len(), 2);
    assert_eq!(device.readings[0].oid.as_str(), "1.3.6.1.2.1.1.3.0");
    assert_eq!(device.readings[0].metric.as_str(), "uptime_s");
}

#[test]
fn outbox_batch_round_trips_with_every_entry_kind() {
    let b: OutboxBatch = round_trip("OutboxBatch");
    let kinds: Vec<&str> = b
        .entries
        .iter()
        .map(|e| match e {
            OutboxEntry::AsRunEntry(_) => "as_run",
            OutboxEntry::OnAirEntry(_) => "on_air",
            OutboxEntry::ReadingEntry(_) => "reading",
            OutboxEntry::AlarmEntry(_) => "alarm",
        })
        .collect();
    assert_eq!(
        kinds,
        [
            "as_run", "as_run", "as_run", "on_air", "reading", "reading", "alarm"
        ]
    );
    // The numbers count within this outbox.
    assert_eq!(b.outbox_id.as_str(), "5f1c0a9e37b24d68");
    // The box's clock as the batch left.
    assert_eq!(b.sent_at.0.to_rfc3339(), "2027-01-11T06:59:02.120+00:00");
}

#[test]
fn what_a_box_measures_about_itself_has_a_name_the_contract_knows() {
    let b: OutboxBatch = round_trip("OutboxBatch");
    let about_itself: Vec<_> = b
        .entries
        .iter()
        .filter_map(|e| match e {
            OutboxEntry::ReadingEntry(reading) if reading.source.as_str() == BOX_SOURCE => {
                Some(reading)
            }
            _ => None,
        })
        .collect();
    let [heat] = about_itself.as_slice() else {
        panic!(
            "expected one reading of the box, found {}",
            about_itself.len()
        );
    };
    assert_eq!(
        heat.metric.parse::<BoxMetric>().ok(),
        Some(BoxMetric::TemperatureC)
    );
    assert_eq!(heat.metric.as_str(), BoxMetric::TemperatureC.to_string());
    assert!((heat.value - 61.5).abs() < 1e-9);
}

#[test]
fn a_metric_is_named_in_small_letters_digits_and_underscores() {
    for good in ["disk_free_bytes", "load_1m", "x"] {
        assert!(good.parse::<Metric>().is_ok(), "{good}");
    }
    for bad in [
        "",
        "Disk",
        "1st",
        "forward power",
        "temp-c",
        &"m".repeat(65),
    ] {
        assert!(bad.parse::<Metric>().is_err(), "{bad}");
    }
}

#[test]
fn an_outbox_id_that_is_not_one_is_refused() {
    let mut json = fixture("OutboxBatch");
    json["outboxId"] = "NOT-AN-OUTBOX".into();
    assert!(serde_json::from_value::<OutboxBatch>(json).is_err());
}

#[test]
fn what_aired_says_which_part_of_which_entry_and_how_it_ended() {
    let b: OutboxBatch = round_trip("OutboxBatch");
    let aired: Vec<_> = b
        .entries
        .iter()
        .filter_map(|e| match e {
            OutboxEntry::AsRunEntry(aired) => Some(aired),
            OutboxEntry::OnAirEntry(_)
            | OutboxEntry::ReadingEntry(_)
            | OutboxEntry::AlarmEntry(_) => None,
        })
        .collect();
    let [song, news, emergency] = aired.as_slice() else {
        panic!("expected three plays, found {}", aired.len());
    };
    assert_eq!(song.part, AirPart::Clip);
    assert_eq!(song.ending, AirEnding::Complete);
    assert!(song.entry_id.is_some());
    assert_eq!(news.part, AirPart::Bulletin);
    assert_eq!(
        news.edition_id.as_ref().map(|id| id.as_str()),
        Some(news.item_id.as_str())
    );
    assert_eq!(emergency.part, AirPart::Filler);
    assert_eq!(emergency.ending, AirEnding::Trimmed);
    assert!(emergency.entry_id.is_none());
}

#[test]
fn outbox_ack_round_trips() {
    let a: OutboxAck = round_trip("OutboxAck");
    assert_eq!(a.highest_seq, 1006);
}

#[test]
fn live_ask_round_trips() {
    let a: LiveAsk = round_trip("LiveAsk");
    assert!(a.send);
}

#[test]
fn access_round_trips() {
    let asked: AccessRequest = round_trip("AccessRequest");
    assert!(asked.tunnel_key.as_str().ends_with('='));
    let reply: AccessReply = round_trip("AccessReply");
    let tunnel = reply.tunnel.unwrap();
    assert_eq!(tunnel.gate.endpoint.as_str(), "203.0.113.7:51820");
    assert_eq!(tunnel.gate.address.as_str(), "fd5b:1f0e:7a3c::1");
    assert_eq!(reply.ssh_keys.len(), 1);
}

#[test]
fn unknown_fields_are_rejected() {
    let mut json = fixture("OutboxAck");
    json["extra"] = serde_json::Value::Bool(true);
    assert!(serde_json::from_value::<OutboxAck>(json).is_err());
}

#[test]
fn a_measured_analysis_round_trips() {
    match round_trip::<AudioAnalysis>("AudioAnalysis.measured") {
        AudioAnalysis::Measurement(m) => {
            assert_eq!(m.format.codec.as_str(), "mp3");
            assert_eq!(m.cues.map(|c| c.segue_ms), Some(1640));
            assert_eq!(m.loudness.integrated_lufs, Some(-8.65));
        }
        AudioAnalysis::Unreadable(_) => panic!("parsed as unreadable"),
    }
}

#[test]
fn an_unreadable_analysis_round_trips() {
    match round_trip::<AudioAnalysis>("AudioAnalysis.unreadable") {
        AudioAnalysis::Unreadable(u) => assert_eq!(u.reason, AudioUnreadableReason::Unsupported),
        AudioAnalysis::Measurement(_) => panic!("parsed as measured"),
    }
}

#[test]
fn a_level_of_no_signal_is_null_and_stays_null() {
    let mut json = fixture("AudioAnalysis.measured");
    json["loudness"]["integratedLufs"] = serde_json::Value::Null;
    json["cues"] = serde_json::Value::Null;
    let parsed: AudioAnalysis =
        serde_json::from_value(json.clone()).unwrap_or_else(|e| panic!("null level: {e}"));
    let back = serde_json::to_value(&parsed).unwrap_or_else(|e| panic!("serialise: {e}"));
    assert_eq!(back, json);

    // Null is a value; a missing key is a broken message.
    if let Some(loudness) = json["loudness"].as_object_mut() {
        loudness.remove("integratedLufs");
    }
    assert!(serde_json::from_value::<AudioAnalysis>(json).is_err());
}

#[test]
fn a_day_log_round_trips_with_every_kind_of_entry_and_start() {
    let log: DayLog = round_trip("DayLog");
    let shapes: Vec<(&str, &str)> = log
        .entries
        .iter()
        .map(|entry| {
            let (kind, start) = match entry {
                LogEntry::ClipEntry(clip) => ("clip", &clip.start),
                LogEntry::BulletinEntry(bulletin) => ("bulletin", &bulletin.start),
            };
            let start = match start {
                LogStart::Follow(_) => "follow",
                LogStart::Fixed(_) => "fixed",
                LogStart::Soft(_) => "soft",
            };
            (kind, start)
        })
        .collect();
    assert_eq!(
        shapes,
        [
            ("clip", "fixed"),
            ("bulletin", "follow"),
            ("clip", "follow"),
            ("bulletin", "soft"),
            ("clip", "follow"),
            ("bulletin", "fixed"),
        ]
    );
    let fallbacks: Vec<&str> = log
        .entries
        .iter()
        .filter_map(|entry| match entry {
            LogEntry::BulletinEntry(bulletin) => Some(match bulletin.fallback {
                BulletinFallback::Skip(_) => "skip",
                BulletinFallback::Stale(_) => "stale",
                BulletinFallback::Clip(_) => "clip",
            }),
            LogEntry::ClipEntry(_) => None,
        })
        .collect();
    assert_eq!(fallbacks, ["clip", "stale", "skip"]);
}

#[test]
fn a_bulletin_without_its_freshness_is_a_broken_message() {
    let mut json = fixture("DayLog");
    if let Some(bulletin) = json["entries"][1].as_object_mut() {
        bulletin.remove("freshFrom");
    }
    assert!(serde_json::from_value::<DayLog>(json).is_err());
}

#[test]
fn a_feed_edition_round_trips() {
    let edition: FeedEdition = round_trip("FeedEdition");
    assert_eq!(edition.clip.segue_ms, 178_500);
}

#[test]
fn what_goes_on_air_is_told_when_it_starts_and_may_start_after_the_batch_left() {
    let b: OutboxBatch = round_trip("OutboxBatch");
    let started: Vec<_> = b
        .entries
        .iter()
        .filter_map(|e| match e {
            OutboxEntry::OnAirEntry(started) => Some(started),
            _ => None,
        })
        .collect();
    let [song] = started.as_slice() else {
        panic!("expected one start, found {}", started.len());
    };
    assert_eq!(song.part, AirPart::Clip);
    assert!(song.entry_id.is_some());
    assert!(song.edition_id.is_none());
    // The engine prepares sound before it is heard, so a first frame can lie ahead.
    assert!(song.at.0 > b.sent_at.0);
}
