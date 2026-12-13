//! The meter on signals built sample by sample, so every expected number can be worked out
//! by hand: a tone that starts on a known frame, a fade with a known slope.

#![allow(
    clippy::unwrap_used,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "test signals are built with plain arithmetic"
)]

use std::f64::consts::PI;

use super::*;

const RATE: u32 = 48_000;
const SECOND: usize = RATE as usize;

fn silence(frames: usize) -> Vec<f32> {
    vec![0.0; frames]
}

/// A square wave: every sample is at `amplitude`, so the first frame is already audible.
fn square(amplitude: f32, frames: usize) -> Vec<f32> {
    (0..frames)
        .map(|i| {
            if (i / 24) % 2 == 0 {
                amplitude
            } else {
                -amplitude
            }
        })
        .collect()
}

fn sine(frequency: f64, amplitude: f64, phase: f64, frames: usize) -> Vec<f32> {
    (0..frames)
        .map(|i| {
            let t = i as f64 / f64::from(RATE);
            (amplitude * (2.0 * PI * frequency * t + phase).sin()) as f32
        })
        .collect()
}

fn db(decibels: f64) -> f64 {
    10.0_f64.powf(decibels / 20.0)
}

fn stereo(left: &[f32], right: &[f32]) -> Vec<f32> {
    assert_eq!(left.len(), right.len());
    left.iter().zip(right).flat_map(|(l, r)| [*l, *r]).collect()
}

fn measure(channels: usize, interleaved: &[f32]) -> Levels {
    let mut meter = Meter::new(RATE, channels).unwrap();
    // Blocks the size of an MP3 packet, as the decoder would hand them over.
    for block in interleaved.chunks(1_152 * channels) {
        meter.add(block);
    }
    meter.finish()
}

fn close(actual: Option<f64>, expected: f64, tolerance: f64) -> bool {
    actual.is_some_and(|actual| (actual - expected).abs() <= tolerance)
}

fn seconds(frame: u64) -> f64 {
    frame as f64 / f64::from(RATE)
}

fn frame_at(seconds: f64) -> u64 {
    (seconds * f64::from(RATE)).round() as u64
}

#[test]
fn digital_silence_has_no_levels_and_no_cues() {
    let levels = measure(2, &silence(2 * 2 * SECOND));
    assert_eq!(
        levels,
        Levels {
            frames: 2 * u64::from(RATE),
            integrated_lufs: None,
            range_lu: None,
            true_peak_dbtp: None,
            channels: vec![
                ChannelLevels {
                    rms_dbfs: None,
                    peak_dbfs: None
                };
                2
            ],
            correlation: None,
            clipping: Clipping::default(),
            cues: None,
            longest_gap: 0,
            longest_gap_at: 0,
            wave: Wave {
                peak: vec![0.0; 200],
                mean_square: vec![0.0; 200],
            },
        }
    );
}

#[test]
fn the_wave_has_a_step_per_10_ms_with_the_loudest_sample_and_the_mean_square() {
    // 25 ms of a square wave at 0.5, then 25 ms of silence: steps 0 and 1 are the tone, step 2
    // holds half of each, steps 3 and 4 are silent.
    let mut mono = square(0.5, frame_at(0.025) as usize);
    mono.extend(silence(frame_at(0.025) as usize));
    let wave = measure(1, &mono).wave;
    assert_eq!(wave.peak, vec![0.5, 0.5, 0.5, 0.0, 0.0]);
    assert_eq!(wave.mean_square.len(), 5);
    assert!((wave.mean_square[0] - 0.25).abs() < 1e-6);
    assert!((wave.mean_square[2] - 0.125).abs() < 1e-6);
    assert!(wave.mean_square[4].abs() < f32::EPSILON);
}

#[test]
fn a_wave_step_ends_at_the_frame_nearest_its_time_at_any_rate() {
    // 22,050 Hz has no whole number of frames in 10 ms: steps alternate 220 and 221 frames, so
    // that step 100 still ends at exactly one second.
    assert_eq!(wave_step_end(22_050, 0), 221);
    assert_eq!(wave_step_end(22_050, 1), 441);
    assert_eq!(wave_step_end(22_050, 99), 22_050);
    let mut meter = Meter::new(22_050, 1).unwrap();
    meter.add(&square(0.25, 22_050));
    let wave = meter.finish().wave;
    assert_eq!(wave.peak.len(), 100);
}

#[test]
fn the_wave_takes_the_loudest_channel() {
    let left = square(0.1, 480);
    let right = square(0.8, 480);
    let wave = measure(2, &stereo(&left, &right)).wave;
    assert_eq!(wave.peak, vec![0.8]);
    assert!((wave.mean_square[0] - f32::midpoint(0.01, 0.64)).abs() < 1e-6);
}

