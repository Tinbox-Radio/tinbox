//! A new system for a box: the files under `box/image` by which RAUC writes one into the
//! system partition that is free, GRUB starts it once, and the box keeps it or goes back
//! to the system it had, held to each other, and the three scripts of that run on a
//! made-up box.
//!
//! The made-up box is a folder laid before `/proc` and `/efi`. What GRUB remembers is a
//! file of `NAME=value` lines there, read and written by a stand-in for `grub-editenv`;
//! systemd, RAUC and waiting are stand-ins too, which write down what they were told.
//! The rule by which GRUB chooses is tried in `disk.rs`. A real system put on a real
//! (virtual) box is the trial, `box/image/try.sh`.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    collections::BTreeMap,
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::{Command, Output},
};

use image::{image, in_tree, lines, one, read, settings};
use tinbox_testkit::Scratch;

const TRIAL: &str = "/usr/lib/tinbox/system-trial";
const BACK: &str = "/usr/lib/tinbox/system-back";
const BEGINS: &str = "/usr/lib/tinbox/system-trial-begins";
const RAUC: &str = "/etc/rauc/system.conf";
/// Where the running system finds what GRUB remembers.
const KEPT: &str = "/efi/EFI/BOOT/grubenv";
/// The kind of machine a box is, as RAUC's settings and every bundle for a box say it.
const KIND: &str = "tinbox-box-amd64";
/// What must run for a system to be one that works.
const NEEDED: [&str; 3] = [
    "tinbox-sound.service",
    "tinbox-sound-session.service",
    "tinbox-engine.service",
];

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

/// A started box, as the three scripts find it.
struct Machine {
    scratch: Scratch,
}

impl Machine {
    /// A box whose kernel was told `words`, started `up` seconds ago.
    fn new(name: &str, words: &str, up: u32) -> Self {
        let scratch = Scratch::new(name).unwrap();
        let machine = Self { scratch };
        let bin = machine.scratch.join("bin");
        // What GRUB remembers, as the tool for it reads and writes it. TEST_GRUBENV says
        // what kind of day it has: one on which nothing can be written, or one on which
        // what is written is not there afterwards.
        program(
            &bin.join("grub-editenv"),
            r#"file=$1; verb=$2; shift 2
printf '%s %s\n' "$verb" "$*" >> "$TEST_NOTES/grub-editenv.words"
[ -f "$file" ] || exit 1
case $verb in
list) /bin/cat "$file"; exit 0 ;;
set | unset) ;;
*) exit 2 ;;
esac
case ${TEST_GRUBENV:-} in
cannot-write) exit 1 ;;
forgets) exit 0 ;;
esac
for word in "$@"; do
    name=${word%%=*}
    /bin/grep -v "^$name=" "$file" > "$file.new"
    [ "$verb" = unset ] || printf '%s\n' "$word" >> "$file.new"
    /bin/mv "$file.new" "$file"
