#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

use std::{fs, io::Write, time::Duration};

use tinbox_control::{
    encode,
    journal::{Aired, Line, file_name},
};
use tinbox_testkit::Scratch;

use super::*;
use crate::{
    outbox::{
        MOST, Opened,
        tests::{aired, left, mend, names, spoil, started},
    },
    testing::{FakeCloud, Fault, t0},
    vitals::{
        self, Vitals,
        tests::{Scripted, well},
    },
};

/// The number that gives a wait without spread.
const MIDDLE: u32 = u32::MAX / 2;

/// A box with a journal folder, an outbox and a made-up cloud.
struct Rig {
    scratch: Scratch,
    cloud: FakeCloud,
    reports: Reports<FakeCloud>,
    said: Vec<String>,
}

impl Rig {
    /// A new outbox that has had its first look at an empty journal.
    async fn new(name: &str) -> Self {
        let scratch = Scratch::new(&format!("agent-reports-{name}")).unwrap();
        let mut rig = Self::open(scratch, FakeCloud::with_box().0).0;
        assert_eq!(rig.step().await, Pace::Rest(LOOK_EVERY));
        assert!(rig.cloud.take_calls().is_empty());
        rig
    }

    fn open(scratch: Scratch, cloud: FakeCloud) -> (Self, Opened) {
        let identity = FakeCloud::with_box().1;
        // The same box as the cloud knows: its key is the one the cloud holds.
        cloud.enrolled(crate::testing::BOX, &identity.keys);
        let (outbox, opened) = Outbox::open(scratch.path(), &identity.box_id, names()).unwrap();
        let reports = Reports::new(
            Session::new(cloud.clone(), identity),
            outbox,
            Some(scratch.join("journal")),
        );
        (
            Self {
                scratch,
                cloud,
                reports,
                said: Vec::new(),
            },
            opened,
        )
    }

    /// The agent stops and starts again.
    fn restarted(self) -> Self {
        let Self { scratch, cloud, .. } = self;
        let (rig, opened) = Self::open(scratch, cloud);
        assert_eq!(opened, Opened::Kept);
        rig
    }

    /// The engine writes lines to a file of its journal.
    fn write_to(&self, file: u64, lines: &[Line]) {
        fs::create_dir_all(self.scratch.join("journal")).unwrap();
        let mut journal = fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(self.scratch.join("journal").join(file_name(file)))
            .unwrap();
        for line in lines {
            journal.write_all(encode(line).unwrap().as_bytes()).unwrap();
        }
    }

    /// The engine plays these and writes them down.
    fn airs(&self, range: std::ops::Range<u64>) {
        self.write_to(1, &range.map(aired).collect::<Vec<_>>());
    }

    async fn step(&mut self) -> Pace {
        self.step_at(t0()).await
    }

    /// A step at this time of day.
    async fn step_at(&mut self, wall: DateTime<Utc>) -> Pace {
        let said = &mut self.said;
        self.reports
            .step(wall, MIDDLE, &mut |note| said.push(note.to_string()))
            .await
    }

    /// From now on the box measures itself: one look after the other, the last one for
    /// as long as the test goes on.
    fn measures(&mut self, looks: impl IntoIterator<Item = Vitals>) {
        self.reports
            .watch_health(Health::new(Box::new(Scripted::says(looks))));
    }

    /// A minute passes and the agent takes its steps, at this many minutes past six.
    async fn minute(&mut self, minute: u32) {
        tokio::time::advance(vitals::LOOK_EVERY).await;
        let wall = t0() + chrono::Duration::minutes(i64::from(minute));
        for _ in 0..10_000 {
            if let Pace::Rest(_) = self.step_at(wall).await {
                return;
            }
        }
        panic!("never at rest: {:?}", self.said);
    }

