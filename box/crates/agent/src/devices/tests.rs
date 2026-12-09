//! Which numbers of a device are worth sending, and the reading itself against made-up
//! devices on tokio's paused clock. No test here waits for real time or opens a socket:
//! asking over SNMP for real is in `tests/devices.rs`.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

use std::{cell::RefCell, collections::HashMap, future::pending, num::NonZeroU64, rc::Rc};

use chrono::TimeDelta;
use tinbox_contract::box_v1::DeviceReading;

use super::*;
use crate::testing::{COMMUNITY, device, t0};

pub const TX: &str = "dev_01jeb7k4tq9v3m2x8c5n0p6r1c";
const UPS: &str = "dev_01jeb7k4tq9v3m2x8c5n0p6r1d";
const POWER: &str = "1.3.6.1.4.1.99999.1.1.0";
const HEAT: &str = "1.3.6.1.4.1.99999.1.2.0";
const CHARGE: &str = "1.3.6.1.2.1.33.1.2.4.0";

/// A transmitter as the cloud lists it: its power in half watts, and its heat forty too
/// high.
pub fn listed_transmitter() -> DevicePlan {
    let mut listed = device(TX, &[("forward_power_w", POWER), ("temperature_c", HEAT)]);
    if let [power, heat] = listed.readings.as_mut_slice() {
        power.scale = 0.5;
        power.step = 5.0;
        heat.offset = -40.0;
    }
    listed
}

/// Read every ten seconds: the power is sent when it moved 5 W, the heat at any change.
fn transmitter() -> Plan {
    Plan::of(&listed_transmitter())
}

/// A UPS with one number, read every ten seconds.
fn ups() -> Plan {
    Plan::of(&device(UPS, &[("battery_charge_pct", CHARGE)]))
}

fn secs(seconds: u64) -> Duration {
    Duration::from_secs(seconds)
}

// What the manifest says, made a plan.

#[test]
fn a_plan_is_what_the_manifest_lists_with_the_address_and_the_names_in_numbers() {
    let plan = transmitter();
    assert_eq!(plan.id.as_str(), TX);
    assert_eq!(plan.address, Some("192.0.2.10:161".parse().unwrap()));
    assert_eq!(plan.version, Version::V2c);
    assert_eq!(plan.community.as_bytes(), COMMUNITY.as_bytes());
    assert_eq!(plan.every, secs(10));
    let [power, heat] = plan.readings.as_slice() else {
        panic!("two readings, got {:?}", plan.readings);
    };
    assert_eq!(power.metric.as_str(), "forward_power_w");
    assert_eq!(
        power.oid.as_deref(),
        Some(&[1, 3, 6, 1, 4, 1, 99_999, 1, 1, 0][..])
    );
    assert_eq!((power.scale, power.offset, power.step), (0.5, 0.0, 5.0));
    assert_eq!(heat.metric.as_str(), "temperature_c");
    assert_eq!((heat.scale, heat.offset, heat.step), (1.0, -40.0, 0.0));
}

#[test]
fn a_device_may_be_at_an_ipv6_address_on_another_port_and_speak_version_one() {
    let mut listed = listed_transmitter();
    listed.host = "fd00::10".parse().unwrap();
    listed.port = NonZeroU64::new(1161).unwrap();
    listed.snmp.version = SnmpAccessVersion::V1;
    let plan = Plan::of(&listed);
    assert_eq!(plan.address, Some("[fd00::10]:1161".parse().unwrap()));
    assert_eq!(plan.version, Version::V1);
}

#[test]
fn an_address_that_is_no_ip_address_or_port_leaves_the_device_without_one() {
    for host in ["transmitter.local", "192.0.2.10:161", "192.0.2", "::g"] {
        let mut listed = listed_transmitter();
        listed.host = host.parse().unwrap();
        assert_eq!(Plan::of(&listed).address, None, "{host}");
    }
    let mut listed = listed_transmitter();
    listed.port = NonZeroU64::new(65_536).unwrap();
    assert_eq!(Plan::of(&listed).address, None);
    // The device is still listed, so the cloud hears that it cannot be asked.
    assert_eq!(Plans::of(&[listed]).list().len(), 1);
}

#[test]
fn the_pace_stays_between_five_seconds_and_an_hour_whatever_the_manifest_says() {
    for (every_s, every) in [
        (30, secs(30)),
        (5, secs(5)),
        (1, secs(5)),
        (0, secs(5)),
        (-3, secs(5)),
        (3600, secs(3600)),
        (86_400, secs(3600)),
        (i64::MAX, secs(3600)),
    ] {
        let mut listed = listed_transmitter();
        listed.every_s = every_s;
        assert_eq!(Plan::of(&listed).every, every, "{every_s}");
    }
}

