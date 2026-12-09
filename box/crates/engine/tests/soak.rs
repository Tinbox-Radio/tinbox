//! The box runs for months: playing must not cost memory. This plays a few hundred clips
//! from real files in four formats, resampled, and checks that the process is no larger
//! at the end than after the first ones.
//!
//! It reads the process's own size from `/proc`, so it runs on Linux only, which is where
//! the box and the build run.

#![cfg(target_os = "linux")]
#![allow(
    clippy::panic,
    clippy::unwrap_used,
    reason = "tests report problems by panicking"
)]

use std::{convert::Infallible, path::Path, sync::Arc};

use tinbox_engine::{
    log::{Clip, Content, Entry, Start},
    player::{Event, Player, Settings},
    render::render,
    source::DiskLibrary,
    timing::FrameTime,
};

/// Each clip is on air for 0.2 s and plays out for another 0.1 s under the next one.
const ON_AIR: u64 = 9_600;

/// The memory the process holds right now, in KiB.
fn resident_kib() -> u64 {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    let line = status
        .lines()
        .find(|line| line.starts_with("VmRSS:"))
        .unwrap();
    line.split_whitespace().nth(1).unwrap().parse().unwrap()
}

#[test]
fn memory_does_not_grow_while_clips_come_and_go() {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join("engine-soak");
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../audio/tests/fixtures");
    let files = [
        ('a', "tone.mp3"),
        ('b', "tone.flac"),
        ('c', "tone.ogg"),
        ('d', "tone.mp2"),
    ];
    let clips: Vec<Clip> = files
        .iter()
        .map(|(letter, name)| {
            let sha = letter.to_string().repeat(64);
            std::fs::create_dir_all(root.join(&sha[..2])).unwrap();
            std::fs::copy(fixtures.join(name), root.join(&sha[..2]).join(&sha)).unwrap();
            Clip {
                item_id: Arc::from(*name),
                sha256: Arc::from(sha),
                cue_in: 9_600,
                segue: 9_600 + ON_AIR,
                cue_out: 9_600 + ON_AIR + 4_800,
                gain: 0.8,
                flip_right: false,
            }
        })
        .collect();

    // Every fortieth entry has a fixed start a little early, so clips are cut as well as
    // played out, and one in sixteen is a file that is not there.
    let total: u64 = 800;
    let entries: Vec<Entry> = (0..total)
        .map(|n| {
            let mut clip = clips[usize::try_from(n % 4).unwrap()].clone();
            if n % 16 == 7 {
                clip.sha256 = Arc::from("e".repeat(64));
            }
            Entry {
                id: Arc::from(format!("e{n}")),
                start: if n % 40 == 0 {
                    Start::Fixed(FrameTime(n * (ON_AIR - 100)))
                } else {
                    Start::Follow
                },
                reserve: false,
                content: Content::Clip(clip),
            }
        })
        .collect();

    let mut player = Player::new(DiskLibrary::new(&root), Settings::default());
    player.load_entries(entries, FrameTime(0), FrameTime(0));
    let mut at = FrameTime(0);
    let mut started = 0;
    let mut play = |clips: u64| {
        let frames = clips * ON_AIR;
        render(
            &mut player,
            at,
            frames,
            |_| Ok::<(), Infallible>(()),
            |event| started += u64::from(matches!(event, Event::Started { .. })),
        )
        .unwrap();
        at = at.plus(frames);
        resident_kib()
    };

    let warm = play(200);
    let end = play(560);
    assert!(started > 650, "only {started} clips started");
    // A decoder or a file left behind per clip would be tens of megabytes by now; the
    // allocator's own coming and going is under one.
    assert!(
        end < warm + 3 * 1_024,
        "the process grew from {warm} KiB to {end} KiB over 560 clips"
    );
}
