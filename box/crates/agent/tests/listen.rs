//! Listening in to a box from afar: `usr/lib/tinbox/listen` and `listen-one` under
//! `box/image`, run here against stand-ins for Google's metadata server, `socat`, `pw-cat` and
//! `lame`, and their unit held to them.
//!
//! Only the secret word may give sound; the word never stands on a command line; and nothing
//! is served on a machine that is not Google's or before the word is given.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Command, Output, Stdio},
};

use image::{in_tree, lines, one, read, settings};
use tinbox_testkit::Scratch;

const LISTEN: &str = "/usr/lib/tinbox/listen";
const ONE: &str = "/usr/lib/tinbox/listen-one";
const LIVE_SOUND: &str = "/usr/lib/tinbox/live-sound";
const AGENT_UNIT: &str = "/usr/lib/systemd/system/tinbox-agent.service";
const UNIT: &str = "/usr/lib/systemd/system/tinbox-listen.service";
const ENGINE_UNIT: &str = "/usr/lib/systemd/system/tinbox-engine.service";
const PRESET: &str = "/usr/lib/systemd/system-preset/80-tinbox.preset";
const WORD: &str = "bkdfgHJXLN-prstv_42";

fn program(path: &Path, script: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn said(output: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

/// A machine with stand-ins: `metadata/<name>` is a value of its metadata; `socat` writes
/// down its words; `pw-cat` writes its words down and says "SOUND"; `lame` writes its words
/// down and passes what it reads on, as "MP3:" and it.
struct Machine {
    scratch: Scratch,
}

impl Machine {
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(name).unwrap();
        let bin = scratch.join("bin");
        program(
            &bin.join("curl"),
            "for word in \"$@\"; do last=$word; done\n\
             case \" $* \" in *' --header Metadata-Flavor: Google '*) ;; *) exit 9 ;; esac\n\
             file=\"$TEST_ROOT/metadata/${last##*/}\"\n\
             [ -f \"$file\" ] || exit 22\n\
             cat \"$file\"",
        );
        program(
            &bin.join("socat"),
            "printf '%s\\n' \"$@\" > \"$TEST_ROOT/socat.words\"",
        );
        program(
            &bin.join("pw-cat"),
            "printf '%s\\n' \"$@\" > \"$TEST_ROOT/pw-cat.words\"\nprintf SOUND",
        );
        program(
            &bin.join("lame"),
            "printf '%s\\n' \"$@\" > \"$TEST_ROOT/lame.words\"\nprintf MP3:\ncat",
        );
        fs::create_dir_all(scratch.join("run")).unwrap();
        Self { scratch }
    }

    fn metadata(&self, name: &str, value: &str) {
        let folder = self.scratch.join("metadata");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join(name), value).unwrap();
    }

    fn command(&self, script: &str) -> Command {
        let mut command = Command::new("bash");
        command
            .arg(in_tree(script))
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.scratch.join("bin").display()),
            )
            .env("TEST_ROOT", self.scratch.path())
            .env("RUNTIME_DIRECTORY", self.scratch.join("run"))
            .env("TINBOX_METADATA", "http://metadata.example/attributes")
            .env("TINBOX_LISTEN_EVERY", "0");
        command
    }

    fn listen(&self, looks: u32) -> Output {
        self.command(LISTEN)
            .env("TINBOX_LISTEN_LOOKS", looks.to_string())
            .output()
            .unwrap()
    }

    /// One listener asking `request`.
    fn ask(&self, request: &str) -> Output {
        let mut child = self
            .command(ONE)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(request.as_bytes())
            .unwrap();
        child.wait_with_output().unwrap()
    }

    fn note(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.scratch.join(name)).ok()
    }
}

fn get(path: &str) -> String {
    format!("GET {path} HTTP/1.1\r\nHost: box\r\nIcy-MetaData: 1\r\n\r\n")
}

#[test]
fn with_a_word_it_serves_on_port_8000_and_keeps_the_word_off_the_command_line() {
    let machine = Machine::new("listen-word");
    machine.metadata("tinbox-listen-word", WORD);

    let output = machine.listen(3);

    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        machine.note("run/word").unwrap().trim_end(),
        WORD,
        "kept for listen-one"
    );
    let mode = fs::metadata(machine.scratch.join("run/word"))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o077, 0, "the word is the service's alone");
    let socat = machine.note("socat.words").unwrap();
    assert!(
        socat.contains("TCP-LISTEN:8000,fork,reuseaddr,max-children=4"),
        "{socat}"
    );
    assert!(socat.contains("EXEC:/usr/lib/tinbox/listen-one"), "{socat}");
    assert!(!socat.contains(WORD));
}

#[test]
fn without_a_word_or_with_a_short_one_nothing_is_served() {
    let machine = Machine::new("listen-no-word");
    let output = machine.listen(2);
    assert!(!output.status.success());
    assert!(machine.note("socat.words").is_none());
    assert_eq!(
        said(&output)
            .matches("nothing is served until the machine is given a word")
            .count(),
        1
    );

    // Short enough to be guessed, or with signs a web address would change.
    for bad in [
        "shortword",
        "a word with spaces in it",
        "../../etc/passwd/xxxxxxxx",
    ] {
        machine.metadata("tinbox-listen-word", bad);
        let output = machine.listen(1);
        assert!(!output.status.success(), "{bad}");
        assert!(machine.note("socat.words").is_none(), "{bad}");
    }
}