done"#,
        );
        // What systemd says of a service: what the test laid down for it.
        program(
            &bin.join("systemctl"),
            r#"printf '%s\n' "$*" >> "$TEST_NOTES/systemctl.words"
[ "$1" = show ] || exit 1
/bin/cat "$TEST_NOTES/$2.state" 2>/dev/null"#,
        );
        // RAUC marks the running system good in what GRUB remembers, as the real one
        // does. TEST_RAUC says when it does not: it gives no answer, or says yes and
        // writes nothing.
        program(
            &bin.join("rauc"),
            r#"printf '%s\n' "$*" >> "$TEST_NOTES/rauc.words"
[ "$*" = "status mark-good" ] || exit 2
case ${TEST_RAUC:-} in
no-answer) exit 1 ;;
writes-nothing) exit 0 ;;
esac
grub-editenv "$TINBOX_SYSTEM_ROOT/efi/EFI/BOOT/grubenv" set "${TEST_SLOT}_OK=1" "${TEST_SLOT}_TRY=0""#,
        );
        program(
            &bin.join("timeout"),
            r#"printf '%s\n' "$*" >> "$TEST_NOTES/timeout.words"
shift
exec "$@""#,
        );
        // Nothing here waits: the machine's clock goes on by what was to be waited.
        // What happens to the box meanwhile is the test's to say (`on-sleep`, told how
        // often it has been waited). A script that waits for ever is ended.
        program(
            &bin.join("sleep"),
            r#"printf '%s\n' "$*" >> "$TEST_NOTES/sleep.words"
n=$(/usr/bin/wc -l < "$TEST_NOTES/sleep.words")
if [ "$n" -gt 200 ]; then kill -KILL "$PPID"; fi
read -r up rest < "$TINBOX_SYSTEM_ROOT/proc/uptime"
printf '%s.37 1.00\n' "$((${up%%.*} + $1))" > "$TINBOX_SYSTEM_ROOT/proc/uptime"
if [ -x "$TEST_NOTES/on-sleep" ]; then "$TEST_NOTES/on-sleep" "$n"; fi"#,
        );
        for name in ["sh", "sed", "mkdir", "mv"] {
            let real = ["/usr/bin", "/bin"]
                .iter()
                .map(|folder| Path::new(folder).join(name))
                .find(|path| path.exists())
                .unwrap_or_else(|| panic!("this machine has no {name}"));
            fs::create_dir_all(machine.scratch.join("tools")).unwrap();
            symlink(real, machine.scratch.join("tools").join(name)).unwrap();
        }
        machine.lay(
            "proc/cmdline",
            &format!("root=PARTLABEL=x ro {words} panic=30\n"),
        );
        machine.lay("proc/uptime", &format!("{up}.52 9.99\n"));
        machine
    }

    fn root(&self) -> PathBuf {
        self.scratch.join("root")
    }

    fn lay(&self, path: &str, text: &str) {
        let path = self.root().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// What GRUB remembers on this box.
    fn remembers(&self, text: &str) {
        self.lay(KEPT.trim_start_matches('/'), text);
    }

    /// What GRUB remembers now, by name.
    fn kept(&self) -> BTreeMap<String, String> {
        read(&self.root().join(KEPT.trim_start_matches('/')))
            .lines()
            .map(|line| {
                let (name, value) = line.split_once('=').unwrap();
                (name.to_owned(), value.to_owned())
            })
            .collect()
    }

    /// What systemd says of a service: its state, and when it last came to run, in
    /// seconds after the machine was started.
    fn service(&self, unit: &str, state: &str, since: u32) {
        fs::write(
            self.scratch.join(format!("{unit}.state")),
            format!("ActiveEnterTimestampMonotonic={since}123456\nActiveState={state}\n"),
        )
        .unwrap();
    }

    /// How many times systemd has started `unit` again, as `systemctl show` says it.
    fn restarted(&self, unit: &str, times: u32) {
        let file = self.scratch.join(format!("{unit}.state"));
        let state = fs::read_to_string(&file).unwrap_or_default() + &format!("NRestarts={times}\n");
        fs::write(file, state).unwrap();
    }

    /// Everything a system needs runs, since `since` seconds after the start.
    fn everything_runs_since(&self, since: u32) {
        for unit in NEEDED {
            self.service(unit, "active", since);
        }
    }

    fn command(&self, script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command
            .arg(in_tree(script))
            .env_clear()
            .env(
                "PATH",
                format!(
                    "{}:{}",
                    self.scratch.join("bin").display(),
                    self.scratch.join("tools").display()
                ),
            )
            .env("TEST_NOTES", self.scratch.path())
            .env("TINBOX_SYSTEM_ROOT", self.root())
            .env("TINBOX_KERNEL_LOG", self.scratch.join("kmsg"));
        command
    }

    fn run(&self, script: &str) -> Output {
        self.command(script).output().unwrap()
    }

    /// RAUC's handler before a system is written, told what RAUC tells it besides the
    /// places: where the box's settings are, and where the bundle is mounted. The
    /// bundle says of itself that it is for `kind` of machine.
    fn handler(&self, kind: &str) -> Command {
        self.handler_with(&format!(
            "[update]\ncompatible={kind}\nversion=20261211\n\n[bundle]\nformat=verity\n\n[image.rootfs]\nfilename=system.ext4\n"
        ))
    }

    /// The same, for a bundle with this manifest.
    fn handler_with(&self, manifest: &str) -> Command {
        let bundle = self.scratch.join("bundle");
        fs::create_dir_all(&bundle).unwrap();
        fs::write(bundle.join("manifest.raucm"), manifest).unwrap();
        let mut command = self.command(BEGINS);
        command
            .env("RAUC_SYSTEM_CONFIG", in_tree(RAUC))
            .env("RAUC_BUNDLE_MOUNT_POINT", bundle);
        command
    }

    /// What a stand-in was told, a call a line. Nothing when it was never called.
    fn told(&self, tool: &str) -> Vec<String> {
        fs::read_to_string(self.scratch.join(format!("{tool}.words")))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    /// What the box said on its screen.
    fn screen(&self) -> Vec<String> {
        fs::read_to_string(self.scratch.join("kmsg"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    /// How many seconds the script waited in all.
    fn waited(&self) -> u32 {
        self.told("sleep")
            .iter()
            .map(|seconds| seconds.parse::<u32>().unwrap())
            .sum()
    }
}

/// What GRUB remembers once it has started a new system B for its one start.
const B_STARTED: &str = "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=1\nTRIAL=B\n";

fn map(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|&(name, value)| (name.to_owned(), value.to_owned()))
        .collect()
}

#[test]
fn a_new_system_is_kept_once_the_player_has_run_for_a_minute() {
    // Started 40 seconds ago; the sound server and the engine came to run 25 seconds in.
    let machine = Machine::new("kept", "rauc.slot=B tinbox.trial=this", 40);
    machine.remembers(B_STARTED);
    machine.everything_runs_since(25);
    let output = machine
        .command(TRIAL)
        .env("TEST_SLOT", "B")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    // A minute after they came to run, and not before: 45 seconds of waiting.
    assert_eq!(machine.waited(), 45);
    assert_eq!(machine.told("rauc"), ["status mark-good"]);
    assert_eq!(
        machine.kept(),
        map(&[
            ("ORDER", "B A"),
            ("A_OK", "1"),
            ("B_OK", "1"),
            ("A_TRY", "0"),
            ("B_TRY", "0"),
        ]),
        "off trial, and its start no longer counted"
    );
    assert_eq!(
        machine.screen(),
        [
            "<2>tinbox: system B is on trial: it is kept once the sound server and the player have run for a minute.",
            "<2>tinbox: system B is kept: it is the box's system from now on.",
        ]
    );
    // Each of the three was asked of systemd, by name.
    for unit in NEEDED {
        assert!(
            machine
                .told("systemctl")
                .iter()
                .any(|words| words.starts_with(&format!("show {unit} "))),
            "{unit} was not asked about"
        );
    }
}

#[test]
fn a_service_that_is_started_again_begins_its_minute_again() {
    let machine = Machine::new("again", "rauc.slot=B tinbox.trial=this", 40);
    machine.remembers(B_STARTED);
    machine.everything_runs_since(25);
    // The engine ends and is started again 70 seconds in: the sixth wait is over then.
    program(
        &machine.scratch.join("on-sleep"),
        "[ \"$1\" != 6 ] || printf 'ActiveState=active\\nActiveEnterTimestampMonotonic=70000000\\n' \
         > \"$TEST_NOTES/tinbox-engine.service.state\"",
    );
    let output = machine
        .command(TRIAL)
        .env("TEST_SLOT", "B")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    // Kept 130 seconds in: a minute after the engine's second start.
    assert_eq!(machine.waited(), 90);
    assert_eq!(machine.kept().get("TRIAL"), None);
}

/// The start of the machine the trial runs in, as the kernel names it.
const BOOT: &str = "6c1d7c1e-0000-4000-8000-000000000002";

/// A machine that is a station's box: it has enrolled, and the trial runs in the start `BOOT`.
fn station_s_box(name: &str) -> Machine {
    let machine = Machine::new(name, "rauc.slot=B tinbox.trial=this", 40);
    machine.remembers(B_STARTED);
    machine.everything_runs_since(25);
    machine.lay("var/lib/tinbox/agent/identity.json", "{}\n");
    machine.lay("proc/sys/kernel/random/boot_id", &format!("{BOOT}\n"));
    machine
}

#[test]
fn a_station_s_box_keeps_a_new_system_once_it_has_reached_its_cloud_from_it() {
    // The agent reached the cloud in an earlier start only (the system the box had)...
    let machine = station_s_box("cloud-later");
    machine.lay(
        "var/lib/tinbox/systems/reached",
        "6c1d7c1e-0000-4000-8000-000000000001\n",
    );
    // ... and from this one five minutes in: the 55th wait is over then.
    let reached = machine.root().join("var/lib/tinbox/systems/reached");
    program(
        &machine.scratch.join("on-sleep"),
        &format!(
            "[ \"$1\" != 55 ] || printf '%s\\n' {BOOT} > {}",
            reached.display()
        ),
    );
    let output = machine
        .command(TRIAL)
        .env("TEST_SLOT", "B")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    // Past the three minutes the services were given: those had run.
    assert_eq!(machine.waited(), 275);
    assert_eq!(machine.told("rauc"), ["status mark-good"]);
    assert_eq!(machine.kept().get("TRIAL"), None);
    // The start that kept it is written where the agent reads it, to tell the cloud.
    assert_eq!(
        read(&machine.root().join("var/lib/tinbox/system/kept")),
        format!("{BOOT}\n")
    );
    assert_eq!(
        machine.screen(),
        [
            "<2>tinbox: system B is on trial: it is kept once the sound server and the player have run for a minute and the box has reached its cloud from it.",
            "<2>tinbox: system B is kept: it is the box's system from now on.",
        ]
    );
}

#[test]
fn a_station_s_box_that_cannot_reach_its_cloud_from_a_new_system_gives_it_up() {
    let machine = station_s_box("cloud-never");
    let output = machine
        .command(TRIAL)
        .env("TEST_SLOT", "B")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1), "{}", said(&output));
    // Ten minutes, and no longer.
    assert_eq!(machine.waited(), 600);
    assert!(machine.told("rauc").is_empty());
    assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
    assert_eq!(
        machine.screen().last().unwrap(),
        "<2>tinbox: system B did not reach the box's cloud in ten minutes: from it the box would never get another system. The machine starts again, with the system it had."
    );
    // Its services that do not run are still given up at three minutes.
    let machine = station_s_box("cloud-and-engine");
    machine.service("tinbox-engine.service", "failed", 25);
    let output = machine
        .command(TRIAL)
        .env("TEST_SLOT", "B")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(machine.waited(), 180);
}

#[test]
fn a_new_system_that_does_not_work_ends_as_a_failure_and_writes_nothing() {
    for (name, broken) in [
        ("engine", "tinbox-engine.service"),
        ("session", "tinbox-sound-session.service"),
        ("sound", "tinbox-sound.service"),
    ] {
        for state in ["activating", "failed", "inactive"] {
            let machine = Machine::new(
                &format!("broken-{name}-{state}"),
                "rauc.slot=B tinbox.trial=this",
                40,
            );
            machine.remembers(B_STARTED);
            machine.everything_runs_since(25);
            machine.service(broken, state, 25);
            let output = machine
                .command(TRIAL)
                .env("TEST_SLOT", "B")
                .output()
                .unwrap();
            assert_eq!(output.status.code(), Some(1), "{broken} {state}");
            // Three minutes, and no longer.
            assert_eq!(machine.waited(), 180, "{broken} {state}");
            // RAUC was not asked, and what GRUB remembers is as GRUB left it: that is
            // what makes GRUB pass this system over.
            assert!(machine.told("rauc").is_empty());
            assert_eq!(
                machine.kept(),
                map(&[
                    ("ORDER", "B A"),
                    ("A_OK", "1"),
                    ("B_OK", "1"),
                    ("A_TRY", "0"),
                    ("B_TRY", "1"),
                    ("TRIAL", "B"),
                ])
            );
            assert!(
                machine
                    .told("grub-editenv")
                    .iter()
                    .all(|words| words.starts_with("list ")),
                "{:?}",
                machine.told("grub-editenv")
            );
            assert_eq!(
                machine.screen().last().unwrap(),
                "<2>tinbox: system B did not show in three minutes that it works. The machine starts again, with the system it had."
            );
        }
    }
    // A service that systemd knows nothing of is one that does not run.
    let machine = Machine::new("unknown", "rauc.slot=B tinbox.trial=this", 40);
    machine.remembers(B_STARTED);
    let output = machine.run(TRIAL);
    assert_eq!(output.status.code(), Some(1));
}

#[test]
fn a_new_system_whose_service_keeps_ending_is_given_up_at_once() {
    for unit in NEEDED {
        let machine = Machine::new(
            &format!("restarts-{unit}"),
            "rauc.slot=B tinbox.trial=this",
            12,
        );
        machine.remembers(B_STARTED);
        machine.everything_runs_since(25);
        // The engine without its program: ended at once and started again, over and over.
        machine.service(unit, "activating", 11);
        machine.restarted(unit, 10);
        let output = machine
            .command(TRIAL)
            .env("TEST_SLOT", "B")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{unit}");
        // At the first look, not after three minutes.
        assert_eq!(machine.waited(), 0, "{unit}");
        assert!(machine.told("rauc").is_empty());
        assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
        assert_eq!(machine.kept().get("B_TRY").map(String::as_str), Some("1"));
        assert_eq!(
            machine.screen().last().unwrap(),
            &format!(
                "<2>tinbox: system B does not work: {unit} was started again 10 times. The machine starts again, with the system it had."
            )
        );
    }
}

#[test]
fn a_service_started_again_a_few_times_still_has_its_three_minutes() {
    // Nine times, then it runs: the system is judged as any other.
    let machine = Machine::new("restarts-nine", "rauc.slot=B tinbox.trial=this", 40);
    machine.remembers(B_STARTED);
    machine.everything_runs_since(25);
    machine.restarted("tinbox-engine.service", 9);
    machine.restarted("tinbox-sound.service", 0);
    let output = machine
        .command(TRIAL)
        .env("TEST_SLOT", "B")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.waited(), 45);
    assert_eq!(machine.kept().get("TRIAL"), None);
}

