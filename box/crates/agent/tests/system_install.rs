//! A new system the agent asked for, installed by root: the agent's side
//! (`tinbox_agent::systems`) and root's (`usr/lib/tinbox/system-install` and its two units)
//! held to each other on a made-up box.
//!
//! The made-up box is a folder laid before `/var` and `/proc`. RAUC and systemd are
//! stand-ins that write down what they were told. What RAUC does with a bundle, and the
//! trial of the system it writes, is `new_system.rs`; a real bundle asked for on a real
//! (virtual) box is the trial, `box/image/try.sh`.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::{Command, Output},
};

use image::{in_tree, lines, one, read, settings};
use tinbox_agent::systems::{NewSystems, REQUEST, TRIED};
use tinbox_contract::box_v1::{Sha256, SystemOffer};
use tinbox_testkit::Scratch;

const SCRIPT: &str = "/usr/lib/tinbox/system-install";
const PATH_UNIT: &str = "/usr/lib/systemd/system/tinbox-system-install.path";
const SERVICE: &str = "/usr/lib/systemd/system/tinbox-system-install.service";
const AGENT: &str = "/usr/lib/systemd/system/tinbox-agent.service";
/// The agent's folder for new systems, as its unit names it.
const SYSTEMS: &str = "/var/lib/tinbox/systems";

const BOOT: &str = "6c1d7c1e-0000-4000-8000-000000000002";
const LATER: &str = "6c1d7c1e-0000-4000-8000-000000000003";
const OLD: &str = "20261201.aaaaaaa";
const NEW: &str = "20261218.bbbbbbb";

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

fn sha256_of(bytes: &[u8]) -> Sha256 {
    use sha2::{Digest, Sha256 as Hash};
    use std::fmt::Write;
    Hash::digest(bytes)
        .iter()
        .fold(String::new(), |mut text, byte| {
            write!(text, "{byte:02x}").unwrap();
            text
        })
        .parse()
        .unwrap()
}

struct Machine {
    scratch: Scratch,
}

