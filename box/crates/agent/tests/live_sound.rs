//! The command that records what the box plays, as a real process: what it prints is the
//! sound, and letting it go ends it with everything it started.

#![allow(
    clippy::panic,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

use std::time::Duration;

use tinbox_agent::live::{Recorder, ShellRecorder, Sound};

async fn all_of(sound: &mut impl Sound) -> Vec<u8> {
    let mut into = [0_u8; 64];
    let mut got = Vec::new();
    loop {
        let read = sound.read(&mut into).await.expect("the output reads");
        if read == 0 {
            return got;
        }
        got.extend_from_slice(&into[..read]);
    }
}

#[tokio::test]
async fn what_the_command_prints_is_the_sound() {
    let mut recorder = ShellRecorder::new("printf 'ID3sound'");
    let mut sound = recorder.start().expect("it starts");
    assert_eq!(all_of(&mut sound).await, b"ID3sound");
}

fn runs(pid: &str) -> bool {
    std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| !stat.contains(") Z "))
}

#[tokio::test]
async fn a_command_let_go_is_ended_with_what_it_started() {
    // It starts another program, says which, and goes on for ever.
    let mut recorder = ShellRecorder::new("sh -c 'sleep 600 & echo $!; sleep 600'");
    let mut sound = recorder.start().expect("it starts");
    let mut into = [0_u8; 64];
    let read = sound.read(&mut into).await.expect("the output reads");
    let pid = String::from_utf8_lossy(&into[..read]).trim().to_owned();
    assert!(runs(&pid), "the program it started runs");
    drop(sound);
    for _ in 0..50 {
        if !runs(&pid) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("what the command started still runs");
}
