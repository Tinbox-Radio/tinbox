//! The outbox: what the box has to tell the cloud, kept on the disk until the cloud has it.
//!
//! A small SQLite file in the agent's folder. An entry gets the next number when it is put
//! in and keeps it; the cloud answers a batch with the highest number it holds, and
//! everything up to there is removed. Sending an entry again changes nothing in the cloud,
//! so an answer that got lost costs a second sending and nothing else.
//!
//! The outbox has a name of its own, drawn at random when it is made new: on a first
//! start, for another box (the machine was enrolled again as something else), or when the
//! file is no longer a database. Numbers count within that name, so an outbox that starts
//! at one again never lands on what the box reported before.
//!
//! How far the engine's journal is read is kept here too, and changes in the same
//! transaction as the entries that came from it: a line of the journal becomes an entry
//! once, whatever stops the agent in between.
//!
//! Two kinds of entries share the numbers. What aired is what a station is paid for and
//! reports on: it is kept for months without the cloud. A reading says how something stood
//! at one moment and is worth little a week later, and so is the word that a clip went on
//! air, which what aired says again when the clip has ended. These light entries are
//! counted on their own and the oldest of them go first, so no number of them ever pushes
//! out what aired.

use std::{
    fmt, fs, io,
    num::NonZeroU64,
    path::{Path, PathBuf},
    time::Duration,
};

use chrono::{DateTime, Datelike, Utc};
use rusqlite::{Connection, ErrorCode, OptionalExtension, params};
use tinbox_contract::box_v1::{
    AsRunEntry, AsRunEntryKind, BoxId, Metric, OnAirEntry, OnAirEntryKind, OutboxEntry, OutboxId,
    ReadingEntry, ReadingEntryKind, ReadingSource, Seq, Timestamp,
};
use tinbox_control::journal::{Aired, Line, Started};

use crate::{journal::Cursor, store::hex_of};

/// The outbox's file in the agent's folder.
pub const OUTBOX_FILE: &str = "outbox.db";

/// What a file that was not a database (any more) is kept as, for someone to look at.
pub const BROKEN_FILE: &str = "outbox.db.broken";

/// As many entries of what aired are kept. A day of radio is about a thousand, so this is
/// three months without the cloud, in some 30 MB.
pub const MOST: u64 = 100_000;

/// As many light entries are kept, next to what aired: readings and what went on air.
/// Some days of the box's own numbers, of a station's devices and of a clip every three
/// minutes, in some 3 MB.
pub const MOST_READINGS: u64 = 20_000;

/// The layout of the file. Another number is another agent's file.
const FORMAT: &str = "2";

/// The layout before readings: every entry in it is one that aired. It is brought up to
/// [`FORMAT`] where it lies, with everything it holds.
const FORMAT_BEFORE_READINGS: &str = "1";

/// The outbox could not be read or written. The text says why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboxError(String);

impl fmt::Display for OutboxError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "the outbox cannot be read or written: {}", self.0)
    }
}

impl std::error::Error for OutboxError {}

impl From<rusqlite::Error> for OutboxError {
    fn from(e: rusqlite::Error) -> Self {
        Self(e.to_string())
    }
}

/// Draws the name of a new outbox.
pub type Draw = Box<dyn FnMut() -> Result<OutboxId, OutboxError>>;

/// A name from the system's random source: eight bytes, sixteen characters.
pub fn random_id() -> Result<OutboxId, OutboxError> {
    let mut bytes = [0_u8; 8];
    getrandom::fill(&mut bytes).map_err(|e| OutboxError(format!("no random numbers: {e}")))?;
    hex_of(&bytes)
        .parse()
        .map_err(|e| OutboxError(format!("a name that does not fit the contract: {e}")))
}

/// What opening the outbox found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Opened {
    /// The outbox of this box, as it was left.
    Kept,
    /// There was none: a new one.
    First,
    /// It was another box's: what that box had to say is gone, and this is a new one.
    OtherBox,
    /// The file was not a database (any more): it is set aside, and this is a new one.
    Broken,
}

/// What putting journal lines in came to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TakenIn {
    /// Lines that are entries now.
    pub added: u64,
    /// Lines the contract has no entry for (an id that is empty or too long): left out.
    pub unfit: u64,
    /// The oldest entries of what aired, removed because the outbox is full.
    pub dropped: u64,
    /// The oldest light entries, removed because the outbox holds as many as it keeps.
    pub dropped_light: u64,
}

/// One measurement on its way to the cloud.
#[derive(Debug, Clone, PartialEq)]
pub struct Reading {
    /// When it was taken, by the box's clock.
    pub at: DateTime<Utc>,
    pub source: ReadingSource,
    pub metric: Metric,
    pub value: f64,
}

/// What putting readings in came to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Put {
    /// Readings that are entries now.
    pub added: u64,
    /// Readings the contract has no entry for (not a number, a year past 9999): left out.
    pub unfit: u64,
    /// The oldest readings, removed because the outbox holds as many as it keeps.
    pub dropped: u64,
}

/// The next entries to send, lowest number first.
#[derive(Debug, Default)]
pub struct Batch {
    pub entries: Vec<OutboxEntry>,
    /// The number of the last one; `None` when there is nothing to send.
    pub last: Option<u64>,
    /// Entries that could not be read back: removed.
    pub unreadable: u64,
}

