//! The same golden messages the TypeScript tests parse must parse here and
//! serialise back to identical JSON.

#![allow(
    clippy::panic,
    reason = "test helpers report fixture problems by panicking"
)]

use std::{fs, path::PathBuf};

use serde::{Serialize, de::DeserializeOwned};
use tinbox_contract::box_v1::{Manifest, OutboxAck, OutboxBatch, OutboxEntry};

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
fn manifest_round_trips() {
    let m: Manifest = round_trip("Manifest");
    assert_eq!(m.days.len(), 2);
}

#[test]
fn outbox_batch_round_trips_with_every_entry_kind() {
    let b: OutboxBatch = round_trip("OutboxBatch");
    let kinds: Vec<&str> = b
        .entries
        .iter()
        .map(|e| match e {
            OutboxEntry::AsRunEntry(_) => "as_run",
            OutboxEntry::ReadingEntry(_) => "reading",
            OutboxEntry::AlarmEntry(_) => "alarm",
        })
        .collect();
    assert_eq!(kinds, ["as_run", "reading", "alarm"]);
}

#[test]
fn outbox_ack_round_trips() {
    let a: OutboxAck = round_trip("OutboxAck");
    assert_eq!(a.highest_seq, 1003);
}

#[test]
fn unknown_fields_are_rejected() {
    let mut json = fixture("OutboxAck");
    json["extra"] = serde_json::Value::Bool(true);
    assert!(serde_json::from_value::<OutboxAck>(json).is_err());
}
