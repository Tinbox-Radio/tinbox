//! Audio analysis: what the library needs to know about a file before it goes on air.
//!
//! [`analyze_file`] decodes a file with the engine's own decoder ([`tinbox_audio`]) and
//! returns the contract's `AudioAnalysis`: loudness, where the audio starts and ends, where
//! the next item should start, and the numbers behind every file fault (left against right,
//! clipping, bit rate, dead air inside the file). It measures and does not judge: limits
//! live in the cloud, where a station can change them without decoding its library again.
//!
//! The intro (where the vocal starts) is not measured: no level tells a singer from a
//! guitar. It comes from the import or from a person.

pub mod meter;

use std::{
    fmt::{self, Write as _},
    fs::File,
    io::{self, Read},
    num::NonZeroU64,
    path::Path,
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
use tinbox_audio::{AudioError, Decoder};
use tinbox_contract::box_v1::{
    AnalysedCues, AudioAnalysis, AudioFormat, AudioMeasurement, AudioMeasurementKind,
    AudioUnreadable, AudioUnreadableKind, AudioUnreadableReason, ChannelLevel, Clipping, FileRef,
    Loudness, Waveform,
};

use crate::meter::{Levels, Meter, WAVE_STEP_MS, Wave};

/// Bump when a measurement changes meaning, together with `ANALYSIS_VERSION` in
/// `packages/contract/src/analysis.ts`. The golden fixture pins both.
pub const ANALYSIS_VERSION: u64 = 2;

/// A waveform has at most this many points: a song gets one per 20 ms, a two-hour show one
/// per 360 ms, and neither is more than 40 kB on the wire.
pub const WAVEFORM_POINTS: usize = 20_000;
/// The finest a waveform gets, in steps of the meter: 20 ms.
const WAVEFORM_LEAST_STEPS: usize = 2;

/// The analysis produced no result for this file.
#[derive(Debug)]
pub enum AnalyzeError {
    /// The file could not be read at all, so there is not even a hash to report.
    Io(io::Error),
    /// The result does not fit the contract. A bug here, never the file's fault.
    Contract(String),
}

impl fmt::Display for AnalyzeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "cannot read the file: {e}"),
            Self::Contract(what) => write!(f, "result does not fit the contract: {what}"),
        }
    }
}

impl std::error::Error for AnalyzeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(e) => Some(e),
            Self::Contract(_) => None,
        }
    }
}

impl From<io::Error> for AnalyzeError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

/// Analyses one file. A file that cannot be decoded is a result (`Unreadable`), not an
/// error: the library has to show it. Only a file that cannot be read is an error.
pub fn analyze_file(path: &Path) -> Result<AudioAnalysis, AnalyzeError> {
    let file = file_ref(path)?;
    let version = NonZeroU64::new(ANALYSIS_VERSION)
        .ok_or_else(|| AnalyzeError::Contract("analysis version is zero".to_owned()))?;

    let unreadable = |file: FileRef, reason: AudioUnreadableReason, detail: String| {
        AudioAnalysis::Unreadable(AudioUnreadable {
            kind: AudioUnreadableKind::Unreadable,
            analysis_version: version,
            file,
            reason,
            detail,
        })
    };

    match measure(path) {
        Ok(measured) => Ok(AudioAnalysis::Measurement(measurement(
            version, file, &measured,
        )?)),
        Err(AudioError::Io(e)) => Err(AnalyzeError::Io(e)),
        Err(AudioError::Unsupported(detail)) => {
            Ok(unreadable(file, AudioUnreadableReason::Unsupported, detail))
        }
        Err(AudioError::NoAudio) => Ok(unreadable(
            file,
            AudioUnreadableReason::NoAudio,
            AudioError::NoAudio.to_string(),
        )),
        Err(AudioError::Damaged(detail)) => {
            Ok(unreadable(file, AudioUnreadableReason::Damaged, detail))
        }
    }
}

/// A decoded file: its format and its levels.
struct Measured {
    container: &'static str,
    codec: &'static str,
    lossy: bool,
    sample_rate: u32,
    channels: usize,
    coded_bytes: u64,
    damaged_packets: u64,
    levels: Levels,
}

fn measure(path: &Path) -> Result<Measured, AudioError> {
    let mut decoder = Decoder::open(path)?;
    let info = decoder.info().clone();
    let mut meter = Meter::new(info.sample_rate, info.channels).map_err(|e| {
        AudioError::Unsupported(format!(
            "{} Hz with {} channels cannot be measured",
            e.sample_rate, e.channels
        ))
    })?;
    let mut block = Vec::new();
    while decoder.next_block(&mut block)? {
        meter.add(&block);
    }
    Ok(Measured {
        container: info.container,
        codec: info.codec,
        lossy: info.lossy,
        sample_rate: info.sample_rate,
        channels: info.channels,
        coded_bytes: decoder.coded_bytes(),
        damaged_packets: decoder.damaged_packets(),
        levels: meter.finish(),
    })
}

