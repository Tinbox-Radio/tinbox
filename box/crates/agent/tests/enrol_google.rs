//! A box that is a virtual machine on Google Cloud: `usr/lib/tinbox/enrol-google` under
//! `box/image`, which takes the web app's code from the machine's metadata because nobody can
//! type at its screen, run here against stand-ins for Google's metadata server and for
//! `tinbox-enrol`, and its unit held to it.
//!
//! It must hand a code to `tinbox-enrol` on its input as a person would, never on a command
//! line, try each code once, and start on no machine but Google's.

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
    path::Path,
    process::{Command, Output},
};

use image::{in_tree, lines, one, read, settings};
use tinbox_testkit::Scratch;

const SCRIPT: &str = "/usr/lib/tinbox/enrol-google";
const UNIT: &str = "/usr/lib/systemd/system/tinbox-enrol-google.service";
const AGENT_UNIT: &str = "/usr/lib/systemd/system/tinbox-agent.service";
const PRESET: &str = "/usr/lib/systemd/system-preset/80-tinbox.preset";
const CLOUD: &str = "https://tinbox.example";
const CODE: &str = "BKDFG HJXLN PRSTV";
const IDENTITY: &str = "var/lib/tinbox/agent/identity.json";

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

/// The script with a made-up machine around it. `metadata/<name>` is a value of the
/// machine's metadata (curl's stand-in reads it, and fails as curl does for one that is not
/// there); `tinbox-enrol`'s stand-in writes down its words and what it read, one call per
/// line, and makes the machine a box when `enrol.takes` holds the code it read.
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
            &bin.join("tinbox-enrol"),
            "read -r code\n\
             printf '%s | %s\\n' \"$*\" \"$code\" >> \"$TEST_ROOT/enrol.calls\"\n\
             if grep -q -x -F \"$code\" \"$TEST_ROOT/enrol.takes\" 2>/dev/null; then\n\
               mkdir -p \"$TEST_ROOT/var/lib/tinbox/agent\"\n\
               echo '{}' > \"$TEST_ROOT/var/lib/tinbox/agent/identity.json\"\n\
               exit 0\n\
             fi\n\
             exit 1",
        );
        Self { scratch }
    }

    fn metadata(&self, name: &str, value: &str) {
        let folder = self.scratch.join("metadata");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join(name), value).unwrap();
    }

    fn built_for(&self, url: &str) {
        let file = self.scratch.join("usr/lib/tinbox/cloud");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, format!("{url}\n")).unwrap();
    }

    fn takes(&self, code: &str) {
        fs::write(self.scratch.join("enrol.takes"), format!("{code}\n")).unwrap();
    }

    fn is_a_box(&self) -> bool {
        self.scratch.join(IDENTITY).exists()
    }

    /// Runs the script for at most `looks` looks, with no wait between them.
    fn run(&self, looks: u32) -> Output {
        Command::new("bash")
            .arg(in_tree(SCRIPT))
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.scratch.join("bin").display()),
            )
            .env("TEST_ROOT", self.scratch.path())
            .env("TINBOX_ENROL_ROOT", self.scratch.path())
            .env("TINBOX_METADATA", "http://metadata.example/attributes")
            .env("TINBOX_ENROL_EVERY", "0")
            .env("TINBOX_ENROL_LOOKS", looks.to_string())
            .output()
            .unwrap()
    }

    /// Every call of `tinbox-enrol`: its words, then what it read.
    fn enrolments(&self) -> Vec<String> {
        fs::read_to_string(self.scratch.join("enrol.calls"))
            .map(|text| text.lines().map(str::to_owned).collect())
            .unwrap_or_default()
    }
}

#[test]
fn a_code_in_the_metadata_is_handed_to_tinbox_enrol_on_its_input() {
    let machine = Machine::new("enrol-google-code");
    machine.metadata("tinbox-cloud", CLOUD);
    machine.metadata("tinbox-enrolment-code", CODE);
    machine.takes(CODE);

    let output = machine.run(5);

    assert!(output.status.success(), "{}", said(&output));
    assert!(machine.is_a_box());
    // The address is its one word; the code is read, never a word of the command.
    assert_eq!(machine.enrolments(), [format!("{CLOUD} | {CODE}")]);
    assert!(
        said(&output).contains("a station's box now"),
        "{}",
        said(&output)
    );
}

