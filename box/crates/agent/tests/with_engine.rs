//! The agent and the engine on one disk: what the agent fetches over HTTP, the engine
//! reads from the state folder and plays from the media folder; what the engine played, it
//! writes down, and the agent reports it over HTTP. Real files, real sockets, and for the
//! second half the real clock for a few seconds.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

mod common;

use std::{
    fs,
    path::Path,
    sync::atomic::AtomicBool,
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, Utc};
use common::{Answer, Server};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tinbox_agent::{
    cli::{Reporting, report_once, sync_once},
    identity::{Identity, Keys},
    session::Session,
    store::{Media, RealDisk, StateFolder, hex_of},
    sync::{Settings, Sync},
};
use tinbox_engine::{
    live::{Live, Sink},
    source::{DiskLibrary, Library},
    state,
    timing::FrameTime,
};
use tinbox_testkit::Scratch;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../audio/tests/fixtures");
const BOX: &str = "box_01jeb7k4tq9v3m2x8c5n0p6r1a";
const STATION: &str = "stn_01jeb7k4tq9v3m2x8c5n0p6r1b";

/// A fixture's bytes and the name the cloud keeps them under.
fn fixture(name: &str) -> (Vec<u8>, String) {
    let bytes = fs::read(Path::new(FIXTURES).join(name)).unwrap();
    let sha256 = hex_of(&Sha256::digest(&bytes));
    (bytes, sha256)
}

/// The fixtures are two seconds long with 1.6 s of tone in the middle.
fn tone(item: &str, sha256: &str) -> Value {
    json!({
        "itemId": item, "sha256": sha256, "cueInMs": 200, "segueMs": 1_700, "cueOutMs": 1_800,
        "gainDb": 0.0, "flipRight": false,
    })
}

/// A cloud with one day (a song, then the news), one bulletin and the song as emergency
/// list. It answers in the order the agent asks: sign in, the manifest, the day, the
/// bulletin, the song.
fn cloud(song: &(Vec<u8>, String), news: &(Vec<u8>, String)) -> Server {
    let day = json!({
        "stationId": STATION,
        "date": "2027-01-11",
        "version": 3,
        "startsAt": "2027-01-11T00:00:00Z",
        "endsAt": "2027-01-12T00:00:00Z",
        "entries": [
            {
                "kind": "clip", "id": "sen_1", "start": { "kind": "follow" }, "reserve": false,
                "clip": tone("itm_song", &song.1),
            },
            {
                "kind": "bulletin", "id": "sen_2", "start": { "kind": "follow" },
                "reserve": false, "feedId": "fed_news", "expectedMs": 1_600,
                "freshFrom": null, "fallback": { "kind": "skip" }, "intro": null, "outro": null,
            },
        ],
    });
    let manifest = json!({
        "stationId": STATION,
        "playerVersion": null,
        "days": [{ "date": "2027-01-11", "version": 3 }],
        "editions": [{
            "feedId": "fed_news", "editionId": "fe_1", "receivedAt": "2027-01-10T23:55:00Z",
            "clip": tone("fe_1", &news.1),
        }],
        "filler": [tone("itm_song", &song.1)],
        "files": [
            { "sha256": song.1, "sizeBytes": song.0.len() },
            { "sha256": news.1, "sizeBytes": news.0.len() },
        ],
        "devices": [],
        "system": null,
    });
    Server::with(vec![
        Answer::json(
            200,
            &json!({ "nonce": "c1.made-up-nonce-0123456789", "expiresAt": "2027-01-11T06:02:00Z" }),
        ),
        Answer::json(
            200,
            &json!({ "token": "t1.made-up-token", "expiresAt": "2027-01-11T06:50:00Z" }),
        ),
        Answer::json(200, &manifest).header("etag", "\"m1\""),
        Answer::json(200, &day),
        Answer::new(200).body(news.0.clone()),
        Answer::new(200).body(song.0.clone()),
    ])
}

