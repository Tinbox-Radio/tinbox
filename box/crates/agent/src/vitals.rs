//! How the box itself is doing: room on the disk its audio is on, memory, heat, load, how
//! long the machine has been up, whether the sound card it plays out of is there, and how
//! much of the audio it is to play it has ([`AudioCount`], told by the sync).
//!
//! The box measures and never judges: what is too full or too hot is the cloud's to say,
//! so a limit can change without touching a box. A [`Machine`] takes one look
//! ([`Vitals`]); [`Health`] decides which of the numbers are worth sending. A number goes
//! up when it has changed enough to matter, and every five minutes while it has not, so
//! the newest one the cloud holds is how things stand, and a box that says nothing for a
//! quarter of an hour is a box whose numbers nobody should believe.
//!
//! Nothing here keeps more than one number per metric.

use std::{
    fmt, fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};

use crate::{store::Media, systems::SystemProgress};
use tinbox_contract::box_v1::BoxMetric;
use tokio::{sync::watch, time::Instant};

/// The machine is looked at this often.
pub const LOOK_EVERY: Duration = Duration::from_mins(1);

/// A number that has not changed is sent again after this long.
pub const SAY_AGAIN_AFTER: Duration = Duration::from_mins(5);

/// How much of the audio is here goes up at most this often while it moves: a person
/// watching a new box fill sees it move, and a thousand files make no thousand readings.
pub const AUDIO_EVERY: Duration = Duration::from_secs(10);

/// How many files the box is to hold for what it plays, how many of them it is still to
/// fetch, and how many whole days its disk has room for, as the sync last worked it out.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AudioCount {
    pub wanted: u32,
    pub missing: u32,
    pub days: u32,
}

/// No file read here is longer than this; `/proc/meminfo` is under two kilobytes.
const MOST_BYTES: u64 = 64 * 1024;

/// As many sensors are asked; a mini PC has under ten.
const MOST_SENSORS: usize = 64;

const MIB: f64 = 1024.0 * 1024.0;

/// One look at the machine. `None`: this machine does not say (no sensor, not Linux).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Vitals {
    /// What a program that is not root may still write where the audio is kept.
    pub disk_free_bytes: Option<u64>,
    pub disk_total_bytes: Option<u64>,
    /// What programs can still get without swapping.
    pub memory_available_bytes: Option<u64>,
    pub memory_total_bytes: Option<u64>,
    /// The hottest sensor, in degrees Celsius.
    pub temperature_c: Option<f64>,
    /// The load average over the last minute.
    pub load_1m: Option<f64>,
    /// Seconds since the machine started.
    pub uptime_s: Option<f64>,
    /// How many sound cards on USB the kernel has: the only kind a box plays out of.
    pub usb_sound_cards: Option<u32>,
}

/// A count of bytes as a reading's value. A disk would have to hold eight million
/// terabytes before a byte got lost here.
#[allow(
    clippy::cast_precision_loss,
    reason = "sizes of disks and memory are far below 2^53 bytes"
)]
const fn bytes(count: u64) -> f64 {
    count as f64
}

impl Vitals {
    /// Every number there is, under its name in the contract.
    #[must_use]
    pub fn readings(&self) -> Vec<(BoxMetric, f64)> {
        [
            (BoxMetric::DiskFreeBytes, self.disk_free_bytes.map(bytes)),
            (BoxMetric::DiskTotalBytes, self.disk_total_bytes.map(bytes)),
            (
                BoxMetric::MemoryAvailableBytes,
                self.memory_available_bytes.map(bytes),
            ),
            (
                BoxMetric::MemoryTotalBytes,
                self.memory_total_bytes.map(bytes),
            ),
            (BoxMetric::TemperatureC, self.temperature_c),
            (BoxMetric::Load1m, self.load_1m),
            (BoxMetric::UptimeS, self.uptime_s),
            (
                BoxMetric::UsbSoundCards,
                self.usb_sound_cards.map(f64::from),
            ),
        ]
        .into_iter()
        .filter_map(|(metric, value)| Some((metric, value.filter(|value| value.is_finite())?)))
        .collect()
    }
}

/// Something that can be looked at for its vitals.
pub trait Machine {
    fn look(&mut self) -> Vitals;
}

