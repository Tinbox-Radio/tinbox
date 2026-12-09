//! The agent's command line: `enrol` makes this machine a station's box, `run` keeps it in
//! step with the cloud for as long as it is on, and `sync` does that once and stops, to see
//! a box come up or to check it by hand.

use std::{
    fmt,
    future::Future,
    io::{self, BufRead, Write},
    path::Path,
    pin::pin,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, Utc};
use tokio::signal::unix::{SignalKind, signal};

use crate::{
    AGENT_VERSION, BOX_API_PREFIX,
    cloud::Cloud,
    enrol::{EnrolError, enrol},
    http::{AddressError, HttpCloud},
    identity::{IDENTITY_FILE, Identity, IdentityError},
    session::Session,
    store::{Disk, Media, RealDisk, StateFolder},
    sync::{Settings, Step, Sync},
};

pub const USAGE: &str = "\
tinbox-agent version
tinbox-agent enrol --url <https://...> --data <folder> [--code <code>] [--replace]
tinbox-agent run  --data <folder> --state <folder> --media <folder> [--reserve-mb <n>]
tinbox-agent sync --data <folder> --state <folder> --media <folder> [--reserve-mb <n>]

enrol makes this machine a station's box, with the code the web app shows for it.
  --url      where the cloud is; only https
  --data     the agent's own folder: who this box is, with the key it makes for itself
  --code     the code, once; without it, the code is read from standard input
  --replace  enrol a machine that is a box already: what it was is gone

run keeps the box in step with the cloud until it is stopped, and prints what happens.
  --state       the folder the engine plays from: the days, the newest bulletins and the
                emergency list, each given to the engine when all its audio is here
  --media       the audio, named by SHA-256, under the first two characters of the name
  --reserve-mb  this much of the disk stays free; old audio that nothing plays makes way
                for new. Without it 2048

sync does the same once: it ends when the box holds everything the cloud wants (0) or
when something is in the way (1).";

/// Why a command did not run, or how it ended badly.
#[derive(Debug)]
pub enum CliError {
    /// The command line makes no sense; the message says what is wrong.
    Usage(String),
    Address(AddressError),
    Identity(IdentityError),
    Enrol(EnrolError),
    /// What happens could not be printed.
    Report(io::Error),
    /// The agent could not start.
    Start(io::Error),
    /// `sync` ended with something in the way. What, was said when it happened.
    NotInStep,
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Usage(what) => write!(f, "{what}\n\n{USAGE}"),
            Self::Address(e) => e.fmt(f),
            Self::Identity(e) => e.fmt(f),
            Self::Enrol(e) => e.fmt(f),
            Self::Report(e) => write!(f, "cannot write the report: {e}"),
            Self::Start(e) => write!(f, "cannot start: {e}"),
            Self::NotInStep => f.write_str("the box is not in step with the cloud"),
        }
    }
}

impl std::error::Error for CliError {}

impl From<AddressError> for CliError {
    fn from(e: AddressError) -> Self {
        Self::Address(e)
    }
}

impl From<IdentityError> for CliError {
    fn from(e: IdentityError) -> Self {
        Self::Identity(e)
    }
}

