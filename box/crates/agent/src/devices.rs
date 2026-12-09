//! Reading the station's devices: an encoder, a processor, a transmitter, a UPS.
//!
//! The cloud says what to read: the manifest lists, for each device, where it is, how it is
//! asked and which numbers it has ([`Plan`]). The box asks ([`Ask`]; [`crate::snmp`] is the
//! real way) and sends numbers. It never judges them: what a number means is in the
//! device's driver, which stays in the cloud, so a limit changes without touching a box.
//!
//! [`Watch`] decides which numbers are worth sending, the way [`crate::vitals`] does for
//! the box's own: a number goes up the first time, when it moved by its step, and every
//! five minutes while it has not. Next to its numbers every device has one reading the box
//! makes itself, `answers`: 1 when the device answered, and 0 once it has not answered
//! three looks in a row. One missed look is a lost packet; three are a device that is off,
//! unplugged, or asked the wrong way.
//!
//! A plan carries the device's community, which is a secret: [`Community`] never prints
//! itself, and nothing here writes a plan anywhere. Plans are not kept on the disk: a box
//! that starts without the cloud reads no devices until it has a manifest again, and what
//! it would have read could not have been sent in that time anyway.
//!
//! Everything here is bounded: fifty devices, a hundred numbers each, one look at a time.

use std::{
    convert::Infallible,
    fmt,
    io::{self, Write},
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use chrono::{DateTime, Utc};
use tinbox_contract::{
    ANSWERS_METRIC,
    box_v1::{DevicePlan, Metric, ReadingSource, SnmpAccessVersion},
};
use tokio::{
    sync::{mpsc, watch},
    time::Instant,
};

use crate::{outbox::Reading, vitals::SAY_AGAIN_AFTER};

/// As many devices are read; the contract's manifest lists no more.
pub const MOST_DEVICES: usize = 50;

/// As many numbers of one device are asked for; the contract's plan lists no more.
pub const MOST_READINGS: usize = 100;

/// After this many looks in a row without an answer, the cloud is told the device does not
/// answer.
pub const MISSES: u32 = 3;

/// A look that has not ended by itself is given up after this long.
pub const LOOK_AT_MOST: Duration = Duration::from_secs(15);

/// Readings that may wait for the outbox to take them: room for the first look at as many
/// devices as are read, each with all its numbers. A reading that finds no room is left out
/// and comes again at the device's next look.
pub const WAITING: usize = 8192;

/// A device is asked no more often than this, whatever its plan says.
const FASTEST: Duration = Duration::from_secs(5);

/// And no less often than this.
const SLOWEST: Duration = Duration::from_hours(1);

/// With nothing to read, the list of devices is looked at again after this long at the latest.
const IDLE: Duration = Duration::from_hours(1);

/// What a device asks before it answers. A secret: it is never printed, not even for
/// debugging.
#[derive(Clone, PartialEq, Eq)]
pub struct Community(String);

impl Community {
    #[must_use]
    pub const fn as_bytes(&self) -> &[u8] {
        self.0.as_bytes()
    }
}

impl From<&str> for Community {
    fn from(text: &str) -> Self {
        Self(text.to_owned())
    }
}

impl fmt::Debug for Community {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Community(..)")
    }
}

/// The way a device is asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Version {
    V1,
    V2c,
}

/// One number a device has.
#[derive(Debug, Clone, PartialEq)]
pub struct Wanted {
    pub metric: Metric,
    /// Its object identifier in numbers. `None`: one of them is too large to ask for, so
    /// this number is never read.
    pub oid: Option<Vec<u32>>,
    /// The reading is the device's number times `scale`, plus `offset`.
    pub scale: f64,
    pub offset: f64,
    /// How far it must move before it is sent ahead of its turn; 0 is any change.
    pub step: f64,
}

/// What to read from one device, as the manifest says it.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    /// The device's id in the cloud: the `source` of its readings.
    pub id: ReadingSource,
    /// Where it is asked. `None`: the manifest's address is not an IP address with a port.
    pub address: Option<SocketAddr>,
    pub version: Version,
    pub community: Community,
    /// The time from one look to the next.
    pub every: Duration,
    pub readings: Vec<Wanted>,
}

/// `1.3.6.1.2.1.1.3.0` in numbers.
fn arcs(oid: &str) -> Option<Vec<u32>> {
    oid.split('.').map(|arc| arc.parse().ok()).collect()
}