#[test]
fn nothing_added_is_an_empty_result() {
    let levels = Meter::new(RATE, 2).unwrap().finish();
    assert_eq!(levels.frames, 0);
    assert_eq!(levels.cues, None);
    assert_eq!(levels.channels.len(), 2);
    assert_eq!(levels.channels[0].rms_dbfs, None);
}

#[test]
fn a_stereo_1_khz_tone_reads_its_peak_level_in_lufs() {
    // EBU Tech 3341, test 1: a 1 kHz stereo sine at -23 dBFS reads -23.0 LUFS, give or take 0.1.
    let tone = sine(1_000.0, db(-23.0), 0.0, 5 * SECOND);
    let levels = measure(2, &stereo(&tone, &tone));
    assert!(
        close(levels.integrated_lufs, -23.0, 0.1),
        "{:?}",
        levels.integrated_lufs
    );
    assert!(close(levels.range_lu, 0.0, 0.1), "{:?}", levels.range_lu);
    assert!(
        close(levels.true_peak_dbtp, -23.0, 0.1),
        "{:?}",
        levels.true_peak_dbtp
    );
}

#[test]
fn a_mono_file_is_as_loud_as_the_same_tone_on_both_sides() {
    // The engine plays mono on both sides, so mono and stereo copies of a song get one gain.
    let tone = sine(1_000.0, db(-23.0), 0.0, 5 * SECOND);
    let levels = measure(1, &tone);
    assert!(
        close(levels.integrated_lufs, -23.0, 0.1),
        "{:?}",
        levels.integrated_lufs
    );
    assert_eq!(levels.correlation, None);
    assert_eq!(levels.channels.len(), 1);
}

#[test]
fn a_tone_shorter_than_the_loudness_window_has_a_peak_but_no_loudness() {
    let levels = measure(1, &sine(1_000.0, 0.5, 0.0, SECOND / 5));
    assert_eq!(levels.integrated_lufs, None);
    assert_eq!(levels.range_lu, None);
    assert!(close(levels.true_peak_dbtp, -6.02, 0.1));
    assert!(levels.cues.is_some());
}

#[test]
fn true_peak_sees_what_falls_between_the_samples() {
    // A sine at a quarter of the sample rate, sampled 45 degrees off its peaks: every sample
    // is at 0.707 of the real peak.
    let tone = sine(f64::from(RATE) / 4.0, 0.5, PI / 4.0, 2 * SECOND);
    let levels = measure(1, &tone);
    assert!(close(levels.channels[0].peak_dbfs, -9.03, 0.05));
    assert!(
        close(levels.true_peak_dbtp, -6.02, 0.3),
        "{:?}",
        levels.true_peak_dbtp
    );
}

#[test]
fn each_channel_has_its_own_level() {
    let left = sine(440.0, 0.5, 0.0, 2 * SECOND);
    let levels = measure(2, &stereo(&left, &silence(2 * SECOND)));
    // A sine's RMS is 3.01 dB under its peak.
    assert!(close(levels.channels[0].peak_dbfs, -6.02, 0.01));
    assert!(close(levels.channels[0].rms_dbfs, -9.03, 0.01));
    assert_eq!(
        levels.channels[1],
        ChannelLevels {
            rms_dbfs: None,
            peak_dbfs: None
        }
    );
    // With one side dead there is nothing to compare.
    assert_eq!(levels.correlation, None);
}

#[test]
fn correlation_tells_a_flipped_channel_from_a_wide_mix() {
    let left = sine(440.0, 0.5, 0.0, 2 * SECOND);
    let same = measure(2, &stereo(&left, &left)).correlation;
    let flipped: Vec<f32> = left.iter().map(|s| -s).collect();
    let flipped = measure(2, &stereo(&left, &flipped)).correlation;
    let unrelated = measure(2, &stereo(&left, &sine(440.0, 0.5, PI / 2.0, 2 * SECOND))).correlation;

    assert!(close(same, 1.0, 0.001), "{same:?}");
    assert!(close(flipped, -1.0, 0.001), "{flipped:?}");
    assert!(close(unrelated, 0.0, 0.01), "{unrelated:?}");
}

#[test]
fn correlation_does_not_depend_on_the_balance() {
    let left = sine(440.0, 0.5, 0.0, SECOND);
    let quiet: Vec<f32> = left.iter().map(|s| -s * 0.1).collect();
    assert!(close(
        measure(2, &stereo(&left, &quiet)).correlation,
        -1.0,
        0.001
    ));
}

