//! Keeping the box in step with the cloud.
//!
//! The cloud says what the box should hold (the manifest): the coming days, the newest
//! bulletins, the emergency list and every file all of that plays. The agent fetches what
//! is missing and gives the engine a day, a bulletin or an emergency clip only when its
//! audio is on the disk. What the engine has stays as it is until its replacement is whole,
//! so a slow or broken line never takes anything off the air.
//!
//! [`Sync::step`] does one thing at a time: ask for the manifest when it is time, fetch the
//! logs of the days that changed, give the engine what is ready, fetch one file. Between
//! files it looks at the manifest again, so a bulletin that comes in during a long catch-up
//! is fetched next and not last.
//!
//! A disk that cannot hold all of it is kept for whole days, the nearest first ([`room`]).
//! Only what those play is fetched, and everything else makes way for it when it must.

use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet},
    fmt, io,
    time::Duration,
};

use chrono::{DateTime, Days, NaiveDate, Utc};
use tinbox_contract::box_v1::{DayLog, FeedEdition, FileRef, Manifest, Sha256};
use tokio::{sync::watch, time::Instant};

use crate::{
    backoff::{Backoff, LONGEST},
    cloud::{Body, Cloud, CloudError, FileReply, ManifestReply},
    devices::Plans,
    plan::{Have, Plan, files_of, plan},
    room::{self, Room},
    session::Session,
    store::{Disk, Live, Media, StateFolder},
    systems::{NewSystems, SystemProgress},
    vitals::AudioCount,
};

/// How the agent goes about it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Settings {
    /// The manifest is asked for this often.
    pub poll_every: Duration,
    /// This much of the disk stays free: audio that is not kept makes way before it is touched.
    pub reserve_bytes: u64,
    /// A file that arrives broken this often is left until the manifest changes.
    pub tries: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            poll_every: Duration::from_secs(20),
            reserve_bytes: 2 * 1024 * 1024 * 1024,
            tries: 3,
        }
    }
}

/// Where a fetched file goes: the audio the engine plays, or a new system.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Target {
    Media,
    Systems,
}

/// When the cloud lists a day at another version than the log it then gives, the manifest
/// is asked for again after this long.
const STALE_WAIT: Duration = Duration::from_secs(2);

/// Something that happened, for whoever reads the agent's log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Note {
    /// The cloud does not answer. Said once, until it answers again.
    Unreachable(String),
    /// The cloud answers again.
    Reachable,
    /// The cloud does not know this box (any more). The box keeps what it has.
    SignedOut,
    /// A new manifest came in.
    Manifest {
        days: usize,
        files: usize,
        to_fetch: usize,
    },
    /// The cloud's days moved on while they were being fetched; asking again.
    Stale,
    /// The engine was given a day's log.
    Day { date: NaiveDate, version: u64 },
    /// A day that is over was taken out of the engine's folder.
    DayRemoved(NaiveDate),
    /// The engine was given the bulletins: this many.
    Editions(usize),
    /// The engine was given the emergency list: this many clips of the list's whole length.
    Filler { here: usize, of: usize },
    /// A file came in whole. `from` is where the download was picked up.
    Fetched {
        sha256: Sha256,
        bytes: u64,
        from: u64,
    },
    /// The cloud does not have a file it lists. Nothing waits for it.
    FileMissing(Sha256),
    /// A file did not arrive as the file its name says. `given_up` after the last try.
    FileBroken {
        sha256: Sha256,
        why: &'static str,
        given_up: bool,
    },
    /// Something plays a file the manifest does not list.
    Unlisted(usize),
    /// The disk has room for so many of the listed days. Said when it is not all of them,
    /// when that number changes, and when all of them fit again.
    Room { days: usize, of: usize },
    /// A day ahead was taken from the engine: its audio made way for what plays sooner.
    DayTakenBack(NaiveDate),
    /// Audio that nothing plays any more, or nothing for days, was removed to make room.
    Removed { files: usize, bytes: u64 },
    /// There is no room for a file, and nothing left to remove. `reserve` is what must stay
    /// free besides.
    DiskFull {
        needed: u64,
        free: u64,
        reserve: u64,
    },
    /// The new system the cloud offers is here, and root was asked to install it and start
    /// the machine again from it.
    SystemAsked { version: String },
    /// A new system did not work, or RAUC would not take it: the box is on the system it had,
    /// and will not ask for that one again.
    SystemGivenUp { version: String },
    /// Anything else that went wrong, in words.
    Problem(String),
}

