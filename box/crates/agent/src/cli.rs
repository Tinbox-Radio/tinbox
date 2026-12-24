//! The agent's command line: `enrol` makes this machine a station's box, `run` keeps it in
//! step with the cloud and reports what it played for as long as it is on, and `sync` does
//! both once and stops, to see a box come up or to check it by hand.

use std::{
    cell::RefCell,
    convert::Infallible,
    fmt,
    future::Future,
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
    pin::pin,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, Utc};
use tinbox_system::Supervisor;
use tokio::{
    signal::unix::{SignalKind, signal},
    sync::{mpsc, watch},
    time::{Interval, MissedTickBehavior},
};

use crate::{
    AGENT_VERSION, BOX_API_PREFIX,
    access::{AccessFolders, keep_access},
    cloud::Cloud,
    devices::{Ask, Plans, WAITING, keep_reading},
    enrol::{EnrolError, enrol},
    http::{AddressError, HttpCloud},
    identity::{IDENTITY_FILE, Identity, IdentityError},
    live::{ShellRecorder, keep_live},
    os_release,
    outbox::{BROKEN_FILE, Opened, Outbox, OutboxError, Reading, random_id},
    reports::{Pace, Reports},
    session::Session,
    snmp::Snmp,
    store::{Disk, Media, RealDisk, StateFolder},
    sync::{Settings, Step, Sync},
    systems::{self, NewSystems, SystemProgress},
    vitals::{AudioCount, Health, LinuxMachine, Machine},
};

pub const USAGE: &str = "\
tinbox-agent version
tinbox-agent enrol --url <https://...> --data <folder> [--code <code>] [--replace]
tinbox-agent who   --data <folder>
tinbox-agent look  --media <folder>
tinbox-agent run  --data <folder> --state <folder> --media <folder>
                  [--journal <folder>] [--reserve-mb <n>] [--systems <folder>]
                  [--live-sound <command>] [--access <folder> --tunnel-key <file>]
tinbox-agent sync --data <folder> --state <folder> --media <folder>
                  [--journal <folder>] [--reserve-mb <n>] [--systems <folder>]

enrol makes this machine a station's box, with the code the web app shows for it.
  --url      where the cloud is; only https
  --data     the agent's own folder: who this box is, with the key it makes for itself
  --code     the code, once; without it, the code is read from standard input
  --replace  enrol a machine that is a box already: what it was is gone

who says which box this machine is: its name, its station, and where its cloud is.

look prints what this machine says about itself now, a number a line, under the names run
reports them by. It needs no box and no cloud, and tells nobody.
  --media    the folder the audio is in: its disk is the disk that is measured

run keeps the box in step with the cloud until it is stopped, and prints what happens.
Once a minute it looks at how the machine is doing (room on the disk the audio is on,
memory, heat, load, time since it started, how many sound cards on USB it has) and reports
the numbers; the cloud says when one of them is bad. The box on air also reads the station's devices (an encoder, a
transmitter, a UPS) over SNMP, as the cloud lists them, and reports what they say.
  --state       the folder the engine plays from: the days, the newest bulletins and the
                emergency list, each given to the engine when all its audio is here
  --media       the audio, named by SHA-256, under the first two characters of the name
  --journal     the folder the engine writes what it played to (its --journal): every
                clip is reported to the cloud when it goes on air and when it has left
                it, and waits in --data while the cloud cannot be reached. Without it
                nothing that aired is reported
  --reserve-mb  this much of the disk stays free; audio the box does not need now makes way
                for new. Without it 2048
  --systems     a new system the cloud offers is fetched into this folder once all the
                audio is here, and at its moment root is asked there to install it and
                start the box again (tinbox-system-install.path). Only a box started from
                a Tinbox disk takes one. Without it no new system is taken
  --live-sound  a command that prints what the box plays as MP3, run by sh while someone
                listens to the box from afar: the agent asks the cloud every 5 s whether
                someone does, and sends what the command prints a second at a time while
                they do. Without it the box cannot be listened to
  --access      with --tunnel-key: the agent sends the tunnel's public key (the file
  --tunnel-key  --tunnel-key, which root made) to the cloud every 5 minutes, and writes
                what it answers into this folder (wanted): the box's tunnel to the gate
                and the keys that may log in to its SSH, for root to put in place
                (tinbox-access.path). Without them the box is not reached from afar

Told to stop (SIGTERM, or SIGINT from a keyboard), it ends; a file is picked up where it
stopped the next time. Started by systemd as a service of the kind notify, it says when it
has started and that it is still going, as often as the unit's WatchdogSec asks.

sync does the same once, without looking at the machine: it ends when the box holds
everything the cloud wants and the cloud has everything the box had to report (0), or
when something is in the way (1). Without --journal it reports nothing.";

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
    /// `sync` ended with reports the cloud does not have.
    NotReported,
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
            Self::NotReported => f.write_str("the box has reports the cloud does not have"),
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
/// code is read from when none is given, and the report goes to `out`. Nobody is told how
/// `run` goes: see [`run_watched`].
pub fn run(
    args: impl IntoIterator<Item = String>,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    run_watched(args, input, out, &Supervisor::none())
}

