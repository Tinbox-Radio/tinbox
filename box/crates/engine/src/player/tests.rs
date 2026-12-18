//! The player on made-up audio: every start checked to the frame, every level to the bit.

use proptest::prelude::*;

use super::*;
use crate::{
    log::{Bulletin, Start},
    testing::{Shelf, Signal, Tone, clip, entry},
};

/// Where the tests' time starts: any instant will do.
const T0: u64 = 86_400_000;

const fn t(frames: u64) -> FrameTime {
    FrameTime(T0 + frames)
}

/// Small numbers, so a test's arithmetic fits in the head.
const SETTINGS: Settings = Settings {
    cut_fade: 100,
    min_play: 50,
    min_fill: 80,
    fit_slack: 100,
};

fn follow(clip: Clip) -> Entry {
    entry(Start::Follow, clip)
}

fn fixed(at: u64, clip: Clip) -> Entry {
    entry(Start::Fixed(t(at)), clip)
}

fn soft(at: u64, clip: Clip) -> Entry {
    entry(Start::Soft(t(at)), clip)
}

fn reserve(clip: Clip) -> Entry {
    Entry {
        reserve: true,
        ..follow(clip)
    }
}

/// A player, the audio it made and what it said.
struct Rig {
    player: Player<Shelf>,
    at: FrameTime,
    audio: Vec<f32>,
    events: Vec<Event>,
    /// Block sizes, taken in turn: starts must not depend on where a block ends.
    blocks: Vec<usize>,
    turn: usize,
}

impl Rig {
    fn new(shelf: Shelf, entries: Vec<Entry>) -> Self {
        Self::with(shelf, entries, SETTINGS)
    }

    fn with(shelf: Shelf, entries: Vec<Entry>, settings: Settings) -> Self {
        let mut player = Player::new(shelf, settings);
        player.load_entries(entries, t(0), t(0));
        Self {
            player,
            at: t(0),
            audio: Vec::new(),
            events: Vec::new(),
            blocks: vec![1, 7, 64, 480, 1_000, 4_096, 333],
            turn: 0,
        }
    }

    /// Renders up to the frame `until`, counted from the start of the test.
    fn run(&mut self, until: u64) {
        while self.at < t(until) {
            let left = usize::try_from(t(until).since(self.at)).unwrap();
            let frames = self.blocks[self.turn % self.blocks.len()].min(left);
            self.turn += 1;
            let mut block = vec![f32::NAN; frames * CHANNELS];
            self.player.render(self.at, &mut block);
            self.audio.extend_from_slice(&block);
            self.at = self.at.plus(frames as u64);
            while let Some(event) = self.player.pop_event() {
                self.events.push(event);
            }
        }
    }

    /// The engine stops where the rendering is.
    fn stop(&mut self) {
        self.player.stop(self.at);
        while let Some(event) = self.player.pop_event() {
            self.events.push(event);
        }
    }

    /// The left sample of a frame, counted from the start of the test.
    fn left(&self, frame: u64) -> f32 {
        let index = usize::try_from(frame).unwrap() * CHANNELS;
        assert_eq!(self.audio[index].to_bits(), self.audio[index + 1].to_bits());
        self.audio[index]
    }

    fn story(&self) -> Vec<String> {
        self.events.iter().map(brief).collect()
    }
}

/// An event in a few words: the frame, what happened, to what.
fn brief(event: &Event) -> String {
    let frame = |at: &FrameTime| at.0 - T0;
    let part = |what: &Aired| match what.part {
        Part::Clip => "",
        Part::Intro => " intro",
        Part::Bulletin => " bulletin",
        Part::StaleBulletin => " stale",
        Part::Outro => " outro",
        Part::Fallback => " fallback",
        Part::Filler => " filler",
    };
    match event {
        Event::Started { at, what } => {
            format!("{} start {}{}", frame(at), what.item_id, part(what))
        }
        Event::Ended {
            at,
            what,
            played,
            how,
            ..
        } => {
            let how = match how {
                Ending::Complete => "complete",
                Ending::Trimmed => "trimmed",
                Ending::Failed => "failed",
            };
            format!("{} end {} {played} {how}", frame(at), what.item_id)
        }
        Event::Failed { at, what, .. } => format!("{} fail {}", frame(at), what.item_id),
        Event::Skipped { at, entry, why, .. } => {
            let why = match why {
                Skip::Overtaken => "overtaken",
                Skip::NoBulletin => "no_bulletin",
            };
            format!("{} skip {entry} {why}", frame(at))
        }
        Event::Silence { at } => format!("{} silence", frame(at)),
    }
}

fn bits(value: f32) -> u32 {
    value.to_bits()
}

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() < 1e-6
}

#[test]
fn entries_follow_each_other_on_the_frame() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.25, 5_000)),
        follow(shelf.level("b", 0.5, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(9_000);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "5000 end a 5000 complete",
            "5000 start b",
            "8000 end b 3000 complete",
            "8000 silence",
        ]
    );
    assert_eq!(bits(rig.left(0)), bits(0.25));
    assert_eq!(bits(rig.left(4_760)), bits(0.25));
    assert!(close(rig.left(4_761), 0.25 * 239.0 / 240.0));
    assert!(close(rig.left(4_999), 0.25 / 240.0));
    assert_eq!(bits(rig.left(5_000)), bits(0.5));
    assert!(close(rig.left(7_999), 0.5 / 240.0));
    assert_eq!(bits(rig.left(8_000)), bits(0.0));
    assert_eq!(bits(rig.left(8_999)), bits(0.0));
}

