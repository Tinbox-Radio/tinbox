//! What the disk is kept for when it cannot hold everything the cloud lists: whole days,
//! the nearest first. No clock, no disk, no network in here.
//!
//! A station's coming week may be larger than the disk of its box. A day plays only once all
//! its files are here, so half of a later day is worth nothing, and must never stand in the
//! way of today. The disk is therefore shared out before anything is fetched:
//!
//! 1. the bulletins, and what the engine may have on air at this moment;
//! 2. the first day listed;
//! 3. the emergency list: whole when it fits beside the first day, else as much as does;
//! 4. the days after, one by one, up to the first that does not fit whole;
//! 5. a new system on its way comes after two days and before the third, so that a box with
//!    a small disk is brought up to date as well.
//!
//! The sharing depends on what the disk can hold and not on what is on it, so fetching a
//! file and removing one change nothing about it: a box never fetches what it then removes.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    hash::BuildHasher,
};

use chrono::{DateTime, NaiveDate, TimeDelta, Utc};
use tinbox_contract::box_v1::{Clip, DayLog, Manifest, Sha256};

use crate::{plan::files_of, store::Live};

/// A day's audio is kept this long after the day ended, for a clip that plays past it.
const AFTER_ITS_END: TimeDelta = TimeDelta::minutes(5);

/// This many days go before a new system.
const DAYS_BEFORE_SYSTEM: usize = 2;

/// What the disk is kept for.
#[derive(Debug, Default)]
pub struct Room {
    /// So many of the listed days fit, counted from the first.
    pub days: usize,
    /// What fits of the emergency list, in the list's order.
    pub filler: Vec<Clip>,
    /// The files of all that: never removed. Of these the manifest lists `listed`.
    pub keep: HashSet<Sha256>,
    pub listed: usize,
}

/// Whether the engine may have something of this day on air.
fn on_air(log: &DayLog, now: DateTime<Utc>) -> bool {
    *log.starts_at <= now && !is_over(log, now)
}

/// Whether nothing of this day's audio is wanted for that day any more.
#[must_use]
pub fn is_over(log: &DayLog, now: DateTime<Utc>) -> bool {
    *log.ends_at + AFTER_ITS_END <= now
}

/// Files that fit together in so many bytes, each counted once.
struct Share<'a, S> {
    sizes: &'a HashMap<Sha256, u64, S>,
    keep: HashSet<Sha256>,
    bytes: u64,
}

impl<S: BuildHasher> Share<'_, S> {
    /// What these files add to it.
    fn adds(&self, files: &HashSet<&Sha256>) -> u64 {
        files
            .iter()
            .filter(|sha256| !self.keep.contains(**sha256))
            // A file that is not listed cannot be fetched: it takes no room that is free.
            .filter_map(|sha256| self.sizes.get(*sha256))
            .fold(0, |sum, bytes| sum.saturating_add(*bytes))
    }

    /// Takes the files in, room or no room.
    fn take(&mut self, files: &HashSet<&Sha256>) {
        self.bytes = self.bytes.saturating_add(self.adds(files));
        self.keep
            .extend(files.iter().map(|sha256| (*sha256).clone()));
    }

    /// Takes the files in when they all fit.
    fn take_if_fits(&mut self, files: &HashSet<&Sha256>, room: u64) -> bool {
        let fits = self.bytes.saturating_add(self.adds(files)) <= room;
        if fits {
            self.take(files);
        }
        fits
    }
}

/// Shares out `room`: the bytes the disk can give to audio, whatever is in them now.
///
/// `sizes` are the listed files, and those on the disk that are not listed. `system` is what
/// a new system still needs of the same disk.
#[must_use]
pub fn share<S: BuildHasher>(
    manifest: &Manifest,
    sizes: &HashMap<Sha256, u64, S>,
    logs: &BTreeMap<NaiveDate, DayLog>,
    live: &Live,
    room: u64,
    system: u64,
    now: DateTime<Utc>,
) -> Room {
    let mut share = Share {
        sizes,
        keep: HashSet::new(),
        bytes: 0,
    };
    share.take(
        &manifest
            .editions
            .iter()
            .chain(&live.editions)
            .map(|edition| &edition.clip.sha256)
            .chain(
                live.days
                    .values()
                    .filter(|log| on_air(log, now))
                    .flat_map(files_of),
            )
            .collect(),
    );

    let mut days = 0;
    let mut filler = Vec::new();
    for (index, listed) in manifest.days.iter().enumerate() {
        let room = if index < DAYS_BEFORE_SYSTEM {
            room
        } else {
            room.saturating_sub(system)
        };
        let new: HashSet<&Sha256> = logs
            .get(&*listed.date)
            .into_iter()
            .flat_map(files_of)
            .collect();
        // The version the engine has stays until the new one is whole, when both fit.
        let mut both = new.clone();
        both.extend(live.days.get(&*listed.date).into_iter().flat_map(files_of));
        if !share.take_if_fits(&both, room) && !share.take_if_fits(&new, room) {
            break;
        }
        days = index + 1;
        if index == 0 {
            filler = fill(&mut share, &manifest.filler, room);
        }
    }
    if days == 0 {
        filler = fill(&mut share, &manifest.filler, room);
    }

    let listed: HashSet<&Sha256> = manifest.files.iter().map(|file| &file.sha256).collect();
    Room {
        days,
        filler,
        listed: share
            .keep
            .iter()
            .filter(|sha256| listed.contains(sha256))
            .count(),
        keep: share.keep,
    }
}

