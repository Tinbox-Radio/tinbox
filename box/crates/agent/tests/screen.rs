//! The box's own screen: `usr/lib/tinbox/console` under `box/image`, which a box shows where
//! a PC asks who logs in, run here against stand-ins for the programs it calls, and its
//! unit held to it.
//!
//! Nobody logs in on a box, so this screen is the only thing a person at the machine has:
//! it must say which box this is and how it stands in words that are true, and making the
//! machine a station's box must go through `tinbox-enrol` with nothing of the code on a
//! command line. The stand-ins write down what they were given. One test waits for real
//! time (a second and a half): the screen looking again by itself.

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
    thread,
    time::Duration,
};

use image::{image, in_tree, lines, one, read, settings};
use tinbox_agent::cli::{self, CliError};
use tinbox_agent::identity::IdentityError;
use tinbox_testkit::Scratch;

const CONSOLE: &str = "/usr/lib/tinbox/console";
const UNIT: &str = "/usr/lib/systemd/system/tinbox-console.service";
const AGENT_UNIT: &str = "/usr/lib/systemd/system/tinbox-agent.service";
const CLOUD: &str = "https://tinbox.example";
const CODE: &str = "BKDFG HJXLN PRSTV";
/// The letters that are in the same place on a QWERTY, an AZERTY and a QWERTZ keyboard.
/// The box does not know which of them is plugged into it.
const SAME_ON_EVERY_KEYBOARD: &str = "bcdefghijklnoprstuvx";
const WHO: &str = "Rack (box_01), a box of station stn_01, at https://tinbox.example";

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

/// The console with stand-ins for every program it calls. Each stand-in says what the
/// test laid down for it (`<name>.says`), and writes down what it was given.
struct Screen {
    scratch: Scratch,
}

impl Screen {
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(name).unwrap();
        let bin = scratch.join("bin");
        program(&bin.join("ip"), "cat \"$TEST_NOTES/ip.says\" 2>/dev/null");
        program(
            &bin.join("chronyc"),
            "cat \"$TEST_NOTES/chronyc.says\" 2>/dev/null",
        );
        // `systemctl is-active --quiet <unit>`: a unit runs when the test listed it.
        // Anything else it is told is written down.
        program(
            &bin.join("systemctl"),
            "if [ \"$1\" = is-active ]; then\n\
             grep -q -x -F \"$3\" \"$TEST_NOTES/running\" 2>/dev/null\n\
             else printf '%s\\n' \"$@\" >> \"$TEST_NOTES/systemctl.words\"; fi",
        );
        // Nothing here waits for a machine to stop.
        program(
            &bin.join("sleep"),
            "printf '%s\\n' \"$@\" >> \"$TEST_NOTES/sleep.words\"",
        );
        program(
            &bin.join("runuser"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/runuser.words\"\n\
             cat \"$TEST_NOTES/who.says\" 2>/dev/null || { echo 'the file is broken'; exit 1; }",
        );
        // Asks for the code as the real one does, and makes the machine a box when it
        // ends well.
        program(
            &bin.join("tinbox-enrol"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/enrol.words\"\n\
             IFS= read -r code\n\
             printf '%s\\n' \"$code\" > \"$TEST_NOTES/enrol.input\"\n\
             [ \"$TEST_ENROL_ENDS\" != 0 ] || : > \"$TINBOX_CONSOLE_ROOT/var/lib/tinbox/agent/identity.json\"\n\
             exit \"$TEST_ENROL_ENDS\"",
        );
        program(
            &bin.join("networkctl"),
            "printf '%s\\n' \"$*\" >> \"$TEST_NOTES/networkctl.words\"",
        );
        fs::create_dir_all(scratch.join("root/var/lib/tinbox/agent")).unwrap();
        fs::create_dir_all(scratch.join("root/usr/lib/tinbox")).unwrap();
        Self { scratch }
    }

    fn lay(&self, name: &str, text: &str) {
        fs::write(self.scratch.join(name), text).unwrap();
    }

    /// The machine is a station's box, and the agent says who.
    fn is_a_box(&self) {
        self.lay("root/var/lib/tinbox/agent/identity.json", "");
        self.lay("who.says", &format!("{WHO}\n"));
    }

    fn command(&self, enrol_ends: &str, every: &str) -> Command {
        let mut command = Command::new("bash");
        command
            .arg(in_tree(CONSOLE))
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.scratch.join("bin").display()),
            )
            .env("TEST_NOTES", self.scratch.path())
            .env("TEST_ENROL_ENDS", enrol_ends)
            .env("TINBOX_CONSOLE_ROOT", self.scratch.join("root"))
            .env("TINBOX_CONSOLE_EVERY", every)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        command
    }

    /// Runs the console with `typed` on its keyboard, until nothing more is typed.
    fn run(&self, typed: &str, enrol_ends: &str) -> Output {
        let mut child = self.command(enrol_ends, "30").spawn().unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(typed.as_bytes())
            .unwrap();
        child.wait_with_output().unwrap()
    }

    fn words(&self, name: &str) -> Option<Vec<String>> {
        fs::read_to_string(self.scratch.join(name))
            .ok()
            .map(|text| text.lines().map(str::to_owned).collect())
    }
}