/// Has the engine play six seconds of the day the agent wrote, and gives its report.
fn render(state_folder: &Path, media_folder: &Path, wav: &Path) -> String {
    let text = |path: &Path| path.to_str().unwrap().to_owned();
    let words = [
        "render".to_owned(),
        "--log".into(),
        text(&state_folder.join("days/2027-01-11.json")),
        "--media".into(),
        text(media_folder),
        "--out".into(),
        text(wav),
        "--seconds".into(),
        "6".into(),
        "--editions".into(),
        text(&state_folder.join("editions.json")),
        "--filler".into(),
        text(&state_folder.join("filler.json")),
    ];
    let mut report = Vec::new();
    tinbox_engine::cli::run(words, &mut report).unwrap();
    String::from_utf8(report).unwrap()
}

#[tokio::test]
async fn the_engine_plays_what_the_agent_fetched() {
    let scratch = Scratch::new("agent-with-engine").unwrap();
    let (song, news) = (fixture("tone.flac"), fixture("tone.mp3"));
    let server = cloud(&song, &news);
    let now: DateTime<Utc> = "2027-01-11T06:00:00Z".parse().unwrap();
    let (state_folder, media_folder) = (scratch.join("state"), scratch.join("media"));
    let identity = Identity {
        cloud: server.address.clone(),
        box_id: BOX.parse().unwrap(),
        station_id: STATION.into(),
        name: "Rack".into(),
        keys: Keys::generate().unwrap(),
    };
    let mut sync = Sync::new(
        Session::new(server.cloud(), identity),
        Media::new(&media_folder),
        StateFolder::new(&state_folder),
        RealDisk,
        Settings {
            reserve_bytes: 0,
            ..Settings::default()
        },
        Box::new(|| 0),
    );
    let mut said = Vec::new();
    let in_step = sync_once(&mut sync, &|| now, &mut said).await.unwrap();
    let said = String::from_utf8(said).unwrap();
    assert!(in_step, "{said}");
    let asked: Vec<String> = server.asked().into_iter().map(|asked| asked.path).collect();
    assert_eq!(
        asked,
        [
            "/box/v1/challenge".to_owned(),
            "/box/v1/token".into(),
            "/box/v1/manifest".into(),
            "/box/v1/days/2027-01-11".into(),
            format!("/box/v1/files/{}", news.1),
            format!("/box/v1/files/{}", song.1),
        ]
    );

    // The engine's own look at the folder the agent wrote.
    let mut folder = state::StateFolder::new(&state_folder);
    let change = folder.poll(FrameTime::from(now));
    assert_eq!(change.problems, Vec::<String>::new());
    let days = change.days.unwrap();
    assert_eq!(days.len(), 1);
    assert_eq!((&*days[0].date, days[0].version), ("2027-01-11", 3));
    assert_eq!(days[0].entries.len(), 2);
    let editions = change.editions.unwrap();
    assert_eq!(editions.len(), 1);
    assert_eq!(&*editions[0].edition_id, "fe_1");
    let filler = change.filler.unwrap();
    assert_eq!(filler.len(), 1);
    // A second look finds nothing new: the agent left no half-written file behind.
    assert!(folder.poll(FrameTime::from(now)).is_empty());

    // The engine finds the audio where the agent put it, and it is audio.
    let mut library = DiskLibrary::new(&media_folder);
    for clip in [&filler[0], &editions[0].clip] {
        let mut source = library.open(clip).unwrap();
        let mut block = vec![0.0_f32; 2 * 4_800];
        assert_eq!(source.read(&mut block).unwrap(), 4_800);
        assert!(block.iter().any(|sample| sample.abs() > 0.01));
    }

    // And plays the day: the song, the bulletin, then the emergency list.
    let report = render(&state_folder, &media_folder, &scratch.join("heard.wav"));
    assert!(
        report.contains("0 failed, 0 skipped, 0 times silent"),
        "{report}"
    );
    let started: Vec<&str> = report
        .lines()
        .filter(|line| line.contains(" started "))
        .collect();
    assert!(started.len() >= 3, "{report}");
    assert!(
        started[0].ends_with("started clip itm_song of sen_1"),
        "{report}"
    );
    assert!(
        started[1].ends_with("started bulletin fe_1 edition fe_1 of sen_2"),
        "{report}"
    );
    assert!(
        started[2].ends_with("started emergency itm_song"),
        "{report}"
    );
}