/// [`run`] as the program itself does it: `run` tells `supervisor` (the system that
/// started it, if one did) that it has started, is still going and stops.
pub fn run_watched(
    args: impl IntoIterator<Item = String>,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
    supervisor: &Supervisor,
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
        Some("who") => {
            let flags = Flags::parse(args, &["data"], &[])?;
            let identity = Identity::load(Path::new(flags.need("data")?))?;
            writeln!(
                out,
                "{name} ({box_id}), a box of station {station}, at {cloud}",
                name = identity.name,
                box_id = identity.box_id.as_str(),
                station = identity.station_id,
                cloud = identity.cloud,
            )
            .map_err(CliError::Report)
        }
        Some("look") => {
            let flags = Flags::parse(args, &["media"], &[])?;
            let seen = LinuxMachine::new(flags.need("media")?).look();
            for (metric, value) in seen.readings() {
                writeln!(out, "{metric} {value}").map_err(CliError::Report)?;
            }
            Ok(())
        }
        Some(command @ ("run" | "sync")) => keep(command == "sync", args, out, supervisor),
        Some(other) => Err(CliError::Usage(format!("unknown command: {other}"))),
    }
}

/// The folders `run` and `sync` work in, as their command line names them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folders {
    /// The agent's own: who this box is, and what waits to be reported.
    pub data: PathBuf,
    /// The engine's `--state`.
    pub state: PathBuf,
    /// The engine's `--media`.
    pub media: PathBuf,
    /// The engine's `--journal`. Without it nothing that aired is reported.
    pub journal: Option<PathBuf>,
    /// Bytes of the disk that stay free. `None`: what the agent keeps free by itself.
    pub reserve_bytes: Option<u64>,
    /// Where a new system is fetched to and asked for. Without it none is taken.
    pub systems: Option<PathBuf>,
    /// The command that prints what the box plays as MP3, while someone listens. Without it
    /// the box cannot be listened to.
    pub live_sound: Option<String>,
    /// Where the tunnel's key is read and what root is to put in place is written. Without
    /// it the box is not reached from afar.
    pub access: Option<AccessFolders>,
}

/// What the words after `run` (or `sync`) ask for. Also how the box's own unit is held to
/// what the agent takes: a unit that asks for something the agent does not know fails a
/// test, not a start at the station.
pub fn parse_keep(args: impl IntoIterator<Item = String>) -> Result<Folders, CliError> {
    let flags = Flags::parse(
        args.into_iter(),
        &[
            "data",
            "state",
            "media",
            "journal",
            "reserve-mb",
            "systems",
            "live-sound",
            "access",
            "tunnel-key",
        ],
        &[],
    )?;
    Ok(Folders {
        data: PathBuf::from(flags.need("data")?),
        state: PathBuf::from(flags.need("state")?),
        media: PathBuf::from(flags.need("media")?),
        journal: flags.get("journal").map(PathBuf::from),
        reserve_bytes: flags
            .number("reserve-mb", "megabytes")?
            .map(|megabytes| megabytes.saturating_mul(1024 * 1024)),
        systems: flags.get("systems").map(PathBuf::from),
        live_sound: match flags.get("live-sound") {
            Some(command) if command.trim().is_empty() => {
                return Err(CliError::Usage("--live-sound is empty".to_owned()));
            }
            other => other.map(str::to_owned),
        },
        access: match (flags.get("tunnel-key"), flags.get("access")) {
            (Some(key), Some(folder)) => Some(AccessFolders::new(key, folder)),
            (None, None) => None,
            _ => {
                return Err(CliError::Usage(
                    "--access and --tunnel-key go together".to_owned(),
                ));
            }
        },
    })
}

/// `run` and `sync`: keeps the box in step and reports what it played, until stopped or
/// (`once`) until there is nothing left to do.
fn keep(
    once: bool,
    args: impl Iterator<Item = String>,
    out: &mut dyn Write,
    supervisor: &Supervisor,
) -> Result<(), CliError> {
    let Folders {
        data,
        state,
        media,
        journal,
        reserve_bytes,
        systems,
        live_sound,
        access,
    } = parse_keep(args)?;
    let mut settings = Settings::default();
    if let Some(bytes) = reserve_bytes {
        settings.reserve_bytes = bytes;
    }
    let data = data.as_path();
    let identity = Identity::load(data)?;
    let cloud = HttpCloud::new(&identity.cloud)?;
    // Listening in has a session of its own, as reporting has: `sync` never listens.
    let live = live_sound.filter(|_| !once).map(|command| {
        (
            Session::new(cloud.clone(), identity.clone()),
            ShellRecorder::new(command),
        )
    });
    // And the way in from afar, beside them: `sync` never asks for it.
    let access = access
        .filter(|_| !once)
        .map(|folders| (Session::new(cloud.clone(), identity.clone()), folders));
    // `run` always has something to report: how the box is doing, and how much of the
    // audio it is to play it has. `sync` only reports what aired, so without a journal it
    // leaves the outbox alone.
    let (audio_told, audio) = watch::channel(None);
    // And where it is with a new system, on a box that takes one.
    let (system_told, system) = watch::channel(None);
    let bundles = systems
        .as_ref()
        .map(|folder| Media::new(folder.join(systems::BUNDLES)));
    let reporting = (!once || journal.is_some()).then(|| Reporting {
        cloud: cloud.clone(),
        identity: identity.clone(),
        data: data.to_owned(),
        journal,
        machine: (!once).then(|| LinuxMachine::new(&media)),
        audio: (!once).then_some(audio),
        system: bundles.filter(|_| !once).map(|bundles| (system, bundles)),
    });
    introduce(&identity, out).map_err(CliError::Report)?;
    let running = os_release::system_version(Path::new("/"));
    let mut sync = Sync::new(
        Session::new(cloud, identity).with_system(running.clone()),
        Media::new(media),
        StateFolder::new(state),
        RealDisk,
        settings,
        Box::new(random),
    );
    if !once {
        sync.tell_audio(audio_told);
        sync.tell_system(system_told);
    }
    if let Some(folder) = systems {
        sync.take_systems(
            NewSystems::new(folder, systems::TRIED, running, boot_id()).with_trial(on_trial()),
        );
    }
    let runtime = runtime()?;
    if once {
        let in_step = runtime
            .block_on(sync_once(&mut sync, &time_of_day, out))
            .map_err(CliError::Report)?;
        let reported = match &reporting {
            Some(reporting) => runtime
                .block_on(report_once(reporting, &time_of_day, out))
                .map_err(CliError::Report)?,
            None => true,
        };
        return match (in_step, reported) {
            (true, true) => Ok(()),
            (false, _) => Err(CliError::NotInStep),
            (true, false) => Err(CliError::NotReported),
        };
    }
    runtime.block_on(async {
        // Asked for before the first step, so no signal is missed.
        let mut ended = signal(SignalKind::terminate()).map_err(CliError::Start)?;
        let mut interrupted = signal(SignalKind::interrupt()).map_err(CliError::Start)?;
        let told = async {
            tokio::select! {
                _ = ended.recv() => {}
                _ = interrupted.recv() => {}
            }
        };
        if let Some(every) = supervisor.alive_every() {
            writeln!(out, "watched: a sign of life every {} s", every.as_secs())
                .map_err(CliError::Report)?;
        }
        let stop = until_told(told, supervisor);
        // On the heap: everything the agent does at once is a large future, made once.
        let sides = (reporting.as_ref(), live, access);
        Box::pin(keep_running(&mut sync, sides, out, stop))
            .await
            .map_err(CliError::Report)
    })
}

