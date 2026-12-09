//! What the box has been given to play, as files in one folder.
//!
//! The agent writes them; the engine only reads:
//!
//! - `days/<YYYY-MM-DD>.json`: a day log (the contract's `DayLog`), named by its date;
//! - `editions.json`: the newest bulletin of each feed (a list of `FeedEdition`);
//! - `filler.json`: the emergency list (a list of `Clip`).
//!
//! A file must be written under another name and then moved into place, so that the
//! engine never reads half of one and always sees that it is a new one.
//!
//! The engine looks every few seconds and takes in what has changed. A file it cannot
//! read changes nothing: what it had from that file stays, and the problem is said once. A
//! file that is taken away takes its day (or the bulletins, or the emergency list) with it.

use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    time::SystemTime,
};

use chrono::Days;
use serde::de::DeserializeOwned;
use tinbox_contract::box_v1;

use crate::{
    log::{Clip, Edition, Log},
    timing::FrameTime,
};

/// Days played as one log, at most: the one on air, the next, and one more around midnight.
pub const DAYS: usize = 3;

/// A file larger than this is not read. A day of 20,000 entries is about 8 MiB.
const MAX_BYTES: u64 = 16 * 1024 * 1024;

/// What tells one version of a file from the next without reading it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Seen {
    len: u64,
    modified: Option<SystemTime>,
    inode: u64,
}

impl Seen {
    fn of(meta: &fs::Metadata) -> Self {
        #[cfg(unix)]
        let inode = std::os::unix::fs::MetadataExt::ino(meta);
        #[cfg(not(unix))]
        let inode = 0;
        Self {
            len: meta.len(),
            modified: meta.modified().ok(),
            inode,
        }
    }
}

/// One file: what it looked like at the last look, and the last thing read from it that
/// was good.
#[derive(Debug)]
struct Kept<T> {
    seen: Option<Seen>,
    /// The value, and what the file looked like when it was read.
    good: Option<(Seen, T)>,
    /// The problem said last, so that it is said once.
    said: Option<String>,
}

impl<T> Default for Kept<T> {
    fn default() -> Self {
        Self {
            seen: None,
            good: None,
            said: None,
        }
    }
}

impl<T> Kept<T> {
    fn value(&self) -> Option<&T> {
        self.good.as_ref().map(|(_, value)| value)
    }

    /// Looks at the file again. Returns whether the value changed; a problem that was not
    /// said before goes to `problems` under the file's `name`.
    fn look(
        &mut self,
        path: &Path,
        name: &str,
        read: impl FnOnce(&Path) -> Result<T, String>,
        problems: &mut Vec<String>,
    ) -> bool {
        let mut complain = |said: &mut Option<String>, problem: String| {
            if said.as_ref() != Some(&problem) {
                problems.push(format!("{name}: {problem}"));
                *said = Some(problem);
            }
        };
        let seen = match fs::metadata(path) {
            Ok(meta) => Seen::of(&meta),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                self.seen = None;
                self.said = None;
                return self.good.take().is_some();
            }
            Err(e) => {
                complain(&mut self.said, e.to_string());
                return false;
            }
        };
        if self.seen.as_ref() == Some(&seen) {
            return false;
        }
        self.seen = Some(seen.clone());
        match read(path) {
            Ok(value) => {
                self.good = Some((seen, value));
                self.said = None;
                true
            }
            Err(problem) => {
                complain(&mut self.said, problem);
                false
            }
        }
    }
}

/// What a look at the folder found changed. `None` means: as it was.
#[derive(Debug, Default, PartialEq)]
pub struct Change {
    /// The days to play, in their order.
    pub days: Option<Vec<Log>>,
    /// The newest bulletin of each feed.
    pub editions: Option<Vec<Edition>>,
    /// The emergency list.
    pub filler: Option<Vec<Clip>>,
    /// Files that could not be taken in, a line each. Said once per problem.
    pub problems: Vec<String>,
}

impl Change {
    /// Nothing changed and nothing went wrong.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.days.is_none()
            && self.editions.is_none()
            && self.filler.is_none()
            && self.problems.is_empty()
    }
}