impl Machine {
    /// A box in the start of the machine named `BOOT`.
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(name).unwrap();
        let machine = Self { scratch };
        let bin = machine.scratch.join("bin");
        // RAUC takes the bundle, or (TEST_RAUC=refuses) says no.
        program(
            &bin.join("rauc"),
            r#"printf '%s\n' "$*" >> "$TEST_NOTES/rauc.words"
[ "${TEST_RAUC:-}" = refuses ] && exit 1
exit 0"#,
        );
        program(
            &bin.join("systemctl"),
            r#"printf '%s\n' "$*" >> "$TEST_NOTES/systemctl.words""#,
        );
        for name in [
            "sh",
            "head",
            "rm",
            "mkdir",
            "mv",
            "chmod",
            "sha256sum",
            "timeout",
        ] {
            let real = ["/usr/bin", "/bin"]
                .iter()
                .map(|folder| Path::new(folder).join(name))
                .find(|path| path.exists())
                .unwrap_or_else(|| panic!("this machine has no {name}"));
            fs::create_dir_all(machine.scratch.join("tools")).unwrap();
            symlink(real, machine.scratch.join("tools").join(name)).unwrap();
        }
        machine.lay("proc/sys/kernel/random/boot_id", &format!("{BOOT}\n"));
        fs::create_dir_all(machine.at(SYSTEMS)).unwrap();
        machine
    }

    fn root(&self) -> PathBuf {
        self.scratch.join("root")
    }

    fn at(&self, path: &str) -> PathBuf {
        self.root().join(path.trim_start_matches('/'))
    }

    fn lay(&self, path: &str, text: &str) {
        let path = self.at(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// The agent on this box, running `running`, in the start of the machine `boot`.
    fn agent(&self, running: &str, boot: &str) -> NewSystems {
        NewSystems::new(
            self.at(SYSTEMS),
            self.at(TRIED),
            Some(running.parse().unwrap()),
            boot,
        )
    }

    /// The agent has fetched `bytes` and offers them as `NEW`.
    fn fetched(&self, bytes: &[u8]) -> SystemOffer {
        let sha256 = sha256_of(bytes);
        let path = self.agent(OLD, BOOT).bundles().path_of(&sha256);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, bytes).unwrap();
        serde_json::from_value(serde_json::json!({
            "version": NEW,
            "file": { "sha256": sha256.as_str(), "sizeBytes": bytes.len() },
            "installAt": "2026-12-23T03:00:00Z",
        }))
        .unwrap()
    }

    fn bundle(&self, offer: &SystemOffer) -> PathBuf {
        self.agent(OLD, BOOT).bundles().path_of(&offer.file.sha256)
    }

    fn command(&self) -> Command {
        let mut command = Command::new("/bin/sh");
        command
            .arg(in_tree(SCRIPT))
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

    fn run(&self) -> Output {
        let output = self.command().output().unwrap();
        assert!(output.status.success(), "{}", said(&output));
        output
    }

    fn told(&self, tool: &str) -> Vec<String> {
        fs::read_to_string(self.scratch.join(format!("{tool}.words")))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn screen(&self) -> Vec<String> {
        fs::read_to_string(self.scratch.join("kmsg"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn tried(&self) -> Option<String> {
        fs::read_to_string(self.at(TRIED)).ok()
    }

    fn request(&self) -> PathBuf {
        self.at(SYSTEMS).join(REQUEST)
    }
}

#[test]
fn what_the_agent_asks_for_is_installed_and_the_box_starts_again_into_it() {
    let machine = Machine::new("install-asked");
    let offer = machine.fetched(b"a signed bundle");
    let agent = machine.agent(OLD, BOOT);
    agent.ask(&offer).unwrap();

    machine.run();
    let bundle = machine.bundle(&offer);
    assert_eq!(
        machine.told("rauc"),
        [format!("install {}", bundle.display())]
    );
    assert_eq!(machine.told("systemctl"), ["reboot"]);
    assert!(!machine.request().exists());
    assert_eq!(
        machine.tried().unwrap(),
        format!("{} {NEW} {BOOT} installing\n", offer.file.sha256.as_str())
    );
    assert_eq!(
        machine.screen(),
        [
            format!(
                "<2>tinbox: system {NEW} is being put on the box; then the box starts again, into it."
            ),
            format!("<2>tinbox: system {NEW} is on the box: it starts again, into it."),
        ]
    );
    // What root wrote down is for the agent to read.
    let mode = fs::metadata(machine.at(TRIED))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o644);

    // Until the machine has started again the agent asks for nothing more...
    assert!(agent.asked());
    assert_eq!(agent.look_back().unwrap(), None);
    // ... and in the new system there is nothing to say.
    let after = machine.agent(NEW, LATER);
    assert!(!after.asked());
    assert_eq!(after.look_back().unwrap(), None);
    assert!(!after.is_refused(&offer.file.sha256));

    // Watched for again, with nothing asked: nothing is done.
    machine.run();
    assert_eq!(machine.told("rauc").len(), 1);
}

#[test]
fn a_box_that_went_back_never_asks_for_that_bundle_again() {
    let machine = Machine::new("install-back");
    let offer = machine.fetched(b"a signed bundle");
    machine.agent(OLD, BOOT).ask(&offer).unwrap();
    machine.run();

    // The new system did not work: the box started again on the one it had.
    let back = machine.agent(OLD, LATER);
    assert!(!back.asked());
    assert_eq!(
        back.look_back().unwrap().map(|named| named.sha256),
        Some(offer.file.sha256.clone())
    );
    assert!(!back.wants(&offer));
    assert_eq!(back.look_back().unwrap(), None);
}

#[test]
fn a_bundle_rauc_refuses_is_written_down_and_the_box_stays() {
    let machine = Machine::new("install-refused");
    let offer = machine.fetched(b"a bundle signed by somebody else");
    let agent = machine.agent(OLD, BOOT);
    agent.ask(&offer).unwrap();

    let output = machine
        .command()
        .env("TEST_RAUC", "refuses")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.told("rauc").len(), 1);
    assert_eq!(machine.told("systemctl"), Vec::<String>::new());
    assert_eq!(
        machine.tried().unwrap(),
        format!("{} {NEW} {BOOT} refused\n", offer.file.sha256.as_str())
    );
    assert_eq!(
        machine.screen().last().unwrap(),
        &format!(
            "<2>tinbox: system {NEW} was refused: the box stays on the system it has, and will not take that one again."
        )
    );
    // The agent hears of it at once, and never asks for that bundle again.
    assert!(!agent.asked());
    assert!(agent.look_back().unwrap().is_some());
    assert!(!agent.wants(&offer));
}

#[test]
fn a_request_that_is_not_what_the_agent_writes_is_taken_away_and_nothing_is_installed() {
    let machine = Machine::new("install-not-one");
    let offer = machine.fetched(b"a signed bundle");
    let sha = offer.file.sha256.as_str().to_owned();
    for line in [
        String::new(),
        "install everything\n".to_owned(),
        format!("{sha}\n"),
        format!("{sha} {NEW} now\n"),
        format!("{} {NEW}\n", sha.to_uppercase()),
        format!("{} {NEW}\n", &sha[..63]),
        format!("../../../../etc/{} {NEW}\n", &sha[15..]),
        format!("{sha} ../{NEW}\n"),
        format!("{sha} -{NEW}\n"),
        format!("{sha} {NEW}/x\n"),
        format!("{sha} {}\n", "v".repeat(65)),
        format!("{sha} *\n"),
    ] {
        fs::write(machine.request(), &line).unwrap();
        machine.run();
        assert!(!machine.request().exists(), "{line}");
        assert_eq!(machine.told("rauc"), Vec::<String>::new(), "{line}");
        assert_eq!(machine.tried(), None, "{line}");
        assert_eq!(
            machine.screen().last().unwrap(),
            "<2>tinbox: a request for a new system was not one: it is taken away, and nothing is installed.",
            "{line:?}"
        );
    }
    // Nor is anything read through a link, or out of a pipe.
    fs::write(machine.scratch.join("elsewhere"), format!("{sha} {NEW}\n")).unwrap();
    symlink(machine.scratch.join("elsewhere"), machine.request()).unwrap();
    machine.run();
    assert!(machine.request().symlink_metadata().is_err());
    assert!(machine.scratch.join("elsewhere").exists());
    let made = Command::new("mkfifo")
        .arg(machine.request())
        .status()
        .unwrap();
    assert!(made.success());
    machine.run();
    assert!(machine.request().symlink_metadata().is_err());
    assert_eq!(machine.told("rauc"), Vec::<String>::new());
    assert_eq!(machine.told("systemctl"), Vec::<String>::new());
}

#[test]
fn a_bundle_that_is_not_there_or_not_its_bytes_is_not_installed() {
    let machine = Machine::new("install-bytes");
    let offer = machine.fetched(b"a signed bundle");
    let agent = machine.agent(OLD, BOOT);

    // Its bytes changed after it was fetched: it is taken away, to be fetched again.
    fs::write(machine.bundle(&offer), b"a signed bundlf").unwrap();
    agent.ask(&offer).unwrap();
    machine.run();
    assert!(!machine.bundle(&offer).exists());
    assert_eq!(
        machine.screen().last().unwrap(),
        &format!(
            "<2>tinbox: system {NEW} was asked for, and its bundle is not the bytes its name says: it is taken away, and nothing is installed."
        )
    );

    // Not there at all.
    agent.ask(&offer).unwrap();
    machine.run();
    assert_eq!(
        machine.screen().last().unwrap(),
        &format!(
            "<2>tinbox: system {NEW} was asked for, and its bundle is not there: nothing is installed."
        )
    );

    // A link to something else of the machine's.
    symlink("/etc/hostname", machine.bundle(&offer)).unwrap();
    agent.ask(&offer).unwrap();
    machine.run();

    assert_eq!(machine.told("rauc"), Vec::<String>::new());
    assert_eq!(machine.tried(), None);
    assert!(!machine.request().exists());
    // Nothing was written down, so the agent fetches it again and asks again.
    assert!(!agent.asked());
    assert!(agent.wants(&offer));
}

#[test]
fn a_tried_system_installs_and_leaves_starting_again_to_its_test() {
    let machine = Machine::new("install-tried");
    let offer = machine.fetched(b"a signed bundle");
    machine.agent(OLD, BOOT).ask(&offer).unwrap();
    let output = machine
        .command()
        .env("TINBOX_SYSTEM_RESTART", "no")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.told("rauc").len(), 1);
    assert_eq!(machine.told("systemctl"), Vec::<String>::new());
    // Only in a tried system (box/image/build.sh --trial).
    let drop_in = read(&image::image("test/tinbox-system-install-test.conf"));
    assert_eq!(
        lines(&drop_in),
        ["[Service]", "Environment=TINBOX_SYSTEM_RESTART=no"]
    );
    assert!(read(&image::image("build.sh")).contains(
        "\"$extra/usr/lib/systemd/system/tinbox-system-install.service.d/tinbox-test.conf\""
    ));
}

#[test]
fn root_watches_where_the_agent_asks_and_writes_where_the_agent_reads() {
    // The agent is told the folder its request is watched in.
    let agent = read(&in_tree(AGENT));
    assert!(
        agent.contains(&format!("    --systems {SYSTEMS}\n")),
        "{agent}"
    );
    let watch = settings(&in_tree(PATH_UNIT), "Path");
    assert_eq!(one(&watch, "PathExists"), format!("{SYSTEMS}/{REQUEST}"));
    assert_eq!(one(&watch, "Unit"), "tinbox-system-install.service");
    assert_eq!(
        one(&settings(&in_tree(PATH_UNIT), "Install"), "WantedBy"),
        "multi-user.target"
    );
    let preset = read(&in_tree("/usr/lib/systemd/system-preset/80-tinbox.preset"));
    assert!(lines(&preset).contains(&"enable tinbox-system-install.path"));
    // The service runs only when the watch starts it.
    assert!(settings(&in_tree(SERVICE), "Install").is_empty());
    assert!(!lines(&preset).contains(&"enable tinbox-system-install.service"));

    let service = settings(&in_tree(SERVICE), "Service");
    assert_eq!(one(&service, "Type"), "oneshot");
    assert_eq!(one(&service, "ExecStart"), SCRIPT);
    // It writes down what it tried where the agent reads it, takes the request away, and
    // has no network: RAUC writes the system, as a service of its own.
    let tried_in = Path::new(TRIED).parent().unwrap().to_str().unwrap();
    assert_eq!(
        one(&service, "ReadWritePaths"),
        format!("{tried_in} {SYSTEMS}")
    );
    assert_eq!(one(&service, "ProtectSystem"), "strict");
    assert_eq!(one(&service, "PrivateNetwork"), "yes");
    assert_eq!(one(&service, "UMask"), "0022");
    let script = read(&in_tree(SCRIPT));
    assert!(script.contains(&format!("\nfolder=$root{SYSTEMS}\n")));
    assert!(script.contains(&format!("\ntried=$root{TRIED}\n")));
    assert!(script.contains(&format!("\nrequest=$folder/{REQUEST}\n")));

    // The folders are there at every start: the agent's is the player's, root's is root's
    // and can be read by the player.
    let made = read(&in_tree("/usr/lib/tmpfiles.d/tinbox.conf"));
    let made = lines(&made);
    assert!(made.contains(&format!("d     {SYSTEMS}  0750 tinbox tinbox -   -").as_str()));
    assert!(made.contains(&format!("d     {tried_in}   0755 root   root   -   -").as_str()));
}