#[test]
fn a_name_with_a_number_too_large_to_ask_for_is_kept_in_its_place_and_never_read() {
    let listed = device(
        TX,
        &[
            ("largest", "1.3.6.1.4294967295.0"),
            ("too_large", "1.3.6.1.4294967296.0"),
            ("after_it", HEAT),
        ],
    );
    let plan = Plan::of(&listed);
    let names: Vec<_> = plan.readings.iter().map(|r| r.oid.as_deref()).collect();
    assert_eq!(names[0], Some(&[1, 3, 6, 1, u32::MAX, 0][..]));
    assert_eq!(names[1], None);
    assert_eq!(names[2], Some(&[1, 3, 6, 1, 4, 1, 99_999, 1, 2, 0][..]));
}

#[test]
fn no_more_devices_and_numbers_are_read_than_the_contract_allows() {
    let many: Vec<DevicePlan> = (0..60)
        .map(|n| device(&format!("dev_{n}"), &[("uptime_s", "1.3.6.1.2.1.1.3.0")]))
        .collect();
    let plans = Plans::of(&many);
    assert_eq!(plans.list().len(), MOST_DEVICES);
    assert_eq!(plans.list().last().unwrap().id.as_str(), "dev_49");
    assert_eq!(
        Plans::from(vec![transmitter(); 60]).list().len(),
        MOST_DEVICES
    );

    let mut wide = listed_transmitter();
    let one = wide.readings.first().unwrap().clone();
    wide.readings = (0..120)
        .map(|n| DeviceReading {
            metric: format!("number_{n}").parse().unwrap(),
            ..one.clone()
        })
        .collect();
    let plan = Plan::of(&wide);
    assert_eq!(plan.readings.len(), MOST_READINGS);
    assert_eq!(plan.readings.last().unwrap().metric.as_str(), "number_99");
}

#[tokio::test(start_paused = true)]
async fn a_community_is_never_printed() {
    let plans = Plans::of(&[listed_transmitter()]);
    let mut watch = Watch::default();
    watch.adopt(&plans, Instant::now());
    let printed = format!("{plans:?} {watch:?} {:?}", Community::from(COMMUNITY));
    assert!(printed.contains("Community(..)"), "{printed}");
    assert!(!printed.contains(COMMUNITY), "{printed}");
    assert!(printed.contains(TX));
}

// Which numbers are worth sending.

/// One look at a device whose numbers are all taken: what was sent (metric and value) and
/// what was said.
fn look(
    watch: &mut Watch,
    index: usize,
    outcome: Result<Vec<Option<f64>>, Unanswered>,
    now: Instant,
) -> (Vec<(String, f64)>, Vec<String>) {
    let mut said = Vec::new();
    let due = watch.heard(index, outcome, now, &mut |note| said.push(note.to_string()));
    watch.sent(index, &due, now);
    let sent = due
        .iter()
        .map(|one| {
            assert_eq!(one.source.as_str(), watch.plan(index).unwrap().id.as_str());
            (one.metric.to_string(), one.value)
        })
        .collect();
    (sent, said)
}

fn sent(pairs: &[(&str, f64)]) -> Vec<(String, f64)> {
    pairs
        .iter()
        .map(|(metric, value)| ((*metric).to_owned(), *value))
        .collect()
}

/// A watch on the transmitter alone, and the instant it starts at.
fn watching(plans: Vec<Plan>) -> (Watch, Instant) {
    let start = Instant::now();
    let mut watch = Watch::default();
    assert!(watch.adopt(&Plans::from(plans), start));
    (watch, start)
}

const NOTHING: (Vec<(String, f64)>, Vec<String>) = (Vec::new(), Vec::new());

#[tokio::test(start_paused = true)]
async fn the_first_look_sends_every_number_scaled_and_that_the_device_answers() {
    let (mut watch, start) = watching(vec![transmitter()]);
    assert_eq!(watch.len(), 1);
    assert!(!watch.is_empty());
    assert_eq!(watch.due(start), Some(0));
    let (numbers, said) = look(&mut watch, 0, Ok(vec![Some(200.0), Some(81.0)]), start);
    assert_eq!(
        numbers,
        sent(&[
            ("answers", 1.0),
            ("forward_power_w", 100.0),
            ("temperature_c", 41.0)
        ])
    );
    assert!(said.is_empty());
    // Its next look is one pace on.
    assert_eq!(watch.due(start + secs(9)), None);
    assert_eq!(watch.wake(), Some(start + secs(10)));
    assert_eq!(watch.due(start + secs(10)), Some(0));
}

