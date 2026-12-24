//! The box's disk, as the agent keeps it: the media folder the engine plays from and the
//! state folder the engine reads.
//!
//! Both are the engine's own formats (`tinbox_engine::source::DiskLibrary`, `state`). The
//! agent is the only writer. A file appears under its final name only when it is whole: it
//! is written under another name and moved, so the engine never sees half of anything.

use std::{
    collections::{BTreeMap, HashSet},
    fmt::Write as _,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};

use chrono::NaiveDate;
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256 as Hasher};
use tinbox_contract::box_v1::{Clip, DayLog, FeedEdition, Sha256};

/// Where downloads grow until they are whole, inside the media folder (so that moving one
/// into place never crosses a disk).
const PARTS: &str = ".part";

/// The engine reads no state file larger than this, so neither does the agent.
const MAX_STATE_BYTES: u64 = 16 * 1024 * 1024;

/// How much room is left where a path lives.
pub trait Disk {
    fn free_bytes(&self, path: &Path) -> io::Result<u64>;
}

/// The real disk.
#[derive(Debug, Clone, Copy, Default)]
pub struct RealDisk;

impl Disk for RealDisk {
    #[cfg(unix)]
    fn free_bytes(&self, path: &Path) -> io::Result<u64> {
        let stat = rustix::fs::statvfs(path)?;
        // What a program that is not root may still use.
        Ok(stat.f_bavail.saturating_mul(stat.f_frsize))
    }

    #[cfg(not(unix))]
    fn free_bytes(&self, _path: &Path) -> io::Result<u64> {
        Ok(u64::MAX)
    }
}

/// A file in the media folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Held {
    pub sha256: Sha256,
    pub bytes: u64,
    /// When it was put there; `None` when the disk does not say.
    pub since: Option<SystemTime>,
}

/// The media folder: `<root>/<first two characters>/<sha256>`.
#[derive(Debug, Clone)]
pub struct Media {
    root: PathBuf,
}

impl Media {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Makes the folder when it is not there.
    pub fn make(&self) -> io::Result<()> {
        fs::create_dir_all(&self.root)
    }

    /// Where a file is kept. A `Sha256` is 64 hex characters by its type, so nothing else
    /// ever becomes part of a path.
    #[must_use]
    pub fn path_of(&self, sha256: &Sha256) -> PathBuf {
        self.root.join(&sha256[..2]).join(sha256.as_str())
    }

    fn part_of(&self, sha256: &Sha256) -> PathBuf {
        self.root.join(PARTS).join(sha256.as_str())
    }

    /// The size of the file on disk, or `None` when it is not there.
    #[must_use]
    pub fn size_of(&self, sha256: &Sha256) -> Option<u64> {
        let meta = fs::metadata(self.path_of(sha256)).ok()?;
        meta.is_file().then_some(meta.len())
    }

    /// How much of a file is here: all of it once it has its name, else what its download
    /// holds so far; none when neither is there.
    #[must_use]
    pub fn bytes_here(&self, sha256: &Sha256) -> u64 {
        self.size_of(sha256)
            .or_else(|| {
                fs::metadata(self.part_of(sha256))
                    .ok()
                    .map(|meta| meta.len())
            })
            .unwrap_or(0)
    }

