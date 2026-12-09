//! Asking a device over SNMP for real: a made-up device on this machine that speaks the
//! protocol on a UDP socket (the SNMP library's own agent), asked by the box's `Snmp`.
//! Real sockets and the real clock: the tests that wait for an answer that never comes
//! take a few hundred milliseconds each.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

use std::{
    collections::BTreeMap,
    io::Write,
    net::{SocketAddr, UdpSocket},
    ops::Bound,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use async_snmp::{
    ListenerSource, Oid, Value, VarBind,
    agent::{Agent, RunningAgent},
    handler::{BoxFuture, GetNextResult, GetResult, HandlerResult, MibHandler, RequestContext},
    oid,
};
use chrono::{DateTime, Utc};
use tinbox_agent::{
    devices::{Ask, Community, Plan, Plans, Unanswered, Version, WAITING, Wanted, keep_reading},
    outbox::Reading,
    snmp::Snmp,
};
use tokio::sync::{mpsc, watch};

const COMMUNITY: &str = "s3cret-word-of-the-mast";
const TX: &str = "dev_01jeb7k4tq9v3m2x8c5n0p6r1c";

/// Everything the made-up device has, under 1.3.6.1.4.1.99999, and how often it was asked.
struct Numbers {
    held: BTreeMap<Oid, Value>,
    questions: AtomicUsize,
}

impl MibHandler for Numbers {
    fn get<'a>(
        &'a self,
        _: &'a RequestContext,
        oid: &'a Oid,
    ) -> BoxFuture<'a, HandlerResult<GetResult>> {
        Box::pin(async move {
            self.questions.fetch_add(1, Ordering::Relaxed);
            Ok(self
                .held
                .get(oid)
                .cloned()
                .map_or(GetResult::NoSuchInstance, GetResult::Value))
        })
    }

    fn get_next<'a>(
        &'a self,
        _: &'a RequestContext,
        oid: &'a Oid,
    ) -> BoxFuture<'a, HandlerResult<GetNextResult>> {
        Box::pin(async move {
            Ok(self
                .held
                .range((Bound::Excluded(oid.clone()), Bound::Unbounded))
                .next()
                .map_or(GetNextResult::EndOfMibView, |(oid, value)| {
                    GetNextResult::Value(VarBind::new(oid.clone(), value.clone()))
                }))
        })
    }
}

fn name(last: u32) -> Oid {
    oid!(1, 3, 6, 1, 4, 1, 99999, 1, last, 0)
}

/// A device on this machine that answers to the community, where it listens, and its
/// numbers (to count the questions).
async fn a_device(held: &[(u32, Value)]) -> (RunningAgent, SocketAddr, Arc<Numbers>) {
    let numbers = Arc::new(Numbers {
        held: held
            .iter()
            .map(|(last, value)| (name(*last), value.clone()))
            .collect(),
        questions: AtomicUsize::new(0),
    });
    let device = Agent::builder()
        .listener(ListenerSource::udp("127.0.0.1:0"))
        .community(COMMUNITY.as_bytes())
        .handler(oid!(1, 3, 6, 1, 4, 1, 99999), numbers.clone())
        .allow_all_access()
        .spawn()
        .await
        .unwrap();
    let address = device.bound_addresses().first().unwrap().local_addr;
    (device, address, numbers)
}

fn wanted(metric: &str, last: u32) -> Wanted {
    Wanted {
        metric: metric.parse().unwrap(),
        oid: Some(vec![1, 3, 6, 1, 4, 1, 99999, 1, last, 0]),
        scale: 1.0,
        offset: 0.0,
        step: 0.0,
    }
}

fn plan(address: Option<SocketAddr>, version: Version, readings: Vec<Wanted>) -> Plan {
    Plan {
        id: TX.parse().unwrap(),
        address,
        version,
        community: Community::from(COMMUNITY),
        every: Duration::from_millis(100),
        readings,
    }
}

/// Asks with a wait short enough for a test, and long enough for this machine.
fn asker() -> Snmp {
    Snmp::answering_within(Duration::from_millis(500))
}

#[tokio::test]
async fn a_look_gives_every_number_of_the_plan_in_the_plan_s_order() {
    let (_device, address, numbers) = a_device(&[
        (1, Value::Integer(-12)),
        (2, Value::Gauge32(975)),
        (3, Value::TimeTicks(8_640_000)),
        (4, Value::Counter64(1 << 40)),
        (5, Value::from("98.5")),
        (6, Value::from("on air")),
    ])
    .await;
    let mut unaskable = wanted("too_large", 1);
    unaskable.oid = None;
    let readings = vec![
        wanted("text_number", 5),
        wanted("integer", 1),
        unaskable,
        wanted("not_there", 77),
        wanted("gauge", 2),
        wanted("words", 6),
        wanted("ticks", 3),
        wanted("counter", 4),
    ];
    let got = asker()
        .ask(&plan(Some(address), Version::V2c, readings))
        .await
        .unwrap();
    assert_eq!(
        got,
        [
            Some(98.5),
            Some(-12.0),
            None,
            None,
            Some(975.0),
            None,
            Some(8_640_000.0),
            Some(1_099_511_627_776.0),
        ]
    );
    // One question each for the seven that can be asked for.
    assert_eq!(numbers.questions.load(Ordering::Relaxed), 7);
}

