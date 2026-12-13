//! The analysis from file to JSON: the audio fixtures of `tinbox-audio`, files written here,
//! and the command-line program itself.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    reason = "tests report problems by panicking"
)]

use std::{
    f64::consts::PI,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tinbox_analyze::{ANALYSIS_VERSION, AnalyzeError, analyze_file};
use tinbox_contract::box_v1::{AudioAnalysis, AudioMeasurement, AudioUnreadableReason};

fn audio_fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../audio/tests/fixtures")
        .join(name)
}

fn golden(name: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/contract/fixtures")
        .join(format!("{name}.json"));
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

fn scratch(name: &str) -> PathBuf {
    Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("analyze-{name}"))
}

fn measured(path: &Path) -> AudioMeasurement {
    match analyze_file(path).unwrap() {
        AudioAnalysis::Measurement(m) => m,
        AudioAnalysis::Unreadable(u) => panic!("{} is unreadable: {u:?}", path.display()),
    }
}

/// Writes a 16-bit WAV file from one closure per frame: `(frame number) -> [left, right]`.
fn write_stereo_wav(path: &Path, sample_rate: u32, frames: usize, f: impl Fn(usize) -> [f64; 2]) {
    let spec = hound::WavSpec {
        channels: 2,
        sample_rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut writer = hound::WavWriter::create(path, spec).unwrap();
    for frame in 0..frames {
        for sample in f(frame) {
            writer
                .write_sample((sample * 32_767.0).round().clamp(-32_768.0, 32_767.0) as i16)
                .unwrap();
        }
    }
    writer.finalize().unwrap();
}

/// Equal, where a level may differ by 0.02 dB: the last digit of a logarithm is not the
/// same on every processor, and it must not fail the build on somebody's laptop.
fn assert_close(actual: &Value, expected: &Value, at: &str) {
    match (actual, expected) {
        (Value::Object(a), Value::Object(e)) => {
            let keys = |m: &serde_json::Map<String, Value>| m.keys().cloned().collect::<Vec<_>>();
            assert_eq!(keys(a), keys(e), "keys at {at}");
            for (key, value) in a {
                assert_close(value, &e[key], &format!("{at}.{key}"));
            }
        }
        (Value::Array(a), Value::Array(e)) => {
            assert_eq!(a.len(), e.len(), "length at {at}");
            for (i, (a, e)) in a.iter().zip(e).enumerate() {
                assert_close(a, e, &format!("{at}[{i}]"));
            }
        }
        // A waveform's level is a byte per half decibel: one may land a step away elsewhere.
        (Value::String(a), Value::String(e)) if at.starts_with("$.waveform.") => {
            let (a, e) = (STANDARD.decode(a).unwrap(), STANDARD.decode(e).unwrap());
            assert_eq!(a.len(), e.len(), "length at {at}");
            for (i, (a, e)) in a.iter().zip(&e).enumerate() {
                assert!(a.abs_diff(*e) <= 1, "{at}[{i}]: {a} is not {e}");
            }
        }
        (Value::Number(a), Value::Number(e)) if a.is_f64() || e.is_f64() => {
            let (a, e) = (a.as_f64().unwrap(), e.as_f64().unwrap());
            assert!((a - e).abs() <= 0.02, "{at}: {a} is not {e}");
        }
        _ => assert_eq!(actual, expected, "at {at}"),
    }
}

#[test]
fn the_golden_measurement_is_what_the_analysis_says_about_the_mp3_fixture() {
    let analysis = analyze_file(&audio_fixture("tone.mp3")).unwrap();
    let actual = serde_json::to_value(&analysis).unwrap();
    let expected = golden("AudioAnalysis.measured");
    assert_close(&actual, &expected, "$");
    assert_eq!(expected["analysisVersion"], json!(ANALYSIS_VERSION));
}

#[test]
fn the_golden_unreadable_result_is_what_the_analysis_says_about_the_wma_fixture() {
    let analysis = analyze_file(&audio_fixture("tone.wma")).unwrap();
    assert_eq!(
        serde_json::to_value(&analysis).unwrap(),
        golden("AudioAnalysis.unreadable")
    );
}

#[test]
fn a_lossless_copy_and_its_source_measure_the_same() {
    // The FLAC fixture is the source of every other fixture: 0.2 s silence, 1.6 s of tone
    // at -6 dBFS that fades out over its last 0.8 s, 0.2 s silence.
    let m = measured(&audio_fixture("tone.flac"));
    assert_eq!(m.duration_ms, 2_000);
    assert_eq!(m.format.codec.as_str(), "flac");
    assert!(!m.format.lossy);
    assert_eq!(m.format.sample_rate.get(), 44_100);
    assert_eq!(m.format.channels.get(), 2);
    assert_eq!(m.damaged_packets, 0);

    let cues = m.cues.unwrap();
    assert_eq!(cues.in_ms, 200);
    // The linear fade is 15 dB down (0.18 of full level) 0.66 s into its 0.8 s.
    assert!((1_600..=1_680).contains(&cues.segue_ms), "{cues:?}");
    assert!((1_790..=1_800).contains(&cues.out_ms), "{cues:?}");

    assert_eq!(m.channels.len(), 2);
    assert_eq!(m.channels[0].peak_dbfs, Some(-6.0));
    // 440 Hz on one side and 660 Hz on the other have nothing in common.
    assert_eq!(m.correlation, Some(0.0));
    assert_eq!(m.clipping.runs, 0);
    assert_eq!(m.longest_gap_ms, 0);
    assert_eq!(m.longest_gap_at_ms, 0);
}

#[test]
fn every_lossy_copy_lands_within_half_a_db_and_15_ms_of_the_source() {
    let source = measured(&audio_fixture("tone.flac"));
    let source_cues = source.cues.unwrap();
    let source_loudness = source.loudness.integrated_lufs.unwrap();
    for (file, bitrate) in [
        ("tone.mp3", 90..=100),
        ("tone.mp2", 126..=130),
        ("tone.ogg", 20..=120),
    ] {
        let m = measured(&audio_fixture(file));
        assert!(m.format.lossy, "{file}");
        assert!(
            bitrate.contains(&m.format.bitrate_kbps),
            "{file}: {} kbit/s",
            m.format.bitrate_kbps
        );
        let loudness = m.loudness.integrated_lufs.unwrap();
        assert!(
            (loudness - source_loudness).abs() < 0.5,
            "{file}: {loudness} LUFS"
        );
        // MP2 carries its encoder's delay (11 ms); MP3 and Vorbis do not.
        let cues = m.cues.unwrap();
        assert!(
            cues.in_ms.abs_diff(source_cues.in_ms) <= 15,
            "{file}: {cues:?}"
        );
        assert!(
            cues.segue_ms.abs_diff(source_cues.segue_ms) <= 15,
            "{file}: {cues:?}"
        );
    }
}

#[test]
fn the_bit_rate_is_the_audio_not_the_file() {
    // The same MP3 with a megabyte of "cover art" glued on behind it: the file is 40 times
    // larger, the audio is not one bit better.
    let mut bytes = fs::read(audio_fixture("tone.mp3")).unwrap();
    bytes.extend(std::iter::repeat_n(0_u8, 1_000_000));
    let path = scratch("padded.mp3");
    fs::write(&path, &bytes).unwrap();
    let m = measured(&path);
    assert_eq!(m.file.size_bytes, 1_024_809);
    assert!(
        (90..=100).contains(&m.format.bitrate_kbps),
        "{:?}",
        m.format
    );
}

#[test]
fn a_flipped_channel_shows_as_correlation_minus_one() {
    let path = scratch("flipped.wav");
    write_stereo_wav(&path, 44_100, 44_100, |frame| {
        let sample = 0.5 * (2.0 * PI * 440.0 * frame as f64 / 44_100.0).sin();
        [sample, -sample]
    });
    let m = measured(&path);
    assert_eq!(m.correlation, Some(-1.0));
    assert_eq!(m.format.codec.as_str(), "pcm_s16le");
    assert_eq!(m.format.container.as_str(), "wave");
    assert_eq!(m.format.bitrate_kbps, 1_411);
}

#[test]
fn a_clipped_file_reports_its_runs() {
    let path = scratch("clipped.wav");
    // A 441 Hz sine pushed 6 dB past full scale: both sides flatten on every half wave.
    write_stereo_wav(&path, 44_100, 44_100, |frame| {
        let sample = 2.0 * (2.0 * PI * 441.0 * frame as f64 / 44_100.0).sin();
        [sample.clamp(-1.0, 1.0); 2]
    });
    let m = measured(&path);
    // 441 waves, two flat tops each, two channels.
    assert!(
        (1_760..=1_766).contains(&m.clipping.runs),
        "{:?}",
        m.clipping
    );
    // The sine is above half its peak for a third of each half wave: 33 samples.
    assert!(
        (32..=35).contains(&m.clipping.longest_run_samples),
        "{:?}",
        m.clipping
    );
    assert_eq!(m.channels[0].peak_dbfs, Some(0.0));
}

#[test]
fn a_silent_file_is_measured_and_has_no_cues() {
    let path = scratch("silent.wav");
    write_stereo_wav(&path, 44_100, 22_050, |_| [0.0, 0.0]);
    let m = measured(&path);
    assert_eq!(m.duration_ms, 500);
    assert!(m.cues.is_none());
    assert_eq!(m.loudness.integrated_lufs, None);
    assert_eq!(m.loudness.true_peak_dbtp, None);
    assert_eq!(m.channels[0].rms_dbfs, None);
    // Minus infinity is null on the wire, never a number JSON cannot hold.
    let text = serde_json::to_string(&AudioAnalysis::Measurement(m)).unwrap();
    assert!(text.contains(r#""integratedLufs":null"#), "{text}");
}

#[test]
fn dead_air_inside_a_file_is_reported_with_its_place() {
    let path = scratch("gap.wav");
    // 1 s of tone, 2.5 s of nothing, 1 s of tone.
    write_stereo_wav(&path, 44_100, 198_450, |frame| {
        let seconds = frame as f64 / 44_100.0;
        if (1.0..3.5).contains(&seconds) {
            [0.0, 0.0]
        } else {
            [0.5 * (2.0 * PI * 440.0 * seconds).sin(); 2]
        }
    });
    let m = measured(&path);
    assert!(
        (2_499..=2_502).contains(&m.longest_gap_ms),
        "{}",
        m.longest_gap_ms
    );
    assert!(
        (999..=1_001).contains(&m.longest_gap_at_ms),
        "{}",
        m.longest_gap_at_ms
    );
}

#[test]
fn what_is_not_audio_is_unreadable_with_its_hash() {
    let path = scratch("notes.mp3");
    fs::write(&path, "not audio\n".repeat(500)).unwrap();
    match analyze_file(&path).unwrap() {
        AudioAnalysis::Unreadable(u) => {
            assert_eq!(u.reason, AudioUnreadableReason::Unsupported);
            assert_eq!(u.file.size_bytes, 5_000);
            assert_eq!(u.file.sha256.len(), 64);
            assert_eq!(u.analysis_version.get(), ANALYSIS_VERSION);
        }
        AudioAnalysis::Measurement(m) => panic!("text measured as audio: {m:?}"),
    }
}

#[test]
fn a_wav_header_without_audio_is_unreadable_as_no_audio() {
    let path = scratch("header-only.wav");
    write_stereo_wav(&path, 44_100, 0, |_| [0.0, 0.0]);
    match analyze_file(&path).unwrap() {
        AudioAnalysis::Unreadable(u) => assert_eq!(u.reason, AudioUnreadableReason::NoAudio),
        AudioAnalysis::Measurement(m) => panic!("measured: {m:?}"),
    }
}

#[test]
fn the_hash_is_the_sha_256_of_the_bytes() {
    // SHA-256 of "abc", from FIPS 180-2.
    let path = scratch("abc.txt");
    fs::write(&path, "abc").unwrap();
    let AudioAnalysis::Unreadable(u) = analyze_file(&path).unwrap() else {
        panic!("three letters measured as audio");
    };
    assert_eq!(
        u.file.sha256.as_str(),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(u.file.size_bytes, 3);
}

#[test]
fn a_missing_file_is_an_error_not_a_result() {
    match analyze_file(&scratch("never-written.mp3")) {
        Err(AnalyzeError::Io(e)) => assert_eq!(e.kind(), std::io::ErrorKind::NotFound),
        other => panic!("expected an I/O error, got {other:?}"),
    }
}

fn run(arguments: &[&Path]) -> (Option<i32>, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_tinbox-analyze"))
        .args(arguments)
        .output()
        .unwrap();
    (
        output.status.code(),
        String::from_utf8(output.stdout).unwrap(),
        String::from_utf8(output.stderr).unwrap(),
    )
}

#[test]
fn the_program_prints_one_line_of_json_per_file_in_order() {
    let (code, out, err) = run(&[
        &audio_fixture("tone.flac"),
        &audio_fixture("tone.wma"),
        &audio_fixture("tone.mp3"),
    ]);
    assert_eq!(code, Some(0), "{err}");
    assert_eq!(err, "");
    let lines: Vec<AudioAnalysis> = out
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let kinds: Vec<&str> = lines
        .iter()
        .map(|analysis| match analysis {
            AudioAnalysis::Measurement(m) => m.format.codec.as_str(),
            AudioAnalysis::Unreadable(_) => "unreadable",
        })
        .collect();
    assert_eq!(kinds, ["flac", "unreadable", "mp3"]);
}

#[test]
fn the_program_goes_on_after_a_file_it_cannot_read_and_exits_with_1() {
    let missing = scratch("never-written.wav");
    let (code, out, err) = run(&[&missing, &audio_fixture("tone.mp3")]);
    assert_eq!(code, Some(1));
    assert_eq!(out.lines().count(), 1);
    assert!(
        err.contains("never-written.wav: cannot read the file"),
        "{err}"
    );
}

#[test]
fn the_program_without_files_explains_itself_and_exits_with_2() {
    let (code, out, err) = run(&[]);
    assert_eq!(code, Some(2));
    assert_eq!(out, "");
    assert!(err.starts_with("usage: tinbox-analyze"), "{err}");
}