impl fmt::Display for Note {
    #[allow(clippy::too_many_lines, reason = "one arm a note, each a sentence")]
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SystemAsked { version } => {
                write!(
                    f,
                    "system {version} is here: asked to install it and start again from it"
                )
            }
            Self::SystemGivenUp { version } => write!(
                f,
                "system {version} did not work here: the box stays on the system it has and will not take that one again"
            ),
            Self::Unreachable(why) => write!(f, "the cloud cannot be reached: {why}"),
            Self::Reachable => f.write_str("the cloud answers again"),
            Self::SignedOut => f.write_str(
                "the cloud does not know this box (any more); playing on with what is here",
            ),
            Self::Manifest {
                days,
                files,
                to_fetch,
            } => write!(
                f,
                "new manifest: {days} days, {files} files, {to_fetch} to fetch"
            ),
            Self::Stale => f.write_str("the days changed while fetching them; asking again"),
            Self::Day { date, version } => write!(f, "day {date} version {version} is live"),
            Self::DayRemoved(date) => write!(f, "day {date} is over and was removed"),
            Self::Editions(count) => write!(f, "bulletins are live: {count}"),
            Self::Filler { here, of } => write!(f, "emergency list is live: {here} of {of} clips"),
            Self::Fetched {
                sha256,
                bytes,
                from: 0,
            } => write!(
                f,
                "fetched {sha256} ({bytes} bytes)",
                sha256 = &sha256[..12]
            ),
            Self::Fetched {
                sha256,
                bytes,
                from,
            } => write!(
                f,
                "fetched {sha256} ({bytes} bytes, picked up at {from})",
                sha256 = &sha256[..12]
            ),
            Self::FileMissing(sha256) => write!(
                f,
                "the cloud lists {sha256} and does not have it",
                sha256 = &sha256[..12]
            ),
            Self::FileBroken {
                sha256,
                why,
                given_up,
            } => write!(
                f,
                "{sha256} arrived broken ({why}){then}",
                sha256 = &sha256[..12],
                then = if *given_up {
                    "; leaving it until the manifest changes"
                } else {
                    ""
                }
            ),
            Self::Unlisted(count) => write!(
                f,
                "{count} files are played and not listed by the manifest; they cannot be fetched"
            ),
            Self::Room { days: 0, .. } => {
                f.write_str("the disk has no room for a whole day: only the emergency list is kept")
            }
            Self::Room { days, of } if days == of => {
                write!(f, "the disk has room for all {of} days again")
            }
            Self::Room { days, of } => write!(
                f,
                "the disk has room for the first {days} of {of} days; the others come when it is their turn"
            ),
            Self::DayTakenBack(date) => {
                write!(
                    f,
                    "day {date} was taken back: its audio makes way for what plays sooner"
                )
            }
            Self::Removed { files, bytes } => {
                write!(f, "removed {files} files ({bytes} bytes) to make room")
            }
            Self::DiskFull {
                needed,
                free,
                reserve: 0,
            } => write!(
                f,
                "the disk is full: {needed} bytes needed, {free} free, nothing left to remove"
            ),
            Self::DiskFull {
                needed,
                free,
                reserve,
            } => write!(
                f,
                "the disk is full: {needed} bytes needed besides the {reserve} kept free, \
                 {free} free, nothing left to remove"
            ),
            Self::Problem(what) => f.write_str(what),
        }
    }
}

/// What a step came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Something was done and there may be more: step again.
    Again,
    /// Not done, and nothing is wrong: step again after this long.
    Soon(Duration),
    /// The box holds everything the cloud wants. Look again after this long.
    Idle(Duration),
    /// Something is in the way (no line, no room, a refusal). Try again after this long.
    Waiting(Duration),
}

/// What the cloud wants the box to hold, and how far the box is.
#[derive(Debug)]
struct Wanted {
    etag: Option<String>,
    manifest: Manifest,
    /// The manifest's file list by name.
    sizes: HashMap<Sha256, u64>,
    /// The logs of the listed days, at the listed versions, as far as fetched.
    logs: BTreeMap<NaiveDate, DayLog>,
    /// Listed files known to be whole on the disk.
    here: HashSet<Sha256>,
    /// Listed files that will not come while this manifest stands.
    never: HashSet<Sha256>,
    /// How often a file arrived broken.
    broken: HashMap<Sha256, u32>,
    said_unlisted: bool,
    said_full: bool,
    said_stale: bool,
}

