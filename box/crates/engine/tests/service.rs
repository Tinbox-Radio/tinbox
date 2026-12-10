//! The engine as the box runs it: the program itself, started the way systemd starts a
//! service of the kind `notify`, told to stop by a signal. What it says to the system
//! that runs it is heard on a socket of the test's own.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    reason = "tests report problems by panicking"
)]

mod common;

use std::{
    io::{BufRead, BufReader},
    path::Path,
    process::{Child, ChildStdout, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

use common::{scratch, shelve, write_day};
use tinbox_contract::box_v1::AirEnding;
use tinbox_control::journal::{Line, file_name};
use tinbox_system::{Listener, NOTIFY_SOCKET, WATCHDOG_PID, WATCHDOG_USEC};

const SOON: Duration = Duration::from_secs(10);

/// Starts the engine on `root` as a service that is asked for a sign of life every 0.4 s,
/// so that one is due every 0.2 s.
fn start(root: &Path, listener: &Listener, output: &str) -> Child {
    let at = |folder: &str| root.join(folder).display().to_string();
    Command::new(env!("CARGO_BIN_EXE_tinbox-engine"))
        .args(["run", "--state", &at("state"), "--media", &at("media")])
        .args(["--journal", &at("journal"), "--output", output])
        .env(NOTIFY_SOCKET, listener.name())
        .env(WATCHDOG_USEC, "400000")
        .env_remove(WATCHDOG_PID)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap()
}

/// The engine's report, a line at a time, read on a thread of its own so that waiting
/// for a line has an end.
fn report_of(stdout: ChildStdout) -> Receiver<String> {
    let (send, lines) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if send.send(line).is_err() {
                break;
            }
        }
    });
    lines
}

/// Reads the report up to the first line that holds `what`; panics with what was said
/// when that line does not come.
fn wait_for(lines: &Receiver<String>, said: &mut Vec<String>, what: &str) {
    let until = Instant::now() + SOON;
    loop {
        let left = until.saturating_duration_since(Instant::now());
        // No line in time, or no more lines at all: either way it was not said.
        let Ok(line) = lines.recv_timeout(left) else {
            panic!("nothing said about {what:?}:\n{}", said.join("\n"));
        };
        let found = line.contains(what);
        said.push(line);
        if found {
            return;
        }
    }
}

fn signal(child: &Child, name: &str) {
    let done = Command::new("kill")
        .args([name, &child.id().to_string()])
        .status()
        .unwrap();
    assert!(done.success());
}

#[test]
fn the_program_says_it_started_and_is_going_and_ends_what_is_on_air_when_told_to_stop() {
    let root = scratch("service");
    let shas = [
        shelve(&root, "tone.flac", 'a'),
        shelve(&root, "tone.mp3", 'b'),
    ];
    write_day(&root, &shas);
    let listener = Listener::at(root.join("notify")).unwrap();
    let mut child = start(&root, &listener, "null");
    let lines = report_of(child.stdout.take().unwrap());
    let mut said = Vec::new();

    // Started, and alive at once and again and again.
    assert_eq!(listener.next(SOON).unwrap().as_deref(), Some("READY=1"));
    let before = Instant::now();
    for _ in 0..3 {
        assert_eq!(listener.next(SOON).unwrap().as_deref(), Some("WATCHDOG=1"));
    }
    // Three signs of life: the first at once, the others 0.2 s apart.
    assert!(before.elapsed() >= Duration::from_millis(300));
    wait_for(&lines, &mut said, "watched: a sign of life every 200 ms");

    // Something is on air; then the engine is told to stop, as systemd tells it.
    wait_for(&lines, &mut said, " started clip itm_");
    signal(&child, "-TERM");
    let until = Instant::now() + SOON;
    loop {
        let left = until.saturating_duration_since(Instant::now());
        match listener.next(left).unwrap().as_deref() {
            Some("WATCHDOG=1") => {}
            Some("STOPPING=1") => break,
            other => panic!("heard {other:?} and not that the engine is stopping"),
        }
    }
    let status = child.wait().unwrap();
    assert!(status.success(), "{status}");

    // It said so, in its report and in its journal: the clip on air was cut there.
    wait_for(&lines, &mut said, " was cut ");
    wait_for(&lines, &mut said, "stopped: Stats");
    let journal = std::fs::read_to_string(root.join("journal").join(file_name(1))).unwrap();
    let written: Vec<Line> = journal
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let (mut started, mut ended) = (0, 0);
    for line in &written {
        match line {
            Line::Started(_) => started += 1,
            Line::Ended(_) => ended += 1,
        }
    }
    assert!(started > 0, "{journal}");
    assert_eq!(started, ended, "{journal}");
    let Some(Line::Ended(last)) = written.last() else {
        panic!("the journal does not end with a clip that ended:\n{journal}");
    };
    assert_eq!(last.ending, AirEnding::Trimmed);

    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn an_output_that_hangs_gets_no_more_signs_of_life() {
    let root = scratch("service-hung");
    let listener = Listener::at(root.join("notify")).unwrap();
    // `sleep` never reads: once its pipe is full, the chunk being handed over never ends.
    // It outlives the test by a few seconds, so it is kept off the test's own output.
    let mut child = start(&root, &listener, "sleep 8 > /dev/null 2>&1");
    let lines = report_of(child.stdout.take().unwrap());
    let mut said = Vec::new();
    wait_for(&lines, &mut said, "watched: a sign of life every 200 ms");

    assert_eq!(listener.next(SOON).unwrap().as_deref(), Some("READY=1"));
    // The pipe takes a third of a second of sound at once, and then nothing: after the
    // signs of life of that first moment none comes, for five times as long as one is
    // due. systemd would end the engine here and start it again.
    let mut signs = 0;
    while listener.next(Duration::from_secs(1)).unwrap().is_some() {
        signs += 1;
        assert!(signs < 6, "the engine keeps saying it is alive");
    }
    assert!(signs >= 1);

    // Ended as systemd ends a service that does not answer.
    signal(&child, "-KILL");
    assert!(!child.wait().unwrap().success());
    std::fs::remove_dir_all(&root).unwrap();
}
