//! What the tests that run the engine in real time share: a scratch folder as the box
//! has it, audio on its shelf and a day log that plays whenever the engine starts.

#![allow(clippy::unwrap_used, reason = "tests report problems by panicking")]

use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::DateTime;
use serde_json::{Value, json};

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../audio/tests/fixtures");

/// A scratch folder with `media/` and `state/` in it, emptied before the test.
pub fn scratch(name: &str) -> PathBuf {
    let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("live-{name}"));
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(path.join("media")).unwrap();
    std::fs::create_dir_all(path.join("state/days")).unwrap();
    path
}

/// Puts a fixture in the media folder under a made-up SHA-256.
pub fn shelve(root: &Path, fixture: &str, letter: char) -> String {
    let sha = letter.to_string().repeat(64);
    let folder = root.join("media").join(&sha[..2]);
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::copy(Path::new(FIXTURES).join(fixture), folder.join(&sha)).unwrap();
    sha
}

/// The fixtures are two seconds long with 1.6 s of tone in the middle. This clip plays
/// the tone; the next entry starts 0.1 s before its end.
fn tone(item: &str, sha: &str) -> Value {
    json!({
        "itemId": item, "sha256": sha, "cueInMs": 200, "segueMs": 1_700, "cueOutMs": 1_800,
        "gainDb": 0.0, "flipRight": false,
    })
}

/// A day log that started an hour ago and goes on for a day: forty minutes of tones in
/// turn, so that whenever the engine starts, something follows at once.
pub fn write_day(root: &Path, shas: &[String]) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let secs = i64::try_from(now.as_secs()).unwrap();
    let at = |secs: i64| {
        DateTime::from_timestamp(secs, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
    };
    let date = DateTime::from_timestamp(secs, 0)
        .unwrap()
        .format("%Y-%m-%d")
        .to_string();
    let entries: Vec<Value> = (0..4_000)
        .map(|n| {
            json!({
                "kind": "clip",
                "id": format!("ent_{n}"),
                "start": { "kind": "follow" },
                "reserve": false,
                "clip": tone(&format!("itm_{}", n % shas.len()), &shas[n % shas.len()]),
            })
        })
        .collect();
    let day = json!({
        "stationId": "stn_test",
        "date": date,
        "version": 7,
        "startsAt": at(secs - 3_600),
        "endsAt": at(secs + 82_800),
        "entries": entries,
    });
    // Whole, under another name, then moved into place: as the agent does.
    let path = root.join(format!("state/days/{date}.json"));
    let new = path.with_extension("new");
    std::fs::write(&new, serde_json::to_string(&day).unwrap()).unwrap();
    std::fs::rename(&new, &path).unwrap();
    date
}