#[test]
fn the_next_entry_starts_at_the_segue_point_over_the_tail() {
    let mut shelf = Shelf::new();
    shelf.put("a", Tone::new(Signal::Level(0.25), 5_000));
    let entries = vec![
        follow(clip("a", 0, 4_000, 5_000)),
        follow(shelf.level("b", 0.5, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(8_000);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "4000 end a 4000 complete",
            "4000 start b",
            "7000 end b 3000 complete",
            "7000 silence",
        ]
    );
    assert_eq!(bits(rig.left(3_999)), bits(0.25));
    assert_eq!(bits(rig.left(4_000)), bits(0.75));
    assert_eq!(bits(rig.left(4_760)), bits(0.75));
    assert!(close(rig.left(4_999), 0.5 + 0.25 / 240.0));
    assert_eq!(bits(rig.left(5_000)), bits(0.5));
}

#[test]
fn a_fixed_start_is_on_the_frame_and_what_was_on_air_has_faded() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 100_000)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(14_000);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "10000 end a 10000 trimmed",
            "10000 start news",
            "13000 end news 3000 complete",
            "13000 silence",
        ]
    );
    assert_eq!(bits(rig.left(9_900)), bits(0.5));
    assert!(close(rig.left(9_950), 0.25));
    assert!(close(rig.left(9_999), 0.005));
    assert_eq!(bits(rig.left(10_000)), bits(0.25));
}

#[test]
fn a_fade_of_no_length_cuts_hard() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 100_000)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let settings = Settings {
        cut_fade: 0,
        ..SETTINGS
    };
    let mut rig = Rig::with(shelf, entries, settings);
    rig.run(11_000);
    assert_eq!(bits(rig.left(9_999)), bits(0.5));
    assert_eq!(bits(rig.left(10_000)), bits(0.25));
}

#[test]
fn a_time_signal_that_ends_on_the_fixed_start_is_not_turned_down() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 9_000)),
        follow(shelf.level("pips", 0.25, 1_000)),
        fixed(10_000, shelf.level("news", 0.125, 3_000)),
    ];
    let settings = Settings {
        cut_fade: 2_000,
        ..SETTINGS
    };
    let mut rig = Rig::with(shelf, entries, settings);
    rig.run(11_000);

    assert_eq!(
        rig.story()[..5],
        [
            "0 start a",
            "9000 end a 9000 complete",
            "9000 start pips",
            "10000 end pips 1000 complete",
            "10000 start news",
        ]
    );
    // Both end by the cut, so neither fades towards it.
    assert_eq!(bits(rig.left(8_500)), bits(0.5));
    assert_eq!(bits(rig.left(9_500)), bits(0.25));
    assert_eq!(bits(rig.left(10_000)), bits(0.125));
}

#[test]
fn what_has_not_started_by_a_fixed_start_is_skipped_and_said_so() {
    let mut shelf = Shelf::new();
    let mut reserve = follow(shelf.level("c", 0.5, 8_000));
    reserve.reserve = true;
    let entries = vec![
        follow(shelf.level("a", 0.5, 8_000)),
        follow(shelf.level("b", 0.5, 8_000)),
        reserve,
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(11_000);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "8000 end a 8000 complete",
            "8000 start b",
            "10000 end b 2000 trimmed",
            "10000 skip c overtaken",
            "10000 start news",
        ]
    );
    assert!(matches!(
        &rig.events[4],
        Event::Skipped { reserve: true, .. }
    ));
}

#[test]
fn nothing_starts_when_a_fixed_start_would_cut_it_at_once() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 9_980)),
        follow(shelf.level("b", 0.5, 5_000)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(11_000);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "9980 end a 9980 complete",
            "10000 skip b overtaken",
            "10000 start news",
        ]
    );
    assert_eq!(bits(rig.left(9_990)), bits(0.0));
    assert_eq!(bits(rig.left(10_000)), bits(0.25));
}

#[test]
fn the_emergency_list_fills_the_time_before_a_fixed_start() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 3_000)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let filler = vec![
        shelf.level("x", 0.125, 2_000),
        shelf.level("y", 0.0625, 2_000),
    ];
    shelf.set_filler(filler);
    let mut rig = Rig::new(shelf, entries);
    rig.run(11_000);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "3000 end a 3000 complete",
            "3000 start x filler",
            "5000 end x 2000 complete",
            "5000 start y filler",
            "7000 end y 2000 complete",
            "7000 start x filler",
            "9000 end x 2000 complete",
            "9000 start y filler",
            "10000 end y 1000 trimmed",
            "10000 start news",
        ]
    );
    assert_eq!(bits(rig.left(3_000)), bits(0.125));
    assert_eq!(bits(rig.left(9_000)), bits(0.0625));
    assert!(close(rig.left(9_950), 0.0625 * 0.5));
    assert_eq!(bits(rig.left(10_000)), bits(0.25));
    assert!(matches!(
        &rig.events[2],
        Event::Started {
            what: Aired {
                entry: None,
                part: Part::Filler,
                ..
            },
            ..
        }
    ));
}

#[test]
fn a_gap_too_short_to_fill_stays_silent() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 9_950)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let filler = vec![shelf.level("x", 0.125, 2_000)];
    shelf.set_filler(filler);
    let mut rig = Rig::new(shelf, entries);
    rig.run(10_500);

    assert_eq!(
        rig.story(),
        ["0 start a", "9950 end a 9950 complete", "10000 start news"]
    );
    assert_eq!(bits(rig.left(9_975)), bits(0.0));
}

#[test]
fn silence_is_said_once_and_the_emergency_list_is_tried_again_every_second() {
    let mut rig = Rig::new(Shelf::new(), Vec::new());
    rig.run(40_000);
    assert_eq!(rig.story(), ["0 silence"]);

    let filler = vec![rig.player.library().level("x", 0.125, 2_000)];
    rig.player.library().set_filler(filler);
    rig.run(50_500);
    assert_eq!(
        rig.story(),
        [
            "0 silence",
            "48000 start x filler",
            "50000 end x 2000 complete",
            "50000 start x filler",
        ]
    );
    assert_eq!(bits(rig.left(47_999)), bits(0.0));
    assert_eq!(bits(rig.left(48_000)), bits(0.125));
}