#[tokio::test(start_paused = true)]
async fn a_number_is_sent_again_when_it_moved_by_its_step_and_every_five_minutes() {
    let (mut watch, start) = watching(vec![transmitter()]);
    look(&mut watch, 0, Ok(vec![Some(200.0), Some(81.0)]), start);
    // 4.5 W down: under its step. The same heat: no news.
    let at = start + secs(10);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(191.0), Some(81.0)]), at),
        NOTHING
    );
    // 5 W from what was sent (not from what was last read).
    let at = start + secs(20);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(190.0), Some(81.0)]), at).0,
        sent(&[("forward_power_w", 95.0)])
    );
    // A step of 0 is any change at all.
    let at = start + secs(30);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(190.0), Some(81.5)]), at).0,
        sent(&[("temperature_c", 41.5)])
    );
    // Just under five minutes after the first look nothing is due yet.
    let at = start + SAY_AGAIN_AFTER - secs(1);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(190.0), Some(81.5)]), at),
        NOTHING
    );
    // At five minutes: that it answers, which was said at the start. The power was sent 20 s
    // in and the heat 30 s in, so their turn is later.
    let at = start + SAY_AGAIN_AFTER;
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(190.0), Some(81.5)]), at).0,
        sent(&[("answers", 1.0)])
    );
    let at = start + SAY_AGAIN_AFTER + secs(20);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(190.0), Some(81.5)]), at).0,
        sent(&[("forward_power_w", 95.0)])
    );
    let at = start + SAY_AGAIN_AFTER + secs(30);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(190.0), Some(81.5)]), at).0,
        sent(&[("temperature_c", 41.5)])
    );
}

#[tokio::test(start_paused = true)]
async fn a_number_the_device_does_not_give_is_left_out_and_the_rest_is_sent() {
    let (mut watch, start) = watching(vec![transmitter()]);
    // No power; a heat that is no number once scaled.
    assert_eq!(
        look(&mut watch, 0, Ok(vec![None, Some(f64::INFINITY)]), start).0,
        sent(&[("answers", 1.0)])
    );
    assert_eq!(
        look(
            &mut watch,
            0,
            Ok(vec![Some(f64::NAN), Some(81.0)]),
            start + secs(10)
        )
        .0,
        sent(&[("temperature_c", 41.0)])
    );
    // An answer with fewer numbers than were asked for, and one with more.
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(200.0)]), start + secs(20)).0,
        sent(&[("forward_power_w", 100.0)])
    );
    assert_eq!(
        look(
            &mut watch,
            0,
            Ok(vec![Some(200.0), Some(82.0), Some(7.0), Some(8.0)]),
            start + secs(30)
        )
        .0,
        sent(&[("temperature_c", 42.0)])
    );
    assert_eq!(
        look(&mut watch, 0, Ok(Vec::new()), start + secs(40)),
        NOTHING
    );
}

#[tokio::test(start_paused = true)]
async fn three_looks_without_an_answer_tell_the_cloud_and_say_it_once() {
    let (mut watch, start) = watching(vec![transmitter()]);
    look(&mut watch, 0, Ok(vec![Some(200.0), Some(81.0)]), start);
    // One lost packet, and another: nothing yet. Each look is still a pace after the last.
    assert_eq!(
        look(&mut watch, 0, Err(Unanswered::Silent), start + secs(10)),
        NOTHING
    );
    assert_eq!(watch.wake(), Some(start + secs(20)));
    assert_eq!(
        look(&mut watch, 0, Err(Unanswered::Silent), start + secs(20)),
        NOTHING
    );
    let (numbers, said) = look(&mut watch, 0, Err(Unanswered::Silent), start + secs(30));
    assert_eq!(numbers, sent(&[("answers", 0.0)]));
    assert_eq!(
        said,
        [format!(
            "devices: {TX} at 192.0.2.10:161 does not answer (no answer in time); the cloud is told"
        )]
    );
    // It stays silent: nothing more is sent or said until five minutes after.
    for after in [40, 50, 60, 329] {
        let at = start + secs(after);
        assert_eq!(look(&mut watch, 0, Err(Unanswered::Silent), at), NOTHING);
    }
    assert_eq!(
        look(&mut watch, 0, Err(Unanswered::Silent), start + secs(330)),
        (sent(&[("answers", 0.0)]), Vec::new())
    );
    // It answers again: said, sent, and its numbers come when they moved or are due.
    let (numbers, said) = look(
        &mut watch,
        0,
        Ok(vec![Some(200.0), Some(79.0)]),
        start + secs(340),
    );
    assert_eq!(
        numbers,
        sent(&[
            ("answers", 1.0),
            ("forward_power_w", 100.0),
            ("temperature_c", 39.0)
        ])
    );
    assert_eq!(said, [format!("devices: {TX} answers again")]);
    // And going silent after that is news again.
    for after in [350, 360] {
        let at = start + secs(after);
        assert_eq!(look(&mut watch, 0, Err(Unanswered::Silent), at), NOTHING);
    }
    let (numbers, said) = look(
        &mut watch,
        0,
        Err(Unanswered::Refused("genErr")),
        start + secs(370),
    );
    assert_eq!(numbers, sent(&[("answers", 0.0)]));
    assert_eq!(
        said,
        [format!(
            "devices: {TX} at 192.0.2.10:161 does not answer (it refused the question: genErr); the cloud is told"
        )]
    );
}

