//! Where the audio comes from: a file of the box's library, read through the one decoder
//! and brought to 48 kHz stereo.
//!
//! The player only knows [`ClipSource`] and [`Library`], so the tests play made-up signals
//! whose every sample is known, and the box plays files.

use std::{
    collections::HashMap,
    fmt,
    path::{Path, PathBuf},
    sync::Arc,
};

use rubato::{Fft, FixedSync, Indexing, Resampler, audioadapter_buffers::direct::InterleavedSlice};
use tinbox_audio::{AudioError, Decoder};

use crate::{
    log::{Clip, Edition},
    timing::{CHANNELS, SAMPLE_RATE},
};

/// Why a clip cannot be played, or stopped playing.
#[derive(Debug)]
pub enum SourceError {
    /// The library has no such file.
    Missing,
    /// The file is there and does not play.
    Audio(AudioError),
    /// The file's sample rate cannot be brought to 48 kHz.
    Rate(String),
}

impl fmt::Display for SourceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing => f.write_str("the file is not on the box"),
            Self::Audio(e) => e.fmt(f),
            Self::Rate(what) => write!(f, "cannot resample: {what}"),
        }
    }
}

impl std::error::Error for SourceError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Audio(e) => Some(e),
            Self::Missing | Self::Rate(_) => None,
        }
    }
}

impl From<AudioError> for SourceError {
    fn from(e: AudioError) -> Self {
        match e {
            AudioError::Io(io) if io.kind() == std::io::ErrorKind::NotFound => Self::Missing,
            other => Self::Audio(other),
        }
    }
}

/// One clip being played: stereo frames at 48 kHz, from the clip's cue in onwards.
pub trait ClipSource: Send {
    /// Fills `out` with interleaved stereo frames and returns how many frames it wrote.
    /// Fewer than `out` holds means the audio has ended; every call after that returns zero.
    fn read(&mut self, out: &mut [f32]) -> Result<usize, SourceError>;
}

/// What the box has to play.
pub trait Library {
    /// Opens a clip at its cue in.
    fn open(&mut self, clip: &Clip) -> Result<Box<dyn ClipSource>, SourceError>;

    /// The newest edition of a feed the box has, good or not.
    fn edition(&mut self, feed_id: &str) -> Option<Edition>;

    /// The `n`-th clip of the emergency list, which goes round. `None` when the list is empty.
    fn filler(&mut self, n: u64) -> Option<Clip>;
}

/// The library on the box's disk: a folder of files named by their SHA-256, under the
/// first two characters of that name (`<root>/ab/ab12...`), the way the cloud stores them.
#[derive(Debug, Clone, Default)]
pub struct DiskLibrary {
    root: PathBuf,
    editions: HashMap<Arc<str>, Edition>,
    filler: Vec<Clip>,
}

impl DiskLibrary {
    #[must_use]
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            editions: HashMap::new(),
            filler: Vec::new(),
        }
    }

    /// Where a file is kept. `None` for a name that is not a SHA-256 in lower-case hex: a
    /// name from outside never becomes part of a path unchecked.
    #[must_use]
    pub fn path_of(&self, sha256: &str) -> Option<PathBuf> {
        let hex = sha256.len() == 64
            && sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        let fan = sha256.get(..2)?;
        hex.then(|| self.root.join(fan).join(sha256))
    }

    /// Replaces the editions the box knows, one per feed: of two for one feed the one
    /// received last stays.
    pub fn set_editions(&mut self, editions: impl IntoIterator<Item = Edition>) {
        self.editions.clear();
        for edition in editions {
            let newer = self
                .editions
                .get(&edition.feed_id)
                .is_none_or(|known| known.received_at <= edition.received_at);
            if newer {
                self.editions.insert(Arc::clone(&edition.feed_id), edition);
            }
        }
    }

    /// Replaces the emergency list.
    pub fn set_filler(&mut self, filler: Vec<Clip>) {
        self.filler = filler;
    }
}

impl Library for DiskLibrary {
    fn open(&mut self, clip: &Clip) -> Result<Box<dyn ClipSource>, SourceError> {
        let path = self.path_of(&clip.sha256).ok_or(SourceError::Missing)?;
        Ok(Box::new(FileSource::open(&path, clip.cue_in)?))
    }