/// Why a step stopped short.
enum Halt {
    Cloud(CloudError),
    Disk(io::Error),
    /// Said already; wait and try again.
    Wait,
    /// No room on the disk, said already. Looked at again with the next manifest.
    Full,
}

impl From<CloudError> for Halt {
    fn from(e: CloudError) -> Self {
        Self::Cloud(e)
    }
}

impl From<io::Error> for Halt {
    fn from(e: io::Error) -> Self {
        Self::Disk(e)
    }
}

/// The agent's work of keeping the box in step.
pub struct Sync<C, D> {
    session: Session<C>,
    media: Media,
    state: StateFolder,
    disk: D,
    settings: Settings,
    /// A number for the spread of waits.
    random: Box<dyn FnMut() -> u32>,
    backoff: Backoff,
    /// What the engine has now.
    live: Live,
    wanted: Option<Wanted>,
    next_poll: Instant,
    /// Said that the cloud is out of reach, and not yet that it is back.
    outage: bool,
    /// Said that the cloud does not know this box.
    signed_out: bool,
    /// Said that the cloud sent another station's manifest.
    said_other_station: bool,
    /// So many of the listed days had room when that was last said; `None` while all do.
    said_room: Option<usize>,
    /// Who reads the station's devices, when anyone does: told what every manifest lists.
    devices: Option<watch::Sender<Plans>>,
    /// Where a new system is fetched to and asked for, on a box that can take one.
    systems: Option<NewSystems>,
    /// Who reports how much of the audio is here, when anyone does.
    audio: Option<watch::Sender<Option<AudioCount>>>,
    /// Who reports where the box is with a new system, when anyone does.
    system: Option<watch::Sender<Option<SystemProgress>>>,
}

impl<C, D> fmt::Debug for Sync<C, D> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Sync")
            .field("media", &self.media)
            .field("state", &self.state)
            .field("settings", &self.settings)
            .finish_non_exhaustive()
    }
}

impl<C: Cloud, D: Disk> Sync<C, D> {
    /// Starts from what the state folder holds: a box that starts again does not fetch what
    /// it has.
    pub fn new(
        session: Session<C>,
        media: Media,
        state: StateFolder,
        disk: D,
        settings: Settings,
        random: Box<dyn FnMut() -> u32>,
    ) -> Self {
        let live = state.load();
        Self {
            session,
            media,
            state,
            disk,
            settings,
            random,
            backoff: Backoff::default(),
            live,
            wanted: None,
            next_poll: Instant::now(),
            outage: false,
            signed_out: false,
            said_other_station: false,
            said_room: None,
            devices: None,
            systems: None,
            audio: None,
            system: None,
        }
    }

    /// From now on, where the box is with a new system is told to `to` at every step that
    /// looks at the offer: fetching, waiting, asked, on trial, kept, given up.
    pub fn tell_system(&mut self, to: watch::Sender<Option<SystemProgress>>) {
        self.system = Some(to);
    }

    /// From now on, how much of the audio that plays is here is told to `to` at every step
    /// that works it out: the files the manifest lists, and those still to fetch.
    pub fn tell_audio(&mut self, to: watch::Sender<Option<AudioCount>>) {
        self.audio = Some(to);
    }

    /// From now on a new system the cloud offers is fetched into `systems` and asked for at
    /// its moment. Without this the offer is left: the box takes no new system.
    pub fn take_systems(&mut self, systems: NewSystems) {
        self.systems = Some(systems);
    }

    /// From now on, what every manifest lists of the station's devices is told to `to`.
    /// Without this the devices of a manifest are dropped: nobody reads them.
    pub fn tell_devices(&mut self, to: watch::Sender<Plans>) {
        self.devices = Some(to);
    }

    /// Does the next thing. `wall` is the time of day, for the expiry of tokens only.
    pub async fn step(&mut self, wall: DateTime<Utc>, say: &mut dyn FnMut(Note)) -> Step {
        if !self.outage {
            let result = self.advance(wall, say).await;
            return self.conclude(result, say);
        }
        // During an outage what a step says is held until the step is over, so that "the
        // cloud answers again" comes before what it then did. A step says a handful of things.
        let mut held = Vec::new();
        let result = self.advance(wall, &mut |note| held.push(note)).await;
        if result.is_ok() {
            self.outage = false;
            say(Note::Reachable);
        }
        for note in held {
            say(note);
        }
        self.conclude(result, say)
    }