#[test]
fn a_machine_that_is_nobodys_box_says_so_and_how_it_becomes_one() {
    let screen = Screen::new("screen-nobody");
    let output = screen.run("", "0");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("This machine is not a station's box yet."));
    assert!(shown.contains("in Tinbox, open Settings, then Boxes, and add a box"));
    assert!(shown.contains("The web app shows a code. Press Enter here when you have it."));
    // Nothing that is not known is made up: no address, no time server, nothing running.
    assert!(shown.contains("Network   NO ADDRESS"));
    assert!(shown.contains("the machine's own: no time server has answered yet"));
    assert!(shown.contains("Player    DOES NOT RUN"));
    assert!(shown.contains("Sound     DOES NOT RUN"));
    // A machine that is nobody's box has no line to a cloud to speak of.
    assert!(!shown.contains("Cloud"));
    // And nothing was tried: nobody pressed a key.
    assert_eq!(screen.words("enrol.words"), None);
    assert_eq!(screen.words("runuser.words"), None);
    assert_eq!(screen.words("systemctl.words"), None);
}

#[test]
fn enter_asks_where_tinbox_is_and_lets_tinbox_enrol_ask_for_the_code() {
    let screen = Screen::new("screen-enrol");
    screen.lay("who.says", &format!("{WHO}\n"));
    // Enter, the address, the code (which tinbox-enrol reads), Enter.
    let output = screen.run(&format!("\n{CLOUD}\n{CODE}\n\n"), "0");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("Where is your Tinbox?"));
    assert_eq!(screen.words("enrol.words").unwrap(), [CLOUD]);
    // The code went to tinbox-enrol's own question, and to nothing of the console's.
    assert_eq!(screen.words("enrol.input").unwrap(), [CODE]);
    assert!(!shown.contains(CODE));
    assert!(shown.contains("This machine is now a station's box."));
    // And the screen it shows next says who the box is.
    assert!(shown.contains(&format!("This is {WHO}.")));
}

#[test]
fn a_disk_built_for_one_tinbox_asks_for_no_address() {
    let screen = Screen::new("screen-built-for");
    screen.lay("root/usr/lib/tinbox/cloud", &format!("{CLOUD}\n"));
    let output = screen.run(&format!("\n{CODE}\n\n"), "0");
    assert!(output.status.success(), "{}", said(&output));
    assert!(!said(&output).contains("Where is your Tinbox?"));
    assert_eq!(screen.words("enrol.words").unwrap(), [CLOUD]);
    assert_eq!(screen.words("enrol.input").unwrap(), [CODE]);
}

