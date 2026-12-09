//! The engine's command line. One command for now: render a stretch of a day into a file,
//! to hear and check a log without a sound card. Playing to a sound card comes with the
//! engine's real-time loop.

use std::{
    fmt,
    io::{self, Write},
    path::{Path, PathBuf},
};

use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use tinbox_contract::box_v1;

use crate::{
    CONTROL_PROTOCOL_VERSION, ENGINE_VERSION,
    log::{Clip, Edition, Log},
    player::{Event, Player, Settings},
    render::{RenderError, render_to_wav},
    source::DiskLibrary,
    timing::{FrameTime, SAMPLE_RATE},
};

pub const USAGE: &str = "\
tinbox-engine version
tinbox-engine render --log <day log .json> --media <folder> --out <file.wav>
                     [--from <instant, RFC 3339>] [--seconds <n>]
                     [--editions <feed editions .json>] [--filler <clips .json>]

render plays a stretch of a day log into a WAV file, as fast as the machine goes.
  --media     files named by their SHA-256, under the first two characters of that name
  --from      where to start; without it, where the log starts
  --seconds   how long; without it, one hour
  --editions  a JSON list of the newest bulletin of each feed
  --filler    a JSON list of clips for the emergency list";

/// Why a command did not run.
#[derive(Debug)]
pub enum CliError {
    /// The command line makes no sense; the message says what is wrong.
    Usage(String),
    /// A file could not be read.
    Read {
        path: PathBuf,
        error: io::Error,
    },
    /// A file is not what the contract says it is.
    Parse {
        path: PathBuf,
        error: serde_json::Error,
    },
    Render(RenderError),
    /// The report could not be written.
    Report(io::Error),
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Usage(what) => write!(f, "{what}\n\n{USAGE}"),
            Self::Read { path, error } => write!(f, "cannot read {}: {error}", path.display()),
            Self::Parse { path, error } => write!(f, "{} is not valid: {error}", path.display()),
            Self::Render(e) => e.fmt(f),
            Self::Report(e) => write!(f, "cannot write the report: {e}"),
        }
    }
}

impl std::error::Error for CliError {}

impl From<RenderError> for CliError {
    fn from(e: RenderError) -> Self {
        Self::Render(e)
    }
}

/// Runs one command. `args` are the words after the program's name; the report goes to `out`.
pub fn run(args: impl IntoIterator<Item = String>, out: &mut dyn Write) -> Result<(), CliError> {
    let mut args = args.into_iter();
    match args.next().as_deref() {
        None | Some("version" | "--version") => writeln!(
            out,
            "tinbox-engine {ENGINE_VERSION} (control protocol {CONTROL_PROTOCOL_VERSION})"
        )
        .map_err(CliError::Report),
        Some("help" | "--help") => writeln!(out, "{USAGE}").map_err(CliError::Report),
        Some("render") => render(&Flags::parse(args)?, out),
        Some(other) => Err(CliError::Usage(format!("unknown command: {other}"))),
    }
}

/// `--name value` pairs.
struct Flags(Vec<(String, String)>);

impl Flags {
    const KNOWN: [&str; 7] = [
        "log", "media", "out", "from", "seconds", "editions", "filler",
    ];

    fn parse(mut args: impl Iterator<Item = String>) -> Result<Self, CliError> {
        let mut flags = Vec::new();
        while let Some(word) = args.next() {
            let name = word
                .strip_prefix("--")
                .filter(|name| Self::KNOWN.contains(name))
                .ok_or_else(|| CliError::Usage(format!("unknown option: {word}")))?;
            let value = args
                .next()
                .ok_or_else(|| CliError::Usage(format!("{word} needs a value")))?;
            flags.push((name.to_owned(), value));
        }
        Ok(Self(flags))
    }

    /// The last value given for a flag.
    fn get(&self, name: &str) -> Option<&str> {
        self.0
            .iter()
            .rev()
            .find(|(flag, _)| flag == name)
            .map(|(_, value)| value.as_str())
    }

    fn need(&self, name: &str) -> Result<&str, CliError> {
        self.get(name)
            .ok_or_else(|| CliError::Usage(format!("--{name} is missing")))
    }
}

fn read<T: DeserializeOwned>(path: &str) -> Result<T, CliError> {
    let path = Path::new(path);
    let text = std::fs::read_to_string(path).map_err(|error| CliError::Read {
        path: path.to_owned(),
        error,
    })?;
    serde_json::from_str(&text).map_err(|error| CliError::Parse {
        path: path.to_owned(),
        error,
    })
}