/// What `run` does beside keeping in step: report, listen in, keep the way in from afar.
type Sides<'a> = (
    Option<&'a Reporting<HttpCloud>>,
    Option<(Session<HttpCloud>, ShellRecorder)>,
    Option<(Session<HttpCloud>, AccessFolders)>,
);

/// The first line of `run` and `sync`: which box this is, and where its cloud is.
fn introduce(identity: &Identity, out: &mut dyn Write) -> io::Result<()> {
    writeln!(
        out,
        "tinbox-agent {AGENT_VERSION}: {name} ({box_id}), a box of station {station}, \
         with the cloud at {address}",
        name = identity.name,
        box_id = identity.box_id.as_str(),
        station = identity.station_id,
        address = identity.cloud,
    )
}

/// `run` once it has started: keeps the box in step, reports, reads the devices and, given a
/// command for it, lets the box be listened to, side by side, until `stop` is done.
async fn keep_running(
    sync: &mut Sync<HttpCloud, RealDisk>,
    (reporting, live, access): Sides<'_>,
    out: &mut dyn Write,
    stop: impl Future<Output = ()>,
) -> io::Result<()> {
    let shared = RefCell::new(out);
    let (mut for_work, mut for_live, mut for_access) =
        (Shared(&shared), Shared(&shared), Shared(&shared));
    let work = async {
        match reporting {
            // A box that runs and reports also reads the station's devices.
            Some(reporting) => {
                let mut asker = Snmp::default();
                keep_going_reading(
                    sync,
                    reporting,
                    &mut asker,
                    &time_of_day,
                    &mut for_work,
                    stop,
                )
                .await
            }
            None => keep_going(sync, None, &time_of_day, &mut for_work, stop).await,
        }
    };
    let listening = async {
        match live {
            Some((mut session, mut recorder)) => {
                keep_live(&mut session, &mut recorder, &time_of_day, &mut for_live).await
            }
            None => std::future::pending().await,
        }
    };
    let reached = async {
        match access {
            Some((mut session, folders)) => {
                keep_access(&mut session, &folders, &time_of_day, &mut for_access).await
            }
            None => std::future::pending().await,
        }
    };
    // Listening in and the way in from afar take their turns beside the rest, which goes
    // first. Neither ends but when what it says cannot be written.
    tokio::select! {
        biased;
        ended = work => ended,
        failed = listening => match failed {
            Err(e) => Err(e),
        },
        failed = reached => match failed {
            Err(e) => Err(e),
        },
    }
}

/// Whether GRUB started this machine on trial of the system it runs (`tinbox.trial=this` on
/// the kernel's command line, `box/image`'s start.cfg).
fn on_trial() -> bool {
    std::fs::read_to_string("/proc/cmdline").is_ok_and(|line| {
        line.split_whitespace()
            .any(|word| word == "tinbox.trial=this")
    })
}

/// This start of the machine, as the kernel names it: empty where it does not.
fn boot_id() -> String {
    std::fs::read_to_string("/proc/sys/kernel/random/boot_id")
        .map(|id| id.trim().to_owned())
        .unwrap_or_default()
}

/// What `run` goes on until: being `told` to stop. On the way it tells the supervisor that
/// the agent has started, then that it is still going as often as the supervisor asks,
/// and at the end that it stops.
///
/// The agent is one thread, and this waits on it next to the work: a sign of life says
/// that the thread turns. It stops coming when the thread hangs in something that has no
/// end (a disk that does not answer), which is when starting the agent again helps.
pub async fn until_told(told: impl Future<Output = ()>, supervisor: &Supervisor) {
    let mut told = pin!(told);
    let mut pulse = supervisor.alive_every().map(|every| {
        let mut pulse = tokio::time::interval(every);
        // A thread that was held up owes one sign of life, not one for every turn missed.
        pulse.set_missed_tick_behavior(MissedTickBehavior::Delay);
        pulse
    });
    supervisor.ready();
    loop {
        tokio::select! {
            biased;
            () = &mut told => break,
            () = beat(pulse.as_mut()) => {
                supervisor.alive();
            }
        }
    }
    supervisor.stopping();
}