#[test]
fn an_enrolment_that_did_not_work_says_so_and_the_machine_stays_what_it_was() {
    let screen = Screen::new("screen-refused");
    screen.lay("root/usr/lib/tinbox/cloud", &format!("{CLOUD}\n"));
    let output = screen.run(&format!("\n{CODE}\n\n"), "1");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("That did not work. Nothing has changed."));
    assert!(!shown.contains("is now a station's box"));
    // The screen after it is the one of a machine that is nobody's box.
    assert_eq!(
        shown
            .matches("This machine is not a station's box yet.")
            .count(),
        2
    );

    // An address tinbox-enrol does not take (it ends with 2) is said as that.
    let screen = Screen::new("screen-no-address");
    let output = screen.run("\nftp://somewhere\n\n", "2");
    assert!(said(&output).contains("it must start with https://"));
    assert_eq!(screen.words("enrol.words").unwrap(), ["ftp://somewhere"]);
}

#[test]
fn an_address_may_be_typed_without_its_beginning() {
    // A colon and a slash are on other keys on every keyboard: the less of an address
    // has to be typed, the better. And the screen says how it reads the keyboard.
    let screen = Screen::new("screen-short-address");
    let output = screen.run(&format!("\n  tinbox.example \n{CODE}\n\n"), "0");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("https:// may be left out"), "{shown}");
    assert!(shown.contains("reads the keyboard as a US one"), "{shown}");
    assert_eq!(screen.words("enrol.words").unwrap(), [CLOUD]);
    assert_eq!(screen.words("enrol.input").unwrap(), [CODE]);

    // Nothing typed is no address, and nothing is tried with it.
    let screen = Screen::new("screen-empty-address");
    let output = screen.run("\n\n", "0");
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(screen.words("enrol.words"), None);
}

#[test]
fn a_box_says_who_it_is_and_how_it_stands() {
    let screen = Screen::new("screen-box");
    screen.is_a_box();
    screen.lay(
        "ip.says",
        "enp1s0           UP             192.168.1.23/24 \n",
    );
    screen.lay(
        "chronyc.says",
        "Reference ID    : C0A80101 (192.168.1.1)\nLeap status     : Normal\n",
    );
    screen.lay(
        "running",
        "tinbox-engine.service\ntinbox-sound.service\ntinbox-agent.service\n",
    );
    screen.lay(
        "root/usr/lib/os-release",
        "ID=debian\nIMAGE_VERSION=\"20261210.abc1234\"\n",
    );
    let output = screen.run("", "0");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("Tinbox box, system 20261210.abc1234"));
    assert!(shown.contains(&format!("This is {WHO}.")));
    assert!(shown.contains("Network   192.168.1.23 (enp1s0)"));
    assert!(shown.contains("UTC, kept right by time servers"));
    assert!(shown.contains("Player    runs"));
    assert!(shown.contains("Sound     runs"));
    assert!(shown.contains("Cloud     the box's line to the cloud runs"));
    assert!(!shown.contains("DOES NOT RUN"));

    // An agent that stopped is said in capitals, like a player that did.
    screen.lay("running", "tinbox-engine.service\ntinbox-sound.service\n");
    let shown = said(&screen.run("", "0"));
    assert!(shown.contains("Cloud     THE BOX'S LINE TO THE CLOUD DOES NOT RUN"));

    // A file that says who the box is, and cannot be read: the agent's own words.
    fs::remove_file(screen.scratch.join("who.says")).unwrap();
    let shown = said(&screen.run("", "0"));
    assert!(shown.contains("who it is cannot be read"));
    assert!(shown.contains("the file is broken"));
}

#[test]
fn a_box_becomes_another_only_when_the_word_enrol_is_typed() {
    let screen = Screen::new("screen-enrol-again");
    screen.is_a_box();
    screen.lay("root/usr/lib/tinbox/cloud", &format!("{CLOUD}\n"));
    // Enter alone, or anything else, changes nothing. Nor do the words of before.
    let output = screen.run("\nyes\nreplace\nenrol now\n", "0");
    assert!(output.status.success(), "{}", said(&output));
    assert!(said(&output).contains("type enrol and press Enter"));
    assert_eq!(screen.words("enrol.words"), None);

    // The word in small letters, in capitals (a key that locks them is not seen in a
    // rack), with spaces around it, and as it is also spelled.
    for typed in ["enrol", "ENROL", "  Enrol ", "enroll"] {
        let screen = Screen::new("screen-enrol-word");
        screen.is_a_box();
        screen.lay("root/usr/lib/tinbox/cloud", &format!("{CLOUD}\n"));
        let output = screen.run(&format!("{typed}\n{CODE}\n\n"), "0");
        assert!(output.status.success(), "{}", said(&output));
        assert_eq!(
            screen.words("enrol.words").unwrap(),
            [CLOUD, "--replace"],
            "{typed}"
        );
        assert_eq!(screen.words("enrol.input").unwrap(), [CODE]);
    }
}