    fn edition(&mut self, feed_id: &str) -> Option<Edition> {
        self.editions.get(feed_id).cloned()
    }

    fn filler(&mut self, n: u64) -> Option<Clip> {
        let count = u64::try_from(self.filler.len()).ok()?;
        let index = usize::try_from(n.checked_rem(count)?).ok()?;
        self.filler.get(index).cloned()
    }
}

/// Input frames the resampler is given per round. A little over 20 ms at 44.1 kHz.
const RESAMPLE_CHUNK: usize = 1_024;

/// The sample rates a file may have.
const RATES: std::ops::RangeInclusive<u32> = 4_000..=384_000;

/// The resampler works on stretches of `rate / gcd(rate, 48000)` frames. For every rate in
/// use that is 147 at most (44.1 kHz and its halves and doubles); for a rate nobody uses,
/// such as 44,101 Hz from a broken header, it is the whole rate and the resampler would
/// need a second of audio and a great deal of memory for each step. Such a file is refused.
const LONGEST_STRETCH: u32 = 640;

const fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// A file, decoded as it is read: memory does not grow with its length.
pub struct FileSource {
    decoder: Decoder,
    /// The block the decoder last gave, in the file's own rate and channels.
    block: Vec<f32>,
    resampler: Option<Resample>,
    /// Stereo frames at 48 kHz not handed out yet, from `taken` onwards.
    ready: Vec<f32>,
    taken: usize,
    /// Frames at 48 kHz still to drop before the cue in.
    skip: u64,
    ended: bool,
}

impl fmt::Debug for FileSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FileSource")
            .field("decoder", &self.decoder)
            .field("resampled", &self.resampler.is_some())
            .field("skip", &self.skip)
            .field("ended", &self.ended)
            .finish_non_exhaustive()
    }
}

impl FileSource {
    /// Opens a file and makes ready to play from `cue_in`, a frame of its audio at 48 kHz.
    ///
    /// Nothing is decoded here beyond the first packet; the audio before the cue in is
    /// decoded and dropped by the first [`read`](ClipSource::read), because the decoder
    /// cannot jump and stay exact to the sample.
    pub fn open(path: &Path, cue_in: u64) -> Result<Self, SourceError> {
        let decoder = Decoder::open(path)?;
        let rate = decoder.info().sample_rate;
        let resampler = (rate != SAMPLE_RATE)
            .then(|| Resample::new(rate))
            .transpose()?;
        Ok(Self {
            decoder,
            block: Vec::new(),
            resampler,
            ready: Vec::new(),
            taken: 0,
            skip: cue_in,
            ended: false,
        })
    }

    /// Puts the next stretch of audio in `ready`. Returns `false` when there is no more.
    fn refill(&mut self) -> Result<bool, SourceError> {
        self.ready.clear();
        self.taken = 0;
        while self.ready.is_empty() {
            if self.ended {
                return Ok(false);
            }
            let more = self.decoder.next_block(&mut self.block)?;
            let channels = self.decoder.info().channels;
            match &mut self.resampler {
                None if more => to_stereo(&self.block, channels, &mut self.ready),
                None => self.ended = true,
                Some(resample) => {
                    if more {
                        to_stereo(&self.block, channels, &mut resample.waiting);
                        resample.run(&mut self.ready)?;
                    } else {
                        resample.finish(&mut self.ready)?;
                        self.ended = true;
                    }
                }
            }
            self.drop_before_cue_in();
        }
        Ok(true)
    }

    fn drop_before_cue_in(&mut self) {
        if self.skip == 0 {
            return;
        }
        let frames = self.ready.len() / CHANNELS;
        let dropped = usize::try_from(self.skip).map_or(frames, |skip| skip.min(frames));
        self.ready.drain(..dropped * CHANNELS);
        self.skip -= dropped as u64;
    }
}

impl ClipSource for FileSource {
    fn read(&mut self, out: &mut [f32]) -> Result<usize, SourceError> {
        let mut written = 0;
        while written < out.len() {
            if self.taken >= self.ready.len() && !self.refill()? {
                break;
            }
            let from = &self.ready[self.taken..];
            let into = &mut out[written..];
            let count = from.len().min(into.len());
            into[..count].copy_from_slice(&from[..count]);
            self.taken += count;
            written += count;
        }
        Ok(written / CHANNELS)
    }
}