#[test]
fn a_new_system_in_which_rauc_does_not_answer_is_not_kept() {
    for (kind, grubenv, rauc) in [
        // RAUC gives no answer: this system could not be given a next one.
        ("no-answer", "", "no-answer"),
        // RAUC says yes, and what GRUB remembers does not say so.
        ("writes-nothing", "", "writes-nothing"),
        // What GRUB remembers cannot be written, or does not keep what is written.
        ("cannot-write", "cannot-write", ""),
        ("forgets", "forgets", ""),
    ] {
        let machine = Machine::new(
            &format!("not-kept-{kind}"),
            "rauc.slot=B tinbox.trial=this",
            100,
        );
        machine.remembers(B_STARTED);
        machine.everything_runs_since(25);
        let output = machine
            .command(TRIAL)
            .env("TEST_SLOT", "B")
            .env("TEST_GRUBENV", grubenv)
            .env("TEST_RAUC", rauc)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{kind}");
        assert_eq!(machine.waited(), 180, "{kind}");
        assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
        // RAUC is not waited for longer than a minute at a time.
        assert!(
            machine
                .told("timeout")
                .iter()
                .all(|words| words == "60 rauc status mark-good"),
            "{kind}"
        );
        assert!(
            !machine
                .screen()
                .iter()
                .any(|line| line.contains("is kept:")),
            "{kind}"
        );
    }
}