/// Runs one command. `args` are the words after the program's name, `input` is where a
/// code is read from when none is given, and the report goes to `out`.
pub fn run(
    args: impl IntoIterator<Item = String>,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let mut args = args.into_iter();
    match args.next().as_deref() {
        None | Some("version" | "--version") => {
            writeln!(out, "tinbox-agent {AGENT_VERSION} ({BOX_API_PREFIX})")
                .map_err(CliError::Report)
        }
        Some("help" | "--help") => writeln!(out, "{USAGE}").map_err(CliError::Report),
        Some("enrol") => {
            let flags = Flags::parse(args, &["url", "data", "code"], &["replace"])?;
            let address = flags.need("url")?;
            let data = Path::new(flags.need("data")?);
            let cloud = HttpCloud::new(address)?;
            let code = if let Some(code) = flags.get("code") {
                code.to_owned()
            } else {
                let mut line = String::new();
                input.read_line(&mut line).map_err(CliError::Start)?;
                line
            };
            let identity = runtime()?
                .block_on(enrol(&cloud, address, &code, data, flags.has("replace")))
                .map_err(CliError::Enrol)?;
            writeln!(
                out,
                "this machine is now {name} ({box_id}), a box of station {station}; \
                 who it is, is kept in {file}",
                name = identity.name,
                box_id = identity.box_id.as_str(),
                station = identity.station_id,
                file = data.join(IDENTITY_FILE).display(),
            )
            .map_err(CliError::Report)
        }
        Some(command @ ("run" | "sync")) => {
            let flags = Flags::parse(args, &["data", "state", "media", "reserve-mb"], &[])?;
            let mut settings = Settings::default();
            if let Some(megabytes) = flags.number("reserve-mb", "megabytes")? {
                settings.reserve_bytes = megabytes.saturating_mul(1024 * 1024);
            }
            let (state, media) = (flags.need("state")?, flags.need("media")?);
            let identity = Identity::load(Path::new(flags.need("data")?))?;
            let cloud = HttpCloud::new(&identity.cloud)?;
            writeln!(
                out,
                "tinbox-agent {AGENT_VERSION}: {name} ({box_id}), a box of station {station}, \
                 with the cloud at {address}",
                name = identity.name,
                box_id = identity.box_id.as_str(),
                station = identity.station_id,
                address = identity.cloud,
            )
            .map_err(CliError::Report)?;
            let mut sync = Sync::new(
                Session::new(cloud, identity),
                Media::new(media),
                StateFolder::new(state),
                RealDisk,
                settings,
                Box::new(random),
            );
            let runtime = runtime()?;
            if command == "sync" {
                let in_step = runtime
                    .block_on(sync_once(&mut sync, &time_of_day, out))
                    .map_err(CliError::Report)?;
                return if in_step {
                    Ok(())
                } else {
                    Err(CliError::NotInStep)
                };
            }
            runtime.block_on(async {
                // Asked for before the first step, so no signal is missed.
                let mut ended = signal(SignalKind::terminate()).map_err(CliError::Start)?;
                let mut interrupted = signal(SignalKind::interrupt()).map_err(CliError::Start)?;
                let stop = async {
                    tokio::select! {
                        _ = ended.recv() => {}
                        _ = interrupted.recv() => {}
                    }
                };
                keep_in_step(&mut sync, &time_of_day, out, stop)
                    .await
                    .map_err(CliError::Report)
            })
        }
        Some(other) => Err(CliError::Usage(format!("unknown command: {other}"))),
    }
}

/// One thread: the agent waits for the network and the disk, and does little else.
fn runtime() -> Result<tokio::runtime::Runtime, CliError> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(CliError::Start)
}

/// The only place the agent reads the time of day. A clock set before 1970 reads as 1970.
fn time_of_day() -> DateTime<Utc> {
    DateTime::<Utc>::UNIX_EPOCH
        + SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
}

/// A number for the spread of waits. When the system gives none, the middle one: no spread.
fn random() -> u32 {
    let mut bytes = [0_u8; 4];
    match getrandom::fill(&mut bytes) {
        Ok(()) => u32::from_le_bytes(bytes),
        Err(_) => u32::MAX / 2,
    }
}

