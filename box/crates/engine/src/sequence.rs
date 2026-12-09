//! What plays next. Pure: no audio, no clock, no files; time comes in as an argument.
//!
//! The sequencer holds the log and a cursor, the next entry that has not started. The
//! player asks [`Sequencer::decide`] each time something could start: when the entry on
//! air reaches its segue point, at a fixed start, and while nothing is on air.
//!
//! The rules, in the order they are applied:
//!
//! 1. A fixed start whose instant has come takes over, the last one if several have come.
//!    Everything before it that has not started is skipped.
//! 2. Otherwise a soft start whose instant has come takes over, the first one if several
//!    have come: a late bulletin and a late ad break both still play, one after the other.
//! 3. Otherwise the next entry plays, unless it has a fixed start that is still to come:
//!    then nothing of the log plays until that instant.
//!
//! So a soft start plays early when everything before it has played, and a fixed start
//! never does.

use std::{collections::VecDeque, sync::Arc};

use crate::{
    log::{Entry, Start, put_anchors_in_order},
    timing::FrameTime,
};

/// How many of the entries that last started are remembered, to find the place again in a
/// new version of the log.
const REMEMBERED: usize = 16;

/// What [`Sequencer::decide`] answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Start this entry now. Entries from the cursor up to it are skipped.
    Play { index: usize },
    /// Nothing of the log may start before this instant.
    Wait { until: FrameTime },
    /// The log has no more entries.
    Empty,
}

/// An entry with a fixed or soft start.
#[derive(Debug, Clone, Copy)]
struct Anchor {
    index: usize,
    at: FrameTime,
    fixed: bool,
    /// The instant of the first fixed start at or after this anchor.
    cut: Option<FrameTime>,
}

/// The log and the place in it.
#[derive(Debug, Default)]
pub struct Sequencer {
    entries: Vec<Entry>,
    anchors: Vec<Anchor>,
    /// The next entry that has not started.
    cursor: usize,
    /// The first of `anchors` at or after the cursor.
    next_anchor: usize,
    /// Nothing of this log plays before this instant.
    not_before: FrameTime,
    /// Ids of the entries that last started, the newest last.
    recent: VecDeque<Arc<str>>,
}