#[test]
fn an_emergency_clip_that_does_not_open_is_passed_over() {
    let mut shelf = Shelf::new();
    let good = shelf.level("x", 0.125, 2_000);
    shelf.set_filler(vec![clip("gone", 0, 500, 500), good]);
    let mut rig = Rig::new(shelf, Vec::new());
    rig.run(2_100);
    assert_eq!(
        rig.story(),
        [
            "0 fail gone",
            "0 start x filler",
            "2000 end x 2000 complete",
            "2000 fail gone",
            "2000 start x filler",
        ]
    );
}

#[test]
fn a_soft_start_waits_for_the_entry_on_air() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 5_000)),
        follow(shelf.level("b", 0.5, 5_000)),
        follow(shelf.level("never", 0.5, 5_000)),
        soft(6_000, shelf.level("ads", 0.25, 3_000)),
        follow(shelf.level("c", 0.5, 2_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(15_500);

    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "5000 end a 5000 complete",
            "5000 start b",
            "10000 end b 5000 complete",
            "10000 skip never overtaken",
            "10000 start ads",
            "13000 end ads 3000 complete",
            "13000 start c",
            "15000 end c 2000 complete",
            "15000 silence",
        ]
    );
    // "b" was not cut: full level up to its own last frames.
    assert_eq!(bits(rig.left(9_700)), bits(0.5));
}

/// A bulletin slot for the feed "belga" with an intro that runs 200 frames under the
/// bulletin and an outro.
fn slot(shelf: &mut Shelf, fresh_from: Option<FrameTime>, fallback: Fallback) -> Entry {
    shelf.put("in", Tone::new(Signal::Level(0.25), 1_000));
    Entry {
        id: Arc::from("news"),
        start: Start::Follow,
        reserve: false,
        content: Content::Bulletin(Bulletin {
            feed_id: Arc::from("belga"),
            expected: 4_000,
            fresh_from,
            fallback,
            intro: Some(clip("in", 0, 800, 1_000)),
            outro: Some(shelf.level("out", 0.125, 1_000)),
        }),
    }
}