/// The folder, and what the engine has taken from it so far.
#[derive(Debug)]
pub struct StateFolder {
    root: PathBuf,
    /// The day files around now, by their date.
    days: Vec<(String, Kept<Log>)>,
    editions: Kept<Vec<Edition>>,
    filler: Kept<Vec<Clip>>,
    /// The days given out last: their dates and what their files looked like.
    given: Option<Vec<(String, Seen)>>,
}

impl StateFolder {
    #[must_use]
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            days: Vec::with_capacity(4),
            editions: Kept::default(),
            filler: Kept::default(),
            given: None,
        }
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Looks at the folder. `now` decides which days matter: the files of yesterday to the
    /// day after tomorrow (by the date in UTC, which covers today and tomorrow in every
    /// time zone) are read, and of those the days that have not ended are played, the
    /// first [`DAYS`] of them.
    ///
    /// The first look gives everything there is, an empty list where there is nothing.
    pub fn poll(&mut self, now: FrameTime) -> Change {
        let mut change = Change::default();
        let first = self.given.is_none();

        let today = now.to_utc().date_naive();
        let window: Vec<String> = (0..4)
            .filter_map(|n| today.pred_opt()?.checked_add_days(Days::new(n)))
            .map(|date| date.format("%Y-%m-%d").to_string())
            .collect();
        self.days.retain(|(date, _)| window.contains(date));
        for date in &window {
            if !self.days.iter().any(|(known, _)| known == date) {
                self.days.push((date.clone(), Kept::default()));
            }
        }
        for (date, kept) in &mut self.days {
            let name = format!("days/{date}.json");
            let path = self.root.join(&name);
            kept.look(
                &path,
                &name,
                |path| read_day(path, date),
                &mut change.problems,
            );
        }

        let mut playing: Vec<(&String, &Seen, &Log)> = self
            .days
            .iter()
            .filter_map(|(date, kept)| {
                let (seen, log) = kept.good.as_ref()?;
                (log.ends_at > now).then_some((date, seen, log))
            })
            .collect();
        playing.sort_by_key(|(_, _, log)| log.starts_at);
        playing.truncate(DAYS);
        let given: Vec<(String, Seen)> = playing
            .iter()
            .map(|(date, seen, _)| ((*date).clone(), (*seen).clone()))
            .collect();
        if self.given.as_ref() != Some(&given) {
            change.days = Some(playing.iter().map(|(_, _, log)| (*log).clone()).collect());
            self.given = Some(given);
        }

        let editions = self.root.join("editions.json");
        let changed = self.editions.look(
            &editions,
            "editions.json",
            |path| {
                let wire: Vec<box_v1::FeedEdition> = read_json(path)?;
                Ok(wire.iter().map(Edition::from).collect())
            },
            &mut change.problems,
        );
        if changed || first {
            change.editions = Some(self.editions.value().cloned().unwrap_or_default());
        }

        let filler = self.root.join("filler.json");
        let changed = self.filler.look(
            &filler,
            "filler.json",
            |path| {
                let wire: Vec<box_v1::Clip> = read_json(path)?;
                Ok(wire.iter().map(Clip::from).collect())
            },
            &mut change.problems,
        );
        if changed || first {
            change.filler = Some(self.filler.value().cloned().unwrap_or_default());
        }
        change
    }
}