#[test]
fn clipping_counts_runs_at_full_scale_not_single_peaks() {
    let mut signal = vec![0.5, 1.0, 0.5]; // one sample: a peak
    signal.extend([1.0, 1.0, 0.5]); // two: still a peak
    signal.extend([1.0, 1.0, 1.0, 0.5]); // three: clipped
    signal.extend([-1.0, -1.0, -1.0, -1.0, -1.0, 0.2]); // five, negative side
    signal.extend([0.9989, 0.9989, 0.9989, 0.9989, 0.1]); // just under full scale
    signal.extend([1.0, -1.0, 1.0, -1.0]); // a full-scale square wave, up to the last sample
    let levels = measure(1, &signal);
    assert_eq!(
        levels.clipping,
        Clipping {
            runs: 3,
            samples: 12,
            longest_run: 5
        }
    );
}

#[test]
fn clipping_is_counted_per_channel() {
    // Left clips for 4 samples; right is at full scale on other frames, never 3 in a row.
    let left = [1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0];
    let right = [0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 1.0];
    let levels = measure(2, &stereo(&left, &right));
    assert_eq!(
        levels.clipping,
        Clipping {
            runs: 1,
            samples: 4,
            longest_run: 4
        }
    );
}

#[test]
fn sixteen_bit_full_scale_counts_as_full_scale() {
    let top = f32::from(i16::MAX) / 32_768.0;
    let levels = measure(1, &[top, top, top, 0.0]);
    assert_eq!(levels.clipping.runs, 1);
}

#[test]
fn cue_in_and_cue_out_are_the_first_and_last_audible_frames() {
    let mut signal = silence(1_000);
    signal.extend(square(0.5, SECOND));
    signal.extend(silence(500));
    let cues = measure(1, &signal).cues.unwrap();
    assert_eq!(cues.in_frame, 1_000);
    assert_eq!(cues.out_frame, 1_000 + u64::from(RATE));
}

#[test]
fn minus_60_dbfs_is_still_silence_and_just_above_it_is_not() {
    let mut signal = square(SILENCE, 2_000);
    signal.extend(square(SILENCE * 1.1, 3_000));
    signal.extend(square(SILENCE, 2_000));
    let cues = measure(1, &signal).cues.unwrap();
    assert_eq!((cues.in_frame, cues.out_frame), (2_000, 5_000));
}

#[test]
fn audio_on_one_side_only_is_audio() {
    let mut right = silence(700);
    right.extend(square(0.25, 300));
    let cues = measure(2, &stereo(&silence(1_000), &right)).cues.unwrap();
    assert_eq!((cues.in_frame, cues.out_frame), (700, 1_000));
}

#[test]
fn the_longest_silence_inside_is_found_and_the_ends_do_not_count() {
    let mut signal = silence(3 * SECOND); // before the item: longer, but not inside
    signal.extend(square(0.5, SECOND));
    signal.extend(silence(SECOND / 2));
    signal.extend(square(0.5, SECOND));
    signal.extend(silence(2 * SECOND)); // the longest inside
    signal.extend(square(0.5, SECOND));
    signal.extend(silence(4 * SECOND)); // after the item
    let levels = measure(1, &signal);
    assert_eq!(levels.longest_gap, 2 * u64::from(RATE));
    assert_eq!(levels.longest_gap_at, frame_at(5.5));
    let cues = levels.cues.unwrap();
    assert_eq!(cues.in_frame, frame_at(3.0));
    assert_eq!(cues.out_frame, frame_at(8.5));
}

#[test]
fn a_cold_end_segues_at_the_end() {
    let mut signal = square(0.5, 5 * SECOND);
    signal.extend(silence(3 * SECOND));
    let cues = measure(1, &signal).cues.unwrap();
    assert_eq!(cues.out_frame, frame_at(5.0));
    // Within one 10 ms slice of the last sample, and never after it.
    assert!(cues.segue_frame <= cues.out_frame);
    assert!(cues.out_frame - cues.segue_frame <= 480, "{cues:?}");
}

#[test]
fn a_fade_out_segues_when_it_is_15_db_down() {
    // 5 s at full level, then a fade of 6 dB per second down to -60 dB.
    let frames = 15 * SECOND;
    let signal: Vec<f32> = sine(440.0, 0.5, 0.0, frames)
        .iter()
        .enumerate()
        .map(|(i, sample)| {
            let into_fade = (i as f64 / f64::from(RATE) - 5.0).max(0.0);
            (f64::from(*sample) * db(-6.0 * into_fade)) as f32
        })
        .collect();
    let cues = measure(1, &signal).cues.unwrap();
    // 15 dB down is 2.5 s into the fade. The programme level sits a little under the full
    // level, because the first part of the fade counts as programme too, so a little later.
    let segue = seconds(cues.segue_frame);
    assert!((7.5..7.8).contains(&segue), "segue at {segue} s");
    // The fade crosses -60 dBFS 54 dB under its -6 dBFS start: 9 s in.
    let out = seconds(cues.out_frame);
    assert!((13.9..14.05).contains(&out), "out at {out} s");
}