    fn conclude(&mut self, result: Result<Step, Halt>, say: &mut dyn FnMut(Note)) -> Step {
        match result {
            Ok(step) => {
                self.backoff.reset();
                self.signed_out = false;
                step
            }
            Err(Halt::Cloud(CloudError::Unauthorised)) => {
                if !self.signed_out {
                    self.signed_out = true;
                    say(Note::SignedOut);
                }
                Step::Waiting(LONGEST)
            }
            Err(Halt::Cloud(CloudError::Unreachable(why))) => {
                if !self.outage {
                    self.outage = true;
                    say(Note::Unreachable(why));
                }
                Step::Waiting(self.backoff.next((self.random)()))
            }
            Err(Halt::Cloud(other)) => {
                say(Note::Problem(other.to_string()));
                Step::Waiting(self.backoff.next((self.random)()))
            }
            Err(Halt::Disk(e)) => {
                say(Note::Problem(format!("the disk: {e}")));
                Step::Waiting(self.backoff.next((self.random)()))
            }
            Err(Halt::Wait) => Step::Waiting(self.backoff.next((self.random)())),
            // The cloud is fine: the manifest is still asked for when it is time, so a new
            // bulletin (which may use the room kept free) still comes in.
            Err(Halt::Full) => Step::Waiting(self.until_poll().max(Duration::from_secs(1))),
        }
    }

    async fn advance(
        &mut self,
        wall: DateTime<Utc>,
        say: &mut dyn FnMut(Note),
    ) -> Result<Step, Halt> {
        if Instant::now() >= self.next_poll {
            self.poll(wall, say).await?;
            self.next_poll = Instant::now() + self.settings.poll_every;
        }
        let Some(mut wanted) = self.wanted.take() else {
            return Ok(Step::Idle(self.until_poll()));
        };
        let result = self.work(&mut wanted, wall, say).await;
        self.wanted = Some(wanted);
        result
    }

    fn until_poll(&self) -> Duration {
        self.next_poll.saturating_duration_since(Instant::now())
    }

    /// Asks what the box should hold.
    async fn poll(&mut self, wall: DateTime<Utc>, say: &mut dyn FnMut(Note)) -> Result<(), Halt> {
        let etag = self.wanted.as_ref().and_then(|wanted| wanted.etag.clone());
        let reply = self
            .session
            .ask(wall, async |cloud, token| {
                cloud.manifest(token, etag.as_deref()).await
            })
            .await?;
        if let Some(systems) = &mut self.systems {
            systems.reached()?;
        }
        let ManifestReply::New { manifest, etag } = reply else {
            return Ok(());
        };
        if manifest.station_id.as_str() != self.session.identity().station_id {
            if !self.said_other_station {
                self.said_other_station = true;
                say(Note::Problem(
                    "the cloud sent what another station should hold; leaving it".into(),
                ));
            }
            return Ok(());
        }
        self.said_other_station = false;
        self.adopt(*manifest, etag, say)?;
        Ok(())
    }

    /// Takes a new manifest in place of the one before.
    fn adopt(
        &mut self,
        mut manifest: Manifest,
        etag: Option<String>,
        say: &mut dyn FnMut(Note),
    ) -> Result<(), Halt> {
        // The devices leave the manifest here and go to whoever reads them, in a form that
        // cannot print their communities. Nothing else of the agent ever holds one.
        let plans = Plans::of(&std::mem::take(&mut manifest.devices));
        if let Some(devices) = &self.devices {
            devices.send_if_modified(|held| {
                let news = *held != plans;
                if news {
                    *held = plans;
                }
                news
            });
        }
        let before = self.wanted.take();
        let sizes: HashMap<Sha256, u64> = manifest
            .files
            .iter()
            .map(|file| (file.sha256.clone(), file.size_bytes))
            .collect();

        // Logs the box has at the versions now listed: fetched for the manifest before, or
        // with the engine already.
        let mut known = before.as_ref().map(|w| w.logs.clone()).unwrap_or_default();
        for (date, log) in &self.live.days {
            known.entry(*date).or_insert_with(|| log.clone());
        }
        let logs: BTreeMap<NaiveDate, DayLog> = manifest
            .days
            .iter()
            .filter_map(|listed| {
                let log = known.remove(&*listed.date)?;
                (log.version == listed.version).then_some((*listed.date, log))
            })
            .collect();

        // What was whole stays whole; the disk is asked only about names that are new.
        let was_here = before.map(|w| w.here).unwrap_or_default();
        let here: HashSet<Sha256> = sizes
            .iter()
            .filter(|(sha256, size)| {
                was_here.contains(*sha256) || self.media.size_of(sha256) == Some(**size)
            })
            .map(|(sha256, _)| sha256.clone())
            .collect();

        self.media.sweep_parts(&sizes.keys().collect())?;
        say(Note::Manifest {
            days: manifest.days.len(),
            files: manifest.files.len(),
            to_fetch: sizes.len() - here.len(),
        });
        self.wanted = Some(Wanted {
            etag,
            manifest,
            sizes,
            logs,
            here,
            never: HashSet::new(),
            broken: HashMap::new(),
            said_unlisted: false,
            said_full: false,
            said_stale: false,
        });
        Ok(())
    }