#[test]
fn reboot_starts_the_machine_again_in_order_and_nothing_else_typed_does() {
    for is_a_box in [false, true] {
        let screen = Screen::new(if is_a_box {
            "screen-reboot-box"
        } else {
            "screen-reboot"
        });
        screen.lay("root/usr/lib/tinbox/cloud", &format!("{CLOUD}\n"));
        if is_a_box {
            screen.is_a_box();
            // Words that are near it, and the word of before, do nothing.
            let output = screen.run("restart\nreboot now\nboot\n\n", "0");
            assert!(output.status.success(), "{}", said(&output));
            assert_eq!(screen.words("systemctl.words"), None);
        }
        for typed in ["reboot", "REBOOT"] {
            let _ = fs::remove_file(screen.scratch.join("systemctl.words"));
            let output = screen.run(&format!("{typed}\n"), "0");
            assert!(output.status.success(), "{}", said(&output));
            assert!(said(&output).contains("The machine starts again now."));
            // In order: systemd is asked, and every service is told to stop.
            assert_eq!(screen.words("systemctl.words").unwrap(), ["reboot"]);
            assert_eq!(screen.words("enrol.words"), None);
        }
    }
}

#[test]
fn every_word_the_screen_asks_for_is_typed_alike_on_every_keyboard() {
    // An AZERTY keyboard has A, Q, Z, W and M elsewhere, a QWERTZ one Y and Z, and the box
    // reads every keyboard as a US one. A word with one of those letters comes out as
    // another word.
    for is_a_box in [false, true] {
        let screen = Screen::new(if is_a_box {
            "screen-asked-box"
        } else {
            "screen-asked"
        });
        if is_a_box {
            screen.is_a_box();
        }
        let shown = said(&screen.run("", "0"));
        let asked: Vec<&str> = shown
            .split("type ")
            .skip(1)
            .filter_map(|rest| rest.split_whitespace().next())
            .collect();
        assert!(asked.contains(&"reboot"), "{shown}");
        assert_eq!(asked.contains(&"enrol"), is_a_box, "{shown}");
        for word in asked {
            assert!(
                word.chars()
                    .all(|letter| SAME_ON_EVERY_KEYBOARD.contains(letter)),
                "{word} is not the same on every keyboard"
            );
        }
    }
    // The code's letters are the cloud's to choose (apps/api/src/box-auth.ts), from the same
    // letters: the one these tests type is spelled as a code is.
    assert!(CODE.chars().all(
        |letter| letter == ' ' || SAME_ON_EVERY_KEYBOARD.contains(letter.to_ascii_lowercase())
    ));
}

#[test]
fn the_screen_looks_again_by_itself() {
    let screen = Screen::new("screen-again");
    // Real time: it looks every second, and the keyboard is there for a second and a half.
    let mut child = screen.command("0", "1").spawn().unwrap();
    let keyboard = child.stdin.take().unwrap();
    thread::sleep(Duration::from_millis(1500));
    // Between the two looks the network gave an address.
    drop(keyboard);
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success(), "{}", said(&output));
    let looks = said(&output).matches("Tinbox box").count();
    assert!(
        (2..=3).contains(&looks),
        "{looks} looks:\n{}",
        said(&output)
    );
}

