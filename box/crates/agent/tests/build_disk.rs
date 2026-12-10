//! The disk a box is given: `box/image/build.sh`, run here against a stand-in for mkosi
//! that writes down what it was told and what it was handed to lay into the system.
//!
//! The script is the one way a disk is made, for a box and for the trial
//! (`box/image/try.sh` builds through it), so what CI tries is what a box gets, but for
//! the start-up test, which only the trial's disk may hold: a system with it switches
//! itself off when the test has run. With `--stick` it also leaves the stick that puts
//! the disk on a machine, made here by stand-ins for zstd and systemd-repart that write
//! down what they were handed. The real mkosi, a real stick, and a machine started from
//! what they built, is the trial itself.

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

/// A machine that builds: the two programs as if built, and stand-ins for mkosi, sudo,
/// zstd and systemd-repart.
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
             mkdir -p \"$out/stick\"\n\
             for part in ${TEST_MKOSI_LEAVES-BOOTX64.EFI vmlinuz initrd.img}; do\n\
             printf '%s' \"the system's $part, \" > \"$out/stick/$part\"\n\
             done\n\
             exit \"${TEST_MKOSI_ENDS:-0}\"",
        );
        // Whoever runs the tests is allowed everything they do here.
        program(&bin.join("sudo"), "exec \"$@\"");
        // Packs by saying that it did.
        program(
            &bin.join("zstd"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/zstd.words\"\n\
             { printf 'packed: '; cat \"$4\"; } > \"$6\"",
        );
        // Writes down its words, what it was told to make, and every file it was handed
        // for the stick, then leaves a stick where systemd-repart does.
        program(
            &bin.join("systemd-repart"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/repart.words\"\n\
             for word; do\n\
             case $word in --definitions=*) told=${word#--definitions=} ;; esac\n\
             last=$word\n\
             done\n\
             cat \"$told\"/*.conf > \"$TEST_NOTES/repart.told\"\n\
             tree=$(sed -n 's/^CopyFiles=\\(.*\\):\\/$/\\1/p' \"$told\"/*.conf)\n\
             (cd \"$tree\" && find . ! -type d -printf '%M %P\\n' | sort -k 2) > \"$TEST_NOTES/stick.holds\"\n\
             cp \"$tree/tinbox/disk.txt\" \"$TEST_NOTES/stick.disk.txt\"\n\
             cp \"$tree/EFI/BOOT/grub.cfg\" \"$TEST_NOTES/stick.grub.cfg\"\n\
             cat \"$tree/EFI/BOOT/BOOTX64.EFI\" \"$tree/tinbox/vmlinuz\" \"$tree/tinbox/initrd.img\" \
             \"$tree/tinbox/disk.zst\" > \"$TEST_NOTES/stick.parts\"\n\
             printf 'a stick' > \"$last\"\n\
             exit \"${TEST_REPART_ENDS:-0}\"",
        );
        Self { scratch }
    }

    fn disk(&self) -> PathBuf {
        self.scratch.join("made/disk.raw")
    }

    fn stick(&self) -> PathBuf {
        self.scratch.join("made/stick.img")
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
    // No stick was asked for, and none was made.
    assert_eq!(builder.note("repart.words"), None);
    assert_eq!(builder.note("zstd.words"), None);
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
    assert!(
        trial.contains(
            "\"$here/build.sh\" --trial --output \"$built\" --stick \"$stick\" -- \"$@\""
        )
    );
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

/// SHA-256 of a file, as `sha256sum` says it.
fn sum_of(path: &Path) -> String {
    let sum = Command::new("sha256sum").arg(path).output().unwrap();
    String::from_utf8_lossy(&sum.stdout)
        .split_whitespace()
        .next()
        .unwrap()
        .to_owned()
}

#[test]
fn a_stick_holds_the_systems_own_start_and_the_disk_with_what_it_is() {
    let builder = Builder::new("build-stick");
    let stick = builder.stick();
    let output = builder.build(&["--stick", stick.to_str().unwrap(), "--cloud", CLOUD]);
    assert!(output.status.success(), "{}", said(&output));
    let work = Path::new(&builder.note("mkosi.words").unwrap()[3])
        .parent()
        .unwrap()
        .to_owned();

    // What the firmware starts and what GRUB starts are the system's own, as its build
    // laid them beside the disk; the stick's GRUB reads the stick's own file; the disk
    // is there packed; and the stick has nothing GRUB could take it for a Tinbox disk by.
    assert_eq!(
        builder.note("stick.holds").unwrap(),
        [
            "-rw-r--r-- EFI/BOOT/BOOTX64.EFI",
            "-rw-r--r-- EFI/BOOT/grub.cfg",
            "-rw-r--r-- README.txt",
            "-rw-r--r-- tinbox/disk.txt",
            "-rw-r--r-- tinbox/disk.zst",
            "-rw-r--r-- tinbox/initrd.img",
            "-rw-r--r-- tinbox/vmlinuz",
        ]
    );
    assert_eq!(
        read(&builder.scratch.join("stick.parts")),
        "the system's BOOTX64.EFI, the system's vmlinuz, the system's initrd.img, packed: a disk"
    );
    assert_eq!(
        read(&builder.scratch.join("stick.grub.cfg")),
        read(&image("stick/grub.cfg"))
    );
    let disk = builder.disk();
    assert_eq!(
        builder.note("zstd.words").unwrap()[3..],
        [
            disk.to_str().unwrap(),
            "-o",
            work.join("stick/tinbox/disk.zst").to_str().unwrap()
        ]
    );
    // What the installer holds a box's disk to is what the build says of the disk left here.
    assert_eq!(
        builder.note("stick.disk.txt").unwrap(),
        [
            format!("version {VERSION}"),
            "bytes 6".to_owned(),
            format!("sha256 {}", sum_of(&disk)),
            format!("cloud {CLOUD}"),
        ]
    );

    // One partition a machine's firmware starts from, by the name the installer knows
    // the stick by, never too small for a firmware to read, and made as a file.
    let told = builder.note("repart.told").unwrap();
    assert_eq!(
        told,
        [
            "[Partition]".to_owned(),
            "Type=esp".to_owned(),
            "Label=tinbox-stick".to_owned(),
            "Format=vfat".to_owned(),
            format!("CopyFiles={}:/", work.join("stick").display()),
            "SizeMinBytes=512M".to_owned(),
            "SizeMaxBytes=512M".to_owned(),
        ]
    );
    let words = builder.note("repart.words").unwrap();
    for needed in [
        "--empty=create",
        "--size=auto",
        "--dry-run=no",
        "--offline=yes",
    ] {
        assert!(words.contains(&needed.to_owned()), "{needed}: {words:?}");
    }
    assert!(words.contains(&format!(
        "--definitions={}",
        work.join("stick.repart.d").display()
    )));

    // The stick is left where it was asked for, with the disk, and is said with its own
    // SHA-256; nothing else is left.
    assert_eq!(read(&stick), "a stick");
    assert_eq!(read(&disk), "a disk");
    assert!(!work.exists(), "{} is left", work.display());
    let shown = said(&output);
    assert!(
        shown.contains(&format!("sha256 {}\n", sum_of(&stick))),
        "{shown}"
    );
    assert!(shown.contains(&format!("it puts system {VERSION} on the machine")));
}

#[test]
fn the_trial_has_a_stick_too_and_a_stick_that_cannot_be_made_whole_is_not_left() {
    // The trial's disk goes on its machine the way a box's does. It was built for no
    // Tinbox, and its stick says none.
    let builder = Builder::new("build-stick-trial");
    let stick = builder.stick();
    let output = builder.build(&["--trial", "--stick", stick.to_str().unwrap()]);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(read(&stick), "a stick");
    assert_eq!(builder.note("stick.disk.txt").unwrap().len(), 3);

    // A build that left no kernel for the stick, and a stick that could not be put
    // together: nothing is left where the stick was asked for.
    for (leaves, repart_ends, says) in [
        (
            "BOOTX64.EFI initrd.img",
            "0",
            "mkosi left no vmlinuz for the stick",
        ),
        ("", "0", "mkosi left no BOOTX64.EFI for the stick"),
        ("BOOTX64.EFI vmlinuz initrd.img", "1", ""),
    ] {
        let builder = Builder::new("build-stick-not");
        let stick = builder.stick();
        let disk = builder.disk();
        let output = builder
            .command(&[
                "--output",
                disk.to_str().unwrap(),
                "--version",
                VERSION,
                "--stick",
                stick.to_str().unwrap(),
            ])
            .env("TEST_MKOSI_LEAVES", leaves)
            .env("TEST_REPART_ENDS", repart_ends)
            .output()
            .unwrap();
        assert!(!output.status.success(), "{leaves:?} {repart_ends}");
        assert!(said(&output).contains(says), "{}", said(&output));
        assert!(!stick.exists(), "{leaves:?} {repart_ends}");
        let words = builder.note("mkosi.words").unwrap();
        assert!(!Path::new(&words[3]).parent().unwrap().exists());
    }

    // A stick's name is a value like the others.
    let builder = Builder::new("build-stick-unnamed");
    let output = builder.command(&["--stick"]).output().unwrap();
    assert_eq!(output.status.code(), Some(2), "{}", said(&output));
    assert!(!builder.was_built());
}
