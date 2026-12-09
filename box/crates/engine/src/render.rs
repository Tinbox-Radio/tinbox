//! Rendering without a sound card: a stretch of the day as fast as the machine goes, into
//! a file or into a test's hands. Nothing here sleeps or reads a clock, so a day takes
//! minutes and comes out the same every time.

use std::{fmt, io, path::Path};

use crate::{
    player::{Event, Player},
    source::Library,
    timing::{CHANNELS, FrameTime, SAMPLE_RATE},
};

/// Frames rendered per round.
pub const BLOCK: usize = 4_096;

/// The longest stretch one WAV file holds: its sizes are 32 bits, which at 16 bits stereo
/// is a little over six hours.
pub const MAX_WAV_FRAMES: u64 = (u32::MAX as u64 - 1_024) / (CHANNELS as u64 * 2);

/// Why a stretch was not rendered to a file.
#[derive(Debug)]
pub enum RenderError {
    /// More than [`MAX_WAV_FRAMES`].
    TooLong { frames: u64 },
    /// The file could not be written.
    Wav(hound::Error),
}

impl fmt::Display for RenderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLong { frames } => write!(
                f,
                "{} s does not fit in one WAV file ({} s at most)",
                frames / u64::from(SAMPLE_RATE),
                MAX_WAV_FRAMES / u64::from(SAMPLE_RATE)
            ),
            Self::Wav(e) => write!(f, "cannot write the file: {e}"),
        }
    }
}

impl std::error::Error for RenderError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Wav(e) => Some(e),
            Self::TooLong { .. } => None,
        }
    }
}

impl From<hound::Error> for RenderError {
    fn from(e: hound::Error) -> Self {
        Self::Wav(e)
    }
}

impl From<io::Error> for RenderError {
    fn from(e: io::Error) -> Self {
        Self::Wav(hound::Error::IoError(e))
    }
}

/// Renders `frames` frames from the instant `from`. Each block goes to `sink` as
/// interleaved stereo, each event to `on_event` as it happens.
pub fn render<L: Library, E>(
    player: &mut Player<L>,
    from: FrameTime,
    frames: u64,
    mut sink: impl FnMut(&[f32]) -> Result<(), E>,
    mut on_event: impl FnMut(Event),
) -> Result<(), E> {
    let mut block = vec![0.0; BLOCK * CHANNELS];
    let mut done = 0;
    while done < frames {
        let count = usize::try_from(frames - done).map_or(BLOCK, |left| left.min(BLOCK));
        let out = &mut block[..count * CHANNELS];
        player.render(from.plus(done), out);
        while let Some(event) = player.pop_event() {
            on_event(event);
        }
        sink(out)?;
        done += count as u64;
    }
    Ok(())
}

/// Renders `frames` frames from the instant `from` into a 16-bit stereo WAV file at 48 kHz.
pub fn render_to_wav<L: Library>(
    player: &mut Player<L>,
    from: FrameTime,
    frames: u64,
    path: &Path,
    on_event: impl FnMut(Event),
) -> Result<(), RenderError> {
    if frames > MAX_WAV_FRAMES {
        return Err(RenderError::TooLong { frames });
    }
    let spec = hound::WavSpec {
        channels: 2,
        sample_rate: SAMPLE_RATE,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut writer = hound::WavWriter::create(path, spec)?;
    render(
        player,
        from,
        frames,
        |block| {
            for sample in block {
                writer.write_sample(to_16_bits(*sample))?;
            }
            Ok::<(), hound::Error>(())
        },
        on_event,
    )?;
    writer.finalize()?;
    Ok(())
}

/// A sample between -1 and 1 as 16 bits. The player never gives more than full scale.
fn to_16_bits(sample: f32) -> i16 {
    let scaled = (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round();
    #[expect(
        clippy::cast_possible_truncation,
        reason = "clamped to the range of 16 bits just above"
    )]
    let value = scaled as i16;
    value
}

#[cfg(test)]
mod tests {
    use std::convert::Infallible;

    use super::*;
    use crate::{
        log::Start,
        player::Settings,
        testing::{Shelf, entry},
    };

    fn player() -> Player<Shelf> {
        let mut shelf = Shelf::new();
        let entries = vec![
            entry(Start::Follow, shelf.level("a", 0.5, 10_000)),
            entry(Start::Follow, shelf.level("b", -0.25, 10_000)),
        ];
        let mut player = Player::new(shelf, Settings::default());
        player.load_entries(entries, FrameTime(0), FrameTime(0));
        player
    }

    #[test]
    fn a_stretch_is_rendered_block_by_block_with_its_events() {
        let mut audio = Vec::new();
        let mut events = Vec::new();
        let mut blocks = 0;
        render(
            &mut player(),
            FrameTime(0),
            21_000,
            |block| {
                blocks += 1;
                audio.extend_from_slice(block);
                Ok::<(), Infallible>(())
            },
            |event| events.push(event),
        )
        .unwrap();
        assert_eq!(audio.len(), 21_000 * 2);
        assert_eq!(blocks, 6);
        assert_eq!(audio[0].to_bits(), 0.5f32.to_bits());
        assert_eq!(audio[2 * 10_000].to_bits(), (-0.25f32).to_bits());
        assert_eq!(audio[2 * 20_500].to_bits(), 0f32.to_bits());
        // Two starts, two ends, and the silence after them.
        assert_eq!(events.len(), 5);
    }

    #[test]
    fn a_sink_that_fails_stops_the_render() {
        let mut blocks = 0;
        let result = render(
            &mut player(),
            FrameTime(0),
            21_000,
            |_| {
                blocks += 1;
                if blocks == 2 { Err("full") } else { Ok(()) }
            },
            |_| {},
        );
        assert_eq!(result, Err("full"));
        assert_eq!(blocks, 2);
    }

    #[test]
    fn a_wav_file_holds_what_was_rendered() {
        let path = std::env::temp_dir().join(format!("tinbox-render-{}.wav", std::process::id()));
        render_to_wav(&mut player(), FrameTime(0), 12_000, &path, |_| {}).unwrap();
        let mut reader = hound::WavReader::open(&path).unwrap();
        assert_eq!(reader.spec().sample_rate, 48_000);
        assert_eq!(reader.spec().channels, 2);
        assert_eq!(reader.duration(), 12_000);
        let samples: Vec<i16> = reader.samples::<i16>().map(Result::unwrap).collect();
        assert_eq!(samples[0], 16_384);
        assert_eq!(samples[2 * 10_000 + 1], -8_192);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_stretch_too_long_for_one_file_is_refused_before_anything_is_written() {
        let path = std::env::temp_dir().join("tinbox-render-never.wav");
        let result = render_to_wav(
            &mut player(),
            FrameTime(0),
            MAX_WAV_FRAMES + 1,
            &path,
            |_| {},
        );
        assert!(matches!(result, Err(RenderError::TooLong { .. })));
        assert!(!path.exists());
        const { assert!(MAX_WAV_FRAMES > 6 * 3_600 * 48_000) };
    }

    #[test]
    fn full_scale_is_the_largest_16_bit_value() {
        assert_eq!(to_16_bits(1.0), i16::MAX);
        assert_eq!(to_16_bits(-1.0), -i16::MAX);
        assert_eq!(to_16_bits(7.0), i16::MAX);
        assert_eq!(to_16_bits(0.0), 0);
    }
}