#[test]
fn the_console_asks_the_agent_for_what_the_agent_takes() {
    let screen = Screen::new("screen-words");
    screen.is_a_box();
    screen.run("", "0");
    let words = screen.words("runuser.words").unwrap();
    // As the player's user, the program the agent's unit runs, on the folder it keeps who
    // the box is in.
    let agent_unit = settings(&in_tree(AGENT_UNIT), "Service");
    let user = one(&agent_unit, "User");
    let command = one(&agent_unit, "ExecStart");
    let program = command.split_whitespace().next().unwrap();
    let waits_for = settings(&in_tree(AGENT_UNIT), "Unit");
    let identity = one(&waits_for, "ConditionPathExists");
    let data = Path::new(identity).parent().unwrap().to_str().unwrap();
    assert_eq!(words[..4], ["-u", user, "--", program]);
    assert_eq!(words[4..], ["who", "--data", data]);
    // The console looks for the same file as the agent's unit does.
    let script = read(&in_tree(CONSOLE));
    assert!(script.contains(&format!("data={data}\n")));
    assert!(script.contains("\"$root$data/identity.json\""));

    // And the agent itself takes those words: on a folder without a box in it, it says
    // that this is no box, not that it does not understand.
    let scratch = Scratch::new("screen-words-agent").unwrap();
    let mut asked: Vec<String> = words[4..].to_vec();
    asked[2] = scratch.path().to_str().unwrap().to_owned();
    let mut out = Vec::new();
    let result = cli::run(asked, &mut "".as_bytes(), &mut out);
    assert!(
        matches!(
            result,
            Err(CliError::Identity(IdentityError::NotEnrolled(_)))
        ),
        "{result:?}"
    );
}

#[test]
fn the_screen_is_where_a_pc_asks_who_logs_in_and_the_keyboard_takes_nothing_off_the_air() {
    let unit = settings(&in_tree(UNIT), "Service");
    let script = in_tree(one(&unit, "ExecStart"));
    assert_eq!(script, in_tree(CONSOLE));
    assert_ne!(
        fs::metadata(&script).unwrap().permissions().mode() & 0o111,
        0
    );
    // On the machine's first screen, with its keyboard, and always there.
    assert_eq!(one(&unit, "TTYPath"), "/dev/tty1");
    assert_eq!(one(&unit, "StandardInput"), "tty");
    // What is asked and what went wrong are said on the screen, whichever way a program
    // says them: tinbox-enrol asks for the code on standard error, and the agent says
    // there why a code was not taken.
    assert_eq!(one(&unit, "StandardOutput"), "tty");
    assert_eq!(one(&unit, "StandardError"), "tty");
    assert_eq!(one(&unit, "Restart"), "always");
    // As root (no User=): tinbox-enrol must be root.
    assert!(!unit.contains_key("User"));
    assert_eq!(
        one(&settings(&in_tree(UNIT), "Install"), "WantedBy"),
        "multi-user.target"
    );
    let preset = read(&in_tree("/usr/lib/systemd/system-preset/80-tinbox.preset"));
    let preset = lines(&preset);
    assert!(preset.contains(&"enable tinbox-console.service"));

    // Nothing else is on that screen, and no screen asks who logs in: the prompt is left
    // off, and none is started on a screen a person switches to. (A link that masks the
    // prompt on the first screen alone does not last: `systemctl preset-all`, which mkosi
    // runs over the image, ends badly on it while the prompt is to start, and takes the
    // link away when it is not.)
    assert!(preset.contains(&"disable getty@.service"));
    assert!(
        fs::symlink_metadata(in_tree("/etc/systemd/system/getty@tty1.service")).is_err(),
        "a mask that the build takes away again"
    );
    let logind = settings(
        &in_tree("/usr/lib/systemd/logind.conf.d/50-tinbox.conf"),
        "Login",
    );
    assert_eq!(one(&logind, "NAutoVTs"), "0");
    assert_eq!(one(&logind, "ReserveVT"), "0");

    // The three keys that start a PC again start nothing, once or seven times in a row.
    // The mask lasts only while the preset does not put the name back as another name
    // for starting again.
    assert_eq!(
        fs::read_link(in_tree("/etc/systemd/system/ctrl-alt-del.target")).unwrap(),
        Path::new("/dev/null")
    );
    assert!(preset.contains(&"disable reboot.target"));
    let manager = settings(
        &in_tree("/usr/lib/systemd/system.conf.d/50-tinbox.conf"),
        "Manager",
    );
    assert_eq!(one(&manager, "CtrlAltDelBurstAction"), "none");
}

