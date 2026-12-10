//! A box left alone: the files under `box/image` that give it the station's network and
//! the right time, and that start it again when all of it hangs or a start cannot go on,
//! held to each other.
//!
//! A box stands at a mast for months with nobody near it. It must take the network it is
//! on without being told anything, play on without one, keep its clock right, and never
//! wait for a person: not for a password, not for a key to be pressed. These files say so
//! in five programs' own words (systemd-networkd, systemd-resolved, chrony, systemd's
//! manager, a shell script), and a name or a number that is one thing in one file and
//! another in the next makes a box that waits. What only a started box can show is the
//! image's start-up test, `box/image/test/startup-test`, which `box/image/try.sh` runs in
//! a virtual machine: there the system is made to hang, and its data partition is taken
//! away.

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
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

use image::{image, in_tree, lines, one, read, settings};
use tinbox_testkit::Scratch;

const ENGINE: &str = "tinbox-engine.service";
const AGENT: &str = "tinbox-agent.service";
/// Asks for the driver of the machine's own watchdog.
const WATCHDOG_DRIVER: &str = "tinbox-watchdog.service";

fn unit(name: &str) -> PathBuf {
    in_tree("/usr/lib/systemd/system").join(name)
}

/// What the box starts by itself and what it leaves off: the lines of its preset.
fn preset() -> Vec<String> {
    let text = read(&in_tree("/usr/lib/systemd/system-preset/80-tinbox.preset"));
    lines(&text).into_iter().map(str::to_owned).collect()
}

fn starts(preset: &[String], unit: &str) -> bool {
    preset.contains(&format!("enable {unit}"))
}

/// The packages the image asks Debian for.
fn packages() -> Vec<String> {
    settings(&image("mkosi.conf"), "Content")["Packages"].clone()
}

/// Every unit a unit of the box's names in its `[Unit]` section: what it comes after,
/// wants or needs.
fn named_by(name: &str) -> Vec<String> {
    settings(&unit(name), "Unit")
        .iter()
        .filter(|(key, _)| matches!(key.as_str(), "After" | "Wants" | "Requires" | "BindsTo"))
        .flat_map(|(_, values)| values.iter())
        .flat_map(|value| value.split_whitespace())
        .map(str::to_owned)
        .collect()
}

/// A time as these files write it.
fn seconds(text: &str) -> u64 {
    let number = |unit: &str| text.strip_suffix(unit).and_then(|n| n.parse::<u64>().ok());
    number("min")
        .map(|minutes| minutes * 60)
        .or_else(|| number("s"))
        .unwrap_or_else(|| panic!("{text} is not a time these tests read"))
}

/// What a file of chrony's says after a word: "1 3" for `makestep 1 3`, nothing for a
/// word that stands alone.
fn told<'a>(said: &[&'a str], word: &str) -> Vec<&'a str> {
    said.iter()
        .filter_map(|line| {
            let rest = line.strip_prefix(word)?;
            (rest.is_empty() || rest.starts_with(' ')).then(|| rest.trim())
        })
        .collect()
}

#[test]
fn every_wired_card_asks_the_stations_network_for_an_address() {
    let network = in_tree("/usr/lib/systemd/network/80-tinbox-wired.network");
    assert_eq!(one(&settings(&network, "Match"), "Type"), "ether");
    let how = settings(&network, "Network");
    assert_eq!(one(&how, "DHCP"), "yes");
    // The router knows the box by its card, and the box keeps its own name.
    let asked = settings(&network, "DHCPv4");
    assert_eq!(one(&asked, "ClientIdentifier"), "mac");
    assert_eq!(one(&asked, "UseHostname"), "no");

    // The service that does this starts with the box.
    assert!(starts(&preset(), "systemd-networkd.service"));
}

#[test]
fn names_are_asked_of_the_name_servers_the_network_gave_and_of_nobody_else() {
    let preset = preset();
    assert!(starts(&preset, "systemd-resolved.service"));
    assert!(
        packages()
            .iter()
            .any(|package| package == "systemd-resolved")
    );

    // Whatever runs on the box finds the resolver where every program looks. The system
    // partition is read-only: what would be made at the first start must be there already.
    assert_eq!(
        fs::read_link(in_tree("/etc/resolv.conf")).unwrap(),
        Path::new("../run/systemd/resolve/stub-resolv.conf")
    );

    let resolver = settings(
        &in_tree("/usr/lib/systemd/resolved.conf.d/50-tinbox.conf"),
        "Resolve",
    );
    // No name servers of the box's own choosing, and no asking around on the wire: not
    // in the resolver, and not on the card.
    assert_eq!(resolver.get("FallbackDNS"), Some(&Vec::new()));
    let card = settings(
        &in_tree("/usr/lib/systemd/network/80-tinbox-wired.network"),
        "Network",
    );
    for on_the_wire in ["LLMNR", "MulticastDNS"] {
        assert_eq!(one(&resolver, on_the_wire), "no");
        assert_eq!(one(&card, on_the_wire), "no");
    }
    // A router that does not pass on signed answers must not cut the box off.
    assert_eq!(one(&resolver, "DNSSEC"), "no");
}

