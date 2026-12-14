//! The disk a box is given: `box/image/build.sh`, run here against a stand-in for mkosi
//! that writes down what it was told and what it was handed to lay into the system.
//!
//! The script is the one way a disk is made, for a box and for the trial
//! (`box/image/try.sh` builds through it), so what CI tries is what a box gets, but for
//! the start-up test, which only the trial's disk may hold: a system with it switches
//! itself off when the test has run. With `--stick` it also leaves the stick that puts
//! the disk on a machine, made here by stand-ins for zstd and systemd-repart that write
//! down what they were handed. With `--bundle` it also leaves the system as RAUC puts it
//! on a box that runs: cut out of the disk by the real `dd`, where a stand-in for sfdisk
//! says it lies, and packed by a stand-in for rauc. The real mkosi, a real stick, a real
//! bundle, and a machine started from what they built, is the trial itself.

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
        // The image's folder as it is, but for the certificate committed beside the script
        // and what earlier builds left: a disk here is given a certificate only when a test
        // says so (`--keyring`, or one it lays beside the script).
        // The script finds the repository two folders up: box/crates is there as it is.
        let folder = scratch.join("repo").join("box").join("image");
        fs::create_dir_all(&folder).unwrap();
        std::os::unix::fs::symlink(
            image("../crates"),
            scratch.join("repo").join("box").join("crates"),
        )
        .unwrap();
        for entry in fs::read_dir(image("")).unwrap() {
            let entry = entry.unwrap();
            let name = entry.file_name();
            if name == "keyring.pem" || name == "out" {
                continue;
            }
            std::os::unix::fs::symlink(entry.path(), folder.join(name)).unwrap();
        }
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
             mkdir -p \"$out\"\n\
             if [ -n \"${TEST_DISK:-}\" ]; then cp \"$TEST_DISK\" \"$out/tinbox-box.raw\"\n\
             else printf 'a disk' > \"$out/tinbox-box.raw\"; fi\n\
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
        // Says where the partitions lie, as sfdisk does: in sectors of 512 bytes.
        program(
            &bin.join("sfdisk"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/sfdisk.words\"\n\
             printf 'label: gpt\\nunit: sectors\\n\\n'\n\
             printf '%s1 : start=           1, size=           1, type=C12A7328, name=\"tinbox-esp\"\\n' \"$2\"\n\
             printf '%s2 : start=           %s, size=           3, type=4F68BCE3, name=\"system-a\"\\n' \"$2\" \"${TEST_SYSTEM_AT-2}\"\n\
             printf '%s3 : start=           5, size=           3, type=4F68BCE3, name=\"system-b\"\\n' \"$2\"",
        );
        // Writes down its words and what it was handed to pack, and leaves a bundle
        // where rauc does. Asked whether a bundle is signed for a certificate, it says
        // what the test says.
        program(
            &bin.join("rauc"),
            "printf '%s\\n' \"$@\" >> \"$TEST_NOTES/rauc.words\"\n\
             case $1 in\n\
             bundle)\n\
             cp \"$4/manifest.raucm\" \"$TEST_NOTES/bundle.manifest\"\n\
             (cd \"$4\" && find . ! -type d -printf '%P\\n' | sort) > \"$TEST_NOTES/bundle.holds\"\n\
             cp \"$4/system.ext4\" \"$TEST_NOTES/bundle.system\"\n\
             printf 'a bundle' > \"$5\"\n\
             exit \"${TEST_RAUC_PACKS:-0}\" ;;\n\
             info) exit \"${TEST_RAUC_KNOWS:-0}\" ;;\n\
             esac\n\
             exit 2",
        );
        Self { scratch }
    }

    fn disk(&self) -> PathBuf {
        self.scratch.join("made/disk.raw")
    }

    fn bundle(&self) -> PathBuf {
        self.scratch.join("made/system.raucb")
    }

    /// A file of the builder's own, for the build to be handed.
    fn file(&self, name: &str, text: &str) -> String {
        let path = self.scratch.join(name);
        fs::write(&path, text).unwrap();
        path.to_str().unwrap().to_owned()
    }

    fn stick(&self) -> PathBuf {
        self.scratch.join("made/stick.img")
    }

    /// The image's folder the script runs from.
    fn folder(&self) -> PathBuf {
        self.scratch.join("repo").join("box").join("image")
    }

    fn command(&self, words: &[&str]) -> Command {
        let mut command = Command::new("bash");
        command
            .arg(self.folder().join("build.sh"))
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
            builder.folder().to_str().unwrap(),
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
    // It was given no certificate, and says what that means for its boxes.
    assert!(shown.contains("takes no new system: it was given no certificate"));
    // No stick and no bundle was asked for, and none was made.
    assert_eq!(builder.note("repart.words"), None);
    assert_eq!(builder.note("zstd.words"), None);
    assert_eq!(builder.note("rauc.words"), None);
    assert_eq!(builder.note("sfdisk.words"), None);
}