#[test]
fn only_a_system_grub_said_is_on_trial_is_judged() {
    for words in [
        "rauc.slot=A tinbox.trial=",
        "rauc.slot=A",
        "rauc.slot=A tinbox.trial=other",
        "rauc.slot=B tinbox.trial=B",
    ] {
        let machine = Machine::new("not-judged", words, 40);
        machine.remembers(B_STARTED);
        let output = machine.run(TRIAL);
        assert!(output.status.success(), "{words}: {}", said(&output));
        for tool in ["grub-editenv", "systemctl", "rauc", "sleep"] {
            assert!(machine.told(tool).is_empty(), "{words}: {tool} was called");
        }
        assert!(machine.screen().is_empty(), "{words}");
    }
}

#[test]
fn the_system_the_box_had_gives_up_the_one_that_did_not_work() {
    let machine = Machine::new("back", "rauc.slot=A tinbox.trial=other", 30);
    machine.remembers(B_STARTED);
    let output = machine.run(BACK);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        machine.kept(),
        map(&[
            ("ORDER", "B A"),
            ("A_OK", "1"),
            ("B_OK", "0"),
            ("A_TRY", "0"),
            ("B_TRY", "0"),
        ])
    );
    assert_eq!(
        machine.screen(),
        [
            "<2>tinbox: system B was given one start and did not show that it works: it is given up. This is system A, the one the box had."
        ]
    );
    // The other way round, once the newest system is in the first place.
    let machine = Machine::new("back-b", "rauc.slot=B tinbox.trial=other", 30);
    machine.remembers("ORDER=A B\nA_OK=1\nB_OK=1\nA_TRY=1\nB_TRY=0\nTRIAL=A\n");
    assert!(machine.run(BACK).status.success());
    assert_eq!(
        machine.kept(),
        map(&[
            ("ORDER", "A B"),
            ("A_OK", "0"),
            ("B_OK", "1"),
            ("A_TRY", "0"),
            ("B_TRY", "0"),
        ])
    );
    // Done once: at the next start GRUB says nothing of a trial, and should it say so
    // again, there is nothing left to do.
    let machine = Machine::new("back-again", "rauc.slot=A tinbox.trial=other", 30);
    machine.remembers("ORDER=B A\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\n");
    assert!(machine.run(BACK).status.success());
    assert!(machine.screen().is_empty());
    assert!(
        machine
            .told("grub-editenv")
            .iter()
            .all(|words| words.starts_with("list "))
    );
}