fn render(flags: &Flags, out: &mut dyn Write) -> Result<(), CliError> {
    let log = Log::from(&read::<box_v1::DayLog>(flags.need("log")?)?);
    let mut library = DiskLibrary::new(flags.need("media")?);
    let wav = Path::new(flags.need("out")?);
    if let Some(path) = flags.get("editions") {
        let editions: Vec<box_v1::FeedEdition> = read(path)?;
        library.set_editions(editions.iter().map(Edition::from));
    }
    if let Some(path) = flags.get("filler") {
        let filler: Vec<box_v1::Clip> = read(path)?;
        library.set_filler(filler.iter().map(Clip::from).collect());
    }
    let from = match flags.get("from") {
        None => log.starts_at,
        Some(text) => DateTime::parse_from_rfc3339(text)
            .map(|at| FrameTime::from(at.with_timezone(&Utc)))
            .map_err(|e| CliError::Usage(format!("--from {text} is not an instant: {e}")))?,
    };
    let seconds = match flags.get("seconds") {
        None => 3_600,
        Some(text) => text
            .parse::<u64>()
            .ok()
            .filter(|seconds| *seconds > 0)
            .ok_or_else(|| {
                CliError::Usage(format!("--seconds {text} is not a number of seconds"))
            })?,
    };

    let mut player = Player::new(library, Settings::default());
    player.load(&[&log], from);
    let mut report = Ok(());
    let mut counts = Counts::default();
    let frames = seconds.saturating_mul(u64::from(SAMPLE_RATE));
    render_to_wav(&mut player, from, frames, wav, |event| {
        counts.add(&event);
        if report.is_ok() {
            report = writeln!(out, "{event}");
        }
    })?;
    report
        .and_then(|()| {
            writeln!(
                out,
                "{seconds} s of {} from {from:?} in {}: {counts}",
                log.date,
                wav.display()
            )
        })
        .map_err(CliError::Report)
}

/// What a render came to.
#[derive(Debug, Default)]
struct Counts {
    started: u64,
    failed: u64,
    skipped: u64,
    silences: u64,
}

impl Counts {
    const fn add(&mut self, event: &Event) {
        match event {
            Event::Started { .. } => self.started += 1,
            Event::Failed { .. } => self.failed += 1,
            Event::Skipped { .. } => self.skipped += 1,
            Event::Silence { .. } => self.silences += 1,
            Event::Ended { .. } => {}
        }
    }
}

impl fmt::Display for Counts {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} started, {} failed, {} skipped, {} times silent",
            self.started, self.failed, self.skipped, self.silences
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_words(words: &[&str]) -> (Result<(), CliError>, String) {
        let mut out = Vec::new();
        let result = run(words.iter().map(|word| (*word).to_owned()), &mut out);
        (result, String::from_utf8(out).unwrap())
    }

    #[test]
    fn without_a_command_the_version_is_printed() {
        for words in [&[][..], &["version"], &["--version"]] {
            let (result, out) = run_words(words);
            assert!(result.is_ok());
            assert!(out.starts_with("tinbox-engine "), "{out}");
            assert!(out.contains("control protocol 1"));
        }
        let (result, out) = run_words(&["help"]);
        assert!(result.is_ok());
        assert!(out.contains("render --log"));
    }

    #[test]
    fn a_command_line_that_makes_no_sense_says_what_is_wrong() {
        for (words, said) in [
            (&["play"][..], "unknown command: play"),
            (&["render", "--loud", "1"], "unknown option: --loud"),
            (&["render", "log"], "unknown option: log"),
            (&["render", "--log"], "--log needs a value"),
            (&["render"], "--log is missing"),
        ] {
            let (result, out) = run_words(words);
            let Err(CliError::Usage(what)) = &result else {
                panic!("{words:?} was not refused");
            };
            assert_eq!(what, said);
            assert!(
                result
                    .unwrap_err()
                    .to_string()
                    .contains("tinbox-engine render")
            );
            assert!(out.is_empty());
        }
    }

    #[test]
    fn a_file_that_is_not_there_or_not_a_day_log_is_named() {
        let (result, _) = run_words(&["render", "--log", "/nowhere/day.json"]);
        assert!(matches!(&result, Err(CliError::Read { path, .. }) if path.ends_with("day.json")));
        assert!(
            result
                .unwrap_err()
                .to_string()
                .starts_with("cannot read /nowhere/day.json")
        );

        let path = std::env::temp_dir().join(format!("tinbox-cli-{}.json", std::process::id()));
        std::fs::write(&path, r#"{"stationId": "stn_1"}"#).unwrap();
        let (result, _) = run_words(&["render", "--log", path.to_str().unwrap()]);
        assert!(matches!(result, Err(CliError::Parse { .. })));
        std::fs::remove_file(&path).unwrap();
    }
}
