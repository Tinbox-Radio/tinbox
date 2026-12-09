//! What to fetch, and what the engine may be given: worked out from what the cloud wants
//! the box to hold and what the disk holds. No clock, no disk, no network in here.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    hash::BuildHasher,
};

use chrono::NaiveDate;
use tinbox_contract::box_v1::{
    BulletinFallback, Clip, DayLog, FeedEdition, FileRef, LogEntry, Manifest, Sha256,
};

/// The files a day's log plays, in the order it plays them, each once.
#[must_use]
pub fn files_of(log: &DayLog) -> Vec<&Sha256> {
    let mut seen = HashSet::new();
    log.entries
        .iter()
        .flat_map(|entry| -> [Option<&Clip>; 3] {
            match entry {
                LogEntry::ClipEntry(entry) => [Some(&entry.clip), None, None],
                LogEntry::BulletinEntry(slot) => [
                    slot.intro.as_ref(),
                    match &slot.fallback {
                        BulletinFallback::Clip(fallback) => Some(&fallback.clip),
                        BulletinFallback::Skip(_) | BulletinFallback::Stale(_) => None,
                    },
                    slot.outro.as_ref(),
                ],
            }
        })
        .flatten()
        .map(|clip| &clip.sha256)
        .filter(|sha256| seen.insert(*sha256))
        .collect()
}

/// What the disk says about a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Have {
    /// It is on the disk, whole.
    Yes,
    /// It is not there, and can be fetched.
    No,
    /// It is not there and will not be: the cloud does not have it, or it keeps arriving
    /// broken. Nothing waits for it.
    Never,
}

/// What follows from a manifest, the day logs fetched for it, and the disk.
#[derive(Debug, Default)]
pub struct Plan {
    /// The files to fetch, most urgent first, each once.
    pub fetch: Vec<FileRef>,
    /// The days whose log the engine may have: nothing they play is still to come in.
    pub ready: Vec<NaiveDate>,
    /// The bulletins the engine may have: for each feed the newest whose file is here.
    pub editions: Vec<FeedEdition>,
    /// The clips of the emergency list whose files are here, in the list's order.
    pub filler: Vec<Clip>,
    /// Files something plays and the manifest does not list, in the order met: they cannot
    /// be fetched, and nothing waits for them.
    pub unlisted: Vec<Sha256>,
}

