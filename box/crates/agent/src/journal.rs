//! Reading the engine's journal of what went on air and what left it: the lines that came
//! since the last look.
//!
//! The engine writes numbered files (see `tinbox_control::journal`) and never waits for a
//! reader. The agent remembers how far it read, a file's number and a place in it, and at
//! every look takes the whole lines that came after. Whatever the folder holds, a look
//! ends: a file is read a piece at a time, a look takes so many lines at most, and what is
//! not a line of the journal is counted and passed over.

use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

use tinbox_control::{
    decode,
    journal::{Line, MAX_LINE, file_name, number_of},
};

/// How far the journal is read: everything before byte `offset` of the file `file`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cursor {
    pub file: u64,
    pub offset: u64,
}

impl Cursor {
    /// Nothing is read yet: the first file there is, from its first byte.
    pub const START: Self = Self { file: 0, offset: 0 };
}

/// What a look at the journal found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    /// The lines that came, in the order they were written.
    pub lines: Vec<Line>,
    /// Where the next look goes on.
    pub cursor: Cursor,
    /// Lines that are not what the engine writes, among them one a power cut cut off:
    /// passed over.
    pub unreadable: u64,
    /// Files were removed before they were read to their end: the engine keeps the newest
    /// only, and the agent was away for longer than they hold.
    pub missed: bool,
    /// This is not the journal that was read before (a new disk, a folder made empty): it
    /// is read from its start.
    pub made_new: bool,
    /// The look ended at its limit; there is more to take.
    pub more: bool,
}

/// As much of a file as is read in one piece. A journal file is a quarter of this.
const PIECE: u64 = 1024 * 1024;

/// The numbers of the journal's files, lowest first. A folder that is not there holds none.
fn numbers(folder: &Path) -> io::Result<Vec<u64>> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut numbers: Vec<u64> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| number_of(entry.file_name().to_str()?))
        .collect();
    numbers.sort_unstable();
    Ok(numbers)
}

/// Where a reader begins that takes only what is written from now on: behind everything
/// that is there. With no journal yet, at its start.
pub fn end(folder: &Path) -> io::Result<Cursor> {
    let Some(newest) = numbers(folder)?.last().copied() else {
        return Ok(Cursor::START);
    };
    let offset = fs::metadata(folder.join(file_name(newest)))?.len();
    Ok(Cursor {
        file: newest,
        offset,
    })
}

/// A line of the journal without its end, as what it says.
fn line_of(bytes: &[u8]) -> Option<Line> {
    if bytes.len() > MAX_LINE {
        return None;
    }
    decode(std::str::from_utf8(bytes).ok()?).ok()
}