fn measurement(
    version: NonZeroU64,
    file: FileRef,
    measured: &Measured,
) -> Result<AudioMeasurement, AnalyzeError> {
    let contract = |what: &str| AnalyzeError::Contract(what.to_owned());
    let rate = u64::from(measured.sample_rate);
    let sample_rate = NonZeroU64::new(rate).ok_or_else(|| contract("sample rate is zero"))?;
    let channels =
        NonZeroU64::new(measured.channels as u64).ok_or_else(|| contract("no channels"))?;
    let ms = |frames: u64| (frames * 1000 + rate / 2) / rate;
    let levels = &measured.levels;
    let longest_gap_ms = ms(levels.longest_gap);

    Ok(AudioMeasurement {
        kind: AudioMeasurementKind::Measured,
        analysis_version: version,
        file,
        format: AudioFormat {
            container: measured
                .container
                .parse()
                .map_err(|_| contract("container name is empty"))?,
            codec: measured
                .codec
                .parse()
                .map_err(|_| contract("codec name is empty"))?,
            lossy: measured.lossy,
            sample_rate,
            channels,
            bitrate_kbps: bitrate_kbps(measured.coded_bytes, levels.frames, rate),
        },
        duration_ms: ms(levels.frames),
        damaged_packets: measured.damaged_packets,
        loudness: Loudness {
            integrated_lufs: levels.integrated_lufs.map(hundredths),
            range_lu: levels.range_lu.map(hundredths),
            true_peak_dbtp: levels.true_peak_dbtp.map(hundredths),
        },
        channels: levels
            .channels
            .iter()
            .map(|c| ChannelLevel {
                rms_dbfs: c.rms_dbfs.map(hundredths),
                peak_dbfs: c.peak_dbfs.map(hundredths),
            })
            .collect(),
        correlation: levels.correlation.map(thousandths),
        clipping: Clipping {
            runs: levels.clipping.runs,
            samples: levels.clipping.samples,
            longest_run_samples: levels.clipping.longest_run,
        },
        cues: levels.cues.map(|cues| AnalysedCues {
            in_ms: ms(cues.in_frame),
            segue_ms: ms(cues.segue_frame),
            out_ms: ms(cues.out_frame),
        }),
        longest_gap_ms,
        // Between two peaks of a wave there is always a "gap" of a few samples; it has no place.
        longest_gap_at_ms: if longest_gap_ms > 0 {
            ms(levels.longest_gap_at)
        } else {
            0
        },
        waveform: waveform(&levels.wave)?,
    })
}

/// The meter's steps put together into at most [`WAVEFORM_POINTS`] points, each level a byte.
fn waveform(wave: &Wave) -> Result<Waveform, AnalyzeError> {
    let steps = wave.peak.len();
    let per_point = steps.div_ceil(WAVEFORM_POINTS).max(WAVEFORM_LEAST_STEPS);
    let peak: Vec<u8> = wave
        .peak
        .chunks(per_point)
        .map(|chunk| level_byte(amplitude_db(chunk.iter().copied().fold(0.0_f32, f32::max))))
        .collect();
    let rms: Vec<u8> = wave
        .mean_square
        .chunks(per_point)
        .map(|chunk| {
            let sum: f64 = chunk.iter().map(|&square| f64::from(square)).sum();
            #[allow(clippy::cast_precision_loss, reason = "a chunk holds a few steps")]
            let mean = sum / chunk.len() as f64;
            level_byte((mean > 0.0).then(|| 10.0 * mean.log10()))
        })
        .collect();
    let point_ms = NonZeroU64::new(per_point as u64 * WAVE_STEP_MS)
        .ok_or_else(|| AnalyzeError::Contract("a waveform point takes no time".to_owned()))?;
    Ok(Waveform {
        point_ms,
        peak: STANDARD
            .encode(peak)
            .parse()
            .map_err(|_| AnalyzeError::Contract("the peaks are not base64".to_owned()))?,
        rms: STANDARD
            .encode(rms)
            .parse()
            .map_err(|_| AnalyzeError::Contract("the levels are not base64".to_owned()))?,
    })
}

fn amplitude_db(amplitude: f32) -> Option<f64> {
    (amplitude > 0.0).then(|| 20.0 * f64::from(amplitude).log10())
}