#[tokio::test]
async fn a_device_with_more_numbers_than_fit_one_question_is_read_whole() {
    let held: Vec<(u32, Value)> = (1..=35).map(|n| (n, Value::Gauge32(n * 10))).collect();
    let (_device, address, _) = a_device(&held).await;
    let readings = (1..=35)
        .map(|n| wanted(&format!("number_{n}"), n))
        .collect();
    let got = asker()
        .ask(&plan(Some(address), Version::V2c, readings))
        .await
        .unwrap();
    let expected: Vec<Option<f64>> = (1..=35).map(|n| Some(f64::from(n * 10))).collect();
    assert_eq!(got, expected);
}

#[tokio::test]
async fn version_one_is_read_too_also_when_the_device_lacks_one_of_the_numbers() {
    let (_device, address, numbers) =
        a_device(&[(1, Value::Integer(230)), (2, Value::Gauge32(97))]).await;
    let all_there = vec![
        wanted("input_voltage_v", 1),
        wanted("battery_charge_pct", 2),
    ];
    let got = asker()
        .ask(&plan(Some(address), Version::V1, all_there))
        .await
        .unwrap();
    assert_eq!(got, [Some(230.0), Some(97.0)]);
    assert_eq!(numbers.questions.load(Ordering::Relaxed), 2);

    // Version 1 refuses a whole question for one name it does not know: the box then asks
    // for every number alone, and the ones the device has are read.
    let one_missing = vec![
        wanted("input_voltage_v", 1),
        wanted("not_there", 77),
        wanted("battery_charge_pct", 2),
    ];
    let got = asker()
        .ask(&plan(Some(address), Version::V1, one_missing))
        .await
        .unwrap();
    assert_eq!(got, [Some(230.0), None, Some(97.0)]);
}

#[tokio::test]
async fn a_device_at_an_ipv6_address_is_read_the_same_way() {
    if UdpSocket::bind("[::1]:0").is_err() {
        // A machine without IPv6 cannot have a device there either.
        return;
    }
    let numbers = Arc::new(Numbers {
        held: BTreeMap::from([(name(1), Value::Integer(230))]),
        questions: AtomicUsize::new(0),
    });
    let device = Agent::builder()
        .listener(ListenerSource::udp("[::1]:0"))
        .community(COMMUNITY.as_bytes())
        .handler(oid!(1, 3, 6, 1, 4, 1, 99999), numbers)
        .allow_all_access()
        .spawn()
        .await
        .unwrap();
    let address = device.bound_addresses().first().unwrap().local_addr;
    assert!(address.is_ipv6());
    let got = asker()
        .ask(&plan(
            Some(address),
            Version::V2c,
            vec![wanted("input_voltage_v", 1)],
        ))
        .await;
    assert_eq!(got, Ok(vec![Some(230.0)]));
}

#[tokio::test]
async fn a_plan_with_no_number_that_can_be_asked_for_still_says_whether_the_device_is_there() {
    let (_device, address, _) = a_device(&[(1, Value::Integer(230))]).await;
    let mut unaskable = wanted("too_large", 1);
    unaskable.oid = None;
    let nothing = plan(Some(address), Version::V2c, vec![unaskable]);
    assert_eq!(asker().ask(&nothing).await, Ok(vec![None]));
    // And nobody there is still nobody there.
    let mut wrong = nothing;
    wrong.community = Community::from("public");
    let got = Snmp::answering_within(Duration::from_millis(50))
        .ask(&wrong)
        .await;
    assert_eq!(got, Err(Unanswered::Silent));
}

#[tokio::test]
async fn a_device_asked_with_the_wrong_community_does_not_answer() {
    let (_device, address, numbers) = a_device(&[(1, Value::Integer(230))]).await;
    let mut wrong = plan(
        Some(address),
        Version::V2c,
        vec![wanted("input_voltage_v", 1)],
    );
    wrong.community = Community::from("public");
    let started = std::time::Instant::now();
    let got = Snmp::answering_within(Duration::from_millis(150))
        .ask(&wrong)
        .await;
    assert_eq!(got, Err(Unanswered::Silent));
    // Asked, and asked once more: two waits and no third.
    let took = started.elapsed();
    assert!(took >= Duration::from_millis(300), "{took:?}");
    assert!(took < Duration::from_millis(1500), "{took:?}");
    assert_eq!(numbers.questions.load(Ordering::Relaxed), 0);
}

