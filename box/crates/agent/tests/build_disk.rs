//! The disk a box is given: `box/image/build.sh`, run here against a stand-in for mkosi
//! that writes down what it was told and what it was handed to lay into the system.
//!
//! The script is the one way a disk is made, for a box and for the trial
//! (`box/image/try.sh` builds through it), so what CI tries is what a box gets, but for
//! the start-up test, which only the trial's disk may hold: a system with it switches
//! itself off when the test has run. The real mkosi, and a machine started from what it
//! built, is the trial itself.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output},
};

use image::{image, in_tree, read};
use tinbox_testkit::Scratch;

const CLOUD: &str = "https://tinbox.example";
const VERSION: &str = "20261211.abc1234";

/// A file that can be run and does `script` (for `sh`).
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

/// A machine that builds: the two programs as if built, and stand-ins for mkosi and sudo.
struct Builder {
    scratch: Scratch,
}

impl Builder {
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(name).unwrap();
        for name in ["tinbox-engine", "tinbox-agent"] {
            program(&scratch.join("programs").join(name), "exit 0");
        }
        let bin = scratch.join("bin");
        // Writes down its words, and every file it was handed with who may do what to
        // it, then leaves a disk where mkosi does.
        program(
            &bin.join("mkosi"),
            "if [ \"$1\" = --version ]; then echo 'mkosi 27.1'; exit 0; fi\n\
             printf '%s\\n' \"$@\" > \"$TEST_NOTES/mkosi.words\"\n\
             while [ \"$#\" -gt 0 ]; do\n\
             case $1 in --output-directory) out=$2 ;; --extra-tree) extra=$2 ;; esac\n\
             shift\n\
             done\n\
             (cd \"$extra\" && find . ! -type d -printf '%M %P %l\\n' | sort -k 2) > \"$TEST_NOTES/given\"\n\
             cat \"$extra/usr/lib/tinbox/cloud\" > \"$TEST_NOTES/cloud\" 2>/dev/null\n\
             mkdir -p \"$out\" && printf 'a disk' > \"$out/tinbox-box.raw\"\n\
             exit \"${TEST_MKOSI_ENDS:-0}\"",
        );
        // Whoever runs the tests is allowed everything they do here.
        program(&bin.join("sudo"), "exec \"$@\"");
        Self { scratch }
    }

    fn disk(&self) -> PathBuf {
        self.scratch.join("made/disk.raw")
    }

    fn command(&self, words: &[&str]) -> Command {
        let mut command = Command::new("bash");
        command
            .arg(image("build.sh"))
            .args(words)
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.scratch.join("bin").display()),
            )
            .env("TEST_NOTES", self.scratch.path())
            .env("TINBOX_PROGRAMS", self.scratch.join("programs"))
            .env("TMPDIR", self.scratch.path());
        command
    }

    /// Builds to [`Builder::disk`] as that version, with these words besides.
    fn build(&self, words: &[&str]) -> Output {
        let disk = self.disk();
        let mut all = vec!["--output", disk.to_str().unwrap(), "--version", VERSION];
        all.extend(words);
        self.command(&all).output().unwrap()
    }

    fn note(&self, name: &str) -> Option<Vec<String>> {
        fs::read_to_string(self.scratch.join(name))
            .ok()
            .map(|text| {
                text.lines()
                    .map(|line| line.trim_end().to_owned())
                    .collect()
            })
    }

    /// What mkosi was handed to lay into the system: each file with who may do what.
    fn given(&self) -> Vec<String> {
        self.note("given").unwrap()
    }

    fn was_built(&self) -> bool {
        self.note("mkosi.words").is_some()
    }
}

const PROGRAMS: [&str; 2] = [
    "-rwxr-xr-x usr/lib/tinbox/tinbox-agent",
    "-rwxr-xr-x usr/lib/tinbox/tinbox-engine",
];

#[test]
fn a_boxs_disk_is_given_the_two_programs_and_nothing_of_the_trial() {
    let builder = Builder::new("build-disk");
    let output = builder.build(&[]);
    assert!(output.status.success(), "{}", said(&output));

    // The two programs, for root to write and everybody to run, and nothing else.
    assert_eq!(builder.given(), PROGRAMS);
    // mkosi reads the image's own folder, is told what the system calls itself, and
    // builds in a folder of the script's own.
    let words = builder.note("mkosi.words").unwrap();
    let work = Path::new(&words[3]).parent().unwrap().to_owned();
    assert_eq!(
        words,
        [
            "--directory",
            fs::canonicalize(image("")).unwrap().to_str().unwrap(),
            "--output-directory",
            work.join("out").to_str().unwrap(),
            "--extra-tree",
            work.join("extra").to_str().unwrap(),
            "--image-version",
            VERSION,
            "build"
        ]
    );
    // Only the disk is left of it, where it was asked for, and it is said which disk.
    assert_eq!(read(&builder.disk()), "a disk");
    assert!(!work.exists(), "{} is left", work.display());
    let shown = said(&output);
    assert!(shown.contains(&format!("system {VERSION}")));
    // SHA-256 of "a disk".
    let sum = Command::new("sha256sum")
        .arg(builder.disk())
        .output()
        .unwrap();
    let sum = String::from_utf8_lossy(&sum.stdout);
    let sum = sum.split_whitespace().next().unwrap();
    assert!(shown.contains(&format!("sha256 {sum}\n")), "{shown}");
    assert!(shown.contains("asks where its Tinbox is"));
}