/// The next time a sign of life is due; never, without a pulse.
async fn beat(pulse: Option<&mut Interval>) {
    match pulse {
        Some(pulse) => {
            pulse.tick().await;
        }
        None => std::future::pending().await,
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

/// What reporting needs: whose reports, where they are kept, where the engine writes what
/// it played, and the machine whose numbers go along.
#[derive(Debug, Clone)]
pub struct Reporting<C> {
    pub cloud: C,
    pub identity: Identity,
    /// The agent's own folder; the outbox is in it.
    pub data: PathBuf,
    /// The engine's journal. Without it nothing that aired is reported.
    pub journal: Option<PathBuf>,
    /// The machine to measure. Without it how the box is doing is not reported.
    pub machine: Option<LinuxMachine>,
    /// How much of the audio is here, as the sync tells it; reported with the machine's
    /// numbers.
    pub audio: Option<watch::Receiver<Option<AudioCount>>>,
    /// Where the box is with a new system, as the sync tells it, and where its bundles are.
    pub system: Option<(watch::Receiver<Option<SystemProgress>>, Media)>,
}

impl<C: Cloud + Clone> Reporting<C> {
    /// Opens the outbox and says what it found.
    fn open(&self, out: &mut dyn Write) -> io::Result<Result<Reports<C>, OutboxError>> {
        let (outbox, opened) =
            match Outbox::open(&self.data, &self.identity.box_id, Box::new(random_id)) {
                Ok(opened) => opened,
                Err(e) => return Ok(Err(e)),
            };
        let name = outbox.id().as_str();
        match opened {
            Opened::Kept => writeln!(
                out,
                "reports: outbox {name}; entries waiting for the cloud: {}",
                outbox.waiting().unwrap_or(0)
            )?,
            Opened::First if self.journal.is_some() => writeln!(
                out,
                "reports: a new outbox, {name}; what airs from now on is reported"
            )?,
            Opened::First => writeln!(
                out,
                "reports: a new outbox, {name}; without --journal only how the box is \
                 doing is reported, nothing that airs"
            )?,
            Opened::OtherBox => writeln!(
                out,
                "reports: the outbox was another box's; what it held is dropped, and a new \
                 one is made, {name}"
            )?,
            Opened::Broken => writeln!(
                out,
                "reports: the outbox could not be read; it is kept as {BROKEN_FILE}, what \
                 had not reached the cloud is lost, and a new one is made, {name}"
            )?,
        }
        let mut reports = Reports::new(
            Session::new(self.cloud.clone(), self.identity.clone())
                .with_system(os_release::system_version(Path::new("/"))),
            outbox,
            self.journal.clone(),
        );
        if let Some(machine) = &self.machine {
            let mut health = Health::new(Box::new(machine.clone()));
            if let Some(audio) = &self.audio {
                health = health.with_audio(audio.clone());
            }
            if let Some((system, bundles)) = &self.system {
                health = health.with_system(system.clone(), bundles.clone());
            }
            reports.watch_health(health);
        }
        Ok(Ok(reports))
    }
}

/// An outbox that could not be opened is tried again this often.
const OPEN_EVERY: Duration = Duration::from_mins(1);

/// Does one step of reporting and prints what it says.
async fn one_report<C: Cloud>(
    reports: &mut Reports<C>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<Pace> {
    let mut failed = None;
    let pace = reports
        .step(wall(), random(), &mut |note| {
            if failed.is_none()
                && let Err(e) = writeln!(out, "{note}")
            {
                failed = Some(e);
            }
        })
        .await;
    match failed {
        Some(e) => Err(e),
        None => Ok(pace),
    }
}

/// Reports until there is nothing to do at once. True when the cloud has everything the
/// box had to report; false when something is in the way.
pub async fn report_once<C: Cloud + Clone>(
    reporting: &Reporting<C>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<bool> {
    let mut reports = match reporting.open(out)? {
        Ok(reports) => reports,
        Err(e) => {
            writeln!(out, "reports: {e}")?;
            return Ok(false);
        }
    };
    while one_report(&mut reports, wall, out).await? == Pace::Again {}
    let waiting = reports.outbox().waiting().ok();
    if waiting == Some(0) && !reports.held_up() {
        writeln!(out, "the cloud has everything this box had to report")?;
        return Ok(true);
    }
    match waiting {
        Some(waiting) => writeln!(out, "reports: entries the cloud does not have: {waiting}")?,
        None => writeln!(out, "reports: the outbox cannot be read")?,
    }
    Ok(false)
}

/// Reports what the engine played for as long as it is polled. It ends only when what
/// happens can no longer be printed. An outbox that cannot be opened is said once and
/// tried again every minute: the box is kept in step all the same.
pub async fn keep_reporting<C: Cloud + Clone>(
    reporting: &Reporting<C>,
    readings: Option<mpsc::Receiver<Reading>>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<Infallible> {
    let mut said = None;
    let mut reports = loop {
        match reporting.open(out)? {
            Ok(reports) => break reports,
            Err(e) => {
                let why = e.to_string();
                if said.as_ref() != Some(&why) {
                    writeln!(
                        out,
                        "reports: {why}; nothing is reported until it can be, \
                         tried again every minute"
                    )?;
                    said = Some(why);
                }
                tokio::time::sleep(OPEN_EVERY).await;
            }
        }
    };
    if let Some(readings) = readings {
        reports.take_readings(readings);
    }
    loop {
        match one_report(&mut reports, wall, out).await? {
            // The other side of the agent gets its turn in between.
            Pace::Again => tokio::task::yield_now().await,
            Pace::Rest(wait) => tokio::time::sleep(wait).await,
        }
    }
}

/// One report for two sides of the agent that take turns on one thread. A line is written
/// in one go, between two waits, so lines never mix.
struct Shared<'a, 'b>(&'a RefCell<&'b mut dyn Write>);

impl Shared<'_, '_> {
    fn with<T>(&self, write: impl FnOnce(&mut dyn Write) -> io::Result<T>) -> io::Result<T> {
        // Nothing holds the report while it waits, so it is always free here.
        let mut out = self
            .0
            .try_borrow_mut()
            .map_err(|_| io::Error::other("the report is in use"))?;
        write(&mut **out)
    }
}

impl Write for Shared<'_, '_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.with(|out| out.write(bytes))
    }

    fn write_all(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.with(|out| out.write_all(bytes))
    }

    fn flush(&mut self) -> io::Result<()> {
        self.with(|out| out.flush())
    }
}

/// Keeps the box in step and, given what that needs, reports what it played, side by
/// side, until `until` is done.
pub async fn keep_going<C: Cloud + Clone, D: Disk>(
    sync: &mut Sync<C, D>,
    reporting: Option<&Reporting<C>>,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
    until: impl Future<Output = ()>,
) -> io::Result<()> {
    let Some(reporting) = reporting else {
        return keep_in_step(sync, wall, out, until).await;
    };
    let shared = RefCell::new(out);
    let (mut for_sync, mut for_reports) = (Shared(&shared), Shared(&shared));
    tokio::select! {
        biased;
        ended = keep_in_step(sync, wall, &mut for_sync, until) => ended,
        failed = keep_reporting(reporting, None, wall, &mut for_reports) => match failed {
            Err(e) => Err(e),
        },
    }
}

/// Keeps the box in step, reports, and reads the station's devices through `asker`, side
/// by side, until `until` is done. What the manifest lists of devices goes from the side
/// that keeps in step to the side that reads them; what is read goes to the side that
/// reports, [`WAITING`] readings at most on the way.
pub async fn keep_going_reading<C: Cloud + Clone, D: Disk, A: Ask>(
    sync: &mut Sync<C, D>,
    reporting: &Reporting<C>,
    asker: &mut A,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
    until: impl Future<Output = ()>,
) -> io::Result<()> {
    let (listed, plans) = watch::channel(Plans::default());
    sync.tell_devices(listed);
    let (read, readings) = mpsc::channel(WAITING);
    let shared = RefCell::new(out);
    let (mut for_sync, mut for_reports, mut for_devices) =
        (Shared(&shared), Shared(&shared), Shared(&shared));
    tokio::select! {
        biased;
        ended = keep_in_step(sync, wall, &mut for_sync, until) => ended,
        failed = keep_reporting(reporting, Some(readings), wall, &mut for_reports) => {
            match failed {
                Err(e) => Err(e),
            }
        }
        failed = keep_reading(plans, asker, wall, &read, &mut for_devices) => match failed {
            Err(e) => Err(e),
        },
    }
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

    use std::{cell::Cell, fs, rc::Rc};

    use tinbox_system::Listener;
    use tinbox_testkit::Scratch;

    use tinbox_contract::box_v1::BoxMetric;
    use tinbox_control::{encode, journal::file_name};

    use super::*;
    use crate::{
        devices::tests::{Devices, TX, listed_transmitter, looks},
        outbox::tests::aired,
        testing::{
            BOX, COMMUNITY, FakeCloud, Fault, STATION, bytes_of, date, day_log, manifest, t0,
        },
    };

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
        for command in ["enrol --url", "run  --data", "sync --data", "--journal"] {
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
        assert_eq!(
            usage_of(&[
                "run", "--data", "/d", "--state", "/s", "--media", "/m", "--access", "/a"
            ]),
            "--access and --tunnel-key go together"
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
                "BKDFG HJXLN PRSTV",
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

    #[test]
    fn a_box_says_who_it_is_and_never_its_key() {
        let scratch = Scratch::new("agent-cli-who").unwrap();
        let data = scratch.path().to_str().unwrap();

        // A machine that is nobody's box yet says so, as an error of its own kind.
        let (result, out) = run_words(&["who", "--data", data], "");
        assert!(
            matches!(
                result,
                Err(CliError::Identity(IdentityError::NotEnrolled(_)))
            ),
            "{result:?}"
        );
        assert_eq!(out, "");

        let (_cloud, identity) = FakeCloud::with_box();
        identity.save(scratch.path()).unwrap();
        let (result, out) = run_words(&["who", "--data", data], "");
        result.unwrap();
        assert_eq!(
            out,
            format!("Rack ({BOX}), a box of station {STATION}, at https://cloud.tinbox.test\n")
        );
        // What the file keeps besides is the box's key, and that stays in the file.
        let kept: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(scratch.join(IDENTITY_FILE)).unwrap())
                .unwrap();
        let key = kept["secretKey"].as_str().unwrap();
        assert!(key.len() >= 43 && !out.contains(key));

        assert_eq!(usage_of(&["who"]), "--data is missing");
        assert_eq!(
            usage_of(&["who", "--data", data, "--replace"]),
            "unknown option: --replace"
        );
    }

    #[test]
    fn look_prints_what_the_machine_says_of_itself_and_needs_no_box_for_it() {
        let scratch = Scratch::new("agent-cli-look").unwrap();
        let media = scratch.path().to_str().unwrap();
        // Nobody's box, no cloud: a look is a look.
        let (result, out) = run_words(&["look", "--media", media], "");
        result.unwrap();
        let told: Vec<(BoxMetric, f64)> = out
            .lines()
            .map(|line| {
                let (name, value) = line.split_once(' ').unwrap();
                (name.parse().unwrap(), value.parse().unwrap())
            })
            .collect();
        assert!(told.iter().all(|(_, value)| value.is_finite()), "{out}");
        // The disk under the scratch folder is real on any machine; the rest is this
        // machine's own, and is told once at most.
        let of = |metric: BoxMetric| told.iter().filter(|(told, _)| *told == metric).count();
        assert_eq!(of(BoxMetric::DiskTotalBytes), 1, "{out}");
        assert!(of(BoxMetric::UsbSoundCards) <= 1, "{out}");
        // A count is printed as one: "usb_sound_cards 1", which a script can compare.
        assert!(
            out.lines()
                .filter(|line| line.starts_with("usb_sound_cards "))
                .all(|line| !line.contains('.')),
            "{out}"
        );

        assert_eq!(usage_of(&["look"]), "--media is missing");
        assert_eq!(
            usage_of(&["look", "--media", media, "--data", media]),
            "unknown option: --data"
        );
    }

    /// A box and a cloud that holds one day with one song.
    fn rig(name: &str) -> (Scratch, FakeCloud, Sync<FakeCloud, RealDisk>) {
        let (scratch, cloud, sync, _) = rig_that_reports(name);
        (scratch, cloud, sync)
    }

    /// The same, with what reporting needs: the agent's folder `data` and the engine's
    /// journal `journal`, neither of them there yet. The machine is not measured.
    fn rig_that_reports(
        name: &str,
    ) -> (
        Scratch,
        FakeCloud,
        Sync<FakeCloud, RealDisk>,
        Reporting<FakeCloud>,
    ) {
        let scratch = Scratch::new(&format!("agent-cli-{name}")).unwrap();
        let (cloud, identity) = FakeCloud::with_box();
        let song = cloud.store(&bytes_of(1, 3000));
        cloud
            .inner()
            .days
            .insert(date("2027-01-11"), day_log("2027-01-11", 1, &[&song], None));
        cloud.publish(manifest(&[("2027-01-11", 1)], &[], &[], &[(&song, 3000)]));
        let reporting = Reporting {
            cloud: cloud.clone(),
            identity: identity.clone(),
            data: scratch.join("data"),
            journal: Some(scratch.join("journal")),
            machine: None,
            audio: None,
            system: None,
        };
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
        (scratch, cloud, sync, reporting)
    }

    /// The engine writes down clips that left the air (each a line of its journal).
    fn airs(reporting: &Reporting<FakeCloud>, range: std::ops::Range<u64>) {
        let folder = reporting.journal.as_deref().unwrap();
        std::fs::create_dir_all(folder).unwrap();
        let mut journal = std::fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(folder.join(file_name(1)))
            .unwrap();
        for n in range {
            journal
                .write_all(encode(&aired(n)).unwrap().as_bytes())
                .unwrap();
        }
    }

    /// The items the cloud was told about, in the order of their numbers, whatever the
    /// outbox is called.
    fn reported(cloud: &FakeCloud) -> Vec<String> {
        let inner = cloud.inner();
        assert!(inner.outboxes.len() <= 1, "{:?}", inner.outboxes.keys());
        inner
            .outboxes
            .values()
            .flat_map(|entries| entries.values())
            .map(|entry| entry["itemId"].as_str().unwrap().to_owned())
            .collect()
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

    /// What a supervisor was told, in order.
    fn heard(listener: &Listener) -> Vec<String> {
        let mut heard = Vec::new();
        while let Some(message) = listener.next(Duration::from_millis(20)).unwrap() {
            heard.push(message);
        }
        heard
    }

    #[tokio::test(start_paused = true)]
    async fn run_tells_the_system_that_runs_it_that_it_started_is_going_and_stops() {
        let (scratch, _cloud, mut sync) = rig("run-watched");
        let listener = Listener::at(scratch.join("notify")).unwrap();
        // Asked for a sign of life within two minutes: one is due every minute.
        let supervisor = Supervisor::new(Some(listener.name()), Some("120000000"), None, 1);
        assert_eq!(supervisor.alive_every(), Some(Duration::from_mins(1)));
        let mut out = Vec::new();
        // Stopped after two and a half minutes: alive at once, after one and after two.
        let told = tokio::time::sleep(Duration::from_secs(150));
        keep_in_step(&mut sync, &t0, &mut out, until_told(told, &supervisor))
            .await
            .unwrap();
        assert_eq!(lines(&out).last(), Some(&"stopped"));
        assert_eq!(
            heard(&listener),
            [
                "READY=1",
                "WATCHDOG=1",
                "WATCHDOG=1",
                "WATCHDOG=1",
                "STOPPING=1"
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_system_that_asks_for_no_sign_of_life_hears_the_start_and_the_stop() {
        let (scratch, _cloud, mut sync) = rig("run-unwatched");
        let listener = Listener::at(scratch.join("notify")).unwrap();
        let supervisor = Supervisor::new(Some(listener.name()), None, None, 1);
        let mut out = Vec::new();
        let told = tokio::time::sleep(Duration::from_hours(1));
        keep_in_step(&mut sync, &t0, &mut out, until_told(told, &supervisor))
            .await
            .unwrap();
        assert_eq!(heard(&listener), ["READY=1", "STOPPING=1"]);

        // And a program started by hand runs and stops the same, telling nobody.
        let told = tokio::time::sleep(Duration::from_mins(1));
        keep_in_step(
            &mut sync,
            &t0,
            &mut out,
            until_told(told, &Supervisor::none()),
        )
        .await
        .unwrap();
        assert_eq!(heard(&listener), [] as [&str; 0]);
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
    async fn run_reports_what_aired_while_it_keeps_the_box_in_step() {
        let (_scratch, cloud, mut sync, reporting) = rig_that_reports("run-reports");
        std::fs::create_dir_all(&reporting.data).unwrap();
        let mut out = Vec::new();
        let stop = tokio::time::sleep(Duration::from_secs(50));
        let (ended, ()) = tokio::join!(
            keep_going(&mut sync, Some(&reporting), &t0, &mut out, stop),
            async {
                // The engine plays a clip to its end now and then.
                for n in 0..3 {
                    tokio::time::sleep(Duration::from_secs(12)).await;
                    airs(&reporting, n..n + 1);
                }
            }
        );
        ended.unwrap();
        assert_eq!(reported(&cloud), ["itm_0", "itm_1", "itm_2"]);
        let lines = lines(&out);
        // Keeping in step comes first whenever both have something to do.
        assert_eq!(lines[0], "new manifest: 1 days, 1 files, 1 to fetch");
        assert_eq!(lines[2], "day 2027-01-11 version 1 is live");
        assert!(
            lines[3].starts_with("reports: a new outbox, ")
                && lines[3].ends_with("; what airs from now on is reported"),
            "{lines:?}"
        );
        assert_eq!(lines.last(), Some(&"stopped"));
        // Reporting that goes well says nothing.
        assert_eq!(lines.len(), 5, "{lines:?}");
        // Each side signed in for itself and asks for what is its own.
        let calls = cloud.calls();
        let count = |what: &str| calls.iter().filter(|call| call.starts_with(what)).count();
        assert_eq!(count("token"), 2);
        assert_eq!(count("outbox"), 3);
        assert_eq!(count("manifest"), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn run_reports_how_the_box_is_doing_also_without_a_journal() {
        let (scratch, cloud, mut sync, reporting) = rig_that_reports("run-health");
        std::fs::create_dir_all(&reporting.data).unwrap();
        // A made-up machine that says how long it has been up and has no sensors and no
        // sound card; its disk is the real one under the scratch folder.
        std::fs::create_dir_all(scratch.join("proc")).unwrap();
        std::fs::write(scratch.join("proc/uptime"), "86461.07 340112.51\n").unwrap();
        let reporting = Reporting {
            journal: None,
            machine: Some(LinuxMachine::under(scratch.path(), scratch.path())),
            audio: None,
            system: None,
            ..reporting
        };
        let mut out = Vec::new();
        // Three and a half minutes: four looks at the machine.
        let stop = tokio::time::sleep(Duration::from_secs(210));
        keep_going(&mut sync, Some(&reporting), &t0, &mut out, stop)
            .await
            .unwrap();
        let inner = cloud.inner();
        let entries: Vec<&serde_json::Value> = inner
            .outboxes
            .values()
            .flat_map(|entries| entries.values())
            .collect();
        let metrics: Vec<&str> = entries
            .iter()
            .map(|entry| entry["metric"].as_str().unwrap())
            .collect();
        // Told once: nothing moved enough in these minutes to be told again.
        assert_eq!(
            metrics,
            [
                "disk_free_bytes",
                "disk_total_bytes",
                "uptime_s",
                "usb_sound_cards"
            ],
            "{entries:?}"
        );
        for entry in &entries {
            assert_eq!(entry["kind"], "reading");
            assert_eq!(entry["source"], "box");
        }
        assert_eq!(entries[2]["value"], 86_461.07);
        let lines = lines(&out);
        let about_reports: Vec<&&str> = lines
            .iter()
            .filter(|line| line.starts_with("reports: "))
            .collect();
        assert_eq!(about_reports.len(), 1, "{lines:?}");
        assert!(
            about_reports[0].ends_with(
                "; without --journal only how the box is doing is reported, nothing that airs"
            ),
            "{lines:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn without_reporting_the_box_is_kept_in_step_and_needs_no_outbox() {
        let (scratch, cloud, mut sync, _) = rig_that_reports("run-no-reports");
        let mut out = Vec::new();
        let stop = tokio::time::sleep(Duration::from_secs(30));
        keep_going(&mut sync, None, &t0, &mut out, stop)
            .await
            .unwrap();
        assert_eq!(lines(&out).last(), Some(&"stopped"));
        assert!(!scratch.join("data").exists());
        assert!(reported(&cloud).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn an_outbox_that_cannot_be_opened_is_tried_again_and_the_box_kept_in_step() {
        let (_scratch, cloud, mut sync, reporting) = rig_that_reports("run-no-outbox");
        let mut out = Vec::new();
        let stop = tokio::time::sleep(Duration::from_mins(4));
        let (ended, ()) = tokio::join!(
            keep_going(&mut sync, Some(&reporting), &t0, &mut out, stop),
            async {
                // The agent's folder is not there for the first two and a half minutes.
                tokio::time::sleep(Duration::from_secs(150)).await;
                std::fs::create_dir_all(&reporting.data).unwrap();
                tokio::time::sleep(Duration::from_mins(1)).await;
                airs(&reporting, 0..2);
            }
        );
        ended.unwrap();
        let lines = lines(&out);
        let about_reports: Vec<&&str> = lines
            .iter()
            .filter(|line| line.starts_with("reports: "))
            .collect();
        assert_eq!(about_reports.len(), 2, "{lines:?}");
        assert!(
            about_reports[0].starts_with("reports: the outbox cannot be read or written: ")
                && about_reports[0]
                    .ends_with("; nothing is reported until it can be, tried again every minute"),
            "{lines:?}"
        );
        assert!(
            about_reports[1].starts_with("reports: a new outbox, "),
            "{lines:?}"
        );
        assert!(lines.contains(&"day 2027-01-11 version 1 is live"));
        assert_eq!(reported(&cloud), ["itm_0", "itm_1"]);
    }

    #[tokio::test(start_paused = true)]
    async fn sync_reports_what_waits_and_says_whether_the_cloud_has_it_all() {
        let (_scratch, cloud, _sync, reporting) = rig_that_reports("sync-reports");
        std::fs::create_dir_all(&reporting.data).unwrap();
        let mut out = Vec::new();
        assert!(report_once(&reporting, &t0, &mut out).await.unwrap());
        assert!(cloud.calls().is_empty());

        airs(&reporting, 0..2);
        assert!(report_once(&reporting, &t0, &mut out).await.unwrap());
        assert_eq!(reported(&cloud), ["itm_0", "itm_1"]);

        airs(&reporting, 2..3);
        cloud.fail("challenge", Fault::Unreachable);
        assert!(!report_once(&reporting, &t0, &mut out).await.unwrap());
        // The agent's folder gone: nothing to report from.
        std::fs::remove_dir_all(&reporting.data).unwrap();
        assert!(!report_once(&reporting, &t0, &mut out).await.unwrap());

        let lines = lines(&out);
        assert!(lines[0].starts_with("reports: a new outbox, "), "{lines:?}");
        assert_eq!(lines[1], "the cloud has everything this box had to report");
        assert!(
            lines[2].starts_with("reports: outbox ")
                && lines[2].ends_with("; entries waiting for the cloud: 0"),
            "{lines:?}"
        );
        assert_eq!(lines[3], "the cloud has everything this box had to report");
        assert_eq!(lines[5], "reports: entries the cloud does not have: 1");
        assert!(
            lines[6].starts_with("reports: the outbox cannot be read or written: "),
            "{lines:?}"
        );
        assert_eq!(lines.len(), 7, "{lines:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn a_report_that_cannot_be_written_ends_the_reporting_too() {
        struct Full(usize);
        impl Write for Full {
            fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
                // Room for the first line, then no more.
                if self.0 == 0 {
                    return Err(io::ErrorKind::BrokenPipe.into());
                }
                self.0 -= 1;
                Ok(bytes.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let (_scratch, _cloud, mut sync, reporting) = rig_that_reports("reports-shut");
        let never = std::future::pending();
        let ended = keep_going(&mut sync, Some(&reporting), &t0, &mut Full(1), never).await;
        assert_eq!(ended.unwrap_err().kind(), io::ErrorKind::BrokenPipe);
    }

    /// The cloud lists these devices from now on, next to what the box holds already.
    fn lists(cloud: &FakeCloud, devices: Vec<tinbox_contract::box_v1::DevicePlan>) {
        let song = cloud.store(&bytes_of(1, 3000));
        let mut listed = manifest(&[("2027-01-11", 1)], &[], &[], &[(&song, 3000)]);
        listed.devices = devices;
        cloud.publish(listed);
    }

    #[tokio::test(start_paused = true)]
    async fn run_reads_the_station_s_devices_and_reports_what_it_read() {
        let (_scratch, cloud, mut sync, reporting) = rig_that_reports("run-devices");
        std::fs::create_dir_all(&reporting.data).unwrap();
        // A transmitter, asked every seven seconds.
        let mut transmitter = listed_transmitter();
        transmitter.every_s = 7;
        lists(&cloud, vec![transmitter]);
        let devices = Devices::new();
        devices.gives(TX, &[200.0, 81.0]);
        let mut asker = devices.clone();
        let mut out = Vec::new();
        let stop = tokio::time::sleep(Duration::from_secs(65));
        let (ended, ()) = tokio::join!(
            keep_going_reading(&mut sync, &reporting, &mut asker, &t0, &mut out, stop),
            async {
                tokio::time::sleep(Duration::from_secs(16)).await;
                devices.gives(TX, &[200.0, 83.0]);
                // The cloud takes the transmitter off the list: the box hears of it at
                // its next look at the manifest, forty seconds in.
                tokio::time::sleep(Duration::from_secs(14)).await;
                lists(&cloud, Vec::new());
            }
        );
        ended.unwrap();
        assert_eq!(
            devices.asked(),
            looks(&[(TX, 0), (TX, 7), (TX, 14), (TX, 21), (TX, 28), (TX, 35)])
        );
        let inner = cloud.inner();
        let told: Vec<(&str, &str, f64)> = inner
            .outboxes
            .values()
            .flat_map(|entries| entries.values())
            .map(|entry| {
                assert_eq!(entry["kind"], "reading");
                (
                    entry["source"].as_str().unwrap(),
                    entry["metric"].as_str().unwrap(),
                    entry["value"].as_f64().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            told,
            [
                (TX, "answers", 1.0),
                (TX, "forward_power_w", 100.0),
                (TX, "temperature_c", 41.0),
                (TX, "temperature_c", 43.0),
            ]
        );
        let lines = lines(&out);
        let about_devices: Vec<&&str> = lines
            .iter()
            .filter(|line| line.starts_with("devices: "))
            .collect();
        assert_eq!(
            about_devices,
            [&"devices: reading 1", &"devices: none to read"],
            "{lines:?}"
        );
        assert_eq!(lines.last(), Some(&"stopped"));
        // Nothing that was printed holds the device's community.
        assert!(!lines.iter().any(|line| line.contains(COMMUNITY)));
    }

    #[tokio::test(start_paused = true)]
    async fn a_report_that_cannot_be_written_ends_the_reading_of_devices_too() {
        struct Shut;
        impl Write for Shut {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                Err(io::ErrorKind::BrokenPipe.into())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let (_scratch, _cloud, mut sync, reporting) = rig_that_reports("devices-shut");
        let mut asker = Devices::new();
        let never = std::future::pending();
        let ended =
            keep_going_reading(&mut sync, &reporting, &mut asker, &t0, &mut Shut, never).await;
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