impl Plan {
    /// The contract's plan, with everything checked that this box needs to ask.
    #[must_use]
    pub fn of(plan: &DevicePlan) -> Self {
        let address = plan
            .host
            .parse::<IpAddr>()
            .ok()
            .zip(u16::try_from(plan.port.get()).ok())
            .map(SocketAddr::from);
        let every = u64::try_from(plan.every_s).map_or(FASTEST, Duration::from_secs);
        Self {
            id: plan.device_id.clone(),
            address,
            version: match plan.snmp.version {
                SnmpAccessVersion::V1 => Version::V1,
                SnmpAccessVersion::V2c => Version::V2c,
            },
            community: Community(plan.snmp.community.to_string()),
            every: every.clamp(FASTEST, SLOWEST),
            readings: plan
                .readings
                .iter()
                .take(MOST_READINGS)
                .map(|reading| Wanted {
                    metric: reading.metric.clone(),
                    oid: arcs(&reading.oid),
                    scale: reading.scale,
                    offset: reading.offset,
                    step: reading.step,
                })
                .collect(),
        }
    }
}

/// Every device to read, as the newest manifest listed them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Plans(Arc<[Plan]>);

impl Plans {
    #[must_use]
    pub fn of(devices: &[DevicePlan]) -> Self {
        Self(devices.iter().take(MOST_DEVICES).map(Plan::of).collect())
    }

    #[must_use]
    pub fn list(&self) -> &[Plan] {
        &self.0
    }
}

impl From<Vec<Plan>> for Plans {
    fn from(mut plans: Vec<Plan>) -> Self {
        plans.truncate(MOST_DEVICES);
        Self(plans.into())
    }
}

/// Why a look at a device gave no numbers. Made of this box's own words: nothing a device
/// or a library said is repeated, so a community cannot end up in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unanswered {
    /// Nothing came back in time.
    Silent,
    /// The network did not carry the question.
    Network(io::ErrorKind),
    /// The device said no to the whole question; with the name of its error.
    Refused(&'static str),
    /// Something came back that is not an answer to the question.
    NotUnderstood,
    /// The manifest's address is not one a device can be asked at.
    NoAddress,
}

impl fmt::Display for Unanswered {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Silent => f.write_str("no answer in time"),
            Self::Network(kind) => write!(f, "the network did not carry the question: {kind}"),
            Self::Refused(status) => write!(f, "it refused the question: {status}"),
            Self::NotUnderstood => f.write_str("its answer is not understood"),
            Self::NoAddress => f.write_str("its address is not an IP address"),
        }
    }
}

/// A way to ask a device for its numbers.
#[allow(
    async_fn_in_trait,
    reason = "the agent runs on one thread; nothing here is sent across threads"
)]
pub trait Ask {
    /// One look: the device's own number for each reading of the plan, in the plan's order,
    /// and `None` where the device has none (or none that is a number). An error when the
    /// device did not answer the look at all. It ends by itself within a few seconds.
    async fn ask(&mut self, plan: &Plan) -> Result<Vec<Option<f64>>, Unanswered>;
}

/// Which of a device's readings a number is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Slot {
    /// Whether it answers.
    Answers,
    /// The reading at this place in the plan.
    Number(usize),
}

/// A number worth sending.
#[derive(Debug, Clone, PartialEq)]
pub struct Due {
    pub slot: Slot,
    pub source: ReadingSource,
    pub metric: Metric,
    pub value: f64,
}

/// Something a person has to know, a line each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Note {
    /// The list of devices to read changed.
    Reading { devices: usize },
    /// A device has not answered [`MISSES`] looks in a row.
    Silent {
        id: String,
        address: Option<SocketAddr>,
        why: Unanswered,
    },
    /// It answers again.
    Answers { id: String },
    /// Readings find no room on their way to the outbox.
    Held,
    /// They are taken again.
    Flowing,
}

impl fmt::Display for Note {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Reading { devices: 0 } => f.write_str("devices: none to read"),
            Self::Reading { devices } => write!(f, "devices: reading {devices}"),
            Self::Silent {
                id,
                address: Some(address),
                why,
            } => write!(
                f,
                "devices: {id} at {address} does not answer ({why}); the cloud is told"
            ),
            Self::Silent {
                id,
                address: None,
                why,
            } => write!(
                f,
                "devices: {id} cannot be asked ({why}); the cloud is told"
            ),
            Self::Answers { id } => write!(f, "devices: {id} answers again"),
            Self::Held => f.write_str(
                "devices: readings are not being taken in; they are left out until they are",
            ),
            Self::Flowing => f.write_str("devices: readings are taken in again"),
        }
    }
}

