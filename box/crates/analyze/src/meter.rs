//! Every measurement of the analysis, on frames that are already decoded.
//!
//! The meter never touches a file: feed it interleaved frames with [`Meter::add`], read the
//! result with [`Meter::finish`]. Positions are frame numbers, so a test can say exactly
//! where a tone starts and check that the meter found that frame.
//!
//! Memory: one number per 10 ms of audio (about 1.5 MB per hour) for the segue point, two
//! more per 10 ms for the waveform (about 3 MB per hour), plus what the loudness meter keeps
//! (one number per 100 ms). Everything else is a running sum.

use ebur128::{Channel, EbuR128, Mode};

/// A sample above this is audio, at or below it is silence: -60 dBFS.
pub const SILENCE: f32 = 0.001;
/// The next item starts once the level stays this far below the item's programme level.
pub const SEGUE_BELOW_PROGRAMME_DB: f64 = 15.0;
/// A sample at or above this counts as full scale (16-bit full scale is 0.99997).
pub const FULL_SCALE: f32 = 0.999;
/// This many full-scale samples in a row on one channel are a clipped run, not a peak.
pub const CLIP_RUN: u64 = 3;

/// The level envelope is kept in slices of this length.
const SLICE_MS: u64 = 10;
/// The waveform is kept in steps of this length, exactly: a step ends at the frame nearest to
/// its time, so that a point of the waveform lies where its milliseconds say at any rate.
pub const WAVE_STEP_MS: u64 = 10;
/// Programme level: 400 ms windows every 100 ms, gated like BS.1770 (absolute, then relative).
const PROGRAMME_WINDOW: usize = 40;
const PROGRAMME_HOP: usize = 10;
const ABSOLUTE_GATE_DB: f64 = -70.0;
const RELATIVE_GATE_DB: f64 = -10.0;
/// The segue point looks this far ahead: 100 ms.
const SEGUE_WINDOW: usize = 10;

/// The meter could not be set up for this format.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnsupportedFormat {
    pub sample_rate: u32,
    pub channels: usize,
}

/// One channel over the whole file. `None` is digital silence (minus infinity).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ChannelLevels {
    pub rms_dbfs: Option<f64>,
    pub peak_dbfs: Option<f64>,
}

/// Runs of [`CLIP_RUN`] or more full-scale samples, counted per channel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Clipping {
    pub runs: u64,
    pub samples: u64,
    pub longest_run: u64,
}

/// Frame numbers. `out_frame` is one past the last audible frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cues {
    pub in_frame: u64,
    pub segue_frame: u64,
    pub out_frame: u64,
}

/// What [`Meter::finish`] returns.
#[derive(Debug, Clone, PartialEq)]
pub struct Levels {
    pub frames: u64,
    /// EBU R 128 integrated loudness; `None` when nothing passes the gate.
    pub integrated_lufs: Option<f64>,
    /// EBU R 128 loudness range; `None` together with the integrated loudness.
    pub range_lu: Option<f64>,
    /// The highest true peak of any channel; `None` for digital silence.
    pub true_peak_dbtp: Option<f64>,
    pub channels: Vec<ChannelLevels>,
    /// Left against right, -1 to 1; `None` unless there are two channels with signal on both.
    pub correlation: Option<f64>,
    pub clipping: Clipping,
    /// `None` when no sample is above [`SILENCE`].
    pub cues: Option<Cues>,
    /// The longest silence between cue in and cue out, in frames, and the frame where it starts.
    pub longest_gap: u64,
    pub longest_gap_at: u64,
    /// The level through time, one step per [`WAVE_STEP_MS`] (the last may be shorter).
    pub wave: Wave,
}

/// The level through time in steps of [`WAVE_STEP_MS`]: the loudest sample of any channel
/// and the mean square of all channels, per step. Both are linear: 1.0 is full scale.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Wave {
    pub peak: Vec<f32>,
    pub mean_square: Vec<f32>,
}

#[derive(Debug, Clone, Copy, Default)]
struct ChannelSums {
    squares: f64,
    peak: f32,
    clip_run: u64,
}

/// Measures a stream of interleaved frames.
pub struct Meter {
    channels: usize,
    r128: EbuR128,
    frames: u64,
    sums: Vec<ChannelSums>,
    /// Sum of left times right, for the correlation of a stereo file.
    cross: f64,
    clipping: Clipping,
    first_audible: Option<u64>,
    last_audible: u64,
    longest_gap: u64,
    longest_gap_at: u64,
    slice_frames: u64,
    slice_fill: u64,
    slice_squares: f64,
    /// Mean square per sample of each finished slice.
    slices: Vec<f32>,
    sample_rate: u64,
    /// The frame where the waveform's step under way ends.
    wave_end: u64,
    wave_fill: u64,
    wave_peak: f32,
    wave_squares: f64,
    wave: Wave,
}

impl std::fmt::Debug for Meter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Meter")
            .field("channels", &self.channels)
            .field("frames", &self.frames)
            .field("slices", &self.slices.len())
            .finish_non_exhaustive()
    }
}