#[test]
fn the_address_built_into_the_disk_goes_before_the_metadata() {
    let machine = Machine::new("enrol-google-built-for");
    machine.built_for("https://built.example");
    machine.metadata("tinbox-cloud", CLOUD);
    machine.metadata("tinbox-enrolment-code", CODE);
    machine.takes(CODE);

    let output = machine.run(5);

    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        machine.enrolments(),
        [format!("https://built.example | {CODE}")]
    );
}

#[test]
fn without_a_code_it_waits_and_enrols_nothing() {
    let machine = Machine::new("enrol-google-waits");
    machine.metadata("tinbox-cloud", CLOUD);

    let output = machine.run(3);

    assert!(!output.status.success());
    assert!(machine.enrolments().is_empty());
    assert!(!machine.is_a_box());
    let words = said(&output);
    // Said once, not at every look.
    assert_eq!(
        words
            .matches("waiting for the metadata value tinbox-enrolment-code")
            .count(),
        1,
        "{words}"
    );
}

#[test]
fn a_code_that_is_not_taken_is_not_tried_again_and_a_new_one_is() {
    let machine = Machine::new("enrol-google-refused");
    machine.metadata("tinbox-cloud", CLOUD);
    machine.metadata("tinbox-enrolment-code", "USED USED USED");

    let output = machine.run(4);
    assert!(!output.status.success());
    assert_eq!(machine.enrolments(), [format!("{CLOUD} | USED USED USED")]);
    assert!(said(&output).contains("Give the machine a new one"));

    machine.metadata("tinbox-enrolment-code", CODE);
    machine.takes(CODE);
    let output = machine.run(4);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        machine.enrolments(),
        [
            format!("{CLOUD} | USED USED USED"),
            format!("{CLOUD} | {CODE}")
        ]
    );
}

#[test]
fn a_code_without_an_address_is_kept_until_the_address_comes() {
    let machine = Machine::new("enrol-google-no-address");
    machine.metadata("tinbox-enrolment-code", CODE);
    machine.takes(CODE);

    let output = machine.run(2);
    assert!(!output.status.success());
    assert!(machine.enrolments().is_empty());
    assert!(said(&output).contains("tinbox-cloud"), "{}", said(&output));

    machine.metadata("tinbox-cloud", CLOUD);
    let output = machine.run(2);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.enrolments(), [format!("{CLOUD} | {CODE}")]);
}

#[test]
fn a_box_already_asks_for_nothing() {
    let machine = Machine::new("enrol-google-a-box");
    machine.metadata("tinbox-cloud", CLOUD);
    machine.metadata("tinbox-enrolment-code", CODE);
    machine.takes(CODE);
    let identity = machine.scratch.join(IDENTITY);
    fs::create_dir_all(identity.parent().unwrap()).unwrap();
    fs::write(&identity, "{}").unwrap();

    let output = machine.run(2);

    assert!(output.status.success(), "{}", said(&output));
    assert!(machine.enrolments().is_empty());
}

#[test]
fn its_unit_starts_on_google_cloud_alone_and_only_on_a_machine_that_is_not_a_box() {
    let unit = settings(&in_tree(UNIT), "Unit");
    assert_eq!(one(&unit, "ConditionVirtualization"), "google");
    // The very file whose presence starts the agent.
    let agent = settings(&in_tree(AGENT_UNIT), "Unit");
    let identity = one(&agent, "ConditionPathExists");
    assert_eq!(identity, format!("/{IDENTITY}"));
    assert_eq!(one(&unit, "ConditionPathExists"), format!("!{identity}"));

    let service = settings(&in_tree(UNIT), "Service");
    assert_eq!(one(&service, "ExecStart"), SCRIPT);
    // Root, like a person at the screen: tinbox-enrol is root's.
    assert!(!service.contains_key("User"));
    assert_eq!(one(&service, "Restart"), "on-failure");
    // What it says is read on the serial port: nobody logs in to a box.
    assert_eq!(one(&service, "StandardOutput"), "journal+console");

    let preset = read(&in_tree(PRESET));
    assert!(lines(&preset).contains(&"enable tinbox-enrol-google.service"));
}

#[test]
fn it_asks_googles_metadata_server_by_its_address_and_not_by_a_name() {
    // A name would need the network's name server first; the address is the same on
    // every machine of Google's. The path is Google's (computeMetadata), as its documents
    // spell it: a box built with another found no code at all.
    let script = read(&in_tree(SCRIPT));
    assert!(script.contains("http://169.254.169.254/computeMetadata/v1/instance/attributes"));
}