#[test]
fn a_good_bulletin_plays_between_its_intro_and_outro() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", t(0), edition);
    let entries = vec![
        slot(&mut shelf, Some(t(0)), Fallback::Skip),
        follow(shelf.level("after", 0.5, 2_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(6_000);

    assert_eq!(
        rig.story(),
        [
            "0 start in intro",
            "800 end in 800 complete",
            "800 start ed1 bulletin",
            "4800 end ed1 4000 complete",
            "4800 start out outro",
            "5800 end out 1000 complete",
            "5800 start after",
        ]
    );
    // The bulletin starts under the intro's last 200 frames, which are fading by then.
    assert_eq!(bits(rig.left(700)), bits(0.25));
    assert!(close(rig.left(800), 0.5 + 0.25 * 200.0 / 240.0));
    assert_eq!(bits(rig.left(1_000)), bits(0.5));
    assert_eq!(
        rig.events[2],
        Event::Started {
            at: t(800),
            what: Aired {
                entry: Some(Arc::from("news")),
                part: Part::Bulletin,
                item_id: Arc::from("ed1"),
                edition_id: Some(Arc::from("edn_1")),
            },
        }
    );
    // The bulletin's file is opened before the intro that announces it.
    let opened: Vec<&str> = rig
        .player
        .library()
        .opened
        .iter()
        .map(|name| &**name)
        .collect();
    assert_eq!(opened, ["ed1", "in", "out", "after"]);
}

#[test]
fn any_bulletin_is_good_for_a_slot_without_a_rule() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", FrameTime(5), edition);
    let entries = vec![slot(&mut shelf, None, Fallback::Skip)];
    let mut rig = Rig::new(shelf, entries);
    rig.run(1_000);
    assert_eq!(rig.story()[2], "800 start ed1 bulletin");
}

#[test]
fn a_bulletin_too_old_gives_way_to_the_slots_own_clip_without_intro_or_outro() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", FrameTime(T0 - 1), edition);
    let instead = shelf.level("instead", 0.5, 2_000);
    let entries = vec![
        slot(&mut shelf, Some(t(0)), Fallback::Clip(instead)),
        follow(shelf.level("after", 0.5, 2_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(2_500);
    assert_eq!(
        rig.story(),
        [
            "0 start instead fallback",
            "2000 end instead 2000 complete",
            "2000 start after",
        ]
    );
}

#[test]
fn a_bulletin_too_old_still_plays_in_a_slot_that_says_so() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", FrameTime(T0 - 1), edition);
    let entries = vec![slot(&mut shelf, Some(t(0)), Fallback::Stale)];
    let mut rig = Rig::new(shelf, entries);
    rig.run(5_000);
    assert_eq!(
        rig.story()[..5],
        [
            "0 start in intro",
            "800 end in 800 complete",
            "800 start ed1 stale",
            "4800 end ed1 4000 complete",
            "4800 start out outro",
        ]
    );
}

#[test]
fn a_slot_with_nothing_to_play_is_skipped_and_the_next_entry_starts_at_once() {
    for fallback in [Fallback::Skip, Fallback::Stale] {
        let mut shelf = Shelf::new();
        let entries = vec![
            slot(&mut shelf, Some(t(0)), fallback),
            follow(shelf.level("after", 0.5, 2_000)),
        ];
        let mut rig = Rig::new(shelf, entries);
        rig.run(500);
        assert_eq!(rig.story(), ["0 skip news no_bulletin", "0 start after"]);
        assert_eq!(bits(rig.left(0)), bits(0.5));
    }
}

#[test]
fn a_bulletin_whose_file_does_not_open_counts_as_no_bulletin() {
    let mut shelf = Shelf::new();
    shelf.set_edition("belga", "edn_1", t(0), clip("ed1", 0, 4_000, 4_000));
    let instead = shelf.level("instead", 0.5, 2_000);
    let entries = vec![slot(&mut shelf, None, Fallback::Clip(instead))];
    let mut rig = Rig::new(shelf, entries);
    rig.run(500);
    assert_eq!(rig.story(), ["0 fail ed1", "0 start instead fallback"]);

    let mut shelf = Shelf::new();
    shelf.set_edition("belga", "edn_1", t(0), clip("ed1", 0, 4_000, 4_000));
    let entries = vec![
        slot(&mut shelf, None, Fallback::Skip),
        follow(shelf.level("after", 0.5, 2_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(500);
    assert_eq!(
        rig.story(),
        ["0 fail ed1", "0 skip news no_bulletin", "0 start after"]
    );
}

#[test]
fn an_intro_that_does_not_open_does_not_stop_the_bulletin() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", t(0), edition);
    let entries = vec![slot(&mut shelf, None, Fallback::Skip)];
    shelf.remove("in");
    shelf.remove("out");
    let mut rig = Rig::new(shelf, entries);
    rig.run(4_500);
    assert_eq!(
        rig.story(),
        [
            "0 fail in",
            "0 start ed1 bulletin",
            "4000 end ed1 4000 complete",
            "4000 fail out",
            "4000 silence",
        ]
    );
}

#[test]
fn a_fixed_start_drops_the_rest_of_a_bulletin_slot() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", t(0), edition);
    let entries = vec![
        slot(&mut shelf, None, Fallback::Skip),
        fixed(2_000, shelf.level("ads", 0.25, 1_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(3_500);
    assert_eq!(
        rig.story(),
        [
            "0 start in intro",
            "800 end in 800 complete",
            "800 start ed1 bulletin",
            "2000 end ed1 1200 trimmed",
            "2000 start ads",
            "3000 end ads 1000 complete",
            "3000 silence",
        ]
    );
}

#[test]
fn a_file_that_does_not_open_is_passed_over_on_the_same_frame() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 3_000)),
        follow(clip("gone", 0, 3_000, 3_000)),
        follow(shelf.level("c", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(3_500);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "3000 end a 3000 complete",
            "3000 fail gone",
            "3000 start c",
        ]
    );
    assert_eq!(bits(rig.left(3_000)), bits(0.25));
    assert!(matches!(
        &rig.events[2],
        Event::Failed { why, .. } if why == "the file is not on the box"
    ));
}

#[test]
fn a_box_without_its_files_keeps_its_place_in_the_day() {
    let mut shelf = Shelf::new();
    let mut entries: Vec<Entry> = (1..=5)
        .map(|n| follow(clip(&format!("m{n}"), 0, 2_000, 2_000)))
        .collect();
    entries.push(follow(shelf.level("ok", 0.5, 3_000)));
    let filler = vec![shelf.level("x", 0.125, 1_500)];
    shelf.set_filler(filler);
    let mut rig = Rig::new(shelf, entries);
    rig.run(4_500);

    // Three are passed over at once; from the fourth on each keeps its two thousand
    // frames, with the emergency list on air.
    assert_eq!(
        rig.story(),
        [
            "0 fail m1",
            "0 fail m2",
            "0 fail m3",
            "0 fail m4",
            "0 start x filler",
            "1500 end x 1500 complete",
            "1500 start x filler",
            "2000 end x 500 trimmed",
            "2000 fail m5",
            "2000 start x filler",
            "3500 end x 1500 complete",
            "3500 start x filler",
            "4000 end x 500 trimmed",
            "4000 start ok",
        ]
    );
    assert!(close(rig.left(1_950), 0.125 * 0.5));
    assert_eq!(bits(rig.left(4_000)), bits(0.5));
}

#[test]
fn a_fixed_start_does_not_wait_for_a_missing_file_to_have_had_its_time() {
    let mut shelf = Shelf::new();
    let mut entries: Vec<Entry> = (1..=4)
        .map(|n| follow(clip(&format!("m{n}"), 0, 5_000, 5_000)))
        .collect();
    entries.push(fixed(1_000, shelf.level("news", 0.5, 3_000)));
    let filler = vec![shelf.level("x", 0.125, 1_500)];
    shelf.set_filler(filler);
    let mut rig = Rig::new(shelf, entries);
    rig.run(1_500);
    assert_eq!(
        rig.story()[4..],
        [
            "0 start x filler",
            "1000 end x 1000 trimmed",
            "1000 start news"
        ]
    );
}

#[test]
fn a_file_that_breaks_while_playing_makes_room_at_once() {
    let mut shelf = Shelf::new();
    shelf.put("a", Tone::new(Signal::Level(0.5), 5_000).breaking_at(2_000));
    let entries = vec![
        follow(clip("a", 0, 5_000, 5_000)),
        follow(shelf.level("b", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.blocks = vec![1_000];
    rig.run(3_000);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "2000 fail a",
            "2000 end a 2000 failed",
            "2000 start b",
        ]
    );
    assert_eq!(bits(rig.left(1_999)), bits(0.5));
    assert_eq!(bits(rig.left(2_000)), bits(0.25));
}

#[test]
fn an_engine_told_to_stop_says_the_clip_on_air_was_cut_there() {
    let mut shelf = Shelf::new();
    shelf.put("a", Tone::new(Signal::Level(0.25), 5_000));
    let entries = vec![
        follow(clip("a", 0, 4_000, 5_000)),
        follow(shelf.level("b", 0.5, 3_000)),
        follow(shelf.level("c", 0.5, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    // Half a thousand frames into b, with a's tail still playing out under it.
    rig.run(4_500);
    rig.stop();
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "4000 end a 4000 complete",
            "4000 start b",
            "4500 end b 500 trimmed",
        ]
    );
    assert_eq!(rig.player.on_air(), None);

    // Said once.
    rig.stop();
    assert_eq!(rig.story().len(), 4);
}

#[test]
fn an_engine_with_nothing_on_air_stops_without_a_word() {
    let mut rig = Rig::new(Shelf::new(), Vec::new());
    rig.stop();
    assert_eq!(rig.story(), [] as [&str; 0]);

    // Silence was said when nothing could play; stopping adds nothing to it.
    rig.run(1_000);
    rig.stop();
    assert_eq!(rig.story(), ["0 silence"]);
}

#[test]
fn a_bulletin_slot_cut_by_a_stop_ends_with_the_part_that_was_on_air() {
    let mut shelf = Shelf::new();
    let edition = shelf.level("ed1", 0.5, 4_000);
    shelf.set_edition("belga", "edn_1", t(0), edition);
    let entries = vec![slot(&mut shelf, None, Fallback::Skip)];
    let mut rig = Rig::new(shelf, entries);
    rig.run(500);
    rig.stop();
    // The intro was on air; the bulletin and the outro that waited never start.
    assert_eq!(rig.story(), ["0 start in intro", "500 end in 500 trimmed"]);
    rig.stop();
    assert_eq!(rig.story().len(), 2);
}

#[test]
fn a_file_shorter_than_its_cue_points_makes_room_where_its_audio_ends() {
    let mut shelf = Shelf::new();
    shelf.put("a", Tone::new(Signal::Level(0.5), 3_000));
    let entries = vec![
        follow(clip("a", 0, 5_000, 5_000)),
        follow(shelf.level("b", 0.25, 2_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(4_000);
    assert_eq!(
        rig.story()[..3],
        ["0 start a", "3000 end a 3000 complete", "3000 start b"]
    );
    assert_eq!(bits(rig.left(2_999)), bits(0.5));
    assert_eq!(bits(rig.left(3_000)), bits(0.25));
}

#[test]
fn a_clip_of_no_length_starts_and_ends_on_one_frame() {
    let mut shelf = Shelf::new();
    shelf.put("nothing", Tone::new(Signal::Level(0.5), 3_000));
    let entries = vec![
        follow(clip("nothing", 500, 500, 500)),
        follow(shelf.level("b", 0.25, 2_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(100);
    assert_eq!(
        rig.story(),
        ["0 start nothing", "0 end nothing 0 complete", "0 start b"]
    );
    assert_eq!(bits(rig.left(0)), bits(0.25));
}

#[test]
fn a_new_version_of_the_log_goes_on_after_what_is_on_air() {
    let mut shelf = Shelf::new();
    let a = shelf.level("a", 0.5, 5_000);
    let b = shelf.level("b", 0.5, 3_000);
    let c = shelf.level("c", 0.5, 3_000);
    let new = shelf.level("new", 0.25, 1_000);
    let mut rig = Rig::new(shelf, vec![follow(a.clone()), follow(b), follow(c.clone())]);
    rig.run(2_000);
    rig.player
        .load_entries(vec![follow(a), follow(new), follow(c)], t(0), t(2_000));
    rig.run(6_500);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "5000 end a 5000 complete",
            "5000 start new",
            "6000 end new 1000 complete",
            "6000 start c",
        ]
    );
    assert_eq!(bits(rig.left(2_000)), bits(0.5));
}

#[test]
fn the_log_coming_back_lets_the_emergency_song_play_to_its_segue_point() {
    // A box that has just been given its days: the song of the emergency list on air is
    // not cut at once, as "Stir It Up" was on the test box after 29 seconds.
    let mut shelf = Shelf::new();
    let filler = vec![shelf.level("x", 0.125, 5_000)];
    shelf.set_filler(filler);
    let entries = vec![
        follow(shelf.level("a", 0.5, 2_000)),
        follow(shelf.level("b", 0.5, 5_000)),
        follow(shelf.level("c", 0.25, 3_000)),
        follow(shelf.level("d", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, Vec::new());
    rig.run(3_000);
    rig.player.load_entries(entries, t(0), t(3_000));
    rig.run(5_500);
    // By the clock "a" and "b" are over when the song ends: the log goes on with "c".
    // Neither is played from its middle.
    assert_eq!(
        rig.story(),
        [
            "0 start x filler",
            "5000 end x 5000 complete",
            "5000 start c"
        ]
    );
    assert_eq!(bits(rig.left(3_000)), bits(0.125));
    assert_eq!(bits(rig.left(4_500)), bits(0.125));
    assert_eq!(bits(rig.left(5_000)), bits(0.25));
}

#[test]
fn a_fixed_start_in_the_log_that_comes_back_still_cuts_the_emergency_song() {
    let mut shelf = Shelf::new();
    let filler = vec![shelf.level("x", 0.125, 20_000)];
    shelf.set_filler(filler);
    let entries = vec![
        follow(shelf.level("a", 0.5, 2_000)),
        fixed(4_000, shelf.level("news", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, Vec::new());
    rig.run(3_000);
    rig.player.load_entries(entries, t(0), t(3_000));
    rig.run(4_500);
    assert_eq!(
        rig.story(),
        [
            "0 start x filler",
            "4000 end x 4000 trimmed",
            "4000 start news"
        ]
    );
    assert_eq!(bits(rig.left(3_500)), bits(0.125));
    assert!(close(rig.left(3_950), 0.125 * 0.5));
    assert_eq!(bits(rig.left(4_000)), bits(0.25));
}

#[test]
fn a_fixed_start_that_is_already_past_when_its_log_arrives_starts_at_once() {
    let mut shelf = Shelf::new();
    let a = shelf.level("a", 0.5, 50_000);
    let news = shelf.level("news", 0.25, 3_000);
    let mut rig = Rig::new(shelf, vec![follow(a.clone())]);
    rig.run(2_000);
    rig.player
        .load_entries(vec![follow(a), fixed(1_000, news)], t(0), t(2_000));
    rig.run(3_000);
    assert_eq!(
        rig.story(),
        ["0 start a", "2000 end a 2000 trimmed", "2000 start news"]
    );
    // Nothing had faded, so what was on air gets ten milliseconds to go.
    assert_eq!(bits(rig.left(2_000)), bits(0.75));
    assert!(close(rig.left(2_240), 0.25 + 0.5 * 0.5));
    assert_eq!(bits(rig.left(2_480)), bits(0.25));
}

#[test]
fn a_clock_that_slips_over_a_fixed_start_does_not_bring_the_faded_song_back() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 100_000)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(9_990);
    // Ten frames before the news the song is down to a tenth.
    assert!(close(rig.left(9_989), 0.5 * 0.11));

    // The sound card runs a little slow, so the engine's time is set 30 frames ahead:
    // the news' instant is never rendered.
    rig.at = t(10_020);
    rig.run(11_000);
    assert_eq!(
        rig.story(),
        ["0 start a", "10020 end a 9990 trimmed", "10020 start news"]
    );
    // The song goes on from the tenth it had come down to, to nothing in ten
    // milliseconds. It does not come back at full level.
    let after = |frames: u64| rig.left(9_990 + frames);
    assert!(close(after(0), 0.25 + 0.5 * 0.1));
    assert!(close(after(240), 0.25 + 0.5 * 0.1 * 0.5));
    assert_eq!(bits(after(480)), bits(0.25));
}

#[test]
fn after_a_jump_of_the_clock_the_player_finds_its_place_by_the_time() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 5_000)),
        follow(shelf.level("b", 0.25, 5_000)),
        follow(shelf.level("c", 0.25, 5_000)),
        follow(shelf.level("d", 0.125, 5_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(1_000);

    // The output stood still: it is 11,000 now, in the middle of c's time.
    rig.at = t(11_000);
    rig.player.resync(rig.at);
    rig.run(16_000);
    // What is on air plays on; then comes the first entry whose time has not started.
    assert_eq!(
        rig.story(),
        ["0 start a", "15000 end a 5000 complete", "15000 start d"]
    );
}

#[test]
fn after_the_clock_went_back_the_emergency_list_is_tried_at_once() {
    let mut rig = Rig::new(Shelf::new(), Vec::new());
    rig.run(100);
    assert_eq!(rig.story(), ["0 silence"]);

    // The emergency list arrives and the clock is set back by twenty seconds: the
    // second the player meant to wait has not come by that clock for a long time.
    let filler = rig.player.library().level("x", 0.125, 50_000);
    rig.player.library().set_filler(vec![filler]);
    let back = FrameTime(T0 - 960_000);
    rig.player.resync(back);
    let mut block = vec![0.0; 64 * CHANNELS];
    rig.player.render(back, &mut block);
    assert_eq!(rig.player.on_air().map(|on| on.part), Some(Part::Filler));
    assert_eq!(bits(block[0]), bits(0.125));
}

#[test]
fn a_log_that_starts_later_waits_with_the_emergency_list_on_air() {
    let mut shelf = Shelf::new();
    let filler = vec![shelf.level("x", 0.125, 2_000)];
    shelf.set_filler(filler);
    let entries = vec![follow(shelf.level("a", 0.5, 3_000))];
    let mut rig = Rig::new(shelf, Vec::new());
    rig.player.load_entries(entries, t(5_000), t(0));
    rig.run(5_500);
    assert_eq!(
        rig.story(),
        [
            "0 start x filler",
            "2000 end x 2000 complete",
            "2000 start x filler",
            "4000 end x 2000 complete",
            "4000 start x filler",
            "5000 end x 1000 trimmed",
            "5000 start a",
        ]
    );
    assert_eq!(bits(rig.left(5_000)), bits(0.5));
}

fn day(date: &str, starts_at: u64, entries: Vec<Entry>) -> Log {
    Log {
        station_id: Arc::from("stn_1"),
        date: Arc::from(date),
        version: 1,
        starts_at: t(starts_at),
        ends_at: t(starts_at + 100_000),
        entries,
    }
}

#[test]
fn a_day_is_loaded_with_its_start() {
    let mut shelf = Shelf::new();
    let today = day(
        "2026-12-09",
        1_000,
        vec![follow(shelf.level("a", 0.5, 3_000))],
    );
    let mut rig = Rig::new(shelf, Vec::new());
    rig.player.load(&[&today], t(0));
    rig.run(1_500);
    assert_eq!(rig.story(), ["0 silence", "1000 start a"]);
    assert_eq!(rig.player.on_air().map(|what| &*what.item_id), Some("a"));
    assert_eq!(rig.player.sequencer().cursor(), 1);

    rig.player.load(&[], t(1_500));
    assert!(rig.player.sequencer().entries().is_empty());
}

#[test]
fn the_last_song_of_a_day_runs_into_the_next_day() {
    let mut shelf = Shelf::new();
    let today = day(
        "2026-12-09",
        0,
        vec![
            follow(shelf.level("a", 0.5, 4_000)),
            follow(shelf.level("late", 0.5, 4_000)),
        ],
    );
    // Midnight is at frame 6,000: "late" is on air then. Tomorrow starts with a song that
    // follows and has the news at a fixed time.
    let tomorrow = day(
        "2026-12-10",
        6_000,
        vec![
            follow(shelf.level("first", 0.25, 3_000)),
            fixed(12_000, shelf.level("news", 0.125, 1_000)),
        ],
    );
    let mut rig = Rig::new(shelf, Vec::new());
    rig.player.load(&[&today, &tomorrow], t(0));
    rig.run(12_500);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "4000 end a 4000 complete",
            "4000 start late",
            "8000 end late 4000 complete",
            "8000 start first",
            "11000 end first 3000 complete",
            "11000 silence",
            "12000 start news",
        ]
    );
}

#[test]
fn a_reserve_that_would_be_cut_gives_way_to_a_later_one_that_fits() {
    // The test box ran late into the reserves and "One Day" was cut after 39 seconds by
    // the top of the hour, while a shorter reserve could have ended by it.
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 6_000)),
        reserve(shelf.level("long", 0.25, 3_000)),
        reserve(shelf.level("longer", 0.25, 4_000)),
        reserve(shelf.level("fits", 0.125, 2_050)),
        reserve(shelf.level("after", 0.125, 1_000)),
        fixed(8_000, shelf.level("news", 0.0625, 1_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(8_500);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "6000 end a 6000 complete",
            "6000 skip long overtaken",
            "6000 skip longer overtaken",
            "6000 start fits",
            "8000 end fits 2000 trimmed",
            "8000 skip after overtaken",
            "8000 start news",
        ]
    );
    assert_eq!(bits(rig.left(6_000)), bits(0.125));
}

#[test]
fn a_reserve_that_would_be_cut_still_plays_when_none_fits() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 6_000)),
        reserve(shelf.level("long", 0.25, 3_000)),
        reserve(shelf.level("longer", 0.25, 4_000)),
        fixed(8_000, shelf.level("news", 0.0625, 1_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(8_500);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "6000 end a 6000 complete",
            "6000 start long",
            "8000 end long 2000 trimmed",
            "8000 skip longer overtaken",
            "8000 start news",
        ]
    );
}

#[test]
fn a_planned_entry_that_would_be_cut_is_not_passed_over_for_a_reserve() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 6_000)),
        follow(shelf.level("planned", 0.25, 3_000)),
        reserve(shelf.level("fits", 0.125, 1_000)),
        fixed(8_000, shelf.level("news", 0.0625, 1_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(8_500);
    assert_eq!(rig.story()[2], "6000 start planned");
}

#[test]
fn a_short_ident_that_ends_by_the_fixed_start_still_plays() {
    let mut shelf = Shelf::new();
    let entries = vec![
        follow(shelf.level("a", 0.5, 9_970)),
        follow(shelf.level("ident", 0.5, 30)),
        follow(shelf.level("b", 0.5, 5_000)),
        fixed(10_000, shelf.level("news", 0.25, 3_000)),
    ];
    let mut rig = Rig::new(shelf, entries);
    rig.run(10_500);
    assert_eq!(
        rig.story(),
        [
            "0 start a",
            "9970 end a 9970 complete",
            "9970 start ident",
            "10000 end ident 30 complete",
            "10000 skip b overtaken",
            "10000 start news",
        ]
    );
}

#[test]
fn events_nobody_takes_do_not_pile_up() {
    let mut shelf = Shelf::new();
    let entries: Vec<Entry> = (0..600)
        .map(|n| follow(shelf.level(&format!("c{n}"), 0.5, 300)))
        .collect();
    let mut player = Player::new(shelf, SETTINGS);
    player.load_entries(entries, t(0), t(0));
    let mut block = vec![0.0; 2 * 4_096];
    let mut at = t(0);
    while at < t(600 * 300 + 10) {
        player.render(at, &mut block);
        at = at.plus(4_096);
    }
    // Six hundred starts, six hundred ends and one silence.
    assert_eq!(player.events.len(), EVENTS);
    assert_eq!(player.lost_events(), 1_201 - EVENTS as u64);
    assert_eq!(player.events.capacity(), EVENTS);
    assert!(matches!(player.events.back(), Some(Event::Silence { .. })));
}

#[test]
fn only_so_many_clips_play_out_under_the_one_on_air() {
    let mut shelf = Shelf::new();
    let entries: Vec<Entry> = (0..7)
        .map(|n| {
            let name = format!("c{n}");
            shelf.put(&name, Tone::new(Signal::Level(1.0 / 64.0), 50_000));
            follow(clip(&name, 0, 100, 50_000))
        })
        .collect();
    let mut rig = Rig::new(shelf, entries);
    rig.run(650);
    assert_eq!(rig.player.tails.len(), TAILS);
    assert_eq!(bits(rig.left(450)), bits(5.0 / 64.0));
    assert_eq!(bits(rig.left(649)), bits(5.0 / 64.0));
}

#[test]
fn the_sum_never_leaves_full_scale() {
    let mut shelf = Shelf::new();
    shelf.put("a", Tone::new(Signal::Level(0.75), 5_000));
    shelf.put("b", Tone::new(Signal::Level(-0.75), 5_000));
    let mut loud = clip("a", 0, 100, 5_000);
    loud.gain = 2.0;
    let mut rig = Rig::new(
        shelf,
        vec![follow(loud), follow(clip("a", 0, 5_000, 5_000))],
    );
    rig.run(300);
    assert_eq!(bits(rig.left(50)), bits(1.0));
    assert_eq!(bits(rig.left(200)), bits(1.0));

    let mut shelf = Shelf::new();
    shelf.put("b", Tone::new(Signal::Level(-0.75), 5_000));
    let mut loud = clip("b", 0, 5_000, 5_000);
    loud.gain = 2.0;
    let mut rig = Rig::new(shelf, vec![follow(loud)]);
    rig.run(100);
    assert_eq!(bits(rig.left(50)), bits(-1.0));
}

#[test]
fn a_clip_plays_from_its_cue_in_with_its_gain_and_its_right_channel_turned() {
    let mut shelf = Shelf::new();
    shelf.put("count", Tone::new(Signal::Count, 50_000));
    let mut turned = clip("count", 1_000, 9_000, 9_000);
    turned.gain = 0.5;
    turned.flip_right = true;
    let mut player = Player::new(shelf, SETTINGS);
    player.load_entries(vec![follow(turned)], t(0), t(0));
    let mut block = vec![0.0; 2 * 100];
    player.render(t(0), &mut block);
    assert_eq!(bits(block[0]), bits(Signal::count(1_000) * 0.5));
    assert_eq!(bits(block[1]), bits(-Signal::count(1_000) * 0.5));
    assert_eq!(bits(block[2 * 99]), bits(Signal::count(1_099) * 0.5));
}

// What follows renders generated logs.

#[derive(Debug, Clone)]
enum Line {
    Clip {
        file: usize,
    },
    Slot {
        edition: bool,
        fallback: u8,
        intro: bool,
    },
}

#[derive(Debug, Clone, Copy)]
enum When {
    Follow,
    Fixed,
    Soft,
}

/// Files 0 to 5 are on the shelf, 300 to 4,000 frames long; 6 and 7 are not.
const LENGTHS: [u64; 8] = [300, 700, 1_100, 1_900, 2_600, 4_000, 1_500, 900];
const ON_THE_SHELF: usize = 6;

fn file(n: usize) -> Clip {
    let length = LENGTHS[n];
    clip(&format!("f{n}"), 0, length, length)
}

fn a_day() -> impl Strategy<Value = Vec<Entry>> {
    let line = prop_oneof![
        8 => (0usize..8).prop_map(|file| Line::Clip { file }),
        1 => (any::<bool>(), 0u8..3, any::<bool>())
            .prop_map(|(edition, fallback, intro)| Line::Slot { edition, fallback, intro }),
    ];
    let when = prop_oneof![5 => Just(When::Follow), 1 => Just(When::Fixed), 1 => Just(When::Soft)];
    prop::collection::vec((line, when, 100u64..3_000), 0..40).prop_map(|lines| {
        let mut at = 0;
        lines
            .into_iter()
            .enumerate()
            .map(|(n, (line, when, gap))| {
                at += gap;
                let start = match when {
                    When::Follow => Start::Follow,
                    When::Fixed => Start::Fixed(t(at)),
                    When::Soft => Start::Soft(t(at)),
                };
                let content = match line {
                    Line::Clip { file: n } => Content::Clip(file(n)),
                    Line::Slot {
                        edition,
                        fallback,
                        intro,
                    } => Content::Bulletin(Bulletin {
                        feed_id: Arc::from(if edition { "there" } else { "nothing" }),
                        expected: 2_000,
                        fresh_from: None,
                        fallback: match fallback {
                            0 => Fallback::Skip,
                            1 => Fallback::Stale,
                            _ => Fallback::Clip(file(1)),
                        },
                        intro: intro.then(|| file(0)),
                        outro: None,
                    }),
                };
                Entry {
                    id: Arc::from(format!("e{n}")),
                    start,
                    reserve: false,
                    content,
                }
            })
            .collect()
    })
}

/// Every file sounds at one half, so two at once would be heard as more than a half.
fn the_shelf() -> Shelf {
    let mut shelf = Shelf::new();
    for (n, length) in LENGTHS.iter().enumerate().take(ON_THE_SHELF) {
        shelf.put(&format!("f{n}"), Tone::new(Signal::Level(0.5), *length));
    }
    shelf.set_edition("there", "edn_1", t(0), file(3));
    shelf.set_filler(vec![file(2), file(4)]);
    shelf
}

fn render(entries: &[Entry], blocks: Vec<usize>, until: u64) -> Rig {
    let mut rig = Rig::new(the_shelf(), entries.to_vec());
    rig.blocks = blocks;
    rig.run(until);
    rig
}

fn last_start(entries: &[Entry]) -> u64 {
    entries
        .iter()
        .filter_map(|entry| entry.start.anchor())
        .map(|at| at.0 - T0)
        .max()
        .unwrap_or(0)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(300))]

    #[test]
    fn where_a_block_ends_changes_nothing(entries in a_day(), size in 1usize..5_000) {
        let until = last_start(&entries) + 9_000;
        let one = render(&entries, vec![size], until);
        let other = render(&entries, vec![4_096, 1, 977], until);
        prop_assert_eq!(one.story(), other.story());
        let same = one.audio.iter().zip(&other.audio).all(|(a, b)| a.to_bits() == b.to_bits());
        prop_assert!(same, "the audio differs");
    }

    #[test]
    fn a_generated_day_keeps_its_times_and_is_never_silent_for_long(entries in a_day()) {
        let until = last_start(&entries) + 9_000;
        let rig = render(&entries, vec![1_024], until);

        // A fixed start whose file is on the shelf starts on its frame.
        let starts: Vec<(&str, u64)> = rig.events.iter().filter_map(|event| match event {
            Event::Started { at, what } if what.part == Part::Clip => what.entry.as_deref().map(|entry| (entry, at.0 - T0)),
            _ => None,
        }).collect();
        for entry in &entries {
            let (Start::Fixed(at), Content::Clip(clip)) = (entry.start, &entry.content) else { continue };
            let on_the_shelf = clip.sha256.trim_start_matches('f').parse::<usize>().unwrap() < ON_THE_SHELF;
            if on_the_shelf {
                prop_assert!(starts.contains(&(&*entry.id, at.0 - T0)), "{} did not start at {}", entry.id, at.0 - T0);
            }
        }

        // Entries play in the order of the log.
        let order: Vec<usize> = starts.iter().map(|(entry, _)| entry.trim_start_matches('e').parse().unwrap()).collect();
        prop_assert!(order.windows(2).all(|pair| pair[0] < pair[1]));

        // Two clips never sound at once (no clip here has a tail), and with an emergency
        // list the box is never silent for longer than a gap it would not fill.
        let mut silent = 0;
        for frame in rig.audio.chunks_exact(CHANNELS) {
            prop_assert!(frame[0] <= 0.5 && frame[0] >= 0.0);
            silent = if frame[0] == 0.0 { silent + 1 } else { 0 };
            prop_assert!(silent < SETTINGS.min_fill, "silent for {silent} frames");
        }

        // Every end belongs to a start, and nothing is on air longer than the clock allows.
        let mut on_air: Vec<(&Aired, FrameTime)> = Vec::new();
        for event in &rig.events {
            match event {
                Event::Started { at, what } => on_air.push((what, *at)),
                Event::Ended { at, what, started, played, .. } => {
                    let found = on_air.iter().position(|(open, since)| *open == what && since == started);
                    prop_assert!(found.is_some(), "an end without a start: {}", brief(event));
                    on_air.remove(found.unwrap());
                    prop_assert!(*played <= at.since(*started));
                }
                _ => {}
            }
        }
        prop_assert!(on_air.len() <= 1);
        prop_assert_eq!(rig.player.lost_events(), 0);
    }
}