#[tokio::test(start_paused = true)]
async fn a_look_without_an_answer_now_and_then_is_never_a_silent_device() {
    let (mut watch, start) = watching(vec![transmitter()]);
    look(&mut watch, 0, Ok(vec![Some(200.0), Some(81.0)]), start);
    for round in 0..20 {
        let at = start + secs(10 + round * 30);
        assert_eq!(look(&mut watch, 0, Err(Unanswered::Silent), at), NOTHING);
        let at = at + secs(10);
        assert_eq!(look(&mut watch, 0, Err(Unanswered::Silent), at), NOTHING);
        let (numbers, said) = look(
            &mut watch,
            0,
            Ok(vec![Some(200.0), Some(81.0)]),
            at + secs(10),
        );
        assert!(said.is_empty());
        assert!(!numbers.contains(&("answers".to_owned(), 0.0)));
    }
}

#[tokio::test(start_paused = true)]
async fn a_device_that_never_answered_is_told_as_silent_after_three_looks_too() {
    let mut nowhere = transmitter();
    nowhere.address = None;
    let (mut watch, start) = watching(vec![nowhere]);
    assert_eq!(
        look(&mut watch, 0, Err(Unanswered::NoAddress), start),
        NOTHING
    );
    assert_eq!(
        look(&mut watch, 0, Err(Unanswered::NoAddress), start + secs(10)),
        NOTHING
    );
    let (numbers, said) = look(&mut watch, 0, Err(Unanswered::NoAddress), start + secs(20));
    assert_eq!(numbers, sent(&[("answers", 0.0)]));
    assert_eq!(
        said,
        [format!(
            "devices: {TX} cannot be asked (its address is not an IP address); the cloud is told"
        )]
    );
}

#[tokio::test(start_paused = true)]
async fn a_number_that_was_not_taken_is_due_again_at_the_next_look() {
    let (mut watch, start) = watching(vec![transmitter()]);
    let mut quiet = |_: Note| {};
    let due = watch.heard(0, Ok(vec![Some(200.0), Some(81.0)]), start, &mut quiet);
    assert_eq!(due.len(), 3);
    // Only that it answers found room.
    let taken: Vec<Due> = due
        .into_iter()
        .filter(|one| one.slot == Slot::Answers)
        .collect();
    watch.sent(0, &taken, start);
    let again = watch.heard(
        0,
        Ok(vec![Some(200.0), Some(81.0)]),
        start + secs(10),
        &mut quiet,
    );
    let slots: Vec<Slot> = again.iter().map(|one| one.slot).collect();
    assert_eq!(slots, [Slot::Number(0), Slot::Number(1)]);
    // The same when a silent device could not be told.
    let (mut watch, start) = watching(vec![transmitter()]);
    for look in 0..5 {
        let at = start + secs(look * 10);
        let due = watch.heard(0, Err(Unanswered::Silent), at, &mut quiet);
        assert_eq!(due.len(), usize::from(look >= 2), "look {look}");
    }
}

#[tokio::test(start_paused = true)]
async fn the_device_whose_look_is_longest_overdue_goes_first() {
    let slow = Plan {
        every: secs(30),
        ..ups()
    };
    let (mut watch, start) = watching(vec![transmitter(), slow]);
    assert_eq!(watch.wake(), Some(start));
    // Both are due at the start: the first listed goes first.
    assert_eq!(watch.due(start), Some(0));
    look(&mut watch, 0, Ok(vec![None, None]), start);
    assert_eq!(watch.due(start), Some(1));
    look(&mut watch, 1, Ok(vec![None]), start + secs(1));
    assert_eq!(watch.due(start + secs(1)), None);
    assert_eq!(watch.wake(), Some(start + secs(10)));
    // Much later both are overdue: the one that was due first goes first.
    assert_eq!(watch.due(start + secs(100)), Some(0));
    look(&mut watch, 0, Ok(vec![None, None]), start + secs(100));
    assert_eq!(watch.due(start + secs(100)), Some(1));
    // Nothing listed: nothing due, nothing to wake for.
    let empty = Watch::default();
    assert!(empty.is_empty());
    assert_eq!(empty.due(start), None);
    assert_eq!(empty.wake(), None);
}