#[test]
fn the_screen_is_kept_for_what_the_box_says() {
    // Once the system runs the kernel says warnings and worse on a console, and no more:
    // a line for every cable and every service would go across the box's screen.
    let text = read(&in_tree("/usr/lib/sysctl.d/90-tinbox-screen.conf"));
    let said = lines(&text);
    let [setting] = said[..] else {
        panic!("one setting, not {said:?}");
    };
    let numbers: Vec<u32> = setting
        .strip_prefix("kernel.printk = ")
        .unwrap()
        .split_whitespace()
        .map(|number| number.parse().unwrap())
        .collect();
    // Shown: what is below the first number (4 is a warning). The other three are the
    // kernel's own.
    assert_eq!(numbers, [5, 4, 1, 7]);

    // And it keeps no record of who did what as which user: without a program that reads
    // them (a box has none) it would say each on the console, and warn of those it left out.
    let start = read(&in_tree("/usr/lib/tinbox/boot/start.cfg"));
    let told: Vec<&str> = lines(&start)[0].split_whitespace().collect();
    assert!(told.contains(&"audit=0"), "{told:?}");

    // What must be read on that screen all the same is said as more urgent than that:
    // why a start cannot go on, and everything the trial waits for.
    for (file, says) in [
        (in_tree("/usr/lib/tinbox/start-again"), "printf '<2>%s\\n'"),
        (
            image("test/startup-test"),
            "printf '<2>tinbox-startup-test: %s\\n'",
        ),
    ] {
        let text = read(&file);
        let urgency: u32 = text
            .split_once(says.split_once('2').unwrap().0)
            .and_then(|(_, rest)| rest.chars().next())
            .and_then(|digit| digit.to_digit(10))
            .unwrap_or_else(|| panic!("{} does not say: {says}", file.display()));
        assert!(urgency < numbers[0], "{}", file.display());
    }
}

/// Where the fixed address is kept, and where the network service reads it.
const FIXED: &str = "root/var/lib/tinbox/network/10-tinbox-fixed.network";
const IN_USE: &str = "root/run/systemd/network/10-tinbox-fixed.network";
const FIXED_UNIT: &str = "/usr/lib/systemd/system/tinbox-network-fixed.service";

/// What a fixed address is to the network service.
fn network(address: &str, way_out: &str, names: &str) -> String {
    format!(
        "# Typed at the box's own screen (usr/lib/tinbox/console): goes before 80-tinbox-wired.network.\n\
         [Match]\nType=ether\n\n[Network]\nAddress={address}\nGateway={way_out}\nDNS={names}\n\
         LLMNR=no\nMulticastDNS=no\n"
    )
}

#[test]
fn a_fixed_address_is_typed_as_numbers_and_kept() {
    for is_a_box in [false, true] {
        let screen = Screen::new(if is_a_box {
            "screen-fixed-box"
        } else {
            "screen-fixed"
        });
        if is_a_box {
            screen.is_a_box();
        }
        let shown = said(&screen.run("", "0"));
        assert!(
            shown.contains("On a network that gives no addresses, type fixed and press Enter.")
        );

        // Typed with spaces, as the screen asks; what is not numbers is asked again.
        let output = screen.run(
            "FIXED\n192 168 1 20\n192 168 1 20 24\n192 168 1 300\n192 168 1 1\n10 0 0 53\n\n",
            "0",
        );
        assert!(output.status.success(), "{}", said(&output));
        let shown = said(&output);
        assert_eq!(
            shown
                .matches(
                    "That is not what was asked: numbers of 0 to 255 with spaces between them."
                )
                .count(),
            2,
            "{shown}"
        );
        assert!(shown.contains(
            "The box is 192.168.1.20/24 from now on, also after a start; its way out is 192.168.1.1."
        ));
        let kept = network("192.168.1.20/24", "192.168.1.1", "10.0.0.53");
        assert_eq!(
            fs::read_to_string(screen.scratch.join(FIXED)).unwrap(),
            kept
        );
        assert_eq!(
            fs::read_to_string(screen.scratch.join(IN_USE)).unwrap(),
            kept
        );
        assert_eq!(screen.words("networkctl.words").unwrap(), ["reload"]);
        // Nothing else was started: not an enrolment on a machine that is nobody's box.
        assert_eq!(screen.words("enrol.words"), None);
        assert_eq!(screen.words("systemctl.words"), None);

        // From then on the screen says so, and how to go back.
        let shown = said(&screen.run("", "0"));
        assert!(
            shown.contains("a fixed address, typed at this screen"),
            "{shown}"
        );
        assert!(shown.contains(
            "The address is fixed: to ask the network for one, type dhcp and press Enter."
        ));
        assert!(!shown.contains("type fixed"));

        let output = screen.run("dhcp\n\n", "0");
        assert!(said(&output).contains("The box asks the network for an address again."));
        assert!(!screen.scratch.join(FIXED).exists());
        assert!(!screen.scratch.join(IN_USE).exists());
        assert_eq!(
            screen.words("networkctl.words").unwrap(),
            ["reload", "reload"]
        );
    }
}