/// One device, and what the cloud was told about it.
#[derive(Debug)]
struct Watched {
    plan: Plan,
    /// Its next look.
    next: Instant,
    /// Looks in a row without an answer.
    misses: u32,
    /// What was last sent about it answering, and when.
    answers: Option<(bool, Instant)>,
    /// What was last sent of each reading, by its place in the plan.
    told: Vec<Option<(f64, Instant)>>,
    /// Said that it does not answer, and not yet that it does again.
    said_silent: bool,
}

impl Watched {
    fn new(plan: Plan, now: Instant) -> Self {
        Self {
            told: vec![None; plan.readings.len()],
            plan,
            next: now,
            misses: 0,
            answers: None,
            said_silent: false,
        }
    }

    /// Whether answering (or not) is worth sending now.
    fn answers_due(&self, answers: bool, now: Instant) -> bool {
        self.answers.is_none_or(|(told, at)| {
            told != answers || now.saturating_duration_since(at) >= SAY_AGAIN_AFTER
        })
    }
}

/// The `answers` reading's name as a metric. The contract's own word always is one.
fn answers_metric() -> Option<Metric> {
    ANSWERS_METRIC.parse().ok()
}

/// The devices being read, and which of their numbers the cloud was told.
#[derive(Debug, Default)]
pub struct Watch {
    /// At most [`MOST_DEVICES`].
    devices: Vec<Watched>,
}

impl Watch {
    /// Takes a new list of devices. A device whose plan is as it was keeps what is known
    /// of it; a new one, or one that is asked another way now, starts from nothing and is
    /// looked at at once. True when the list is not the one before.
    pub fn adopt(&mut self, plans: &Plans, now: Instant) -> bool {
        let same = self.devices.len() == plans.list().len()
            && self
                .devices
                .iter()
                .zip(plans.list())
                .all(|(held, plan)| held.plan == *plan);
        if same {
            return false;
        }
        let mut before = std::mem::take(&mut self.devices);
        self.devices = plans
            .list()
            .iter()
            .take(MOST_DEVICES)
            .map(
                |plan| match before.iter().position(|held| held.plan == *plan) {
                    Some(index) => before.swap_remove(index),
                    None => Watched::new(plan.clone(), now),
                },
            )
            .collect();
        true
    }

    #[must_use]
    pub const fn len(&self) -> usize {
        self.devices.len()
    }

    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.devices.is_empty()
    }

    /// The device whose look is longest overdue, if any is due.
    #[must_use]
    pub fn due(&self, now: Instant) -> Option<usize> {
        self.devices
            .iter()
            .enumerate()
            .filter(|(_, device)| device.next <= now)
            .min_by_key(|(_, device)| device.next)
            .map(|(index, _)| index)
    }

    /// When the next look is due; `None` without devices.
    #[must_use]
    pub fn wake(&self) -> Option<Instant> {
        self.devices.iter().map(|device| device.next).min()
    }

    #[must_use]
    pub fn plan(&self, index: usize) -> Option<&Plan> {
        self.devices.get(index).map(|device| &device.plan)
    }

    /// Takes in how a look at a device ended, and gives the numbers worth sending: those
    /// never sent, those that moved, those that are due again. They count as sent only
    /// once [`Watch::sent`] says so.
    pub fn heard(
        &mut self,
        index: usize,
        outcome: Result<Vec<Option<f64>>, Unanswered>,
        now: Instant,
        say: &mut dyn FnMut(Note),
    ) -> Vec<Due> {
        let Some(device) = self.devices.get_mut(index) else {
            return Vec::new();
        };
        device.next = now + device.plan.every;
        let source = &device.plan.id;
        let mut due = Vec::new();
        let answers = |value: bool| {
            answers_metric().map(|metric| Due {
                slot: Slot::Answers,
                source: source.clone(),
                metric,
                value: if value { 1.0 } else { 0.0 },
            })
        };
        match outcome {
            Err(why) => {
                device.misses = device.misses.saturating_add(1);
                if device.misses < MISSES {
                    return due;
                }
                if !device.said_silent {
                    device.said_silent = true;
                    say(Note::Silent {
                        id: source.to_string(),
                        address: device.plan.address,
                        why,
                    });
                }
                if device.answers_due(false, now) {
                    due.extend(answers(false));
                }
            }
            Ok(numbers) => {
                device.misses = 0;
                if device.said_silent {
                    device.said_silent = false;
                    say(Note::Answers {
                        id: source.to_string(),
                    });
                }
                if device.answers_due(true, now) {
                    due.extend(answers(true));
                }
                let wanted = device.plan.readings.iter().zip(&device.told);
                for (place, ((reading, told), number)) in wanted.zip(numbers).enumerate() {
                    let Some(value) = number
                        .map(|number| number * reading.scale + reading.offset)
                        .filter(|value| value.is_finite())
                    else {
                        continue;
                    };
                    let news = told.is_none_or(|(last, at)| {
                        let moved = (value - last).abs();
                        (moved > 0.0 && moved >= reading.step)
                            || now.saturating_duration_since(at) >= SAY_AGAIN_AFTER
                    });
                    if news {
                        due.push(Due {
                            slot: Slot::Number(place),
                            source: source.clone(),
                            metric: reading.metric.clone(),
                            value,
                        });
                    }
                }
            }
        }
        due
    }

    /// These numbers are on their way: they need not be sent again until they move or
    /// their time comes.
    pub fn sent(&mut self, index: usize, taken: &[Due], now: Instant) {
        let Some(device) = self.devices.get_mut(index) else {
            return;
        };
        for one in taken {
            match one.slot {
                Slot::Answers => device.answers = Some((one.value != 0.0, now)),
                Slot::Number(place) => {
                    if let Some(told) = device.told.get_mut(place) {
                        *told = Some((one.value, now));
                    }
                }
            }
        }
    }
}