pub struct Outbox {
    db: Connection,
    id: OutboxId,
    most: u64,
    most_readings: u64,
    draw: Draw,
}

impl fmt::Debug for Outbox {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Outbox({})", self.id.as_str())
    }
}

/// Why a file could not be opened as the outbox.
enum Fail {
    /// The disk, a lock, permissions: trying again later may work.
    Sqlite(rusqlite::Error),
    /// The file is something else, or damaged, or another agent's.
    NotOurs(String),
}

impl From<rusqlite::Error> for Fail {
    fn from(e: rusqlite::Error) -> Self {
        match e.sqlite_error_code() {
            Some(ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt) => {
                Self::NotOurs(e.to_string())
            }
            _ => Self::Sqlite(e),
        }
    }
}

fn connect(path: &Path) -> Result<Connection, Fail> {
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    // The log is written before the file, and a transaction is on the disk when it ends:
    // a power cut leaves the outbox as it was after the last one.
    db.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
    db.pragma_update(None, "synchronous", "FULL")?;
    let check: String = db.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if check != "ok" {
        return Err(Fail::NotOurs(check));
    }
    // `light` is 1 for a reading and for what went on air, and 0 for what aired: the two
    // are counted apart.
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS entry (
           seq INTEGER PRIMARY KEY, body TEXT NOT NULL, light INTEGER NOT NULL DEFAULT 0);",
    )?;
    match meta(&db, "format")?.as_deref() {
        None | Some(FORMAT) => {}
        Some(FORMAT_BEFORE_READINGS) => db.execute_batch(&format!(
            "BEGIN IMMEDIATE;
             ALTER TABLE entry ADD COLUMN light INTEGER NOT NULL DEFAULT 0;
             UPDATE meta SET value = '{FORMAT}' WHERE key = 'format';
             COMMIT;"
        ))?,
        Some(format) => return Err(Fail::NotOurs(format!("format {format}"))),
    }
    db.execute_batch("CREATE INDEX IF NOT EXISTS entry_light ON entry (seq) WHERE light = 1;")?;
    Ok(db)
}

fn meta(db: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    db.query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .optional()
}

fn number(db: &Connection, key: &str) -> rusqlite::Result<Option<u64>> {
    Ok(meta(db, key)?.and_then(|text| text.parse().ok()))
}