#[test]
fn a_system_that_was_never_written_whole_is_taken_off_trial_and_one_not_started_is_left() {
    // The power went while RAUC wrote: the place is marked as one not to start.
    let machine = Machine::new("half", "rauc.slot=A tinbox.trial=other", 30);
    machine.remembers("ORDER=A B\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\nTRIAL=B\n");
    assert!(machine.run(BACK).status.success());
    assert_eq!(
        machine.kept(),
        map(&[
            ("ORDER", "A B"),
            ("A_OK", "1"),
            ("B_OK", "0"),
            ("A_TRY", "0"),
            ("B_TRY", "0"),
        ])
    );
    assert_eq!(
        machine.screen(),
        [
            "<2>tinbox: a new system was not written whole into the place of system B: it is not started. This is system A."
        ]
    );
    // Written, and not started yet (a person chose this system by hand, or GRUB could
    // not write the start down): nothing is taken from it.
    let waiting = "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=B\n";
    let machine = Machine::new("waiting", "rauc.slot=A tinbox.trial=other", 30);
    machine.remembers(waiting);
    assert!(machine.run(BACK).status.success());
    assert_eq!(
        machine.kept(),
        map(&[
            ("ORDER", "B A"),
            ("A_OK", "1"),
            ("B_OK", "1"),
            ("A_TRY", "0"),
            ("B_TRY", "0"),
            ("TRIAL", "B"),
        ])
    );
    assert_eq!(
        machine.screen(),
        ["<2>tinbox: system B is on trial and has not had its start. This is system A."]
    );
}

#[test]
fn a_trial_that_was_written_down_for_a_system_never_written_is_taken_away() {
    // RAUC began (the trial is written down first) and went no further: it refused the
    // bundle after all, or the power went before it touched the place. What is in that
    // place is what was there: the system the box had before this one, which GRUB may
    // start, second in line. It is on trial for nothing.
    for (case, this, before, after) in [
        (
            "second",
            "A",
            "ORDER=A B\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=B\n",
            map(&[
                ("ORDER", "A B"),
                ("A_OK", "1"),
                ("B_OK", "1"),
                ("A_TRY", "0"),
                ("B_TRY", "0"),
            ]),
        ),
        (
            "first",
            "B",
            "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=A\n",
            map(&[
                ("ORDER", "B A"),
                ("A_OK", "1"),
                ("B_OK", "1"),
                ("A_TRY", "0"),
                ("B_TRY", "0"),
            ]),
        ),
        // GRUB remembers no order: it goes by A first, and so does this.
        (
            "no-order",
            "A",
            "A_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=B\n",
            map(&[("A_OK", "1"), ("B_OK", "1"), ("A_TRY", "0"), ("B_TRY", "0")]),
        ),
    ] {
        let machine = Machine::new(
            &format!("stale-{case}"),
            &format!("rauc.slot={this} tinbox.trial=other"),
            30,
        );
        machine.remembers(before);
        let output = machine.run(BACK);
        assert!(output.status.success(), "{case}: {}", said(&output));
        assert_eq!(machine.kept(), after, "{case}");
        let other = if this == "A" { "B" } else { "A" };
        assert_eq!(
            machine.screen(),
            [format!(
                "<2>tinbox: a new system was to be written into the place of system {other} and never was: nothing is on trial. This is system {this}."
            )],
            "{case}"
        );
    }
}

#[test]
fn going_back_never_fails_and_never_starts_the_machine_again() {
    // What GRUB remembers is not there.
    let machine = Machine::new("unreadable", "rauc.slot=A tinbox.trial=other", 30);
    let output = machine.run(BACK);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.screen().len(), 1);
    assert!(machine.screen()[0].contains("cannot be read"));
    // It cannot be written: said, and GRUB passes the system over all the same.
    let machine = Machine::new("unwritable", "rauc.slot=A tinbox.trial=other", 30);
    machine.remembers(B_STARTED);
    let output = machine
        .command(BACK)
        .env("TEST_GRUBENV", "cannot-write")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert!(machine.screen()[0].contains("could not be written"));
    assert_eq!(machine.kept().get("B_TRY").map(String::as_str), Some("1"));
    // The same for a trial of nothing: what was not taken away is not said to be gone.
    let machine = Machine::new("unwritable-stale", "rauc.slot=A tinbox.trial=other", 30);
    machine.remembers("ORDER=A B\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=B\n");
    let output = machine
        .command(BACK)
        .env("TEST_GRUBENV", "cannot-write")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        machine.screen(),
        [format!(
            "<2>tinbox: a new system was to be written into the place of system B and never was. That nothing is on trial could not be written ({}{KEPT}). This is system A.",
            machine.root().display()
        )]
    );
    assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
    // A system that was not told that the other is on trial does nothing at all.
    for words in [
        "rauc.slot=A tinbox.trial=",
        "rauc.slot=A",
        "rauc.slot=B tinbox.trial=this",
        "tinbox.trial=other",
        "rauc.slot=C tinbox.trial=other",
    ] {
        let machine = Machine::new("not-back", words, 30);
        machine.remembers(B_STARTED);
        assert!(machine.run(BACK).status.success(), "{words}");
        assert!(machine.told("grub-editenv").is_empty(), "{words}");
        assert!(machine.screen().is_empty(), "{words}");
    }
    // Nothing in the script can end with anything but 0 or ask for another start, and
    // RAUC is not asked: what is written is written with one tool.
    let script = read(&in_tree(BACK));
    for line in lines(&script) {
        assert!(
            !line.contains("exit 1") && !line.contains("reboot") && !line.contains("systemctl"),
            "{line}"
        );
        assert!(!line.contains("rauc "), "{line}");
    }
    assert_eq!(lines(&script).last(), Some(&"exit 0"));
}