impl Meter {
    pub fn new(sample_rate: u32, channels: usize) -> Result<Self, UnsupportedFormat> {
        let unsupported = UnsupportedFormat {
            sample_rate,
            channels,
        };
        let channel_count = u32::try_from(channels).map_err(|_| unsupported)?;
        let mut r128 = EbuR128::new(
            channel_count,
            sample_rate,
            Mode::I | Mode::LRA | Mode::TRUE_PEAK,
        )
        .map_err(|_| unsupported)?;
        if channels == 1 {
            // The engine plays a mono file on both sides, so it is as loud as two channels.
            r128.set_channel(0, Channel::DualMono)
                .map_err(|_| unsupported)?;
        }
        let slice_frames = (u64::from(sample_rate) * SLICE_MS / 1000).max(1);
        Ok(Self {
            channels,
            r128,
            frames: 0,
            sums: vec![ChannelSums::default(); channels],
            cross: 0.0,
            clipping: Clipping::default(),
            first_audible: None,
            last_audible: 0,
            longest_gap: 0,
            longest_gap_at: 0,
            slice_frames,
            slice_fill: 0,
            slice_squares: 0.0,
            slices: Vec::new(),
            sample_rate: u64::from(sample_rate),
            wave_end: wave_step_end(u64::from(sample_rate), 0),
            wave_fill: 0,
            wave_peak: 0.0,
            wave_squares: 0.0,
            wave: Wave::default(),
        })
    }

    /// Adds whole frames; samples past the last whole frame are ignored. Samples must be finite.
    pub fn add(&mut self, interleaved: &[f32]) {
        let whole = interleaved.len() - interleaved.len() % self.channels;
        let Some(interleaved) = interleaved.get(..whole) else {
            return;
        };
        // The only error is a wrong channel count, and the slice holds whole frames.
        let _ = self.r128.add_frames_f32(interleaved);

        for frame in interleaved.chunks_exact(self.channels) {
            let mut audible = false;
            let mut squares = 0.0_f64;
            for (sample, sums) in frame.iter().zip(self.sums.iter_mut()) {
                let level = sample.abs();
                let square = f64::from(*sample) * f64::from(*sample);
                sums.squares += square;
                squares += square;
                if level > sums.peak {
                    sums.peak = level;
                }
                if level > self.wave_peak {
                    self.wave_peak = level;
                }
                if level > SILENCE {
                    audible = true;
                }
                if level >= FULL_SCALE {
                    sums.clip_run += 1;
                } else if sums.clip_run > 0 {
                    self.clipping.close_run(sums.clip_run);
                    sums.clip_run = 0;
                }
            }
            if let [left, right] = frame {
                self.cross += f64::from(*left) * f64::from(*right);
            }

            if audible {
                if self.first_audible.is_some() {
                    let gap = self.frames - self.last_audible - 1;
                    if gap > self.longest_gap {
                        self.longest_gap = gap;
                        self.longest_gap_at = self.last_audible + 1;
                    }
                } else {
                    self.first_audible = Some(self.frames);
                }
                self.last_audible = self.frames;
            }

            self.slice_squares += squares;
            self.slice_fill += 1;
            if self.slice_fill == self.slice_frames {
                self.close_slice();
            }
            self.wave_squares += squares;
            self.wave_fill += 1;
            self.frames += 1;
            if self.frames >= self.wave_end {
                self.close_wave_step();
            }
        }
    }

    /// The measurements of everything added.
    #[must_use]
    pub fn finish(mut self) -> Levels {
        if self.slice_fill > 0 {
            // The last slice is short: the missing frames count as silence.
            self.close_slice();
        }
        if self.wave_fill > 0 {
            // The last step is short and says what it holds.
            self.close_wave_step();
        }
        for sums in &mut self.sums {
            if sums.clip_run > 0 {
                self.clipping.close_run(sums.clip_run);
                sums.clip_run = 0;
            }
        }

        let frames = self.frames;
        let channels = self
            .sums
            .iter()
            .map(|sums| ChannelLevels {
                rms_dbfs: (frames > 0)
                    .then(|| energy_db(sums.squares / count(frames)))
                    .flatten(),
                peak_dbfs: amplitude_db(f64::from(sums.peak)),
            })
            .collect();

        let correlation = match self.sums.as_slice() {
            [left, right] if left.squares > 0.0 && right.squares > 0.0 => {
                Some((self.cross / (left.squares * right.squares).sqrt()).clamp(-1.0, 1.0))
            }
            _ => None,
        };

        let integrated_lufs = self.r128.loudness_global().ok().filter(|l| l.is_finite());
        let range_lu = integrated_lufs
            .and_then(|_| self.r128.loudness_range().ok())
            .filter(|l| l.is_finite());
        let true_peak = (0..self.channels)
            .filter_map(|c| u32::try_from(c).ok())
            .filter_map(|c| self.r128.true_peak(c).ok())
            .fold(0.0_f64, f64::max);

        let cues = self.first_audible.map(|in_frame| {
            let out_frame = self.last_audible + 1;
            let segue_frame = segue_slice(&self.slices)
                .map_or(out_frame, |slice| slice as u64 * self.slice_frames)
                .clamp(in_frame, out_frame);
            Cues {
                in_frame,
                segue_frame,
                out_frame,
            }
        });

        Levels {
            frames,
            integrated_lufs,
            range_lu,
            true_peak_dbtp: amplitude_db(true_peak),
            channels,
            correlation,
            clipping: self.clipping,
            cues,
            longest_gap: self.longest_gap,
            longest_gap_at: self.longest_gap_at,
            wave: self.wave,
        }
    }