fn set(db: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

/// A number as SQLite keeps it. Numbers here never come near the limit.
fn int(n: u64) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

/// Moves a file that is not the outbox out of the way, with what SQLite keeps beside it.
fn set_aside(path: &Path) -> io::Result<()> {
    fs::rename(path, path.with_file_name(BROKEN_FILE))?;
    for beside in ["-wal", "-shm"] {
        let mut name = path.as_os_str().to_owned();
        name.push(beside);
        match fs::remove_file(PathBuf::from(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

/// The instant a clip went on air as the contract writes it, when it can.
fn instant_of(at_ms: u64) -> Option<Timestamp> {
    let at = DateTime::from_timestamp_millis(i64::try_from(at_ms).ok()?)?;
    // An instant is written with a year of four digits.
    (at.year() <= 9999).then_some(Timestamp(at))
}

/// The journal's line of a clip that went on air as the contract's entry with this
/// number, when it is one.
fn on_air_of(started: &Started, seq: u64) -> Option<OutboxEntry> {
    Some(OutboxEntry::OnAirEntry(OnAirEntry {
        at: instant_of(started.at_ms)?,
        edition_id: match &started.edition_id {
            Some(id) => Some(id.parse().ok()?),
            None => None,
        },
        entry_id: match &started.entry_id {
            Some(id) => Some(id.parse().ok()?),
            None => None,
        },
        item_id: started.item_id.parse().ok()?,
        kind: OnAirEntryKind::OnAir,
        part: started.part,
        seq: Seq(NonZeroU64::new(seq)?),
    }))
}

/// The journal's line of a clip that left the air as the contract's entry with this
/// number, when it is one.
fn entry_of(aired: &Aired, seq: u64) -> Option<OutboxEntry> {
    Some(OutboxEntry::AsRunEntry(AsRunEntry {
        at: instant_of(aired.at_ms)?,
        edition_id: match &aired.edition_id {
            Some(id) => Some(id.parse().ok()?),
            None => None,
        },
        ending: aired.ending,
        entry_id: match &aired.entry_id {
            Some(id) => Some(id.parse().ok()?),
            None => None,
        },
        item_id: aired.item_id.parse().ok()?,
        kind: AsRunEntryKind::AsRun,
        part: aired.part,
        played_ms: aired.played_ms,
        seq: Seq(NonZeroU64::new(seq)?),
    }))
}

/// A reading as the contract's entry with this number, when it is one.
fn reading_of(reading: &Reading, seq: u64) -> Option<OutboxEntry> {
    // JSON has no way to write what is not a number, and an instant has a year of four digits.
    if !reading.value.is_finite() || !(0..=9999).contains(&reading.at.year()) {
        return None;
    }
    Some(OutboxEntry::ReadingEntry(ReadingEntry {
        at: Timestamp(reading.at),
        kind: ReadingEntryKind::Reading,
        metric: reading.metric.clone(),
        seq: Seq(NonZeroU64::new(seq)?),
        source: reading.source.clone(),
        value: reading.value,
    }))
}

/// Removes the oldest entries of one kind beyond `most`. Says how many went.
fn trim(db: &Connection, light: bool, most: u64) -> rusqlite::Result<u64> {
    let light = i64::from(light);
    let held: i64 = db.query_row(
        "SELECT count(*) FROM entry WHERE light = ?1",
        [light],
        |row| row.get(0),
    )?;
    let over = u64::try_from(held).unwrap_or(0).saturating_sub(most);
    if over > 0 {
        db.execute(
            "DELETE FROM entry WHERE seq IN
               (SELECT seq FROM entry WHERE light = ?1 ORDER BY seq LIMIT ?2)",
            [light, int(over)],
        )?;
    }
    Ok(over)
}

impl Outbox {
    /// Opens the outbox in the agent's folder `data` for this box, or makes it new.
    pub fn open(data: &Path, box_id: &BoxId, draw: Draw) -> Result<(Self, Opened), OutboxError> {
        let path = data.join(OUTBOX_FILE);
        let (db, broken) = match connect(&path) {
            Ok(db) => (db, false),
            Err(Fail::Sqlite(e)) => return Err(e.into()),
            Err(Fail::NotOurs(_)) => {
                set_aside(&path).map_err(|e| OutboxError(e.to_string()))?;
                match connect(&path) {
                    Ok(db) => (db, true),
                    Err(Fail::Sqlite(e)) => return Err(e.into()),
                    Err(Fail::NotOurs(why)) => return Err(OutboxError(why)),
                }
            }
        };
        let kept = match (meta(&db, "box_id")?, meta(&db, "outbox_id")?) {
            (Some(owner), Some(id)) => (owner == box_id.as_str())
                .then(|| id.parse::<OutboxId>().ok())
                .flatten()
                .ok_or(Opened::OtherBox),
            _ => Err(if broken {
                Opened::Broken
            } else {
                Opened::First
            }),
        };
        let mut outbox = Self {
            db,
            // Replaced below when the outbox is made new.
            id: match &kept {
                Ok(id) => id.clone(),
                Err(_) => OutboxId::try_from("0000000000000000")
                    .map_err(|e| OutboxError(e.to_string()))?,
            },
            most: MOST,
            most_readings: MOST_READINGS,
            draw,
        };
        match kept {
            Ok(_) => Ok((outbox, Opened::Kept)),
            Err(why) => {
                outbox.make_new(box_id)?;
                Ok((outbox, why))
            }
        }
    }

    /// Empties the outbox and gives it a new name, for this box.
    fn make_new(&mut self, box_id: &BoxId) -> Result<(), OutboxError> {
        let id = (self.draw)()?;
        let tx = self.db.transaction()?;
        tx.execute("DELETE FROM entry", [])?;
        tx.execute("DELETE FROM meta", [])?;
        set(&tx, "format", FORMAT)?;
        set(&tx, "box_id", box_id.as_str())?;
        set(&tx, "outbox_id", id.as_str())?;
        set(&tx, "next_seq", "1")?;
        tx.commit()?;
        self.id = id;
        Ok(())
    }

    /// As many entries of what aired, and as many readings, are kept; the oldest of each
    /// go when more come. For tests.
    pub const fn keep_at_most(&mut self, most: u64, most_readings: u64) {
        self.most = most;
        self.most_readings = most_readings;
    }

    /// The outbox's name.
    #[must_use]
    pub const fn id(&self) -> &OutboxId {
        &self.id
    }

    /// Gives the outbox a new name. Its entries stay, with their numbers.
    pub fn renew(&mut self) -> Result<(), OutboxError> {
        let id = (self.draw)()?;
        set(&self.db, "outbox_id", id.as_str())?;
        self.id = id;
        Ok(())
    }

    /// How far the journal is read; `None` when this outbox has not looked at it yet.
    pub fn cursor(&self) -> Result<Option<Cursor>, OutboxError> {
        Ok(
            match (
                number(&self.db, "journal_file")?,
                number(&self.db, "journal_offset")?,
            ) {
                (Some(file), Some(offset)) => Some(Cursor { file, offset }),
                _ => None,
            },
        )
    }

    /// Says where the reading of the journal goes on, without taking anything in.
    pub fn place(&mut self, cursor: Cursor) -> Result<(), OutboxError> {
        let tx = self.db.transaction()?;
        set(&tx, "journal_file", &cursor.file.to_string())?;
        set(&tx, "journal_offset", &cursor.offset.to_string())?;
        tx.commit()?;
        Ok(())
    }

    /// Makes journal lines entries, each with the next number, and notes how far the
    /// journal is read now: both or neither. A clip that went on air is a light entry, one
    /// that left the air is what aired.
    pub fn take_in(&mut self, lines: &[Line], cursor: Cursor) -> Result<TakenIn, OutboxError> {
        let (most, most_light) = (self.most, self.most_readings);
        let tx = self.db.transaction()?;
        let mut next = number(&tx, "next_seq")?.unwrap_or(1).max(1);
        let mut taken = TakenIn::default();
        {
            let mut insert =
                tx.prepare_cached("INSERT INTO entry (seq, body, light) VALUES (?1, ?2, ?3)")?;
            for line in lines {
                let (entry, light) = match line {
                    Line::Started(started) => (on_air_of(started, next), true),
                    Line::Ended(aired) => (entry_of(aired, next), false),
                };
                let Some(entry) = entry else {
                    taken.unfit += 1;
                    continue;
                };
                let body = serde_json::to_string(&entry).map_err(|e| OutboxError(e.to_string()))?;
                insert.execute(params![int(next), body, i64::from(light)])?;
                next += 1;
                taken.added += 1;
            }
        }
        set(&tx, "next_seq", &next.to_string())?;
        set(&tx, "journal_file", &cursor.file.to_string())?;
        set(&tx, "journal_offset", &cursor.offset.to_string())?;
        taken.dropped = trim(&tx, false, most)?;
        taken.dropped_light = trim(&tx, true, most_light)?;
        tx.commit()?;
        Ok(taken)
    }

    /// Makes readings entries, each with the next number, in the order given.
    pub fn put(&mut self, readings: &[Reading]) -> Result<Put, OutboxError> {
        let most = self.most_readings;
        let tx = self.db.transaction()?;
        let mut next = number(&tx, "next_seq")?.unwrap_or(1).max(1);
        let mut put = Put::default();
        {
            let mut insert =
                tx.prepare_cached("INSERT INTO entry (seq, body, light) VALUES (?1, ?2, 1)")?;
            for reading in readings {
                let Some(entry) = reading_of(reading, next) else {
                    put.unfit += 1;
                    continue;
                };
                let body = serde_json::to_string(&entry).map_err(|e| OutboxError(e.to_string()))?;
                insert.execute(params![int(next), body])?;
                next += 1;
                put.added += 1;
            }
        }
        set(&tx, "next_seq", &next.to_string())?;
        put.dropped = trim(&tx, true, most)?;
        tx.commit()?;
        Ok(put)
    }

    /// Entries waiting for the cloud.
    pub fn waiting(&self) -> Result<u64, OutboxError> {
        let held: i64 = self
            .db
            .query_row("SELECT count(*) FROM entry", [], |row| row.get(0))?;
        Ok(u64::try_from(held).unwrap_or(0))
    }

    /// The highest number this outbox ever gave an entry; 0 before the first.
    pub fn highest_given(&self) -> Result<u64, OutboxError> {
        Ok(number(&self.db, "next_seq")?.unwrap_or(1).saturating_sub(1))
    }

    /// The entries to send next: those with a number above `after`, `most` of them at
    /// most. One that cannot be read back is removed and counted.
    pub fn batch(&mut self, after: u64, most: usize) -> Result<Batch, OutboxError> {
        let rows: Vec<(i64, String)> = {
            let mut select = self.db.prepare_cached(
                "SELECT seq, body FROM entry WHERE seq > ?1 ORDER BY seq LIMIT ?2",
            )?;
            let rows = select.query_map(params![int(after), int(most as u64)], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut batch = Batch::default();
        for (seq, body) in rows {
            if let Ok(entry) = serde_json::from_str::<OutboxEntry>(&body) {
                batch.entries.push(entry);
                batch.last = u64::try_from(seq).ok();
            } else {
                self.db.execute("DELETE FROM entry WHERE seq = ?1", [seq])?;
                batch.unreadable += 1;
            }
        }
        Ok(batch)
    }

    /// The cloud holds everything up to this number: removes it. Says how many went.
    pub fn acked(&mut self, highest: u64) -> Result<u64, OutboxError> {
        let removed = self
            .db
            .execute("DELETE FROM entry WHERE seq <= ?1", [int(highest)])?;
        Ok(removed as u64)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use serde_json::json;
    use tinbox_contract::box_v1::{AirEnding, AirPart};
    use tinbox_testkit::Scratch;

    use super::*;
    use crate::testing::BOX;

    /// Names in a fixed order: `00000000000000a1`, `...a2`, and so on.
    pub fn names() -> Draw {
        let mut drawn = 0_u64;
        Box::new(move || {
            drawn += 1;
            Ok(format!("{:016x}", 0xa0 + drawn).parse().unwrap())
        })
    }

    /// What the engine writes when clip `n` has left the air.
    pub fn left(n: u64) -> Aired {
        Aired {
            // Monday 11 January 2027, 06:00 UTC, and every three minutes after.
            at_ms: 1_799_647_200_000 + n * 180_000,
            entry_id: Some(format!("sen_{n}")),
            part: AirPart::Clip,
            item_id: format!("itm_{n}"),
            edition_id: None,
            played_ms: 178_000,
            ending: AirEnding::Complete,
        }
    }

    /// The journal's line of clip `n` when it has left the air.
    pub fn aired(n: u64) -> Line {
        Line::Ended(left(n))
    }

    /// The journal's line of clip `n` when it goes on air.
    pub fn started(n: u64) -> Line {
        let Aired {
            at_ms,
            entry_id,
            part,
            item_id,
            edition_id,
            ..
        } = left(n);
        Line::Started(Started {
            at_ms,
            entry_id,
            part,
            item_id,
            edition_id,
        })
    }

    fn this_box() -> BoxId {
        BOX.parse().unwrap()
    }

    fn open(scratch: &Scratch) -> (Outbox, Opened) {
        Outbox::open(scratch.path(), &this_box(), names()).unwrap()
    }

    fn at(file: u64, offset: u64) -> Cursor {
        Cursor { file, offset }
    }

    fn numbers(batch: &Batch) -> Vec<u64> {
        serde_json::to_value(&batch.entries)
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["seq"].as_u64().unwrap())
            .collect()
    }

    #[test]
    fn a_first_outbox_has_a_name_and_nothing_in_it() {
        let scratch = Scratch::new("agent-outbox-first").unwrap();
        let (mut outbox, opened) = open(&scratch);
        assert_eq!(opened, Opened::First);
        assert_eq!(outbox.id().as_str(), "00000000000000a1");
        assert_eq!(outbox.waiting().unwrap(), 0);
        assert_eq!(outbox.highest_given().unwrap(), 0);
        assert_eq!(outbox.cursor().unwrap(), None);
        let batch = outbox.batch(0, 10).unwrap();
        assert!(batch.entries.is_empty());
        assert_eq!(batch.last, None);
    }

    #[test]
    fn a_name_from_the_system_fits_the_contract_and_is_never_the_same() {
        let (one, other) = (random_id().unwrap(), random_id().unwrap());
        assert_eq!(one.len(), 16);
        assert_ne!(one, other);
    }

    #[test]
    fn a_line_becomes_the_contracts_entry_with_the_next_number() {
        let scratch = Scratch::new("agent-outbox-entry").unwrap();
        let (mut outbox, _) = open(&scratch);
        let news = Line::Ended(Aired {
            at_ms: 1_799_647_200_250,
            entry_id: None,
            part: AirPart::StaleBulletin,
            item_id: "edn_9".into(),
            edition_id: Some("edn_9".into()),
            played_ms: 61_000,
            ending: AirEnding::Trimmed,
        });
        let taken = outbox.take_in(&[aired(0), news], at(1, 400)).unwrap();
        assert_eq!(
            taken,
            TakenIn {
                added: 2,
                unfit: 0,
                dropped: 0,
                dropped_light: 0,
            }
        );
        let batch = outbox.batch(0, 10).unwrap();
        assert_eq!(batch.last, Some(2));
        assert_eq!(
            serde_json::to_value(&batch.entries).unwrap(),
            json!([
                {
                    "kind": "as_run", "seq": 1, "at": "2027-01-11T06:00:00Z",
                    "entryId": "sen_0", "part": "clip", "itemId": "itm_0", "editionId": null,
                    "playedMs": 178_000, "ending": "complete",
                },
                {
                    "kind": "as_run", "seq": 2, "at": "2027-01-11T06:00:00.250Z",
                    "entryId": null, "part": "stale_bulletin", "itemId": "edn_9",
                    "editionId": "edn_9", "playedMs": 61_000, "ending": "trimmed",
                },
            ])
        );
        assert_eq!(outbox.cursor().unwrap(), Some(at(1, 400)));
    }

    #[test]
    fn what_the_cloud_holds_is_removed_and_a_number_is_never_given_twice() {
        let scratch = Scratch::new("agent-outbox-acked").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox
            .take_in(&[aired(0), aired(1), aired(2)], at(1, 600))
            .unwrap();
        assert_eq!(numbers(&outbox.batch(0, 2).unwrap()), [1, 2]);
        assert_eq!(numbers(&outbox.batch(1, 10).unwrap()), [2, 3]);

        assert_eq!(outbox.acked(2).unwrap(), 2);
        assert_eq!(outbox.waiting().unwrap(), 1);
        // An answer that comes a second time, or an older one, removes nothing more.
        assert_eq!(outbox.acked(2).unwrap(), 0);
        assert_eq!(outbox.acked(1).unwrap(), 0);
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [3]);

        assert_eq!(outbox.acked(3).unwrap(), 1);
        outbox.take_in(&[aired(3)], at(1, 800)).unwrap();
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [4]);
        assert_eq!(outbox.highest_given().unwrap(), 4);
    }

    #[test]
    fn an_outbox_that_is_opened_again_is_as_it_was_left() {
        let scratch = Scratch::new("agent-outbox-again").unwrap();
        {
            let (mut outbox, _) = open(&scratch);
            outbox.take_in(&[aired(0), aired(1)], at(3, 70)).unwrap();
            outbox.acked(1).unwrap();
        }
        let (mut outbox, opened) = open(&scratch);
        assert_eq!(opened, Opened::Kept);
        // The name it had, not the next one drawn.
        assert_eq!(outbox.id().as_str(), "00000000000000a1");
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [2]);
        assert_eq!(outbox.cursor().unwrap(), Some(at(3, 70)));
        assert_eq!(outbox.highest_given().unwrap(), 2);
    }

    #[test]
    fn a_line_the_contract_has_no_entry_for_is_left_out_and_takes_no_number() {
        let scratch = Scratch::new("agent-outbox-unfit").unwrap();
        let (mut outbox, _) = open(&scratch);
        let odd = [
            Aired {
                item_id: String::new(),
                ..left(1)
            },
            Aired {
                entry_id: Some("x".repeat(101)),
                ..left(2)
            },
            Aired {
                edition_id: Some(String::new()),
                ..left(3)
            },
            Aired {
                at_ms: u64::MAX,
                ..left(4)
            },
            Aired {
                // The year 10000.
                at_ms: 253_402_300_800_000,
                ..left(5)
            },
        ];
        let mut lines = vec![aired(0)];
        lines.extend(odd.into_iter().map(Line::Ended));
        // The same goes for a clip that goes on air.
        lines.push(Line::Started(Started {
            at_ms: 1_799_647_200_000,
            entry_id: None,
            part: AirPart::Clip,
            item_id: String::new(),
            edition_id: None,
        }));
        lines.push(Line::Started(Started {
            at_ms: u64::MAX,
            entry_id: Some("sen_7".into()),
            part: AirPart::Clip,
            item_id: "itm_7".into(),
            edition_id: None,
        }));
        lines.push(aired(6));
        let taken = outbox.take_in(&lines, at(1, 2_000)).unwrap();
        assert_eq!(
            taken,
            TakenIn {
                added: 2,
                unfit: 7,
                dropped: 0,
                dropped_light: 0,
            }
        );
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [1, 2]);
        assert_eq!(outbox.cursor().unwrap(), Some(at(1, 2_000)));
    }

    #[test]
    fn a_full_outbox_lets_go_of_its_oldest_entries() {
        let scratch = Scratch::new("agent-outbox-full").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox.keep_at_most(5, MOST_READINGS);
        let lines: Vec<Line> = (0..4).map(aired).collect();
        assert_eq!(outbox.take_in(&lines, at(1, 1)).unwrap().dropped, 0);
        assert_eq!(outbox.take_in(&lines, at(1, 2)).unwrap().dropped, 3);
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [4, 5, 6, 7, 8]);
        assert_eq!(outbox.waiting().unwrap(), 5);
    }

    /// Takes the entries' table away, as a disk that lost it would: nothing can be put
    /// in or read until [`mend`] puts an empty one back.
    pub fn spoil(outbox: &Outbox) {
        outbox.db.execute_batch("DROP TABLE entry;").unwrap();
    }

    pub fn mend(outbox: &Outbox) {
        outbox
            .db
            .execute_batch(
                "CREATE TABLE entry (
                   seq INTEGER PRIMARY KEY, body TEXT NOT NULL, light INTEGER NOT NULL DEFAULT 0);",
            )
            .unwrap();
    }

    /// A reading of the box itself, a minute after the one before.
    pub fn reading(n: u64, metric: &str, value: f64) -> Reading {
        Reading {
            at: DateTime::from_timestamp_millis(
                1_799_647_200_000 + i64::try_from(n).unwrap() * 60_000,
            )
            .unwrap(),
            source: "box".parse().unwrap(),
            metric: metric.parse().unwrap(),
            value,
        }
    }

    fn kinds(batch: &Batch) -> Vec<String> {
        serde_json::to_value(&batch.entries)
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| format!("{} {}", entry["seq"], entry["kind"].as_str().unwrap()))
            .collect()
    }

    #[test]
    fn a_reading_becomes_the_contracts_entry_and_shares_the_numbers_with_what_aired() {
        let scratch = Scratch::new("agent-outbox-reading").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox.take_in(&[aired(0)], at(1, 100)).unwrap();
        let put = outbox
            .put(&[
                reading(0, "temperature_c", 61.5),
                reading(0, "disk_free_bytes", 181_822_410_752.0),
            ])
            .unwrap();
        assert_eq!(
            put,
            Put {
                added: 2,
                unfit: 0,
                dropped: 0
            }
        );
        outbox.take_in(&[aired(1)], at(1, 200)).unwrap();
        let batch = outbox.batch(0, 10).unwrap();
        assert_eq!(
            kinds(&batch),
            ["1 as_run", "2 reading", "3 reading", "4 as_run"]
        );
        assert_eq!(
            serde_json::to_value(&batch.entries[1..3]).unwrap(),
            json!([
                {
                    "kind": "reading",
                    "seq": 2,
                    "at": "2027-01-11T06:00:00Z",
                    "source": "box",
                    "metric": "temperature_c",
                    "value": 61.5
                },
                {
                    "kind": "reading",
                    "seq": 3,
                    "at": "2027-01-11T06:00:00Z",
                    "source": "box",
                    "metric": "disk_free_bytes",
                    "value": 181_822_410_752.0
                }
            ])
        );
        // Putting readings in leaves the place in the journal alone.
        assert_eq!(outbox.cursor().unwrap(), Some(at(1, 200)));
        assert_eq!(outbox.highest_given().unwrap(), 4);
    }

    #[test]
    fn a_clip_that_goes_on_air_is_an_entry_at_once_and_what_aired_follows_when_it_ended() {
        let scratch = Scratch::new("agent-outbox-on-air").unwrap();
        let (mut outbox, _) = open(&scratch);
        let taken = outbox.take_in(&[started(0)], at(1, 100)).unwrap();
        assert_eq!(
            taken,
            TakenIn {
                added: 1,
                unfit: 0,
                dropped: 0,
                dropped_light: 0,
            }
        );
        assert_eq!(
            serde_json::to_value(&outbox.batch(0, 10).unwrap().entries).unwrap(),
            json!([{
                "kind": "on_air", "seq": 1, "at": "2027-01-11T06:00:00Z",
                "entryId": "sen_0", "part": "clip", "itemId": "itm_0", "editionId": null,
            }])
        );
        // Three minutes on: it handed over to the next one.
        let news = Line::Started(Started {
            at_ms: 1_799_647_380_000,
            entry_id: Some("sen_1:news".into()),
            part: AirPart::Bulletin,
            item_id: "edn_4".into(),
            edition_id: Some("edn_4".into()),
        });
        outbox.take_in(&[aired(0), news], at(1, 300)).unwrap();
        let batch = outbox.batch(0, 10).unwrap();
        assert_eq!(kinds(&batch), ["1 on_air", "2 as_run", "3 on_air"]);
        assert_eq!(
            serde_json::to_value(&batch.entries[2]).unwrap(),
            json!({
                "kind": "on_air", "seq": 3, "at": "2027-01-11T06:03:00Z",
                "entryId": "sen_1:news", "part": "bulletin", "itemId": "edn_4",
                "editionId": "edn_4",
            })
        );
        assert_eq!(outbox.cursor().unwrap(), Some(at(1, 300)));
    }

    #[test]
    fn what_went_on_air_is_counted_with_the_readings_and_never_pushes_out_what_aired() {
        let scratch = Scratch::new("agent-outbox-on-air-apart").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox.keep_at_most(3, 2);
        // A while without the cloud: every clip started and ended.
        let taken = outbox
            .take_in(
                &[started(0), aired(0), started(1), aired(1), started(2)],
                at(1, 1),
            )
            .unwrap();
        assert_eq!(
            taken,
            TakenIn {
                added: 5,
                unfit: 0,
                dropped: 0,
                dropped_light: 1,
            }
        );
        assert_eq!(
            kinds(&outbox.batch(0, 10).unwrap()),
            ["2 as_run", "3 on_air", "4 as_run", "5 on_air"]
        );
        // A reading takes the place of the oldest of them, not of what aired.
        assert_eq!(
            outbox.put(&[reading(0, "load_1m", 0.5)]).unwrap().dropped,
            1
        );
        assert_eq!(
            kinds(&outbox.batch(0, 10).unwrap()),
            ["2 as_run", "4 as_run", "5 on_air", "6 reading"]
        );
        // And what aired goes when there is too much of that, whatever started since.
        let taken = outbox
            .take_in(&[aired(2), started(3), aired(3)], at(1, 2))
            .unwrap();
        assert_eq!((taken.dropped, taken.dropped_light), (1, 1));
        assert_eq!(
            kinds(&outbox.batch(0, 10).unwrap()),
            ["4 as_run", "6 reading", "7 as_run", "8 on_air", "9 as_run"]
        );
    }

    #[test]
    fn what_is_not_a_number_or_not_a_date_is_left_out() {
        let scratch = Scratch::new("agent-outbox-unfit").unwrap();
        let (mut outbox, _) = open(&scratch);
        let far = Reading {
            at: DateTime::from_timestamp_millis(300_000_000_000_000).unwrap(),
            ..reading(0, "load_1m", 1.0)
        };
        let before = Reading {
            at: DateTime::from_timestamp_millis(-70_000_000_000_000).unwrap(),
            ..reading(0, "load_1m", 1.0)
        };
        let put = outbox
            .put(&[
                reading(0, "load_1m", f64::NAN),
                reading(0, "load_1m", f64::INFINITY),
                far,
                before,
                reading(0, "load_1m", 0.5),
            ])
            .unwrap();
        assert_eq!(
            put,
            Put {
                added: 1,
                unfit: 4,
                dropped: 0
            }
        );
        // No number was spent on what was left out.
        assert_eq!(kinds(&outbox.batch(0, 10).unwrap()), ["1 reading"]);
    }

    #[test]
    fn readings_and_what_aired_are_counted_apart_so_neither_pushes_the_other_out() {
        let scratch = Scratch::new("agent-outbox-apart").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox.keep_at_most(3, 2);
        outbox.take_in(&[aired(0), aired(1)], at(1, 1)).unwrap();
        // A long outage: the box keeps measuring.
        for minute in 0..50 {
            let put = outbox.put(&[reading(minute, "load_1m", 0.5)]).unwrap();
            assert_eq!(put.dropped, u64::from(minute >= 2), "minute {minute}");
        }
        assert_eq!(
            kinds(&outbox.batch(0, 10).unwrap()),
            ["1 as_run", "2 as_run", "51 reading", "52 reading"]
        );
        // And a busy day of radio costs no reading.
        let taken = outbox
            .take_in(&[aired(2), aired(3), aired(4)], at(1, 2))
            .unwrap();
        assert_eq!(taken.dropped, 2);
        assert_eq!(
            kinds(&outbox.batch(0, 10).unwrap()),
            [
                "51 reading",
                "52 reading",
                "53 as_run",
                "54 as_run",
                "55 as_run"
            ]
        );
        assert_eq!(outbox.waiting().unwrap(), 5);
    }

    #[test]
    fn an_outbox_from_before_readings_is_kept_with_everything_in_it() {
        let scratch = Scratch::new("agent-outbox-before").unwrap();
        // The file as the agent made it before it knew readings.
        let db = Connection::open(scratch.join(OUTBOX_FILE)).unwrap();
        db.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
             CREATE TABLE entry (seq INTEGER PRIMARY KEY, body TEXT NOT NULL);",
        )
        .unwrap();
        for (key, value) in [
            ("format", "1"),
            ("box_id", BOX),
            ("outbox_id", "00000000000000b7"),
            ("next_seq", "42"),
            ("journal_file", "3"),
            ("journal_offset", "700"),
        ] {
            set(&db, key, value).unwrap();
        }
        let body = serde_json::to_string(&entry_of(&left(0), 41).unwrap()).unwrap();
        db.execute("INSERT INTO entry (seq, body) VALUES (41, ?1)", [body])
            .unwrap();
        drop(db);

        let (mut outbox, opened) = open(&scratch);
        assert_eq!(opened, Opened::Kept);
        assert_eq!(outbox.id().as_str(), "00000000000000b7");
        assert_eq!(outbox.cursor().unwrap(), Some(at(3, 700)));
        outbox.put(&[reading(0, "load_1m", 0.5)]).unwrap();
        assert_eq!(
            kinds(&outbox.batch(0, 10).unwrap()),
            ["41 as_run", "42 reading"]
        );
        // What was there counts as what aired, not as readings.
        outbox.keep_at_most(MOST, 0);
        assert_eq!(outbox.put(&[]).unwrap().dropped, 1);
        assert_eq!(kinds(&outbox.batch(0, 10).unwrap()), ["41 as_run"]);
        drop(outbox);
        // Brought up to date once; the next start finds it as any other.
        let (outbox, opened) = open(&scratch);
        assert_eq!(opened, Opened::Kept);
        assert_eq!(outbox.waiting().unwrap(), 1);
    }

    #[test]
    fn another_boxs_outbox_is_emptied_and_gets_a_new_name() {
        let scratch = Scratch::new("agent-outbox-other").unwrap();
        {
            let (mut outbox, _) = open(&scratch);
            outbox.take_in(&[aired(0), aired(1)], at(3, 70)).unwrap();
        }
        let other: BoxId = "box_01jeb7k4tq9v3m2x8c5n0p6r9z".parse().unwrap();
        let mut draw = names();
        // Not the first name again: the second this source gives.
        draw().unwrap();
        let (mut outbox, opened) = Outbox::open(scratch.path(), &other, draw).unwrap();
        assert_eq!(opened, Opened::OtherBox);
        assert_eq!(outbox.id().as_str(), "00000000000000a2");
        assert_eq!(outbox.waiting().unwrap(), 0);
        assert_eq!(outbox.cursor().unwrap(), None);
        outbox.take_in(&[aired(5)], at(4, 0)).unwrap();
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [1]);

        // And it is that box's from now on.
        drop(outbox);
        let (_, opened) = Outbox::open(scratch.path(), &other, names()).unwrap();
        assert_eq!(opened, Opened::Kept);
    }

    #[test]
    fn a_file_that_is_no_database_is_set_aside_and_a_new_outbox_made() {
        let scratch = Scratch::new("agent-outbox-broken").unwrap();
        fs::write(
            scratch.join(OUTBOX_FILE),
            "this is not a database, not at all",
        )
        .unwrap();
        let (mut outbox, opened) = open(&scratch);
        assert_eq!(opened, Opened::Broken);
        assert_eq!(outbox.waiting().unwrap(), 0);
        assert_eq!(
            fs::read_to_string(scratch.join(BROKEN_FILE)).unwrap(),
            "this is not a database, not at all"
        );
        outbox.take_in(&[aired(0)], at(1, 1)).unwrap();
        drop(outbox);
        assert_eq!(open(&scratch).1, Opened::Kept);

        // A later agent's file is not guessed at either.
        let scratch = Scratch::new("agent-outbox-format").unwrap();
        drop(open(&scratch));
        let db = Connection::open(scratch.join(OUTBOX_FILE)).unwrap();
        set(&db, "format", "3").unwrap();
        drop(db);
        assert_eq!(open(&scratch).1, Opened::Broken);
        assert!(scratch.join(BROKEN_FILE).exists());
    }

    #[test]
    fn a_folder_that_cannot_hold_the_outbox_is_an_error() {
        let scratch = Scratch::new("agent-outbox-nowhere").unwrap();
        let result = Outbox::open(&scratch.join("not-there"), &this_box(), names());
        let Err(error) = result else {
            panic!("opened an outbox in a folder that is not there");
        };
        assert!(
            error
                .to_string()
                .starts_with("the outbox cannot be read or written: "),
            "{error}"
        );
    }

    #[test]
    fn an_entry_that_cannot_be_read_back_is_removed_and_the_rest_goes_on() {
        let scratch = Scratch::new("agent-outbox-row").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox
            .take_in(&[aired(0), aired(1), aired(2)], at(1, 1))
            .unwrap();
        outbox
            .db
            .execute(
                "UPDATE entry SET body = '{\"kind\":\"as_run\"}' WHERE seq = 2",
                [],
            )
            .unwrap();
        let batch = outbox.batch(0, 10).unwrap();
        assert_eq!(numbers(&batch), [1, 3]);
        assert_eq!(batch.unreadable, 1);
        assert_eq!(batch.last, Some(3));
        assert_eq!(outbox.waiting().unwrap(), 2);
        assert_eq!(outbox.batch(0, 10).unwrap().unreadable, 0);
    }

    #[test]
    fn a_new_name_keeps_the_entries_and_their_numbers() {
        let scratch = Scratch::new("agent-outbox-renew").unwrap();
        let (mut outbox, _) = open(&scratch);
        outbox.take_in(&[aired(0), aired(1)], at(1, 1)).unwrap();
        outbox.renew().unwrap();
        assert_eq!(outbox.id().as_str(), "00000000000000a2");
        assert_eq!(numbers(&outbox.batch(0, 10).unwrap()), [1, 2]);
        drop(outbox);
        let (outbox, opened) = open(&scratch);
        assert_eq!(opened, Opened::Kept);
        assert_eq!(outbox.id().as_str(), "00000000000000a2");
    }
}
