//! The as-run journal: every clip becomes a line in a file when it goes on air and another
//! when it leaves, for the agent to report. See `tinbox_control::journal` for the files and
//! the lines.
//!
//! The rendering side hands a line over and never waits: lines go through a queue of a
//! fixed length to a thread of their own, which is the only one that touches the disk. A
//! disk that is slow, full or gone costs lines (counted, and said), never sound.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
        mpsc::{Receiver, SyncSender, sync_channel},
    },
    thread::{self, JoinHandle},
};

use tinbox_contract::box_v1::{AirEnding, AirPart};
use tinbox_control::{
    encode,
    journal::{Aired, Line, MAX_LINE, Started, file_name, number_of},
};

use crate::{
    player::{Ending, Event, Part},
    timing::FRAMES_PER_MS,
};

/// How large the journal may get.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// A file that has reached this size is closed and the next number started.
    pub file_bytes: u64,
    /// This many files are kept, the newest.
    pub files: usize,
}

impl Default for Limits {
    /// About 800 clips to a file (two lines each), a day of radio; with 64 files some two
    /// months, in 16 MiB at most.
    fn default() -> Self {
        Self {
            file_bytes: 256 * 1024,
            files: 64,
        }
    }
}

/// Lines waiting for the disk. A day has about two thousand.
const QUEUE: usize = 1024;

/// The contract's word for a part.
const fn part_of(part: Part) -> AirPart {
    match part {
        Part::Clip => AirPart::Clip,
        Part::Intro => AirPart::Intro,
        Part::Bulletin => AirPart::Bulletin,
        Part::StaleBulletin => AirPart::StaleBulletin,
        Part::Outro => AirPart::Outro,
        Part::Fallback => AirPart::Fallback,
        Part::Filler => AirPart::Filler,
    }
}

/// What an event is in the journal: a clip that goes on air is a line, a clip that left
/// the air is one, and nothing else is.
#[must_use]
pub fn line_of(event: &Event) -> Option<Line> {
    match event {
        Event::Started { at, what } => Some(Line::Started(Started {
            at_ms: at.unix_ms(),
            entry_id: what.entry.as_deref().map(str::to_owned),
            part: part_of(what.part),
            item_id: what.item_id.to_string(),
            edition_id: what.edition_id.as_deref().map(str::to_owned),
        })),
        Event::Ended {
            what,
            started,
            played,
            how,
            ..
        } => Some(Line::Ended(Aired {
            at_ms: started.unix_ms(),
            entry_id: what.entry.as_deref().map(str::to_owned),
            part: part_of(what.part),
            item_id: what.item_id.to_string(),
            edition_id: what.edition_id.as_deref().map(str::to_owned),
            played_ms: played / FRAMES_PER_MS,
            ending: match how {
                Ending::Complete => AirEnding::Complete,
                Ending::Trimmed => AirEnding::Trimmed,
                Ending::Failed => AirEnding::Failed,
            },
        })),
        Event::Failed { .. } | Event::Skipped { .. } | Event::Silence { .. } => None,
    }
}

/// The file being written.
#[derive(Debug)]
struct Open {
    number: u64,
    file: File,
    bytes: u64,
}

/// Appends lines to the journal's files. Used by the journal's own thread; apart from
/// that it is plain code that a test can call.
#[derive(Debug)]
pub struct Writer {
    folder: PathBuf,
    limits: Limits,
    open: Option<Open>,
}

impl Writer {
    pub fn new(folder: impl Into<PathBuf>, limits: Limits) -> Self {
        Self {
            folder: folder.into(),
            limits,
            open: None,
        }
    }

    /// The numbers of the files that are there, lowest first.
    fn numbers(&self) -> io::Result<Vec<u64>> {
        let mut numbers: Vec<u64> = fs::read_dir(&self.folder)?
            .filter_map(Result::ok)
            .filter_map(|entry| number_of(entry.file_name().to_str()?))
            .collect();
        numbers.sort_unstable();
        Ok(numbers)
    }

    fn create(&self, number: u64) -> io::Result<Open> {
        let file = OpenOptions::new()
            .append(true)
            .create(true)
            .open(self.folder.join(file_name(number)))?;
        let bytes = file.metadata()?.len();
        Ok(Open {
            number,
            file,
            bytes,
        })
    }