    /// Everything after the manifest: logs, what is ready, one file.
    async fn work(
        &mut self,
        wanted: &mut Wanted,
        wall: DateTime<Utc>,
        say: &mut dyn FnMut(Note),
    ) -> Result<Step, Halt> {
        if !self.fetch_logs(wanted, wall, say).await? {
            // The manifest is older than the days: ask again, soon and not at once. A cloud
            // that goes on listing what it does not give is asked at the usual pace, quietly.
            let wait = if wanted.said_stale {
                self.settings.poll_every
            } else {
                wanted.said_stale = true;
                say(Note::Stale);
                STALE_WAIT
            };
            self.next_poll = Instant::now() + wait;
            return Ok(Step::Soon(wait));
        }

        let room = self.share_out(wanted, wall)?;
        self.say_room(room.days, wanted.manifest.days.len(), say);
        // What is not kept is not wanted now: nothing further down knows of it.
        let kept = Manifest {
            station_id: wanted.manifest.station_id.clone(),
            player_version: None,
            days: wanted.manifest.days[..room.days].to_vec(),
            editions: wanted.manifest.editions.clone(),
            filler: room.filler.clone(),
            files: Vec::new(),
            devices: Vec::new(),
            system: None,
        };
        let plan = {
            let media = &self.media;
            let have = |sha256: &Sha256| {
                if wanted.here.contains(sha256) {
                    Have::Yes
                } else if wanted.never.contains(sha256) {
                    Have::Never
                } else if wanted.sizes.contains_key(sha256) || media.size_of(sha256).is_none() {
                    Have::No
                } else {
                    // Not listed, and on the disk from before.
                    Have::Yes
                }
            };
            plan(
                &kept,
                &wanted.sizes,
                &wanted.logs,
                &self.live.editions,
                &have,
            )
        };
        if let Some(audio) = &self.audio {
            let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
            let never = wanted.never.intersection(&room.keep).count();
            let now = Some(AudioCount {
                wanted: count(room.listed.saturating_sub(never)),
                missing: count(plan.fetch.len()),
                days: count(room.days),
            });
            audio.send_if_modified(|told| {
                let moved = *told != now;
                *told = now;
                moved
            });
        }
        if !plan.unlisted.is_empty() && !wanted.said_unlisted {
            wanted.said_unlisted = true;
            say(Note::Unlisted(plan.unlisted.len()));
        }
        self.settle(wanted, &plan, say)?;

        let Some(file) = plan.fetch.first() else {
            // Everything that plays is here: now a new system, if there is one.
            return self.new_system(wanted, &room, wall, say).await;
        };
        self.fetch(wanted, &room, file, Target::Media, wall, say)
            .await?;
        Ok(Step::Again)
    }

    /// What the disk is kept for. Worked out from all it can give to audio: what is free
    /// above the reserve, and what the audio on it takes.
    fn share_out(&self, wanted: &Wanted, wall: DateTime<Utc>) -> Result<Room, Halt> {
        let system = self
            .systems
            .as_ref()
            .zip(wanted.manifest.system.as_ref())
            .filter(|(systems, offer)| {
                systems.wants(offer) && !wanted.never.contains(&offer.file.sha256)
            })
            .map_or(0, |(systems, offer)| {
                let here = systems.bundles().bytes_here(&offer.file.sha256);
                offer.file.size_bytes.saturating_sub(here)
            });
        let to_come = wanted
            .sizes
            .iter()
            .filter(|(sha256, _)| !wanted.here.contains(*sha256))
            .fold(system, |sum, (_, bytes)| sum.saturating_add(*bytes));
        // A new box has no folder yet, and what is not there has no room to tell of.
        self.media.make()?;
        let free = self.disk.free_bytes(self.media.root())?;
        let share = |sizes: &HashMap<Sha256, u64>, room: u64| {
            room::share(
                &wanted.manifest,
                sizes,
                &wanted.logs,
                &self.live,
                room,
                system,
                wall,
            )
        };
        if to_come.saturating_add(self.settings.reserve_bytes) <= free {
            // The usual box: all of it fits, and nobody has to look through the folder.
            return Ok(share(&wanted.sizes, u64::MAX));
        }
        let mut sizes = wanted.sizes.clone();
        let mut room = free.saturating_add(self.media.parts_bytes()?);
        for held in self.media.held()? {
            room = room.saturating_add(held.bytes);
            sizes.entry(held.sha256).or_insert(held.bytes);
        }
        Ok(share(
            &sizes,
            room.saturating_sub(self.settings.reserve_bytes),
        ))
    }