/// As much of the emergency list as fits.
fn fill<S: BuildHasher>(share: &mut Share<'_, S>, list: &[Clip], room: u64) -> Vec<Clip> {
    list.iter()
        .filter(|clip| share.take_if_fits(&HashSet::from([&clip.sha256]), room))
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use super::*;
    use crate::testing::{date, day_log, edition, manifest, sha256_of};

    const DAYS: [&str; 4] = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"];

    fn name(text: &str) -> Sha256 {
        sha256_of(text.as_bytes())
    }

    fn at(time: &str) -> DateTime<Utc> {
        time.parse().unwrap()
    }

    /// Four days of one song of 100 bytes and the jingle (10) all of them play, news (5),
    /// and an emergency list of two clips of 30.
    struct Week {
        manifest: Manifest,
        sizes: HashMap<Sha256, u64>,
        logs: BTreeMap<NaiveDate, DayLog>,
        live: Live,
    }

    impl Week {
        fn new() -> Self {
            let jingle = name("jingle");
            let songs = DAYS.map(name);
            let (news, one, two) = (name("news"), name("one"), name("two"));
            let mut files = vec![(&jingle, 10), (&news, 5), (&one, 30), (&two, 30)];
            files.extend(songs.iter().map(|song| (song, 100)));
            Self {
                manifest: manifest(
                    &DAYS.map(|day| (day, 1)),
                    &[edition("fed_news", "fe_1", &news)],
                    &[&one, &two],
                    &files,
                ),
                sizes: files
                    .iter()
                    .map(|(sha256, size)| ((*sha256).clone(), u64::try_from(*size).unwrap()))
                    .collect(),
                logs: DAYS
                    .iter()
                    .zip(&songs)
                    .map(|(day, song)| (date(day), day_log(day, 1, &[song, &jingle], None)))
                    .collect(),
                live: Live::default(),
            }
        }

        fn share(&self, room: u64, system: u64) -> Room {
            self.share_at(room, system, "2027-01-11T12:00:00Z")
        }

        fn share_at(&self, room: u64, system: u64, now: &str) -> Room {
            share(
                &self.manifest,
                &self.sizes,
                &self.logs,
                &self.live,
                room,
                system,
                at(now),
            )
        }
    }

    #[test]
    fn whole_days_are_kept_nearest_first_and_a_file_counts_once() {
        let week = Week::new();
        // News 5, day one 110, the emergency list 60, and 100 for each day after.
        for (room, days) in [(475, 4), (474, 3), (375, 3), (374, 2), (275, 2), (274, 1)] {
            let shared = week.share(room, 0);
            assert_eq!((shared.days, shared.filler.len()), (days, 2), "{room}");
        }
        let shared = week.share(375, 0);
        assert!(shared.keep.contains(&name(DAYS[2])));
        assert!(!shared.keep.contains(&name(DAYS[3])));
        assert_eq!((shared.keep.len(), shared.listed), (7, 7));
    }

    #[test]
    fn today_goes_before_the_emergency_list_and_that_plays_when_no_day_fits() {
        let week = Week::new();
        let kept = |room| {
            let shared = week.share(room, 0);
            (shared.days, shared.filler.len())
        };
        assert_eq!(kept(175), (1, 2));
        assert_eq!(kept(174), (1, 1));
        assert_eq!(kept(115), (1, 0));
        // Not even one day fits: something has to play.
        assert_eq!(kept(114), (0, 2));
        assert_eq!(kept(40), (0, 1));
        assert_eq!(kept(0), (0, 0));
        // The bulletins are kept whatever room there is.
        assert!(week.share(0, 0).keep.contains(&name("news")));
    }

    #[test]
    fn a_new_system_goes_before_the_third_day_and_after_the_second() {
        let week = Week::new();
        assert_eq!(week.share(475, 100).days, 3);
        assert_eq!(week.share(475, 200).days, 2);
        assert_eq!(week.share(275, 5000).days, 2);
    }

    #[test]
    fn a_day_that_is_over_gives_its_room_to_the_days_to_come() {
        let mut week = Week::new();
        let old = name("yesterday");
        week.sizes.insert(old.clone(), 100);
        week.live
            .days
            .insert(date("2027-01-10"), day_log("2027-01-10", 1, &[&old], None));
        let kept = |now| {
            let shared = week.share_at(375, 0, now);
            (shared.days, shared.keep.contains(&old))
        };
        // Its last clip may still sound just after midnight.
        assert_eq!(kept("2027-01-11T00:04:59Z"), (2, true));
        assert_eq!(kept("2027-01-11T00:05:00Z"), (3, false));
    }

    #[test]
    fn the_version_the_engine_has_is_kept_beside_the_new_one_when_both_fit() {
        let mut week = Week::new();
        let old = name("old");
        week.sizes.insert(old.clone(), 100);
        week.live
            .days
            .insert(date(DAYS[1]), day_log(DAYS[1], 1, &[&old], None));
        let kept = |week: &Week, room| {
            let shared = week.share(room, 0);
            (shared.days, shared.keep.contains(&old))
        };
        assert_eq!(kept(&week, 375), (2, true));
        assert_eq!(kept(&week, 374), (2, false));
        // Of the day on air it is kept whatever happens: it is what plays now.
        let tomorrow = week.live.days.remove(&date(DAYS[1])).unwrap();
        assert_eq!(tomorrow.version.get(), 1);
        week.live
            .days
            .insert(date(DAYS[0]), day_log(DAYS[0], 1, &[&old], None));
        assert_eq!(kept(&week, 215), (1, true));
        assert_eq!(kept(&week, 214), (0, true));
    }
}