    /// Opens the file to go on in: the newest one when it has room and ends with a whole
    /// line, else the next number. A last line cut off by a power cut stays as it is, in a
    /// file nothing is added to.
    fn start(&self) -> io::Result<Open> {
        fs::create_dir_all(&self.folder)?;
        let Some(newest) = self.numbers()?.last().copied() else {
            return self.create(1);
        };
        let path = self.folder.join(file_name(newest));
        let mut file = OpenOptions::new().read(true).open(&path)?;
        let bytes = file.metadata()?.len();
        let whole = bytes == 0 || {
            let mut last = [0_u8; 1];
            file.seek(SeekFrom::End(-1))?;
            file.read_exact(&mut last)?;
            last[0] == b'\n'
        };
        if whole && bytes < self.limits.file_bytes {
            self.create(newest)
        } else {
            self.create(newest.saturating_add(1))
        }
    }

    /// Removes the oldest files until only as many as may be kept are left.
    fn trim(&self) -> io::Result<()> {
        let numbers = self.numbers()?;
        let over = numbers.len().saturating_sub(self.limits.files.max(1));
        for number in &numbers[..over] {
            fs::remove_file(self.folder.join(file_name(*number)))?;
        }
        Ok(())
    }

    /// Appends a line, and has it on the disk before it returns. After an error the next
    /// line starts afresh: the folder is made again, the newest file found again.
    pub fn write(&mut self, line: &Line) -> io::Result<()> {
        let line = encode(line).map_err(io::Error::other)?;
        if line.len() > MAX_LINE {
            return Err(io::Error::other("a line too long for the journal"));
        }
        let result = self.append(line.as_bytes());
        if result.is_err() {
            self.open = None;
        }
        result
    }

    fn append(&mut self, line: &[u8]) -> io::Result<()> {
        let mut open = match self.open.take() {
            Some(open) if open.bytes < self.limits.file_bytes => open,
            Some(full) => {
                let next = self.create(full.number.saturating_add(1))?;
                self.trim()?;
                next
            }
            None => {
                let open = self.start()?;
                self.trim()?;
                open
            }
        };
        open.file.write_all(line)?;
        open.file.sync_data()?;
        open.bytes += line.len() as u64;
        self.open = Some(open);
        Ok(())
    }
}

/// The journal as the rendering side sees it: somewhere to put a line without waiting.
#[derive(Debug)]
pub struct Journal {
    lines: Option<SyncSender<Line>>,
    problems: Receiver<String>,
    writing: Option<JoinHandle<()>>,
    /// Lines the queue had no room for.
    lost: u64,
    /// Lines the writing thread could not put on the disk.
    unwritten: Arc<AtomicU64>,
}

impl Journal {
    /// Starts the thread that writes to `folder`. The folder is made when the first line
    /// comes; a folder that cannot be written is a problem said then, not now.
    pub fn start(folder: &Path, limits: Limits) -> io::Result<Self> {
        let (lines, queue) = sync_channel::<Line>(QUEUE);
        // A problem is said once until a line is written again, so a few places are plenty.
        let (say, problems) = sync_channel::<String>(8);
        let unwritten = Arc::new(AtomicU64::new(0));
        let mut writer = Writer::new(folder, limits);
        let folder = folder.display().to_string();
        let writing = thread::Builder::new()
            .name("tinbox-journal".to_owned())
            .spawn({
                let unwritten = Arc::clone(&unwritten);
                move || {
                    let mut failing = false;
                    for line in queue {
                        match writer.write(&line) {
                            Ok(()) => failing = false,
                            Err(e) => {
                                unwritten.fetch_add(1, Ordering::Relaxed);
                                if !failing {
                                    let _ = say.try_send(format!("cannot write to {folder}: {e}"));
                                }
                                failing = true;
                            }
                        }
                    }
                }
            })?;
        Ok(Self {
            lines: Some(lines),
            problems,
            writing: Some(writing),
            lost: 0,
            unwritten,
        })
    }

    /// Takes an event in, when it is one for the journal. Never waits: with the queue
    /// full, or the writing thread gone, the line is lost and counted.
    pub fn note(&mut self, event: &Event) {
        let Some(line) = line_of(event) else {
            return;
        };
        let taken = self
            .lines
            .as_ref()
            .is_some_and(|lines| lines.try_send(line).is_ok());
        if !taken {
            self.lost += 1;
        }
    }