impl Sequencer {
    /// A sequencer without a log: [`decide`](Self::decide) answers [`Step::Empty`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            recent: VecDeque::with_capacity(REMEMBERED),
            ..Self::default()
        }
    }

    /// The whole log.
    #[must_use]
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// The index of the next entry that has not started.
    #[must_use]
    pub const fn cursor(&self) -> usize {
        self.cursor
    }

    /// What may start at `now`. Asking changes nothing; [`take`](Self::take) does.
    #[must_use]
    pub fn decide(&self, now: FrameTime) -> Step {
        if self.cursor >= self.entries.len() {
            return Step::Empty;
        }
        if now < self.not_before {
            return Step::Wait {
                until: self.not_before,
            };
        }
        let mut due: Option<&Anchor> = None;
        for anchor in self.anchors.iter().skip(self.next_anchor) {
            if anchor.at > now {
                break;
            }
            // A fixed start beats everything before it; a soft start only stands when
            // nothing before it is waiting.
            if anchor.fixed || due.is_none() {
                due = Some(anchor);
            }
        }
        if let Some(anchor) = due {
            return Step::Play {
                index: anchor.index,
            };
        }
        match self.entries.get(self.cursor).map(|entry| entry.start) {
            None => Step::Empty,
            Some(Start::Fixed(at)) => Step::Wait { until: at },
            Some(Start::Follow | Start::Soft(_)) => Step::Play { index: self.cursor },
        }
    }

    /// The entry at `index` has started: the cursor moves past it.
    pub fn take(&mut self, index: usize) {
        let Some(entry) = self.entries.get(index) else {
            return;
        };
        if index < self.cursor {
            return;
        }
        if self.recent.len() >= REMEMBERED {
            self.recent.pop_front();
        }
        self.recent.push_back(Arc::clone(&entry.id));
        self.move_to(index + 1);
    }

    /// The instant at which what is on air is cut: the first fixed start that has not
    /// started.
    #[must_use]
    pub fn next_cut(&self) -> Option<FrameTime> {
        self.anchors
            .get(self.next_anchor)
            .and_then(|anchor| anchor.cut)
    }

    /// The first fixed start after the entry at `index`: when that entry would be cut if it
    /// started now.
    #[must_use]
    pub fn cut_after(&self, index: usize) -> Option<FrameTime> {
        let next = self.anchors.partition_point(|anchor| anchor.index <= index);
        self.anchors.get(next).and_then(|anchor| anchor.cut)
    }

    /// Puts a log in place: the first one, or a new version while the old one plays.
    ///
    /// The place is found by the entries that last started, the newest first: the cursor
    /// goes right after the first of them the new log still has. When it has none of them
    /// (the first log, or another day) the place is estimated from `now`, see
    /// [`seek`](Self::seek). `not_before` is when the log starts: nothing of it plays earlier.
    pub fn replace(&mut self, mut entries: Vec<Entry>, not_before: FrameTime, now: FrameTime) {
        put_anchors_in_order(&mut entries);
        let on_air = self
            .recent
            .iter()
            .rev()
            .find_map(|id| entries.iter().position(|entry| entry.id == *id));

        let mut anchors: Vec<Anchor> = entries
            .iter()
            .enumerate()
            .filter_map(|(index, entry)| {
                entry.start.anchor().map(|at| Anchor {
                    index,
                    at,
                    fixed: matches!(entry.start, Start::Fixed(_)),
                    cut: None,
                })
            })
            .collect();
        let mut cut = None;
        for anchor in anchors.iter_mut().rev() {
            if anchor.fixed {
                cut = Some(anchor.at);
            }
            anchor.cut = cut;
        }

        self.entries = entries;
        self.anchors = anchors;
        self.not_before = not_before;
        match on_air {
            Some(index) => self.move_to(index + 1),
            None => self.seek(now),
        }
    }

    /// Moves the cursor to where the day is at `now`, for a box that starts in the middle
    /// of it.
    ///
    /// The last fixed or soft start that has come is taken as the place where the day
    /// really was; from there the entries' expected lengths are counted off. An entry that
    /// would have started before `now` is never played, not even its remainder: the cursor
    /// is the first entry that would start at or after `now`.
    pub fn seek(&mut self, now: FrameTime) {
        let due = self.anchors.partition_point(|anchor| anchor.at <= now);
        let (mut index, mut at) = due
            .checked_sub(1)
            .and_then(|last| self.anchors.get(last))
            .map_or((0, self.not_before), |anchor| (anchor.index, anchor.at));
        while let Some(entry) = self.entries.get(index) {
            let still_to_come = entry.start.anchor().is_some_and(|start| start > now);
            if still_to_come || at >= now {
                break;
            }
            at = at.plus(entry.expected());
            index += 1;
        }
        self.move_to(index);
    }

    fn move_to(&mut self, cursor: usize) {
        self.cursor = cursor.min(self.entries.len());
        self.next_anchor = self
            .anchors
            .partition_point(|anchor| anchor.index < self.cursor);
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;
    use crate::log::{Clip, Content};

    fn clip(length: u64) -> Clip {
        Clip {
            item_id: Arc::from("itm"),
            sha256: Arc::from("sha"),
            cue_in: 0,
            segue: length,
            cue_out: length,
            gain: 1.0,
            flip_right: false,
        }
    }

    fn entry(id: &str, start: Start, length: u64) -> Entry {
        Entry {
            id: Arc::from(id),
            start,
            reserve: false,
            content: Content::Clip(clip(length)),
        }
    }

    fn follow(id: &str, length: u64) -> Entry {
        entry(id, Start::Follow, length)
    }

    fn fixed(id: &str, at: u64, length: u64) -> Entry {
        entry(id, Start::Fixed(FrameTime(at)), length)
    }

    fn soft(id: &str, at: u64, length: u64) -> Entry {
        entry(id, Start::Soft(FrameTime(at)), length)
    }

    fn sequencer(entries: Vec<Entry>, now: u64) -> Sequencer {
        let mut sequencer = Sequencer::new();
        sequencer.replace(entries, FrameTime(0), FrameTime(now));
        sequencer
    }

    /// Plays a log the way the player does, without audio: every entry lasts its expected
    /// length unless a fixed start cuts it. Returns what started and when.
    fn play(sequencer: &mut Sequencer, from: u64) -> Vec<(String, u64)> {
        let mut now = FrameTime(from);
        let mut plays = Vec::new();
        let budget = sequencer.entries().len() * 3 + 3;
        for _ in 0..budget {
            match sequencer.decide(now) {
                Step::Empty => return plays,
                Step::Wait { until } => {
                    assert!(until > now, "a wait must end later than now");
                    now = until;
                }
                Step::Play { index } => {
                    let entry = &sequencer.entries()[index];
                    plays.push((entry.id.to_string(), now.0));
                    let end = now.plus(entry.expected());
                    let cut = sequencer.cut_after(index);
                    sequencer.take(index);
                    assert_eq!(sequencer.next_cut(), cut);
                    now = cut.filter(|cut| *cut < end).unwrap_or(end);
                }
            }
        }
        panic!("the log did not come to an end in {budget} steps");
    }

    fn played(entries: Vec<Entry>) -> Vec<(String, u64)> {
        play(&mut sequencer(entries, 0), 0)
    }

    fn names(plays: &[(String, u64)]) -> Vec<(&str, u64)> {
        plays.iter().map(|(id, at)| (id.as_str(), *at)).collect()
    }

    #[test]
    fn an_empty_log_has_nothing_to_play() {
        let sequencer = Sequencer::new();
        assert_eq!(sequencer.decide(FrameTime(5)), Step::Empty);
        assert_eq!(sequencer.next_cut(), None);
        assert_eq!(sequencer.cut_after(0), None);
    }

    #[test]
    fn entries_follow_each_other() {
        let plays = played(vec![follow("a", 100), follow("b", 50), follow("c", 10)]);
        assert_eq!(names(&plays), [("a", 0), ("b", 100), ("c", 150)]);
    }

    #[test]
    fn a_fixed_start_cuts_what_is_on_air_and_skips_what_has_not_started() {
        let plays = played(vec![
            follow("a", 100),
            follow("b", 100),
            follow("never", 100),
            fixed("news", 150, 30),
            follow("d", 10),
        ]);
        assert_eq!(
            names(&plays),
            [("a", 0), ("b", 100), ("news", 150), ("d", 180)]
        );
    }

    #[test]
    fn nothing_of_the_log_plays_while_a_fixed_start_is_still_to_come() {
        let mut sequencer = sequencer(vec![follow("a", 100), fixed("news", 500, 30)], 0);
        sequencer.take(0);
        assert_eq!(
            sequencer.decide(FrameTime(100)),
            Step::Wait {
                until: FrameTime(500)
            }
        );
        assert_eq!(sequencer.next_cut(), Some(FrameTime(500)));
        assert_eq!(sequencer.decide(FrameTime(500)), Step::Play { index: 1 });
    }

    #[test]
    fn a_soft_start_waits_for_the_entry_on_air_and_skips_the_rest() {
        let plays = played(vec![
            follow("a", 100),
            follow("b", 100),
            follow("never", 100),
            soft("news", 150, 30),
            follow("d", 10),
        ]);
        assert_eq!(
            names(&plays),
            [("a", 0), ("b", 100), ("news", 200), ("d", 230)]
        );
    }

    #[test]
    fn a_soft_start_plays_early_when_everything_before_it_has_played() {
        let plays = played(vec![follow("a", 100), soft("news", 500, 30)]);
        assert_eq!(names(&plays), [("a", 0), ("news", 100)]);
    }

    #[test]
    fn two_late_soft_starts_both_play_in_their_order() {
        let plays = played(vec![
            follow("long", 1_000),
            soft("ads", 300, 50),
            follow("song", 100),
            soft("news", 600, 30),
            follow("after", 10),
        ]);
        assert_eq!(
            names(&plays),
            [
                ("long", 0),
                ("ads", 1_000),
                ("news", 1_050),
                ("after", 1_080)
            ]
        );
    }

    #[test]
    fn a_fixed_start_beats_a_soft_start_that_was_still_waiting() {
        let plays = played(vec![
            follow("long", 1_000),
            soft("ads", 300, 50),
            fixed("news", 600, 30),
            soft("weather", 610, 20),
            follow("after", 10),
        ]);
        assert_eq!(
            names(&plays),
            [("long", 0), ("news", 600), ("weather", 630), ("after", 650)]
        );
    }

    #[test]
    fn of_two_fixed_starts_at_one_instant_the_last_plays() {
        let plays = played(vec![
            fixed("first", 100, 30),
            fixed("second", 100, 30),
            follow("after", 10),
        ]);
        assert_eq!(names(&plays), [("second", 100), ("after", 130)]);
    }

    #[test]
    fn nothing_plays_before_the_log_starts() {
        let mut sequencer = Sequencer::new();
        sequencer.replace(vec![follow("a", 100)], FrameTime(1_000), FrameTime(400));
        assert_eq!(
            sequencer.decide(FrameTime(400)),
            Step::Wait {
                until: FrameTime(1_000)
            }
        );
        assert_eq!(sequencer.decide(FrameTime(1_000)), Step::Play { index: 0 });
    }

    #[test]
    fn taking_an_entry_twice_or_out_of_range_changes_nothing() {
        let mut sequencer = sequencer(vec![follow("a", 100), follow("b", 100)], 0);
        sequencer.take(1);
        assert_eq!(sequencer.cursor(), 2);
        sequencer.take(0);
        sequencer.take(7);
        assert_eq!(sequencer.cursor(), 2);
        assert_eq!(sequencer.decide(FrameTime(0)), Step::Empty);
    }

    fn hour() -> Vec<Entry> {
        vec![
            fixed("news", 1_000, 100),
            follow("a", 200),
            follow("b", 200),
            soft("ads", 1_450, 100),
            follow("c", 200),
            fixed("next", 2_000, 100),
            follow("d", 200),
        ]
    }

    #[test]
    fn a_box_that_starts_in_the_middle_of_a_day_takes_the_next_entry() {
        let cursor_at = |now: u64| sequencer(hour(), now).cursor();
        // Before the day's first start: the start itself.
        assert_eq!(cursor_at(500), 0);
        // Exactly at a start: that entry, it has not aired yet.
        assert_eq!(cursor_at(1_000), 0);
        // One frame into the news: never its remainder, so the next entry.
        assert_eq!(cursor_at(1_001), 1);
        assert_eq!(cursor_at(1_100), 1);
        // "a" runs from 1100 to 1300 by its expected length.
        assert_eq!(cursor_at(1_101), 2);
        assert_eq!(cursor_at(1_300), 2);
        // "b" would run to 1500, past the soft start at 1450 that has not come at 1400.
        assert_eq!(cursor_at(1_400), 3);
        // The soft start has come: counting goes on from it.
        assert_eq!(cursor_at(1_450), 3);
        assert_eq!(cursor_at(1_451), 4);
        assert_eq!(cursor_at(1_551), 5);
        // "d" starts at 2100 by the count; one frame later it has aired and the log is over.
        assert_eq!(cursor_at(2_100), 6);
        assert_eq!(cursor_at(2_101), 7);
        assert_eq!(
            sequencer(hour(), 2_301).decide(FrameTime(2_301)),
            Step::Empty
        );
    }

    #[test]
    fn a_new_version_goes_on_after_the_entry_on_air() {
        let mut sequencer = sequencer(hour(), 1_000);
        sequencer.take(0);
        sequencer.take(1);

        // A song is put in before "b" and "c" is taken out.
        let mut changed = hour();
        changed.insert(2, follow("new", 50));
        changed.retain(|entry| &*entry.id != "c");
        sequencer.replace(changed, FrameTime(0), FrameTime(1_250));
        assert_eq!(sequencer.cursor(), 2);
        let plays = play(&mut sequencer, 1_300);
        assert_eq!(
            names(&plays),
            [
                ("new", 1_300),
                ("b", 1_350),
                ("ads", 1_550),
                ("next", 2_000),
                ("d", 2_100)
            ]
        );
    }

    #[test]
    fn when_the_entry_on_air_left_the_log_the_one_before_it_marks_the_place() {
        let mut sequencer = sequencer(hour(), 1_000);
        sequencer.take(0);
        sequencer.take(1);
        sequencer.take(2);
        let without_b: Vec<Entry> = hour()
            .into_iter()
            .filter(|entry| &*entry.id != "b")
            .collect();
        sequencer.replace(without_b, FrameTime(0), FrameTime(1_350));
        assert_eq!(sequencer.cursor(), 2);
        assert_eq!(&*sequencer.entries()[2].id, "ads");
    }

    #[test]
    fn a_log_of_another_day_is_entered_by_the_time() {
        let mut sequencer = sequencer(vec![follow("x", 10), follow("y", 10)], 0);
        sequencer.take(0);
        sequencer.replace(hour(), FrameTime(0), FrameTime(1_150));
        assert_eq!(sequencer.cursor(), 2);
    }

    #[test]
    fn only_the_last_entries_are_remembered() {
        let entries: Vec<Entry> = (0..100).map(|n| follow(&format!("e{n}"), 10)).collect();
        let mut sequencer = sequencer(entries.clone(), 0);
        for index in 0..100 {
            sequencer.take(index);
        }
        assert_eq!(sequencer.recent.len(), REMEMBERED);
        assert_eq!(sequencer.recent.capacity(), REMEMBERED);
        sequencer.replace(entries, FrameTime(0), FrameTime(0));
        assert_eq!(sequencer.cursor(), 100);
    }

    #[test]
    fn a_new_version_with_starts_out_of_order_is_put_in_order() {
        let mut sequencer = sequencer(vec![fixed("late", 900, 10), fixed("early", 500, 10)], 0);
        assert_eq!(sequencer.next_cut(), Some(FrameTime(900)));
        assert_eq!(sequencer.decide(FrameTime(900)), Step::Play { index: 1 });
        sequencer.take(1);
        assert_eq!(sequencer.next_cut(), None);
    }

    // What follows checks the rules on generated logs.

    #[derive(Debug, Clone, Copy)]
    enum Kind {
        Follow,
        Fixed,
        Soft,
    }

    /// A log with starts at strictly rising instants.
    fn a_log() -> impl Strategy<Value = Vec<Entry>> {
        let line = (
            prop_oneof![6 => Just(Kind::Follow), 1 => Just(Kind::Fixed), 1 => Just(Kind::Soft)],
            1u64..400,
            0u64..300,
        );
        prop::collection::vec(line, 0..60).prop_map(|lines| {
            let mut at = 0;
            lines
                .into_iter()
                .enumerate()
                .map(|(n, (kind, gap, length))| {
                    at += gap;
                    let start = match kind {
                        Kind::Follow => Start::Follow,
                        Kind::Fixed => Start::Fixed(FrameTime(at)),
                        Kind::Soft => Start::Soft(FrameTime(at)),
                    };
                    entry(&format!("e{n}"), start, length)
                })
                .collect()
        })
    }

    /// The rules written out the slow way, without any index.
    fn by_the_book(entries: &[Entry], cursor: usize, now: FrameTime) -> Step {
        let rest = || entries.iter().enumerate().skip(cursor);
        let last_fixed =
            rest().rfind(|(_, entry)| matches!(entry.start, Start::Fixed(at) if at <= now));
        if let Some((index, _)) = last_fixed {
            return Step::Play { index };
        }
        let first_soft =
            rest().find(|(_, entry)| matches!(entry.start, Start::Soft(at) if at <= now));
        if let Some((index, _)) = first_soft {
            return Step::Play { index };
        }
        match entries.get(cursor).map(|entry| entry.start) {
            None => Step::Empty,
            Some(Start::Fixed(at)) => Step::Wait { until: at },
            Some(_) => Step::Play { index: cursor },
        }
    }

    fn index_of(id: &str) -> usize {
        id.trim_start_matches('e').parse().unwrap()
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(2_000))]

        #[test]
        fn every_decision_is_the_one_the_rules_give(entries in a_log(), times in prop::collection::vec(0u64..20_000, 1..40)) {
            let mut sequencer = sequencer(entries.clone(), 0);
            let mut times = times;
            times.sort_unstable();
            for now in times.into_iter().map(FrameTime) {
                let step = sequencer.decide(now);
                prop_assert_eq!(step, by_the_book(&entries, sequencer.cursor(), now));
                if let Step::Play { index } = step {
                    sequencer.take(index);
                    let cut = entries.iter().skip(index + 1).find_map(|entry| match entry.start {
                        Start::Fixed(at) => Some(at),
                        _ => None,
                    });
                    prop_assert_eq!(sequencer.next_cut(), cut);
                }
            }
        }

        #[test]
        fn a_played_log_keeps_its_order_and_its_fixed_starts(entries in a_log()) {
            let plays = played(entries.clone());
            let started: Vec<(usize, u64)> = plays.iter().map(|(id, at)| (index_of(id), *at)).collect();

            // In the order of the log, each entry once, time never going back.
            for pair in started.windows(2) {
                prop_assert!(pair[0].0 < pair[1].0);
                prop_assert!(pair[0].1 <= pair[1].1);
            }
            for (index, entry) in entries.iter().enumerate() {
                let start = started.iter().find(|(played, _)| *played == index).map(|(_, at)| *at);
                match entry.start {
                    // A fixed start starts at its instant, on the frame, always.
                    Start::Fixed(at) => prop_assert_eq!(start, Some(at.0)),
                    // A soft start is only lost to a fixed start after it.
                    Start::Soft(_) => {
                        let fixed_after = entries.iter().skip(index + 1).any(|later| matches!(later.start, Start::Fixed(_)));
                        prop_assert!(start.is_some() || fixed_after);
                    }
                    Start::Follow => {}
                }
                // Nothing starts at or after a fixed start that comes later in the log.
                if let Some(start) = start {
                    for later in entries.iter().skip(index + 1) {
                        if let Start::Fixed(at) = later.start {
                            prop_assert!(start < at.0);
                        }
                    }
                }
            }
        }

        #[test]
        fn a_soft_start_never_plays_before_its_time_unless_the_log_ran_out(entries in a_log()) {
            let plays = played(entries.clone());
            let started: Vec<(usize, u64)> = plays.iter().map(|(id, at)| (index_of(id), *at)).collect();
            for (n, (index, at)) in started.iter().enumerate() {
                let Start::Soft(time) = entries[*index].start else { continue };
                if *at < time.0 {
                    // Early: the entry right before it in the log is the one that played before it.
                    let before = n.checked_sub(1).map(|n| started[n].0);
                    prop_assert_eq!(before, index.checked_sub(1));
                } else {
                    // On time or late: since its time, only starts with a time of their own played.
                    for (other, other_at) in &started[..n] {
                        if *other_at >= time.0 {
                            prop_assert!(!matches!(entries[*other].start, Start::Follow));
                        }
                    }
                }
            }
        }

        #[test]
        fn a_later_start_up_is_never_earlier_in_the_log(entries in a_log(), a in 0u64..20_000, b in 0u64..20_000) {
            let (early, late) = (a.min(b), a.max(b));
            let first = sequencer(entries.clone(), early);
            let second = sequencer(entries.clone(), late);
            prop_assert!(first.cursor() <= second.cursor());
            prop_assert!(second.cursor() <= entries.len());

            // No start that has come is left to play, except one that comes this very frame;
            // none that is still to come is passed.
            for (index, entry) in entries.iter().enumerate() {
                let Some(at) = entry.start.anchor() else { continue };
                if index >= second.cursor() {
                    prop_assert!(at.0 >= late);
                } else {
                    prop_assert!(at.0 <= late);
                }
            }
        }

        #[test]
        fn the_same_log_again_changes_nothing(entries in a_log(), stop in 0usize..30) {
            let mut sequencer = sequencer(entries.clone(), 0);
            let mut now = FrameTime(0);
            for _ in 0..stop {
                match sequencer.decide(now) {
                    Step::Empty => break,
                    Step::Wait { until } => now = until,
                    Step::Play { index } => {
                        now = now.plus(entries[index].expected());
                        sequencer.take(index);
                    }
                }
            }
            let cursor = sequencer.cursor();
            let started = !sequencer.recent.is_empty();
            sequencer.replace(entries, FrameTime(0), now);
            if started {
                prop_assert_eq!(sequencer.cursor(), cursor);
            }
        }
    }
}