/// What RAUC tells its pre-install handler: system A runs, and the place it is about to
/// write to is the second of two, which GRUB knows as B.
fn rauc_writes_b(command: &mut Command) -> &mut Command {
    command
        .env("RAUC_CURRENT_BOOTNAME", "A")
        .env("RAUC_SLOTS", "1 2")
        .env("RAUC_TARGET_SLOTS", "2")
        .env("RAUC_SLOT_BOOTNAME_1", "A")
        .env("RAUC_SLOT_BOOTNAME_2", "B")
}

#[test]
fn a_new_system_is_on_trial_before_it_is_written() {
    let built = "ORDER=A B\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\n";
    let machine = Machine::new("begins", "rauc.slot=A tinbox.trial=", 500);
    machine.remembers(built);
    let output = rauc_writes_b(&mut machine.handler(KIND)).output().unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        machine.kept(),
        map(&[
            ("ORDER", "A B"),
            ("A_OK", "1"),
            ("B_OK", "0"),
            ("A_TRY", "0"),
            ("B_TRY", "0"),
            ("TRIAL", "B"),
        ])
    );
    assert!(said(&output).contains("system B is on trial"));
    // Again after a write that failed: the word is there already and stays.
    let output = rauc_writes_b(&mut machine.handler(KIND)).output().unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
    // And into the first place, from a box that runs its second system.
    let machine = Machine::new("begins-a", "rauc.slot=B tinbox.trial=", 500);
    machine.remembers("ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\n");
    let output = machine
        .handler(KIND)
        .env("RAUC_CURRENT_BOOTNAME", "B")
        .env("RAUC_TARGET_SLOTS", "1")
        .env("RAUC_SLOT_BOOTNAME_1", "A")
        .env("RAUC_SLOT_BOOTNAME_2", "B")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("A"));
}

#[test]
fn nothing_is_written_when_the_trial_cannot_be_written_down() {
    let built = "ORDER=A B\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\n";
    // What GRUB remembers cannot be read, cannot be written, or does not keep the word.
    let machine = Machine::new("begins-unreadable", "rauc.slot=A", 500);
    let output = rauc_writes_b(&mut machine.handler(KIND)).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(said(&output).contains("no new system is written"));
    for day in ["cannot-write", "forgets"] {
        let machine = Machine::new(&format!("begins-{day}"), "rauc.slot=A", 500);
        machine.remembers(built);
        let output = rauc_writes_b(&mut machine.handler(KIND))
            .env("TEST_GRUBENV", day)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{day}");
        assert!(said(&output).contains("no new system is written"), "{day}");
    }
    // The running system is on trial itself: the place that is free holds the only
    // system the box can go back to.
    let machine = Machine::new("begins-on-trial", "rauc.slot=B tinbox.trial=this", 60);
    machine.remembers(B_STARTED);
    let output = machine
        .handler(KIND)
        .env("RAUC_CURRENT_BOOTNAME", "B")
        .env("RAUC_TARGET_SLOTS", "1")
        .env("RAUC_SLOT_BOOTNAME_1", "A")
        .env("RAUC_SLOT_BOOTNAME_2", "B")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(said(&output).contains("is on trial itself"));
    assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
    // What RAUC says does not name one place that is free and has a letter.
    for (kind, target, name_of_2, current) in [
        ("none", "", "B", "A"),
        ("two", "1 2", "B", "A"),
        ("not-a-number", "x", "B", "A"),
        ("command", "2;id", "B", "A"),
        ("other-letter", "2", "C", "A"),
        ("no-letter", "2", "", "A"),
        ("its-own", "2", "B", "B"),
    ] {
        let machine = Machine::new(&format!("begins-{kind}"), "rauc.slot=A", 500);
        machine.remembers(built);
        let output = machine
            .handler(KIND)
            .env("RAUC_CURRENT_BOOTNAME", current)
            .env("RAUC_TARGET_SLOTS", target)
            .env("RAUC_SLOT_BOOTNAME_1", "A")
            .env("RAUC_SLOT_BOOTNAME_2", name_of_2)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{kind}: {}", said(&output));
        assert_eq!(machine.kept().get("TRIAL"), None, "{kind}");
    }
}

#[test]
fn a_bundle_rauc_will_refuse_puts_nothing_on_trial() {
    // RAUC asks its handler before it holds the bundle to the kind of machine the box
    // is. A trial that was written down for a bundle RAUC then refuses would be a trial
    // of nothing: the handler looks for itself, and says no first.
    let built = "ORDER=A B\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\n";
    for (case, manifest) in [
        (
            "another-kind",
            "[update]\ncompatible=another-kind-of-machine\nversion=1\n",
        ),
        // Almost the box's kind, and the box's kind as part of a longer word.
        ("longer", "[update]\ncompatible=tinbox-box-amd64-v2\n"),
        ("shorter", "[update]\ncompatible=tinbox-box\n"),
        // No kind at all, a kind under another heading, and no manifest worth the name.
        ("none", "[update]\nversion=1\n"),
        (
            "elsewhere",
            "[update]\nversion=1\n\n[meta.box]\ncompatible=tinbox-box-amd64\n",
        ),
        ("empty", ""),
    ] {
        let machine = Machine::new(&format!("begins-kind-{case}"), "rauc.slot=A", 500);
        machine.remembers(built);
        let output = rauc_writes_b(&mut machine.handler_with(manifest))
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{case}: {}", said(&output));
        assert!(
            said(&output).contains("no new system is written"),
            "{case}: {}",
            said(&output)
        );
        assert_eq!(machine.kept().get("TRIAL"), None, "{case}");
        // What GRUB remembers was not even opened to be written.
        assert!(
            machine
                .told("grub-editenv")
                .iter()
                .all(|words| words.starts_with("list ")),
            "{case}"
        );
    }
    // A manifest as RAUC also reads it: spaces round the sign, the kind not on the
    // heading's next line.
    let machine = Machine::new("begins-kind-spaced", "rauc.slot=A", 500);
    machine.remembers(built);
    let spaced = format!("[bundle]\nformat=verity\n\n[update]\nversion=1\ncompatible = {KIND}\n");
    let output = rauc_writes_b(&mut machine.handler_with(&spaced))
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.kept().get("TRIAL").map(String::as_str), Some("B"));
    // A box that cannot say what kind of machine it is takes nothing.
    let machine = Machine::new("begins-kind-unknown", "rauc.slot=A", 500);
    machine.remembers(built);
    let output = rauc_writes_b(&mut machine.handler(KIND))
        .env(
            "RAUC_SYSTEM_CONFIG",
            machine.scratch.join("no-such-settings"),
        )
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1), "{}", said(&output));
    assert_eq!(machine.kept().get("TRIAL"), None);
    // The kind in these tests is the one the box's settings name.
    assert_eq!(one(&settings(&in_tree(RAUC), "system"), "compatible"), KIND);
}