    /// What went wrong since the last look, in words, and how many lines are lost so far.
    pub fn troubles(&mut self) -> (Vec<String>, u64) {
        (self.problems.try_iter().collect(), self.lost())
    }

    /// Lines that did not reach the disk.
    #[must_use]
    pub fn lost(&self) -> u64 {
        self.lost + self.unwritten.load(Ordering::Relaxed)
    }
}

impl Journal {
    /// Ends the writing thread after it has written what is in the queue. Lines given
    /// after this are lost and counted.
    pub fn finish(&mut self) {
        self.lines = None;
        if let Some(writing) = self.writing.take() {
            let _ = writing.join();
        }
    }
}

impl Drop for Journal {
    fn drop(&mut self) {
        self.finish();
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use std::sync::Arc;

    use tinbox_control::decode;

    use super::*;
    use crate::{player::Aired as OnAir, testing::Scratch, timing::FrameTime};

    const NOON: FrameTime = FrameTime::from_unix_ms(1_796_817_600_000);

    fn ended(item: &str, part: Part, how: Ending) -> Event {
        Event::Ended {
            at: NOON.plus(180 * 48_000),
            what: OnAir {
                entry: (part != Part::Filler).then(|| Arc::from("sen_1")),
                part,
                item_id: Arc::from(item),
                edition_id: matches!(part, Part::Bulletin | Part::StaleBulletin)
                    .then(|| Arc::from(item)),
            },
            started: NOON,
            played: 178 * 48_000 + 47,
            how,
        }
    }

    fn started(item: &str, part: Part) -> Event {
        let Event::Ended { what, started, .. } = ended(item, part, Ending::Complete) else {
            panic!("ended() makes an end");
        };
        Event::Started { at: started, what }
    }

    /// What a clip's end is in the journal.
    fn aired(event: &Event) -> Aired {
        match line_of(event) {
            Some(Line::Ended(aired)) => aired,
            other => panic!("expected the line of an end, got {other:?}"),
        }
    }

    fn line(n: u64) -> Line {
        Line::Ended(Aired {
            at_ms: 1_796_817_600_000 + n,
            ..aired(&ended("itm_song", Part::Clip, Ending::Complete))
        })
    }

    /// Every line in the folder, in the order of the files, and the files' numbers.
    fn read(folder: &Path) -> (Vec<Line>, Vec<u64>) {
        let mut numbers: Vec<u64> = fs::read_dir(folder)
            .unwrap()
            .map(|entry| number_of(entry.unwrap().file_name().to_str().unwrap()).unwrap())
            .collect();
        numbers.sort_unstable();
        let lines = numbers
            .iter()
            .flat_map(|number| {
                let text = fs::read_to_string(folder.join(file_name(*number))).unwrap();
                text.lines()
                    .map(|line| decode::<Line>(line).unwrap())
                    .collect::<Vec<_>>()
            })
            .collect();
        (lines, numbers)
    }

    #[test]
    fn a_clip_is_a_line_when_it_starts_and_one_when_it_left_the_air_and_nothing_else_is() {
        let song = aired(&ended("itm_song", Part::Clip, Ending::Complete));
        assert_eq!(
            song,
            Aired {
                // Its first frame, not when it ended.
                at_ms: 1_796_817_600_000,
                entry_id: Some("sen_1".into()),
                part: AirPart::Clip,
                item_id: "itm_song".into(),
                edition_id: None,
                // Whole milliseconds: the 47 frames over are not a millisecond.
                played_ms: 178_000,
                ending: AirEnding::Complete,
            }
        );
        // Its start names the same clip by the same first frame.
        assert_eq!(
            line_of(&started("itm_song", Part::Clip)),
            Some(Line::Started(Started {
                at_ms: song.at_ms,
                entry_id: song.entry_id.clone(),
                part: song.part,
                item_id: song.item_id.clone(),
                edition_id: None,
            }))
        );
        let news = aired(&ended("fe_9", Part::StaleBulletin, Ending::Trimmed));
        assert_eq!(
            (news.part, news.edition_id.as_deref(), news.ending),
            (AirPart::StaleBulletin, Some("fe_9"), AirEnding::Trimmed)
        );
        let emergency = aired(&ended("itm_x", Part::Filler, Ending::Failed));
        assert_eq!(
            (emergency.part, emergency.entry_id, emergency.ending),
            (AirPart::Filler, None, AirEnding::Failed)
        );
        for (part, word) in [
            (Part::Intro, AirPart::Intro),
            (Part::Bulletin, AirPart::Bulletin),
            (Part::Outro, AirPart::Outro),
            (Part::Fallback, AirPart::Fallback),
        ] {
            assert_eq!(aired(&ended("a", part, Ending::Complete)).part, word);
            let Some(Line::Started(start)) = line_of(&started("a", part)) else {
                panic!("a start is a line");
            };
            assert_eq!(start.part, word);
        }
        let Some(Line::Started(emergency)) = line_of(&started("itm_x", Part::Filler)) else {
            panic!("a start is a line");
        };
        assert_eq!(
            (emergency.part, emergency.entry_id),
            (AirPart::Filler, None)
        );

        let what = OnAir {
            entry: None,
            part: Part::Clip,
            item_id: Arc::from("a"),
            edition_id: None,
        };
        for other in [
            Event::Failed {
                at: NOON,
                what,
                why: "no such file".into(),
            },
            Event::Skipped {
                at: NOON,
                entry: Arc::from("sen_2"),
                reserve: false,
                why: crate::player::Skip::Overtaken,
            },
            Event::Silence { at: NOON },
        ] {
            assert_eq!(line_of(&other), None);
        }
    }

    #[test]
    fn lines_are_appended_to_the_first_file_in_the_order_they_came() {
        let scratch = Scratch::new("journal-append");
        let folder = scratch.path().join("journal");
        let mut writer = Writer::new(&folder, Limits::default());
        for n in 0..5 {
            writer.write(&line(n)).unwrap();
        }
        let (lines, numbers) = read(&folder);
        assert_eq!(numbers, [1]);
        assert_eq!(lines, (0..5).map(line).collect::<Vec<_>>());
        assert_eq!(
            fs::read_dir(&folder)
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .file_name(),
            "0000000001.jsonl"
        );
    }

    #[test]
    fn a_full_file_is_followed_by_the_next_number_and_only_the_newest_are_kept() {
        let scratch = Scratch::new("journal-roll");
        let folder = scratch.path().join("journal");
        let size = encode(&line(0)).unwrap().len() as u64;
        // Three lines to a file, four files kept.
        let limits = Limits {
            file_bytes: 3 * size,
            files: 4,
        };
        let mut writer = Writer::new(&folder, limits);
        for n in 0..10 {
            writer.write(&line(n)).unwrap();
        }
        let (lines, numbers) = read(&folder);
        assert_eq!(numbers, [1, 2, 3, 4]);
        assert_eq!(lines.len(), 10);

        for n in 10..30 {
            writer.write(&line(n)).unwrap();
        }
        let (lines, numbers) = read(&folder);
        assert_eq!(numbers, [7, 8, 9, 10]);
        // The newest lines are all there, in order; the oldest files went.
        assert_eq!(lines, (18..30).map(line).collect::<Vec<_>>());
        let on_disk: u64 = numbers
            .iter()
            .map(|n| fs::metadata(folder.join(file_name(*n))).unwrap().len())
            .sum();
        assert!(on_disk <= 4 * 3 * size);
    }

    #[test]
    fn an_engine_that_starts_again_goes_on_where_the_journal_stopped() {
        let scratch = Scratch::new("journal-restart");
        let folder = scratch.path().join("journal");
        let size = encode(&line(0)).unwrap().len() as u64;
        let limits = Limits {
            file_bytes: 3 * size,
            files: 10,
        };
        let mut first = Writer::new(&folder, limits);
        for n in 0..4 {
            first.write(&line(n)).unwrap();
        }
        drop(first);
        // File 2 has one line and room for more: the next lines go there.
        let mut second = Writer::new(&folder, limits);
        for n in 4..8 {
            second.write(&line(n)).unwrap();
        }
        let (lines, numbers) = read(&folder);
        assert_eq!(numbers, [1, 2, 3]);
        assert_eq!(lines, (0..8).map(line).collect::<Vec<_>>());
        // Started again on a file that is exactly full: the next number.
        drop(second);
        let mut third = Writer::new(&folder, limits);
        third.write(&line(8)).unwrap();
        third.write(&line(9)).unwrap();
        assert_eq!(read(&folder).1, [1, 2, 3, 4]);
    }

    #[test]
    fn a_last_line_cut_off_by_a_power_cut_is_left_alone_in_its_file() {
        let scratch = Scratch::new("journal-torn");
        let folder = scratch.path().join("journal");
        let mut writer = Writer::new(&folder, Limits::default());
        writer.write(&line(0)).unwrap();
        drop(writer);
        let first = folder.join(file_name(1));
        let mut text = fs::read_to_string(&first).unwrap();
        text.push_str("{\"at_ms\":17968");
        fs::write(&first, &text).unwrap();

        let mut writer = Writer::new(&folder, Limits::default());
        writer.write(&line(1)).unwrap();
        // Nothing was added to the file with the half line.
        assert_eq!(fs::read_to_string(&first).unwrap(), text);
        assert_eq!(
            fs::read_to_string(folder.join(file_name(2))).unwrap(),
            encode(&line(1)).unwrap()
        );
    }

    #[test]
    fn what_else_is_in_the_folder_is_neither_counted_nor_removed() {
        let scratch = Scratch::new("journal-strangers");
        let folder = scratch.path().join("journal");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("notes.txt"), "x").unwrap();
        fs::write(folder.join("2027-01-11.jsonl"), "x").unwrap();
        let size = encode(&line(0)).unwrap().len() as u64;
        let mut writer = Writer::new(
            &folder,
            Limits {
                file_bytes: size,
                files: 2,
            },
        );
        for n in 0..5 {
            writer.write(&line(n)).unwrap();
        }
        let mut names: Vec<String> = fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_str().unwrap().to_owned())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "0000000004.jsonl",
                "0000000005.jsonl",
                "2027-01-11.jsonl",
                "notes.txt"
            ]
        );
    }

    #[test]
    fn a_folder_that_cannot_be_written_is_an_error_and_the_next_line_tries_again() {
        let scratch = Scratch::new("journal-no-folder");
        // A file where the folder should be.
        let folder = scratch.path().join("journal");
        fs::write(&folder, "in the way").unwrap();
        let mut writer = Writer::new(&folder, Limits::default());
        assert!(writer.write(&line(0)).is_err());
        assert!(writer.write(&line(1)).is_err());
        fs::remove_file(&folder).unwrap();
        writer.write(&line(2)).unwrap();
        assert_eq!(read(&folder).0, [line(2)]);
    }

    #[test]
    fn the_journal_takes_events_without_waiting_and_writes_them_before_it_ends() {
        let scratch = Scratch::new("journal-thread");
        let folder = scratch.path().join("journal");
        let mut journal = Journal::start(&folder, Limits::default()).unwrap();
        for n in 0..200 {
            journal.note(&ended(&format!("itm_{n}"), Part::Clip, Ending::Complete));
            // Not for the journal: no line.
            journal.note(&Event::Silence { at: NOON });
        }
        assert_eq!(journal.troubles(), (vec![], 0));
        drop(journal);
        let (lines, _) = read(&folder);
        assert_eq!(lines.len(), 200);
        let items: Vec<&str> = lines
            .iter()
            .map(|line| match line {
                Line::Ended(aired) => aired.item_id.as_str(),
                Line::Started(started) => started.item_id.as_str(),
            })
            .collect();
        assert_eq!(items[0], "itm_0");
        assert_eq!(items[199], "itm_199");
    }

    #[test]
    fn a_disk_that_takes_nothing_costs_lines_and_is_said_once() {
        let scratch = Scratch::new("journal-thread-broken");
        let folder = scratch.path().join("journal");
        fs::write(&folder, "in the way").unwrap();
        let mut journal = Journal::start(&folder, Limits::default()).unwrap();
        for n in 0..5 {
            journal.note(&ended(&format!("itm_{n}"), Part::Clip, Ending::Complete));
        }
        // The writing thread gets to them in its own time.
        let mut said = Vec::new();
        let mut lost = 0;
        for _ in 0..2_000 {
            let (problems, so_far) = journal.troubles();
            said.extend(problems);
            lost = so_far;
            if lost == 5 {
                break;
            }
            thread::sleep(std::time::Duration::from_millis(1));
        }
        assert_eq!(lost, 5);
        assert_eq!(said.len(), 1, "{said:?}");
        assert!(said[0].starts_with("cannot write to "), "{}", said[0]);

        // The disk is back: lines are written again, and a new failure is said again.
        fs::remove_file(&folder).unwrap();
        journal.note(&ended("itm_back", Part::Clip, Ending::Complete));
        drop(journal);
        assert_eq!(read(&folder).0.len(), 1);
    }
}