/// A level as the contract's byte: 255 is full scale, every step down half a decibel, and 0
/// is -127.5 dBFS or nothing at all.
fn level_byte(dbfs: Option<f64>) -> u8 {
    let Some(dbfs) = dbfs else { return 0 };
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "clamped to a byte first"
    )]
    let byte = (255.0 + 2.0 * dbfs).round().clamp(0.0, 255.0) as u8;
    byte
}

/// The file's SHA-256 and size, read in one pass with a fixed buffer.
fn file_ref(path: &Path) -> Result<FileRef, AnalyzeError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    let mut size_bytes = 0_u64;
    loop {
        let read = file.read(&mut buffer)?;
        let Some(chunk) = buffer.get(..read).filter(|chunk| !chunk.is_empty()) else {
            break;
        };
        hasher.update(chunk);
        size_bytes += read as u64;
    }
    let mut hex = String::with_capacity(64);
    for byte in hasher.finalize() {
        // Writing to a String cannot fail.
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(FileRef {
        sha256: hex
            .parse()
            .map_err(|_| AnalyzeError::Contract("SHA-256 is not 64 hex digits".to_owned()))?,
        size_bytes,
    })
}

/// Average bit rate of the coded audio in kbit/s, rounded.
fn bitrate_kbps(coded_bytes: u64, frames: u64, sample_rate: u64) -> u64 {
    if frames == 0 {
        return 0;
    }
    // bits per second = bytes * 8 / (frames / rate); u128 so that no file can overflow it.
    let bits_per_second =
        u128::from(coded_bytes) * 8 * u128::from(sample_rate) / u128::from(frames);
    u64::try_from((bits_per_second + 500) / 1000).unwrap_or(u64::MAX)
}

/// Levels are reported to 0.01 dB: finer is noise, and the JSON stays readable.
fn hundredths(value: f64) -> f64 {
    rounded(value, 100.0)
}

fn thousandths(value: f64) -> f64 {
    rounded(value, 1000.0)
}

fn rounded(value: f64, steps_per_unit: f64) -> f64 {
    // Adding zero turns a rounded "-0.0" into "0.0", which is what a person expects to read.
    (value * steps_per_unit).round() / steps_per_unit + 0.0
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "tests report problems by panicking")]

    use super::*;

    fn bytes(base64: &str) -> Vec<u8> {
        STANDARD.decode(base64).unwrap()
    }

    #[test]
    fn a_level_is_a_byte_per_half_decibel_below_full_scale() {
        assert_eq!(level_byte(Some(0.0)), 255);
        assert_eq!(level_byte(Some(3.0)), 255);
        assert_eq!(level_byte(Some(-6.0)), 243);
        assert_eq!(level_byte(Some(-127.5)), 0);
        assert_eq!(level_byte(Some(-200.0)), 0);
        assert_eq!(level_byte(None), 0);
    }

    #[test]
    fn a_song_gets_a_point_per_20_ms() {
        let wave = Wave {
            peak: vec![0.5, 1.0, 0.25, 0.0, 0.5],
            mean_square: vec![0.25, 0.25, 0.0, 0.0, 0.0],
        };
        let drawn = waveform(&wave).unwrap();
        assert_eq!(drawn.point_ms.get(), 20);
        // The last point is the one step that is left.
        assert_eq!(bytes(&drawn.peak), vec![255, 231, 243]);
        assert_eq!(bytes(&drawn.rms), vec![243, 0, 0]);
    }

    #[test]
    fn a_long_file_gets_longer_points_and_never_more_than_the_most() {
        // Ten minutes of steps is 60,000: three a point, 30 ms each, 20,000 points.
        let steps = 60_000;
        let wave = Wave {
            peak: vec![0.5; steps],
            mean_square: vec![0.25; steps],
        };
        let drawn = waveform(&wave).unwrap();
        assert_eq!(drawn.point_ms.get(), 30);
        assert_eq!(bytes(&drawn.peak).len(), WAVEFORM_POINTS);
        // One more step needs a fourth step a point.
        let wave = Wave {
            peak: vec![0.5; steps + 1],
            mean_square: vec![0.25; steps + 1],
        };
        let drawn = waveform(&wave).unwrap();
        assert_eq!(drawn.point_ms.get(), 40);
        assert_eq!(bytes(&drawn.rms).len(), 15_001);
    }

    #[test]
    fn an_empty_file_has_an_empty_waveform() {
        let drawn = waveform(&Wave::default()).unwrap();
        assert_eq!(drawn.peak.as_str(), "");
        assert_eq!(drawn.rms.as_str(), "");
    }
}