/// How far a number must move before it is worth sending ahead of its turn.
fn step_of(metric: BoxMetric) -> f64 {
    match metric {
        BoxMetric::DiskFreeBytes | BoxMetric::MemoryAvailableBytes => 64.0 * MIB,
        // The size of a disk or of memory does not move, so any change is news; a load
        // that moved by one is one more program waiting for its turn; a sound card that
        // went or came back is the difference between being heard and not; any file of the
        // audio more or less is news (how often it goes up is `AUDIO_EVERY`'s).
        BoxMetric::DiskTotalBytes
        | BoxMetric::MemoryTotalBytes
        | BoxMetric::Load1m
        | BoxMetric::UsbSoundCards
        | BoxMetric::AudioFilesMissing
        | BoxMetric::AudioFilesWanted
        | BoxMetric::AudioDaysFit
        | BoxMetric::SystemStep
        | BoxMetric::SystemBytes
        | BoxMetric::SystemBytesHere => 1.0,
        BoxMetric::TemperatureC => 3.0,
        // Always moves, and says nothing new by it.
        BoxMetric::UptimeS => f64::INFINITY,
    }
}

/// The box's own numbers, and which of them the cloud was told.
pub struct Health {
    machine: Box<dyn Machine>,
    /// What was last sent of each metric, and when. One entry a metric at most.
    told: Vec<(BoxMetric, f64, Instant)>,
    /// The next look; `None` before the first.
    next: Option<Instant>,
    /// How much of the audio is here, as the sync tells it; `None` when nobody tells.
    audio: Option<watch::Receiver<Option<AudioCount>>>,
    /// Where the box is with a new system, as the sync tells it, and where its bundles are.
    system: Option<(watch::Receiver<Option<SystemProgress>>, Media)>,
}

impl fmt::Debug for Health {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Health")
            .field("told", &self.told)
            .field("next", &self.next)
            .finish_non_exhaustive()
    }
}

impl Health {
    #[must_use]
    pub fn new(machine: Box<dyn Machine>) -> Self {
        Self {
            machine,
            told: Vec::new(),
            next: None,
            audio: None,
            system: None,
        }
    }

    /// From now on, where the box is with a new system is reported too, as `system` tells
    /// it; how much of its bundle is here is looked up in `bundles` each time.
    #[must_use]
    pub fn with_system(
        mut self,
        system: watch::Receiver<Option<SystemProgress>>,
        bundles: Media,
    ) -> Self {
        self.system = Some((system, bundles));
        self
    }

    /// From now on, how much of the audio is here is reported too, as `audio` tells it.
    #[must_use]
    pub fn with_audio(mut self, audio: watch::Receiver<Option<AudioCount>>) -> Self {
        self.audio = Some(audio);
        self
    }

