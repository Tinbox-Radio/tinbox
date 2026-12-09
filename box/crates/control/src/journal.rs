//! The engine's as-run journal: what went on air, a line for every clip when it starts and
//! one when it ends ([`Line`]).
//!
//! The engine appends to numbered files in a folder (`0000000001.jsonl`, then the next
//! number when a file is full) and keeps the newest files only, so the journal has a
//! largest size. The agent reads the files in the order of their numbers and remembers how
//! far it came. Neither waits for the other: the engine plays on when nobody reads, and
//! what it wrote while the agent was away is read when the agent is back. No clock is in
//! the names, so a clock that is wrong or gets set never puts a line where it is not read.

use serde::{Deserialize, Serialize};
use tinbox_contract::box_v1::{AirEnding, AirPart};

/// What a journal file's name ends with.
pub const SUFFIX: &str = ".jsonl";

/// A line is never longer than this; a longer one is not a line of the journal.
pub const MAX_LINE: usize = 4096;

/// One clip that goes on air, written when its first frame is given to the output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Started {
    /// Its first frame, in milliseconds since 1970. The engine prepares sound a little
    /// before it is heard, so this can lie a moment ahead of the line being written.
    pub at_ms: u64,
    /// The day log's entry; `None` for the emergency list.
    pub entry_id: Option<String>,
    pub part: AirPart,
    pub item_id: String,
    /// Which bulletin, when it is one.
    pub edition_id: Option<String>,
}

/// A line of the journal. A clip gets two: one when it starts, and one when it has left
/// the air, with the same first frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Line {
    Started(Started),
    Ended(Aired),
}

/// One clip that went on air, written when it left the air.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Aired {
    /// Its first frame, in milliseconds since 1970.
    pub at_ms: u64,
    /// The day log's entry; `None` for the emergency list.
    pub entry_id: Option<String>,
    pub part: AirPart,
    pub item_id: String,
    /// Which bulletin, when it was one.
    pub edition_id: Option<String>,
    /// From its first frame to where the next clip took over.
    pub played_ms: u64,
    pub ending: AirEnding,
}

/// The name of the journal's file of a number: ten digits, so names sort as numbers do.
#[must_use]
pub fn file_name(number: u64) -> String {
    format!("{number:010}{SUFFIX}")
}

/// The number of a journal file, or `None` for a name that is not one.
#[must_use]
pub fn number_of(name: &str) -> Option<u64> {
    let digits = name.strip_suffix(SUFFIX)?;
    if digits.len() != 10 || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{decode, encode};

    fn song() -> Aired {
        Aired {
            at_ms: 1_799_647_200_000,
            entry_id: Some("sen_01".into()),
            part: AirPart::Clip,
            item_id: "itm_01".into(),
            edition_id: None,
            played_ms: 178_000,
            ending: AirEnding::Complete,
        }
    }

    fn start_of(aired: &Aired) -> Started {
        Started {
            at_ms: aired.at_ms,
            entry_id: aired.entry_id.clone(),
            part: aired.part,
            item_id: aired.item_id.clone(),
            edition_id: aired.edition_id.clone(),
        }
    }

    #[test]
    fn a_line_is_one_line_and_reads_back_as_it_was_written() -> Result<(), serde_json::Error> {
        let news = Aired {
            entry_id: Some("sen_02".into()),
            part: AirPart::StaleBulletin,
            item_id: "fe_9".into(),
            edition_id: Some("fe_9".into()),
            ending: AirEnding::Trimmed,
            ..song()
        };
        let emergency = Aired {
            entry_id: None,
            part: AirPart::Filler,
            ending: AirEnding::Failed,
            ..song()
        };
        for aired in [song(), news, emergency] {
            for written in [Line::Started(start_of(&aired)), Line::Ended(aired)] {
                let line = encode(&written)?;
                assert_eq!(line.matches('\n').count(), 1);
                assert!(line.len() < MAX_LINE);
                assert_eq!(decode::<Line>(&line)?, written);
            }
        }
        Ok(())
    }

    #[test]
    fn the_line_is_spelled_in_snake_case_with_the_contract_s_words() -> Result<(), serde_json::Error>
    {
        assert_eq!(
            encode(&Line::Ended(song()))?,
            "{\"kind\":\"ended\",\"at_ms\":1799647200000,\"entry_id\":\"sen_01\",\
             \"part\":\"clip\",\"item_id\":\"itm_01\",\"edition_id\":null,\
             \"played_ms\":178000,\"ending\":\"complete\"}\n"
        );
        assert_eq!(
            encode(&Line::Started(start_of(&song())))?,
            "{\"kind\":\"started\",\"at_ms\":1799647200000,\"entry_id\":\"sen_01\",\
             \"part\":\"clip\",\"item_id\":\"itm_01\",\"edition_id\":null}\n"
        );
        Ok(())
    }

    #[test]
    fn a_line_with_something_unknown_in_it_is_not_taken() {
        let ended = "{\"kind\":\"ended\",\"at_ms\":1,\"entry_id\":null,\"part\":\"clip\",\
                     \"item_id\":\"a\",\"edition_id\":null,\"played_ms\":1,\"ending\":\"complete\"}";
        assert!(decode::<Line>(ended).is_ok());
        let more = ended.replace('}', ",\"more\":1}");
        assert!(decode::<Line>(&more).is_err());
        let started = "{\"kind\":\"started\",\"at_ms\":1,\"entry_id\":null,\"part\":\"clip\",\
                       \"item_id\":\"a\",\"edition_id\":null}";
        assert!(decode::<Line>(started).is_ok());
        // A start does not say how the clip ended, and an end does not go without it.
        let with_ending = started.replace('}', ",\"played_ms\":1,\"ending\":\"complete\"}");
        assert!(decode::<Line>(&with_ending).is_err());
        assert!(decode::<Line>(&ended.replace(",\"played_ms\":1", "")).is_err());
        // A line that does not say what it is, or says something else, is not one.
        assert!(decode::<Line>(&ended.replace("\"kind\":\"ended\",", "")).is_err());
        assert!(decode::<Line>(&ended.replace("ended", "skipped")).is_err());
        assert!(decode::<Line>("{\"kind\":\"ended\",\"at_ms\":1}").is_err());
    }

    #[test]
    fn journal_files_are_named_by_their_number() {
        assert_eq!(file_name(1), "0000000001.jsonl");
        assert_eq!(file_name(9_999_999_999), "9999999999.jsonl");
        assert_eq!(number_of("0000000001.jsonl"), Some(1));
        assert_eq!(number_of(&file_name(123_456)), Some(123_456));
        // Names sort the way their numbers do.
        assert!(file_name(9) < file_name(10) && file_name(99_999) < file_name(100_000));
        for other in [
            "0000000001.json",
            "0000000001.jsonl.new",
            "1.jsonl",
            "00000000001.jsonl",
            "000000000a.jsonl",
            "+000000001.jsonl",
            "2027-01-11.jsonl",
            ".jsonl",
            "",
        ] {
            assert_eq!(number_of(other), None, "{other}");
        }
    }
}
