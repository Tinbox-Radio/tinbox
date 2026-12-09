//! The decoder on real files: the committed fixtures (see `fixtures/make-fixtures.sh`) and
//! WAV files written by the tests themselves.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::cast_precision_loss,
    reason = "tests report problems by panicking"
)]

use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
};

use tinbox_audio::{AudioError, Decoder, StreamInfo};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name)
}

/// A path for a file this test writes, unique to the test.
fn scratch(name: &str) -> PathBuf {
    Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("audio-decode-{name}"))
}

fn decode_all(decoder: &mut Decoder) -> Vec<f32> {
    let mut all = Vec::new();
    let mut block = Vec::new();
    while decoder.next_block(&mut block).unwrap() {
        assert!(!block.is_empty(), "a block is never empty");
        all.extend_from_slice(&block);
    }
    all
}

fn write_wav(path: &Path, channels: u16, sample_rate: u32, samples: &[i16]) {
    let spec = hound::WavSpec {
        channels,
        sample_rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut writer = hound::WavWriter::create(path, spec).unwrap();
    for sample in samples {
        writer.write_sample(*sample).unwrap();
    }
    writer.finalize().unwrap();
}

#[test]
fn a_wav_file_comes_back_sample_for_sample() {
    let path = scratch("exact.wav");
    // Every 16-bit value from the lowest to the highest, alternating sides.
    let written: Vec<i16> = (i16::MIN..=i16::MAX).collect();
    write_wav(&path, 2, 48_000, &written);

    let mut decoder = Decoder::open(&path).unwrap();
    assert_eq!(
        decoder.info(),
        &StreamInfo {
            container: "wave",
            codec: "pcm_s16le",
            lossy: false,
            sample_rate: 48_000,
            channels: 2,
        }
    );
    let audio = decode_all(&mut decoder);
    let expected: Vec<f32> = written.iter().map(|s| f32::from(*s) / 32_768.0).collect();
    assert_eq!(audio, expected);
    assert_eq!(decoder.frames(), 32_768);
    assert_eq!(decoder.coded_bytes(), 65_536 * 2);
    assert_eq!(decoder.damaged_packets(), 0);
}

#[test]
fn every_format_the_library_may_hold_decodes() {
    // (file, container, codec, lossy, frames, channels, rate). The source is 88,200 frames.
    let cases = [
        ("tone.flac", "flac", "flac", false, 88_200, 2, 44_100),
        ("tone.mp3", "mp3", "mp3", true, 88_200, 2, 44_100),
        ("tone.mp2", "mp2", "mp2", true, 88_704, 2, 44_100),
        ("tone.ogg", "ogg", "vorbis", true, 88_200, 2, 44_100),
        ("tone.aiff", "aiff", "pcm_s16be", false, 2_000, 1, 8_000),
    ];
    for (file, container, codec, lossy, frames, channels, rate) in cases {
        let mut decoder = Decoder::open(&fixture(file)).unwrap();
        assert_eq!(
            decoder.info(),
            &StreamInfo {
                container,
                codec,
                lossy,
                sample_rate: rate,
                channels,
            },
            "{file}"
        );
        let audio = decode_all(&mut decoder);
        assert_eq!(audio.len(), frames * channels, "{file}");
        assert_eq!(decoder.frames(), frames as u64, "{file}");
        assert_eq!(decoder.damaged_packets(), 0, "{file}");
        assert!(decoder.coded_bytes() > 0, "{file}");
        // The tone peaks at half scale in every format, give or take the codec.
        let peak = audio.iter().fold(0.0_f32, |peak, s| peak.max(s.abs()));
        assert!((0.4..0.6).contains(&peak), "{file} peaks at {peak}");
    }
}

#[test]
fn an_mp3_starts_on_the_same_frame_as_its_source() {
    // Gapless: the encoder's delay is trimmed, so the tone that starts at frame 8,820 (0.2 s)
    // in the source starts there in the MP3 too. Without trimming it would be 1,105 frames late.
    let first_loud = |file: &str| {
        let mut decoder = Decoder::open(&fixture(file)).unwrap();
        let audio = decode_all(&mut decoder);
        audio
            .chunks_exact(2)
            .position(|frame| frame.iter().any(|s| s.abs() > 0.01))
            .unwrap()
    };
    let source = first_loud("tone.flac");
    let mp3 = first_loud("tone.mp3");
    assert!(
        (8_820..8_830).contains(&source),
        "source starts at {source}"
    );
    assert!(
        source.abs_diff(mp3) < 45,
        "mp3 starts at {mp3}, source at {source}"
    );
}

#[test]
fn the_extension_is_only_a_hint() {
    let path = scratch("really-an-mp3.wav");
    fs::copy(fixture("tone.mp3"), &path).unwrap();
    let decoder = Decoder::open(&path).unwrap();
    assert_eq!(decoder.info().codec, "mp3");
}

#[test]
fn a_file_in_memory_decodes_like_a_file_on_disk() {
    let bytes = fs::read(fixture("tone.mp3")).unwrap();
    let mut from_memory = Decoder::from_source(Box::new(Cursor::new(bytes)), None).unwrap();
    let mut from_disk = Decoder::open(&fixture("tone.mp3")).unwrap();
    assert_eq!(decode_all(&mut from_memory), decode_all(&mut from_disk));
}

#[test]
fn one_buffer_is_enough_for_a_whole_file() {
    let mut decoder = Decoder::open(&fixture("tone.mp3")).unwrap();
    let mut block = Vec::new();
    let mut largest = 0;
    let mut blocks = 0;
    while decoder.next_block(&mut block).unwrap() {
        largest = largest.max(block.len());
        blocks += 1;
    }
    assert!(blocks > 50, "decoded in {blocks} blocks, not in one piece");
    // An MP3 frame is 1,152 stereo frames; the buffer never had to be larger than one packet.
    assert_eq!(largest, 1_152 * 2);
    assert!(block.capacity() < 4 * largest);
    // After the end, it stays at the end.
    assert!(!decoder.next_block(&mut block).unwrap());
    assert!(block.is_empty());
}

#[test]
fn formats_without_a_decoder_are_refused_as_unsupported() {
    // Windows Media Audio has no decoder. AAC has one that is switched off until its patent
    // licence is taken (see the workspace Cargo.toml); this test changes on that day.
    for file in ["tone.wma", "tone.m4a"] {
        match Decoder::open(&fixture(file)) {
            Err(AudioError::Unsupported(_)) => {}
            other => panic!("{file}: expected Unsupported, got {other:?}"),
        }
    }
}

#[test]
fn text_and_empty_files_are_not_audio() {
    let text = scratch("notes.mp3");
    fs::write(
        &text,
        "This is not an MP3, whatever the name says.\n".repeat(200),
    )
    .unwrap();
    let empty = scratch("empty.wav");
    fs::write(&empty, b"").unwrap();
    for path in [text, empty] {
        match Decoder::open(&path) {
            Err(AudioError::Unsupported(_)) => {}
            other => panic!("{}: expected Unsupported, got {other:?}", path.display()),
        }
    }
}

#[test]
fn a_missing_file_is_a_read_error() {
    match Decoder::open(&scratch("never-written.mp3")) {
        Err(AudioError::Io(e)) => assert_eq!(e.kind(), std::io::ErrorKind::NotFound),
        other => panic!("expected Io, got {other:?}"),
    }
}

#[test]
fn a_file_cut_short_plays_up_to_the_cut() {
    let bytes = fs::read(fixture("tone.mp3")).unwrap();
    let path = scratch("cut.mp3");
    fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();

    let mut decoder = Decoder::open(&path).unwrap();
    let audio = decode_all(&mut decoder);
    let frames = audio.len() / 2;
    assert!(
        (35_000..50_000).contains(&frames),
        "half the bytes gave {frames} frames"
    );
}

#[test]
fn a_wav_header_with_no_frames_is_no_audio() {
    let path = scratch("header-only.wav");
    write_wav(&path, 2, 44_100, &[]);
    match Decoder::open(&path) {
        Err(AudioError::NoAudio) => {}
        other => panic!("expected NoAudio, got {other:?}"),
    }
}

#[test]
fn damage_in_the_middle_costs_a_moment_not_the_file() {
    let mut bytes = fs::read(fixture("tone.mp3")).unwrap();
    let middle = bytes.len() / 2;
    // Overwrite about three MP3 frames with a pattern that is neither audio nor a frame header.
    for (byte, filler) in bytes[middle..middle + 1_000]
        .iter_mut()
        .zip((0_u8..7).cycle())
    {
        *byte = filler;
    }
    let path = scratch("scratched.mp3");
    fs::write(&path, &bytes).unwrap();

    let mut decoder = Decoder::open(&path).unwrap();
    let audio = decode_all(&mut decoder);
    let frames = audio.len() / 2;
    assert!(
        (80_000..=88_200).contains(&frames),
        "{frames} frames survived of 88,200"
    );
    assert!(audio.iter().all(|s| s.is_finite()));
}

#[test]
fn nan_and_infinity_in_a_float_file_become_silence() {
    let path = scratch("poisoned.wav");
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 44_100,
        bits_per_sample: 32,
        sample_format: hound::SampleFormat::Float,
    };
    let mut writer = hound::WavWriter::create(&path, spec).unwrap();
    for sample in [0.25_f32, f32::NAN, f32::INFINITY, f32::NEG_INFINITY, -0.5] {
        writer.write_sample(sample).unwrap();
    }
    writer.finalize().unwrap();

    let mut decoder = Decoder::open(&path).unwrap();
    assert_eq!(decode_all(&mut decoder), [0.25, 0.0, 0.0, 0.0, -0.5]);
}