/// A certificate as a PEM file holds one, and a key as one does. Neither is real.
const CERTIFICATE: &str =
    "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n";
const KEY: &str = "-----BEGIN PRIVATE KEY-----\nbm90IGEga2V5LCBhbmQgbmV2ZXIgc2hvd24=\n-----END PRIVATE KEY-----\n";

#[test]
fn a_disk_is_given_the_certificate_its_boxes_know_a_new_system_by() {
    let builder = Builder::new("build-disk-keyring");
    let keyring = builder.file("box.pem", CERTIFICATE);
    let output = builder.build(&["--keyring", &keyring]);
    assert!(output.status.success(), "{}", said(&output));
    // Where RAUC's settings in the system look for it, for everybody to read.
    assert_eq!(
        builder.given(),
        [
            "-rw-r--r-- usr/lib/tinbox/keyring.pem",
            PROGRAMS[0],
            PROGRAMS[1]
        ]
    );
    assert!(said(&output).contains(&format!("takes a new system signed for {keyring}")));
    // One beside the script is given unasked: the repository's own, the root's
    // certificate (box/image/README.md, "Who signs a new system").
    let beside = Builder::new("build-disk-keyring-beside");
    let laid = beside.folder().join("keyring.pem");
    fs::write(&laid, CERTIFICATE).unwrap();
    let output = beside.build(&[]);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(beside.given()[0], "-rw-r--r-- usr/lib/tinbox/keyring.pem");
    assert!(said(&output).contains(&format!("takes a new system signed for {}", laid.display())));
    let committed = read(&image("keyring.pem"));
    assert_eq!(committed.matches("-----BEGIN CERTIFICATE-----").count(), 1);
    assert!(!committed.contains("PRIVATE KEY"));

    // What is no certificate is refused before anything is built, and so is a file
    // with a key in it: what is laid into a system is on every box.
    let nothing = builder.file("empty.pem", "nothing\n");
    let with_key = builder.file("both.pem", &format!("{CERTIFICATE}{KEY}"));
    let gone = builder.scratch.join("gone.pem");
    for refused in [nothing.as_str(), with_key.as_str(), gone.to_str().unwrap()] {
        let builder = Builder::new("build-disk-no-keyring");
        let output = builder.build(&["--keyring", refused]);
        assert_eq!(
            output.status.code(),
            Some(2),
            "{refused}: {}",
            said(&output)
        );
        assert!(!builder.was_built(), "{refused}");
    }
}

/// A disk of eight sectors, each filled with its own number.
fn sectors() -> Vec<u8> {
    (b'0'..b'8').flat_map(|sector| [sector; 512]).collect()
}

#[test]
fn a_bundle_is_the_disks_first_system_partition_signed_for_its_boxes() {
    let builder = Builder::new("build-disk-bundle");
    let keyring = builder.file("box.pem", CERTIFICATE);
    let cert = builder.file("signer.pem", CERTIFICATE);
    let key = builder.file("signer.key", KEY);
    fs::write(builder.scratch.join("sectors"), sectors()).unwrap();
    let bundle = builder.bundle();
    let output = builder
        .command(&[
            "--output",
            builder.disk().to_str().unwrap(),
            "--version",
            VERSION,
            "--keyring",
            &keyring,
            "--bundle",
            bundle.to_str().unwrap(),
            "--cert",
            &cert,
            "--key",
            &key,
        ])
        .env("TEST_DISK", builder.scratch.join("sectors"))
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));

    // The partition called system-a, whole and nothing else of the disk: sfdisk said it
    // begins at the third sector and is three long.
    assert_eq!(
        builder.note("sfdisk.words").unwrap(),
        ["--dump", builder.disk().to_str().unwrap()]
    );
    let system = fs::read(builder.scratch.join("bundle.system")).unwrap();
    assert_eq!(system, sectors()[2 * 512..5 * 512]);
    assert_eq!(
        builder.note("bundle.holds").unwrap(),
        ["manifest.raucm", "system.ext4"]
    );
    // What it says it is: for this kind of box, this version, in the format a box takes.
    assert_eq!(
        builder.note("bundle.manifest").unwrap(),
        [
            "[update]",
            "compatible=tinbox-box-amd64",
            &format!("version={VERSION}"),
            "",
            "[bundle]",
            "format=verity",
            "",
            "[image.rootfs]",
            "filename=system.ext4",
        ]
    );
    // Signed with the key, by its file's name, and then held to the certificate the
    // disk's own boxes go by.
    let words = builder.note("rauc.words").unwrap();
    let work = Path::new(&words[3]).parent().unwrap().to_owned();
    assert_eq!(
        words,
        [
            "bundle",
            &format!("--cert={cert}"),
            &format!("--key={key}"),
            work.join("bundle").to_str().unwrap(),
            work.join("system.raucb").to_str().unwrap(),
            "info",
            &format!("--keyring={keyring}"),
            work.join("system.raucb").to_str().unwrap(),
        ]
    );
    assert_eq!(read(&bundle), "a bundle");
    assert!(!work.exists(), "{} is left", work.display());
    let shown = said(&output);
    assert!(shown.contains(&format!("takes this one: system {VERSION}")));
    // Nothing of the key is shown.
    assert!(!shown.contains("bm90IGEga2V5"), "{shown}");
}