/// Appends a block to `into` as stereo: one channel goes to both sides, of more than two
/// the first two are kept (front left and right).
fn to_stereo(block: &[f32], channels: usize, into: &mut Vec<f32>) {
    match channels {
        0 => {}
        1 => into.extend(block.iter().flat_map(|sample| [*sample, *sample])),
        2 => into.extend_from_slice(block),
        more => into.extend(
            block
                .chunks_exact(more)
                .flat_map(|frame| [frame[0], frame[1]]),
        ),
    }
}

/// Brings a file's rate to 48 kHz, a chunk at a time.
struct Resample {
    fft: Fft<f32>,
    rate: u32,
    /// Stereo frames in the file's rate that do not fill a chunk yet.
    waiting: Vec<f32>,
    /// What one round of the resampler gives.
    out: Vec<f32>,
    /// Frames the resampler has yet to give before its first real one (its delay).
    lead: usize,
    frames_in: u64,
    frames_out: u64,
}

impl Resample {
    fn new(rate: u32) -> Result<Self, SourceError> {
        if !RATES.contains(&rate) || rate / gcd(rate, SAMPLE_RATE) > LONGEST_STRETCH {
            return Err(SourceError::Rate(format!(
                "{rate} Hz is not a rate the box plays"
            )));
        }
        let fft = Fft::<f32>::new(
            rate as usize,
            SAMPLE_RATE as usize,
            RESAMPLE_CHUNK,
            CHANNELS,
            FixedSync::Input,
        )
        .map_err(|e| SourceError::Rate(e.to_string()))?;
        Ok(Self {
            out: vec![0.0; fft.output_frames_max() * CHANNELS],
            lead: fft.output_delay(),
            fft,
            rate,
            waiting: Vec::new(),
            frames_in: 0,
            frames_out: 0,
        })
    }

    /// Resamples every whole chunk that is waiting.
    fn run(&mut self, into: &mut Vec<f32>) -> Result<(), SourceError> {
        let mut used = 0;
        loop {
            let chunk = self.fft.input_frames_next();
            let rest = &self.waiting[used * CHANNELS..];
            if rest.len() < chunk * CHANNELS {
                break;
            }
            self.round(used, None, into)?;
            self.frames_in += chunk as u64;
            used += chunk;
        }
        self.waiting.drain(..used * CHANNELS);
        Ok(())
    }

    /// The file has ended: resamples what is left and what the resampler still holds, so
    /// that the audio is exactly as long at 48 kHz as it was in the file.
    fn finish(&mut self, into: &mut Vec<f32>) -> Result<(), SourceError> {
        let left = self.waiting.len() / CHANNELS;
        if left > 0 {
            self.round(0, Some(left), into)?;
            self.frames_in += left as u64;
            self.waiting.clear();
        }
        let whole = (self.frames_in * u64::from(SAMPLE_RATE)).div_ceil(u64::from(self.rate));
        // Each round of silence pushes out some of what the resampler holds; its delay is
        // a few rounds at most.
        for _ in 0..64 {
            if self.frames_out >= whole {
                break;
            }
            self.round(0, Some(0), into)?;
        }
        let over = usize::try_from(self.frames_out.saturating_sub(whole)).unwrap_or(0);
        into.truncate(into.len().saturating_sub(over * CHANNELS));
        self.frames_out -= over as u64;
        Ok(())
    }