    fn say_room(&mut self, days: usize, of: usize, say: &mut dyn FnMut(Note)) {
        let now = (days < of).then_some(days);
        if now != self.said_room {
            self.said_room = now;
            say(Note::Room { days, of });
        }
    }

    /// A new system: fetched once everything that plays is here, and asked for at its moment.
    async fn new_system(
        &mut self,
        wanted: &mut Wanted,
        room: &Room,
        wall: DateTime<Utc>,
        say: &mut dyn FnMut(Note),
    ) -> Result<Step, Halt> {
        let idle = Step::Idle(self.until_poll());
        let Some(systems) = &self.systems else {
            return Ok(idle);
        };
        if let Some(gone) = systems.look_back()? {
            say(Note::SystemGivenUp {
                version: gone.version.to_string(),
            });
        }
        let offered = wanted.manifest.system.as_ref();
        systems.keep_only(offered.map(|offer| &offer.file.sha256))?;
        if let Some(to) = &self.system {
            tell(to, systems.progress(offered));
        }
        let Some(offer) = offered.filter(|offer| systems.wants(offer)).cloned() else {
            return Ok(idle);
        };
        let file = &offer.file;
        if systems.bundles().size_of(&file.sha256) != Some(file.size_bytes) {
            if wanted.never.contains(&file.sha256) {
                return Ok(idle);
            }
            self.fetch(wanted, room, file, Target::Systems, wall, say)
                .await?;
            return Ok(Step::Again);
        }
        let Some(at) = offer.install_at.as_ref() else {
            return Ok(idle);
        };
        if wall < **at {
            let wait = (**at - wall).to_std().unwrap_or_default();
            return Ok(Step::Idle(self.until_poll().min(wait)));
        }
        if !systems.asked() {
            systems.ask(&offer)?;
            say(Note::SystemAsked {
                version: offer.version.to_string(),
            });
            if let Some(to) = &self.system {
                tell(to, systems.progress(Some(&offer)));
            }
        }
        Ok(idle)
    }

    /// Fetches the log of every listed day the box does not hold at the listed version.
    /// False when the cloud's days are not the ones the manifest lists (any more).
    async fn fetch_logs(
        &mut self,
        wanted: &mut Wanted,
        wall: DateTime<Utc>,
        say: &mut dyn FnMut(Note),
    ) -> Result<bool, Halt> {
        for listed in &wanted.manifest.days {
            let date = *listed.date;
            if wanted.logs.contains_key(&date) {
                continue;
            }
            let log = self
                .session
                .ask(wall, async |cloud, token| cloud.day(token, date).await)
                .await?;
            let Some(log) = log else { return Ok(false) };
            if *log.date != date || log.station_id.as_str() != self.session.identity().station_id {
                say(Note::Problem(format!(
                    "the cloud gave another log than the one of {date}; leaving it"
                )));
                return Err(Halt::Wait);
            }
            if log.version != listed.version {
                return Ok(false);
            }
            wanted.logs.insert(date, log);
        }
        Ok(true)
    }

    /// Gives the engine what is ready and takes away what is over.
    fn settle(
        &mut self,
        wanted: &Wanted,
        plan: &Plan,
        say: &mut dyn FnMut(Note),
    ) -> Result<(), Halt> {
        for date in &plan.ready {
            let Some(log) = wanted.logs.get(date) else {
                continue;
            };
            if self
                .live
                .days
                .get(date)
                .is_some_and(|live| live.version == log.version)
            {
                continue;
            }
            self.state.write_day(log)?;
            self.live.days.insert(*date, log.clone());
            say(Note::Day {
                date: *date,
                version: log.version.get(),
            });
        }

        if !same(&plan.editions, &self.live.editions) {
            self.state.write_editions(&plan.editions)?;
            self.live.editions.clone_from(&plan.editions);
            say(Note::Editions(plan.editions.len()));
        }
        if !same(&plan.filler, &self.live.filler) {
            self.state.write_filler(&plan.filler)?;
            self.live.filler.clone_from(&plan.filler);
            say(Note::Filler {
                here: plan.filler.len(),
                of: wanted.manifest.filler.len(),
            });
        }

        // A day stays one day after the first the cloud still lists: the engine may be
        // playing out its last minutes in another time zone's yesterday.
        if let Some(keep_from) = wanted
            .manifest
            .days
            .first()
            .and_then(|first| first.date.checked_sub_days(Days::new(1)))
        {
            let over: Vec<NaiveDate> = self
                .live
                .days
                .keys()
                .copied()
                .take_while(|date| *date < keep_from)
                .collect();
            for date in over {
                self.state.remove_day(date)?;
                self.live.days.remove(&date);
                say(Note::DayRemoved(date));
            }
        }
        Ok(())
    }