#[tokio::test]
async fn an_address_where_nobody_listens_is_no_answer_and_never_a_number() {
    // A port that was free a moment ago.
    let address = {
        let socket = UdpSocket::bind("127.0.0.1:0").unwrap();
        socket.local_addr().unwrap()
    };
    let got = Snmp::answering_within(Duration::from_millis(150))
        .ask(&plan(
            Some(address),
            Version::V2c,
            vec![wanted("input_voltage_v", 1)],
        ))
        .await;
    // This machine may say at once that nobody is there, or say nothing.
    assert!(
        matches!(got, Err(Unanswered::Silent | Unanswered::Network(_))),
        "{got:?}"
    );
}

#[tokio::test]
async fn a_device_without_an_address_is_not_asked_at_all() {
    let got = asker()
        .ask(&plan(
            None,
            Version::V2c,
            vec![wanted("input_voltage_v", 1)],
        ))
        .await;
    assert_eq!(got, Err(Unanswered::NoAddress));
}

#[tokio::test]
async fn nothing_said_about_a_device_holds_its_community() {
    let (_device, address, _) = a_device(&[(1, Value::Integer(230))]).await;
    let mut wrong = plan(
        Some(address),
        Version::V2c,
        vec![wanted("input_voltage_v", 1)],
    );
    wrong.community = Community::from("another-s3cret-word");
    let why = Snmp::answering_within(Duration::from_millis(50))
        .ask(&wrong)
        .await
        .unwrap_err();
    let printed = format!("{why} {why:?} {wrong:?}");
    assert!(!printed.contains("another-s3cret-word"), "{printed}");
}

/// How many files and sockets this process holds open.
#[cfg(target_os = "linux")]
fn open_files() -> usize {
    std::fs::read_dir("/proc/self/fd").unwrap().count()
}

/// The box runs for months and looks at a device every few seconds, each time over a socket
/// of its own: a look must leave nothing behind.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn hundreds_of_looks_leave_no_socket_and_no_task_behind() {
    async fn settle() {
        for _ in 0..100 {
            tokio::task::yield_now().await;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let tasks = || {
        tokio::runtime::Handle::current()
            .metrics()
            .num_alive_tasks()
    };
    let (_device, address, _) = a_device(&[(1, Value::Integer(230))]).await;
    let there = plan(
        Some(address),
        Version::V2c,
        vec![wanted("input_voltage_v", 1)],
    );
    // A look at a device that does not answer must not leave anything either.
    let mut gone = there.clone();
    gone.community = Community::from("public");
    let mut snmp = asker();
    let mut impatient = Snmp::answering_within(Duration::from_millis(2));
    for _ in 0..10 {
        snmp.ask(&there).await.unwrap();
    }
    settle().await;
    let (files_before, tasks_before) = (open_files(), tasks());
    for look in 0..400 {
        assert_eq!(snmp.ask(&there).await.unwrap(), [Some(230.0)]);
        if look % 4 == 0 {
            assert_eq!(impatient.ask(&gone).await, Err(Unanswered::Silent));
        }
    }
    settle().await;
    let (files_after, tasks_after) = (open_files(), tasks());
    assert_eq!(tasks_after, tasks_before);
    // Other tests of this file open sockets of their own meanwhile, a handful at most; five
    // hundred looks that each kept theirs would be five hundred more.
    assert!(
        files_after < files_before + 100,
        "{files_before} open before, {files_after} after"
    );
}

fn time_of_day() -> DateTime<Utc> {
    DateTime::<Utc>::UNIX_EPOCH + SystemTime::now().duration_since(UNIX_EPOCH).unwrap()
}

/// What the reader printed.
#[derive(Default)]
struct Lines(Vec<u8>);

impl Write for Lines {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn the_reader_reads_a_real_device_and_hands_on_what_it_read() {
    let (_device, address, _) =
        a_device(&[(1, Value::Integer(230)), (2, Value::Gauge32(975))]).await;
    let mut tenths = wanted("forward_power_w", 2);
    tenths.scale = 0.5;
    let listed = plan(
        Some(address),
        Version::V2c,
        vec![wanted("input_voltage_v", 1), tenths],
    );
    let (_plans, plans) = watch::channel(Plans::from(vec![listed]));
    let (into, mut from) = mpsc::channel::<Reading>(WAITING);
    let mut lines = Lines::default();
    let before = time_of_day();
    let mut got = Vec::new();
    {
        let mut snmp = asker();
        let wall = time_of_day;
        tokio::select! {
            ended = keep_reading(plans, &mut snmp, &wall, &into, &mut lines) => {
                panic!("the reading ended: {ended:?}")
            }
            () = async {
                while got.len() < 3 {
                    got.push(from.recv().await.unwrap());
                }
            } => {}
        }
    }
    let after = time_of_day();
    let told: Vec<(&str, &str, f64)> = got
        .iter()
        .map(|reading| {
            assert!(before <= reading.at && reading.at <= after);
            (
                reading.source.as_str(),
                reading.metric.as_str(),
                reading.value,
            )
        })
        .collect();
    assert_eq!(
        told,
        [
            (TX, "answers", 1.0),
            (TX, "input_voltage_v", 230.0),
            (TX, "forward_power_w", 487.5),
        ]
    );
    assert_eq!(String::from_utf8(lines.0).unwrap(), "devices: reading 1\n");
}