#[test]
fn a_bundle_the_disks_own_boxes_would_refuse_is_not_handed_out() {
    let builder = Builder::new("build-disk-bundle-stranger");
    let keyring = builder.file("box.pem", CERTIFICATE);
    let cert = builder.file("signer.pem", CERTIFICATE);
    let key = builder.file("signer.key", KEY);
    fs::write(builder.scratch.join("sectors"), sectors()).unwrap();
    let bundle = builder.bundle();
    let all = [
        "--keyring",
        &keyring,
        "--bundle",
        bundle.to_str().unwrap(),
        "--cert",
        &cert,
        "--key",
        &key,
    ];
    for (stand_in, why) in [
        ("TEST_RAUC_KNOWS", "is not signed for"),
        ("TEST_RAUC_PACKS", ""),
    ] {
        let output = builder
            .command(&all)
            .env("TEST_DISK", builder.scratch.join("sectors"))
            .env(stand_in, "1")
            .output()
            .unwrap();
        assert_eq!(
            output.status.code(),
            Some(1),
            "{stand_in}: {}",
            said(&output)
        );
        assert!(said(&output).contains(why), "{stand_in}: {}", said(&output));
        assert!(!bundle.exists(), "{stand_in}");
    }
    // A disk without the partition, or one that ends before the partition does.
    for (at, why) in [
        ("", "no partition called system-a"),
        ("7", "could not be read whole"),
    ] {
        let output = builder
            .command(&all)
            .env("TEST_DISK", builder.scratch.join("sectors"))
            .env("TEST_SYSTEM_AT", at)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{at}: {}", said(&output));
        assert!(said(&output).contains(why), "{at}: {}", said(&output));
        assert!(!bundle.exists(), "{at}");
    }
}

#[test]
fn a_bundle_is_never_unsigned_and_never_of_a_system_that_would_be_a_boxs_last() {
    let builder = Builder::new("build-disk-bundle-refused");
    let keyring = builder.file("box.pem", CERTIFICATE);
    let cert = builder.file("signer.pem", CERTIFICATE);
    let key = builder.file("signer.key", KEY);
    let bundle = builder.bundle();
    let bundle = bundle.to_str().unwrap();
    let gone = builder.scratch.join("gone");
    let gone = gone.to_str().unwrap();
    for refused in [
        // Not signed.
        &["--keyring", &keyring, "--bundle", bundle][..],
        &["--keyring", &keyring, "--bundle", bundle, "--cert", &cert],
        &["--keyring", &keyring, "--bundle", bundle, "--key", &key],
        &[
            "--keyring",
            &keyring,
            "--bundle",
            bundle,
            "--cert",
            gone,
            "--key",
            &key,
        ],
        &[
            "--keyring",
            &keyring,
            "--bundle",
            bundle,
            "--cert",
            &cert,
            "--key",
            gone,
        ],
        // The key where the certificate goes.
        &[
            "--keyring",
            &keyring,
            "--bundle",
            bundle,
            "--cert",
            &key,
            "--key",
            &key,
        ],
        // A system without a certificate: the box that took it would take no other.
        &["--bundle", bundle, "--cert", &cert, "--key", &key],
        // A signer and nothing to sign.
        &["--cert", &cert, "--key", &key],
        &["--key", &key],
    ] {
        let builder = Builder::new("build-disk-bundle-refused-one");
        let output = builder.build(refused);
        assert_eq!(
            output.status.code(),
            Some(2),
            "{refused:?}: {}",
            said(&output)
        );
        assert!(!builder.was_built(), "{refused:?}");
    }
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
            "-rw-r--r-- usr/lib/systemd/system/tinbox-system-install.service.d/tinbox-test.conf",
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
    // It asks for the box's certificate and for a bundle too: the new system a box of
    // the trial is given is the one this build made, signed as a box's is: by a key a
    // root vouches for, whose certificate is the box's keyring, both made by keys.sh.
    assert!(trial.contains("\"$here/keys.sh\" root \"$keys/root\""));
    assert!(trial.contains("\"$here/keys.sh\" signing \"$keys/root\" \"$keys/signing\""));
    assert!(trial.contains(concat!(
        "\"$here/build.sh\" --trial --output \"$built\" --stick \"$stick\" ",
        "--keyring \"$keys/root/root.pem\" \\\n",
        "  --bundle \"$new/works.raucb\" --cert \"$keys/trial.pem\" ",
        "--key \"$keys/trial.key\" -- \"$@\"\n",
    )));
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