#[tokio::test(start_paused = true)]
async fn a_new_list_keeps_what_is_known_of_a_device_that_is_asked_as_before() {
    let (mut watch, start) = watching(vec![transmitter(), ups()]);
    look(&mut watch, 0, Ok(vec![Some(200.0), Some(81.0)]), start);
    look(&mut watch, 1, Ok(vec![Some(100.0)]), start);
    let at = start + secs(5);
    // The same list again is no news.
    assert!(!watch.adopt(&Plans::from(vec![transmitter(), ups()]), at));
    // The other way around, and the transmitter at another address.
    let moved = Plan {
        address: Some("192.0.2.11:161".parse().unwrap()),
        ..transmitter()
    };
    assert!(watch.adopt(&Plans::from(vec![ups(), moved.clone()]), at));
    assert_eq!(watch.plan(0), Some(&ups()));
    assert_eq!(watch.plan(1), Some(&moved));
    // The UPS keeps its pace and what was sent; the transmitter starts from nothing, at once.
    assert_eq!(watch.due(at), Some(1));
    assert_eq!(
        look(&mut watch, 1, Ok(vec![Some(200.0), Some(81.0)]), at)
            .0
            .len(),
        3
    );
    assert_eq!(watch.due(at), None);
    assert_eq!(watch.wake(), Some(start + secs(10)));
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(100.0)]), start + secs(10)),
        NOTHING
    );
    // One device less, then none.
    assert!(watch.adopt(&Plans::from(vec![moved]), at));
    assert_eq!(watch.len(), 1);
    assert_eq!(
        look(
            &mut watch,
            0,
            Ok(vec![Some(200.0), Some(81.0)]),
            at + secs(10)
        ),
        NOTHING
    );
    assert!(watch.adopt(&Plans::default(), at));
    assert!(watch.is_empty());
    assert!(!watch.adopt(&Plans::default(), at));
}

#[tokio::test(start_paused = true)]
async fn a_place_that_is_not_in_the_list_is_nothing() {
    let (mut watch, start) = watching(vec![transmitter()]);
    assert_eq!(watch.plan(1), None);
    let mut said = Vec::new();
    let due = watch.heard(1, Ok(vec![Some(1.0)]), start, &mut |note| said.push(note));
    assert!(due.is_empty() && said.is_empty());
    let stray = Due {
        slot: Slot::Number(9),
        source: TX.parse().unwrap(),
        metric: "temperature_c".parse().unwrap(),
        value: 1.0,
    };
    watch.sent(1, std::slice::from_ref(&stray), start);
    watch.sent(0, &[stray], start);
    assert_eq!(
        look(&mut watch, 0, Ok(vec![Some(200.0), Some(81.0)]), start)
            .0
            .len(),
        3
    );
}

#[test]
fn every_note_reads_as_a_line_for_a_person() {
    let lines = [
        Note::Reading { devices: 0 },
        Note::Reading { devices: 3 },
        Note::Silent {
            id: TX.into(),
            address: Some("[fd00::10]:161".parse().unwrap()),
            why: Unanswered::Network(io::ErrorKind::NetworkUnreachable),
        },
        Note::Silent {
            id: TX.into(),
            address: Some("192.0.2.10:161".parse().unwrap()),
            why: Unanswered::NotUnderstood,
        },
        Note::Silent {
            id: TX.into(),
            address: None,
            why: Unanswered::NoAddress,
        },
        Note::Answers { id: TX.into() },
        Note::Held,
        Note::Flowing,
    ]
    .map(|note| note.to_string());
    assert_eq!(
        lines,
        [
            "devices: none to read".to_owned(),
            "devices: reading 3".to_owned(),
            format!(
                "devices: {TX} at [fd00::10]:161 does not answer (the network did not carry the question: network unreachable); the cloud is told"
            ),
            format!(
                "devices: {TX} at 192.0.2.10:161 does not answer (its answer is not understood); the cloud is told"
            ),
            format!(
                "devices: {TX} cannot be asked (its address is not an IP address); the cloud is told"
            ),
            format!("devices: {TX} answers again"),
            "devices: readings are not being taken in; they are left out until they are".to_owned(),
            "devices: readings are taken in again".to_owned(),
        ]
    );
}

// The reading itself.

/// What a made-up device does when it is asked.
#[derive(Debug, Clone)]
pub enum Does {
    Gives(Vec<Option<f64>>),
    Fails(Unanswered),
    /// The look never ends by itself.
    Hangs,
}

#[derive(Debug)]
struct Script {
    started: Instant,
    does: HashMap<String, Does>,
    /// Every look: at which device, and how many seconds after the start.
    asked: Vec<(String, u64)>,
}

/// Made-up devices by their id. Clones are the same devices, so a test keeps one to look
/// and change while the reader asks the other.
#[derive(Debug, Clone)]
pub struct Devices(Rc<RefCell<Script>>);

impl Devices {
    pub fn new() -> Self {
        Self(Rc::new(RefCell::new(Script {
            started: Instant::now(),
            does: HashMap::new(),
            asked: Vec::new(),
        })))
    }

    pub fn gives(&self, id: &str, numbers: &[f64]) {
        let numbers = numbers.iter().copied().map(Some).collect();
        self.does(id, Does::Gives(numbers));
    }

    pub fn does(&self, id: &str, does: Does) {
        self.0.borrow_mut().does.insert(id.to_owned(), does);
    }

