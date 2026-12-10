//! The engine's command line: `run` plays the box's state folder to an output in real
//! time, which is what the box does all day; `render` plays a stretch of a day log into a
//! file as fast as the machine goes, to hear and check a log without a sound card.

use std::{
    fmt,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use tinbox_contract::box_v1;
use tinbox_system::Supervisor;

use crate::{
    CONTROL_PROTOCOL_VERSION, ENGINE_VERSION,
    live::{self, Live, Sink},
    log::{Clip, Edition, Log},
    player::{Event, Player, Settings},
    render::{RenderError, render_to_wav},
    source::DiskLibrary,
    timing::{FRAMES_PER_MS, FrameTime, SAMPLE_RATE},
};

pub const USAGE: &str = "\
tinbox-engine version
tinbox-engine run --state <folder> --media <folder> --output <null | command>
                  [--journal <folder>] [--latency-ms <n>] [--buffer-ms <n>] [--seconds <n>]
tinbox-engine render --log <day log .json> --media <folder> --out <file.wav>
                     [--from <instant, RFC 3339>] [--seconds <n>]
                     [--editions <feed editions .json>] [--filler <clips .json>]

run plays what the state folder holds, in real time, and prints what happens.
  --state       days/<date>.json (day logs), editions.json (the newest bulletin of each
                feed) and filler.json (the emergency list); looked at every five seconds
  --media       files named by their SHA-256, under the first two characters of that name
  --output      null (nobody hears it), or a command that plays 32-bit float stereo at
                48 kHz from its standard input, such as
                \"pw-cat --playback --raw --format=f32 --rate=48000 --channels=2 --latency=20ms -\"
  --journal     what goes on air and what leaves it is written here, two lines for each
                clip, for the agent to report; without it nothing is written down
  --latency-ms  from the output taking a frame to the ear; without it 200 for a command
  --buffer-ms   rendered ahead of the output; without it 500
  --seconds     stop after this long; without it, run until stopped
Told to stop (SIGTERM, or SIGINT from a keyboard), it says the clip on air was cut there
and ends. Started by systemd as a service of the kind notify, it says when it has started
and that it is still going, as often as the unit's WatchdogSec asks.

render plays a stretch of a day log into a WAV file, as fast as the machine goes.
  --media     as above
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
    /// The engine could not start or keep its second thread.
    Run(io::Error),
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Usage(what) => write!(f, "{what}\n\n{USAGE}"),
            Self::Read { path, error } => write!(f, "cannot read {}: {error}", path.display()),
            Self::Parse { path, error } => write!(f, "{} is not valid: {error}", path.display()),
            Self::Render(e) => e.fmt(f),
            Self::Report(e) => write!(f, "cannot write the report: {e}"),
            Self::Run(e) => write!(f, "cannot run: {e}"),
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
/// Nothing stops `run` but its own `--seconds`, and nobody is told how it goes: see
/// [`run_watched`].
pub fn run(args: impl IntoIterator<Item = String>, out: &mut dyn Write) -> Result<(), CliError> {
    run_watched(args, out, &AtomicBool::new(false), &Supervisor::none())
}

/// [`run`] as the program itself does it: `run` plays until `stop` is set, which the
/// program does when it is told to end by a signal, and tells `supervisor` (the system
/// that started it, if one did) that it has started, is still going and stops.
pub fn run_watched(
    args: impl IntoIterator<Item = String>,
    out: &mut dyn Write,
    stop: &AtomicBool,
    supervisor: &Supervisor,
) -> Result<(), CliError> {
    let mut args = args.into_iter();
    match args.next().as_deref() {
        None | Some("version" | "--version") => writeln!(
            out,
            "tinbox-engine {ENGINE_VERSION} (control protocol {CONTROL_PROTOCOL_VERSION})"
        )
        .map_err(CliError::Report),
        Some("help" | "--help") => writeln!(out, "{USAGE}").map_err(CliError::Report),
        Some("render") => render(&Flags::parse(args, &RENDER_FLAGS)?, out),
        Some("run") => live::run_watched(&parse_run(args)?, stop, supervisor, out)
            .map(|_| ())
            .map_err(CliError::Run),
        Some(other) => Err(CliError::Usage(format!("unknown command: {other}"))),
    }
}

const RENDER_FLAGS: [&str; 7] = [
    "log", "media", "out", "from", "seconds", "editions", "filler",
];

const RUN_FLAGS: [&str; 7] = [
    "state",
    "media",
    "output",
    "journal",
    "latency-ms",
    "buffer-ms",
    "seconds",
];

/// `--name value` pairs.
struct Flags(Vec<(String, String)>);

impl Flags {
    fn parse(mut args: impl Iterator<Item = String>, known: &[&str]) -> Result<Self, CliError> {
        let mut flags = Vec::new();
        while let Some(word) = args.next() {
            let name = word
                .strip_prefix("--")
                .filter(|name| known.contains(name))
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

    /// A whole number, when the flag is given. `what` names the unit for the complaint.
    fn number(&self, name: &str, what: &str) -> Result<Option<u64>, CliError> {
        self.get(name)
            .map(|text| {
                text.parse::<u64>().map_err(|_| {
                    CliError::Usage(format!("--{name} {text} is not a number of {what}"))
                })
            })
            .transpose()
    }
}

/// What the words after `run` ask for. Also how the box's own unit is held to what the
/// engine takes: a unit that asks for something the engine does not know fails a test,
/// not a start at the station.
pub fn parse_run(args: impl IntoIterator<Item = String>) -> Result<Live, CliError> {
    live(&Flags::parse(args.into_iter(), &RUN_FLAGS)?)
}

/// What `run` was asked for.
fn live(flags: &Flags) -> Result<Live, CliError> {
    let sink = match flags.need("output")? {
        "null" => Sink::Null,
        command if command.trim().is_empty() => {
            return Err(CliError::Usage("--output is empty".to_owned()));
        }
        command => Sink::Command(command.to_owned()),
    };
    let mut live = Live::new(flags.need("state")?, flags.need("media")?, sink);
    live.journal = flags.get("journal").map(PathBuf::from);
    if let Some(ms) = flags.number("latency-ms", "milliseconds")? {
        live.latency = Some(ms.saturating_mul(FRAMES_PER_MS));
    }
    if let Some(ms) = flags.number("buffer-ms", "milliseconds")? {
        live.buffer = usize::try_from(ms.saturating_mul(FRAMES_PER_MS)).unwrap_or(usize::MAX);
    }
    if let Some(seconds) = flags.number("seconds", "seconds")? {
        live.run_for_ns = Some(seconds.saturating_mul(1_000_000_000));
    }
    Ok(live)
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
    let seconds = match flags.number("seconds", "seconds")? {
        None => 3_600,
        Some(0) => {
            return Err(CliError::Usage(
                "--seconds 0 is not a number of seconds".to_owned(),
            ));
        }
        Some(seconds) => seconds,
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
        assert!(out.contains("run --state"));
    }

    fn live_of(words: &[&str]) -> Result<Live, CliError> {
        let words = words.iter().map(|word| (*word).to_owned());
        live(&Flags::parse(words, &RUN_FLAGS)?)
    }

    #[test]
    fn run_is_told_where_everything_is() {
        let live = live_of(&["--state", "/s", "--media", "/m", "--output", "null"]).unwrap();
        assert_eq!(live, Live::new("/s", "/m", Sink::Null));
        assert_eq!(live.buffer, 24_000);
        assert_eq!(live.latency, None);
        assert_eq!(live.run_for_ns, None);
        assert_eq!(live.journal, None);

        let live = live_of(&[
            "--state",
            "/s",
            "--media",
            "/m",
            "--output",
            "pw-cat --playback -",
            "--journal",
            "/j",
            "--latency-ms",
            "150",
            "--buffer-ms",
            "1000",
            "--seconds",
            "30",
        ])
        .unwrap();
        assert_eq!(live.sink, Sink::Command("pw-cat --playback -".to_owned()));
        assert_eq!(live.journal, Some(PathBuf::from("/j")));
        assert_eq!(live.latency, Some(7_200));
        assert_eq!(live.buffer, 48_000);
        assert_eq!(live.run_for_ns, Some(30_000_000_000));
    }

    #[test]
    fn run_refuses_what_it_cannot_make_sense_of() {
        for (words, said) in [
            (
                &["--media", "/m", "--output", "null"][..],
                "--state is missing",
            ),
            (&["--state", "/s", "--media", "/m"], "--output is missing"),
            (
                &["--state", "/s", "--media", "/m", "--output", " "],
                "--output is empty",
            ),
            (
                &[
                    "--state",
                    "/s",
                    "--media",
                    "/m",
                    "--output",
                    "null",
                    "--buffer-ms",
                    "big",
                ],
                "--buffer-ms big is not a number of milliseconds",
            ),
            (&["--log", "day.json"], "unknown option: --log"),
        ] {
            let Err(CliError::Usage(what)) = live_of(words) else {
                panic!("{words:?} was not refused");
            };
            assert_eq!(what, said);
        }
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