#[test]
fn a_disk_built_for_one_tinbox_holds_its_address_where_the_screen_reads_it() {
    let builder = Builder::new("build-disk-cloud");
    let output = builder.build(&["--cloud", CLOUD]);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        builder.given(),
        ["-rw-r--r-- usr/lib/tinbox/cloud", PROGRAMS[0], PROGRAMS[1]]
    );
    assert_eq!(builder.note("cloud").unwrap(), [CLOUD]);
    assert!(said(&output).contains(&format!("asks for the code of {CLOUD}")));
    // The box's screen reads that file, and hands the address to tinbox-enrol as it is.
    let screen = read(&in_tree("/usr/lib/tinbox/console"));
    assert!(screen.contains("\"$root/usr/lib/tinbox/cloud\""));

    // An address tinbox-enrol would not take is refused before anything is built: a
    // box from such a disk could never become a station's box at its screen.
    for refused in ["http://tinbox.example", "https://", "https://a b", "tinbox"] {
        let builder = Builder::new("build-disk-no-cloud");
        let output = builder.build(&["--cloud", refused]);
        assert_eq!(
            output.status.code(),
            Some(2),
            "{refused}: {}",
            said(&output)
        );
        assert!(!builder.was_built(), "{refused}");
        assert!(!builder.disk().exists(), "{refused}");
    }
}

#[test]
fn only_the_trials_disk_holds_the_test_and_the_trial_builds_as_a_box_is_built() {
    let builder = Builder::new("build-disk-trial");
    let output = builder.build(&["--trial"]);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        builder.given(),
        [
            "lrwxrwxrwx etc/systemd/system/default.target /usr/lib/systemd/system/tinbox-startup-test.target",
            "-rw-r--r-- usr/lib/systemd/system/tinbox-startup-test.service",
            "-rw-r--r-- usr/lib/systemd/system/tinbox-startup-test.target",
            "-rwxr-xr-x usr/lib/tinbox-test/startup-test",
            "-rw-r--r-- usr/lib/tinbox-test/tone.flac",
            PROGRAMS[0],
            PROGRAMS[1],
        ]
    );
    // A disk that tries itself is nobody's to enrol at.
    let output = builder.build(&["--trial", "--cloud", CLOUD]);
    assert_eq!(output.status.code(), Some(2), "{}", said(&output));

    // The trial has no way of its own to make a disk: it asks this script, and hands
    // on what it was given for mkosi.
    let trial = read(&image("try.sh"));
    assert!(trial.contains("\"$here/build.sh\" --trial --output \"$disk\" -- \"$@\""));
    assert!(!trial.contains("mkosi\" --directory"));
    assert!(!trial.contains("--extra-tree"));
}

#[test]
fn what_follows_two_dashes_is_mkosis_and_nothing_else_is_taken() {
    let builder = Builder::new("build-disk-words");
    let output = builder.build(&["--", "--distribution=ubuntu", "--release", "resolute"]);
    assert!(output.status.success(), "{}", said(&output));
    let words = builder.note("mkosi.words").unwrap();
    assert_eq!(
        words[6..],
        [
            "--image-version",
            VERSION,
            "--distribution=ubuntu",
            "--release",
            "resolute",
            "build"
        ]
    );

    for unknown in [&["--mirror=http://x"][..], &["--output"], &["build"]] {
        let builder = Builder::new("build-disk-unknown");
        let output = builder.command(unknown).output().unwrap();
        assert_eq!(output.status.code(), Some(2), "{unknown:?}");
        assert!(said(&output).contains("usage: box/image/build.sh"));
        assert!(!builder.was_built());
    }
}

#[test]
fn a_disk_says_which_build_it_is() {
    // Left to itself: the day, and the commit when there is one to name.
    let builder = Builder::new("build-disk-version");
    let disk = builder.disk();
    let output = builder
        .command(&["--output", disk.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    let words = builder.note("mkosi.words").unwrap();
    let version = &words[7];
    let (day, commit) = version.split_once('.').unwrap_or((version, ""));
    assert!(
        day.len() == 8 && day.chars().all(|c| c.is_ascii_digit()),
        "{version}"
    );
    let commit = commit.strip_suffix("-changed").unwrap_or(commit);
    assert!(commit.chars().all(|c| c.is_ascii_hexdigit()), "{version}");

    // What os-release cannot hold as a version is refused, not passed on.
    for refused in ["Version 1", "1.0/2", "v1+2"] {
        let builder = Builder::new("build-disk-no-version");
        let output = builder
            .command(&["--output", disk.to_str().unwrap(), "--version", refused])
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(2), "{refused}");
        assert!(!builder.was_built(), "{refused}");
    }
}

#[test]
fn nothing_is_built_without_the_programs_and_a_build_that_fails_leaves_no_disk() {
    let builder = Builder::new("build-disk-nothing");
    fs::remove_file(builder.scratch.join("programs/tinbox-engine")).unwrap();
    let output = builder.build(&[]);
    assert_eq!(output.status.code(), Some(1), "{}", said(&output));
    assert!(said(&output).contains("cargo build --release --locked -p tinbox-agent"));
    assert!(!builder.was_built());

    let builder = Builder::new("build-disk-fails");
    let disk = builder.disk();
    let output = builder
        .command(&["--output", disk.to_str().unwrap(), "--version", VERSION])
        .env("TEST_MKOSI_ENDS", "1")
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(builder.was_built());
    assert!(!disk.exists());
    // And what it built in is gone all the same.
    let words = builder.note("mkosi.words").unwrap();
    assert!(!Path::new(&words[3]).parent().unwrap().exists());
}