    /// The looks since the last time this was asked.
    pub fn asked(&self) -> Vec<(String, u64)> {
        std::mem::take(&mut self.0.borrow_mut().asked)
    }
}

impl Ask for Devices {
    async fn ask(&mut self, plan: &Plan) -> Result<Vec<Option<f64>>, Unanswered> {
        let does = {
            let mut script = self.0.borrow_mut();
            let after = script.started.elapsed().as_secs();
            script.asked.push((plan.id.to_string(), after));
            script.does.get(plan.id.as_str()).cloned()
        };
        match does {
            Some(Does::Gives(numbers)) => Ok(numbers),
            Some(Does::Fails(why)) => Err(why),
            Some(Does::Hangs) => pending().await,
            // A device no test made up is not there.
            None => Err(Unanswered::Silent),
        }
    }
}

pub fn looks(pairs: &[(&str, u64)]) -> Vec<(String, u64)> {
    pairs
        .iter()
        .map(|(id, after)| ((*id).to_owned(), *after))
        .collect()
}

/// What the reader printed. Clones are the same lines.
#[derive(Debug, Clone, Default)]
struct Lines(Rc<RefCell<Vec<u8>>>);

impl Lines {
    /// The lines since the last time this was asked.
    fn said(&self) -> Vec<String> {
        let bytes = std::mem::take(&mut *self.0.borrow_mut());
        String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect()
    }
}