/// Does one step and prints what it says.
async fn one_step<C: Cloud, D: Disk>(
    sync: &mut Sync<C, D>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<Step> {
    let mut failed = None;
    let outcome = sync
        .step(wall(), &mut |note| {
            if failed.is_none()
                && let Err(e) = writeln!(out, "{note}")
            {
                failed = Some(e);
            }
        })
        .await;
    match failed {
        Some(e) => Err(e),
        None => Ok(outcome),
    }
}

/// Steps until the box holds everything the cloud wants (true), or until something is in
/// the way (false): no line, no room, a refusal.
pub async fn sync_once<C: Cloud, D: Disk>(
    sync: &mut Sync<C, D>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<bool> {
    loop {
        match one_step(sync, wall, out).await? {
            Step::Again => {}
            Step::Soon(wait) => tokio::time::sleep(wait).await,
            Step::Idle(_) => {
                writeln!(out, "the box holds everything the cloud wants")?;
                return Ok(true);
            }
            Step::Waiting(_) => return Ok(false),
        }
    }
}

/// Keeps stepping until `until` is done. A step that is cut short by it loses nothing: a
/// file is picked up where it stopped the next time the agent runs.
pub async fn keep_in_step<C: Cloud, D: Disk>(
    sync: &mut Sync<C, D>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
    until: impl Future<Output = ()>,
) -> io::Result<()> {
    let mut until = pin!(until);
    loop {
        let wait = tokio::select! {
            biased;
            () = &mut until => break,
            outcome = one_step(sync, wall, out) => match outcome? {
                Step::Again => Duration::ZERO,
                Step::Soon(wait) | Step::Idle(wait) | Step::Waiting(wait) => wait,
            },
        };
        tokio::select! {
            biased;
            () = &mut until => break,
            () = tokio::time::sleep(wait) => {}
        }
    }
    writeln!(out, "stopped")
}

/// `--name value` pairs and `--name` switches.
struct Flags {
    values: Vec<(String, String)>,
    switches: Vec<String>,
}

impl Flags {
    fn parse(
        mut args: impl Iterator<Item = String>,
        known: &[&str],
        switches: &[&str],
    ) -> Result<Self, CliError> {
        let mut flags = Self {
            values: Vec::new(),
            switches: Vec::new(),
        };
        while let Some(word) = args.next() {
            let name = word
                .strip_prefix("--")
                .ok_or_else(|| CliError::Usage(format!("unknown option: {word}")))?;
            if switches.contains(&name) {
                flags.switches.push(name.to_owned());
            } else if known.contains(&name) {
                let value = args
                    .next()
                    .ok_or_else(|| CliError::Usage(format!("{word} needs a value")))?;
                flags.values.push((name.to_owned(), value));
            } else {
                return Err(CliError::Usage(format!("unknown option: {word}")));
            }
        }
        Ok(flags)
    }

    /// The last value given for a flag.
    fn get(&self, name: &str) -> Option<&str> {
        self.values
            .iter()
            .rev()
            .find(|(flag, _)| flag == name)
            .map(|(_, value)| value.as_str())
    }

    fn has(&self, switch: &str) -> bool {
        self.switches.iter().any(|given| given == switch)
    }

    fn need(&self, name: &str) -> Result<&str, CliError> {
        self.get(name)
            .ok_or_else(|| CliError::Usage(format!("--{name} is missing")))
    }

    /// A whole number, when the flag is given. `what` names the unit for the complaint.
    fn number(&self, name: &str, what: &str) -> Result<Option<u64>, CliError> {
        self.get(name)
            .map(|text| {
                text.parse::<u64>().map_err(|_| {
                    CliError::Usage(format!("--{name} {text} is not a number of {what}"))
                })
            })
            .transpose()
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use std::{cell::Cell, rc::Rc};

    use tinbox_testkit::Scratch;

    use super::*;
    use crate::testing::{FakeCloud, Fault, bytes_of, date, day_log, manifest, t0};

    fn run_words(words: &[&str], input: &str) -> (Result<(), CliError>, String) {
        let mut out = Vec::new();
        let result = run(
            words.iter().map(|word| (*word).to_owned()),
            &mut input.as_bytes(),
            &mut out,
        );
        (result, String::from_utf8(out).unwrap())
    }

    fn usage_of(words: &[&str]) -> String {
        match run_words(words, "").0 {
            Err(CliError::Usage(what)) => what,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn without_a_command_the_version_is_printed() {
        for words in [&[][..], &["version"], &["--version"]] {
            let (result, out) = run_words(words, "");
            assert!(result.is_ok());
            assert_eq!(out, format!("tinbox-agent {AGENT_VERSION} (/box/v1)\n"));
        }
        let (result, out) = run_words(&["help"], "");
        assert!(result.is_ok());
        for command in ["enrol --url", "run  --data", "sync --data"] {
            assert!(out.contains(command), "{command}");
        }
    }

    #[test]
    fn a_command_line_that_makes_no_sense_says_what_is_wrong() {
        assert_eq!(usage_of(&["play"]), "unknown command: play");
        assert_eq!(usage_of(&["enrol", "--data", "/d"]), "--url is missing");
        assert_eq!(usage_of(&["enrol", "--url"]), "--url needs a value");
        assert_eq!(usage_of(&["run", "--replace"]), "unknown option: --replace");
        assert_eq!(usage_of(&["sync", "data"]), "unknown option: data");
        assert_eq!(
            usage_of(&[
                "run",
                "--data",
                "/d",
                "--state",
                "/s",
                "--media",
                "/m",
                "--reserve-mb",
                "lots"
            ]),
            "--reserve-mb lots is not a number of megabytes"
        );
        assert_eq!(
            usage_of(&["run", "--data", "/d", "--media", "/m"]),
            "--state is missing"
        );
        let text = CliError::Usage("x".into()).to_string();
        assert!(text.starts_with("x\n\ntinbox-agent version"));
    }

    #[test]
    fn the_cloud_is_only_spoken_to_over_https() {
        let scratch = Scratch::new("agent-cli-https").unwrap();
        let data = scratch.path().to_str().unwrap();
        let (result, _) = run_words(
            &[
                "enrol",
                "--url",
                "http://cloud.tinbox.test",
                "--data",
                data,
                "--code",
                "7K2M-9QXT-4HVB",
            ],
            "",
        );
        assert!(
            matches!(result, Err(CliError::Address(AddressError::NotSecure(_)))),
            "{result:?}"
        );
        assert!(!scratch.join(IDENTITY_FILE).exists());
    }

    #[test]
    fn a_machine_that_has_not_enrolled_says_so_and_does_nothing() {
        let scratch = Scratch::new("agent-cli-not-enrolled").unwrap();
        let data = scratch.path().to_str().unwrap();
        for command in ["run", "sync"] {
            let (result, out) = run_words(
                &[command, "--data", data, "--state", "/s", "--media", "/m"],
                "",
            );
            let Err(CliError::Identity(IdentityError::NotEnrolled(_))) = &result else {
                panic!("{result:?}");
            };
            assert!(
                result
                    .unwrap_err()
                    .to_string()
                    .starts_with("this box has not enrolled"),
            );
            assert_eq!(out, "");
        }
    }

    /// A box and a cloud that holds one day with one song.
    fn rig(name: &str) -> (Scratch, FakeCloud, Sync<FakeCloud, RealDisk>) {
        let scratch = Scratch::new(&format!("agent-cli-{name}")).unwrap();
        let (cloud, identity) = FakeCloud::with_box();
        let song = cloud.store(&bytes_of(1, 3000));
        cloud
            .inner()
            .days
            .insert(date("2027-01-11"), day_log("2027-01-11", 1, &[&song], None));
        cloud.publish(manifest(&[("2027-01-11", 1)], &[], &[], &[(&song, 3000)]));
        let sync = Sync::new(
            Session::new(cloud.clone(), identity),
            Media::new(scratch.join("media")),
            StateFolder::new(scratch.join("state")),
            RealDisk,
            Settings {
                reserve_bytes: 0,
                ..Settings::default()
            },
            Box::new(|| u32::MAX / 2),
        );
        (scratch, cloud, sync)
    }

    fn lines(out: &[u8]) -> Vec<&str> {
        std::str::from_utf8(out).unwrap().lines().collect()
    }

    #[tokio::test(start_paused = true)]
    async fn sync_ends_when_the_box_holds_everything_and_says_what_it_did() {
        let (scratch, _cloud, mut sync) = rig("sync");
        let mut out = Vec::new();
        assert!(sync_once(&mut sync, &t0, &mut out).await.unwrap());
        let lines = lines(&out);
        assert_eq!(lines[0], "new manifest: 1 days, 1 files, 1 to fetch");
        assert!(lines[1].starts_with("fetched "), "{}", lines[1]);
        assert_eq!(
            &lines[2..],
            [
                "day 2027-01-11 version 1 is live",
                "the box holds everything the cloud wants"
            ]
        );
        assert!(scratch.join("state/days/2027-01-11.json").exists());
    }

    #[tokio::test(start_paused = true)]
    async fn sync_ends_at_once_when_something_is_in_the_way() {
        let (_scratch, cloud, mut sync) = rig("sync-offline");
        cloud.fail("manifest", Fault::Unreachable);
        let mut out = Vec::new();
        assert!(!sync_once(&mut sync, &t0, &mut out).await.unwrap());
        assert_eq!(lines(&out), ["the cloud cannot be reached: no connection"]);
    }

    #[tokio::test(start_paused = true)]
    async fn sync_waits_out_a_manifest_that_is_older_than_the_days() {
        let (_scratch, cloud, mut sync) = rig("sync-stale");
        let song = cloud.store(&bytes_of(1, 3000));
        cloud.publish(manifest(&[("2027-01-11", 2)], &[], &[], &[(&song, 3000)]));
        let mut out = Vec::new();
        let publisher = cloud.clone();
        let (done, ()) = tokio::join!(sync_once(&mut sync, &t0, &mut out), async move {
            // A moment later the cloud's days are the ones its manifest lists.
            tokio::time::sleep(Duration::from_secs(1)).await;
            publisher
                .inner()
                .days
                .insert(date("2027-01-11"), day_log("2027-01-11", 2, &[&song], None));
        });
        assert!(done.unwrap());
        assert!(lines(&out).contains(&"day 2027-01-11 version 2 is live"));
    }

    #[tokio::test(start_paused = true)]
    async fn run_keeps_asking_until_it_is_stopped_also_in_the_middle_of_a_wait() {
        let (_scratch, cloud, mut sync) = rig("run");
        let mut out = Vec::new();
        // Stopped after an hour, in the middle of the twenty seconds between two looks.
        let stop = tokio::time::sleep(Duration::from_secs(3610));
        keep_in_step(&mut sync, &t0, &mut out, stop).await.unwrap();
        assert_eq!(lines(&out).last(), Some(&"stopped"));
        let looks = cloud
            .calls()
            .iter()
            .filter(|call| call.starts_with("manifest"))
            .count();
        assert_eq!(looks, 181);
    }

    #[tokio::test(start_paused = true)]
    async fn run_goes_on_through_an_outage_and_says_it_once() {
        let (_scratch, cloud, mut sync) = rig("run-outage");
        for _ in 0..5 {
            cloud.fail("manifest", Fault::Unreachable);
        }
        let mut out = Vec::new();
        let stop = tokio::time::sleep(Duration::from_mins(2));
        keep_in_step(&mut sync, &t0, &mut out, stop).await.unwrap();
        let lines = lines(&out);
        assert_eq!(
            &lines[..3],
            [
                "the cloud cannot be reached: no connection",
                "the cloud answers again",
                "new manifest: 1 days, 1 files, 1 to fetch",
            ]
        );
        assert_eq!(lines.last(), Some(&"stopped"));
    }

    #[tokio::test(start_paused = true)]
    async fn a_report_that_cannot_be_written_ends_the_run() {
        struct Shut;
        impl Write for Shut {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                Err(io::ErrorKind::BrokenPipe.into())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let (_scratch, _cloud, mut sync) = rig("run-shut");
        let never = std::future::pending();
        let ended = keep_in_step(&mut sync, &t0, &mut Shut, never).await;
        assert_eq!(ended.unwrap_err().kind(), io::ErrorKind::BrokenPipe);
    }

    #[tokio::test(start_paused = true)]
    async fn the_time_of_day_is_asked_for_at_every_step() {
        let (_scratch, _cloud, mut sync) = rig("run-clock");
        let asked = Rc::new(Cell::new(0_u32));
        let counter = Rc::clone(&asked);
        let wall = move || {
            counter.set(counter.get() + 1);
            t0()
        };
        let mut out = Vec::new();
        assert!(sync_once(&mut sync, &wall, &mut out).await.unwrap());
        // The manifest and the day, the file, what became ready.
        assert_eq!(asked.get(), 2);
    }
}
