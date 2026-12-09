//! The engine running in real time on real files: a state folder as the agent writes it,
//! a folder of audio, and a command that takes the sound. These tests take as long as
//! what they play; everything that can be checked on made-up clocks is in `src/feeder.rs`.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::cast_precision_loss,
    reason = "tests report problems by panicking"
)]

use std::{
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::DateTime;
use serde_json::{Value, json};
use tinbox_contract::box_v1::{AirEnding, AirPart};
use tinbox_control::journal::{Aired, Line, Started, file_name};
use tinbox_engine::live::{Live, Sink, run};

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../audio/tests/fixtures");

/// A scratch folder with `media/` and `state/` in it, emptied before the test.
fn scratch(name: &str) -> PathBuf {
    let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("live-{name}"));
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(path.join("media")).unwrap();
    std::fs::create_dir_all(path.join("state/days")).unwrap();
    path
}

/// Puts a fixture in the media folder under a made-up SHA-256.
fn shelve(root: &Path, fixture: &str, letter: char) -> String {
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
fn write_day(root: &Path, shas: &[String]) -> String {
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

fn rms(samples: &[f32]) -> f32 {
    let count = samples.len() as f32;
    (samples.iter().map(|sample| sample * sample).sum::<f32>() / count).sqrt()
}

/// What went on air and what left it is in the journal when the engine has stopped: a line
/// for each tone that started and one for each that ended, as many as the engine said
/// (`lines`, its report), with when it went on air. The engine began at `began`.
fn in_the_journal(folder: &Path, lines: &[&str], began: u64) {
    let report = lines.join("\n");
    let journal = std::fs::read_to_string(folder.join(file_name(1))).unwrap();
    let written: Vec<Line> = journal
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let started: Vec<&Started> = written
        .iter()
        .filter_map(|line| match line {
            Line::Started(started) => Some(started),
            Line::Ended(_) => None,
        })
        .collect();
    let aired: Vec<&Aired> = written
        .iter()
        .filter_map(|line| match line {
            Line::Ended(aired) => Some(aired),
            Line::Started(_) => None,
        })
        .collect();
    assert!(!aired.is_empty(), "{report}");
    assert_eq!(
        started.len(),
        lines
            .iter()
            .filter(|line| line.contains(" started "))
            .count(),
        "{report}"
    );
    // The one on air when the engine stopped started and did not end.
    assert_eq!(started.len(), aired.len() + 1, "{report}");
    // A tone ends after it started, and is the one that started then.
    for (n, line) in aired.iter().enumerate() {
        let before = written
            .iter()
            .position(|other| matches!(other, Line::Ended(ended) if ended == *line))
            .unwrap();
        let its_start = written[..before]
            .iter()
            .filter_map(|other| match other {
                Line::Started(started) => Some(started),
                Line::Ended(_) => None,
            })
            .next_back()
            .unwrap();
        assert_eq!(its_start, started[n], "{written:?}");
        assert_eq!(its_start.at_ms, line.at_ms, "{written:?}");
        assert_eq!(its_start.item_id, line.item_id);
        assert_eq!(its_start.entry_id, line.entry_id);
        assert_eq!(its_start.part, line.part);
    }
    assert_eq!(
        aired.len(),
        lines
            .iter()
            .filter(|line| [" ended ", " was cut ", " broke "]
                .iter()
                .any(|how| line.contains(how)))
            .count(),
        "{report}"
    );
    assert!(!report.contains("journal:"), "{report}");
    for line in &aired {
        assert_eq!(line.part, AirPart::Clip);
        assert!(line.item_id == "itm_0" || line.item_id == "itm_1");
        assert!(line.entry_id.as_deref().unwrap().starts_with("ent_"));
        assert_eq!(line.edition_id, None);
        // The first one may be joined under way; the others play their 1.5 s up to
        // where the next one starts.
        assert!((1..=1_500).contains(&line.played_ms), "{line:?}");
        // On air while the engine ran, give or take the 200 ms to the ear.
        assert!(
            (began..=began + 4_000).contains(&line.at_ms),
            "{line:?} from {began}"
        );
    }
    assert!(
        aired
            .iter()
            .any(|line| line.played_ms == 1_500 && line.ending == AirEnding::Complete),
        "{aired:?}"
    );
}

#[test]
fn a_state_folder_is_played_to_a_command_in_real_time() {
    let root = scratch("command");
    let shas = [
        shelve(&root, "tone.flac", 'a'),
        shelve(&root, "tone.mp3", 'b'),
    ];
    let date = write_day(&root, &shas);
    let heard = root.join("heard.raw");

    let mut live = Live::new(
        root.join("state"),
        root.join("media"),
        Sink::Command(format!("cat > {}", heard.display())),
    );
    live.journal = Some(root.join("journal"));
    // A tenth of a second of settling, three seconds in all.
    live.settle = 10;
    live.run_for_ns = Some(3_000_000_000);
    let began = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let mut out = Vec::new();
    let stats = run(&live, &AtomicBool::new(false), &mut out).unwrap();
    let report = String::from_utf8(out).unwrap();

    // What was said, in order: the start, the clock, the log, what played, the end.
    let lines: Vec<&str> = report.lines().collect();
    assert!(lines[0].starts_with("tinbox-engine "), "{report}");
    assert!(
        lines[0].contains("200 ms to the ear, 500 ms rendered ahead"),
        "{report}"
    );
    let said = |what: &str| {
        lines
            .iter()
            .position(|line| line.contains(what))
            .unwrap_or_else(|| panic!("nothing said about {what:?}:\n{report}"))
    };
    let log = said(&format!("log: {date} v7 (4000 entries)"));
    let clock = said("on the clock");
    let started = said("started clip itm_");
    assert!(log < clock && clock < started, "{report}");
    assert!(
        lines.last().unwrap().starts_with("stopped: Stats"),
        "{report}"
    );
    assert!(!report.contains("failed"), "{report}");
    assert!(!report.contains("refuses"), "{report}");

    // The command got stereo floats at the clock's pace: about three seconds of them, with
    // the half second the pump may run ahead and whatever a busy machine was held up.
    let bytes = std::fs::read(&heard).unwrap();
    assert_eq!(bytes.len() % 8, 0);
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|four| f32::from_le_bytes([four[0], four[1], four[2], four[3]]))
        .collect();
    let frames = samples.len() / 2;
    assert!((48_000..=170_000).contains(&frames), "{frames} frames");
    // And it is the tones, not silence: the fixtures' tone is a quarter of full scale.
    let level = rms(&samples[samples.len() / 2..]);
    assert!(level > 0.05 && level < 0.5, "level {level}");
    assert!(stats.rendered >= 48_000);
    assert_eq!(stats.refused, 0);
    assert_eq!(stats.lost_events, 0);

    in_the_journal(
        &root.join("journal"),
        &lines,
        u64::try_from(began.as_millis()).unwrap(),
    );

    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn without_a_log_or_an_emergency_list_the_engine_runs_and_says_it_is_silent() {
    let root = scratch("empty");
    let mut live = Live::new(root.join("state"), root.join("media"), Sink::Null);
    live.settle = 5;
    live.run_for_ns = Some(400_000_000);
    let mut out = Vec::new();
    let stats = run(&live, &AtomicBool::new(false), &mut out).unwrap();
    let report = String::from_utf8(out).unwrap();

    assert!(report.contains("output null, 0 ms to the ear"), "{report}");
    assert!(report.contains("log: none"), "{report}");
    assert!(report.contains("emergency list: 0 clips"), "{report}");
    assert!(report.contains("silent: nothing to play"), "{report}");
    assert!(stats.rendered > 0);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn the_engine_stops_when_told() {
    let root = scratch("stop");
    let live = Live::new(root.join("state"), root.join("media"), Sink::Null);
    let mut out = Vec::new();
    let stats = run(&live, &AtomicBool::new(true), &mut out).unwrap();
    assert_eq!(stats.rendered, 0);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn an_output_that_takes_nothing_any_more_does_not_keep_the_engine_from_stopping() {
    let root = scratch("stuck");
    // `sleep` never reads: once its pipe is full, the chunk being handed over never ends.
    // It outlives the test by a few seconds, so it is kept off the test's own output.
    let mut live = Live::new(
        root.join("state"),
        root.join("media"),
        Sink::Command("sleep 4 > /dev/null 2>&1".to_owned()),
    );
    live.settle = 5;
    live.run_for_ns = Some(600_000_000);
    live.let_go_ns = 300_000_000;
    let mut out = Vec::new();
    let error = run(&live, &AtomicBool::new(false), &mut out).unwrap_err();
    assert_eq!(error.to_string(), "the output does not let go");
    let report = String::from_utf8(out).unwrap();
    assert!(
        report.lines().last().unwrap().starts_with("stopped: "),
        "{report}"
    );
    std::fs::remove_dir_all(&root).unwrap();
}