fn read_day(path: &Path, date: &str) -> Result<Log, String> {
    let wire: box_v1::DayLog = read_json(path)?;
    let log = Log::from(&wire);
    if &*log.date == date {
        Ok(log)
    } else {
        Err(format!("holds the log of {}", log.date))
    }
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("larger than {} MiB", MAX_BYTES / (1024 * 1024)));
    }
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Scratch, clip_json, day_json};

    /// 9 December 2026, 12:00 UTC.
    const NOON: FrameTime = FrameTime::from_unix_ms(1_796_817_600_000);
    const HOUR: u64 = 3_600 * 48_000;
    const DAY: u64 = 24 * HOUR;

    /// A day log for a station an hour ahead of UTC: `date` runs from 23:00 the evening
    /// before. `starts` is that instant.
    fn day(date: &str, version: u32, starts: FrameTime) -> String {
        day_json(date, version, starts, starts.plus(DAY), &["a", "b"])
    }

    /// 8 December 23:00 UTC: when 9 December starts for that station.
    const DEC_9: FrameTime = FrameTime(NOON.0 - 13 * HOUR);

    fn dates(change: &Change) -> Vec<(String, u64)> {
        change
            .days
            .as_ref()
            .expect("the days changed")
            .iter()
            .map(|log| (log.date.to_string(), log.version))
            .collect()
    }

    fn pair(date: &str, version: u64) -> (String, u64) {
        (date.to_owned(), version)
    }

    #[test]
    fn the_first_look_gives_everything_and_the_next_one_nothing() {
        let scratch = Scratch::new("state-first");
        scratch.put(
            "days/2026-12-10.json",
            &day("2026-12-10", 1, DEC_9.plus(DAY)),
        );
        scratch.put("days/2026-12-09.json", &day("2026-12-09", 3, DEC_9));
        scratch.put(
            "editions.json",
            &format!(
                r#"[{{"feedId":"fed_news","editionId":"edn_1","receivedAt":"2026-12-09T11:52:10Z","clip":{}}}]"#,
                clip_json("news")
            ),
        );
        scratch.put(
            "filler.json",
            &format!("[{}, {}]", clip_json("x"), clip_json("y")),
        );

        let mut folder = StateFolder::new(scratch.path());
        let change = folder.poll(NOON);
        assert_eq!(
            dates(&change),
            [pair("2026-12-09", 3), pair("2026-12-10", 1)]
        );
        let days = change.days.as_ref().unwrap();
        assert_eq!(days[0].starts_at, DEC_9);
        assert_eq!(days[0].entries.len(), 2);
        let editions = change.editions.as_ref().unwrap();
        assert_eq!(editions.len(), 1);
        assert_eq!(&*editions[0].feed_id, "fed_news");
        assert_eq!(change.filler.as_ref().unwrap().len(), 2);
        assert!(change.problems.is_empty());

        assert!(folder.poll(NOON.plus(480_000)).is_empty());
    }

    #[test]
    fn an_empty_folder_gives_empty_lists_once() {
        let scratch = Scratch::new("state-empty");
        let mut folder = StateFolder::new(scratch.path().join("not-there"));
        let change = folder.poll(NOON);
        assert_eq!(
            change,
            Change {
                days: Some(Vec::new()),
                editions: Some(Vec::new()),
                filler: Some(Vec::new()),
                problems: Vec::new(),
            }
        );
        assert!(folder.poll(NOON).is_empty());
    }

    #[test]
    fn only_days_that_have_not_ended_are_played_and_three_at_most() {
        let scratch = Scratch::new("state-window");
        for (n, date) in ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]
            .iter()
            .enumerate()
        {
            let starts = FrameTime(DEC_9.0 + n as u64 * DAY - DAY);
            scratch.put(&format!("days/{date}.json"), &day(date, 1, starts));
        }
        // Not near today: never read, so it does not matter what is in it.
        scratch.put("days/2026-11-01.json", "not a day log");
        scratch.put("days/notes.txt", "nor this");

        let mut folder = StateFolder::new(scratch.path());
        let change = folder.poll(NOON);
        // The 8th ended at 23:00 on the 8th.
        assert_eq!(
            dates(&change),
            [
                pair("2026-12-09", 1),
                pair("2026-12-10", 1),
                pair("2026-12-11", 1)
            ]
        );
        assert!(change.problems.is_empty());

        // Ten at night, an hour before the 9th ends: nothing changes.
        assert!(folder.poll(NOON.plus(10 * HOUR)).is_empty());
        // Eleven: the 9th has ended and is let go.
        let change = folder.poll(NOON.plus(11 * HOUR));
        assert_eq!(
            dates(&change),
            [pair("2026-12-10", 1), pair("2026-12-11", 1)]
        );
        assert!(change.editions.is_none() && change.filler.is_none());
    }

    #[test]
    fn a_new_version_of_a_day_is_taken_in() {
        let scratch = Scratch::new("state-version");
        scratch.put("days/2026-12-09.json", &day("2026-12-09", 1, DEC_9));
        let mut folder = StateFolder::new(scratch.path());
        assert_eq!(dates(&folder.poll(NOON)), [pair("2026-12-09", 1)]);

        scratch.put("days/2026-12-09.json", &day("2026-12-09", 2, DEC_9));
        let change = folder.poll(NOON);
        assert_eq!(dates(&change), [pair("2026-12-09", 2)]);
        assert!(change.editions.is_none() && change.filler.is_none());
        assert!(folder.poll(NOON).is_empty());
    }

    #[test]
    fn a_file_that_cannot_be_read_changes_nothing_and_is_said_once() {
        let scratch = Scratch::new("state-broken");
        scratch.put("days/2026-12-09.json", &day("2026-12-09", 1, DEC_9));
        scratch.put("filler.json", &format!("[{}]", clip_json("x")));
        let mut folder = StateFolder::new(scratch.path());
        folder.poll(NOON);

        scratch.put("days/2026-12-09.json", r#"{"stationId": "stn_1"}"#);
        scratch.put("filler.json", "[");
        scratch.put("editions.json", r#"{"not": "a list"}"#);
        let change = folder.poll(NOON);
        assert!(change.days.is_none() && change.filler.is_none() && change.editions.is_none());
        assert_eq!(change.problems.len(), 3, "{:?}", change.problems);
        assert!(change.problems[0].starts_with("days/2026-12-09.json: missing field"));
        assert!(change.problems[1].starts_with("editions.json: invalid type"));
        assert!(change.problems[2].starts_with("filler.json: EOF"));
        // Not said again while the files stay as they are.
        assert!(folder.poll(NOON).is_empty());

        // A good file again: taken in.
        scratch.put("days/2026-12-09.json", &day("2026-12-09", 2, DEC_9));
        scratch.put("filler.json", "[]");
        let change = folder.poll(NOON);
        assert_eq!(dates(&change), [pair("2026-12-09", 2)]);
        assert_eq!(change.filler, Some(Vec::new()));
        assert!(change.problems.is_empty());
    }

    #[test]
    fn a_file_taken_away_takes_its_day_with_it() {
        let scratch = Scratch::new("state-gone");
        scratch.put("days/2026-12-09.json", &day("2026-12-09", 1, DEC_9));
        scratch.put(
            "days/2026-12-10.json",
            &day("2026-12-10", 1, DEC_9.plus(DAY)),
        );
        scratch.put("filler.json", &format!("[{}]", clip_json("x")));
        let mut folder = StateFolder::new(scratch.path());
        folder.poll(NOON);

        scratch.remove("days/2026-12-10.json");
        scratch.remove("filler.json");
        let change = folder.poll(NOON);
        assert_eq!(dates(&change), [pair("2026-12-09", 1)]);
        assert_eq!(change.filler, Some(Vec::new()));
        assert!(change.editions.is_none());
        assert!(change.problems.is_empty());
    }

    #[test]
    fn a_log_under_another_days_name_is_refused() {
        let scratch = Scratch::new("state-name");
        scratch.put("days/2026-12-09.json", &day("2026-12-10", 1, DEC_9));
        let mut folder = StateFolder::new(scratch.path());
        let change = folder.poll(NOON);
        assert_eq!(change.days, Some(Vec::new()));
        assert_eq!(
            change.problems,
            ["days/2026-12-09.json: holds the log of 2026-12-10"]
        );
    }

    #[test]
    fn a_file_too_large_is_not_read() {
        let scratch = Scratch::new("state-large");
        let mut text = day("2026-12-09", 1, DEC_9);
        text.push_str(&" ".repeat(16 * 1024 * 1024));
        scratch.put("days/2026-12-09.json", &text);
        let mut folder = StateFolder::new(scratch.path());
        let change = folder.poll(NOON);
        assert_eq!(change.days, Some(Vec::new()));
        assert_eq!(
            change.problems,
            ["days/2026-12-09.json: larger than 16 MiB"]
        );
    }
}
