//! The sync against a made-up cloud that fails on purpose, on a real folder and a made-up
//! clock. No test here waits for real time.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

use std::{fs, path::Path};

use chrono::TimeDelta;
use tinbox_contract::box_v1::DevicePlan;
use tinbox_testkit::Scratch;

use super::*;
use crate::testing::{
    COMMUNITY, FakeCloud, Fault, bytes_of, clip, date, day_log, device, edition, manifest,
    sha256_of, t0,
};

/// A disk of a fixed size that holds nothing but the media folder.
struct Budget(u64);

fn folder_bytes(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.metadata() {
            Ok(meta) if meta.is_dir() => folder_bytes(&entry.path()),
            Ok(meta) => meta.len(),
            Err(_) => 0,
        })
        .sum()
}

impl Disk for Budget {
    fn free_bytes(&self, path: &Path) -> io::Result<u64> {
        Ok(self.0.saturating_sub(folder_bytes(path)))
    }
}

const ROOMY: u64 = 1_000_000_000;

/// The start of the machine the tests' box is in.
const BOOT: &str = "6c1d7c1e-0000-4000-8000-000000000002";

struct Rig {
    scratch: Scratch,
    cloud: FakeCloud,
    sync: Sync<FakeCloud, Budget>,
    started: Instant,
    settings: Settings,
    disk_bytes: u64,
}

impl Rig {
    fn new(name: &str) -> Self {
        Self::with(name, ROOMY, 0)
    }

    /// A box with a disk of `disk_bytes` of which `reserve_bytes` must stay free.
    fn with(name: &str, disk_bytes: u64, reserve_bytes: u64) -> Self {
        let scratch = Scratch::new(&format!("agent-sync-{name}")).unwrap();
        let (cloud, identity) = FakeCloud::with_box();
        let settings = Settings {
            reserve_bytes,
            ..Settings::default()
        };
        let sync = Self::start(&scratch, &cloud, identity, settings, disk_bytes);
        Self {
            scratch,
            cloud,
            sync,
            started: Instant::now(),
            settings,
            disk_bytes,
        }
    }

    fn start(
        scratch: &Scratch,
        cloud: &FakeCloud,
        identity: crate::identity::Identity,
        settings: Settings,
        disk_bytes: u64,
    ) -> Sync<FakeCloud, Budget> {
        Sync::new(
            Session::new(cloud.clone(), identity),
            Media::new(scratch.join("media")),
            StateFolder::new(scratch.join("state")),
            Budget(disk_bytes),
            settings,
            // The number that gives every wait without spread.
            Box::new(|| u32::MAX / 2),
        )
    }

    /// The agent stops and starts again on the same disk.
    fn restart(&mut self) {
        let identity =
            crate::identity::Identity::load(&self.scratch.join("data")).unwrap_or_else(|_| {
                // Kept the first time a test restarts: the same box, the same key.
                panic!("call keep_identity() before restart()")
            });
        self.sync = Self::start(
            &self.scratch,
            &self.cloud,
            identity,
            self.settings,
            self.disk_bytes,
        );
    }

    fn wall(&self) -> DateTime<Utc> {
        t0() + TimeDelta::from_std(self.started.elapsed()).unwrap()
    }

    /// Steps until the sync rests, and says what it said and how it came to rest.
    async fn run(&mut self) -> (Vec<String>, Step) {
        let mut notes = Vec::new();
        for _ in 0..10_000 {
            // The cloud's clock and the box's tell the same time.
            let wall = self.wall();
            self.cloud.inner().now = wall;
            let step = self
                .sync
                .step(wall, &mut |note| notes.push(note.to_string()))
                .await;
            if step != Step::Again {
                return (notes, step);
            }
        }
        panic!("the sync never came to rest");
    }

    /// Runs, then lets the time to the next look pass.
    async fn run_and_wait(&mut self) -> Vec<String> {
        let (notes, step) = self.run().await;
        let (Step::Idle(wait) | Step::Waiting(wait) | Step::Soon(wait)) = step else {
            panic!("came to rest on {step:?}");
        };
        tokio::time::advance(wait).await;
        notes
    }

    /// From now on the box takes new systems: it runs `running`, in its first start.
    fn take_systems(&mut self, running: &str) {
        self.sync.take_systems(crate::systems::NewSystems::new(
            self.scratch.join("systems"),
            self.scratch.join("tried"),
            Some(running.parse().unwrap()),
            BOOT,
        ));
    }

    fn media(&self, sha256: &Sha256) -> Option<Vec<u8>> {
        fs::read(
            self.scratch
                .join("media")
                .join(&sha256[..2])
                .join(sha256.as_str()),
        )
        .ok()
    }

    /// The state folder as the engine would read it: days with their versions, the ids of
    /// the bulletins, how many emergency clips.
    fn state(&self) -> (Vec<(String, u64)>, Vec<String>, usize) {
        let live = StateFolder::new(self.scratch.join("state")).load();
        (
            live.days
                .iter()
                .map(|(date, log)| (date.to_string(), log.version.get()))
                .collect(),
            live.editions
                .iter()
                .map(|edition| edition.edition_id.to_string())
                .collect(),
            live.filler.len(),
        )
    }
}

/// A file in the made-up cloud: its name and its length.
fn song(cloud: &FakeCloud, seed: u8, len: usize) -> (Sha256, usize) {
    (cloud.store(&bytes_of(seed, len)), len)
}

fn short(sha256: &Sha256) -> &str {
    &sha256[..8]
}

/// Two days, news and an emergency list: what a small station's box should hold.
struct Station {
    a: (Sha256, usize),
    b: (Sha256, usize),
    c: (Sha256, usize),
    news: (Sha256, usize),
    spare: (Sha256, usize),
}

impl Station {
    fn on(cloud: &FakeCloud) -> Self {
        let station = Self {
            a: song(cloud, 1, 5000),
            b: song(cloud, 2, 6000),
            c: song(cloud, 3, 7000),
            news: song(cloud, 4, 900),
            spare: song(cloud, 5, 8000),
        };
        let mut inner = cloud.inner();
        inner.days.insert(
            date("2027-01-11"),
            day_log("2027-01-11", 1, &[&station.a.0, &station.b.0], None),
        );
        inner.days.insert(
            date("2027-01-12"),
            day_log("2027-01-12", 1, &[&station.c.0, &station.a.0], None),
        );
        drop(inner);
        cloud.publish(station.manifest(1, "fe_1"));
        station
    }

    fn manifest(&self, first_day_version: u64, news_id: &str) -> Manifest {
        manifest(
            &[("2027-01-11", first_day_version), ("2027-01-12", 1)],
            &[edition("fed_news", news_id, &self.news.0)],
            &[&self.spare.0, &self.a.0],
            &[
                (&self.a.0, self.a.1),
                (&self.b.0, self.b.1),
                (&self.c.0, self.c.1),
                (&self.news.0, self.news.1),
                (&self.spare.0, self.spare.1),
            ],
        )
    }
}