/// The lines of `/etc/fstab` that mount something, by where.
fn mounts() -> BTreeMap<String, Vec<String>> {
    lines(&read(&in_tree("/etc/fstab")))
        .iter()
        .map(|line| {
            let words: Vec<String> = line.split_whitespace().map(str::to_owned).collect();
            (words[1].clone(), words)
        })
        .collect()
}

/// A partition of the box's disk as systemd-repart is told it, by its file under
/// `repart.d`.
fn partition(file: &str) -> BTreeMap<String, Vec<String>> {
    settings(&in_tree(&format!("/usr/lib/repart.d/{file}")), "Partition")
}

#[test]
fn rauc_writes_into_the_two_places_grub_starts_from_and_into_what_grub_remembers() {
    let conf = in_tree(RAUC);
    let system = settings(&conf, "system");
    assert_eq!(one(&system, "bootloader"), "grub");
    // Only bundles whose every block is checked as it is read.
    assert_eq!(one(&system, "bundle-formats"), "verity");

    // The two places, by the names the disk gives them and the letters GRUB starts them by.
    let config = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    for (slot, file, letter) in [
        ("slot.rootfs.0", "20-system-a.conf", "A"),
        ("slot.rootfs.1", "30-system-b.conf", "B"),
    ] {
        let place = settings(&conf, slot);
        let label = one(&partition(file), "Label").to_owned();
        assert_eq!(
            one(&place, "device"),
            format!("/dev/disk/by-partlabel/{label}")
        );
        assert_eq!(one(&place, "type"), "ext4");
        assert_eq!(one(&place, "bootname"), letter);
        let entry = config
            .split("menuentry ")
            .find(|entry| entry.contains(&format!("set tinbox_slot={letter}\n")))
            .unwrap_or_else(|| panic!("no entry for system {letter}"));
        assert!(
            entry.contains(&format!("set tinbox_root={label}\n")),
            "{letter}"
        );
    }
    // The kernel is told the letter under the name RAUC asks for.
    assert!(
        read(&in_tree("/usr/lib/tinbox/boot/start.cfg")).contains(" rauc.slot=${tinbox_slot} ")
    );

    // What GRUB remembers: on the firmware's partition, where the build lays it, found
    // by the running system under /efi, which is mounted when it is asked for and at no
    // start, and put away again.
    assert_eq!(one(&system, "grubenv"), KEPT);
    let esp = partition("10-esp.conf");
    let laid = one(&esp, "CopyFiles")
        .strip_suffix(":/")
        .unwrap()
        .to_owned();
    let build = read(&image("mkosi.finalize.chroot"));
    assert!(build.contains(&format!("esp={laid}/EFI/BOOT\n")));
    assert!(build.contains("grub-editenv \"$esp/grubenv\" create\n"));
    assert_eq!(KEPT, "/efi/EFI/BOOT/grubenv");
    let mounts = mounts();
    let firmware = mounts.get("/efi").expect("/efi in /etc/fstab");
    assert_eq!(firmware[0], format!("PARTLABEL={}", one(&esp, "Label")));
    assert_eq!(firmware[2], "vfat");
    let options: Vec<&str> = firmware[3].split(',').collect();
    for needed in [
        "noauto",
        "x-systemd.automount",
        "x-systemd.idle-timeout=30s",
        "nosuid",
        "nodev",
        "noexec",
        "umask=0077",
    ] {
        assert!(options.contains(&needed), "{needed} is not in {options:?}");
    }
    assert_eq!(firmware[4..], ["0", "0"]);
    // The three scripts go by the same file.
    for script in [TRIAL, BACK, BEGINS] {
        let text = read(&in_tree(script));
        assert!(
            text.contains("/efi/EFI/BOOT/grubenv\n"),
            "{script} does not name {KEPT}"
        );
        assert_ne!(
            fs::metadata(in_tree(script)).unwrap().permissions().mode() & 0o111,
            0,
            "{script} cannot be run"
        );
    }

    // What RAUC notes for itself is on the data partition, in a folder that is root's.
    let notes = one(&system, "data-directory");
    assert!(notes.starts_with("/var/lib/"));
    assert!(mounts.contains_key("/var"));
    let folders = read(&in_tree("/usr/lib/tmpfiles.d/tinbox.conf"));
    assert!(lines(&folders).iter().any(|line| {
        line.split_whitespace().collect::<Vec<_>>()[..5] == ["d", notes, "0700", "root", "root"]
    }));

    // Before RAUC writes, the system is put on trial.
    assert_eq!(one(&settings(&conf, "handlers"), "pre-install"), BEGINS);

    // RAUC and its service are in the system, with the tool that writes what GRUB remembers.
    let packages = settings(&image("mkosi.conf"), "Content");
    for package in ["rauc", "rauc-service", "grub-common", "dbus"] {
        assert!(
            packages["Packages"].iter().any(|named| named == package),
            "{package} is not in the system"
        );
    }
}