    /// Fetches one file, from where an earlier try stopped.
    async fn fetch(
        &mut self,
        wanted: &mut Wanted,
        room: &Room,
        file: &FileRef,
        into: Target,
        wall: DateTime<Utc>,
        say: &mut dyn FnMut(Note),
    ) -> Result<(), Halt> {
        let sha256 = &file.sha256;
        let size = file.size_bytes;
        let Some(store) = self.store(into) else {
            return Ok(());
        };
        let mut partial = store.resume(sha256)?;
        if partial.len() > size || (partial.len() == size && !partial.is_whole()) {
            partial.restart()?;
        }
        if partial.len() == size && partial.is_whole() {
            // It was whole when the agent stopped, and had not been moved into place.
            self.commit(into, partial)?;
            wanted.here.insert(sha256.clone());
            say(Note::Fetched {
                sha256: sha256.clone(),
                bytes: size,
                from: size,
            });
            return Ok(());
        }
        // A bulletin is small and cannot wait: it may use the room that is kept free.
        let news = wanted
            .manifest
            .editions
            .iter()
            .any(|edition| edition.clip.sha256 == *sha256);
        let reserve = if news { 0 } else { self.settings.reserve_bytes };
        self.make_room(wanted, room, size - partial.len(), reserve, say)?;

        let from = partial.len();
        let reply = self
            .session
            .ask(wall, async |cloud, token| {
                cloud.file(token, sha256, from).await
            })
            .await?;
        let mut body = match reply {
            FileReply::Whole(body) => {
                if !partial.is_empty() {
                    partial.restart()?;
                }
                body
            }
            FileReply::Rest(body) => body,
            FileReply::Missing => {
                drop(partial);
                self.discard(into, sha256)?;
                wanted.never.insert(sha256.clone());
                say(Note::FileMissing(sha256.clone()));
                return Ok(());
            }
            FileReply::PastEnd => {
                // What is here is longer than the file: start over next time.
                drop(partial);
                self.discard(into, sha256)?;
                return Ok(());
            }
        };
        let from = partial.len();

        let mut piece = Vec::new();
        while body.chunk(&mut piece).await? {
            if partial.len() + piece.len() as u64 > size {
                drop(partial);
                self.discard(into, sha256)?;
                self.broken(wanted, sha256, "longer than listed", say);
                return Ok(());
            }
            partial.write(&piece)?;
        }
        if partial.len() < size {
            // The answer ended early and said nothing: the rest is fetched next time.
            return Err(Halt::Cloud(CloudError::Unreachable(
                "a file stopped before its end".into(),
            )));
        }
        if !partial.is_whole() {
            drop(partial);
            self.discard(into, sha256)?;
            self.broken(wanted, sha256, "not the bytes its name says", say);
            return Ok(());
        }
        self.commit(into, partial)?;
        wanted.here.insert(sha256.clone());
        say(Note::Fetched {
            sha256: sha256.clone(),
            bytes: size,
            from,
        });
        Ok(())
    }

    /// Where a file of this kind is kept: none for a new system on a box that takes none.
    fn store(&self, into: Target) -> Option<&Media> {
        match into {
            Target::Media => Some(&self.media),
            Target::Systems => self.systems.as_ref().map(NewSystems::bundles),
        }
    }

    fn commit(&self, into: Target, partial: crate::store::Partial) -> io::Result<()> {
        self.store(into)
            .map_or(Ok(()), |store| store.commit(partial))
    }

    fn discard(&self, into: Target, sha256: &Sha256) -> io::Result<()> {
        self.store(into)
            .map_or(Ok(()), |store| store.discard(sha256))
    }

