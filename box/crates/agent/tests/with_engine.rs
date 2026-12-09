//! The agent and the engine on one disk: what the agent fetches over HTTP, the engine
//! reads from the state folder and plays from the media folder. Real files, real sockets.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

mod common;

use std::{fs, path::Path};

use chrono::{DateTime, Utc};
use common::{Answer, Server};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tinbox_agent::{
    cli::sync_once,
    identity::{Identity, Keys},
    session::Session,
    store::{Media, RealDisk, StateFolder, hex_of},
    sync::{Settings, Sync},
};
use tinbox_engine::{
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