    /// Looks at the machine when it is time, and gives the numbers worth sending: those
    /// never sent, those that moved, those that are due again. Empty in between. How much
    /// of the audio is here is looked at every time, and goes when it moved and
    /// [`AUDIO_EVERY`] passed, or at once when nothing is missing any more. What was given
    /// counts as sent only once [`Health::sent`] says so.
    pub fn due(&mut self, now: Instant) -> Vec<(BoxMetric, f64)> {
        let last = |metric: BoxMetric| {
            self.told
                .iter()
                .find(|(told, _, _)| *told == metric)
                .map(|(_, value, at)| (*value, now.saturating_duration_since(*at)))
        };
        let mut due = Vec::new();
        if self.next.is_none_or(|next| now >= next) {
            self.next = Some(now + LOOK_EVERY);
            due = self.machine.look().readings();
            due.retain(|(metric, value)| {
                last(*metric).is_none_or(|(last, since)| {
                    (value - last).abs() >= step_of(*metric) || since >= SAY_AGAIN_AFTER
                })
            });
        }
        if let Some(count) = self.audio.as_ref().and_then(|audio| *audio.borrow()) {
            for (metric, value) in [
                (BoxMetric::AudioFilesWanted, count.wanted),
                (BoxMetric::AudioFilesMissing, count.missing),
                (BoxMetric::AudioDaysFit, count.days),
            ] {
                let value = f64::from(value);
                let worth = last(metric).is_none_or(|(last, since)| {
                    let moved = (value - last).abs() >= step_of(metric);
                    (moved && (since >= AUDIO_EVERY || value == 0.0)) || since >= SAY_AGAIN_AFTER
                });
                if worth {
                    due.push((metric, value));
                }
            }
        }
        if let Some((system, bundles)) = &self.system
            && let Some(progress) = system.borrow().clone()
        {
            let step = progress.step.number();
            // A new step goes at once; it is a person's to see.
            let step_moved = last(BoxMetric::SystemStep)
                .is_none_or(|(last, since)| (step - last).abs() >= 1.0 || since >= SAY_AGAIN_AFTER);
            if step_moved {
                due.push((BoxMetric::SystemStep, step));
            }
            if let Some((sha256, size)) = &progress.bundle {
                #[allow(
                    clippy::cast_precision_loss,
                    reason = "a bundle is far under 2^53 bytes"
                )]
                let (here, size) = (bundles.bytes_here(sha256) as f64, *size as f64);
                for (metric, value) in [
                    (BoxMetric::SystemBytes, size),
                    (BoxMetric::SystemBytesHere, here),
                ] {
                    let worth = step_moved
                        || last(metric).is_none_or(|(last, since)| {
                            let moved = (value - last).abs() >= step_of(metric);
                            (moved && (since >= AUDIO_EVERY || (value - size).abs() < 1.0))
                                || since >= SAY_AGAIN_AFTER
                        });
                    if worth {
                        due.push((metric, value));
                    }
                }
            }
        }
        due
    }

    /// These numbers are on their way (in the outbox): they need not be sent again until
    /// they move or their time comes.
    pub fn sent(&mut self, readings: &[(BoxMetric, f64)], now: Instant) {
        for (metric, value) in readings {
            match self.told.iter_mut().find(|(told, _, _)| told == metric) {
                Some(entry) => *entry = (*metric, *value, now),
                None => self.told.push((*metric, *value, now)),
            }
        }
    }

    /// The look that could not be kept is taken again at the next step, not in a minute.
    pub const fn look_again(&mut self) {
        self.next = None;
    }
}

/// A Linux machine, read from `/proc` and `/sys`.
#[derive(Debug, Clone)]
pub struct LinuxMachine {
    /// Where `proc` and `sys` are: `/`, or a folder made up for a test.
    root: PathBuf,
    /// The folder the audio is in: its file system is the disk that counts.
    media: PathBuf,
}

impl LinuxMachine {
    pub fn new(media: impl Into<PathBuf>) -> Self {
        Self::under("/", media)
    }

    /// A machine whose `proc` and `sys` are under `root`.
    pub fn under(root: impl Into<PathBuf>, media: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            media: media.into(),
        }
    }
}