    fn close_wave_step(&mut self) {
        let samples = count(self.wave_fill * self.channels as u64);
        self.wave.peak.push(self.wave_peak);
        #[allow(
            clippy::cast_possible_truncation,
            reason = "a mean square of samples is far inside f32's range"
        )]
        self.wave
            .mean_square
            .push((self.wave_squares / samples) as f32);
        self.wave_fill = 0;
        self.wave_peak = 0.0;
        self.wave_squares = 0.0;
        self.wave_end = wave_step_end(self.sample_rate, self.wave.peak.len() as u64);
    }

    fn close_slice(&mut self) {
        let samples = count(self.slice_frames * self.channels as u64);
        // f32 is plenty for a level and halves the memory of an hour-long file.
        #[allow(
            clippy::cast_possible_truncation,
            reason = "a mean square of samples is far inside f32's range"
        )]
        self.slices.push((self.slice_squares / samples) as f32);
        self.slice_squares = 0.0;
        self.slice_fill = 0;
    }
}

impl Clipping {
    fn close_run(&mut self, run: u64) {
        if run >= CLIP_RUN {
            self.runs += 1;
            self.samples += run;
            self.longest_run = self.longest_run.max(run);
        }
    }
}

/// The frame where step `index` of the waveform ends: the frame nearest to its time.
fn wave_step_end(sample_rate: u64, index: u64) -> u64 {
    ((index + 1) * WAVE_STEP_MS * sample_rate + 500) / 1000
}

/// The slice where the next item should start: after it, no 100 ms stretch comes within
/// [`SEGUE_BELOW_PROGRAMME_DB`] of the programme level again. `None` for silence.
fn segue_slice(slices: &[f32]) -> Option<usize> {
    let total = Totals::of(slices);
    let threshold = programme_energy(&total)? * db_to_energy(-SEGUE_BELOW_PROGRAMME_DB);
    (0..slices.len())
        .rev()
        .find(|&start| total.mean(start, SEGUE_WINDOW) >= threshold)
        .map(|last| last + 1)
}

/// The level the item plays at: the mean of its 400 ms windows, without the quiet ones.
/// The same two gates as BS.1770, on plain (unweighted) energy.
fn programme_energy(total: &Totals) -> Option<f64> {
    let slices = total.len();
    if slices == 0 {
        return None;
    }
    let last_start = slices.saturating_sub(PROGRAMME_WINDOW);
    let windows = || {
        (0..=last_start)
            .step_by(PROGRAMME_HOP)
            .map(|start| total.mean(start, PROGRAMME_WINDOW.min(slices)))
    };
    let absolute = db_to_energy(ABSOLUTE_GATE_DB);
    let ungated = mean(windows().filter(|&energy| energy >= absolute))?;
    let relative = ungated * db_to_energy(RELATIVE_GATE_DB);
    mean(windows().filter(|&energy| energy >= absolute && energy >= relative))
}

/// Running totals of the slices, so the mean of any window is one subtraction.
struct Totals(Vec<f64>);

impl Totals {
    fn of(slices: &[f32]) -> Self {
        let mut totals = Vec::with_capacity(slices.len() + 1);
        let mut sum = 0.0_f64;
        totals.push(sum);
        for slice in slices {
            sum += f64::from(*slice);
            totals.push(sum);
        }
        Self(totals)
    }

    fn len(&self) -> usize {
        self.0.len() - 1
    }

    /// The mean energy of `length` slices from `start`; slices past the end are silence.
    fn mean(&self, start: usize, length: usize) -> f64 {
        let end = (start + length).min(self.len());
        match (self.0.get(start), self.0.get(end)) {
            (Some(from), Some(to)) if length > 0 => (to - from) / count(length as u64),
            _ => 0.0,
        }
    }
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, values) = values.fold((0.0_f64, 0_u64), |(sum, values), v| (sum + v, values + 1));
    (values > 0).then(|| sum / count(values))
}

/// A count of frames or slices as a float. Exact up to 2^53, which is 5,000 years of audio.
#[allow(clippy::cast_precision_loss, reason = "no file holds 2^53 frames")]
fn count(n: u64) -> f64 {
    n as f64
}

fn db_to_energy(db: f64) -> f64 {
    10.0_f64.powf(db / 10.0)
}

/// A mean square as dBFS; `None` for zero.
fn energy_db(energy: f64) -> Option<f64> {
    (energy > 0.0).then(|| 10.0 * energy.log10())
}

/// An amplitude as dBFS; `None` for zero.
fn amplitude_db(amplitude: f64) -> Option<f64> {
    (amplitude > 0.0).then(|| 20.0 * amplitude.log10())
}

#[cfg(test)]
mod tests;