    /// One round of the resampler, on the waiting frames from `offset`; `partial` is how
    /// many of them are real when they do not fill the chunk.
    fn round(
        &mut self,
        offset: usize,
        partial: Option<usize>,
        into: &mut Vec<f32>,
    ) -> Result<(), SourceError> {
        let chunk = self.fft.input_frames_next();
        if partial.is_some() {
            // The resampler reads a whole chunk even when told that only part of it counts.
            self.waiting.resize(chunk * CHANNELS, 0.0);
        }
        let failed = |e: &dyn fmt::Display| SourceError::Rate(e.to_string());
        let frames_in = self.waiting.len() / CHANNELS;
        let frames_out = self.out.len() / CHANNELS;
        let input =
            InterleavedSlice::new(&self.waiting, CHANNELS, frames_in).map_err(|e| failed(&e))?;
        let mut output = InterleavedSlice::new_mut(&mut self.out, CHANNELS, frames_out)
            .map_err(|e| failed(&e))?;
        let mut indexing = Indexing::new().input_offset(offset);
        indexing.partial_len = partial;
        let (_, made) = self
            .fft
            .process_into_buffer(&input, &mut output, Some(&indexing))
            .map_err(|e| failed(&e))?;

        let lead = self.lead.min(made);
        self.lead -= lead;
        into.extend_from_slice(&self.out[lead * CHANNELS..made * CHANNELS]);
        self.frames_out += (made - lead) as u64;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::f32::consts::TAU;

    use super::*;

    /// A scratch folder that is removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("tinbox-engine-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Writes a WAV whose left channel counts its frames (in steps of 1/32768) and whose
    /// right channel is the negative of it.
    fn counting_wav(path: &Path, rate: u32, channels: u16, frames: u32) {
        let spec = hound::WavSpec {
            channels,
            sample_rate: rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(path, spec).unwrap();
        for frame in 0..frames {
            let value = i16::try_from(frame % 30_000).unwrap();
            for channel in 0..channels {
                writer
                    .write_sample(if channel == 1 { -value } else { value })
                    .unwrap();
            }
        }
        writer.finalize().unwrap();
    }

    fn sine_wav(path: &Path, rate: u32, frames: u32, hz: f32) {
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(path, spec).unwrap();
        for frame in 0..frames {
            #[expect(clippy::cast_precision_loss, reason = "a few seconds of frames")]
            let phase = TAU * hz * frame as f32 / rate as f32;
            #[expect(clippy::cast_possible_truncation, reason = "within 16 bits")]
            writer
                .write_sample((phase.sin() * 16_000.0) as i16)
                .unwrap();
        }
        writer.finalize().unwrap();
    }

    fn read_all(source: &mut dyn ClipSource, step: usize) -> Vec<f32> {
        let mut all = Vec::new();
        let mut buffer = vec![0.0; step * CHANNELS];
        loop {
            let frames = source.read(&mut buffer).unwrap();
            all.extend_from_slice(&buffer[..frames * CHANNELS]);
            if frames < step {
                assert_eq!(source.read(&mut buffer).unwrap(), 0);
                return all;
            }
        }
    }

    #[expect(clippy::cast_precision_loss, reason = "test values are small")]
    fn counted(frame: usize) -> f32 {
        frame as f32 / 32_768.0
    }

    #[test]
    fn a_48k_stereo_file_plays_from_its_cue_in_sample_for_sample() {
        let scratch = Scratch::new("exact");
        let path = scratch.0.join("count.wav");
        counting_wav(&path, 48_000, 2, 10_000);

        let mut source = FileSource::open(&path, 1_234).unwrap();
        let audio = read_all(&mut source, 777);
        assert_eq!(audio.len() / 2, 10_000 - 1_234);
        for (n, frame) in audio.chunks_exact(2).enumerate() {
            assert_eq!(frame[0].to_bits(), counted(n + 1_234).to_bits());
            assert_eq!(frame[1].to_bits(), (-counted(n + 1_234)).to_bits());
        }
    }

    #[test]
    fn a_mono_file_plays_on_both_sides() {
        let scratch = Scratch::new("mono");
        let path = scratch.0.join("mono.wav");
        counting_wav(&path, 48_000, 1, 500);
        let audio = read_all(&mut FileSource::open(&path, 0).unwrap(), 64);
        assert_eq!(audio.len() / 2, 500);
        assert!(
            audio
                .chunks_exact(2)
                .all(|frame| frame[0].to_bits() == frame[1].to_bits())
        );
        assert_eq!(audio[2 * 499].to_bits(), counted(499).to_bits());
    }

    #[test]
    fn a_cue_in_past_the_end_plays_nothing() {
        let scratch = Scratch::new("past");
        let path = scratch.0.join("short.wav");
        counting_wav(&path, 48_000, 2, 500);
        let mut source = FileSource::open(&path, 9_000).unwrap();
        let mut buffer = [0.0; 64];
        assert_eq!(source.read(&mut buffer).unwrap(), 0);
        assert_eq!(source.read(&mut buffer).unwrap(), 0);
    }

    /// Where a rising zero crossing sits, in fractions of a frame, from `from` on.
    fn rising_crossing(audio: &[f32], from: usize) -> f32 {
        let left: Vec<f32> = audio.chunks_exact(2).map(|frame| frame[0]).collect();
        let at = (from..left.len() - 1)
            .find(|n| left[*n] < 0.0 && left[*n + 1] >= 0.0)
            .unwrap();
        #[expect(clippy::cast_precision_loss, reason = "test values are small")]
        let whole = at as f32;
        whole + left[at] / (left[at] - left[at + 1])
    }

    #[test]
    fn a_44k1_file_is_as_long_at_48k_and_keeps_its_time() {
        let scratch = Scratch::new("rate");
        let path = scratch.0.join("sine.wav");
        // Two seconds of 100 Hz: a rising zero crossing every 480 output frames.
        sine_wav(&path, 44_100, 88_200, 100.0);

        let audio = read_all(&mut FileSource::open(&path, 0).unwrap(), 4_096);
        assert_eq!(audio.len() / 2, 96_000);
        // The crossing at one second sits at frame 48,000: the resampler's delay is gone.
        let crossing = rising_crossing(&audio, 47_900);
        assert!((crossing - 48_000.0).abs() < 0.05, "crossing at {crossing}");
        // The level is the file's.
        let peak = audio[9_600..86_400]
            .iter()
            .fold(0f32, |peak, s| peak.max(s.abs()));
        assert!((peak - 16_000.0 / 32_768.0).abs() < 0.01, "peak {peak}");

        // A cue in is counted in output frames: half a second in, the same crossing is
        // 24,000 frames away.
        let late = read_all(&mut FileSource::open(&path, 24_000).unwrap(), 1_000);
        assert_eq!(late.len() / 2, 72_000);
        let crossing = rising_crossing(&late, 23_900);
        assert!((crossing - 24_000.0).abs() < 0.05, "crossing at {crossing}");
    }

    #[test]
    fn odd_rates_and_short_files_come_out_whole() {
        let scratch = Scratch::new("odd");
        for (rate, frames) in [
            (22_050, 300),
            (32_000, 1),
            (96_000, 5_000),
            (8_000, 1_025),
            (44_100, 1_024),
        ] {
            let path = scratch.0.join(format!("{rate}.wav"));
            sine_wav(&path, rate, frames, 50.0);
            let audio = read_all(&mut FileSource::open(&path, 0).unwrap(), 333);
            let whole = (u64::from(frames) * 48_000).div_ceil(u64::from(rate));
            assert_eq!(audio.len() as u64 / 2, whole, "{rate} Hz, {frames} frames");
            assert!(audio.iter().all(|sample| sample.is_finite()));
        }
    }

    #[test]
    fn a_rate_nobody_uses_is_refused_and_every_usual_one_is_not() {
        let scratch = Scratch::new("rates");
        for rate in [44_101, 44_056, 2_000, 400_000] {
            let path = scratch.0.join(format!("{rate}.wav"));
            sine_wav(&path, rate, 2_000, 50.0);
            let refused = FileSource::open(&path, 0);
            assert!(
                matches!(&refused, Err(SourceError::Rate(what)) if what.starts_with(&rate.to_string())),
                "{rate} Hz: {refused:?}"
            );
        }
        for rate in [
            8_000, 11_025, 12_000, 16_000, 22_050, 24_000, 32_000, 44_100, 88_200, 96_000, 176_400,
            192_000,
        ] {
            assert!(Resample::new(rate).is_ok(), "{rate} Hz");
        }
        assert_eq!(gcd(44_100, 48_000), 300);
        assert_eq!(gcd(48_000, 0), 48_000);
    }

    const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../audio/tests/fixtures");

    #[test]
    fn every_format_the_decoder_reads_plays() {
        // Two seconds of 44.1 kHz stereo, and a quarter of a second of 8 kHz mono (AIFF).
        // MP2 does not say how much padding it has, so it comes out a little long.
        for (name, frames, slack) in [
            ("tone.flac", 96_000, 0),
            ("tone.mp3", 96_000, 0),
            ("tone.ogg", 96_000, 0),
            ("tone.mp2", 96_000, 3_000),
            ("tone.aiff", 12_000, 0),
        ] {
            let path = Path::new(FIXTURES).join(name);
            let audio = read_all(&mut FileSource::open(&path, 0).unwrap(), 2_048);
            let got = audio.len() / 2;
            assert!(
                (frames..=frames + slack).contains(&got),
                "{name}: {got} frames"
            );
            let peak = audio.iter().fold(0f32, |peak, s| peak.max(s.abs()));
            assert!(peak > 0.05, "{name}: peak {peak}");
        }
    }

    #[test]
    fn a_file_that_is_not_audio_is_refused() {
        let scratch = Scratch::new("refused");
        let path = scratch.0.join("page.html");
        std::fs::write(&path, "<html>not audio</html>").unwrap();
        assert!(matches!(
            FileSource::open(&path, 0),
            Err(SourceError::Audio(_))
        ));
        assert!(matches!(
            FileSource::open(&scratch.0.join("nowhere"), 0),
            Err(SourceError::Missing)
        ));
        let wma = Path::new(FIXTURES).join("tone.wma");
        assert!(matches!(
            FileSource::open(&wma, 0),
            Err(SourceError::Audio(_))
        ));
    }

    fn clip(sha256: &str) -> Clip {
        Clip {
            item_id: Arc::from("itm_1"),
            sha256: Arc::from(sha256),
            cue_in: 100,
            segue: 400,
            cue_out: 500,
            gain: 1.0,
            flip_right: false,
        }
    }

    #[test]
    fn the_disk_library_finds_files_by_their_name_and_nothing_else() {
        let scratch = Scratch::new("library");
        let sha = "ab".repeat(32);
        std::fs::create_dir_all(scratch.0.join("ab")).unwrap();
        counting_wav(&scratch.0.join("ab").join(&sha), 48_000, 2, 500);

        let mut library = DiskLibrary::new(&scratch.0);
        assert_eq!(library.path_of(&sha), Some(scratch.0.join("ab").join(&sha)));
        let mut source = library.open(&clip(&sha)).unwrap();
        let mut frame = [0.0; 2];
        assert_eq!(source.read(&mut frame).unwrap(), 1);
        assert_eq!(frame[0].to_bits(), counted(100).to_bits());

        assert!(matches!(
            library.open(&clip(&"cd".repeat(32))),
            Err(SourceError::Missing)
        ));
        for name in [
            "../../etc/passwd",
            "",
            "AB",
            &"AB".repeat(32),
            &"g".repeat(64),
            "ab/../ab",
        ] {
            assert_eq!(library.path_of(name), None, "{name}");
            assert!(matches!(
                library.open(&clip(name)),
                Err(SourceError::Missing)
            ));
        }
    }

    #[test]
    fn the_disk_library_keeps_the_newest_edition_of_a_feed_and_cycles_the_emergency_list() {
        let edition = |id: &str, feed: &str, at: u64| Edition {
            feed_id: Arc::from(feed),
            edition_id: Arc::from(id),
            received_at: crate::timing::FrameTime(at),
            clip: clip(&"ab".repeat(32)),
        };
        let mut library = DiskLibrary::new("/nowhere");
        library.set_editions([
            edition("old", "news", 10),
            edition("new", "news", 20),
            edition("older", "news", 5),
            edition("w", "weather", 1),
        ]);
        assert_eq!(&*library.edition("news").unwrap().edition_id, "new");
        assert_eq!(&*library.edition("weather").unwrap().edition_id, "w");
        assert!(library.edition("traffic").is_none());

        assert!(library.filler(0).is_none());
        library.set_filler(vec![clip(&"01".repeat(32)), clip(&"02".repeat(32))]);
        let names: Vec<String> = (0..5)
            .map(|n| library.filler(n).unwrap().sha256[..2].to_owned())
            .collect();
        assert_eq!(names, ["01", "02", "01", "02", "01"]);
    }
}