#[tokio::test(start_paused = true)]
async fn an_empty_box_fetches_everything_and_gives_it_to_the_engine_as_it_becomes_whole() {
    let mut rig = Rig::new("first");
    let station = Station::on(&rig.cloud);
    let (notes, step) = rig.run().await;
    assert_eq!(step, Step::Idle(Duration::from_secs(20)));
    let (a, b, c, news, spare) = (
        short(&station.a.0),
        short(&station.b.0),
        short(&station.c.0),
        short(&station.news.0),
        short(&station.spare.0),
    );
    assert_eq!(
        rig.cloud.take_calls(),
        [
            "challenge".to_owned(),
            "token".into(),
            "manifest".into(),
            "day 2027-01-11".into(),
            "day 2027-01-12".into(),
            // Bulletins, today, the emergency list, the days after.
            format!("file {news} from 0"),
            format!("file {a} from 0"),
            format!("file {b} from 0"),
            format!("file {spare} from 0"),
            format!("file {c} from 0"),
        ]
    );
    // Each thing went to the engine as soon as its own files were there, not at the end.
    let said: Vec<&str> = notes
        .iter()
        .map(String::as_str)
        .filter(|note| !note.starts_with("fetched"))
        .collect();
    assert_eq!(
        said,
        [
            "new manifest: 2 days, 5 files, 5 to fetch",
            "bulletins are live: 1",
            "emergency list is live: 1 of 2 clips",
            "day 2027-01-11 version 1 is live",
            "emergency list is live: 2 of 2 clips",
            "day 2027-01-12 version 1 is live",
        ]
    );
    assert_eq!(
        rig.state(),
        (
            vec![("2027-01-11".into(), 1), ("2027-01-12".into(), 1)],
            vec!["fe_1".into()],
            2
        )
    );
    assert_eq!(rig.media(&station.a.0).unwrap(), bytes_of(1, 5000));
    assert_eq!(rig.media(&station.spare.0).unwrap(), bytes_of(5, 8000));
    // No download is left lying about.
    assert_eq!(
        fs::read_dir(rig.scratch.join("media/.part"))
            .unwrap()
            .count(),
        0
    );
}