#[test]
fn the_word_gets_the_sound_as_mp3() {
    let machine = Machine::new("listen-one-word");
    fs::write(machine.scratch.join("run/word"), format!("{WORD}\n")).unwrap();

    let output = machine.ask(&get(&format!("/{WORD}.mp3")));

    let answer = String::from_utf8_lossy(&output.stdout);
    assert!(answer.starts_with("HTTP/1.0 200 OK\r\n"), "{answer}");
    assert!(answer.contains("Content-Type: audio/mpeg\r\n"), "{answer}");
    assert!(answer.ends_with("\r\n\r\nMP3:SOUND"), "{answer}");
    // What the sink plays, the way the start-up test records it, at the engine's rate.
    let recorded = machine.note("pw-cat.words").unwrap();
    for word in [
        "--record",
        "--raw",
        "{ stream.capture.sink = true }",
        "--rate=48000",
        "--channels=2",
        "--format=s16",
    ] {
        assert!(recorded.lines().any(|line| line == word), "{recorded}");
    }
    let lame = machine.note("lame.words").unwrap();
    assert!(lame.lines().any(|line| line == "128"), "{lame}");
}

#[test]
fn anything_else_gets_nothing_and_records_nothing() {
    let machine = Machine::new("listen-one-other");
    fs::write(machine.scratch.join("run/word"), format!("{WORD}\n")).unwrap();

    for request in [
        get("/"),
        get(&format!("/{WORD}")),
        get(&format!("/{WORD}.mp3x")),
        get("/other-word-that-is-long.mp3"),
        format!("POST /{WORD}.mp3 HTTP/1.1\r\n\r\n"),
        String::new(),
    ] {
        let output = machine.ask(&request);
        let answer = String::from_utf8_lossy(&output.stdout);
        assert!(answer.starts_with("HTTP/1.0 404 "), "{request:?}: {answer}");
        assert!(machine.note("pw-cat.words").is_none(), "{request:?}");
    }
}

#[test]
fn without_a_word_kept_nothing_is_answered_with_sound() {
    let machine = Machine::new("listen-one-no-word");
    let output = machine.ask(&get("/.mp3"));
    assert!(String::from_utf8_lossy(&output.stdout).starts_with("HTTP/1.0 404 "));
    assert!(machine.note("pw-cat.words").is_none());
}

#[test]
fn its_unit_runs_on_google_cloud_alone_as_the_player_and_finds_its_sound_server() {
    let unit = settings(&in_tree(UNIT), "Unit");
    assert_eq!(one(&unit, "ConditionVirtualization"), "google");
    let service = settings(&in_tree(UNIT), "Service");
    assert_eq!(one(&service, "ExecStart"), LISTEN);
    assert_eq!(one(&service, "User"), "tinbox");
    assert_eq!(one(&service, "RuntimeDirectory"), "tinbox-listen");
    // The same sound server the engine plays into.
    let engine = settings(&in_tree(ENGINE_UNIT), "Service");
    let found = |settings: &std::collections::BTreeMap<String, Vec<String>>| {
        settings
            .get("Environment")
            .unwrap()
            .iter()
            .find(|line| line.starts_with("PIPEWIRE_RUNTIME_DIR="))
            .cloned()
    };
    assert_eq!(found(&service), found(&engine));
    // The player goes first.
    assert!(one(&service, "Nice").parse::<i32>().unwrap() > 0);
    assert!(service.contains_key("MemoryMax"));

    let preset = read(&in_tree(PRESET));
    assert!(lines(&preset).contains(&"enable tinbox-listen.service"));
}

#[test]
fn live_sound_prints_what_the_sink_plays_as_mp3_as_listen_one_records_it() {
    let machine = Machine::new("live-sound");
    let output = machine.command(LIVE_SOUND).output().unwrap();
    assert!(output.status.success(), "{}", said(&output));
    // Nothing but the sound on standard output: the agent sends all of it.
    assert_eq!(String::from_utf8_lossy(&output.stdout), "MP3:SOUND");
    let recorded = machine.note("pw-cat.words").unwrap();
    let one = Machine::new("live-sound-like-one");
    fs::write(one.scratch.join("run/word"), format!("{WORD}\n")).unwrap();
    one.ask(&get(&format!("/{WORD}.mp3")));
    assert_eq!(recorded, one.note("pw-cat.words").unwrap());
    let lame = machine.note("lame.words").unwrap();
    assert_eq!(lame, one.note("lame.words").unwrap());
    // Each frame as it is made: the agent stamps the sound when it comes.
    assert!(lame.lines().any(|line| line == "--flush"), "{lame}");
}

#[test]
fn the_agent_listens_with_live_sound_on_every_box_and_finds_the_sound_server() {
    let service = settings(&in_tree(AGENT_UNIT), "Service");
    // What the agent's own parser reads of the command is held in `system.rs`.
    assert!(read(&in_tree(AGENT_UNIT)).contains(&format!("--live-sound {LIVE_SOUND} \\\n")));
    let mode = fs::metadata(in_tree(LIVE_SOUND))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o111, 0o111, "live-sound runs");
    let engine = settings(&in_tree(ENGINE_UNIT), "Service");
    let told = |settings: &std::collections::BTreeMap<String, Vec<String>>, name: &str| {
        settings
            .get("Environment")
            .unwrap()
            .iter()
            .find(|line| line.starts_with(&format!("{name}=")))
            .cloned()
    };
    assert_eq!(
        told(&service, "PIPEWIRE_RUNTIME_DIR"),
        told(&engine, "PIPEWIRE_RUNTIME_DIR")
    );
    assert!(told(&service, "XDG_RUNTIME_DIR").is_some());
    // Unlike tinbox-listen.service, it is no service of Google Cloud's alone.
    let unit = settings(&in_tree(AGENT_UNIT), "Unit");
    assert!(!unit.contains_key("ConditionVirtualization"));
}