/// Works out the plan.
///
/// `sizes` is the manifest's file list by name. `logs` are the day logs the box holds; a
/// day counts only when its log is at the version the manifest lists. `live_editions` is
/// what the engine has now. `have` answers for a file by its name.
///
/// The order of fetching: bulletins first (they are small, and for the next hour), then
/// the first day listed, then the emergency list, then the days after.
#[must_use]
pub fn plan<S: BuildHasher>(
    manifest: &Manifest,
    sizes: &HashMap<Sha256, u64, S>,
    logs: &BTreeMap<NaiveDate, DayLog>,
    live_editions: &[FeedEdition],
    have: &dyn Fn(&Sha256) -> Have,
) -> Plan {
    let mut plan = Plan::default();
    let mut queued: HashSet<Sha256> = HashSet::new();
    let mut unlisted: HashSet<Sha256> = HashSet::new();

    // Whether a file holds nothing up. Queues it when it is still to fetch.
    let mut settled = |sha256: &Sha256, plan: &mut Plan| -> bool {
        match (have(sha256), sizes.get(sha256)) {
            (Have::Yes | Have::Never, _) => true,
            (Have::No, Some(&size_bytes)) => {
                if queued.insert(sha256.clone()) {
                    plan.fetch.push(FileRef {
                        sha256: sha256.clone(),
                        size_bytes,
                    });
                }
                false
            }
            (Have::No, None) => {
                if unlisted.insert(sha256.clone()) {
                    plan.unlisted.push(sha256.clone());
                }
                true
            }
        }
    };

    for edition in &manifest.editions {
        settled(&edition.clip.sha256, &mut plan);
        if have(&edition.clip.sha256) == Have::Yes {
            plan.editions.push(edition.clone());
        } else if let Some(kept) = live_editions
            .iter()
            .find(|live| live.feed_id == edition.feed_id && have(&live.clip.sha256) == Have::Yes)
        {
            // The one on the box stays until the new one is whole.
            plan.editions.push(kept.clone());
        }
    }

    let mut days = manifest.days.iter();
    let mut next_day = |plan: &mut Plan, settled: &mut dyn FnMut(&Sha256, &mut Plan) -> bool| {
        let Some(listed) = days.next() else {
            return false;
        };
        if let Some(log) = logs
            .get(&*listed.date)
            .filter(|log| log.version == listed.version)
        {
            let mut ready = true;
            for sha256 in files_of(log) {
                ready &= settled(sha256, plan);
            }
            if ready {
                plan.ready.push(*listed.date);
            }
        }
        true
    };

    next_day(&mut plan, &mut settled);
    for clip in &manifest.filler {
        settled(&clip.sha256, &mut plan);
        if have(&clip.sha256) == Have::Yes {
            plan.filler.push(clip.clone());
        }
    }
    while next_day(&mut plan, &mut settled) {}
    plan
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

    fn name(text: &str) -> Sha256 {
        sha256_of(text.as_bytes())
    }

    /// The manifest's files by name, as the agent keeps them.
    fn sizes(manifest: &Manifest) -> HashMap<Sha256, u64> {
        manifest
            .files
            .iter()
            .map(|file| (file.sha256.clone(), file.size_bytes))
            .collect()
    }

    fn logs(days: Vec<DayLog>) -> BTreeMap<NaiveDate, DayLog> {
        days.into_iter().map(|log| (*log.date, log)).collect()
    }

    /// A disk that holds these files and will never get those.
    fn disk<'a>(held: &'a [&'a Sha256], never: &'a [&'a Sha256]) -> impl Fn(&Sha256) -> Have + 'a {
        move |sha256| {
            if held.contains(&sha256) {
                Have::Yes
            } else if never.contains(&sha256) {
                Have::Never
            } else {
                Have::No
            }
        }
    }

    fn fetched(plan: &Plan) -> Vec<&Sha256> {
        plan.fetch.iter().map(|file| &file.sha256).collect()
    }

    #[test]
    fn a_log_names_each_file_once_in_the_order_it_plays() {
        let (a, b, intro, fallback) = (name("a"), name("b"), name("intro"), name("fallback"));
        let log = day_log("2027-01-11", 1, &[&a, &b, &a], Some((&intro, &fallback)));
        assert_eq!(files_of(&log), [&a, &b, &intro, &fallback]);
        // A slot may fall back on a song the day plays anyway.
        let log = day_log("2027-01-11", 1, &[&a], Some((&intro, &a)));
        assert_eq!(files_of(&log), [&a, &intro]);
    }

    #[test]
    fn an_empty_box_fetches_bulletins_then_today_then_the_emergency_list_then_the_week() {
        let (a, b, c, d, news, spare) = (
            name("a"),
            name("b"),
            name("c"),
            name("d"),
            name("news"),
            name("spare"),
        );
        let wanted = manifest(
            &[("2027-01-11", 1), ("2027-01-12", 1)],
            &[edition("fed_news", "fe_1", &news)],
            &[&spare, &a],
            &[
                (&a, 10),
                (&b, 20),
                (&c, 30),
                (&d, 40),
                (&news, 5),
                (&spare, 60),
            ],
        );
        let held = logs(vec![
            day_log("2027-01-11", 1, &[&a, &b], None),
            day_log("2027-01-12", 1, &[&c, &a, &d], None),
        ]);
        let plan = plan(&wanted, &sizes(&wanted), &held, &[], &disk(&[], &[]));
        assert_eq!(fetched(&plan), [&news, &a, &b, &spare, &c, &d]);
        assert_eq!(
            plan.fetch
                .iter()
                .map(|file| file.size_bytes)
                .collect::<Vec<_>>(),
            [5, 10, 20, 60, 30, 40]
        );
        assert!(plan.ready.is_empty() && plan.editions.is_empty() && plan.filler.is_empty());
    }

    #[test]
    fn a_day_is_ready_when_nothing_it_plays_is_still_to_come() {
        let (a, b, c) = (name("a"), name("b"), name("c"));
        let wanted = manifest(
            &[("2027-01-11", 1), ("2027-01-12", 1)],
            &[],
            &[],
            &[(&a, 10), (&b, 20), (&c, 30)],
        );
        let held = logs(vec![
            day_log("2027-01-11", 1, &[&a, &b], None),
            day_log("2027-01-12", 1, &[&a, &c], None),
        ]);
        let ready = |on_disk: &[&Sha256], never: &[&Sha256]| {
            plan(&wanted, &sizes(&wanted), &held, &[], &disk(on_disk, never)).ready
        };
        assert_eq!(ready(&[&a], &[]), []);
        assert_eq!(ready(&[&a, &b], &[]), [date("2027-01-11")]);
        assert_eq!(ready(&[&a, &c], &[]), [date("2027-01-12")]);
        assert_eq!(
            ready(&[&a, &b, &c], &[]),
            [date("2027-01-11"), date("2027-01-12")]
        );
        // A file that will never come holds nothing up: the engine passes over it.
        assert_eq!(ready(&[&a], &[&b]), [date("2027-01-11")]);
    }

    #[test]
    fn a_day_whose_log_is_not_the_version_listed_waits() {
        let a = name("a");
        let wanted = manifest(
            &[("2027-01-11", 4), ("2027-01-12", 1)],
            &[],
            &[],
            &[(&a, 10)],
        );
        // The box still has version 3 of the first day and no log at all of the second.
        let held = logs(vec![day_log("2027-01-11", 3, &[&a], None)]);
        let plan = plan(&wanted, &sizes(&wanted), &held, &[], &disk(&[&a], &[]));
        assert!(plan.ready.is_empty());
        assert!(plan.fetch.is_empty());
    }

    #[test]
    fn the_emergency_list_is_what_is_here_of_it_in_its_own_order() {
        let (a, b, c) = (name("a"), name("b"), name("c"));
        let wanted = manifest(&[], &[], &[&a, &b, &c], &[(&a, 1), (&b, 2), (&c, 3)]);
        let plan = plan(
            &wanted,
            &sizes(&wanted),
            &logs(vec![]),
            &[],
            &disk(&[&c, &a], &[]),
        );
        assert_eq!(
            plan.filler
                .iter()
                .map(|clip| &clip.sha256)
                .collect::<Vec<_>>(),
            [&a, &c]
        );
        assert_eq!(fetched(&plan), [&b]);
    }

    #[test]
    fn the_bulletin_on_the_box_stays_until_the_new_one_is_whole() {
        let (old, new, weather) = (name("old"), name("new"), name("weather"));
        let wanted = manifest(
            &[],
            &[
                edition("fed_news", "fe_2", &new),
                edition("fed_weather", "fe_9", &weather),
            ],
            &[],
            &[(&new, 5), (&weather, 6)],
        );
        let live = [edition("fed_news", "fe_1", &old)];
        let ids = |on_disk: &[&Sha256]| -> Vec<String> {
            plan(
                &wanted,
                &sizes(&wanted),
                &logs(vec![]),
                &live,
                &disk(on_disk, &[]),
            )
            .editions
            .iter()
            .map(|edition| edition.edition_id.to_string())
            .collect()
        };
        // The old news is still on the disk; the new one and the weather are coming.
        assert_eq!(ids(&[&old]), ["fe_1"]);
        assert_eq!(ids(&[&old, &weather]), ["fe_1", "fe_9"]);
        assert_eq!(ids(&[&old, &new, &weather]), ["fe_2", "fe_9"]);
        // An old one whose file is gone is not given to the engine either.
        assert_eq!(ids(&[]), Vec::<String>::new());
    }

    #[test]
    fn a_file_the_manifest_does_not_list_is_said_and_waits_for_nobody() {
        let (a, stray) = (name("a"), name("stray"));
        let wanted = manifest(&[("2027-01-11", 1)], &[], &[&stray], &[(&a, 10)]);
        let held = logs(vec![day_log("2027-01-11", 1, &[&a, &stray, &stray], None)]);
        let plan = plan(&wanted, &sizes(&wanted), &held, &[], &disk(&[&a], &[]));
        assert_eq!(plan.unlisted, std::slice::from_ref(&stray));
        assert_eq!(plan.ready, [date("2027-01-11")]);
        assert!(plan.fetch.is_empty() && plan.filler.is_empty());
        // When it happens to be on the disk from before, it plays.
        let plan = plan_with(&wanted, &held, &[&a, &stray]);
        assert!(plan.unlisted.is_empty());
        assert_eq!(plan.filler.len(), 1);
    }

    fn plan_with(
        wanted: &Manifest,
        held: &BTreeMap<NaiveDate, DayLog>,
        on_disk: &[&Sha256],
    ) -> Plan {
        plan(wanted, &sizes(wanted), held, &[], &disk(on_disk, &[]))
    }

    #[test]
    fn nothing_is_fetched_twice_and_nothing_that_is_here() {
        let (a, b) = (name("a"), name("b"));
        let wanted = manifest(
            &[("2027-01-11", 1), ("2027-01-12", 1)],
            &[edition("fed_news", "fe_1", &a)],
            &[&a, &b],
            &[(&a, 10), (&b, 20)],
        );
        let held = logs(vec![
            day_log("2027-01-11", 1, &[&a, &b, &a], None),
            day_log("2027-01-12", 1, &[&b, &a], None),
        ]);
        assert_eq!(fetched(&plan_with(&wanted, &held, &[])), [&a, &b]);
        assert_eq!(fetched(&plan_with(&wanted, &held, &[&a])), [&b]);
        let done = plan_with(&wanted, &held, &[&a, &b]);
        assert!(done.fetch.is_empty());
        assert_eq!(done.ready.len(), 2);
        assert_eq!((done.editions.len(), done.filler.len()), (1, 2));
    }
}