impl Write for Lines {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.borrow_mut().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// The readings that came out since the last look: device, metric, value, and how many
/// seconds after 06:00 they say they were read.
fn taken(from: &mut mpsc::Receiver<Reading>) -> Vec<(String, String, f64, i64)> {
    let mut all = Vec::new();
    while let Ok(reading) = from.try_recv() {
        all.push((
            reading.source.to_string(),
            reading.metric.to_string(),
            reading.value,
            (reading.at - t0()).num_seconds(),
        ));
    }
    all
}

fn readings(all: &[(&str, &str, f64, i64)]) -> Vec<(String, String, f64, i64)> {
    all.iter()
        .map(|(id, metric, value, after)| ((*id).to_owned(), (*metric).to_owned(), *value, *after))
        .collect()
}

/// Reads the listed devices for as long as `story` takes. The box's clock says 06:00 when
/// it starts.
async fn read_while(
    listed: watch::Receiver<Plans>,
    devices: &Devices,
    into: &mpsc::Sender<Reading>,
    lines: &Lines,
    story: impl Future<Output = ()>,
) {
    let started = Instant::now();
    let wall = move || t0() + TimeDelta::from_std(started.elapsed()).unwrap();
    let mut asker = devices.clone();
    let mut out = lines.clone();
    tokio::select! {
        biased;
        ended = keep_reading(listed, &mut asker, &wall, into, &mut out) => {
            panic!("the reading ended: {ended:?}")
        }
        () = story => {}
    }
}

async fn pass(seconds: u64) {
    tokio::time::sleep(secs(seconds)).await;
}

#[tokio::test(start_paused = true)]
async fn every_device_is_read_at_its_own_pace_and_a_reading_says_when_it_was_read() {
    let devices = Devices::new();
    devices.gives(TX, &[200.0, 81.0]);
    devices.gives(UPS, &[100.0]);
    let slow = Plan {
        every: secs(30),
        ..ups()
    };
    let (_plans, listed) = watch::channel(Plans::from(vec![transmitter(), slow]));
    let (into, mut from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, async {
        pass(25).await;
        devices.gives(TX, &[200.0, 82.0]);
        pass(36).await;
        assert_eq!(
            devices.asked(),
            looks(&[
                (TX, 0),
                (UPS, 0),
                (TX, 10),
                (TX, 20),
                (TX, 30),
                (UPS, 30),
                (TX, 40),
                (TX, 50),
                (TX, 60),
                (UPS, 60),
            ])
        );
        assert_eq!(
            taken(&mut from),
            readings(&[
                (TX, "answers", 1.0, 0),
                (TX, "forward_power_w", 100.0, 0),
                (TX, "temperature_c", 41.0, 0),
                (UPS, "answers", 1.0, 0),
                (UPS, "battery_charge_pct", 100.0, 0),
                (TX, "temperature_c", 42.0, 30),
            ])
        );
        // Five minutes in, what has not moved is said again: each number in its own time.
        pass(240).await;
        assert_eq!(
            taken(&mut from),
            readings(&[
                (TX, "answers", 1.0, 300),
                (TX, "forward_power_w", 100.0, 300),
                (UPS, "answers", 1.0, 300),
                (UPS, "battery_charge_pct", 100.0, 300),
            ])
        );
        pass(30).await;
        assert_eq!(
            taken(&mut from),
            readings(&[(TX, "temperature_c", 42.0, 330)])
        );
    })
    .await;
    assert_eq!(lines.said(), ["devices: reading 2"]);
}

#[tokio::test(start_paused = true)]
async fn a_look_that_never_ends_is_given_up_and_the_other_devices_are_still_read() {
    let devices = Devices::new();
    devices.does(TX, Does::Hangs);
    devices.gives(UPS, &[100.0]);
    let (_plans, listed) = watch::channel(Plans::from(vec![transmitter(), ups()]));
    let (into, mut from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, pass(66)).await;
    // Each look at the transmitter takes the fifteen seconds it is given; the UPS has its
    // turn right after, and both are a pace on from when their look ended.
    assert_eq!(
        devices.asked(),
        looks(&[(TX, 0), (UPS, 15), (TX, 25), (UPS, 40), (TX, 50), (UPS, 65)])
    );
    assert_eq!(
        taken(&mut from),
        readings(&[
            (UPS, "answers", 1.0, 15),
            (UPS, "battery_charge_pct", 100.0, 15),
            (TX, "answers", 0.0, 65),
        ])
    );
    assert_eq!(
        lines.said(),
        [
            "devices: reading 2".to_owned(),
            format!(
                "devices: {TX} at 192.0.2.10:161 does not answer (no answer in time); the cloud is told"
            ),
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_device_that_stops_answering_and_comes_back_is_told_both_times() {
    let devices = Devices::new();
    devices.gives(TX, &[200.0, 81.0]);
    let (_plans, listed) = watch::channel(Plans::from(vec![transmitter()]));
    let (into, mut from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, async {
        pass(5).await;
        assert_eq!(taken(&mut from).len(), 3);
        devices.does(
            TX,
            Does::Fails(Unanswered::Network(io::ErrorKind::HostUnreachable)),
        );
        // Looks at 10 and 20 miss; the third, at 30, tells.
        pass(20).await;
        assert!(taken(&mut from).is_empty());
        assert_eq!(lines.said(), ["devices: reading 1"]);
        pass(10).await;
        assert_eq!(taken(&mut from), readings(&[(TX, "answers", 0.0, 30)]));
        assert_eq!(
            lines.said(),
            [format!(
                "devices: {TX} at 192.0.2.10:161 does not answer (the network did not carry the question: host unreachable); the cloud is told"
            )]
        );
        devices.gives(TX, &[200.0, 81.0]);
        pass(10).await;
        // Its numbers are as they were sent four looks ago: only that it answers is news.
        assert_eq!(taken(&mut from), readings(&[(TX, "answers", 1.0, 40)]));
        assert_eq!(lines.said(), [format!("devices: {TX} answers again")]);
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn readings_that_find_no_room_are_said_once_and_come_again_when_there_is() {
    let devices = Devices::new();
    devices.gives(TX, &[200.0, 81.0]);
    let (_plans, listed) = watch::channel(Plans::from(vec![transmitter()]));
    // Room for two readings, and three to send.
    let (into, mut from) = mpsc::channel(2);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, async {
        pass(1).await;
        assert_eq!(
            taken(&mut from),
            readings(&[(TX, "answers", 1.0, 0), (TX, "forward_power_w", 100.0, 0)])
        );
        assert_eq!(
            lines.said(),
            [
                "devices: reading 1",
                "devices: readings are not being taken in; they are left out until they are"
            ]
        );
        // The heat was never sent, so it is due at the next look, with its time.
        pass(10).await;
        assert_eq!(
            taken(&mut from),
            readings(&[(TX, "temperature_c", 41.0, 10)])
        );
        assert_eq!(lines.said(), ["devices: readings are taken in again"]);
        // Nobody takes what the look at 20 gave. From then on nothing finds room.
        devices.gives(TX, &[220.0, 82.0]);
        pass(10).await;
        assert!(lines.said().is_empty());
        devices.gives(TX, &[240.0, 83.0]);
        pass(10).await;
        assert_eq!(
            lines.said(),
            ["devices: readings are not being taken in; they are left out until they are"]
        );
        // Still none at 40: not said a second time.
        pass(10).await;
        assert!(lines.said().is_empty());
        assert_eq!(
            taken(&mut from),
            readings(&[
                (TX, "forward_power_w", 110.0, 20),
                (TX, "temperature_c", 42.0, 20)
            ])
        );
        // What was left out is how things stand at the next look.
        pass(10).await;
        assert_eq!(
            taken(&mut from),
            readings(&[
                (TX, "forward_power_w", 120.0, 50),
                (TX, "temperature_c", 43.0, 50)
            ])
        );
        assert_eq!(lines.said(), ["devices: readings are taken in again"]);
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_new_list_of_devices_is_followed_at_once() {
    let devices = Devices::new();
    devices.gives(TX, &[200.0, 81.0]);
    devices.gives(UPS, &[100.0]);
    let (plans, listed) = watch::channel(Plans::default());
    let (into, mut from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, async {
        // A box without devices asks nobody and says nothing.
        pass(3).await;
        assert!(devices.asked().is_empty());
        assert!(lines.said().is_empty());

        plans.send(Plans::from(vec![transmitter()])).unwrap();
        pass(1).await;
        assert_eq!(devices.asked(), looks(&[(TX, 3)]));
        assert_eq!(lines.said(), ["devices: reading 1"]);
        assert_eq!(taken(&mut from).len(), 3);

        // A second device joins: it is read at once, the first keeps its pace.
        pass(10).await;
        plans.send(Plans::from(vec![transmitter(), ups()])).unwrap();
        pass(1).await;
        assert_eq!(devices.asked(), looks(&[(TX, 13), (UPS, 14)]));
        assert_eq!(lines.said(), ["devices: reading 2"]);
        assert_eq!(
            taken(&mut from),
            readings(&[
                (UPS, "answers", 1.0, 14),
                (UPS, "battery_charge_pct", 100.0, 14)
            ])
        );

        // The transmitter gets another address: it starts from nothing, so all of it is
        // sent again. The same list once more changes nothing.
        pass(10).await;
        let moved = Plan {
            address: Some("192.0.2.11:161".parse().unwrap()),
            ..transmitter()
        };
        plans.send(Plans::from(vec![moved.clone(), ups()])).unwrap();
        pass(1).await;
        plans.send(Plans::from(vec![moved, ups()])).unwrap();
        pass(1).await;
        assert_eq!(devices.asked(), looks(&[(TX, 23), (UPS, 24), (TX, 25)]));
        assert_eq!(lines.said(), ["devices: reading 2"]);
        assert_eq!(
            taken(&mut from),
            readings(&[
                (TX, "answers", 1.0, 25),
                (TX, "forward_power_w", 100.0, 25),
                (TX, "temperature_c", 41.0, 25),
            ])
        );

        // None are listed any more: nobody is asked from then on.
        plans.send(Plans::default()).unwrap();
        pass(120).await;
        assert!(devices.asked().is_empty());
        assert_eq!(lines.said(), ["devices: none to read"]);
        assert!(taken(&mut from).is_empty());
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_list_that_changes_during_a_look_is_taken_when_the_look_ends() {
    let devices = Devices::new();
    devices.does(TX, Does::Hangs);
    devices.gives(UPS, &[100.0]);
    let (plans, listed) = watch::channel(Plans::from(vec![transmitter()]));
    let (into, mut from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, async {
        pass(5).await;
        plans.send(Plans::from(vec![ups()])).unwrap();
        pass(60).await;
    })
    .await;
    assert_eq!(
        devices.asked(),
        looks(&[
            (TX, 0),
            (UPS, 15),
            (UPS, 25),
            (UPS, 35),
            (UPS, 45),
            (UPS, 55),
            (UPS, 65)
        ])
    );
    assert_eq!(lines.said(), ["devices: reading 1", "devices: reading 1"]);
    assert_eq!(taken(&mut from).len(), 2);
}

#[tokio::test(start_paused = true)]
async fn the_devices_last_listed_are_read_on_when_nobody_lists_them_any_more() {
    let devices = Devices::new();
    devices.gives(TX, &[200.0, 81.0]);
    let (plans, listed) = watch::channel(Plans::from(vec![transmitter()]));
    let (into, _from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, async {
        pass(1).await;
        drop(plans);
        pass(30).await;
    })
    .await;
    assert_eq!(
        devices.asked(),
        looks(&[(TX, 0), (TX, 10), (TX, 20), (TX, 30)])
    );
    assert_eq!(lines.said(), ["devices: reading 1"]);
}

#[tokio::test(start_paused = true)]
async fn a_box_without_devices_whose_list_is_gone_waits_without_spinning() {
    let devices = Devices::new();
    let (plans, listed) = watch::channel(Plans::default());
    drop(plans);
    let (into, _from) = mpsc::channel(WAITING);
    let lines = Lines::default();
    read_while(listed, &devices, &into, &lines, pass(86_400)).await;
    assert!(devices.asked().is_empty());
    assert!(lines.said().is_empty());
}

/// A report nobody can write to.
struct Shut;

impl Write for Shut {
    fn write(&mut self, _: &[u8]) -> io::Result<usize> {
        Err(io::Error::other("shut"))
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[tokio::test(start_paused = true)]
async fn the_reading_ends_when_what_happens_can_no_longer_be_printed() {
    let mut devices = Devices::new();
    let (_plans, listed) = watch::channel(Plans::from(vec![transmitter()]));
    let (into, _from) = mpsc::channel(WAITING);
    let wall = t0;
    let ended = keep_reading(listed, &mut devices, &wall, &into, &mut Shut).await;
    assert_eq!(ended.unwrap_err().to_string(), "shut");
    assert!(devices.asked().is_empty());
}