#[test]
fn a_fixed_address_may_be_typed_with_any_signs_and_names_are_asked_of_the_way_out() {
    let screen = Screen::new("screen-fixed-signs");
    // Dots and a slash where the keyboard has them, leading noughts, and only Enter for who
    // answers names.
    let output = screen.run("fixed\n10.0.07.5/16\n10-0-0-1\n\n\n", "0");
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        fs::read_to_string(screen.scratch.join(FIXED)).unwrap(),
        network("10.0.7.5/16", "10.0.0.1", "10.0.0.1")
    );
}

#[test]
fn a_fixed_address_that_cannot_work_changes_nothing() {
    let screen = Screen::new("screen-fixed-not");
    // Its own way out.
    let output = screen.run("fixed\n192 168 1 20 24\n192 168 1 20\n\n", "0");
    assert!(said(&output).contains("The way out cannot be the box itself. Nothing has changed."));
    // A network's length of none, or past 32, is asked again; nobody answers in the end.
    let output = screen.run("fixed\n192 168 1 20 0\n192 168 1 20 33\n", "0");
    assert!(output.status.success(), "{}", said(&output));
    assert!(!screen.scratch.join(FIXED).exists());
    assert_eq!(screen.words("networkctl.words"), None);
    // Going back when nothing is fixed does nothing.
    screen.run("dhcp\n", "0");
    assert_eq!(screen.words("networkctl.words"), None);
}

#[test]
fn a_fixed_address_is_laid_where_the_network_service_reads_it_at_every_start() {
    let console = read(&in_tree(CONSOLE));
    let kept = FIXED.trim_start_matches("root");
    let in_use = IN_USE.trim_start_matches("root");
    assert!(console.contains(&format!("\nfixed={kept}\n")));
    assert!(console.contains(&format!("\nin_use={in_use}\n")));
    let unit = settings(&in_tree(FIXED_UNIT), "Unit");
    assert_eq!(one(&unit, "ConditionPathExists"), kept);
    assert_eq!(one(&unit, "RequiresMountsFor"), "/var/lib/tinbox");
    assert!(
        one(&unit, "Before")
            .split_whitespace()
            .any(|unit| unit == "systemd-networkd.service")
    );
    // Started early, so not after what every other service waits for.
    assert_eq!(one(&unit, "DefaultDependencies"), "no");
    let service = settings(&in_tree(FIXED_UNIT), "Service");
    assert_eq!(
        one(&service, "ExecStart"),
        format!("/usr/bin/install -D -m 0644 {kept} {in_use}")
    );
    let preset = read(&in_tree("/usr/lib/systemd/system-preset/80-tinbox.preset"));
    assert!(lines(&preset).contains(&"enable tinbox-network-fixed.service"));
    // The network service takes the first file that matches a card, by name: the fixed
    // one goes before the one that asks the network, and both match every wired card.
    let wired = "/usr/lib/systemd/network/80-tinbox-wired.network";
    let file = |path: &str| {
        Path::new(path)
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned()
    };
    assert!(file(in_use) < file(wired));
    assert_eq!(one(&settings(&in_tree(wired), "Match"), "Type"), "ether");
}
