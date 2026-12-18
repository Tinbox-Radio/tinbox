//! The box as a system: the files under `box/image/mkosi.extra` that make the engine, the
//! agent and the sound server services of a Debian box, held to the two programs they run
//! and to each other.
//!
//! A unit that asks a program for something it does not take, names a folder nothing
//! makes, or lets a service write where it should not, fails here and not at a station.
//! systemd's own check reads the units too (`systemd-analyze`, on machines that have it;
//! CI's must). What only a started box can show (that the services come up under these
//! rules and that sound gets through) is the image's start-up test,
//! `box/image/test/startup-test`.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

use std::{
    collections::BTreeSet,
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use tinbox_agent::{
    cli::{Folders, parse_keep},
    identity::IDENTITY_FILE,
};
use tinbox_engine::{
    cli::parse_run,
    live::{Live, Sink},
    timing::{CHANNELS, SAMPLE_RATE},
};
use tinbox_testkit::Scratch;

/// What the image is given on top of Debian: its root, as the box sees it.
const TREE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image/mkosi.extra");

const ENGINE: &str = "tinbox-engine.service";
const AGENT: &str = "tinbox-agent.service";
/// The sound server (`PipeWire`), the socket it is found at, and its session (`WirePlumber`).
const SOUND: &str = "tinbox-sound.service";
const SOUND_SOCKET: &str = "tinbox-sound.socket";
const SESSION: &str = "tinbox-sound-session.service";
/// Asks for the driver of the machine's own watchdog (held to its rules in `alone.rs`).
const WATCHDOG_DRIVER: &str = "tinbox-watchdog.service";
/// The box's own screen, in place of a prompt to log in (held to its rules in `screen.rs`).
const SCREEN: &str = "tinbox-console.service";
/// The two that judge a new system (`new_system.rs` holds them to their rules).
const NEW_SYSTEM: [&str; 2] = ["tinbox-system-trial.service", "tinbox-system-back.service"];
/// Lays a fixed address typed at the box where the network service reads it (held to the
/// screen in `screen.rs`).
const NETWORK_FIXED: &str = "tinbox-network-fixed.service";
/// A machine on Google Cloud takes the web app's code from its metadata (held to its rules
/// in `enrol_google.rs`).
const ENROL_GOOGLE: &str = "tinbox-enrol-google.service";
/// And it is listened to from afar (held to its rules in `listen.rs`).
const LISTEN: &str = "tinbox-listen.service";
/// Root's watch for the agent's request for a new system, and what it starts
/// (`system_install.rs` holds them to their rules).
const INSTALL: [&str; 2] = [
    "tinbox-system-install.path",
    "tinbox-system-install.service",
];

/// Everything the player keeps is under this folder, on the box's data partition.
/// The way in from afar: the tunnel's key, and what the agent writes down put in place
/// (`access.rs`).
const ACCESS: [&str; 3] = [
    "tinbox-access-key.service",
    "tinbox-access.service",
    "tinbox-access.path",
];
const HOME: &str = "/var/lib/tinbox";
/// The user both services run as.
const USER: &str = "tinbox";

fn in_tree(path: &str) -> PathBuf {
    Path::new(TREE).join(path)
}

fn read(path: &str) -> String {
    fs::read_to_string(in_tree(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// A file of `box/image` that is not laid into the system: the trial and its test.
fn read_image(path: &str) -> String {
    let file = Path::new(TREE).join("..").join(path);
    fs::read_to_string(&file).unwrap_or_else(|e| panic!("{}: {e}", file.display()))
}

/// A unit file: every `Key=value` with its section, in the file's order. A line that ends
/// in a backslash goes on on the next one.
struct Unit {
    name: &'static str,
    lines: Vec<(String, String, String)>,
}

impl Unit {
    fn read(name: &'static str) -> Self {
        let text = read(&format!("usr/lib/systemd/system/{name}"));
        let mut lines = Vec::new();
        let mut section = String::new();
        let mut open: Option<String> = None;
        for line in text.lines() {
            let line = line.trim();
            let whole = match open.take() {
                Some(begun) => format!("{begun} {line}"),
                None if line.is_empty() || line.starts_with('#') || line.starts_with(';') => {
                    continue;
                }
                None => line.to_owned(),
            };
            if let Some(more) = whole.strip_suffix('\\') {
                open = Some(more.trim_end().to_owned());
            } else if let Some(name) = whole.strip_prefix('[') {
                name.trim_end_matches(']').clone_into(&mut section);
            } else {
                let (key, value) = whole
                    .split_once('=')
                    .unwrap_or_else(|| panic!("{name}: not a setting: {whole}"));
                lines.push((section.clone(), key.to_owned(), value.to_owned()));
            }
        }
        assert!(open.is_none(), "{name} ends in the middle of a line");
        Self { name, lines }
    }

    /// Every value given for a key, in order.
    fn all(&self, section: &str, key: &str) -> Vec<&str> {
        self.lines
            .iter()
            .filter(|(in_section, name, _)| in_section == section && name == key)
            .map(|(_, _, value)| value.as_str())
            .collect()
    }

    /// The value of a key that is given once.
    fn one(&self, section: &str, key: &str) -> &str {
        match self.all(section, key)[..] {
            [value] => value,
            ref other => panic!("{}: {key} in [{section}] is {other:?}", self.name),
        }
    }

    /// The words of every value of a key: a list such as `ReadWritePaths`.
    fn words(&self, section: &str, key: &str) -> Vec<&str> {
        self.all(section, key)
            .into_iter()
            .flat_map(str::split_whitespace)
            .collect()
    }

    fn has(&self, section: &str, key: &str) -> bool {
        !self.all(section, key).is_empty()
    }

    /// The program the service runs, and the words it is given.
    fn command(&self) -> (String, Vec<String>) {
        let line = self.one("Service", "ExecStart");
        // Words as the programs get them. The one thing of systemd's own that these
        // lines use is a pair of double quotes around words that are one; a test that
        // split anything else differently from systemd would prove nothing.
        assert!(
            !line.contains(['\'', '$', '%', ';', '\\']),
            "{}: {line}",
            self.name
        );
        let mut words = vec![String::new()];
        let mut quoted = false;
        for sign in line.chars() {
            match sign {
                '"' => quoted = !quoted,
                sign if sign.is_whitespace() && !quoted => words.push(String::new()),
                sign => words.last_mut().unwrap().push(sign),
            }
        }
        assert!(!quoted, "{}: a quote is left open: {line}", self.name);
        words.retain(|word| !word.is_empty());
        let program = words.remove(0);
        (program, words)
    }

    /// What a service is told in its environment under `name`.
    fn told(&self, name: &str) -> Option<&str> {
        self.all("Service", "Environment")
            .into_iter()
            .find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
    }
}

/// What the engine's unit asks of the engine.
fn engine_asks(unit: &Unit) -> Live {
    let (program, words) = unit.command();
    assert_eq!(program, "/usr/lib/tinbox/tinbox-engine");
    assert_eq!(words[0], "run");
    parse_run(words[1..].to_vec()).unwrap_or_else(|e| panic!("{}: {e}", unit.name))
}

/// What the agent's unit asks of the agent.
fn agent_asks(unit: &Unit) -> Folders {
    let (program, words) = unit.command();
    assert_eq!(program, "/usr/lib/tinbox/tinbox-agent");
    assert_eq!(words[0], "run");
    parse_keep(words[1..].to_vec()).unwrap_or_else(|e| panic!("{}: {e}", unit.name))
}

/// Paths as a unit lists them, without the `-` that lets a missing one pass.
fn paths<'a>(unit: &'a Unit, key: &str) -> BTreeSet<&'a Path> {
    unit.words("Service", key)
        .into_iter()
        .map(|path| Path::new(path.trim_start_matches('-')))
        .collect()
}

/// A time as these units write it.
fn seconds(text: &str) -> u64 {
    let number = |unit: &str| text.strip_suffix(unit).and_then(|n| n.parse::<u64>().ok());
    number("min")
        .map(|minutes| minutes * 60)
        .or_else(|| number("s"))
        .unwrap_or_else(|| panic!("{text} is not a time these tests read"))
}

#[test]
fn the_units_ask_the_two_programs_for_what_they_take_on_the_same_folders() {
    let live = engine_asks(&Unit::read(ENGINE));
    let folders = agent_asks(&Unit::read(AGENT));

    // What the agent writes is what the engine plays, and what the engine writes down is
    // what the agent reports.
    assert_eq!(live.state, folders.state);
    assert_eq!(live.media, folders.media);
    assert!(live.journal.is_some());
    assert_eq!(live.journal, folders.journal);

    // Five folders, each the player's own, none inside another: the fifth is where a new
    // system is fetched to.
    let own = [
        &folders.data,
        &folders.state,
        &folders.media,
        live.journal.as_ref().unwrap(),
        folders.systems.as_ref().unwrap(),
    ];
    for (n, folder) in own.iter().enumerate() {
        assert_eq!(folder.parent(), Some(Path::new(HOME)), "{folder:?}");
        assert!(!own[..n].contains(folder), "{folder:?} is named twice");
    }

    // The engine runs until it is stopped, and plays into the sound server: `pw-cat`
    // is handed the engine's samples on its standard input (the last word, `-`), told
    // that they are samples and nothing else (`--raw`: without it Debian 13's `pw-cat`
    // looks for a file's header and refuses them), in the one form the engine makes.
    assert_eq!(live.run_for_ns, None);
    let Sink::Command(output) = &live.sink else {
        panic!("the engine's unit plays to nobody: {:?}", live.sink);
    };
    let output: Vec<&str> = output.split_whitespace().collect();
    assert_eq!(output[..2], ["pw-cat", "--playback"], "{output:?}");
    assert_eq!(output.last(), Some(&"-"), "{output:?}");
    for word in [
        "--raw".to_owned(),
        "--format=f32".to_owned(),
        format!("--rate={SAMPLE_RATE}"),
        format!("--channels={CHANNELS}"),
    ] {
        assert!(
            output.contains(&word.as_str()),
            "{word} is not in {output:?}"
        );
    }
    // The agent keeps free what it keeps free by itself.
    assert_eq!(folders.reserve_bytes, None);
}

#[test]
fn the_folders_are_made_at_every_start_for_the_user_the_services_run_as() {
    let (engine, agent) = (Unit::read(ENGINE), Unit::read(AGENT));
    let folders = agent_asks(&agent);

    // The user exists before anything runs as it.
    let users = read("usr/lib/sysusers.d/tinbox.conf");
    let made: Vec<&str> = users
        .lines()
        .filter(|line| !line.starts_with('#') && !line.trim().is_empty())
        .collect();
    assert_eq!(made.len(), 1, "{users}");
    let fields: Vec<&str> = made[0].split_whitespace().collect();
    assert_eq!(fields[..3], ["u", USER, "-"], "{users}");
    for unit in [&engine, &agent] {
        assert_eq!(unit.one("Service", "User"), USER);
        assert_eq!(unit.one("Service", "Group"), USER);
        // And the disk the folders are on is there.
        assert_eq!(unit.one("Unit", "RequiresMountsFor"), HOME);
    }

    // Each folder: a directory, the player's, closed to everybody else.
    let folders_made: Vec<Vec<String>> = read("usr/lib/tmpfiles.d/tinbox.conf")
        .lines()
        .filter(|line| !line.starts_with('#') && !line.trim().is_empty())
        .map(|line| line.split_whitespace().map(str::to_owned).collect())
        .collect();
    let made = |path: &Path| -> &[String] {
        folders_made
            .iter()
            .find(|fields| Path::new(&fields[1]) == path)
            .unwrap_or_else(|| panic!("nothing makes {}", path.display()))
    };
    assert_eq!(
        made(Path::new(HOME))[..5],
        ["d", HOME, "0755", "root", "root"]
    );
    for folder in [
        &folders.state,
        &folders.media,
        &folders.journal.unwrap(),
        &folders.systems.unwrap(),
    ] {
        let fields = made(folder);
        assert_eq!(fields[0], "d");
        assert_eq!(fields[2..5], ["0750", USER, USER], "{folder:?}");
    }
    // Who the box is, with its key: the player's alone.
    assert_eq!(made(&folders.data)[2..5], ["0700", USER, USER]);
    // How the box is reached: the agent writes, root reads. The tunnel's key is root's,
    // with its public half for the agent to read; the box's SSH host key is root's alone.
    let access = folders.access.unwrap();
    assert_eq!(
        made(access.folder())[..5],
        ["d", "/var/lib/tinbox/access", "0750", USER, USER]
    );
    let tunnel = access.key_path().parent().unwrap();
    assert_eq!(made(tunnel)[2..5], ["0755", "root", "root"]);
    assert_eq!(
        made(Path::new("/var/lib/tinbox/ssh"))[..5],
        ["d", "/var/lib/tinbox/ssh", "0700", "root", "root"]
    );
    // What RAUC notes about the systems it wrote is root's alone (`new_system.rs` holds
    // the folder to RAUC's settings).
    assert_eq!(
        made(Path::new("/var/lib/rauc"))[..5],
        ["d", "/var/lib/rauc", "0700", "root", "root"]
    );
    // Nothing is made that no program uses: these six, where the sound server's socket
    // is (`the_engine_finds_the_sound_server_where_it_listens`), where the box's name
    // for itself is kept (`tests/disk.rs`), which is root's and not the player's, and
    // RAUC's, and the three of the way in from afar.
    assert_eq!(folders_made.len(), 12);
}

#[test]
fn each_service_writes_where_it_must_and_nowhere_else() {
    let (engine, agent) = (Unit::read(ENGINE), Unit::read(AGENT));
    let folders = agent_asks(&agent);
    let journal = folders.journal.as_deref().unwrap();

    for unit in [&engine, &agent] {
        // Everything is read-only but what is listed.
        assert_eq!(unit.one("Service", "ProtectSystem"), "strict");
        assert_eq!(unit.one("Service", "NoNewPrivileges"), "yes");
        assert_eq!(unit.one("Service", "CapabilityBoundingSet"), "");
    }

    // The engine writes its journal. The agent's folder, with the box's key, it cannot
    // even see, and it has no network at all.
    assert_eq!(paths(&engine, "ReadWritePaths"), BTreeSet::from([journal]));
    assert_eq!(
        paths(&engine, "InaccessiblePaths"),
        BTreeSet::from([folders.data.as_path()])
    );
    assert_eq!(engine.one("Service", "PrivateNetwork"), "yes");
    assert_eq!(engine.one("Service", "RestrictAddressFamilies"), "AF_UNIX");

    // The agent writes what the engine plays from, its own folder and the one for a new
    // system, and where it says how the box is reached; the engine's journal and the
    // tunnel's key it only reads. It keeps the network: that is its work.
    let access = folders.access.as_ref().unwrap();
    assert_eq!(
        paths(&agent, "ReadWritePaths"),
        BTreeSet::from([
            folders.data.as_path(),
            folders.state.as_path(),
            folders.media.as_path(),
            folders.systems.as_deref().unwrap(),
            access.folder(),
        ])
    );
    assert!(!agent.has("Service", "PrivateNetwork"));
    assert!(!agent.has("Service", "InaccessiblePaths"));
    // It reads how the machine is doing from /proc, which `ProcSubset=pid` would hide.
    assert!(!agent.has("Service", "ProcSubset"));
}

#[test]
fn the_agent_starts_once_the_machine_is_a_stations_box_and_the_engine_waits_for_nothing() {
    let (engine, agent) = (Unit::read(ENGINE), Unit::read(AGENT));
    let folders = agent_asks(&agent);

    // Every box can be listened to from afar, with the script the image holds.
    assert_eq!(
        folders.live_sound.as_deref(),
        Some("/usr/lib/tinbox/live-sound")
    );
    assert!(in_tree("usr/lib/tinbox/live-sound").is_file());

    // The file enrolling writes is the file the agent's start asks for.
    assert_eq!(
        Path::new(agent.one("Unit", "ConditionPathExists")),
        folders.data.join(IDENTITY_FILE)
    );
    // A line that is down is the agent's to wait out: it does not wait to be started.
    assert_eq!(agent.one("Unit", "After"), "network.target");
    for key in ["Wants", "Requires", "BindsTo", "PartOf"] {
        assert!(!agent.has("Unit", key), "the agent's unit has {key}");
    }

    // The engine plays what the box holds: no network, no agent, no clock set, nothing
    // that could be late or missing stands before its start. The sound server is started
    // before it and asked for with it, and that is all: an engine without it keeps time.
    for key in ["Requires", "BindsTo", "PartOf", "ConditionPathExists"] {
        assert!(!engine.has("Unit", key), "the engine's unit has {key}");
    }
    assert_eq!(engine.words("Unit", "Wants"), [SOUND]);
    assert_eq!(engine.words("Unit", "After"), [SOUND, SESSION]);
}

#[test]
fn a_service_that_ends_or_goes_quiet_is_started_again_and_never_given_up_on() {
    let (engine, agent) = (Unit::read(ENGINE), Unit::read(AGENT));
    for unit in [&engine, &agent] {
        assert_eq!(unit.one("Service", "Restart"), "always");
        // systemd's own limit (five starts in ten seconds, then never again) is off.
        assert_eq!(unit.one("Unit", "StartLimitIntervalSec"), "0");
        // Both programs say when they have started and that they are still going.
        assert_eq!(unit.one("Service", "Type"), "notify");
        assert_eq!(unit.one("Service", "NotifyAccess"), "main");
        assert_eq!(unit.one("Install", "WantedBy"), "multi-user.target");
        // Stopping is waited for longer than the program takes, and not for ever.
        let stop = seconds(unit.one("Service", "TimeoutStopSec"));
        assert!((5..=60).contains(&stop), "{}: {stop} s", unit.name);
    }

    // Dead air is counted in seconds: the engine is back within one, and an engine that
    // went quiet is found within fifteen. Its stop is waited for longer than the five
    // seconds the engine itself gives its output to let go.
    assert_eq!(engine.one("Service", "RestartSec"), "200ms");
    assert!(seconds(engine.one("Service", "WatchdogSec")) <= 15);
    assert!(seconds(engine.one("Service", "TimeoutStopSec")) > 5);
    // The agent is not in the sound's way: minutes will do.
    assert!(seconds(agent.one("Service", "WatchdogSec")) <= 300);

    // The engine goes before the agent in everything: time on the processor, and memory
    // when it runs out. Both have a ceiling, so that a leak ends a service, not the box.
    let number = |unit: &Unit, key: &str| unit.one("Service", key).parse::<i32>().unwrap();
    assert!(number(&engine, "Nice") < 0 && number(&agent, "Nice") > 0);
    assert!(number(&engine, "OOMScoreAdjust") < 0 && number(&agent, "OOMScoreAdjust") > 0);
    for unit in [&engine, &agent] {
        assert!(unit.has("Service", "MemoryMax"));
    }

    // A box runs all of it from its first start.
    let preset = read("usr/lib/systemd/system-preset/80-tinbox.preset");
    let enabled: Vec<&str> = preset
        .lines()
        .filter_map(|line| line.strip_prefix("enable "))
        .collect();
    let (players, systems): (Vec<&str>, Vec<&str>) = enabled.iter().partition(|unit| {
        ![WATCHDOG_DRIVER, SCREEN, NETWORK_FIXED, ENROL_GOOGLE, LISTEN].contains(unit)
            && !NEW_SYSTEM.contains(unit)
            && !INSTALL.contains(unit)
            && !ACCESS.contains(unit)
            && unit.starts_with("tinbox-")
    });
    assert_eq!(players, [SOUND_SOCKET, SOUND, SESSION, ENGINE, AGENT]);
    // And with it what a box left alone needs from the system: a network, names, the
    // right time (with a fixed address typed at the box, `screen.rs`), the machine's own watchdog (`alone.rs` holds those to their rules), the
    // two that judge a new system (`new_system.rs`), root's watch for a new system the
    // agent asks for (`system_install.rs`), a screen that says how the box stands
    // (`screen.rs`), and, on Google Cloud alone, the code taken from the machine's metadata
    // (`enrol_google.rs`).
    assert_eq!(
        systems,
        [
            "systemd-networkd.service",
            NETWORK_FIXED,
            "systemd-resolved.service",
            "chrony.service",
            WATCHDOG_DRIVER,
            NEW_SYSTEM[0],
            NEW_SYSTEM[1],
            INSTALL[0],
            ACCESS[0],
            ACCESS[1],
            ACCESS[2],
            SCREEN,
            ENROL_GOOGLE,
            LISTEN
        ]
    );
}

#[test]
fn the_engine_finds_the_sound_server_where_it_listens() {
    let (engine, sound, session) = (Unit::read(ENGINE), Unit::read(SOUND), Unit::read(SESSION));
    let socket = Unit::read(SOUND_SOCKET);

    // One folder, told to all three: the server listens there, the session and the
    // engine's `pw-cat` look there.
    let folder = engine.told("PIPEWIRE_RUNTIME_DIR").unwrap();
    assert_eq!(sound.told("PIPEWIRE_RUNTIME_DIR"), Some(folder));
    assert_eq!(session.told("PIPEWIRE_RUNTIME_DIR"), Some(folder));
    // The socket is systemd's, so it is there before the server and while the server is
    // started again: what connects early waits and is not turned away.
    let listens = socket.all("Socket", "ListenStream");
    assert!(
        listens.contains(&format!("{folder}/pipewire-0").as_str()),
        "{listens:?}"
    );
    assert_eq!(socket.one("Socket", "SocketUser"), USER);
    assert_eq!(socket.one("Install", "WantedBy"), "sockets.target");
    assert_eq!(sound.words("Unit", "Requires"), [SOUND_SOCKET]);
    // The folder is made at every start, the player's, and the server may write there.
    let made = read("usr/lib/tmpfiles.d/tinbox.conf");
    let line: Vec<&str> = made
        .lines()
        .find(|line| line.split_whitespace().nth(1) == Some(folder))
        .unwrap_or_else(|| panic!("nothing makes {folder}"))
        .split_whitespace()
        .collect();
    assert_eq!(line[..5], ["d", folder, "0750", USER, USER]);
    assert_eq!(
        paths(&sound, "ReadWritePaths"),
        BTreeSet::from([Path::new(folder)])
    );

    for unit in [&sound, &session] {
        assert_eq!(unit.one("Service", "User"), USER);
        assert_eq!(unit.one("Service", "Group"), USER);
        // The sound card's devices are this group's.
        assert_eq!(unit.one("Service", "SupplementaryGroups"), "audio");
        // Never given up on, back at once, and not waited for when they hang.
        assert_eq!(unit.one("Service", "Restart"), "always");
        assert_eq!(unit.one("Unit", "StartLimitIntervalSec"), "0");
        assert_eq!(unit.one("Service", "RestartSec"), "200ms");
        assert!(seconds(unit.one("Service", "TimeoutStopSec")) <= 5);
        assert_eq!(unit.one("Service", "ProtectSystem"), "strict");
        assert_eq!(unit.one("Service", "NoNewPrivileges"), "yes");
        assert_eq!(unit.one("Service", "CapabilityBoundingSet"), "");
        assert!(unit.has("Service", "MemoryMax"));
        // They hear from udev when a card comes or goes, which a network namespace of
        // their own would keep from them; and nothing closes the card's devices off.
        for key in [
            "PrivateNetwork",
            "PrivateDevices",
            "DeviceAllow",
            "ProtectClock",
        ] {
            assert!(!unit.has("Service", key), "{}: {key}", unit.name);
        }
    }
    assert_eq!(sound.command().0, "/usr/bin/pipewire");

    // The session is the server's: stopped with it, started after it, and it loads the
    // box's own profile, which the box's settings define.
    assert_eq!(session.words("Unit", "BindsTo"), [SOUND]);
    assert_eq!(session.words("Unit", "After"), [SOUND]);
    assert_eq!(session.one("Install", "WantedBy"), SOUND);
    assert_eq!(
        session.command(),
        (
            "/usr/bin/wireplumber".to_owned(),
            vec!["--profile=tinbox".to_owned()]
        )
    );
    let profiles = read("usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf");
    assert!(profiles.contains("\n  tinbox = {\n"), "{profiles}");

    // The server runs at the engine's rate and nothing else, and always has somewhere
    // for the engine's sound to go.
    let settings = read("usr/share/pipewire/pipewire.conf.d/50-tinbox.conf");
    let setting = |name: &str| -> Vec<&str> {
        settings
            .lines()
            .filter_map(|line| {
                line.trim()
                    .strip_prefix(name)?
                    .trim_start()
                    .strip_prefix('=')
            })
            .map(str::trim)
            .collect()
    };
    assert_eq!(setting("default.clock.rate"), [SAMPLE_RATE.to_string()]);
    assert_eq!(
        setting("default.clock.allowed-rates"),
        [format!("[ {SAMPLE_RATE} ]")]
    );
    assert_eq!(setting("factory.name"), ["support.null-audio-sink"]);
    assert_eq!(setting("node.name"), ["\"tinbox-nowhere\""]);
    assert_eq!(setting("audio.position"), ["[ FL FR ]"]);
    assert_eq!(CHANNELS, 2);
}

#[test]
fn the_box_plays_out_of_a_card_on_usb_and_out_of_nothing_else() {
    // The session's rules for the cards it finds, as they stand in its settings: the first
    // takes every card away, the second brings back the ones on USB. In that order, the
    // later one wins for a card both are about.
    let session = read("usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf");
    let from = session
        .find("\nmonitor.alsa.rules = [\n")
        .expect("the session has rules for the cards it finds");
    let rules: Vec<&str> = session[from..]
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    assert_eq!(
        rules,
        [
            "monitor.alsa.rules = [",
            "{",
            "matches = [ { device.name = \"~alsa_card.*\" } ]",
            "actions = { update-props = { device.disabled = true } }",
            "}",
            "{",
            "matches = [ { device.bus = \"usb\" } ]",
            "actions = { update-props = { device.disabled = false } }",
            "}",
            "]",
        ]
    );

    // With no card, the sound goes to the sink that plays to nobody: any card comes
    // before it, and it is there from the server's own start.
    let server = read("usr/share/pipewire/pipewire.conf.d/50-tinbox.conf");
    assert!(server.contains("priority.session = 1\n"), "{server}");
    assert!(server.contains("priority.driver  = 1\n"), "{server}");

    // The engine names no card: it plays into whatever the session connects it to, so
    // that a card that is pulled out and put back is left and found again without it.
    let Sink::Command(output) = engine_asks(&Unit::read(ENGINE)).sink else {
        panic!("the engine's unit plays into a command");
    };
    assert!(output.starts_with("pw-cat --playback "), "{output}");
    assert!(!output.contains("--target"), "{output}");

    // The trial holds the rule on a machine that has both kinds of card, by what the
    // machine itself wrote down of each, and pulls the card out when the test says so.
    let trial = read_image("try.sh");
    let test = read_image("test/startup-test");
    for words in [
        "the sound card is taken out now",
        "the sound card is put back now",
    ] {
        assert!(
            trial.contains(words),
            "the trial does not look for: {words}"
        );
        assert!(test.contains(words), "the test does not say: {words}");
    }
    assert!(trial.contains("card=\"usb-audio,audiodev=card,bus=usb.0,id=card-in\""));
    assert!(trial.contains("tell \"device_del card-in\""));
    assert!(trial.contains("tell \"device_add $card\""));
    assert!(trial.contains("start first \"$disk\" card own\n"));
    assert!(trial.contains("start second \"$disk\" again stick own\n"));
    assert!(trial.contains("[ \"$(sounded \"$work/first-own.wav\")\" = 0 ]"));
    assert!(trial.contains("[ \"$(sounded \"$work/second-own.wav\")\" = 0 ]"));
    assert!(trial.contains("[ \"$heard\" -gt 100000 ]"));
    for held in [
        "the sound card on USB is a card to the sound server",
        "is no card to it",
        "without its card the engine plays on, into the sink that plays to nobody",
        "with its card back the engine plays out of it again",
    ] {
        assert!(test.contains(held), "the test does not hold: {held}");
    }
}

#[test]
fn a_box_stays_on_the_sound_card_it_plays_out_of() {
    // The box's own profile asks for the script, and the settings say what it is: a script
    // of the session's that needs the session's default metadata.
    let session = read("usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf");
    let profile = &session[session
        .find("\n  tinbox = {\n")
        .expect("the box has its own profile")..];
    let profile = &profile[..profile.find("\n  }\n").expect("the profile ends")];
    assert!(
        profile.contains("\n    tinbox.keep-the-card = required"),
        "{profile}"
    );
    assert!(session.contains(
        "\nwireplumber.components = [\n  {\n    name = tinbox/keep-the-card.lua, type = script/lua\n    provides = tinbox.keep-the-card\n    requires = [ metadata.default ]\n  }\n]\n"
    ));

    // The script writes the card the session plays out of down as the one that was chosen,
    // which the session then keeps to for as long as that card is there. A sound card only:
    // never the sink that plays to nobody.
    let script = read("usr/share/wireplumber/scripts/tinbox/keep-the-card.lua");
    for words in [
        "Constraint { \"event.subject.key\", \"=\", \"default.audio.sink\" }",
        "if playing == nil or not playing:find (\"^alsa_output%.\") then",
        "metadata:set (0, \"default.configured.audio.sink\", \"Spa:String:JSON\",",
    ] {
        assert!(script.contains(words), "the script does not say: {words}");
    }
    // What is chosen is not kept across a start of the session: each start chooses afresh.
    assert!(session.contains("\n    hooks.default-nodes.state = disabled\n"));

    // The trial plugs a second card of the same kind in while the first plays, pulls the
    // first out from under it and puts it back, and holds what the box played out of each.
    let trial = read_image("try.sh");
    let test = read_image("test/startup-test");
    for words in [
        "a second sound card is plugged in now",
        "the first sound card is taken out now",
        "the first sound card is put back now",
        "the second sound card is taken out now",
    ] {
        assert!(
            trial.contains(words),
            "the trial does not look for: {words}"
        );
        assert!(test.contains(words), "the test does not say: {words}");
    }
    assert!(trial.contains("second=\"usb-audio,audiodev=second,bus=usb.0,id=second-in\""));
    assert!(trial.contains("tell \"device_add $second\""));
    assert!(trial.contains("tell \"device_del second-in\""));
    assert!(trial.contains("[ \"$(sounded \"$work/first-second.wav\")\" -gt 100000 ]"));
    assert!(trial.contains("'ok    the box stays on the card it plays out of'"));
    for held in [
        "the box stays on the card it plays out of",
        "nothing arrives at the second card",
        "the second card takes over",
        "the box stays on the second card, the one it plays out of now",
        "the first card takes over again",
    ] {
        assert!(test.contains(held), "the test does not hold: {held}");
    }
}

#[test]
fn the_agent_counts_the_sound_card_from_inside_its_own_service() {
    // What the cloud knows of a box's sound card is what the agent counts, and the agent
    // counts from inside a service that closes much of the machine off. So the start-up
    // test takes its look through the agent's own unit with another command: the program
    // that makes that unit is the test's own, run here on the unit as it stands.
    let test = read_image("test/startup-test");
    let from = test
        .find("    awk '\n")
        .expect("the test makes the look's unit with awk")
        + 9;
    let to = from
        + test[from..]
            .find("    ' /usr/lib/systemd/system/tinbox-agent.service >")
            .expect("the look's unit is made of the agent's own unit");
    let made = Command::new("awk")
        .arg(&test[from..to])
        .arg(in_tree(&format!("usr/lib/systemd/system/{AGENT}")))
        .output()
        .unwrap();
    assert!(made.status.success(), "{made:?}");
    let look = String::from_utf8(made.stdout).unwrap();

    // One command, and it is the look: nothing of the agent's run is left of it.
    let commands: Vec<&str> = look
        .lines()
        .filter(|line| line.starts_with("ExecStart="))
        .collect();
    assert_eq!(
        commands,
        ["ExecStart=/usr/lib/tinbox/tinbox-agent look --media /var/lib/tinbox/media"]
    );
    assert!(
        look.lines()
            .filter(|line| !line.starts_with('#'))
            .all(|line| !line.contains("--data") && !line.contains("tinbox-agent run")),
        "{look}"
    );
    assert!(look.contains("\nType=oneshot\n") && !look.contains("[Install]"));

    // Everything else of the agent's service is there as it stands: the user, and every
    // line that closes something off. Only what makes it a service that stays goes.
    let goes = [
        "ExecStart",
        "ConditionPathExists",
        "Type",
        "NotifyAccess",
        "Restart",
        "RestartSec",
        "WatchdogSec",
    ];
    let agent = Unit::read(AGENT);
    let mut kept = 0;
    for (section, key, value) in &agent.lines {
        if section == "Install" || goes.contains(&key.as_str()) {
            continue;
        }
        assert!(
            look.contains(&format!("\n{key}={value}\n")),
            "the look runs without {key}={value}"
        );
        kept += 1;
    }
    assert!(kept >= 30, "only {kept} lines of the agent's unit are kept");
    assert_eq!(agent.one("Service", "User"), USER);

    // And the counts the test holds: with the card, without it, and back.
    for held in [
        "held \"the agent counts one sound card on USB, looking from inside its own service\" agent_counts 1",
        "held \"the agent counts no sound card on USB, looking from inside its own service\" agent_counts 0",
        "held \"the agent counts no sound card now: that is what the cloud is told\" agent_counts 0",
        "held \"and the agent counts one again\" agent_counts 1",
    ] {
        assert!(test.contains(held), "the test does not hold: {held}");
    }
}

#[test]
fn an_engine_that_went_quiet_takes_the_sound_server_with_it() {
    // Starting the engine again does not mend a sound server that hangs: what the
    // watchdog ended is followed by a new start of the server. Only then: a stop that
    // somebody asked for, or an engine that ended by itself, leaves the server alone.
    let engine = Unit::read(ENGINE);
    let after = engine.one("Service", "ExecStopPost");
    assert_eq!(
        after,
        format!(
            "+/bin/sh -c 'if [ \"$$SERVICE_RESULT\" = watchdog ]; then exec systemctl --no-block restart {SOUND}; fi'"
        )
    );
}

/// Copies a folder and what is in it.
/// The image's recipe, beside the tree: what it asks Debian for.
const RECIPE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image/mkosi.conf");

/// The packages the recipe names: the indented lines under `Packages=`.
fn packages() -> BTreeSet<String> {
    let text = fs::read_to_string(RECIPE).unwrap_or_else(|e| panic!("{RECIPE}: {e}"));
    let mut packages = BTreeSet::new();
    let mut listing = false;
    for line in text.lines() {
        if line.trim() == "Packages=" {
            listing = true;
        } else if listing && line.starts_with([' ', '\t']) {
            packages.insert(line.trim().to_owned());
        } else {
            listing = false;
        }
    }
    packages
}

#[test]
fn the_image_brings_what_the_services_run_and_nothing_of_its_own_trial() {
    let packages = packages();
    // The system that runs the services, the sound server, the engine's way into it
    // (`pw-cat`), the session, and the list by which the agent trusts the cloud's
    // certificate: without that last one a box plays and never reaches the cloud.
    for needed in [
        "systemd",
        "pipewire",
        "pipewire-bin",
        "wireplumber",
        "ca-certificates",
    ] {
        assert!(
            packages.contains(needed),
            "{needed} is not among {packages:?}"
        );
    }
    // The start-up test, its units, and the test as what the system starts for are given
    // to a system that is being tried (`box/image/try.sh`), never to a box.
    assert!(!in_tree("usr/lib/tinbox-test").exists());
    assert!(!in_tree("usr/lib/systemd/system/tinbox-startup-test.service").exists());
    assert!(!in_tree("usr/lib/systemd/system/tinbox-startup-test.target").exists());
    assert!(!in_tree("usr/lib/systemd/system/tinbox-system-install.service.d").exists());
    assert!(!in_tree("etc/systemd/system/default.target").exists());
}

fn copy_tree(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        let kind = entry.file_type().unwrap();
        if kind.is_dir() {
            copy_tree(&entry.path(), &target);
        } else if kind.is_symlink() {
            // A link says something by where it points (a unit linked to /dev/null is
            // never started): it is made again, not followed.
            std::os::unix::fs::symlink(fs::read_link(entry.path()).unwrap(), target).unwrap();
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

/// A file that can be run and does `script` (for `sh`).
fn program(path: &Path, script: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

/// The box's root in a scratch folder: the tree, with something to run where the
/// programs will be.
fn root_of_a_box(name: &str) -> Scratch {
    let scratch = Scratch::new(name).unwrap();
    copy_tree(Path::new(TREE), scratch.path());
    for unit in SERVICES {
        let unit = Unit::read(unit);
        let (path, _) = unit.command();
        program(&scratch.join(path.trim_start_matches('/')), "exit 0");
    }
    // What the engine's unit runs after a stop, and what asks for the watchdog's driver.
    program(&scratch.join("bin/sh"), "exit 0");
    program(&scratch.join("usr/sbin/modprobe"), "exit 0");
    // What lays a fixed address where the network service reads it.
    program(&scratch.join("usr/bin/install"), "exit 0");
    scratch
}

/// The services of the box that are the player's.
const SERVICES: [&str; 4] = [SOUND, SESSION, ENGINE, AGENT];

/// Whether this machine has systemd's own check. CI's must: there the units are never
/// passed unread.
fn has_systemd_analyze() -> bool {
    let there = Command::new("systemd-analyze")
        .arg("--version")
        .output()
        .is_ok_and(|output| output.status.success());
    assert!(
        there || std::env::var_os("CI").is_none(),
        "CI has no systemd-analyze: the box's units would go unread"
    );
    if !there {
        eprintln!("no systemd-analyze on this machine: systemd has not read the units");
    }
    there
}

fn systemd_analyze(root: &Path, words: &[&str]) -> Output {
    Command::new("systemd-analyze")
        .arg(format!("--root={}", root.display()))
        .args(words)
        .output()
        .unwrap()
}

fn said(output: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

#[test]
fn systemd_reads_the_units_without_a_word() {
    if !has_systemd_analyze() {
        return;
    }
    let root = root_of_a_box("system-verify");
    let verify = [
        "verify",
        "--recursive-errors=no",
        SOUND_SOCKET,
        SOUND,
        SESSION,
        ENGINE,
        AGENT,
        WATCHDOG_DRIVER,
        SCREEN,
        INSTALL[0],
        INSTALL[1],
        NETWORK_FIXED,
        ENROL_GOOGLE,
        LISTEN,
    ];
    let output = systemd_analyze(root.path(), &verify);
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(said(&output), "");

    // And it does read them: a word it does not know is a failure.
    let unit = root.join("usr/lib/systemd/system").join(ENGINE);
    let text = fs::read_to_string(&unit).unwrap();
    fs::write(&unit, text.replace("Restart=always", "Restrat=always")).unwrap();
    let output = systemd_analyze(root.path(), &verify);
    assert!(!output.status.success());
    assert!(said(&output).contains("Unknown key"), "{}", said(&output));
}

#[test]
fn the_units_stay_as_closed_as_they_are() {
    if !has_systemd_analyze() {
        return;
    }
    let root = root_of_a_box("system-security");
    // systemd's own measure of what a service could do to the system, from 0 (nothing)
    // to 10, times ten. The engine stands at 0.7, the agent, which has the network, at
    // 1.5, and the sound server and its session, which must see the sound card, at 1.8;
    // a rule taken away shows here.
    for (unit, at_most) in [
        (ENGINE, "12"),
        (AGENT, "20"),
        (SOUND, "25"),
        (SESSION, "25"),
    ] {
        let threshold = format!("--threshold={at_most}");
        let output = systemd_analyze(
            root.path(),
            &["security", "--offline=true", &threshold, unit],
        );
        assert!(output.status.success(), "{unit}:\n{}", said(&output));
    }
}

/// Runs `tinbox-enrol` with stand-ins for the three programs it calls, each of which
/// writes down what it was given. `uid` is who `id -u` says runs it; `agent_ends` is how
/// the agent (behind `runuser`) ends.
struct Enrol {
    scratch: Scratch,
}

impl Enrol {
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(name).unwrap();
        let bin = scratch.join("bin");
        program(&bin.join("id"), "echo \"${TEST_UID}\"");
        program(
            &bin.join("runuser"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/runuser.words\"\n\
             cat > \"$TEST_NOTES/runuser.input\"\n\
             exit \"${TEST_AGENT_ENDS}\"",
        );
        program(
            &bin.join("systemctl"),
            "printf '%s\\n' \"$@\" > \"$TEST_NOTES/systemctl.words\"",
        );
        Self { scratch }
    }

    fn run(&self, words: &[&str], typed: &str, uid: &str, agent_ends: &str) -> Output {
        for note in ["runuser.words", "runuser.input", "systemctl.words"] {
            let _ = fs::remove_file(self.scratch.join(note));
        }
        let mut child = Command::new("sh")
            .arg(in_tree("usr/bin/tinbox-enrol"))
            .args(words)
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.scratch.join("bin").display()),
            )
            .env("TEST_NOTES", self.scratch.path())
            .env("TEST_UID", uid)
            .env("TEST_AGENT_ENDS", agent_ends)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        // A run that ends before it asks for the code has closed its input by now.
        let _ = child.stdin.take().unwrap().write_all(typed.as_bytes());
        child.wait_with_output().unwrap()
    }

    /// What a stand-in wrote down; `None` when it was never called.
    fn note(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.scratch.join(name)).ok()
    }

    fn words(&self, name: &str) -> Option<Vec<String>> {
        self.note(name)
            .map(|text| text.lines().map(str::to_owned).collect())
    }
}

const CLOUD: &str = "https://tinbox.example";
const CODE: &str = "BKDFG HJXLN PRSTV";

#[test]
fn enrolling_hands_the_code_to_the_agent_on_its_input_and_starts_the_agent() {
    let enrol = Enrol::new("system-enrol");
    let unit = Unit::read(AGENT);
    let folders = agent_asks(&unit);
    let (agent, _) = unit.command();
    let data = folders.data.to_str().unwrap();

    let output = enrol.run(&[CLOUD], &format!("{CODE}\n"), "0", "0");
    assert!(output.status.success(), "{}", said(&output));
    // The agent runs as the player's user, so the key it makes is that user's; it is
    // given the folder the agent's unit reads who the box is from.
    assert_eq!(
        enrol.words("runuser.words").unwrap(),
        [
            "-u", USER, "--", &agent, "enrol", "--url", CLOUD, "--data", data
        ]
    );
    // The code is on the agent's input and on no command line.
    assert_eq!(enrol.note("runuser.input").unwrap(), format!("{CODE}\n"));
    // Then the agent is started: the file its unit waits for is there now.
    assert_eq!(enrol.words("systemctl.words").unwrap(), ["restart", AGENT]);
    assert!(said(&output).contains("The code the web app shows"));
    assert!(!said(&output).contains(CODE));

    // A machine that is a box already is made another one only when that is asked for.
    let output = enrol.run(&[CLOUD, "--replace"], &format!("{CODE}\n"), "0", "0");
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(
        enrol.words("runuser.words").unwrap()[4..],
        ["enrol", "--url", CLOUD, "--data", data, "--replace"]
    );
}

#[test]
fn an_enrolment_the_agent_refuses_starts_nothing_and_ends_badly() {
    let enrol = Enrol::new("system-enrol-refused");
    let output = enrol.run(&[CLOUD], &format!("{CODE}\n"), "0", "1");
    assert_eq!(output.status.code(), Some(1), "{}", said(&output));
    assert!(enrol.note("runuser.words").is_some());
    assert_eq!(enrol.note("systemctl.words"), None);
    assert!(!said(&output).contains("The agent is started"));
}

#[test]
fn enrolling_is_roots_and_takes_one_https_address() {
    let enrol = Enrol::new("system-enrol-usage");

    // Somebody else: told how, and nothing is run.
    let output = enrol.run(&[CLOUD], "", "1000", "0");
    assert_eq!(output.status.code(), Some(1));
    assert!(said(&output).contains(&format!("sudo tinbox-enrol {CLOUD}")));
    assert_eq!(enrol.note("runuser.words"), None);

    // No address, an address that is not https, or a word too many: how it is used.
    for words in [
        &[][..],
        &["http://tinbox.example"],
        &["https://"],
        &["tinbox.example"],
        &[CLOUD, "--replace", "more"],
        &[CLOUD, "--force"],
        &["--replace"],
    ] {
        let output = enrol.run(words, &format!("{CODE}\n"), "0", "0");
        assert_eq!(
            output.status.code(),
            Some(2),
            "{words:?}: {}",
            said(&output)
        );
        assert!(
            said(&output).starts_with("usage: tinbox-enrol "),
            "{words:?}"
        );
        assert_eq!(enrol.note("runuser.words"), None, "{words:?}");
        assert_eq!(enrol.note("systemctl.words"), None, "{words:?}");
    }
}

#[test]
fn the_agent_itself_takes_the_words_enrolling_gives_it() {
    let enrol = Enrol::new("system-enrol-real");
    // A cloud nobody answers at, on this machine: the agent gets as far as asking it.
    let nobody = "https://127.0.0.1:9";
    let output = enrol.run(&[nobody], &format!("{CODE}\n"), "0", "0");
    assert!(output.status.success(), "{}", said(&output));
    let mut words = enrol.words("runuser.words").unwrap().split_off(4);
    // Its own folder, for this test.
    let data = words.iter().position(|word| word == "--data").unwrap() + 1;
    words[data] = enrol.scratch.join("agent").display().to_string();

    let mut agent = Command::new(env!("CARGO_BIN_EXE_tinbox-agent"))
        .args(&words)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    agent
        .stdin
        .take()
        .unwrap()
        .write_all(enrol.note("runuser.input").unwrap().as_bytes())
        .unwrap();
    let output = agent.wait_with_output().unwrap();
    // Not a command line it does not understand (2): the cloud is what is missing.
    assert_eq!(output.status.code(), Some(1), "{}", said(&output));
    assert!(
        !said(&output).contains("tinbox-agent enrol --url"),
        "{}",
        said(&output)
    );
    assert!(!said(&output).contains(CODE));
    // Nothing is left of a machine that did not become a box.
    assert!(!enrol.scratch.join("agent").join(IDENTITY_FILE).exists());
}