#[test]
fn nothing_waits_for_the_network_or_for_the_right_time() {
    // The network service brings its own waiting along when it is enabled; a line in the
    // preset does not undo that. Masked, it is never started, whoever asks for it.
    assert_eq!(
        fs::read_link(in_tree(
            "/etc/systemd/system/systemd-networkd-wait-online.service"
        ))
        .unwrap(),
        Path::new("/dev/null")
    );
    assert!(
        preset()
            .iter()
            .any(|line| line == "disable chrony-wait.service")
    );

    // The player's own services name neither. The agent comes after the network only so
    // that it is stopped before it; the engine knows no network at all.
    let waits = ["network-online.target", "time-sync.target"];
    for service in [ENGINE, AGENT] {
        let named = named_by(service);
        for wait in waits {
            assert!(
                !named.iter().any(|unit| unit == wait),
                "{service} waits for {wait}"
            );
        }
    }
    assert!(!named_by(ENGINE).iter().any(|unit| unit == "network.target"));
}

#[test]
fn the_clock_is_kept_right_and_never_set_under_what_is_on_air() {
    let text = read(&in_tree("/etc/chrony/chrony.conf"));
    let said = lines(&text);
    assert!(starts(&preset(), "chrony.service"));
    assert!(packages().iter().any(|package| package == "chrony"));
    // Debian's package brings a second service for the same program, with fewer rights
    // and fewer abilities. A system that starts whatever it is not told to leave off
    // starts that one, and the two do not run together.
    assert!(
        preset()
            .iter()
            .any(|line| line == "disable chronyd-restricted.service")
    );

    // Time servers are named, and this file is all chrony reads: nothing a distribution
    // lays beside it changes how a box keeps time.
    assert_eq!(told(&said, "pool").len(), 1);
    for more in ["confdir", "sourcedir", "include"] {
        assert_eq!(told(&said, more), [""; 0], "chrony also reads {more}");
    }

    // Set at once when the box first hears the time and is more than a second off, in the
    // first three answers; after that only made to run faster or slower. The engine takes
    // a clock that was set as a new start and cuts what is on air.
    assert_eq!(told(&said, "makestep"), ["1 3"]);
    // The machine's own clock is kept right for a start without a network.
    assert_eq!(told(&said, "rtcsync"), [""]);

    // What it learns about this machine's clock is kept where the box keeps things, in a
    // folder that is made for chrony's user at every start.
    let [drift] = told(&said, "driftfile")[..] else {
        panic!("one drift file");
    };
    let folder = Path::new(drift).parent().unwrap();
    assert!(folder.starts_with("/var/lib"));
    let made = read(&in_tree("/usr/lib/tmpfiles.d/tinbox-clock.conf"));
    let made: Vec<Vec<&str>> = lines(&made)
        .into_iter()
        .map(|line| line.split_whitespace().collect())
        .collect();
    assert_eq!(
        made,
        [[
            "d",
            folder.to_str().unwrap(),
            "0750",
            "_chrony",
            "_chrony",
            "-",
            "-"
        ]]
    );

    // It has no door to the network: it is asked how the clock stands over its own
    // socket, and it tells nobody the time.
    assert_eq!(told(&said, "cmdport"), ["0"]);
    assert_eq!(told(&said, "allow"), [""; 0]);
}

#[test]
fn the_machines_own_watchdog_starts_the_box_again_when_all_of_it_hangs() {
    let manager = settings(
        &in_tree("/usr/lib/systemd/system.conf.d/50-tinbox.conf"),
        "Manager",
    );
    let hardware = seconds(one(&manager, "RuntimeWatchdogSec"));
    // A program that hangs is its service's business: the engine is started again by
    // systemd well before the machine would be, and the machine stays up.
    let engine = seconds(one(&settings(&unit(ENGINE), "Service"), "WatchdogSec"));
    assert!(
        hardware >= 2 * engine,
        "the machine would be started again ({hardware} s) while the engine alone hung ({engine} s)"
    );
    // And a box whose whole system hangs is silent for no longer than a minute before the
    // machine starts again.
    assert!(hardware <= 60);
    // A restart that never comes to its end is ended by the hardware too.
    assert!(seconds(one(&manager, "RebootWatchdogSec")) <= 300);

    // The driver is asked for by name, once for each kind of watchdog a PC has, and a
    // machine without that kind is no failure (the "-" in front).
    let driver = unit(WATCHDOG_DRIVER);
    let service = settings(&driver, "Service");
    assert_eq!(one(&service, "Type"), "oneshot");
    assert_eq!(
        service["ExecStart"],
        [
            "-/usr/sbin/modprobe iTCO_wdt",
            "-/usr/sbin/modprobe wdat_wdt"
        ]
    );
    assert!(packages().iter().any(|package| package == "kmod"));
    // Early, with the system's first steps, and from the first start on.
    assert_eq!(
        one(&settings(&driver, "Install"), "WantedBy"),
        "sysinit.target"
    );
    assert!(starts(&preset(), WATCHDOG_DRIVER));
}