    fn broken(
        &self,
        wanted: &mut Wanted,
        sha256: &Sha256,
        why: &'static str,
        say: &mut dyn FnMut(Note),
    ) {
        let times = wanted.broken.entry(sha256.clone()).or_insert(0);
        *times += 1;
        let given_up = *times >= self.settings.tries;
        if given_up {
            wanted.never.insert(sha256.clone());
        }
        say(Note::FileBroken {
            sha256: sha256.clone(),
            why,
            given_up,
        });
    }

    /// Makes sure `needed` bytes fit with `reserve` left over, by removing audio the disk is
    /// not kept for: first what the manifest does not list, oldest first, then what only
    /// later days play, the furthest day first.
    fn make_room(
        &mut self,
        wanted: &mut Wanted,
        room: &Room,
        needed: u64,
        reserve: u64,
        say: &mut dyn FnMut(Note),
    ) -> Result<(), Halt> {
        let must_be_free = needed.saturating_add(reserve);
        let mut free = self.disk.free_bytes(self.media.root())?;
        if free >= must_be_free {
            return Ok(());
        }
        // Downloads that were begun for what is not kept now.
        self.media.sweep_parts(&room.keep.iter().collect())?;
        free = free.max(self.disk.free_bytes(self.media.root())?);

        // When each file is first played, by the logs of the days listed.
        let mut first_day: HashMap<&Sha256, NaiveDate> = HashMap::new();
        for (date, log) in &wanted.logs {
            for sha256 in files_of(log) {
                first_day.entry(sha256).or_insert(*date);
            }
        }
        let mut spare: Vec<_> = self
            .media
            .held()?
            .into_iter()
            .filter(|held| !room.keep.contains(&held.sha256))
            .map(|held| {
                let day = first_day.get(&held.sha256).copied();
                (
                    wanted.sizes.contains_key(&held.sha256),
                    Reverse(day),
                    held.since,
                    held,
                )
            })
            .collect();
        spare.sort_by(|a, b| (a.0, a.1, a.2, &a.3.sha256).cmp(&(b.0, b.1, b.2, &b.3.sha256)));

        let (mut files, mut bytes) = (0, 0);
        for (_, _, _, held) in spare {
            if free >= must_be_free {
                break;
            }
            self.take_back_days_with(&held.sha256, say)?;
            self.media.remove(&held.sha256)?;
            wanted.here.remove(&held.sha256);
            files += 1;
            bytes += held.bytes;
            free = self.disk.free_bytes(self.media.root())?;
        }
        if files > 0 {
            say(Note::Removed { files, bytes });
        }
        if free >= must_be_free {
            wanted.said_full = false;
            return Ok(());
        }
        if !wanted.said_full {
            wanted.said_full = true;
            say(Note::DiskFull {
                needed,
                free,
                reserve,
            });
        }
        Err(Halt::Full)
    }

    /// Takes the days that play a file from the engine, before the file goes: a day it has
    /// is a whole one.
    fn take_back_days_with(
        &mut self,
        sha256: &Sha256,
        say: &mut dyn FnMut(Note),
    ) -> Result<(), Halt> {
        let days: Vec<NaiveDate> = self
            .live
            .days
            .iter()
            .filter(|(_, log)| files_of(log).contains(&sha256))
            .map(|(date, _)| *date)
            .collect();
        for date in days {
            self.state.remove_day(date)?;
            self.live.days.remove(&date);
            say(Note::DayTakenBack(date));
        }
        Ok(())
    }

    /// What the engine has now.
    #[must_use]
    pub fn live(&self) -> &Live {
        &self.live
    }
}

/// Whether two lists would be written as the same file.
fn same<T: serde::Serialize>(a: &[T], b: &[T]) -> bool {
    a.len() == b.len()
        && match (serde_json::to_string(a), serde_json::to_string(b)) {
            (Ok(a), Ok(b)) => a == b,
            _ => false,
        }
}

/// The newest bulletin of a feed among those the engine has.
#[must_use]
pub fn edition_of<'a>(live: &'a Live, feed: &str) -> Option<&'a FeedEdition> {
    live.editions
        .iter()
        .find(|edition| edition.feed_id.as_str() == feed)
}

/// Tells where the box is with a new system, when that moved.
fn tell(to: &watch::Sender<Option<SystemProgress>>, now: SystemProgress) {
    let now = Some(now);
    to.send_if_modified(|told| {
        let moved = *told != now;
        if moved {
            told.clone_from(&now);
        }
        moved
    });
}

#[cfg(test)]
mod tests;