    /// Opens the download of a file where it stopped, or starts it. What is there already
    /// is read through once, so that the whole file is checked at the end and not only
    /// what comes now.
    pub fn resume(&self, sha256: &Sha256) -> io::Result<Partial> {
        fs::create_dir_all(self.root.join(PARTS))?;
        let mut file = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.part_of(sha256))?;
        let mut hasher = Hasher::new();
        let mut len = 0_u64;
        let mut block = vec![0_u8; 64 * 1024];
        loop {
            let n = file.read(&mut block)?;
            if n == 0 {
                break;
            }
            hasher.update(&block[..n]);
            len += n as u64;
        }
        Ok(Partial {
            sha256: sha256.clone(),
            file,
            len,
            hasher,
        })
    }

    /// Moves a download that is whole into place. The bytes are on the disk before the
    /// file has its name.
    pub fn commit(&self, partial: Partial) -> io::Result<()> {
        // The download is over: its file is closed before it gets its name.
        let Partial { sha256, file, .. } = partial;
        file.sync_all()?;
        drop(file);
        let target = self.path_of(&sha256);
        if let Some(folder) = target.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::rename(self.part_of(&sha256), target)
    }

    /// Throws a download away.
    pub fn discard(&self, sha256: &Sha256) -> io::Result<()> {
        gone_is_fine(fs::remove_file(self.part_of(sha256)))
    }

    /// Throws away every download that is not one of `keep`. Says how many.
    pub fn sweep_parts(&self, keep: &HashSet<&Sha256>) -> io::Result<u32> {
        let entries = match fs::read_dir(self.root.join(PARTS)) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(e),
        };
        let mut swept = 0;
        for entry in entries {
            let entry = entry?;
            let wanted = entry
                .file_name()
                .to_str()
                .and_then(|name| name.parse::<Sha256>().ok())
                .is_some_and(|sha256| keep.contains(&sha256));
            if !wanted {
                gone_is_fine(fs::remove_file(entry.path()))?;
                swept += 1;
            }
        }
        Ok(swept)
    }

    /// How much the downloads that are not whole take together.
    pub fn parts_bytes(&self) -> io::Result<u64> {
        let entries = match fs::read_dir(self.root.join(PARTS)) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(e),
        };
        let mut bytes = 0_u64;
        for entry in entries {
            bytes = bytes.saturating_add(entry?.metadata()?.len());
        }
        Ok(bytes)
    }

    /// Every whole file in the folder. Anything that is not named like one is left alone
    /// and not listed.
    pub fn held(&self) -> io::Result<Vec<Held>> {
        let mut held = Vec::new();
        let fans = match fs::read_dir(&self.root) {
            Ok(fans) => fans,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(held),
            Err(e) => return Err(e),
        };
        for fan in fans {
            let fan = fan?;
            let fan_name = fan.file_name();
            let Some(fan_name) = fan_name.to_str().filter(|name| name.len() == 2) else {
                continue;
            };
            if !fan.file_type()?.is_dir() {
                continue;
            }
            for entry in fs::read_dir(fan.path())? {
                let entry = entry?;
                let Some(sha256) = entry
                    .file_name()
                    .to_str()
                    .and_then(|name| name.parse::<Sha256>().ok())
                    .filter(|sha256| sha256.starts_with(fan_name))
                else {
                    continue;
                };
                let meta = entry.metadata()?;
                if meta.is_file() {
                    held.push(Held {
                        sha256,
                        bytes: meta.len(),
                        since: meta.modified().ok(),
                    });
                }
            }
        }
        Ok(held)
    }

    pub fn remove(&self, sha256: &Sha256) -> io::Result<()> {
        gone_is_fine(fs::remove_file(self.path_of(sha256)))
    }
}