#[test]
fn a_start_that_cannot_go_on_starts_the_box_again_and_asks_nobody() {
    let instead = in_tree("/usr/lib/systemd/system/emergency.service.d/50-tinbox.conf");
    // What a PC does at this point (it asks for root's password) is taken away first.
    let text = read(&instead);
    let said = lines(&text);
    for taken_away in ["ExecStartPre=", "ExecStart="] {
        assert!(said.contains(&taken_away), "{taken_away} is not emptied");
    }
    let script = one(&settings(&instead, "Service"), "ExecStart").to_owned();
    let script = in_tree(&script);
    assert_ne!(
        fs::metadata(&script).unwrap().permissions().mode() & 0o111,
        0,
        "{} cannot be run",
        script.display()
    );
    let does = read(&script);
    assert!(lines(&does).contains(&"exec systemctl reboot --force"));

    // Nobody could answer anyway: no password is set for root.
    let recipe: BTreeMap<String, Vec<String>> = settings(&image("mkosi.conf"), "Content");
    assert!(!recipe.contains_key("RootPassword"));
}

/// A file that can be run and does `script` (for `sh`).
fn program(path: &Path, script: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn why_a_start_cannot_go_on_is_said_wherever_the_kernel_is_heard() {
    let scratch = Scratch::new("alone-start-again").unwrap();
    let bin = scratch.join("bin");
    program(
        &bin.join("systemctl"),
        "case $1 in\n\
         list-units) printf '%s\\n' 'var.mount loaded failed failed /var' \\\n\
         'systemd-fsck@data.service loaded failed failed File System Check' ;;\n\
         *) printf '%s\\n' \"$*\" >> \"$TEST_NOTES/did\" ;;\n\
         esac",
    );
    program(
        &bin.join("sleep"),
        "printf 'sleep %s\\n' \"$*\" >> \"$TEST_NOTES/did\"",
    );
    let run = |log: &Path| {
        Command::new("sh")
            .arg(in_tree("/usr/lib/tinbox/start-again"))
            .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
            .env("TEST_NOTES", scratch.path())
            .env("TINBOX_KERNEL_LOG", log)
            .output()
            .unwrap()
    };

    // The service is given one console: the serial port of a machine that has one, and
    // then the screen has none of it. The kernel's log is on both. Each line is said
    // there once, as urgent (<2>), which no setting of a console leaves out.
    let log = scratch.join("kmsg");
    let output = run(&log);
    assert!(output.status.success(), "{output:?}");
    assert_eq!(
        read(&log).lines().collect::<Vec<_>>(),
        [
            "<2>tinbox: this start cannot go on. What failed:",
            "<2>tinbox:   var.mount",
            "<2>tinbox:   systemd-fsck@data.service",
            "<2>tinbox: The machine starts again in 30 seconds.",
        ]
    );
    assert_eq!(String::from_utf8_lossy(&output.stdout), "");
    // Then it waits for a person to read that, and starts the machine again without
    // asking each service first.
    assert_eq!(
        read(&scratch.join("did")).lines().collect::<Vec<_>>(),
        ["sleep 30", "reboot --force"]
    );

    // A kernel that takes no lines: it is said where the service can say it.
    let output = run(&scratch.join("no/such/log"));
    assert!(output.status.success(), "{output:?}");
    let said = String::from_utf8_lossy(&output.stdout).into_owned();
    assert!(said.contains("tinbox: this start cannot go on. What failed:\n"));
    assert!(said.contains("tinbox:   var.mount\n"));
    assert!(said.contains("tinbox: The machine starts again in 30 seconds.\n"));
    assert!(!said.contains("<2>"));
}

#[test]
fn the_trial_waits_for_words_that_are_said() {
    let trial = read(&image("try.sh"));
    // The machine that is tried has a network to ask and a watchdog that may act.
    assert!(trial.contains("-nic user,model=virtio-net-pci"));
    assert!(trial.contains("-global ICH9-LPC.noreboot=off"));

    // What the trial looks for on the machine's console is what the test, GRUB and the
    // box's own script say.
    let test = read(&image("test/startup-test"));
    for words in [
        "all of it held",
        "the power may be cut now",
        "== after a power cut",
        "the system hangs now",
        "== after a hang",
    ] {
        assert!(
            trial.contains(words),
            "the trial does not look for: {words}"
        );
        assert!(test.contains(words), "the test does not say: {words}");
    }
    let again = read(&in_tree("/usr/lib/tinbox/start-again"));
    for words in ["this start cannot go on", "The machine starts again"] {
        assert!(
            trial.contains(words),
            "the trial does not look for: {words}"
        );
        assert!(again.contains(words), "start-again does not say: {words}");
    }
    let grub = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    assert!(grub.contains("The machine starts again"));
}