/// Takes the whole lines that came after `from`, `most` of them at most.
pub fn read(folder: &Path, from: Cursor, most: usize) -> io::Result<Found> {
    let mut found = Found {
        lines: Vec::new(),
        cursor: from,
        unreadable: 0,
        missed: false,
        made_new: false,
        more: false,
    };
    let numbers = numbers(folder)?;
    let (Some(&oldest), Some(&newest)) = (numbers.first(), numbers.last()) else {
        return Ok(found);
    };
    let start = Cursor {
        file: oldest,
        offset: 0,
    };
    let mut at = from;
    if at.file == 0 {
        at = start;
    } else if newest < at.file {
        found.made_new = true;
        at = start;
    } else if !numbers.contains(&at.file) {
        // Its file is gone; what is left starts at a later number.
        found.missed = true;
        at = Cursor {
            file: numbers
                .iter()
                .copied()
                .find(|number| *number > at.file)
                .unwrap_or(newest),
            offset: 0,
        };
    }

    loop {
        let mut file = match File::open(folder.join(file_name(at.file))) {
            Ok(file) => file,
            // Removed since the folder was listed: the next look sorts it out.
            Err(e) if e.kind() == io::ErrorKind::NotFound => break,
            Err(e) => return Err(e),
        };
        if file.metadata()?.len() < at.offset {
            // Shorter than what was read of it: another file under the same name.
            found.made_new = true;
            at = start;
            continue;
        }
        file.seek(SeekFrom::Start(at.offset))?;
        let mut piece = Vec::new();
        file.take(PIECE).read_to_end(&mut piece)?;

        let mut used = 0;
        let mut full = false;
        for line in piece.split_inclusive(|byte| *byte == b'\n') {
            let Some(text) = line.strip_suffix(b"\n") else {
                // Not whole (yet).
                break;
            };
            if found.lines.len() >= most {
                full = true;
                break;
            }
            used += line.len();
            match line_of(text) {
                Some(line) => found.lines.push(line),
                None => found.unreadable += 1,
            }
        }
        at.offset += used as u64;
        if full {
            found.more = true;
            break;
        }
        let cut_off = piece.len() - used;
        if piece.len() as u64 == PIECE {
            if used == 0 {
                // A megabyte without the end of a line is nothing the engine wrote.
                found.unreadable += 1;
                at.offset += PIECE;
            }
            continue;
        }
        // The file's end. The engine never adds to a file once the next one is there, so
        // what is left without its end is a line that a power cut cut off.
        let Some(next) = numbers.iter().copied().find(|number| *number > at.file) else {
            break;
        };
        if cut_off > 0 {
            found.unreadable += 1;
        }
        at = Cursor {
            file: next,
            offset: 0,
        };
    }
    found.cursor = at;
    Ok(found)
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use tinbox_contract::box_v1::{AirEnding, AirPart};
    use tinbox_control::{
        encode,
        journal::{Aired, Started},
    };
    use tinbox_testkit::Scratch;

    use super::*;

    fn aired(n: u64) -> Line {
        Line::Ended(Aired {
            at_ms: 1_799_647_200_000 + n * 180_000,
            entry_id: Some(format!("sen_{n}")),
            part: AirPart::Clip,
            item_id: format!("itm_{n}"),
            edition_id: None,
            played_ms: 178_000,
            ending: AirEnding::Complete,
        })
    }

    fn started(n: u64) -> Line {
        Line::Started(Started {
            at_ms: 1_799_647_200_000 + n * 180_000,
            entry_id: Some(format!("sen_{n}")),
            part: AirPart::Clip,
            item_id: format!("itm_{n}"),
            edition_id: None,
        })
    }

    /// Appends to a journal file the way the engine does.
    fn append(scratch: &Scratch, number: u64, text: &str) {
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(scratch.join(file_name(number)))
            .unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn lines(range: std::ops::Range<u64>) -> String {
        range.map(|n| encode(&aired(n)).unwrap()).collect()
    }

    fn items(found: &Found) -> Vec<&str> {
        found
            .lines
            .iter()
            .map(|line| match line {
                Line::Started(started) => started.item_id.as_str(),
                Line::Ended(aired) => aired.item_id.as_str(),
            })
            .collect()
    }

    fn at(file: u64, offset: u64) -> Cursor {
        Cursor { file, offset }
    }

    #[test]
    fn without_a_journal_there_is_nothing_and_the_place_stays() {
        let scratch = Scratch::new("agent-journal-none").unwrap();
        for folder in [scratch.path().to_owned(), scratch.join("not-there")] {
            let found = read(&folder, Cursor::START, 100).unwrap();
            assert!(found.lines.is_empty());
            assert_eq!(found.cursor, Cursor::START);
            assert!(!found.more && !found.missed && !found.made_new);
            assert_eq!(end(&folder).unwrap(), Cursor::START);
        }
    }

    #[test]
    fn every_look_takes_the_lines_that_came_since_the_last() {
        let scratch = Scratch::new("agent-journal-since").unwrap();
        append(&scratch, 1, &lines(0..2));
        let first = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(items(&first), ["itm_0", "itm_1"]);
        assert_eq!(first.lines[0], aired(0));
        assert_eq!(first.cursor.file, 1);

        let again = read(scratch.path(), first.cursor, 100).unwrap();
        assert!(again.lines.is_empty());
        assert_eq!(again.cursor, first.cursor);

        append(&scratch, 1, &lines(2..3));
        let second = read(scratch.path(), first.cursor, 100).unwrap();
        assert_eq!(items(&second), ["itm_2"]);
        assert_eq!(
            second.cursor,
            at(1, fs::metadata(scratch.join(file_name(1))).unwrap().len())
        );
    }

    #[test]
    fn what_started_and_what_ended_come_in_the_order_the_engine_wrote_them() {
        let scratch = Scratch::new("agent-journal-both").unwrap();
        let written = [started(0), aired(0), started(1)];
        let text: String = written.iter().map(|line| encode(line).unwrap()).collect();
        append(&scratch, 1, &text);
        // A line as the engine wrote it before it said what started: not a line any more.
        append(
            &scratch,
            1,
            "{\"at_ms\":1,\"entry_id\":null,\"part\":\"clip\",\"item_id\":\"itm_9\",\
             \"edition_id\":null,\"played_ms\":1,\"ending\":\"complete\"}\n",
        );
        let found = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(found.lines, written);
        assert_eq!(found.unreadable, 1);
    }

    #[test]
    fn a_line_that_is_not_whole_yet_waits_for_its_end() {
        let scratch = Scratch::new("agent-journal-half").unwrap();
        let line = encode(&aired(1)).unwrap();
        let (head, tail) = line.split_at(40);
        append(&scratch, 1, &lines(0..1));
        append(&scratch, 1, head);
        let first = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(items(&first), ["itm_0"]);
        assert_eq!(first.unreadable, 0);

        append(&scratch, 1, tail);
        let second = read(scratch.path(), first.cursor, 100).unwrap();
        assert_eq!(second.lines, [aired(1)]);
    }

    #[test]
    fn the_files_are_read_in_the_order_of_their_numbers() {
        let scratch = Scratch::new("agent-journal-order").unwrap();
        append(&scratch, 9, &lines(0..2));
        append(&scratch, 10, &lines(2..3));
        append(&scratch, 12, &lines(3..5));
        // Not the journal's: left alone.
        fs::write(scratch.join("notes.txt"), "x").unwrap();
        fs::write(scratch.join("11.jsonl"), "x").unwrap();
        let found = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(items(&found), ["itm_0", "itm_1", "itm_2", "itm_3", "itm_4"]);
        assert_eq!(found.cursor.file, 12);
        assert!(!found.missed && !found.made_new && !found.more);
        assert_eq!(end(scratch.path()).unwrap(), found.cursor);
    }

    #[test]
    fn a_look_takes_so_many_lines_and_the_next_goes_on_from_there() {
        let scratch = Scratch::new("agent-journal-most").unwrap();
        append(&scratch, 1, &lines(0..3));
        append(&scratch, 2, &lines(3..5));
        let mut from = Cursor::START;
        let mut seen = Vec::new();
        for expected_more in [true, true, false] {
            let found = read(scratch.path(), from, 2).unwrap();
            assert_eq!(found.more, expected_more, "{seen:?}");
            seen.extend(items(&found).into_iter().map(str::to_owned));
            from = found.cursor;
        }
        assert_eq!(seen, ["itm_0", "itm_1", "itm_2", "itm_3", "itm_4"]);
    }

    #[test]
    fn what_is_not_a_line_of_the_journal_is_counted_and_passed_over() {
        let scratch = Scratch::new("agent-journal-odd").unwrap();
        append(&scratch, 1, &lines(0..1));
        append(&scratch, 1, "not json\n");
        append(&scratch, 1, "{\"at_ms\": 1}\n");
        append(&scratch, 1, &format!("{}\n", "x".repeat(MAX_LINE + 1)));
        append(&scratch, 1, "\u{0}\u{ff}\n");
        append(&scratch, 1, &lines(1..2));
        let found = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(items(&found), ["itm_0", "itm_1"]);
        assert_eq!(found.unreadable, 4);
    }

    #[test]
    fn a_line_cut_off_by_a_power_cut_is_passed_over_once_the_next_file_is_there() {
        let scratch = Scratch::new("agent-journal-cut").unwrap();
        append(&scratch, 1, &lines(0..1));
        append(&scratch, 1, "{\"at_ms\": 17996");
        let first = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(items(&first), ["itm_0"]);
        assert_eq!(first.unreadable, 0);

        // The engine started again: it leaves the file alone and goes on in the next.
        append(&scratch, 2, &lines(1..2));
        let second = read(scratch.path(), first.cursor, 100).unwrap();
        assert_eq!(items(&second), ["itm_1"]);
        assert_eq!(second.unreadable, 1);
        assert_eq!(second.cursor.file, 2);
    }

    #[test]
    fn files_removed_before_they_were_read_are_said_to_be_missed() {
        let scratch = Scratch::new("agent-journal-missed").unwrap();
        append(&scratch, 1, &lines(0..2));
        let first = read(scratch.path(), Cursor::START, 1).unwrap();
        assert_eq!(items(&first), ["itm_0"]);
        // A long time away: the engine wrote on and removed its oldest files.
        fs::remove_file(scratch.join(file_name(1))).unwrap();
        append(&scratch, 7, &lines(7..8));
        append(&scratch, 8, &lines(8..9));
        let second = read(scratch.path(), first.cursor, 100).unwrap();
        assert_eq!(items(&second), ["itm_7", "itm_8"]);
        assert!(second.missed);
        assert!(!second.made_new);
    }

    #[test]
    fn a_journal_that_is_not_the_one_read_before_is_read_from_its_start() {
        // Lower numbers than the place that was read to.
        let scratch = Scratch::new("agent-journal-new").unwrap();
        append(&scratch, 1, &lines(0..2));
        let found = read(scratch.path(), at(40, 1_000), 100).unwrap();
        assert_eq!(items(&found), ["itm_0", "itm_1"]);
        assert!(found.made_new);
        assert!(!found.missed);

        // The same number, but shorter than what was read of it.
        let found = read(scratch.path(), at(1, 100_000), 100).unwrap();
        assert_eq!(items(&found), ["itm_0", "itm_1"]);
        assert!(found.made_new);

        // Read to its very end is not shorter.
        let found = read(scratch.path(), found.cursor, 100).unwrap();
        assert!(found.lines.is_empty());
        assert!(!found.made_new);
    }

    #[test]
    fn a_file_that_is_no_journal_at_all_does_not_keep_the_reader() {
        let scratch = Scratch::new("agent-journal-huge").unwrap();
        // Three megabytes without the end of a line, then the journal goes on.
        let huge = "x".repeat(3 * 1024 * 1024);
        append(&scratch, 1, &huge);
        append(&scratch, 2, &lines(0..1));
        let found = read(scratch.path(), Cursor::START, 100).unwrap();
        assert_eq!(items(&found), ["itm_0"]);
        assert_eq!(found.unreadable, 3);
        assert_eq!(found.cursor.file, 2);
    }
}