fn gone_is_fine(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Bytes as lower-case hex, the way a file's SHA-256 is its name.
#[must_use]
pub fn hex_of(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(2 * bytes.len());
    for byte in bytes {
        // Writing to a string cannot fail.
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

/// A download in progress: the bytes so far, and their running SHA-256.
#[derive(Debug)]
pub struct Partial {
    sha256: Sha256,
    file: File,
    len: u64,
    hasher: Hasher,
}

impl Partial {
    /// How many bytes are there.
    #[must_use]
    pub const fn len(&self) -> u64 {
        self.len
    }

    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Adds bytes at the end.
    pub fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file.write_all(bytes)?;
        self.hasher.update(bytes);
        self.len += bytes.len() as u64;
        Ok(())
    }

    /// Starts over from nothing: the other side is sending the file from its first byte.
    pub fn restart(&mut self) -> io::Result<()> {
        self.file.set_len(0)?;
        self.file.seek(SeekFrom::Start(0))?;
        self.hasher = Hasher::new();
        self.len = 0;
        Ok(())
    }

    /// Whether the bytes so far are the file its name says.
    #[must_use]
    pub fn is_whole(&self) -> bool {
        hex_of(&self.hasher.clone().finalize()) == self.sha256.as_str()
    }
}

/// What the state folder holds: what the engine has been given to play.
#[derive(Debug, Default)]
pub struct Live {
    pub days: BTreeMap<NaiveDate, DayLog>,
    pub editions: Vec<FeedEdition>,
    pub filler: Vec<Clip>,
}

/// The state folder: `days/<date>.json`, `editions.json`, `filler.json`.
#[derive(Debug, Clone)]
pub struct StateFolder {
    root: PathBuf,
}

impl StateFolder {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    fn day_path(&self, date: NaiveDate) -> PathBuf {
        self.root.join("days").join(format!("{date}.json"))
    }

    /// Reads what is there. A file that cannot be read counts as not there: the agent
    /// writes it again when it has something to write.
    #[must_use]
    pub fn load(&self) -> Live {
        let mut live = Live::default();
        if let Ok(entries) = fs::read_dir(self.root.join("days")) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(date) = name
                    .to_str()
                    .and_then(|name| name.strip_suffix(".json"))
                    .and_then(|date| date.parse::<NaiveDate>().ok())
                else {
                    continue;
                };
                if let Some(log) =
                    read_json::<DayLog>(&entry.path()).filter(|log| *log.date == date)
                {
                    live.days.insert(date, log);
                }
            }
        }
        live.editions = read_json(&self.root.join("editions.json")).unwrap_or_default();
        live.filler = read_json(&self.root.join("filler.json")).unwrap_or_default();
        live
    }

    pub fn write_day(&self, log: &DayLog) -> io::Result<()> {
        write_json(&self.day_path(*log.date), log)
    }

    pub fn remove_day(&self, date: NaiveDate) -> io::Result<()> {
        gone_is_fine(fs::remove_file(self.day_path(date)))
    }

    pub fn write_editions(&self, editions: &[FeedEdition]) -> io::Result<()> {
        write_json(&self.root.join("editions.json"), &editions)
    }

    pub fn write_filler(&self, filler: &[Clip]) -> io::Result<()> {
        write_json(&self.root.join("filler.json"), &filler)
    }
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_STATE_BYTES {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Writes a file under another name and moves it into place.
fn write_json<T: Serialize + ?Sized>(path: &Path, value: &T) -> io::Result<()> {
    let bytes = serde_json::to_vec(value).map_err(io::Error::other)?;
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let mut scratch = path.as_os_str().to_owned();
    scratch.push(".new");
    let scratch = PathBuf::from(scratch);
    let mut file = File::create(&scratch)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    fs::rename(&scratch, path)
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use tinbox_testkit::Scratch;

    use super::*;
    use crate::testing::{bytes_of, clip, date, day_log, edition, sha256_of};

    fn media(name: &str) -> (Scratch, Media) {
        let scratch = Scratch::new(&format!("agent-store-{name}")).unwrap();
        let media = Media::new(scratch.join("media"));
        (scratch, media)
    }

    #[test]
    fn a_file_has_its_name_only_when_it_is_whole() {
        let (_scratch, media) = media("whole");
        let bytes = bytes_of(1, 5000);
        let name = sha256_of(&bytes);
        let mut partial = media.resume(&name).unwrap();
        assert!(partial.is_empty());
        partial.write(&bytes[..3000]).unwrap();
        assert!(!partial.is_whole());
        assert_eq!(media.size_of(&name), None);
        partial.write(&bytes[3000..]).unwrap();
        assert!(partial.is_whole());
        media.commit(partial).unwrap();
        assert_eq!(media.size_of(&name), Some(5000));
        assert_eq!(fs::read(media.path_of(&name)).unwrap(), bytes);
        // The engine's layout: under the first two characters of the name.
        assert_eq!(
            media.path_of(&name),
            media.root().join(&name[..2]).join(name.as_str())
        );
    }

    #[test]
    fn a_download_goes_on_where_it_stopped_and_is_checked_as_a_whole() {
        let (_scratch, media) = media("resume");
        let bytes = bytes_of(2, 200_000);
        let name = sha256_of(&bytes);
        let mut first = media.resume(&name).unwrap();
        first.write(&bytes[..150_000]).unwrap();
        drop(first);

        let mut second = media.resume(&name).unwrap();
        assert_eq!(second.len(), 150_000);
        second.write(&bytes[150_000..]).unwrap();
        assert!(second.is_whole());
        media.commit(second).unwrap();
        assert_eq!(fs::read(media.path_of(&name)).unwrap(), bytes);
    }

    #[test]
    fn a_download_that_starts_over_forgets_what_it_had() {
        let (_scratch, media) = media("restart");
        let bytes = bytes_of(3, 4000);
        let name = sha256_of(&bytes);
        let mut partial = media.resume(&name).unwrap();
        partial.write(b"something else entirely").unwrap();
        partial.restart().unwrap();
        assert!(partial.is_empty());
        partial.write(&bytes).unwrap();
        assert!(partial.is_whole());
        media.commit(partial).unwrap();
        assert_eq!(fs::read(media.path_of(&name)).unwrap(), bytes);
    }

    #[test]
    fn downloads_nobody_wants_any_more_are_swept_away() {
        let (_scratch, media) = media("sweep");
        let wanted = sha256_of(b"wanted");
        let other = sha256_of(b"other");
        media.resume(&wanted).unwrap().write(b"wan").unwrap();
        media.resume(&other).unwrap().write(b"oth").unwrap();
        fs::write(media.root().join(PARTS).join("stray.txt"), "x").unwrap();
        assert_eq!(media.sweep_parts(&HashSet::from([&wanted])).unwrap(), 2);
        assert_eq!(media.resume(&wanted).unwrap().len(), 3);
        assert_eq!(media.resume(&other).unwrap().len(), 0);
        media.discard(&wanted).unwrap();
        media.discard(&wanted).unwrap();
        assert_eq!(media.resume(&wanted).unwrap().len(), 0);
    }

    #[test]
    fn what_the_folder_holds_is_listed_and_nothing_else_is_touched() {
        let (_scratch, media) = media("held");
        assert_eq!(media.held().unwrap(), []);
        let mut names = Vec::new();
        for seed in 0..5 {
            let bytes = bytes_of(seed, 100 + usize::from(seed));
            let name = sha256_of(&bytes);
            let mut partial = media.resume(&name).unwrap();
            partial.write(&bytes).unwrap();
            media.commit(partial).unwrap();
            names.push(name);
        }
        // A download in progress, a file under the wrong fan, and a stranger.
        media.resume(&sha256_of(b"half")).unwrap();
        fs::create_dir_all(media.root().join("zz")).unwrap();
        fs::write(media.root().join("zz").join(names[0].as_str()), "x").unwrap();
        fs::write(media.root().join("notes.txt"), "x").unwrap();
        // A file where a folder of files would be.
        fs::write(media.root().join("ab"), "x").unwrap();

        let mut held = media.held().unwrap();
        held.sort_by_key(|held| held.bytes);
        assert_eq!(
            held.iter().map(|one| one.bytes).collect::<Vec<_>>(),
            [100, 101, 102, 103, 104]
        );
        assert!(held.iter().all(|one| one.since.is_some()));
        media.remove(&names[0]).unwrap();
        media.remove(&names[0]).unwrap();
        assert_eq!(media.held().unwrap().len(), 4);
        assert!(media.root().join("notes.txt").exists());
    }

    #[test]
    fn the_real_disk_says_how_much_room_is_left() {
        let (scratch, _media) = media("disk");
        let free = RealDisk.free_bytes(scratch.path()).unwrap();
        assert!(free > 0);
    }

    #[test]
    fn the_state_folder_is_read_back_as_it_was_written() {
        let scratch = Scratch::new("agent-store-state").unwrap();
        let state = StateFolder::new(scratch.join("state"));
        let empty = state.load();
        assert!(empty.days.is_empty() && empty.editions.is_empty() && empty.filler.is_empty());

        let song = sha256_of(b"song");
        let news = sha256_of(b"news");
        state
            .write_day(&day_log("2027-01-11", 3, &[&song], None))
            .unwrap();
        state
            .write_day(&day_log("2027-01-12", 1, &[&song, &song], None))
            .unwrap();
        state
            .write_editions(&[edition("fed_news", "fe_1", &news)])
            .unwrap();
        state.write_filler(&[clip(&song)]).unwrap();

        let live = state.load();
        assert_eq!(
            live.days
                .iter()
                .map(|(date, log)| (date.to_string(), log.version.get(), log.entries.len()))
                .collect::<Vec<_>>(),
            [("2027-01-11".into(), 3, 1), ("2027-01-12".into(), 1, 2)]
        );
        assert_eq!(live.editions.len(), 1);
        assert_eq!(live.filler.len(), 1);
        // Nothing but the files the engine reads is left behind.
        let mut names: Vec<String> = fs::read_dir(scratch.join("state/days"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names, ["2027-01-11.json", "2027-01-12.json"]);

        state.remove_day(date("2027-01-11")).unwrap();
        state.remove_day(date("2027-01-11")).unwrap();
        assert_eq!(state.load().days.len(), 1);
    }

    #[test]
    fn a_day_file_is_the_contract_s_day_log_and_nothing_more() {
        // The engine reads the contract's type; `tests/with_engine.rs` has it read these files.
        let scratch = Scratch::new("agent-store-engine").unwrap();
        let state = StateFolder::new(scratch.join("state"));
        let song = sha256_of(b"song");
        let intro = sha256_of(b"intro");
        let log = day_log("2027-01-11", 2, &[&song], Some((&intro, &song)));
        state.write_day(&log).unwrap();
        let text = fs::read_to_string(scratch.join("state/days/2027-01-11.json")).unwrap();
        let back: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, serde_json::to_value(&log).unwrap());
    }

    #[test]
    fn a_state_file_that_cannot_be_read_counts_as_not_there() {
        let scratch = Scratch::new("agent-store-broken").unwrap();
        let state = StateFolder::new(scratch.join("state"));
        fs::create_dir_all(scratch.join("state/days")).unwrap();
        fs::write(scratch.join("state/days/2027-01-11.json"), "{ half").unwrap();
        fs::write(scratch.join("state/days/readme.txt"), "x").unwrap();
        fs::write(scratch.join("state/editions.json"), "[1, 2]").unwrap();
        // A day's log under another day's name.
        let song = sha256_of(b"song");
        let log = day_log("2027-01-12", 1, &[&song], None);
        fs::write(
            scratch.join("state/days/2027-01-13.json"),
            serde_json::to_vec(&log).unwrap(),
        )
        .unwrap();
        let live = state.load();
        assert!(live.days.is_empty() && live.editions.is_empty() && live.filler.is_empty());
    }
}