#[test]
fn a_quiet_outro_plays_under_the_next_item() {
    let mut signal = square(0.5, 10 * SECOND);
    signal.extend(square((0.5 * db(-25.0)) as f32, 5 * SECOND));
    let cues = measure(1, &signal).cues.unwrap();
    let segue = seconds(cues.segue_frame);
    assert!((9.98..=10.02).contains(&segue), "segue at {segue} s");
    assert_eq!(cues.out_frame, frame_at(15.0));
}

#[test]
fn an_outro_only_10_db_down_is_still_the_song() {
    let mut signal = square(0.5, 10 * SECOND);
    signal.extend(square((0.5 * db(-10.0)) as f32, 5 * SECOND));
    let cues = measure(1, &signal).cues.unwrap();
    // At the end, bar the last few slices: the 100 ms ahead of them is mostly the silence
    // after the file, and a quiet ending does not fill it up to the threshold.
    assert_eq!(cues.out_frame, frame_at(15.0));
    assert!(cues.out_frame - cues.segue_frame <= 3 * 480, "{cues:?}");
}

#[test]
fn a_last_hit_after_a_pause_belongs_to_the_item() {
    let mut signal = square(0.5, 5 * SECOND);
    signal.extend(silence(2 * SECOND));
    signal.extend(square(0.5, SECOND / 4));
    signal.extend(silence(SECOND));
    let levels = measure(1, &signal);
    let cues = levels.cues.unwrap();
    assert_eq!(cues.out_frame, frame_at(7.25));
    assert!(cues.out_frame - cues.segue_frame <= 480, "{cues:?}");
    assert_eq!(levels.longest_gap, frame_at(2.0));
}

#[test]
fn a_very_short_item_segues_at_its_end() {
    let cues = measure(1, &square(0.5, SECOND / 20)).cues.unwrap();
    assert_eq!(
        cues,
        Cues {
            in_frame: 0,
            segue_frame: 2_400,
            out_frame: 2_400
        }
    );
}

#[test]
fn the_segue_never_falls_before_the_cue_in() {
    // Ten seconds that never reach -60 dBFS, then one loud click on the last frame.
    let mut signal = square(SILENCE / 2.0, 10 * SECOND);
    signal.push(0.9);
    let cues = measure(1, &signal).cues.unwrap();
    assert!(cues.in_frame <= cues.segue_frame && cues.segue_frame <= cues.out_frame);
    assert_eq!(cues.in_frame, 10 * u64::from(RATE));
}

#[test]
fn the_block_size_does_not_change_the_result() {
    let mut left = silence(SECOND / 3);
    left.extend(sine(440.0, 0.8, 0.0, 2 * SECOND));
    left.extend(silence(SECOND / 7));
    let right: Vec<f32> = left.iter().map(|s| s * 0.5).collect();
    let signal = stereo(&left, &right);

    let in_blocks_of = |frames: usize| {
        let mut meter = Meter::new(RATE, 2).unwrap();
        for block in signal.chunks(frames * 2) {
            meter.add(block);
        }
        meter.finish()
    };
    let whole = in_blocks_of(signal.len());
    assert_eq!(in_blocks_of(1), whole);
    assert_eq!(in_blocks_of(1_152), whole);
    assert_eq!(in_blocks_of(4_801), whole);
}

#[test]
fn half_a_frame_at_the_end_of_a_block_is_ignored() {
    let mut meter = Meter::new(RATE, 2).unwrap();
    meter.add(&[0.5, 0.5, 0.5]);
    assert_eq!(meter.finish().frames, 1);
}

#[test]
fn odd_sample_rates_keep_their_frame_numbers() {
    // 22.05 kHz does not divide into 10 ms slices; positions must still be exact frames.
    let rate = 22_050;
    let mut signal = silence(1_234);
    signal.extend(square(0.5, 30_000));
    signal.extend(silence(5_000));
    let mut meter = Meter::new(rate, 1).unwrap();
    meter.add(&signal);
    let cues = meter.finish().cues.unwrap();
    assert_eq!((cues.in_frame, cues.out_frame), (1_234, 31_234));
    assert!(cues.out_frame - cues.segue_frame <= 220, "{cues:?}");
}

#[test]
fn formats_that_cannot_be_measured_are_refused() {
    for (rate, channels) in [(RATE, 0), (RATE, 65), (0, 2), (8, 2)] {
        assert_eq!(
            Meter::new(rate, channels).err(),
            Some(UnsupportedFormat {
                sample_rate: rate,
                channels
            })
        );
    }
}