/// The start of a small file as text; `None` when it is not there or not text.
fn read_small(path: &Path) -> Option<String> {
    let mut text = String::new();
    fs::File::open(path)
        .ok()?
        .take(MOST_BYTES)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

/// A line of `/proc/meminfo` in bytes: `MemAvailable:    9817316 kB`.
fn meminfo(text: &str, name: &str) -> Option<u64> {
    text.lines().find_map(|line| {
        let mut words = line
            .strip_prefix(name)?
            .strip_prefix(':')?
            .split_whitespace();
        let count: u64 = words.next()?.parse().ok()?;
        match words.next() {
            Some("kB") => count.checked_mul(1024),
            None => Some(count),
            Some(_) => None,
        }
    })
}

/// The first number of a line: `/proc/loadavg` and `/proc/uptime` both start with theirs.
fn first_number(text: &str) -> Option<f64> {
    text.split_whitespace()
        .next()?
        .parse()
        .ok()
        .filter(|number: &f64| number.is_finite() && *number >= 0.0)
}

/// A sensor's `temp` file, thousandths of a degree, when it is a temperature a machine can
/// have: a sensor that is not wired up says 0, or something below freezing.
fn degrees(text: &str) -> Option<f64> {
    let thousandths: i32 = text.trim().parse().ok()?;
    (1000..150_000)
        .contains(&thousandths)
        .then(|| f64::from(thousandths) / 1000.0)
}

/// The hottest of the machine's thermal zones.
fn hottest(zones: &Path) -> Option<f64> {
    fs::read_dir(zones)
        .ok()?
        .filter_map(Result::ok)
        .filter(|zone| {
            zone.file_name()
                .to_str()
                .is_some_and(|name| name.starts_with("thermal_zone"))
        })
        .take(MOST_SENSORS)
        .filter_map(|zone| degrees(&read_small(&zone.path().join("temp"))?))
        .reduce(f64::max)
}

/// The kernel's driver for a sound card on USB, as its list of cards names it.
const USB_SOUND_DRIVER: &str = "USB-Audio";

/// How many of the cards in the kernel's list (`/proc/asound/cards`) are on USB. A card is
/// two lines, and the first names its driver after its number and its id:
/// ` 1 [USB            ]: USB-Audio - Scarlett 2i2 USB`. The second is the card's long
/// name, which may say anything.
fn usb_cards(list: &str) -> u32 {
    let on_usb = list
        .lines()
        .filter(|line| {
            line.split_once("]: ")
                .filter(|(number, _)| !number.starts_with("   "))
                .and_then(|(_, named)| named.split_once(" - "))
                .is_some_and(|(driver, _)| driver == USB_SOUND_DRIVER)
        })
        .count();
    u32::try_from(on_usb).unwrap_or(u32::MAX)
}

/// The sound cards on USB of the machine whose `/proc` this is. A kernel that has found no
/// sound card of any kind keeps no list at all, which says as much as an empty one; a
/// list that is there and cannot be read says nothing, and neither does a machine without
/// a `/proc`.
fn usb_sound_cards(proc: &Path) -> Option<u32> {
    let list = proc.join("asound/cards");
    if let Some(text) = read_small(&list) {
        return Some(usb_cards(&text));
    }
    (proc.is_dir() && matches!(list.try_exists(), Ok(false))).then_some(0)
}

/// Room on the file system a folder is on: what is free to a program that is not root, and
/// its size.
#[cfg(unix)]
fn room(folder: &Path) -> Option<(u64, u64)> {
    let stat = rustix::fs::statvfs(folder).ok()?;
    Some((
        stat.f_bavail.saturating_mul(stat.f_frsize),
        stat.f_blocks.saturating_mul(stat.f_frsize),
    ))
}

#[cfg(not(unix))]
fn room(_folder: &Path) -> Option<(u64, u64)> {
    None
}

impl Machine for LinuxMachine {
    fn look(&mut self) -> Vitals {
        let proc = self.root.join("proc");
        let memory = read_small(&proc.join("meminfo"));
        let memory = memory.as_deref();
        let disk = room(&self.media);
        Vitals {
            disk_free_bytes: disk.map(|(free, _)| free),
            disk_total_bytes: disk.map(|(_, total)| total),
            memory_available_bytes: memory.and_then(|text| meminfo(text, "MemAvailable")),
            memory_total_bytes: memory.and_then(|text| meminfo(text, "MemTotal")),
            temperature_c: hottest(&self.root.join("sys/class/thermal")),
            load_1m: read_small(&proc.join("loadavg")).and_then(|text| first_number(&text)),
            uptime_s: read_small(&proc.join("uptime")).and_then(|text| first_number(&text)),
            usb_sound_cards: usb_sound_cards(&proc),
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        clippy::float_cmp,
        reason = "tests report problems by panicking, and compare numbers they wrote themselves"
    )]

    use std::{cell::RefCell, collections::VecDeque, rc::Rc};

    use tinbox_testkit::Scratch;

    use super::*;

    /// A machine that says what a test tells it to, one look after the other; the last
    /// look stands when the script runs out.
    #[derive(Debug, Clone, Default)]
    pub struct Scripted {
        pub looks: Rc<RefCell<VecDeque<Vitals>>>,
        last: Vitals,
    }

    impl Scripted {
        pub fn says(looks: impl IntoIterator<Item = Vitals>) -> Self {
            Self {
                looks: Rc::new(RefCell::new(looks.into_iter().collect())),
                last: Vitals::default(),
            }
        }
    }

    impl Machine for Scripted {
        fn look(&mut self) -> Vitals {
            if let Some(next) = self.looks.borrow_mut().pop_front() {
                self.last = next;
            }
            self.last
        }
    }

    pub const GIB: u64 = 1024 * 1024 * 1024;

    /// A box that is well.
    pub fn well() -> Vitals {
        Vitals {
            disk_free_bytes: Some(120 * GIB),
            disk_total_bytes: Some(238 * GIB),
            memory_available_bytes: Some(6 * GIB),
            memory_total_bytes: Some(8 * GIB),
            temperature_c: Some(52.0),
            load_1m: Some(0.4),
            uptime_s: Some(3600.0),
            usb_sound_cards: Some(1),
        }
    }

    fn names(readings: &[(BoxMetric, f64)]) -> Vec<String> {
        readings
            .iter()
            .map(|(metric, _)| metric.to_string())
            .collect()
    }

    const MEMINFO: &str = "MemTotal:       16303884 kB\n\
                           MemFree:          812340 kB\n\
                           MemAvailable:    9817316 kB\n\
                           Buffers:          412004 kB\n\
                           HugePages_Total:       0\n";

    #[test]
    fn memory_is_read_in_bytes_from_the_lines_that_name_it() {
        assert_eq!(meminfo(MEMINFO, "MemTotal"), Some(16_303_884 * 1024));
        assert_eq!(meminfo(MEMINFO, "MemAvailable"), Some(9_817_316 * 1024));
        // A count without a unit is a count.
        assert_eq!(meminfo(MEMINFO, "HugePages_Total"), Some(0));
        // "Mem" is not a line, and neither is a line that only starts like one.
        assert_eq!(meminfo(MEMINFO, "Mem"), None);
        assert_eq!(meminfo(MEMINFO, "SwapTotal"), None);
        assert_eq!(meminfo("MemTotal: lots kB\n", "MemTotal"), None);
        assert_eq!(meminfo("MemTotal: 12 pages\n", "MemTotal"), None);
        assert_eq!(
            meminfo(&format!("MemTotal: {} kB\n", u64::MAX), "MemTotal"),
            None
        );
    }

    #[test]
    fn load_and_uptime_are_the_first_number_of_their_line() {
        assert_eq!(first_number("0.52 0.58 0.59 1/389 12345\n"), Some(0.52));
        assert_eq!(first_number("350735.47 234388.90\n"), Some(350_735.47));
        for not_one in ["", "\n", "up", "-1.0 2", "NaN", "inf"] {
            assert_eq!(first_number(not_one), None, "{not_one:?}");
        }
    }

    #[test]
    fn a_sensor_is_believed_when_it_reads_like_a_machine() {
        assert_eq!(degrees("47000\n"), Some(47.0));
        assert_eq!(degrees("61500"), Some(61.5));
        // Not wired up, below freezing, or on fire.
        for not_one in ["0", "-273150", "999", "150000", "warm", ""] {
            assert_eq!(degrees(not_one), None, "{not_one:?}");
        }
    }

    /// What a kernel says of a PC's own sound and a card on USB, as a virtual machine's did.
    const CARDS: &str = " 0 [Intel          ]: HDA-Intel - HDA Intel\n\
                         \x20                     HDA Intel at 0x81080000 irq 33\n\
                         \x201 [Audio          ]: USB-Audio - QEMU USB Audio\n\
                         \x20                     QEMU QEMU USB Audio at usb-0000:00:04.0-2, full speed\n";

    #[test]
    fn the_sound_cards_on_usb_are_counted_by_the_driver_the_kernel_names() {
        assert_eq!(usb_cards(CARDS), 1);
        // The PC's own sound alone, and a kernel that has found no card at all.
        assert_eq!(
            usb_cards(
                CARDS
                    .split_inclusive('\n')
                    .take(2)
                    .collect::<String>()
                    .as_str()
            ),
            0
        );
        assert_eq!(usb_cards("--- no soundcards ---\n"), 0);
        assert_eq!(usb_cards(""), 0);
        let two = format!(
            "{CARDS}\x202 [USB            ]: USB-Audio - Scarlett 2i2 USB\n\
             \x20                     Focusrite Scarlett 2i2 USB at usb-0000:00:14.0-1, high speed\n"
        );
        assert_eq!(usb_cards(&two), 2);
        // A card is counted by its driver, never by a name that happens to say the word.
        let named = " 0 [Intel          ]: HDA-Intel - USB-Audio\n\
                     \x20                     USB-Audio - like, at 0x81080000 irq 33\n\
                     \x20                     7 [x]: USB-Audio - not a card's own line\n";
        assert_eq!(usb_cards(named), 0);
    }

    /// A made-up `/proc` and `/sys` under a scratch folder.
    fn machine(scratch: &Scratch, zones: &[(&str, &str)]) -> LinuxMachine {
        let proc = scratch.join("proc");
        fs::create_dir_all(&proc).unwrap();
        fs::write(proc.join("meminfo"), MEMINFO).unwrap();
        fs::write(proc.join("loadavg"), "1.25 0.80 0.61 2/412 9001\n").unwrap();
        fs::write(proc.join("uptime"), "86461.07 340112.51\n").unwrap();
        let thermal = scratch.join("sys/class/thermal");
        fs::create_dir_all(&thermal).unwrap();
        for (name, temp) in zones {
            fs::create_dir_all(thermal.join(name)).unwrap();
            fs::write(thermal.join(name).join("temp"), temp).unwrap();
        }
        LinuxMachine::under(scratch.path(), scratch.path())
    }

    #[test]
    fn a_linux_machine_is_read_from_proc_and_sys() {
        let scratch = Scratch::new("agent-vitals-linux").unwrap();
        let zones = [
            ("thermal_zone0", "27800\n"),
            ("thermal_zone1", "58000\n"),
            ("thermal_zone2", "0\n"),
            // A fan, not a sensor.
            ("cooling_device0", "99000\n"),
        ];
        let seen = machine(&scratch, &zones).look();
        assert_eq!(seen.memory_total_bytes, Some(16_303_884 * 1024));
        assert_eq!(seen.memory_available_bytes, Some(9_817_316 * 1024));
        assert_eq!(seen.temperature_c, Some(58.0));
        assert_eq!(seen.load_1m, Some(1.25));
        assert_eq!(seen.uptime_s, Some(86_461.07));
        // A kernel that found no sound card at all has no list of them: none is the answer.
        assert_eq!(seen.usb_sound_cards, Some(0));
        let sound = scratch.join("proc/asound");
        fs::create_dir_all(&sound).unwrap();
        fs::write(sound.join("cards"), CARDS).unwrap();
        assert_eq!(machine(&scratch, &zones).look().usb_sound_cards, Some(1));
        // A list that cannot be read is not "no card".
        fs::write(sound.join("cards"), [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(machine(&scratch, &zones).look().usb_sound_cards, None);
        // The disk is the real one under the scratch folder: it has a size and room on it.
        let (free, total) = (
            seen.disk_free_bytes.unwrap(),
            seen.disk_total_bytes.unwrap(),
        );
        assert!(total > 0 && free <= total, "{free} of {total}");
    }

    #[test]
    fn what_a_machine_does_not_say_is_left_out_not_made_up() {
        let scratch = Scratch::new("agent-vitals-bare").unwrap();
        let mut bare = LinuxMachine::under(scratch.join("nowhere"), scratch.join("no-media"));
        assert_eq!(bare.look(), Vitals::default());
        assert!(bare.look().readings().is_empty());

        let no_sensor = machine(&scratch, &[]).look();
        assert_eq!(no_sensor.temperature_c, None);
        assert_eq!(
            names(&no_sensor.readings()),
            [
                "disk_free_bytes",
                "disk_total_bytes",
                "memory_available_bytes",
                "memory_total_bytes",
                "load_1m",
                "uptime_s",
                "usb_sound_cards"
            ]
        );
    }

    #[test]
    fn a_file_that_is_not_text_or_far_too_long_is_not_read_to_its_end() {
        let scratch = Scratch::new("agent-vitals-long").unwrap();
        let long = scratch.join("long");
        fs::write(&long, "7 ".repeat(100_000)).unwrap();
        assert_eq!(read_small(&long).unwrap().len(), 64 * 1024);
        let binary = scratch.join("binary");
        fs::write(&binary, [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(read_small(&binary), None);
    }

    #[test]
    fn every_number_has_its_name_in_the_contract_and_only_real_numbers_go() {
        assert_eq!(
            names(&well().readings()),
            [
                "disk_free_bytes",
                "disk_total_bytes",
                "memory_available_bytes",
                "memory_total_bytes",
                "temperature_c",
                "load_1m",
                "uptime_s",
                "usb_sound_cards"
            ]
        );
        let odd = Vitals {
            temperature_c: Some(f64::NAN),
            load_1m: Some(f64::INFINITY),
            ..well()
        };
        assert_eq!(odd.readings().len(), 6);
    }

    fn health(looks: impl IntoIterator<Item = Vitals>) -> Health {
        Health::new(Box::new(Scripted::says(looks)))
    }

    /// Takes what is due and says it went.
    fn told(health: &mut Health, now: Instant) -> Vec<String> {
        let due = health.due(now);
        health.sent(&due, now);
        names(&due)
    }

    #[tokio::test(start_paused = true)]
    async fn the_first_look_tells_everything_and_the_next_is_a_minute_on() {
        let mut health = health([well()]);
        let start = Instant::now();
        assert_eq!(told(&mut health, start).len(), 8);
        assert!(told(&mut health, start + Duration::from_secs(59)).is_empty());
        // A minute on nothing has moved: nothing to tell.
        assert!(told(&mut health, start + LOOK_EVERY).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn how_much_of_the_audio_is_here_goes_up_as_it_moves_at_most_every_ten_seconds() {
        let (tell, audio) = watch::channel(None);
        let mut health = health([well()]).with_audio(audio);
        let start = Instant::now();
        // Before the sync worked it out: only the machine.
        assert_eq!(told(&mut health, start).len(), 8);
        tell.send_replace(Some(AudioCount {
            wanted: 840,
            missing: 840,
            days: 7,
        }));
        let at = |secs| start + Duration::from_secs(secs);
        assert_eq!(
            told(&mut health, at(1)),
            [
                "audio_files_wanted",
                "audio_files_missing",
                "audio_days_fit"
            ]
        );
        tell.send_replace(Some(AudioCount {
            wanted: 840,
            missing: 800,
            days: 7,
        }));
        // It moved, but ten seconds have not passed: it waits, and then goes alone.
        assert!(told(&mut health, at(5)).is_empty());
        assert_eq!(told(&mut health, at(11)), ["audio_files_missing"]);
        // Nothing missing any more goes at once.
        tell.send_replace(Some(AudioCount {
            wanted: 840,
            missing: 0,
            days: 7,
        }));
        assert_eq!(told(&mut health, at(12)), ["audio_files_missing"]);
        // And stands still like any number: told again every five minutes.
        assert!(told(&mut health, at(40)).is_empty());
        let again = told(&mut health, at(12) + SAY_AGAIN_AFTER);
        assert!(
            again.contains(&"audio_files_missing".to_owned()),
            "{again:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_new_system_is_told_step_by_step_and_its_bundle_as_it_comes() {
        use crate::systems::{SystemProgress, SystemStep};
        let scratch = tinbox_testkit::Scratch::new("vitals-system").unwrap();
        let bundles = Media::new(scratch.join("bundles"));
        let sha: tinbox_contract::box_v1::Sha256 = "e".repeat(64).parse().unwrap();
        let (tell, system) = watch::channel(None);
        let mut health = health([well()]).with_system(system, bundles.clone());
        let start = Instant::now();
        let at = |secs| start + Duration::from_secs(secs);
        assert_eq!(told(&mut health, start).len(), 8);
        let fetching = SystemProgress {
            step: SystemStep::Fetching,
            bundle: Some((sha.clone(), 100)),
        };
        tell.send_replace(Some(fetching.clone()));
        assert_eq!(
            told(&mut health, at(1)),
            ["system_step", "system_bytes", "system_bytes_here"]
        );
        let mut partial = bundles.resume(&sha).unwrap();
        partial.write(&[0; 40]).unwrap();
        // Bytes that came wait their ten seconds; then only they go.
        assert!(told(&mut health, at(5)).is_empty());
        let due = health.due(at(11));
        assert_eq!(due, [(BoxMetric::SystemBytesHere, 40.0)]);
        health.sent(&due, at(11));
        partial.write(&[0; 60]).unwrap();
        bundles.commit(partial).unwrap();
        // All of it goes at once; so does every new step.
        assert_eq!(told(&mut health, at(12)), ["system_bytes_here"]);
        tell.send_replace(Some(SystemProgress {
            step: SystemStep::Waiting,
            ..fetching
        }));
        assert_eq!(
            told(&mut health, at(13)),
            ["system_step", "system_bytes", "system_bytes_here"]
        );
        tell.send_replace(Some(SystemProgress {
            step: SystemStep::OnTrial,
            bundle: None,
        }));
        let due = health.due(at(14));
        assert_eq!(due, [(BoxMetric::SystemStep, 4.0)]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_number_that_moved_enough_is_told_at_the_next_look() {
        let hotter = Vitals {
            temperature_c: Some(54.9),
            disk_free_bytes: Some(120 * GIB - 63 * 1024 * 1024),
            ..well()
        };
        let moved = Vitals {
            temperature_c: Some(55.0),
            disk_free_bytes: Some(120 * GIB - 64 * 1024 * 1024),
            load_1m: Some(1.5),
            memory_total_bytes: Some(8 * GIB + 1),
            // An hour later by its own count: that alone is no news.
            uptime_s: Some(7200.0),
            ..well()
        };
        let mut health = health([well(), hotter, moved]);
        let start = Instant::now();
        told(&mut health, start);
        // Just under three degrees, just under 64 MiB.
        assert!(told(&mut health, start + LOOK_EVERY).is_empty());
        assert_eq!(
            told(&mut health, start + 2 * LOOK_EVERY),
            [
                "disk_free_bytes",
                "memory_total_bytes",
                "temperature_c",
                "load_1m"
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_number_that_creeps_is_measured_against_what_was_told_not_against_the_last_look() {
        let at = |celsius: f64| Vitals {
            temperature_c: Some(celsius),
            ..well()
        };
        let mut health = health([at(50.0), at(51.5), at(52.9), at(53.0)]);
        let start = Instant::now();
        told(&mut health, start);
        assert!(told(&mut health, start + LOOK_EVERY).is_empty());
        assert!(told(&mut health, start + 2 * LOOK_EVERY).is_empty());
        assert_eq!(told(&mut health, start + 3 * LOOK_EVERY), ["temperature_c"]);
    }

    #[tokio::test(start_paused = true)]
    async fn what_stands_still_is_told_again_every_five_minutes() {
        let mut health = health([well()]);
        let start = Instant::now();
        told(&mut health, start);
        for minute in 1..5 {
            assert!(
                told(&mut health, start + minute * LOOK_EVERY).is_empty(),
                "minute {minute}"
            );
        }
        assert_eq!(told(&mut health, start + 5 * LOOK_EVERY).len(), 8);
        assert!(told(&mut health, start + 6 * LOOK_EVERY).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn what_could_not_be_kept_is_due_again_at_once() {
        let mut health = health([well()]);
        let start = Instant::now();
        // Looked at, and then the outbox would not take it.
        assert_eq!(health.due(start).len(), 8);
        assert!(health.due(start + Duration::from_secs(5)).is_empty());
        health.look_again();
        assert_eq!(told(&mut health, start + Duration::from_secs(5)).len(), 8);
        assert!(told(&mut health, start + Duration::from_secs(10)).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_sensor_that_appears_later_is_told_when_it_does() {
        let blind = Vitals {
            temperature_c: None,
            ..well()
        };
        let mut health = health([blind, well()]);
        let start = Instant::now();
        assert_eq!(told(&mut health, start).len(), 7);
        assert_eq!(told(&mut health, start + LOOK_EVERY), ["temperature_c"]);
        // One entry a metric, however long it runs.
        for minute in 2..200 {
            told(&mut health, start + minute * LOOK_EVERY);
        }
        assert_eq!(health.told.len(), 8);
    }

    #[tokio::test(start_paused = true)]
    async fn a_sound_card_that_goes_or_comes_back_is_told_at_the_next_look() {
        let cards = |count: u32| Vitals {
            usb_sound_cards: Some(count),
            ..well()
        };
        let mut health = health([cards(1), cards(1), cards(0), cards(0), cards(1)]);
        let start = Instant::now();
        told(&mut health, start);
        assert!(told(&mut health, start + LOOK_EVERY).is_empty());
        assert_eq!(
            told(&mut health, start + 2 * LOOK_EVERY),
            ["usb_sound_cards"]
        );
        assert!(told(&mut health, start + 3 * LOOK_EVERY).is_empty());
        assert_eq!(
            told(&mut health, start + 4 * LOOK_EVERY),
            ["usb_sound_cards"]
        );
    }
}