#[tokio::test(start_paused = true)]
async fn how_much_of_the_audio_is_here_is_told_as_it_comes() {
    let mut rig = Rig::new("audio-count");
    Station::on(&rig.cloud);
    let (tell, audio) = tokio::sync::watch::channel(None);
    rig.sync.tell_audio(tell);
    let mut seen = Vec::new();
    loop {
        let wall = rig.wall();
        rig.cloud.inner().now = wall;
        let step = rig.sync.step(wall, &mut |_| {}).await;
        if let Some(count) = *audio.borrow()
            && seen.last() != Some(&count)
        {
            seen.push(count);
        }
        if step != Step::Again {
            break;
        }
    }
    let count = |missing| crate::vitals::AudioCount {
        wanted: 5,
        missing,
        days: 2,
    };
    // Five files listed; one fewer to fetch after each.
    assert_eq!(
        seen,
        [count(5), count(4), count(3), count(2), count(1), count(0)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_box_in_step_only_asks_whether_anything_changed() {
    let mut rig = Rig::new("idle");
    let _station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    rig.cloud.take_calls();
    for _ in 0..3 {
        assert_eq!(rig.run_and_wait().await, Vec::<String>::new());
    }
    assert_eq!(rig.cloud.take_calls(), [r#"manifest if not "m1""#; 3]);
    // And not more often than every twenty seconds, however often it is stepped.
    for _ in 0..5 {
        let (_, step) = rig.run().await;
        assert!(matches!(step, Step::Idle(_)));
    }
    assert_eq!(rig.cloud.take_calls(), [r#"manifest if not "m1""#]);
}

#[tokio::test(start_paused = true)]
async fn a_new_bulletin_is_live_when_it_is_whole_and_the_old_one_stays_until_then() {
    let mut rig = Rig::new("bulletin");
    let mut station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    rig.cloud.take_calls();

    station.news = song(&rig.cloud, 9, 3000);
    rig.cloud.publish(station.manifest(1, "fe_2"));
    // The line drops in the middle of the new bulletin.
    rig.cloud.fail("file", Fault::DropAfter(2000));
    let (notes, step) = rig.run().await;
    assert_eq!(
        notes,
        [
            "new manifest: 2 days, 5 files, 1 to fetch",
            "the cloud cannot be reached: the connection broke"
        ]
    );
    assert_eq!(step, Step::Waiting(Duration::from_secs(2)));
    assert_eq!(rig.state().1, ["fe_1"]);

    tokio::time::advance(Duration::from_secs(2)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(
        notes,
        [
            "the cloud answers again".to_owned(),
            format!(
                "fetched {} (3000 bytes, picked up at 2000)",
                &station.news.0[..12]
            ),
            "bulletins are live: 1".into(),
        ]
    );
    assert_eq!(rig.state().1, ["fe_2"]);
    assert_eq!(rig.media(&station.news.0).unwrap(), bytes_of(9, 3000));
    let news = short(&station.news.0);
    assert_eq!(
        rig.cloud.take_calls(),
        [
            r#"manifest if not "m1""#.to_owned(),
            format!("file {news} from 0"),
            format!("file {news} from 2000"),
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_new_version_of_a_day_replaces_the_old_one_only_when_its_files_are_here() {
    let mut rig = Rig::new("version");
    let station = Station::on(&rig.cloud);
    rig.run_and_wait().await;

    // Someone swaps a song of today for a new upload.
    let fresh = song(&rig.cloud, 7, 4000);
    rig.cloud.inner().days.insert(
        date("2027-01-11"),
        day_log("2027-01-11", 2, &[&station.a.0, &fresh.0], None),
    );
    let mut next = station.manifest(2, "fe_1");
    next.files.push(FileRef {
        sha256: fresh.0.clone(),
        size_bytes: 4000,
    });
    rig.cloud.publish(next);
    rig.cloud.fail("file", Fault::Unreachable);
    rig.run_and_wait().await;
    // Version 1 plays on while the new song is on its way.
    assert_eq!(rig.state().0[0], ("2027-01-11".into(), 1));
    let (notes, _) = rig.run().await;
    assert!(notes.contains(&"day 2027-01-11 version 2 is live".to_owned()));
    assert_eq!(rig.state().0[0], ("2027-01-11".into(), 2));
    // The song version 1 played stays on the disk: there is room.
    assert!(rig.media(&station.b.0).is_some());
}

#[tokio::test(start_paused = true)]
async fn a_file_that_arrives_broken_is_tried_three_times_and_then_nothing_waits_for_it() {
    let mut rig = Rig::new("broken");
    let station = Station::on(&rig.cloud);
    // The cloud's copy of song b is not the bytes its name says.
    rig.cloud
        .inner()
        .files
        .insert(station.b.0.to_string(), bytes_of(99, station.b.1));
    let (notes, step) = rig.run().await;
    assert!(matches!(step, Step::Idle(_)));
    let broken: Vec<&String> = notes
        .iter()
        .filter(|note| note.contains("arrived broken"))
        .collect();
    let name = &station.b.0[..12];
    assert_eq!(
        broken,
        [
            &format!("{name} arrived broken (not the bytes its name says)"),
            &format!("{name} arrived broken (not the bytes its name says)"),
            &format!(
                "{name} arrived broken (not the bytes its name says); leaving it until the manifest changes"
            ),
        ]
    );
    // The day plays without it: the engine passes over a file it does not have.
    assert_eq!(rig.state().0.len(), 2);
    assert_eq!(rig.media(&station.b.0), None);
    assert_eq!(
        fs::read_dir(rig.scratch.join("media/.part"))
            .unwrap()
            .count(),
        0
    );
    // It is not asked for again while the manifest stands...
    rig.cloud.take_calls();
    tokio::time::advance(Duration::from_secs(20)).await;
    rig.run_and_wait().await;
    assert_eq!(rig.cloud.take_calls(), [r#"manifest if not "m1""#]);
    // ...and is when it changes, by which time the cloud's copy was put right.
    rig.cloud.store(&bytes_of(2, station.b.1));
    rig.cloud.publish(station.manifest(1, "fe_1"));
    let (notes, _) = rig.run().await;
    assert_eq!(
        notes,
        [
            "new manifest: 2 days, 5 files, 1 to fetch".to_owned(),
            format!("fetched {name} (6000 bytes)"),
        ]
    );
    assert_eq!(rig.media(&station.b.0).unwrap(), bytes_of(2, 6000));
}

#[tokio::test(start_paused = true)]
async fn a_file_with_one_byte_changed_on_the_way_is_fetched_again() {
    let mut rig = Rig::new("flipped");
    let station = Station::on(&rig.cloud);
    rig.cloud.fail("file", Fault::Corrupt);
    let (notes, _) = rig.run().await;
    let name = &station.news.0[..12];
    assert_eq!(
        &notes[1..3],
        [
            format!("{name} arrived broken (not the bytes its name says)"),
            format!("fetched {name} (900 bytes)"),
        ]
    );
    assert_eq!(rig.media(&station.news.0).unwrap(), bytes_of(4, 900));
}

#[tokio::test(start_paused = true)]
async fn a_file_that_goes_on_past_its_length_is_cut_off_and_never_kept() {
    let mut rig = Rig::new("longer");
    let station = Station::on(&rig.cloud);
    for _ in 0..3 {
        rig.cloud.fail("file", Fault::Longer(50_000));
    }
    let (notes, _) = rig.run().await;
    let name = &station.news.0[..12];
    assert_eq!(
        notes
            .iter()
            .filter(|note| note.contains("longer than listed"))
            .count(),
        3
    );
    assert!(notes.contains(&format!(
        "{name} arrived broken (longer than listed); leaving it until the manifest changes"
    )));
    assert_eq!(rig.media(&station.news.0), None);
    // Nothing of it stays on the disk, and the rest of the station is there.
    assert!(folder_bytes(&rig.scratch.join("media")) <= 5000 + 6000 + 7000 + 8000);
    assert_eq!(rig.state().0.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_file_the_cloud_lists_and_does_not_have_holds_nothing_up() {
    let mut rig = Rig::new("missing");
    let station = Station::on(&rig.cloud);
    rig.cloud.inner().files.remove(station.b.0.as_str());
    let (notes, step) = rig.run().await;
    assert!(matches!(step, Step::Idle(_)));
    assert!(notes.contains(&format!(
        "the cloud lists {} and does not have it",
        &station.b.0[..12]
    )));
    assert_eq!(rig.state().0.len(), 2);
    let asked = rig
        .cloud
        .calls()
        .iter()
        .filter(|call| call.starts_with(&format!("file {}", short(&station.b.0))))
        .count();
    assert_eq!(asked, 1);
}

#[tokio::test(start_paused = true)]
async fn a_cloud_out_of_reach_is_said_once_and_asked_less_and_less_often() {
    let mut rig = Rig::new("outage");
    let _station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    rig.cloud.take_calls();
    for _ in 0..12 {
        rig.cloud.fail("manifest", Fault::Unreachable);
    }
    let mut said = Vec::new();
    let mut waits = Vec::new();
    for _ in 0..12 {
        let (notes, step) = rig.run().await;
        said.extend(notes);
        let Step::Waiting(wait) = step else {
            panic!("{step:?}")
        };
        waits.push(wait);
        tokio::time::advance(wait).await;
    }
    assert_eq!(said, ["the cloud cannot be reached: no connection"]);
    assert_eq!(
        waits,
        [2, 4, 8, 16, 32, 64, 128, 256, 300, 300, 300, 300].map(Duration::from_secs)
    );
    assert_eq!(rig.cloud.take_calls().len(), 12);
    // Nothing the engine has was touched.
    assert_eq!(rig.state().0.len(), 2);

    let (notes, step) = rig.run().await;
    assert_eq!(notes, ["the cloud answers again"]);
    assert_eq!(step, Step::Idle(Duration::from_secs(20)));
    // The next failure is a first one again.
    tokio::time::advance(Duration::from_secs(20)).await;
    rig.cloud.fail("manifest", Fault::Unreachable);
    let (_, step) = rig.run().await;
    assert_eq!(step, Step::Waiting(Duration::from_secs(2)));
}

#[tokio::test(start_paused = true)]
async fn a_refusal_is_said_every_time_and_tried_again_with_a_growing_wait() {
    let mut rig = Rig::new("refused");
    let _station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    rig.cloud
        .fail("manifest", Fault::Refused(400, "bad_request"));
    rig.cloud
        .fail("manifest", Fault::Refused(400, "bad_request"));
    let (notes, step) = rig.run().await;
    assert_eq!(notes, ["the cloud refused the request (400 bad_request)"]);
    assert_eq!(step, Step::Waiting(Duration::from_secs(2)));
    tokio::time::advance(Duration::from_secs(2)).await;
    let (notes, step) = rig.run().await;
    assert_eq!(notes, ["the cloud refused the request (400 bad_request)"]);
    assert_eq!(step, Step::Waiting(Duration::from_secs(4)));
    tokio::time::advance(Duration::from_secs(4)).await;
    // It was never called an outage, so there is no "answers again" either.
    let (notes, step) = rig.run().await;
    assert_eq!(notes, Vec::<String>::new());
    assert!(matches!(step, Step::Idle(_)));
    assert_eq!(rig.state().0.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_box_the_cloud_no_longer_knows_plays_on_with_what_it_has() {
    let mut rig = Rig::new("signed-out");
    let _station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    rig.cloud.end_tokens();
    rig.cloud.inner().boxes.clear();
    let (notes, step) = rig.run().await;
    assert_eq!(
        notes,
        ["the cloud does not know this box (any more); playing on with what is here"]
    );
    assert_eq!(step, Step::Waiting(Duration::from_mins(5)));
    assert_eq!(rig.state().0.len(), 2);
    assert_eq!(rig.state().2, 2);
    // It asks again every five minutes and says it once.
    for _ in 0..3 {
        tokio::time::advance(Duration::from_mins(5)).await;
        let (notes, step) = rig.run().await;
        assert_eq!(notes, Vec::<String>::new());
        assert_eq!(step, Step::Waiting(Duration::from_mins(5)));
    }
    // Enrolled again with the same key (a person put the box back), it goes on by itself.
    let keys = &rig.sync.session.identity().keys;
    rig.cloud.enrolled(crate::testing::BOX, keys);
    tokio::time::advance(Duration::from_mins(5)).await;
    let (notes, step) = rig.run().await;
    assert_eq!(notes, Vec::<String>::new());
    assert!(matches!(step, Step::Idle(_)));
}

#[tokio::test(start_paused = true)]
async fn a_manifest_older_than_the_days_is_asked_for_again() {
    let mut rig = Rig::new("stale");
    let station = Station::on(&rig.cloud);
    // The manifest lists version 2 of today; the cloud has moved on to version 3.
    rig.cloud.publish(station.manifest(2, "fe_1"));
    rig.cloud.inner().days.insert(
        date("2027-01-11"),
        day_log("2027-01-11", 3, &[&station.a.0], None),
    );
    let (notes, step) = rig.run().await;
    assert_eq!(
        notes,
        [
            "new manifest: 2 days, 5 files, 5 to fetch",
            "the days changed while fetching them; asking again"
        ]
    );
    assert_eq!(step, Step::Soon(Duration::from_secs(2)));
    // Nothing is fetched or given to the engine on a guess.
    assert!(
        rig.cloud
            .calls()
            .iter()
            .all(|call| !call.starts_with("file"))
    );
    assert_eq!(rig.state(), (vec![], vec![], 0));

    tokio::time::advance(Duration::from_secs(2)).await;
    rig.cloud.publish(station.manifest(3, "fe_1"));
    let (_, step) = rig.run().await;
    assert!(matches!(step, Step::Idle(_)));
    assert_eq!(rig.state().0[0], ("2027-01-11".into(), 3));
}

#[tokio::test(start_paused = true)]
async fn a_cloud_that_goes_on_listing_a_day_it_does_not_give_is_asked_quietly() {
    let mut rig = Rig::new("stale-for-good");
    let station = Station::on(&rig.cloud);
    rig.cloud.inner().days.remove(&date("2027-01-12"));
    let notes = rig.run_and_wait().await;
    assert_eq!(
        notes.last().unwrap(),
        "the days changed while fetching them; asking again"
    );
    rig.cloud.take_calls();
    // An hour of it: asked every twenty seconds, and nothing more is said.
    for _ in 0..180 {
        let (notes, step) = rig.run().await;
        assert_eq!(notes, Vec::<String>::new());
        assert_eq!(step, Step::Soon(Duration::from_secs(20)));
        tokio::time::advance(Duration::from_secs(20)).await;
    }
    let calls = rig.cloud.take_calls();
    for asked in ["manifest", "day 2027-01-12"] {
        assert_eq!(
            calls.iter().filter(|call| call.starts_with(asked)).count(),
            180
        );
    }
    // Nothing went to the engine on half a manifest.
    assert_eq!(rig.state(), (vec![], vec![], 0));
    // When the day is there, everything follows.
    rig.cloud.inner().days.insert(
        date("2027-01-12"),
        day_log("2027-01-12", 1, &[&station.c.0, &station.a.0], None),
    );
    let (_, step) = rig.run().await;
    assert!(matches!(step, Step::Idle(_)));
    assert_eq!(rig.state().0.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_day_the_cloud_lists_and_does_not_give_is_asked_for_again_too() {
    let mut rig = Rig::new("no-day");
    let _station = Station::on(&rig.cloud);
    rig.cloud.inner().days.remove(&date("2027-01-12"));
    let (notes, step) = rig.run().await;
    assert_eq!(step, Step::Soon(Duration::from_secs(2)));
    assert_eq!(
        notes.last().unwrap(),
        "the days changed while fetching them; asking again"
    );
}

#[tokio::test(start_paused = true)]
async fn what_another_station_should_hold_is_left_alone() {
    let mut rig = Rig::new("other-station");
    let station = Station::on(&rig.cloud);
    let mut other = serde_json::to_value(station.manifest(1, "fe_1")).unwrap();
    other["stationId"] = "stn_someone_else".into();
    rig.cloud.publish(serde_json::from_value(other).unwrap());
    let (notes, step) = rig.run().await;
    assert_eq!(
        notes,
        ["the cloud sent what another station should hold; leaving it"]
    );
    assert!(matches!(step, Step::Idle(_)));
    assert_eq!(rig.state(), (vec![], vec![], 0));
    assert!(
        rig.cloud
            .calls()
            .iter()
            .all(|call| !call.starts_with("file"))
    );
    // Said once, however long it lasts.
    tokio::time::advance(Duration::from_secs(20)).await;
    assert_eq!(rig.run().await.0, Vec::<String>::new());
}

#[tokio::test(start_paused = true)]
async fn a_box_that_starts_again_fetches_nothing_it_has() {
    let mut rig = Rig::new("restart");
    let station = Station::on(&rig.cloud);
    rig.sync
        .session
        .identity()
        .save(&rig.scratch.join("data"))
        .unwrap();
    rig.run_and_wait().await;
    rig.cloud.take_calls();

    rig.restart();
    let (notes, step) = rig.run().await;
    assert_eq!(notes, ["new manifest: 2 days, 5 files, 0 to fetch"]);
    assert!(matches!(step, Step::Idle(_)));
    // It signs in and reads the manifest; the days are with the engine already.
    assert_eq!(rig.cloud.take_calls(), ["challenge", "token", "manifest"]);

    // Stopped in the middle of a file: the rest of it is fetched, not all of it.
    let fresh = song(&rig.cloud, 8, 10_000);
    let mut next = station.manifest(1, "fe_1");
    next.filler.push(clip(&fresh.0));
    next.files.push(FileRef {
        sha256: fresh.0.clone(),
        size_bytes: 10_000,
    });
    rig.cloud.publish(next);
    rig.cloud.fail("file", Fault::DropAfter(6000));
    tokio::time::advance(Duration::from_secs(20)).await;
    rig.run().await;
    rig.cloud.take_calls();
    rig.restart();
    let (notes, _) = rig.run().await;
    assert!(notes.contains(&format!(
        "fetched {} (10000 bytes, picked up at 6000)",
        &fresh.0[..12]
    )));
    assert_eq!(
        rig.cloud.take_calls()[3],
        format!("file {} from 6000", short(&fresh.0))
    );
    assert_eq!(rig.media(&fresh.0).unwrap(), bytes_of(8, 10_000));
    assert_eq!(rig.state().2, 3);
}

#[tokio::test(start_paused = true)]
async fn a_download_nobody_wants_any_more_is_thrown_away() {
    let mut rig = Rig::new("unwanted");
    let station = Station::on(&rig.cloud);
    rig.cloud.fail("file", Fault::DropAfter(500));
    rig.run_and_wait().await;
    assert_eq!(
        fs::read_dir(rig.scratch.join("media/.part"))
            .unwrap()
            .count(),
        1
    );
    // The bulletin it was fetching is replaced by a newer one before it is whole.
    let mut next = station;
    next.news = song(&rig.cloud, 9, 700);
    rig.cloud.publish(next.manifest(1, "fe_2"));
    tokio::time::advance(Duration::from_secs(20)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(
        fs::read_dir(rig.scratch.join("media/.part"))
            .unwrap()
            .count(),
        0
    );
    assert_eq!(rig.state().1, ["fe_2"]);
    // The old bulletin was never whole, so it was never given to the engine.
    assert_eq!(
        notes
            .iter()
            .filter(|note| note.starts_with("bulletins are live"))
            .count(),
        1
    );
}

#[tokio::test(start_paused = true)]
async fn a_file_on_the_disk_that_is_not_its_listed_length_is_fetched_again() {
    let mut rig = Rig::new("short-file");
    let station = Station::on(&rig.cloud);
    let folder = rig.scratch.join("media").join(&station.a.0[..2]);
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join(station.a.0.as_str()), b"cut off").unwrap();
    let (notes, _) = rig.run().await;
    assert_eq!(notes[0], "new manifest: 2 days, 5 files, 5 to fetch");
    assert_eq!(rig.media(&station.a.0).unwrap(), bytes_of(1, 5000));
}

#[tokio::test(start_paused = true)]
async fn days_that_are_over_leave_the_engine_s_folder() {
    let mut rig = Rig::new("over");
    let station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    // Two days later the cloud lists the 13th and 14th.
    for (day, song) in [("2027-01-13", &station.a.0), ("2027-01-14", &station.b.0)] {
        rig.cloud
            .inner()
            .days
            .insert(date(day), day_log(day, 1, &[song], None));
    }
    let mut next = serde_json::to_value(station.manifest(1, "fe_1")).unwrap();
    next["days"] = serde_json::json!([
        { "date": "2027-01-13", "version": 1 },
        { "date": "2027-01-14", "version": 1 },
    ]);
    rig.cloud.publish(serde_json::from_value(next).unwrap());
    let (notes, _) = rig.run().await;
    assert!(notes.contains(&"day 2027-01-11 is over and was removed".to_owned()));
    // The day before the first one listed stays: it may still be playing out somewhere.
    assert_eq!(
        rig.state()
            .0
            .iter()
            .map(|(date, _)| date.as_str())
            .collect::<Vec<_>>(),
        ["2027-01-12", "2027-01-13", "2027-01-14"]
    );
}

#[tokio::test(start_paused = true)]
async fn old_audio_makes_room_oldest_first_and_nothing_in_use_is_ever_removed() {
    // A disk of 40,000 bytes of which 5,000 must stay free. The station needs 26,900.
    let mut rig = Rig::with("room", 40_000, 5_000);
    let station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    assert_eq!(folder_bytes(&rig.scratch.join("media")), 26_900);

    // The rotation moves on: three new songs of 4,000 bytes replace b and c, one after
    // the other, so that b is the oldest file nothing plays.
    let mut current = station.manifest(1, "fe_1");
    let mut newest = Vec::new();
    for (round, seed) in [(2_u64, 21_u8), (3, 22), (4, 23)] {
        let fresh = song(&rig.cloud, seed, 4000);
        rig.cloud.inner().days.insert(
            date("2027-01-11"),
            day_log("2027-01-11", round, &[&station.a.0, &fresh.0], None),
        );
        rig.cloud.inner().days.insert(
            date("2027-01-12"),
            day_log("2027-01-12", round, &[&station.a.0], None),
        );
        let mut next = serde_json::to_value(&current).unwrap();
        next["days"] = serde_json::json!([
            { "date": "2027-01-11", "version": round },
            { "date": "2027-01-12", "version": round },
        ]);
        next["files"] = serde_json::json!([
            { "sha256": station.a.0, "sizeBytes": 5000 },
            { "sha256": station.news.0, "sizeBytes": 900 },
            { "sha256": station.spare.0, "sizeBytes": 8000 },
            { "sha256": fresh.0, "sizeBytes": 4000 },
        ]);
        current = serde_json::from_value(next).unwrap();
        rig.cloud.publish(current.clone());
        let notes = rig.run_and_wait().await;
        newest.push((fresh.0, notes));
    }
    // The first two fit as they are: 26,900 + 4,000 + 4,000 leaves 5,100 free.
    assert!(newest[0].1.iter().all(|note| !note.starts_with("removed")));
    assert!(newest[1].1.iter().all(|note| !note.starts_with("removed")));
    // The third does not. Song b went out of use first and is the one to go; c, the first
    // two new songs (no longer played) and everything in use stay.
    assert!(
        newest[2]
            .1
            .contains(&"removed 1 files (6000 bytes) to make room".to_owned())
    );
    assert_eq!(rig.media(&station.b.0), None);
    assert!(rig.media(&station.c.0).is_some());
    for kept in [
        &station.a.0,
        &station.news.0,
        &station.spare.0,
        &newest[2].0,
    ] {
        assert!(rig.media(kept).is_some());
    }
    assert!(folder_bytes(&rig.scratch.join("media")) <= 35_000);
}

#[tokio::test(start_paused = true)]
async fn a_disk_too_small_for_everything_holds_what_plays_first_and_is_at_rest() {
    // Room for the bulletin and the first day (a and b), and for nothing more: of the
    // emergency list only song a, which the day plays anyway.
    let mut rig = Rig::with("full", 15_000, 1_000);
    let (tell, audio) = tokio::sync::watch::channel(None);
    rig.sync.tell_audio(tell);
    let station = Station::on(&rig.cloud);
    let (notes, step) = rig.run().await;
    // Nothing is in the way: the box holds what it can.
    assert_eq!(step, Step::Idle(Duration::from_secs(20)));
    assert!(
        notes.contains(
            &"the disk has room for the first 1 of 2 days; the others come when it is their turn"
                .to_owned()
        ),
        "{notes:?}"
    );
    assert_eq!(
        rig.state(),
        (vec![("2027-01-11".into(), 1)], vec!["fe_1".into()], 1)
    );
    assert_eq!(
        *audio.borrow(),
        Some(crate::vitals::AudioCount {
            wanted: 3,
            missing: 0,
            days: 1
        })
    );
    assert_eq!(rig.media(&station.spare.0), None);
    assert_eq!(rig.media(&station.c.0), None);
    // Asked again and again, it says so once.
    for _ in 0..4 {
        let notes = rig.run_and_wait().await;
        assert_eq!(notes, Vec::<String>::new());
    }
}

/// Song number `n` of a rotation: 1,000 bytes.
fn rotation(cloud: &FakeCloud, n: u8) -> Sha256 {
    song(cloud, 100 + n, 1000).0
}

/// The cloud lists four days from the `first`th of January: each plays the next three of
/// twelve songs, so that every song is always listed for some day, as it is at a station
/// that plays its songs again within the week.
fn four_days_from(cloud: &FakeCloud, first: u8) -> Manifest {
    let mut days = Vec::new();
    for day in first..first + 4 {
        let songs = [0, 1, 2].map(|n| rotation(cloud, (day * 3 + n) % 12));
        let name = format!("2027-01-{day}");
        let log = day_log(&name, 1, &songs.iter().collect::<Vec<_>>(), None);
        cloud.inner().days.insert(date(&name), log);
        days.push(name);
    }
    let files: Vec<Sha256> = (0..12).map(|n| rotation(cloud, n)).collect();
    manifest(
        &days.iter().map(|day| (day.as_str(), 1)).collect::<Vec<_>>(),
        &[],
        &[],
        &files.iter().map(|file| (file, 1000)).collect::<Vec<_>>(),
    )
}

#[tokio::test(start_paused = true)]
async fn a_small_disk_has_today_whole_every_day_however_long_it_runs() {
    // What happened to the test box: songs of later days filled its disk, were listed and so
    // never made way, and on 22 and 24 December the day itself did not fit any more.
    let mut rig = Rig::with("rolling", 8_500, 1_000);
    for first in 11..25 {
        rig.cloud.publish(four_days_from(&rig.cloud, first));
        rig.run().await;
        // Ten minutes into the day, yesterday's songs may go.
        tokio::time::advance(Duration::from_mins(10)).await;
        let (notes, step) = rig.run().await;
        assert!(matches!(step, Step::Idle(_)), "{first}: {notes:?}");
        let days: Vec<String> = rig.state().0.into_iter().map(|(day, _)| day).collect();
        for day in [first, first + 1] {
            assert!(
                days.contains(&format!("2027-01-{day}")),
                "{first}: {days:?}"
            );
            for n in 0..3 {
                assert!(
                    rig.media(&rotation(&rig.cloud, (day * 3 + n) % 12))
                        .is_some()
                );
            }
        }
        assert!(folder_bytes(&rig.scratch.join("media")) <= 7_500);
        // Every day the engine has and that is not over is whole.
        for (day, log) in &rig.sync.live().days {
            assert!(
                room::is_over(log, rig.wall())
                    || files_of(log).iter().all(|file| rig.media(file).is_some()),
                "{first}: {day}"
            );
        }
        // Fetched once a day at most: nothing is removed and fetched again.
        let calls = rig.cloud.take_calls();
        let fetched = calls.iter().filter(|call| call.starts_with("file")).count();
        assert!(
            fetched <= if first == 11 { 6 } else { 3 },
            "{first}: {calls:?}"
        );
        tokio::time::advance(Duration::from_mins(24 * 60 - 10)).await;
    }
}

#[tokio::test(start_paused = true)]
async fn a_day_ahead_is_taken_back_before_its_audio_makes_way_for_today() {
    // All of it fits at first: 26,900 of 27,000.
    let mut rig = Rig::with("back", 28_000, 1_000);
    let station = Station::on(&rig.cloud);
    rig.run_and_wait().await;
    assert_eq!(rig.state().0.len(), 2);

    // Today gets another song, and now tomorrow does not fit.
    let extra = song(&rig.cloud, 31, 4000);
    rig.cloud.inner().days.insert(
        date("2027-01-11"),
        day_log(
            "2027-01-11",
            2,
            &[&station.a.0, &station.b.0, &extra.0],
            None,
        ),
    );
    let mut next = station.manifest(2, "fe_1");
    next.files.push(FileRef {
        sha256: extra.0.clone(),
        size_bytes: 4000,
    });
    rig.cloud.publish(next);
    let (notes, step) = rig.run().await;
    assert!(matches!(step, Step::Idle(_)), "{notes:?}");
    let place = |what: &str| notes.iter().position(|note| note.starts_with(what));
    assert!(place("day 2027-01-12 was taken back").unwrap() < place("removed 1 files").unwrap());
    assert_eq!(rig.state().0, [("2027-01-11".into(), 2)]);
    assert_eq!(rig.media(&station.c.0), None);
    assert!(rig.media(&station.b.0).is_some() && rig.media(&station.spare.0).is_some());

    // With a larger disk tomorrow comes back by itself.
    rig.sync.disk = Budget(ROOMY);
    let notes = rig.run_and_wait().await;
    let (more, _) = rig.run().await;
    let notes = [notes, more].concat();
    assert!(
        notes.contains(&"the disk has room for all 2 days again".to_owned()),
        "{notes:?}"
    );
    assert_eq!(rig.state().0.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_small_disk_takes_a_new_system_before_its_third_day() {
    let mut rig = Rig::with("small-system", 11_000, 1_000);
    rig.take_systems("20261201.aaaaaaa");
    let bundle = song(&rig.cloud, 7, 3_000);
    let listed = four_days_from(&rig.cloud, 11);
    rig.cloud
        .publish(with_system(listed, &bundle, "20261218.bbbbbbb", None));
    rig.run().await;
    let files: Vec<String> = rig
        .cloud
        .take_calls()
        .into_iter()
        .filter(|call| call.starts_with("file"))
        .collect();
    // Three songs a day for two days, then the bundle.
    assert_eq!(files[6], format!("file {} from 0", short(&bundle.0)));
}

#[tokio::test(start_paused = true)]
async fn a_bulletin_may_use_the_room_that_is_kept_free_and_a_song_may_not() {
    // A disk of 10,000 bytes of which 5,000 must stay free: no song fits.
    let mut rig = Rig::with("news-room", 10_000, 5_000);
    let mut station = Station::on(&rig.cloud);
    let notes = rig.run_and_wait().await;
    assert_eq!(
        &notes[1..],
        [
            "the disk has no room for a whole day: only the emergency list is kept".into(),
            format!("fetched {} (900 bytes)", &station.news.0[..12]),
            "bulletins are live: 1".into(),
        ]
    );
    assert_eq!(rig.state(), (vec![], vec!["fe_1".into()], 0));

    // The next bulletin comes in all the same, at the next look.
    station.news = song(&rig.cloud, 9, 1200);
    rig.cloud.publish(station.manifest(1, "fe_2"));
    let notes = rig.run_and_wait().await;
    assert!(
        notes.contains(&"bulletins are live: 1".to_owned()),
        "{notes:?}"
    );
    assert_eq!(rig.state().1, ["fe_2"]);
    assert_eq!(rig.media(&station.news.0).unwrap(), bytes_of(9, 1200));
    // When room is made (someone clears the disk), the songs follow without a new manifest.
    rig.sync.disk = Budget(ROOMY);
    let (notes, step) = rig.run().await;
    assert!(matches!(step, Step::Idle(_)), "{notes:?}");
    assert_eq!(rig.state().0.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_bulletin_that_comes_in_during_a_long_catch_up_is_fetched_next() {
    let mut rig = Rig::new("catch-up");
    let mut station = Station::on(&rig.cloud);
    // Every file takes a while: the line is slow.
    let mut notes = Vec::new();
    let mut fetched = 0;
    while fetched < 2 {
        let wall = rig.wall();
        let step = rig
            .sync
            .step(wall, &mut |note| notes.push(note.to_string()))
            .await;
        assert_eq!(step, Step::Again);
        fetched = notes
            .iter()
            .filter(|note| note.starts_with("fetched"))
            .count();
        tokio::time::advance(Duration::from_secs(15)).await;
    }
    // Two files in (the old bulletin and song a), a new bulletin arrives.
    station.news = song(&rig.cloud, 9, 1200);
    rig.cloud.publish(station.manifest(1, "fe_2"));
    rig.cloud.take_calls();
    rig.run().await;
    let calls = rig.cloud.take_calls();
    assert_eq!(calls[0], r#"manifest if not "m1""#);
    assert_eq!(calls[1], format!("file {} from 0", short(&station.news.0)));
    assert_eq!(rig.state().1, ["fe_2"]);
}

#[tokio::test(start_paused = true)]
async fn a_token_that_runs_out_during_a_long_night_is_renewed_without_a_word() {
    let mut rig = Rig::new("night");
    let _station = Station::on(&rig.cloud);
    let mut said = Vec::new();
    // Eight hours of asking every twenty seconds.
    for _ in 0..(8 * 60 * 3) {
        said.extend(
            rig.run_and_wait()
                .await
                .into_iter()
                .filter(|note| !note.starts_with("fetched")),
        );
    }
    assert_eq!(said.len(), 6, "{said:?}");
    let calls = rig.cloud.take_calls();
    let sign_ins = calls.iter().filter(|call| *call == "token").count();
    // A token of fifty minutes, renewed after forty-five.
    assert!((10..=11).contains(&sign_ins), "{sign_ins}");
    assert!(
        calls
            .iter()
            .filter(|call| call.starts_with("manifest"))
            .count()
            >= 1440
    );
}

#[tokio::test(start_paused = true)]
async fn the_devices_a_manifest_lists_are_handed_on_and_not_kept() {
    let mut rig = Rig::new("devices");
    let (to, mut listed) = watch::channel(Plans::default());
    rig.sync.tell_devices(to);
    let station = Station::on(&rig.cloud);
    let tx = device("dev_tx", &[("forward_power_w", "1.3.6.1.4.1.99999.1.1.0")]);
    let ups = device(
        "dev_ups",
        &[("battery_charge_pct", "1.3.6.1.2.1.33.1.2.4.0")],
    );
    let with = |devices: &[&DevicePlan]| {
        let mut manifest = station.manifest(1, "fe_1");
        manifest.devices = devices.iter().map(|plan| (*plan).clone()).collect();
        manifest
    };
    let ids = |plans: &Plans| -> Vec<String> {
        plans
            .list()
            .iter()
            .map(|plan| plan.id.to_string())
            .collect()
    };

    rig.cloud.publish(with(&[&tx, &ups]));
    rig.run_and_wait().await;
    assert!(listed.has_changed().unwrap());
    assert_eq!(ids(&listed.borrow_and_update()), ["dev_tx", "dev_ups"]);
    // The manifest the sync keeps has no devices in it: nothing here holds a community.
    let kept = &rig.sync.wanted.as_ref().unwrap().manifest;
    assert!(kept.devices.is_empty());
    assert!(!format!("{:?} {kept:?}", rig.sync).contains(COMMUNITY));

    // A new manifest with the same devices is no news for whoever reads them.
    let mut same = with(&[&tx, &ups]);
    same.days.pop();
    rig.cloud.publish(same);
    let notes = rig.run_and_wait().await;
    assert!(
        notes
            .iter()
            .any(|note| note.starts_with("new manifest: 1 days")),
        "{notes:?}"
    );
    assert!(!listed.has_changed().unwrap());

    // One device less, and the other asked another way.
    let mut slower = tx.clone();
    slower.every_s = 45;
    rig.cloud.publish(with(&[&slower]));
    rig.run_and_wait().await;
    assert!(listed.has_changed().unwrap());
    let now = listed.borrow_and_update().clone();
    assert_eq!(ids(&now), ["dev_tx"]);
    assert_eq!(now.list()[0].every, Duration::from_secs(45));

    // None listed any more.
    rig.cloud.publish(with(&[]));
    rig.run_and_wait().await;
    assert!(listed.has_changed().unwrap());
    assert!(listed.borrow_and_update().list().is_empty());

    // Nobody reads them any more: the manifest is taken all the same.
    drop(listed);
    rig.cloud.publish(with(&[&tx]));
    let notes = rig.run_and_wait().await;
    assert!(
        notes.iter().any(|note| note.starts_with("new manifest: ")),
        "{notes:?}"
    );
}

#[tokio::test(start_paused = true)]
async fn without_anyone_to_read_them_the_devices_of_a_manifest_are_dropped() {
    let mut rig = Rig::new("devices-unread");
    let station = Station::on(&rig.cloud);
    let mut manifest = station.manifest(1, "fe_1");
    manifest.devices = vec![device(
        "dev_tx",
        &[("forward_power_w", "1.3.6.1.4.1.99999.1.1.0")],
    )];
    rig.cloud.publish(manifest);
    rig.run().await;
    assert!(
        rig.sync
            .wanted
            .as_ref()
            .unwrap()
            .manifest
            .devices
            .is_empty()
    );
    assert_eq!(rig.state().0.len(), 2);
}

#[test]
fn every_note_reads_as_a_line_for_a_person() {
    let name = sha256_of(b"x");
    let lines: Vec<String> = [
        Note::Unreachable("no connection".into()),
        Note::Reachable,
        Note::SignedOut,
        Note::Manifest {
            days: 7,
            files: 3300,
            to_fetch: 12,
        },
        Note::Stale,
        Note::Day {
            date: date("2027-01-11"),
            version: 4,
        },
        Note::DayRemoved(date("2027-01-09")),
        Note::Editions(2),
        Note::Filler { here: 58, of: 60 },
        Note::Fetched {
            sha256: name.clone(),
            bytes: 10,
            from: 0,
        },
        Note::Fetched {
            sha256: name.clone(),
            bytes: 10,
            from: 4,
        },
        Note::FileMissing(name.clone()),
        Note::FileBroken {
            sha256: name.clone(),
            why: "longer than listed",
            given_up: false,
        },
        Note::Unlisted(2),
        Note::Room { days: 0, of: 7 },
        Note::Room { days: 3, of: 7 },
        Note::Room { days: 7, of: 7 },
        Note::DayTakenBack(date("2027-01-13")),
        Note::Removed {
            files: 3,
            bytes: 900,
        },
        Note::DiskFull {
            needed: 10,
            free: 2,
            reserve: 0,
        },
        Note::Problem("the disk: no such file".into()),
    ]
    .iter()
    .map(ToString::to_string)
    .collect();
    for line in &lines {
        assert!(!line.is_empty() && !line.contains('\n'));
        // A file is named by the start of its name, never all 64 characters.
        assert!(!line.contains(name.as_str()));
    }
    assert_eq!(lines[3], "new manifest: 7 days, 3300 files, 12 to fetch");
    assert_eq!(lines[8], "emergency list is live: 58 of 60 clips");
}

/// The station's manifest with a new system offered, to install at `install_at`.
fn with_system(
    mut manifest: Manifest,
    bundle: &(Sha256, usize),
    version: &str,
    install_at: Option<DateTime<Utc>>,
) -> Manifest {
    manifest.system = Some(
        serde_json::from_value(serde_json::json!({
            "version": version,
            "file": { "sha256": bundle.0.as_str(), "sizeBytes": bundle.1 },
            "installAt": install_at.map(|at| at.to_rfc3339()),
        }))
        .unwrap(),
    );
    manifest
}

const ASKED: &str = "system 20261218.bbbbbbb is here: asked to install it and start again from it";

#[tokio::test(start_paused = true)]
async fn a_new_system_is_fetched_after_what_plays_and_asked_for_at_its_moment() {
    let mut rig = Rig::new("system");
    rig.take_systems("20261201.aaaaaaa");
    let (tell, progress) = tokio::sync::watch::channel(None);
    rig.sync.tell_system(tell);
    let step_now = || {
        progress
            .borrow()
            .as_ref()
            .map(|told: &crate::systems::SystemProgress| told.step)
    };
    let station = Station::on(&rig.cloud);
    let bundle = song(&rig.cloud, 7, 20_000);
    let at = t0() + TimeDelta::hours(2);
    rig.cloud.publish(with_system(
        station.manifest(1, "fe_1"),
        &bundle,
        "20261218.bbbbbbb",
        Some(at),
    ));
    let (notes, step) = rig.run().await;
    assert_eq!(step, Step::Idle(Duration::from_secs(20)));
    let calls = rig.cloud.take_calls();
    // The bundle comes last, after every file that plays.
    assert_eq!(
        calls.iter().filter(|call| call.starts_with("file")).count(),
        6
    );
    assert_eq!(
        calls.last().unwrap(),
        &format!("file {} from 0", short(&bundle.0))
    );
    assert!(!notes.iter().any(|note| note.starts_with("system")));
    let systems = rig.scratch.join("systems");
    assert_eq!(
        fs::read(
            systems
                .join("bundles")
                .join(&bundle.0[..2])
                .join(bundle.0.as_str())
        )
        .unwrap(),
        bytes_of(7, 20_000)
    );
    // Not in the media folder: a bundle never plays.
    assert_eq!(rig.media(&bundle.0), None);
    assert!(!systems.join("install").exists());
    // Whole, and waiting for its moment: so the cloud is told.
    assert_eq!(step_now(), Some(crate::systems::SystemStep::Waiting));

    // Until its moment the box only asks whether anything changed.
    tokio::time::advance(Duration::from_hours(1)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(notes, Vec::<String>::new());
    assert!(!systems.join("install").exists());

    tokio::time::advance(Duration::from_hours(1)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(notes, [ASKED]);
    assert_eq!(step_now(), Some(crate::systems::SystemStep::Installing));
    assert_eq!(
        fs::read_to_string(systems.join("install")).unwrap(),
        format!("{} 20261218.bbbbbbb\n", bundle.0.as_str())
    );
    // Asked once, while root has not taken the request yet...
    let notes = rig.run_and_wait().await;
    assert_eq!(notes, Vec::<String>::new());
    // ... and while root installs it, in this start of the machine.
    fs::write(
        rig.scratch.join("tried"),
        format!("{} 20261218.bbbbbbb {BOOT} installing\n", bundle.0.as_str()),
    )
    .unwrap();
    fs::remove_file(systems.join("install")).unwrap();
    tokio::time::advance(Duration::from_mins(1)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(notes, Vec::<String>::new());
    assert!(!systems.join("install").exists());
    assert!(!systems.join("refused").exists());
}

#[tokio::test(start_paused = true)]
async fn a_new_system_without_a_moment_is_fetched_and_waits() {
    let mut rig = Rig::new("system-unasked");
    rig.take_systems("20261201.aaaaaaa");
    let station = Station::on(&rig.cloud);
    let bundle = song(&rig.cloud, 7, 20_000);
    rig.cloud.publish(with_system(
        station.manifest(1, "fe_1"),
        &bundle,
        "20261218.bbbbbbb",
        None,
    ));
    rig.run_and_wait().await;
    tokio::time::advance(Duration::from_hours(30 * 24)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(notes, Vec::<String>::new());
    assert!(!rig.scratch.join("systems/install").exists());

    // Pressed in the web app: the moment is now.
    let now = rig.wall();
    rig.cloud.publish(with_system(
        station.manifest(1, "fe_1"),
        &bundle,
        "20261218.bbbbbbb",
        Some(now),
    ));
    tokio::time::advance(Duration::from_secs(20)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(notes, ["new manifest: 2 days, 5 files, 0 to fetch", ASKED]);
}

#[tokio::test(start_paused = true)]
async fn a_box_that_takes_no_systems_or_runs_that_one_fetches_no_bundle() {
    for (name, running) in [
        ("system-none", None),
        ("system-same", Some("20261218.bbbbbbb")),
    ] {
        let mut rig = Rig::new(name);
        if let Some(running) = running {
            rig.take_systems(running);
        }
        let station = Station::on(&rig.cloud);
        let bundle = song(&rig.cloud, 7, 20_000);
        rig.cloud.publish(with_system(
            station.manifest(1, "fe_1"),
            &bundle,
            "20261218.bbbbbbb",
            Some(t0()),
        ));
        let (notes, _) = rig.run().await;
        let fetched = rig.cloud.take_calls();
        assert!(
            !fetched.iter().any(|call| call.contains(short(&bundle.0))),
            "{name}: {fetched:?}"
        );
        assert!(
            !notes.iter().any(|note| note.starts_with("system")),
            "{name}"
        );
        assert!(!rig.scratch.join("systems/install").exists(), "{name}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_box_that_went_back_says_so_once_and_never_takes_that_bundle_again() {
    let mut rig = Rig::new("system-back");
    let station = Station::on(&rig.cloud);
    let bundle = song(&rig.cloud, 7, 20_000);
    // Tried in an earlier start of the machine, and the box runs the old system again.
    let systems = rig.scratch.join("systems");
    fs::write(
        rig.scratch.join("tried"),
        format!(
            "{} 20261218.bbbbbbb 6c1d7c1e-0000-4000-8000-000000000001 installing\n",
            bundle.0.as_str()
        ),
    )
    .unwrap();
    rig.take_systems("20261201.aaaaaaa");
    rig.cloud.publish(with_system(
        station.manifest(1, "fe_1"),
        &bundle,
        "20261218.bbbbbbb",
        Some(t0()),
    ));
    let (notes, _) = rig.run().await;
    let said: Vec<&str> = notes
        .iter()
        .map(String::as_str)
        .filter(|note| note.starts_with("system"))
        .collect();
    assert_eq!(
        said,
        [
            "system 20261218.bbbbbbb did not work here: the box stays on the system it has and will not take that one again"
        ]
    );
    assert!(
        !rig.cloud
            .take_calls()
            .iter()
            .any(|call| call.contains(short(&bundle.0)))
    );
    tokio::time::advance(Duration::from_secs(20)).await;
    let (notes, _) = rig.run().await;
    assert_eq!(notes, Vec::<String>::new());
    assert!(!systems.join("install").exists());
}