/// Reads the devices the manifest lists, for as long as it is polled: each at its own
/// pace, one look at a time, and hands the numbers worth sending to `into` (the outbox's
/// side), stamped with the time of day they were read. It ends only when what happens can
/// no longer be printed.
pub async fn keep_reading<A: Ask>(
    mut plans: watch::Receiver<Plans>,
    asker: &mut A,
    wall: &dyn Fn() -> DateTime<Utc>,
    into: &mpsc::Sender<Reading>,
    out: &mut dyn Write,
) -> io::Result<Infallible> {
    let mut watch = Watch::default();
    // The list was sent anew (or this is the start): it is taken before anything else.
    let mut news = true;
    // The side that keeps in step is gone: what is listed now stays what is read.
    let mut closed = false;
    let mut held = false;
    loop {
        if news || (!closed && plans.has_changed().unwrap_or(false)) {
            news = false;
            let listed = plans.borrow_and_update().clone();
            if watch.adopt(&listed, Instant::now()) {
                writeln!(
                    out,
                    "{}",
                    Note::Reading {
                        devices: watch.len()
                    }
                )?;
            }
        }
        let now = Instant::now();
        let Some(index) = watch.due(now) else {
            let until = watch.wake().unwrap_or(now + IDLE);
            if closed {
                tokio::time::sleep_until(until).await;
            } else {
                tokio::select! {
                    // Waiting for a change marks it as seen: `news` remembers it.
                    changed = plans.changed() => {
                        news = true;
                        closed = changed.is_err();
                    }
                    () = tokio::time::sleep_until(until) => {}
                }
            }
            continue;
        };
        let Some(plan) = watch.plan(index) else {
            continue;
        };
        let outcome = tokio::time::timeout(LOOK_AT_MOST, asker.ask(plan))
            .await
            .unwrap_or(Err(Unanswered::Silent));
        let now = Instant::now();
        let mut notes = Vec::new();
        let due = watch.heard(index, outcome, now, &mut |note| notes.push(note));
        let at = wall();
        let mut taken = Vec::with_capacity(due.len());
        let mut left_out = false;
        for one in due {
            let reading = Reading {
                at,
                source: one.source.clone(),
                metric: one.metric.clone(),
                value: one.value,
            };
            if into.try_send(reading).is_ok() {
                taken.push(one);
            } else {
                left_out = true;
            }
        }
        if left_out && !held {
            held = true;
            notes.push(Note::Held);
        } else if held && !left_out && !taken.is_empty() {
            held = false;
            notes.push(Note::Flowing);
        }
        watch.sent(index, &taken, now);
        for note in notes {
            writeln!(out, "{note}")?;
        }
        // The other sides of the agent get their turn between two looks.
        tokio::task::yield_now().await;
    }
}

#[cfg(test)]
pub(crate) mod tests;