/// The time of day, as the agent's command line reads it.
fn now() -> DateTime<Utc> {
    DateTime::<Utc>::UNIX_EPOCH + SystemTime::now().duration_since(UNIX_EPOCH).unwrap()
}

fn instant(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// Puts a day of tones that started an hour before `started` on the disk, as the agent
/// leaves it: the audio under its name, the day's log in the state folder.
fn a_day_of_tones(state_folder: &Path, media_folder: &Path, started: DateTime<Utc>) {
    let song = fixture("tone.flac");
    let shelf = media_folder.join(&song.1[..2]);
    fs::create_dir_all(&shelf).unwrap();
    fs::write(shelf.join(&song.1), &song.0).unwrap();
    let today = started.format("%Y-%m-%d").to_string();
    let entries: Vec<Value> = (0..4_000)
        .map(|n| {
            json!({
                "kind": "clip", "id": format!("sen_{n}"), "start": { "kind": "follow" },
                "reserve": false, "clip": tone("itm_song", &song.1),
            })
        })
        .collect();
    let day = json!({
        "stationId": STATION,
        "date": today,
        "version": 1,
        "startsAt": instant(started - chrono::TimeDelta::hours(1)),
        "endsAt": instant(started + chrono::TimeDelta::hours(23)),
        "entries": entries,
    });
    fs::create_dir_all(state_folder.join("days")).unwrap();
    fs::write(
        state_folder.join(format!("days/{today}.json")),
        day.to_string(),
    )
    .unwrap();
}

/// Has the engine play for three and a half seconds in real time, to nobody, and write
/// down what went on air and what left it. Gives its report.
fn play(state_folder: &Path, media_folder: &Path, journal: &Path) -> String {
    let mut live = Live::new(state_folder, media_folder, Sink::Null);
    live.journal = Some(journal.to_owned());
    live.settle = 10;
    live.run_for_ns = Some(3_500_000_000);
    let mut report = Vec::new();
    tinbox_engine::live::run(&live, &AtomicBool::new(false), &mut report).unwrap();
    String::from_utf8(report).unwrap()
}

/// A cloud that signs a box in and takes one outbox batch.
fn cloud_that_listens(started: DateTime<Utc>) -> Server {
    Server::with(vec![
        Answer::json(
            200,
            &json!({
                "nonce": "c1.made-up-nonce-0123456789",
                "expiresAt": instant(started + chrono::TimeDelta::minutes(2)),
            }),
        ),
        Answer::json(
            200,
            &json!({
                "token": "t1.made-up-token",
                "expiresAt": instant(started + chrono::TimeDelta::minutes(50)),
            }),
        ),
        Answer::ack(),
    ])
}

/// How many clips the engine said it started, and how many it said ended or were cut.
fn begun_and_ended(report: &str) -> (usize, usize) {
    let begun = report
        .lines()
        .filter(|line| line.contains(" started clip "))
        .count();
    let ended = report
        .lines()
        .filter(|line| line.contains(" ended clip ") || line.contains(" was cut clip "))
        .count();
    (begun, ended)
}

#[tokio::test]
async fn what_the_engine_played_reaches_the_cloud() {
    let scratch = Scratch::new("agent-reports-engine").unwrap();
    let (state_folder, media_folder) = (scratch.join("state"), scratch.join("media"));
    let journal = scratch.join("journal");
    fs::create_dir_all(scratch.join("agent")).unwrap();
    let started = now();
    a_day_of_tones(&state_folder, &media_folder, started);
    let server = cloud_that_listens(started);
    let reporting = Reporting {
        cloud: server.cloud(),
        identity: Identity {
            cloud: server.address.clone(),
            box_id: BOX.parse().unwrap(),
            station_id: STATION.into(),
            name: "Rack".into(),
            keys: Keys::generate().unwrap(),
        },
        data: scratch.join("agent"),
        journal: Some(journal.clone()),
        machine: None,
        audio: None,
        system: None,
    };

    // The agent is there first: its outbox is new, and reports what airs from now on.
    let mut said = Vec::new();
    assert!(report_once(&reporting, &now, &mut said).await.unwrap());
    assert!(server.asked().is_empty());

    let report = play(&state_folder, &media_folder, &journal);
    let (begun, ended) = begun_and_ended(&report);
    assert!(ended >= 1, "{report}");
    // Every clip that began ended: the one on air when the engine stopped was cut there.
    assert_eq!(begun, ended, "{report}");
    assert!(report.contains(" was cut clip "), "{report}");
    assert!(!report.contains("journal:"), "{report}");

    // The agent reports it, and has nothing left to say.
    assert!(report_once(&reporting, &now, &mut said).await.unwrap());
    let said = String::from_utf8(said).unwrap();
    assert_eq!(
        said.matches("the cloud has everything this box had to report")
            .count(),
        2,
        "{said}"
    );
    let asked = server.asked();
    assert_eq!(
        asked
            .iter()
            .map(|asked| asked.path.as_str())
            .collect::<Vec<_>>(),
        ["/box/v1/challenge", "/box/v1/token", "/box/v1/outbox"]
    );
    let batch = asked[2].json();
    assert_eq!(batch["boxId"], BOX);
    let name = batch["outboxId"].as_str().unwrap();
    assert!(
        name.len() == 16 && name.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "{name}"
    );
    // Every clip is told when it goes on air, and again when it has left it.
    let entries = batch["entries"].as_array().unwrap();
    assert_eq!(entries.len(), begun + ended, "{report}");
    let mut on_air: Option<&Value> = None;
    for (index, entry) in entries.iter().enumerate() {
        assert_eq!(entry["seq"], index as u64 + 1);
        assert_eq!(entry["part"], "clip");
        assert_eq!(entry["itemId"], "itm_song");
        assert_eq!(entry["editionId"], Value::Null);
        assert!(entry["entryId"].as_str().unwrap().starts_with("sen_"));
        let at: DateTime<Utc> = entry["at"].as_str().unwrap().parse().unwrap();
        assert!(
            at >= started - chrono::TimeDelta::seconds(2)
                && at <= started + chrono::TimeDelta::seconds(10),
            "{at} from {started}"
        );
        match entry["kind"].as_str().unwrap() {
            "on_air" => {
                assert!(on_air.is_none(), "{entries:?}");
                assert!(entry.get("playedMs").is_none() && entry.get("ending").is_none());
                on_air = Some(entry);
            }
            "as_run" => {
                // The one that went on air before it, at the same instant.
                let its_start = on_air.take().unwrap();
                assert_eq!(its_start["at"], entry["at"]);
                assert_eq!(its_start["entryId"], entry["entryId"]);
                // A whole tone, or the part of one the engine's stop left of it.
                let played = entry["playedMs"].as_u64().unwrap();
                assert!(played <= 1_500, "{entry}");
            }
            other => panic!("an entry of kind {other}: {entry}"),
        }
    }
    // Nothing is left on air: the newest thing the cloud knows is that the clip the
    // engine's stop cut has left it.
    assert!(on_air.is_none(), "{entries:?}");
    assert_eq!(entries.last().unwrap()["ending"], "trimmed", "{entries:?}");
    assert!(
        entries
            .iter()
            .any(|entry| entry["playedMs"] == 1_500 && entry["ending"] == "complete"),
        "{entries:?}"
    );

    // A third look sends nothing: the server's script is at its end, and nothing is asked.
    let mut said = Vec::new();
    assert!(report_once(&reporting, &now, &mut said).await.unwrap());
    assert_eq!(server.asked().len(), 3);
}