    /// What the cloud holds of an outbox, a line an entry: `<number> <metric> <value>` for
    /// a reading, `<number> on air <item>` for a clip that went on air, `<number> <item>`
    /// for what aired.
    fn lines(&self, outbox: &str) -> Vec<String> {
        self.cloud
            .inner()
            .outboxes
            .get(outbox)
            .map(|entries| {
                entries
                    .iter()
                    .map(|(seq, entry)| match entry["kind"].as_str().unwrap() {
                        "reading" => {
                            assert_eq!(entry["source"], "box");
                            format!(
                                "{seq} {} {}",
                                entry["metric"].as_str().unwrap(),
                                entry["value"]
                            )
                        }
                        "on_air" => format!("{seq} on air {}", entry["itemId"].as_str().unwrap()),
                        _ => format!("{seq} {}", entry["itemId"].as_str().unwrap()),
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Steps until there is nothing to do at once.
    async fn settle(&mut self) -> Duration {
        for _ in 0..10_000 {
            if let Pace::Rest(wait) = self.step().await {
                return wait;
            }
        }
        panic!("never at rest: {:?}", self.said);
    }

    /// Waits as the agent's loop would, then steps until at rest again.
    async fn after(&mut self, wait: Duration) -> Duration {
        tokio::time::advance(wait).await;
        self.settle().await
    }

    fn waiting(&self) -> u64 {
        self.reports.outbox().waiting().unwrap()
    }

    /// What the cloud holds of an outbox: the item of every entry, by its number.
    fn held(&self, outbox: &str) -> Vec<(u64, String)> {
        self.cloud
            .inner()
            .outboxes
            .get(outbox)
            .map(|entries| {
                entries
                    .iter()
                    .map(|(seq, entry)| (*seq, entry["itemId"].as_str().unwrap().to_owned()))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn take_said(&mut self) -> Vec<String> {
        std::mem::take(&mut self.said)
    }

    /// The requests since the last look, without the signing in.
    fn sent(&self) -> Vec<String> {
        self.cloud
            .take_calls()
            .into_iter()
            .filter(|call| call.starts_with("outbox"))
            .collect()
    }
}

fn items(range: std::ops::Range<u64>) -> Vec<(u64, String)> {
    range.map(|n| (n + 1, format!("itm_{n}"))).collect()
}

const FIRST: &str = "00000000000000a1";

#[tokio::test(start_paused = true)]
async fn what_the_engine_wrote_down_reaches_the_cloud_in_its_order() {
    let mut rig = Rig::new("order").await;
    rig.airs(0..3);
    assert_eq!(rig.settle().await, LOOK_EVERY);
    assert_eq!(
        rig.cloud.take_calls(),
        ["challenge", "token", "outbox 1..3"]
    );
    assert_eq!(rig.held(FIRST), items(0..3));
    assert_eq!(rig.waiting(), 0);
    // The entry is the contract's, with the instant the clip went on air.
    let first = rig.cloud.inner().outboxes[FIRST][&1].clone();
    assert_eq!(first["kind"], "as_run");
    assert_eq!(first["at"], "2027-01-11T06:00:00Z");
    assert_eq!(first["entryId"], "sen_0");

    // The next clip that ends goes up at the next look, with the token there is.
    rig.airs(3..4);
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.cloud.take_calls(), ["outbox 4..4"]);
    assert_eq!(rig.held(FIRST), items(0..4));
    // And nothing of all this needs a word.
    assert!(rig.said.is_empty(), "{:?}", rig.said);
}

#[tokio::test(start_paused = true)]
async fn with_nothing_new_the_cloud_is_not_asked_anything() {
    let mut rig = Rig::new("quiet").await;
    for _ in 0..100 {
        rig.after(LOOK_EVERY).await;
    }
    assert!(rig.cloud.calls().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_new_outbox_reports_what_airs_from_then_on() {
    let scratch = Scratch::new("agent-reports-from-now").unwrap();
    let (mut rig, opened) = Rig::open(scratch, FakeCloud::with_box().0);
    assert_eq!(opened, Opened::First);
    // What the engine played before this machine was this box.
    rig.airs(0..5);
    rig.settle().await;
    assert!(rig.cloud.calls().is_empty());
    assert_eq!(rig.waiting(), 0);

    rig.airs(5..7);
    rig.after(LOOK_EVERY).await;
    assert_eq!(
        rig.held(FIRST),
        [(1, "itm_5".to_owned()), (2, "itm_6".to_owned())]
    );
}

#[tokio::test(start_paused = true)]
async fn a_long_journal_goes_up_in_batches() {
    let mut rig = Rig::new("batches").await;
    rig.airs(0..1_200);
    rig.settle().await;
    assert_eq!(
        rig.sent(),
        ["outbox 1..500", "outbox 501..1000", "outbox 1001..1200"]
    );
    assert_eq!(rig.held(FIRST), items(0..1_200));
    assert_eq!(rig.waiting(), 0);
}

#[tokio::test(start_paused = true)]
async fn without_a_line_the_entries_wait_and_go_up_when_it_is_back() {
    let mut rig = Rig::new("outage").await;
    rig.airs(0..2);
    rig.settle().await;
    rig.cloud.take_calls();

    for _ in 0..3 {
        rig.cloud.fail("outbox", Fault::Unreachable);
    }
    rig.airs(2..3);
    // Tried again after 2 s, 4 s and 8 s, and the journal is read all the while.
    assert_eq!(rig.after(LOOK_EVERY).await, Duration::from_secs(2));
    assert!(rig.reports.held_up());
    assert_eq!(
        rig.after(Duration::from_secs(2)).await,
        Duration::from_secs(4)
    );
    rig.airs(3..5);
    assert_eq!(rig.after(Duration::from_secs(4)).await, LOOK_EVERY);
    assert_eq!(rig.waiting(), 3);
    assert_eq!(rig.after(LOOK_EVERY).await, Duration::from_secs(3));
    assert_eq!(rig.after(Duration::from_secs(3)).await, LOOK_EVERY);
    assert_eq!(
        rig.sent(),
        ["outbox 3..3", "outbox 3..3", "outbox 3..5", "outbox 3..5"]
    );
    // That the line is down is said where the box is kept in step; here, only the end.
    assert_eq!(
        rig.take_said(),
        ["reports: the cloud has what was waiting; entries sent: 3"]
    );
    assert_eq!(rig.held(FIRST), items(0..5));
    assert!(!rig.reports.held_up());

    // The next failure is a first one again.
    rig.cloud.fail("outbox", Fault::Unreachable);
    rig.airs(5..6);
    assert_eq!(rig.after(LOOK_EVERY).await, Duration::from_secs(2));
}

#[tokio::test(start_paused = true)]
async fn an_answer_that_got_lost_costs_a_second_sending_and_nothing_else() {
    let mut rig = Rig::new("lost-answer").await;
    rig.airs(0..3);
    rig.cloud.fail("outbox", Fault::LostAnswer);
    assert_eq!(rig.settle().await, Duration::from_secs(2));
    // The cloud has them; the box cannot know.
    assert_eq!(rig.held(FIRST), items(0..3));
    assert_eq!(rig.waiting(), 3);

    rig.airs(3..4);
    rig.after(Duration::from_secs(2)).await;
    assert_eq!(rig.sent(), ["outbox 1..3", "outbox 1..4"]);
    assert_eq!(rig.held(FIRST), items(0..4));
    assert_eq!(rig.waiting(), 0);
}

#[tokio::test(start_paused = true)]
async fn an_agent_that_stops_in_between_loses_nothing_and_says_nothing_twice() {
    let mut rig = Rig::new("restart").await;
    rig.airs(0..2);
    rig.settle().await;
    // Stopped; the engine plays on. Started again while the cloud is away.
    rig.airs(2..4);
    let mut rig = rig.restarted();
    rig.cloud.fail("challenge", Fault::Unreachable);
    assert_eq!(rig.settle().await, Duration::from_secs(2));
    assert_eq!(rig.waiting(), 2);
    // Stopped again with the entries in the outbox, and the engine plays on.
    rig.airs(4..5);
    let mut rig = rig.restarted();
    rig.settle().await;
    assert_eq!(rig.held(FIRST), items(0..5));
    assert_eq!(rig.sent(), ["outbox 1..2", "outbox 3..5"]);
    assert_eq!(
        rig.take_said(),
        ["reports: the cloud has what was waiting; entries sent: 3"]
    );
}

#[tokio::test(start_paused = true)]
async fn an_entry_the_cloud_refuses_is_dropped_once_it_takes_the_next() {
    let mut rig = Rig::new("refused").await;
    rig.cloud.inner().refused_items.insert("itm_5".into());
    rig.airs(0..8);
    rig.settle().await;
    assert_eq!(
        rig.sent(),
        [
            // Half as many after every no, twice as many after every yes.
            "outbox 1..8",
            "outbox 1..4",
            "outbox 5..8",
            "outbox 5..6",
            "outbox 5..5",
            "outbox 6..7",
            "outbox 6..6",
            // Refused alone: set aside, and the one after it is tried.
            "outbox 7..7",
            "outbox 8..8",
        ]
    );
    let mut all_but_one = items(0..8);
    all_but_one.remove(5);
    assert_eq!(rig.held(FIRST), all_but_one);
    assert_eq!(rig.waiting(), 0);
    assert_eq!(
        rig.take_said(),
        [
            "reports: the cloud refuses entries (400 entry_not_valid) and takes what comes \
             after them; dropped: 1"
        ]
    );

    // Batches grow again.
    rig.airs(8..20);
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.sent(), ["outbox 9..12", "outbox 13..20"]);
}

#[tokio::test(start_paused = true)]
async fn a_refused_entry_with_nothing_after_it_waits_for_the_next_one() {
    let mut rig = Rig::new("refused-last").await;
    rig.cloud.inner().refused_items.insert("itm_0".into());
    rig.airs(0..1);
    assert_eq!(rig.settle().await, LOOK_EVERY);
    assert_eq!(rig.sent(), ["outbox 1..1"]);
    assert_eq!(rig.waiting(), 1);
    // Not asked again and again in the meantime.
    rig.after(LOOK_EVERY).await;
    rig.after(LOOK_EVERY).await;
    assert!(rig.sent().is_empty());
    assert!(rig.said.is_empty());

    rig.airs(1..2);
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.sent(), ["outbox 2..2"]);
    assert_eq!(rig.held(FIRST), [(2, "itm_1".to_owned())]);
    assert_eq!(rig.waiting(), 0);
    assert_eq!(rig.take_said().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_cloud_that_refuses_everything_costs_no_entries() {
    let mut rig = Rig::new("refusing").await;
    for n in 0..6 {
        rig.cloud.inner().refused_items.insert(format!("itm_{n}"));
    }
    rig.airs(0..6);
    assert_eq!(rig.settle().await, Duration::from_secs(2));
    assert_eq!(
        rig.sent(),
        [
            "outbox 1..6",
            "outbox 1..3",
            "outbox 1..1",
            "outbox 2..2",
            "outbox 3..3",
            // The fourth in a row: it is not the entries.
            "outbox 4..4",
        ]
    );
    assert_eq!(rig.waiting(), 6);
    assert_eq!(
        rig.take_said(),
        [
            "reports: the cloud refuses what this box reports (400 entry_not_valid); \
             it is kept and tried again"
        ]
    );

    // Tried again, a little later every time, and not said again.
    assert_eq!(
        rig.after(Duration::from_secs(2)).await,
        Duration::from_secs(4)
    );
    assert_eq!(rig.after(Duration::from_secs(4)).await, LOOK_EVERY);
    assert_eq!(rig.sent().len(), 8);
    assert!(rig.said.is_empty());
    assert_eq!(rig.waiting(), 6);

    // The cloud is put right: everything arrives.
    rig.cloud.inner().refused_items.clear();
    rig.after(Duration::from_secs(8)).await;
    assert_eq!(rig.held(FIRST), items(0..6));
    assert_eq!(rig.waiting(), 0);
    assert_eq!(
        rig.take_said(),
        ["reports: the cloud has what was waiting; entries sent: 6"]
    );
}

#[tokio::test(start_paused = true)]
async fn a_box_the_cloud_does_not_know_keeps_its_entries_and_asks_now_and_then() {
    let mut rig = Rig::new("signed-out").await;
    rig.airs(0..2);
    let keys = rig.cloud.inner().boxes.clone();
    rig.cloud.inner().boxes.clear();
    assert_eq!(rig.settle().await, Duration::from_secs(2));
    assert_eq!(
        rig.after(Duration::from_secs(2)).await,
        Duration::from_secs(4)
    );
    assert_eq!(rig.waiting(), 2);
    assert!(rig.said.is_empty());

    rig.cloud.inner().boxes = keys;
    rig.after(Duration::from_secs(4)).await;
    assert_eq!(rig.held(FIRST), items(0..2));
}

#[tokio::test(start_paused = true)]
async fn an_answer_that_is_no_answer_is_said_once_and_nothing_is_removed() {
    let mut rig = Rig::new("odd-answer").await;
    rig.airs(0..3);
    // The cloud says it holds less than it was just sent.
    rig.cloud.fail("outbox", Fault::Ack(1));
    rig.cloud.fail("outbox", Fault::Ack(0));
    assert_eq!(rig.settle().await, Duration::from_secs(2));
    assert_eq!(rig.waiting(), 3);
    assert_eq!(
        rig.after(Duration::from_secs(2)).await,
        Duration::from_secs(4)
    );
    assert_eq!(
        rig.take_said(),
        [
            "reports: the cloud's answer is not understood (it took entries and does not \
             hold them); what was sent is kept and tried again"
        ]
    );
    rig.after(Duration::from_secs(4)).await;
    assert_eq!(rig.waiting(), 0);
    assert_eq!(rig.sent(), ["outbox 1..3", "outbox 1..3", "outbox 1..3"]);
}

#[tokio::test(start_paused = true)]
async fn numbers_the_outbox_never_gave_make_it_go_on_under_a_new_name() {
    let mut rig = Rig::new("renewed").await;
    // A disk that was copied: the cloud has entries under this outbox's name already.
    rig.cloud
        .inner()
        .outboxes
        .entry(FIRST.into())
        .or_default()
        .insert(40, serde_json::json!({ "itemId": "itm_other" }));
    rig.airs(0..3);
    rig.settle().await;
    assert_eq!(rig.sent(), ["outbox 1..3", "outbox 1..3"]);
    assert_eq!(rig.reports.outbox().id().as_str(), "00000000000000a2");
    assert_eq!(rig.held("00000000000000a2"), items(0..3));
    assert_eq!(rig.waiting(), 0);
    assert_eq!(
        rig.take_said(),
        [
            "reports: the cloud holds entries of this outbox that it never sent; \
             the outbox goes on under a new name"
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn what_is_wrong_with_the_journal_is_said_and_the_rest_is_reported() {
    let mut rig = Rig::new("journal-odd").await;
    rig.airs(0..1);
    fs::OpenOptions::new()
        .append(true)
        .open(rig.scratch.join("journal").join(file_name(1)))
        .unwrap()
        .write_all(b"not a line\n{\"at_ms\": 17")
        .unwrap();
    rig.settle().await;
    assert_eq!(
        rig.take_said(),
        ["reports: lines of the engine's journal that could not be read, and are left out: 1"]
    );
    // The engine started again after a power cut, and goes on in the next file. An entry
    // without an item is no entry of the contract.
    let nameless = Line::Ended(Aired {
        item_id: String::new(),
        ..left(1)
    });
    rig.write_to(2, &[nameless, aired(2)]);
    rig.after(LOOK_EVERY).await;
    assert_eq!(
        rig.take_said(),
        ["reports: lines of the engine's journal that could not be read, and are left out: 2"]
    );
    assert_eq!(
        rig.held(FIRST),
        [(1, "itm_0".to_owned()), (2, "itm_2".to_owned())]
    );

    // A journal made new is read from its start; files gone before they were read are said.
    fs::remove_dir_all(rig.scratch.join("journal")).unwrap();
    rig.write_to(1, &[aired(3)]);
    rig.after(LOOK_EVERY).await;
    assert_eq!(
        rig.take_said(),
        ["reports: the engine's journal is not the one read before; it is read from its start"]
    );
    rig.write_to(4, &[aired(4)]);
    fs::remove_file(rig.scratch.join("journal").join(file_name(1))).unwrap();
    rig.after(LOOK_EVERY).await;
    assert_eq!(
        rig.take_said(),
        [
            "reports: part of the engine's journal was removed before it was read; \
             what aired then is not reported"
        ]
    );
    assert_eq!(rig.held(FIRST).len(), 4);
}

#[tokio::test(start_paused = true)]
async fn a_journal_that_cannot_be_read_is_said_once_and_looked_at_again() {
    let mut rig = Rig::new("journal-gone").await;
    // A file where the folder should be.
    fs::write(rig.scratch.join("journal"), "x").unwrap();
    rig.after(LOOK_EVERY).await;
    rig.after(LOOK_EVERY).await;
    let said = rig.take_said();
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(
        said[0].starts_with("reports: cannot read the engine's journal: "),
        "{said:?}"
    );

    fs::remove_file(rig.scratch.join("journal")).unwrap();
    rig.airs(0..1);
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.held(FIRST), items(0..1));
    assert!(rig.said.is_empty());
}

#[tokio::test(start_paused = true)]
async fn more_than_the_outbox_keeps_costs_the_oldest_and_is_said() {
    let scratch = Scratch::new("agent-reports-overflow").unwrap();
    let cloud = FakeCloud::with_box().0;
    let (mut rig, _) = Rig::open(scratch, cloud);
    rig.settle().await;
    rig.reports
        .outbox
        .keep_at_most(3, crate::outbox::MOST_READINGS);
    for _ in 0..2 {
        rig.cloud.fail("outbox", Fault::Unreachable);
    }
    rig.airs(0..2);
    rig.after(LOOK_EVERY).await;
    rig.airs(2..5);
    rig.after(LOOK_EVERY).await;
    assert_eq!(
        rig.take_said(),
        ["reports: the outbox is full; oldest entries dropped: 2"]
    );
    rig.after(Duration::from_mins(1)).await;
    assert_eq!(
        rig.held(FIRST),
        [
            (3, "itm_2".to_owned()),
            (4, "itm_3".to_owned()),
            (5, "itm_4".to_owned())
        ]
    );
}

const GIB: f64 = 1024.0 * 1024.0 * 1024.0;

#[tokio::test(start_paused = true)]
async fn the_boxs_own_numbers_go_up_as_readings_measured_at_the_time_of_day() {
    let mut rig = Rig::new("health").await;
    rig.measures([well()]);
    let wall = t0() + chrono::Duration::seconds(90);
    assert_eq!(rig.step_at(wall).await, Pace::Rest(LOOK_EVERY));
    assert_eq!(
        rig.cloud.take_calls(),
        ["challenge", "token", "outbox 1..8"]
    );
    assert_eq!(
        rig.lines(FIRST),
        [
            format!("1 disk_free_bytes {:?}", 120.0 * GIB),
            format!("2 disk_total_bytes {:?}", 238.0 * GIB),
            format!("3 memory_available_bytes {:?}", 6.0 * GIB),
            format!("4 memory_total_bytes {:?}", 8.0 * GIB),
            "5 temperature_c 52.0".to_owned(),
            "6 load_1m 0.4".to_owned(),
            "7 uptime_s 3600.0".to_owned(),
            "8 usb_sound_cards 1.0".to_owned(),
        ]
    );
    let first = rig.cloud.inner().outboxes[FIRST][&1].clone();
    assert_eq!(first["kind"], "reading");
    assert_eq!(first["at"], "2027-01-11T06:01:30Z");
    assert_eq!(rig.waiting(), 0);
    assert!(rig.take_said().is_empty());
}

#[tokio::test(start_paused = true)]
async fn after_the_first_look_only_what_moved_goes_up_and_every_five_minutes_all_of_it() {
    let mut rig = Rig::new("health-moves").await;
    let hot = Vitals {
        temperature_c: Some(71.5),
        ..well()
    };
    rig.measures([well(), well(), hot]);
    rig.settle().await;
    rig.cloud.take_calls();
    // A minute on nothing moved: nothing is sent.
    rig.minute(1).await;
    assert!(rig.cloud.take_calls().is_empty());
    rig.minute(2).await;
    assert_eq!(rig.cloud.take_calls(), ["outbox 9..9"]);
    assert_eq!(rig.lines(FIRST).last().unwrap(), "9 temperature_c 71.5");
    assert_eq!(
        rig.cloud.inner().outboxes[FIRST][&9]["at"],
        "2027-01-11T06:02:00Z"
    );
    rig.minute(3).await;
    rig.minute(4).await;
    assert!(rig.cloud.take_calls().is_empty());
    // Five minutes after they were first told, the seven that stood still; the heat has
    // its own five minutes.
    rig.minute(5).await;
    assert_eq!(rig.cloud.take_calls(), ["outbox 10..16"]);
    rig.minute(6).await;
    assert!(rig.cloud.take_calls().is_empty());
    rig.minute(7).await;
    assert_eq!(rig.cloud.take_calls(), ["outbox 17..17"]);
    assert_eq!(rig.lines(FIRST).last().unwrap(), "17 temperature_c 71.5");
}

#[tokio::test(start_paused = true)]
async fn readings_and_what_aired_wait_out_an_outage_together_and_go_up_in_their_order() {
    let mut rig = Rig::new("health-outage").await;
    rig.measures([well()]);
    rig.airs(0..1);
    rig.cloud.fail("outbox", Fault::Unreachable);
    rig.settle().await;
    rig.airs(1..2);
    for minute in 1..=5 {
        rig.cloud.fail("outbox", Fault::Unreachable);
        rig.minute(minute).await;
    }
    // Eight numbers, a clip, another clip, and the eight again after five minutes.
    assert_eq!(rig.waiting(), 18);
    assert!(rig.lines(FIRST).is_empty());
    // The cloud is back. After six failures the agent waits 64 seconds for its next try.
    rig.after(Duration::from_secs(70)).await;
    let held = rig.lines(FIRST);
    assert_eq!(held.len(), 18);
    assert_eq!(held[0], format!("1 disk_free_bytes {:?}", 120.0 * GIB));
    assert_eq!(
        &held[8..11],
        [
            "9 itm_0",
            "10 itm_1",
            &format!("11 disk_free_bytes {:?}", 120.0 * GIB)
        ]
    );
    assert_eq!(rig.waiting(), 0);
    assert_eq!(
        rig.take_said(),
        ["reports: the cloud has what was waiting; entries sent: 18"]
    );
}

#[tokio::test(start_paused = true)]
async fn a_batch_says_when_it_left_by_the_boxs_clock_also_after_a_slow_sign_in() {
    let mut rig = Rig::new("health-sent-at").await;
    rig.cloud.inner().sign_in_takes = Duration::from_secs(3);
    rig.airs(0..1);
    rig.settle().await;
    // The step began at six sharp; the batch left three seconds later.
    assert_eq!(
        rig.cloud.inner().sent_at,
        [t0() + chrono::Duration::seconds(3)]
    );
    // With the token in hand it leaves at once.
    rig.airs(1..2);
    tokio::time::advance(LOOK_EVERY).await;
    let wall = t0() + chrono::Duration::seconds(8);
    while rig.step_at(wall).await == Pace::Again {}
    assert_eq!(rig.cloud.inner().sent_at.last(), Some(&wall));
}

#[tokio::test(start_paused = true)]
async fn a_box_without_a_journal_reports_its_own_numbers_and_nothing_else() {
    let scratch = Scratch::new("agent-reports-health-only").unwrap();
    let (cloud, identity) = FakeCloud::with_box();
    let (outbox, _) = Outbox::open(scratch.path(), &identity.box_id, names()).unwrap();
    let mut reports = Reports::new(Session::new(cloud.clone(), identity), outbox, None);
    reports.watch_health(Health::new(Box::new(Scripted::says([well()]))));
    let mut said = Vec::new();
    let pace = reports
        .step(t0(), MIDDLE, &mut |note| said.push(note.to_string()))
        .await;
    assert_eq!(pace, Pace::Rest(LOOK_EVERY));
    assert_eq!(cloud.take_calls(), ["challenge", "token", "outbox 1..8"]);
    assert!(said.is_empty(), "{said:?}");
    // Nothing looked for a journal: there is no place noted in one.
    assert_eq!(reports.outbox().cursor().unwrap(), None);
}

#[tokio::test(start_paused = true)]
async fn numbers_the_outbox_cannot_take_are_said_once_and_taken_again_when_it_can() {
    let mut rig = Rig::new("health-spoiled").await;
    rig.measures([well()]);
    spoil(rig.reports.outbox());
    rig.step().await;
    rig.after(LOOK_EVERY).await;
    let said = rig.take_said();
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(
        said[0].starts_with("reports: the outbox cannot be read or written: "),
        "{said:?}"
    );
    assert!(rig.sent().is_empty());
    // The disk is itself again: the look that was lost is taken at the next step, not
    // a minute later.
    mend(rig.reports.outbox());
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.sent(), ["outbox 1..8"]);
    assert!(rig.take_said().is_empty());
}

#[tokio::test(start_paused = true)]
async fn readings_that_go_for_want_of_room_are_said_when_that_begins_and_what_aired_stays() {
    let mut rig = Rig::new("health-full").await;
    rig.reports.outbox.keep_at_most(MOST, 10);
    rig.measures([well()]);
    rig.airs(0..2);
    rig.cloud.fail("outbox", Fault::Unreachable);
    rig.settle().await;
    assert!(rig.take_said().is_empty());
    // Every five minutes eight more readings, and the cloud stays away.
    for minute in 1..=20 {
        rig.cloud.fail("outbox", Fault::Unreachable);
        rig.minute(minute).await;
    }
    assert_eq!(
        rig.take_said(),
        [
            "reports: the outbox holds as many readings and starts of clips as it keeps; \
          the oldest go as new ones come, what aired stays"
        ]
    );
    // Ten readings and the two clips.
    assert_eq!(rig.waiting(), 12);
    rig.cloud.works_again();
    rig.after(Duration::from_mins(5)).await;
    let held = rig.lines(FIRST);
    assert_eq!(&held[..2], ["9 itm_0", "10 itm_1"]);
    assert_eq!(held.len(), 12);
    assert_eq!(rig.waiting(), 0);
}

#[tokio::test(start_paused = true)]
async fn a_clip_is_told_when_it_goes_on_air_and_again_when_it_has_left_it() {
    let mut rig = Rig::new("on-air").await;
    rig.write_to(1, &[started(0)]);
    assert_eq!(rig.settle().await, LOOK_EVERY);
    assert_eq!(rig.sent(), ["outbox 1..1"]);
    assert_eq!(rig.lines(FIRST), ["1 on air itm_0"]);
    // Three minutes on it hands over to the next one.
    rig.write_to(1, &[aired(0), started(1)]);
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.sent(), ["outbox 2..3"]);
    assert_eq!(
        rig.lines(FIRST),
        ["1 on air itm_0", "2 itm_0", "3 on air itm_1"]
    );
    assert!(rig.take_said().is_empty());
    assert_eq!(rig.waiting(), 0);
}

#[tokio::test(start_paused = true)]
async fn what_went_on_air_goes_for_want_of_room_like_readings_and_what_aired_stays() {
    let mut rig = Rig::new("on-air-full").await;
    rig.reports.outbox.keep_at_most(MOST, 3);
    // A night without the cloud: clip after clip starts and ends.
    for n in 0..6 {
        rig.cloud.fail("outbox", Fault::Unreachable);
        rig.write_to(1, &[started(n), aired(n)]);
        rig.after(LOOK_EVERY).await;
    }
    // Said when it began, and not for every clip after that.
    assert_eq!(
        rig.take_said(),
        [
            "reports: the outbox holds as many readings and starts of clips as it keeps; \
          the oldest go as new ones come, what aired stays"
        ]
    );
    assert_eq!(rig.waiting(), 9);
    rig.cloud.works_again();
    rig.after(Duration::from_mins(5)).await;
    assert_eq!(
        rig.lines(FIRST),
        [
            "2 itm_0",
            "4 itm_1",
            "6 itm_2",
            "7 on air itm_3",
            "8 itm_3",
            "9 on air itm_4",
            "10 itm_4",
            "11 on air itm_5",
            "12 itm_5"
        ]
    );
    assert_eq!(rig.waiting(), 0);
}

const TX: &str = "dev_01jeb7k4tq9v3m2x8c5n0p6r1c";

/// A number read from the transmitter this many seconds past six.
fn read(metric: &str, value: f64, seconds: i64) -> Reading {
    Reading {
        at: t0() + chrono::Duration::seconds(seconds),
        source: TX.parse().unwrap(),
        metric: metric.parse().unwrap(),
        value,
    }
}

#[tokio::test(start_paused = true)]
async fn what_was_read_from_the_station_s_devices_goes_up_stamped_as_it_was_read() {
    let mut rig = Rig::new("devices").await;
    let (into, from) = mpsc::channel(8);
    rig.reports.take_readings(from);
    into.try_send(read("answers", 1.0, 3)).unwrap();
    into.try_send(read("forward_power_w", 97.5, 4)).unwrap();
    // The step is ten seconds past six: a reading keeps the time of its look.
    let wall = t0() + chrono::Duration::seconds(10);
    assert_eq!(rig.step_at(wall).await, Pace::Rest(LOOK_EVERY));
    assert_eq!(
        rig.cloud.take_calls(),
        ["challenge", "token", "outbox 1..2"]
    );
    let held = rig.cloud.inner().outboxes[FIRST].clone();
    let told: Vec<(&str, &str, &str, f64)> = held
        .values()
        .map(|entry| {
            assert_eq!(entry["kind"], "reading");
            (
                entry["source"].as_str().unwrap(),
                entry["metric"].as_str().unwrap(),
                entry["at"].as_str().unwrap(),
                entry["value"].as_f64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        told,
        [
            (TX, "answers", "2027-01-11T06:00:03Z", 1.0),
            (TX, "forward_power_w", "2027-01-11T06:00:04Z", 97.5),
        ]
    );
    // Nothing new was read: the cloud is not asked anything.
    rig.after(LOOK_EVERY).await;
    assert!(rig.sent().is_empty());
    // Whoever read the devices is gone: nothing more comes, and nothing is wrong.
    drop(into);
    rig.after(LOOK_EVERY).await;
    assert!(rig.sent().is_empty());
    assert!(rig.take_said().is_empty());
}

#[tokio::test(start_paused = true)]
async fn the_box_s_own_numbers_and_its_devices_go_up_together() {
    let mut rig = Rig::new("devices-and-health").await;
    rig.measures([well()]);
    let (into, from) = mpsc::channel(8);
    rig.reports.take_readings(from);
    into.try_send(read("answers", 0.0, 1)).unwrap();
    rig.settle().await;
    let held = rig.cloud.inner().outboxes[FIRST].clone();
    let sources: Vec<&str> = held
        .values()
        .map(|entry| entry["source"].as_str().unwrap())
        .collect();
    assert_eq!(sources.len(), 9);
    assert!(sources[..8].iter().all(|source| *source == "box"));
    assert_eq!(sources[8], TX);
    assert_eq!(held[&9]["value"], 0.0);
}

#[tokio::test(start_paused = true)]
async fn many_readings_at_once_are_taken_in_parts_without_a_rest_in_between() {
    let mut rig = Rig::new("devices-many").await;
    let (into, from) = mpsc::channel(2000);
    rig.reports.take_readings(from);
    for n in 0..1200 {
        into.try_send(read("forward_power_w", f64::from(n), 0))
            .unwrap();
    }
    assert_eq!(rig.step().await, Pace::Again);
    assert_eq!(rig.step().await, Pace::Again);
    assert_eq!(rig.step().await, Pace::Rest(LOOK_EVERY));
    assert_eq!(
        rig.sent(),
        ["outbox 1..500", "outbox 501..1000", "outbox 1001..1200"]
    );
    assert_eq!(rig.waiting(), 0);
    let held = rig.cloud.inner().outboxes[FIRST].clone();
    assert_eq!(held[&1200]["value"], 1199.0);
}

#[tokio::test(start_paused = true)]
async fn device_readings_the_outbox_cannot_take_are_said_once_and_the_next_ones_go_up() {
    let mut rig = Rig::new("devices-spoiled").await;
    let (into, from) = mpsc::channel(8);
    rig.reports.take_readings(from);
    spoil(rig.reports.outbox());
    into.try_send(read("forward_power_w", 97.5, 1)).unwrap();
    rig.step().await;
    into.try_send(read("forward_power_w", 98.5, 6)).unwrap();
    rig.after(LOOK_EVERY).await;
    let said = rig.take_said();
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(
        said[0].starts_with("reports: the outbox cannot be read or written: "),
        "{said:?}"
    );
    assert!(rig.sent().is_empty());
    // The disk is itself again. What was read meanwhile is gone: every number comes again
    // within five minutes, as how things stand then.
    mend(rig.reports.outbox());
    into.try_send(read("forward_power_w", 99.5, 11)).unwrap();
    rig.after(LOOK_EVERY).await;
    assert_eq!(rig.sent(), ["outbox 1..1"]);
    let held = rig.cloud.inner().outboxes[FIRST].clone();
    assert_eq!(held[&1]["value"], 99.5);
    assert!(rig.take_said().is_empty());
}
