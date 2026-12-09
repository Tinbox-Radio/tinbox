//! The engine from its command line, on real files: a day log in the contract's JSON, a
//! folder of audio in five formats, and the WAV that comes out.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::cast_precision_loss,
    reason = "tests report problems by panicking"
)]

use std::{
    f32::consts::TAU,
    path::{Path, PathBuf},
};

use serde_json::{Value, json};

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../audio/tests/fixtures");

/// A scratch folder that is removed when the test ends.
struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("tinbox-engine-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(path.join("media")).unwrap();
        Self(path)
    }

    /// Puts a fixture in the media folder the way the box keeps files: by a SHA-256 (made
    /// up here from one letter), under its first two characters.
    fn shelve(&self, fixture: &str, letter: char) -> String {
        let sha = letter.to_string().repeat(64);
        let folder = self.0.join("media").join(&sha[..2]);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::copy(Path::new(FIXTURES).join(fixture), folder.join(&sha)).unwrap();
        sha
    }

    fn write(&self, name: &str, value: &Value) -> String {
        let path = self.0.join(name);
        std::fs::write(&path, serde_json::to_string_pretty(value).unwrap()).unwrap();
        path.to_str().unwrap().to_owned()
    }

    fn path(&self, name: &str) -> String {
        self.0.join(name).to_str().unwrap().to_owned()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The fixtures are two seconds long: 0.2 s of silence, 1.6 s of tone, 0.2 s of silence.
/// This clip plays the tone and lets the next entry start 0.1 s before its end.
fn tone(item: &str, sha: &str) -> Value {
    json!({
        "itemId": item,
        "sha256": sha,
        "cueInMs": 200,
        "segueMs": 1_700,
        "cueOutMs": 1_800,
        "gainDb": 0.0,
        "flipRight": false,
    })
}

fn clip_entry(id: &str, start: &Value, clip: &Value) -> Value {
    json!({ "kind": "clip", "id": id, "start": start, "reserve": false, "clip": clip })
}

fn follow() -> Value {
    json!({ "kind": "follow" })
}

fn fixed(at: &str) -> Value {
    json!({ "kind": "fixed", "at": at })
}

fn run(words: &[&str]) -> (Result<(), tinbox_engine::cli::CliError>, String) {
    let mut out = Vec::new();
    let result = tinbox_engine::cli::run(words.iter().map(|word| (*word).to_owned()), &mut out);
    (result, String::from_utf8(out).unwrap())
}

/// The file's left channel, as samples between -1 and 1.
fn left_channel(path: &str) -> Vec<f32> {
    let mut reader = hound::WavReader::open(path).unwrap();
    assert_eq!(reader.spec().sample_rate, 48_000);
    assert_eq!(reader.spec().channels, 2);
    reader
        .samples::<i16>()
        .step_by(2)
        .map(|sample| f32::from(sample.unwrap()) / 32_768.0)
        .collect()
}

fn rms(samples: &[f32]) -> f32 {
    let count = samples.len() as f32;
    (samples.iter().map(|sample| sample * sample).sum::<f32>() / count).sqrt()
}

/// How much of `hz` there is in the samples: the amplitude of that tone.
fn amount_of(samples: &[f32], hz: f32) -> f32 {
    let (mut sin, mut cos) = (0.0, 0.0);
    for (n, sample) in samples.iter().enumerate() {
        let phase = TAU * hz * n as f32 / 48_000.0;
        sin += sample * phase.sin();
        cos += sample * phase.cos();
    }
    let count = samples.len() as f32;
    2.0 * (sin * sin + cos * cos).sqrt() / count
}

/// 13:00:00 a FLAC at a fixed start; an MP3 follows at its segue point (1.5 s); a file that
/// is not on the box is passed over; a news slot plays the Ogg edition behind an MP2 intro.
/// At 13:00:07 a fixed start cuts the song on air.
fn the_day(flac: &str, mp3: &str, mp2: &str, missing: &str) -> Value {
    json!({
        "stationId": "stn_1",
        "date": "2026-12-09",
        "version": 1,
        "startsAt": "2026-12-09T13:00:00.000Z",
        "endsAt": "2026-12-09T14:00:00.000Z",
        "entries": [
            clip_entry("ent_1", &fixed("2026-12-09T13:00:00.000Z"), &tone("itm_flac", flac)),
            clip_entry("ent_2", &follow(), &tone("itm_mp3", mp3)),
            clip_entry("ent_3", &follow(), &tone("itm_gone", missing)),
            {
                "kind": "bulletin",
                "id": "ent_4",
                "start": { "kind": "follow" },
                "reserve": false,
                "feedId": "feed_news",
                "expectedMs": 3_000,
                "freshFrom": "2026-12-09T12:30:00.000Z",
                "fallback": { "kind": "skip" },
                "intro": tone("itm_intro", mp2),
                "outro": null,
            },
            clip_entry("ent_5", &follow(), &tone("itm_flac", flac)),
            clip_entry("ent_6", &follow(), &tone("itm_mp3", mp3)),
            clip_entry("ent_7", &fixed("2026-12-09T13:00:07.000Z"), &tone("itm_flac", flac)),
        ],
    })
}

#[test]
fn a_day_log_is_rendered_from_files_with_its_fixed_start_on_time() {
    let scratch = Scratch::new("day");
    let flac = scratch.shelve("tone.flac", 'a');
    let mp3 = scratch.shelve("tone.mp3", 'b');
    let ogg = scratch.shelve("tone.ogg", 'c');
    let mp2 = scratch.shelve("tone.mp2", 'd');
    let missing = "e".repeat(64);

    let log = scratch.write("day.json", &the_day(&flac, &mp3, &mp2, &missing));
    let editions = scratch.write(
        "editions.json",
        &json!([{
            "feedId": "feed_news",
            "editionId": "edn_1",
            "receivedAt": "2026-12-09T12:45:00.000Z",
            "clip": tone("itm_news", &ogg),
        }]),
    );
    let filler = scratch.write("filler.json", &json!([tone("itm_emergency", &ogg)]));
    let wav = scratch.path("out.wav");

    let (result, report) = run(&[
        "render",
        "--log",
        &log,
        "--media",
        &scratch.path("media"),
        "--out",
        &wav,
        "--editions",
        &editions,
        "--filler",
        &filler,
        "--seconds",
        "12",
    ]);
    result.unwrap();

    let lines: Vec<&str> = report.lines().collect();
    let expected = [
        "2026-12-09T13:00:00.000Z+0 started clip itm_flac of ent_1",
        "2026-12-09T13:00:01.500Z+0 ended clip itm_flac of ent_1 after 1500 ms",
        "2026-12-09T13:00:01.500Z+0 started clip itm_mp3 of ent_2",
        "2026-12-09T13:00:03.000Z+0 ended clip itm_mp3 of ent_2 after 1500 ms",
        "2026-12-09T13:00:03.000Z+0 failed clip itm_gone of ent_3: the file is not on the box",
        "2026-12-09T13:00:03.000Z+0 started intro itm_intro of ent_4",
        "2026-12-09T13:00:04.500Z+0 ended intro itm_intro of ent_4 after 1500 ms",
        "2026-12-09T13:00:04.500Z+0 started bulletin itm_news edition edn_1 of ent_4",
        "2026-12-09T13:00:06.000Z+0 ended bulletin itm_news edition edn_1 of ent_4 after 1500 ms",
        "2026-12-09T13:00:06.000Z+0 started clip itm_flac of ent_5",
        "2026-12-09T13:00:07.000Z+0 was cut clip itm_flac of ent_5 after 1000 ms",
        "2026-12-09T13:00:07.000Z+0 skipped ent_6: a later start came first",
        "2026-12-09T13:00:07.000Z+0 started clip itm_flac of ent_7",
        "2026-12-09T13:00:08.500Z+0 ended clip itm_flac of ent_7 after 1500 ms",
        "2026-12-09T13:00:08.500Z+0 started emergency itm_emergency",
        "2026-12-09T13:00:10.000Z+0 ended emergency itm_emergency after 1500 ms",
        "2026-12-09T13:00:10.000Z+0 started emergency itm_emergency",
        "2026-12-09T13:00:11.500Z+0 ended emergency itm_emergency after 1500 ms",
        "2026-12-09T13:00:11.500Z+0 started emergency itm_emergency",
    ];
    assert_eq!(lines[..expected.len()], expected);
    assert_eq!(
        lines[expected.len()],
        format!(
            "12 s of 2026-12-09 from 2026-12-09T13:00:00.000Z+0 in {wav}: 9 started, 1 failed, 1 skipped, 0 times silent"
        )
    );

    let left = left_channel(&wav);
    assert_eq!(left.len(), 12 * 48_000);
    // The left channel of every fixture is 440 Hz at half of full scale, and it is on air
    // from the first frame: the 0.2 s of silence in the file is before the cue in.
    assert!(rms(&left[..480]) > 0.2, "{}", rms(&left[..480]));
    for (what, at_ms) in [
        ("flac", 500),
        ("mp3", 2_000),
        ("mp2", 3_500),
        ("ogg", 5_000),
        ("after the cut", 7_300),
    ] {
        let from = at_ms * 48;
        let window = &left[from..from + 4_800];
        let level = amount_of(window, 440.0);
        assert!((0.4..0.6).contains(&level), "{what}: 440 Hz at {level}");
        assert!(
            amount_of(window, 660.0) < 0.05,
            "{what}: the right channel leaks"
        );
    }
    // Towards the fixed start at 7 s the song on air has faded: 0.1 s before it, it is
    // far down; on it the next one is there at once.
    assert!(rms(&left[6_900 * 48..6_990 * 48]) < 0.05);
    assert!(rms(&left[7_000 * 48..7_010 * 48]) > 0.2);
}

#[test]
fn a_render_starts_in_the_middle_of_a_day_and_fills_what_it_cannot_play() {
    let scratch = Scratch::new("middle");
    let flac = scratch.shelve("tone.flac", 'a');
    let aiff = scratch.shelve("tone.aiff", 'f');
    let log = scratch.write(
        "day.json",
        &json!({
            "stationId": "stn_1",
            "date": "2026-12-09",
            "version": 3,
            "startsAt": "2026-12-09T13:00:00.000Z",
            "endsAt": "2026-12-09T14:00:00.000Z",
            "entries": [
                clip_entry("ent_1", &fixed("2026-12-09T13:00:00.000Z"), &tone("itm_1", &flac)),
                clip_entry("ent_2", &follow(), &tone("itm_2", &flac)),
                clip_entry("ent_3", &follow(), &tone("itm_3", &flac)),
                clip_entry("ent_4", &fixed("2026-12-09T13:00:10.000Z"), &tone("itm_4", &flac)),
            ],
        }),
    );
    // A quarter of a second of 8 kHz mono, all of it.
    let filler = scratch.write(
        "filler.json",
        &json!([{
            "itemId": "itm_short", "sha256": aiff, "cueInMs": 0, "segueMs": 250, "cueOutMs": 250,
            "gainDb": -6.0, "flipRight": false,
        }]),
    );
    let wav = scratch.path("out.wav");

    // At 13:00:02 the second entry is on air by the clock (1.5 s to 3.0 s): the box takes
    // the third, never the rest of the second.
    let (result, report) = run(&[
        "render",
        "--log",
        &log,
        "--media",
        &scratch.path("media"),
        "--out",
        &wav,
        "--filler",
        &filler,
        "--from",
        "2026-12-09T13:00:02.000Z",
        "--seconds",
        "9",
    ]);
    result.unwrap();
    let lines: Vec<&str> = report.lines().collect();
    assert_eq!(
        lines[0],
        "2026-12-09T13:00:02.000Z+0 started clip itm_3 of ent_3"
    );
    assert_eq!(
        lines[1],
        "2026-12-09T13:00:03.500Z+0 ended clip itm_3 of ent_3 after 1500 ms"
    );
    assert_eq!(
        lines[2],
        "2026-12-09T13:00:03.500Z+0 started emergency itm_short"
    );
    assert!(lines.contains(&"2026-12-09T13:00:10.000Z+0 started clip itm_4 of ent_4"));
    assert!(
        lines.iter().all(|line| !line.contains("silent:")),
        "{report}"
    );

    let left = left_channel(&wav);
    assert_eq!(left.len(), 9 * 48_000);
    // The emergency clip is mono at 8 kHz and 6 dB down: it plays, resampled, on both sides.
    assert!(rms(&left[4_000 * 48..5_000 * 48]) > 0.02);
}

#[test]
fn a_stretch_too_long_for_one_file_is_refused() {
    let scratch = Scratch::new("long");
    let log = scratch.write(
        "day.json",
        &json!({
            "stationId": "stn_1", "date": "2026-12-09", "version": 1,
            "startsAt": "2026-12-09T13:00:00.000Z", "endsAt": "2026-12-09T14:00:00.000Z",
            "entries": [],
        }),
    );
    let wav = scratch.path("out.wav");
    let (result, _) = run(&[
        "render",
        "--log",
        &log,
        "--media",
        &scratch.path("media"),
        "--out",
        &wav,
        "--seconds",
        "86400",
    ]);
    let said = result.unwrap_err().to_string();
    assert!(
        said.starts_with("86400 s does not fit in one WAV file"),
        "{said}"
    );
    assert!(!Path::new(&wav).exists());

    for (flag, value, said) in [
        (
            "--seconds",
            "soon",
            "--seconds soon is not a number of seconds",
        ),
        ("--seconds", "0", "--seconds 0 is not a number of seconds"),
        ("--from", "noon", "--from noon is not an instant"),
    ] {
        let (result, _) = run(&[
            "render", "--log", &log, "--media", "m", "--out", &wav, flag, value,
        ]);
        assert!(result.unwrap_err().to_string().starts_with(said));
    }
}