#[test]
fn a_box_takes_only_bundles_signed_for_it_and_only_root_asks_rauc() {
    let conf = in_tree(RAUC);
    // The certificate is laid in by the build, when it is given one.
    let keyring = one(&settings(&conf, "keyring"), "path").to_owned();
    assert_eq!(keyring, "/usr/lib/tinbox/keyring.pem");
    let build = read(&image("build.sh"));
    assert!(build.contains(&format!("\"$extra{keyring}\"")));
    // No certificate comes with the files a system is made of: without one from the
    // build a box takes no bundle.
    assert!(!in_tree(&keyring).exists());

    // A bundle says what it is for in the words the box holds it to: the build's
    // bundles and the trial's.
    let compatible = one(&settings(&conf, "system"), "compatible").to_owned();
    assert_eq!(compatible, "tinbox-box-amd64");
    assert!(build.contains(&format!("compatible={compatible}\n")));
    assert!(read(&image("try.sh")).contains(&format!("compatible={compatible}\n")));

    // RAUC's own file lets every user of the machine ask it for anything. On a box
    // everybody is refused and root is let through.
    let policy = read(&in_tree("/etc/dbus-1/system.d/tinbox-rauc.conf"));
    let rules: Vec<&str> = policy
        .lines()
        .map(str::trim)
        .filter(|line| {
            line.starts_with("<policy") || line.starts_with("<allow") || line.starts_with("<deny")
        })
        .collect();
    assert_eq!(
        rules,
        [
            "<policy context=\"default\">",
            "<deny send_destination=\"de.pengutronix.rauc\"/>",
            "<policy user=\"root\">",
            "<allow send_destination=\"de.pengutronix.rauc\"/>",
        ]
    );
}

#[test]
fn a_trial_is_judged_only_at_a_start_grub_names_and_only_a_trial_starts_the_machine_again() {
    let units = "/usr/lib/systemd/system";
    let trial = in_tree(&format!("{units}/tinbox-system-trial.service"));
    let back = in_tree(&format!("{units}/tinbox-system-back.service"));
    // Each runs at the start GRUB names for it and at no other. What GRUB tells a
    // system is one of these two words, or nothing.
    for (unit, word, script) in [(&trial, "this", TRIAL), (&back, "other", BACK)] {
        let about = settings(unit, "Unit");
        assert_eq!(
            one(&about, "ConditionKernelCommandLine"),
            format!("tinbox.trial={word}")
        );
        let service = settings(unit, "Service");
        assert_eq!(one(&service, "Type"), "oneshot");
        assert_eq!(one(&service, "ExecStart"), script);
        assert!(read(&in_tree(script)).contains(&format!(
            "[ \"$(told tinbox.trial)\" = {word} ] || exit 0\n"
        )));
        // It writes on the firmware's partition and nowhere else, and has no network.
        assert_eq!(one(&service, "ProtectSystem"), "strict");
        assert_eq!(one(&service, "ReadWritePaths"), "/efi");
        assert_eq!(one(&service, "PrivateNetwork"), "yes");
        assert_eq!(one(&service, "NoNewPrivileges"), "yes");
        assert_eq!(
            one(&settings(unit, "Install"), "WantedBy"),
            "multi-user.target"
        );
    }
    let rule = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    for told in [
        "tinbox_tells_a=this",
        "tinbox_tells_a=other",
        "tinbox_tells_b=this",
        "tinbox_tells_b=other",
    ] {
        assert!(rule.contains(&format!("    {told}\n")), "{told}");
    }
    assert!(
        read(&in_tree("/usr/lib/tinbox/boot/start.cfg")).contains(" tinbox.trial=${tinbox_trial} ")
    );
    // Both are switched on in a box's system.
    let preset = read(&in_tree("/usr/lib/systemd/system-preset/80-tinbox.preset"));
    for unit in ["tinbox-system-trial.service", "tinbox-system-back.service"] {
        assert!(
            lines(&preset).contains(&format!("enable {unit}").as_str()),
            "{unit}"
        );
    }

    // A trial that fails starts the machine again, at once, by systemd's own hand. It
    // is judged after what it is judged by was started, and has longer than the script
    // gives a system.
    let about = settings(&trial, "Unit");
    assert_eq!(one(&about, "FailureAction"), "reboot-force");
    let after: Vec<&str> = about["After"]
        .iter()
        .flat_map(|line| line.split_whitespace())
        .collect();
    let script = read(&in_tree(TRIAL));
    assert!(script.contains(&format!("needed=\"{}\"\n", NEEDED.join(" "))));
    for unit in NEEDED {
        assert!(after.contains(&unit), "{unit} is not in {after:?}");
        assert!(in_tree(&format!("{units}/{unit}")).exists(), "{unit}");
    }
    assert!(
        script.contains("runs=60\n")
            && script.contains("limit=180\n")
            && script.contains("cloud_limit=600\n")
            && script.contains("most_restarts=10\n")
    );
    assert_eq!(
        one(&settings(&trial, "Service"), "TimeoutStartSec"),
        "12min"
    );

    // Going back starts nothing again, whatever happens to it: it runs in the system
    // that works.
    let about = settings(&back, "Unit");
    for key in [
        "FailureAction",
        "OnFailure",
        "SuccessAction",
        "JobTimeoutAction",
        "StartLimitAction",
    ] {
        assert!(
            !about.contains_key(key),
            "{key} in tinbox-system-back.service"
        );
    }
}
