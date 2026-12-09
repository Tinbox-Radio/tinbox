//! The one audio decoder of the box.
//!
//! The engine plays through [`Decoder`] and the analysis measures through it, so a cue
//! point found by the analysis is the same sample when the engine plays the file. A second
//! decoder (ffmpeg in the cloud, something else on the box) would disagree by the encoder
//! delay of an MP3, which is enough to clip the first beat of a song.
//!
//! Decoding is streaming: one packet at a time into a buffer the caller owns, so memory
//! does not grow with the length of the file. Leading and trailing encoder padding is
//! trimmed (gapless) where the file says how much there is, as MP3 does: frame zero is then
//! the first frame the encoder was given. MP2 says nothing and starts 11 ms late.
//!
//! Formats: MP3, MP2, WAV, AIFF, FLAC and Ogg Vorbis. Windows Media Audio has no decoder
//! here. AAC has one, switched off in the workspace `Cargo.toml` until its patent licence
//! is taken; until then an `.m4a` file is refused like any other unknown file.

use std::{fmt, fs::File, io, path::Path};

use symphonia::core::{
    codecs::audio::{
        AudioCodecId, AudioDecoder, AudioDecoderOptions,
        well_known::{
            CODEC_ID_AAC, CODEC_ID_MP1, CODEC_ID_MP2, CODEC_ID_MP3, CODEC_ID_OPUS, CODEC_ID_VORBIS,
        },
    },
    errors::Error as SymphoniaError,
    formats::{FormatOptions, FormatReader, TrackType, probe::Hint},
    io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions},
    meta::MetadataOptions,
};

/// What a file holds, known once the first packet has decoded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamInfo {
    /// The container's short name, as the decoder library calls it: `wave`, `mp3`, `flac`, `ogg`.
    pub container: &'static str,
    /// The codec's short name: `mp3`, `pcm_s16le`, `flac`, `aac`, `vorbis`.
    pub codec: &'static str,
    /// Whether the codec throws information away (MP3, AAC, Vorbis) or not (PCM, FLAC).
    pub lossy: bool,
    /// Frames per second.
    pub sample_rate: u32,
    /// Channels per frame; never zero.
    pub channels: usize,
}

/// Why a file cannot be played.
#[derive(Debug)]
pub enum AudioError {
    /// The file could not be read.
    Io(io::Error),
    /// No reader or decoder for this container or codec (WMA, for one).
    Unsupported(String),
    /// The container holds no audio track.
    NoAudio,
    /// The file is recognised but broken beyond skipping a packet.
    Damaged(String),
}

impl fmt::Display for AudioError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "cannot read the file: {e}"),
            Self::Unsupported(what) => write!(f, "unsupported audio: {what}"),
            Self::NoAudio => f.write_str("the file holds no audio"),
            Self::Damaged(what) => write!(f, "damaged audio: {what}"),
        }
    }
}

impl std::error::Error for AudioError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(e) => Some(e),
            _ => None,
        }
    }
}

impl From<io::Error> for AudioError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

/// Decodes one file from start to end as interleaved 32-bit float frames.
pub struct Decoder {
    reader: Box<dyn FormatReader>,
    codec: Box<dyn AudioDecoder>,
    track_id: u32,
    info: StreamInfo,
    /// The first block, decoded by `open` to learn the format; handed out by the first `next_block`.
    first: Option<Vec<f32>>,
    frames: u64,
    coded_bytes: u64,
    damaged_packets: u64,
    ended: bool,
}

impl fmt::Debug for Decoder {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Decoder")
            .field("info", &self.info)
            .field("frames", &self.frames)
            .field("coded_bytes", &self.coded_bytes)
            .field("damaged_packets", &self.damaged_packets)
            .field("ended", &self.ended)
            .finish_non_exhaustive()
    }
}

/// One decoded packet, before it is checked against the stream's format.
struct Block {
    sample_rate: u32,
    channels: usize,
}

impl Decoder {
    /// Opens a file. The extension is only a hint; the content decides.
    pub fn open(path: &Path) -> Result<Self, AudioError> {
        let file = File::open(path)?;
        let extension = path.extension().and_then(|e| e.to_str());
        Self::from_source(Box::new(file), extension)
    }

    /// Opens any seekable source, such as a file already in memory.
    pub fn from_source(
        source: Box<dyn MediaSource>,
        extension: Option<&str>,
    ) -> Result<Self, AudioError> {
        let stream = MediaSourceStream::new(source, MediaSourceStreamOptions::default());
        let mut hint = Hint::new();
        if let Some(extension) = extension {
            hint.with_extension(extension);
        }
        let format = symphonia::default::get_probe()
            .probe(
                &hint,
                stream,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|e| match e {
                SymphoniaError::IoError(e) if e.kind() != io::ErrorKind::UnexpectedEof => {
                    AudioError::Io(e)
                }
                other => AudioError::Unsupported(format!("not a known audio file ({other})")),
            })?;

        let track = format
            .default_track(TrackType::Audio)
            .ok_or(AudioError::NoAudio)?;
        let params = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio())
            .ok_or(AudioError::NoAudio)?;
        let decoder = symphonia::default::get_codecs()
            .make_audio_decoder(params, &AudioDecoderOptions::default())
            .map_err(|e| AudioError::Unsupported(format!("no decoder for this codec ({e})")))?;

        let mut opened = Self {
            track_id: track.id,
            info: StreamInfo {
                container: format.format_info().short_name,
                codec: decoder.codec_info().short_name,
                lossy: is_lossy(params.codec),
                sample_rate: 0,
                channels: 0,
            },
            reader: format,
            codec: decoder,
            first: None,
            frames: 0,
            coded_bytes: 0,
            damaged_packets: 0,
            ended: false,
        };

        // The container does not always say the sample rate and channels; the first packet does.
        let mut first = Vec::new();
        match opened.decode_next(&mut first)? {
            Some(block) => {
                opened.info.sample_rate = block.sample_rate;
                opened.info.channels = block.channels;
                opened.first = Some(first);
                Ok(opened)
            }
            None if opened.damaged_packets > 0 => Err(AudioError::Damaged(format!(
                "none of the {} packets decode",
                opened.damaged_packets
            ))),
            None => Err(AudioError::NoAudio),
        }
    }

    /// The file's format.
    #[must_use]
    pub fn info(&self) -> &StreamInfo {
        &self.info
    }

    /// Frames handed out so far; the length of the audio once `next_block` has returned `false`.
    #[must_use]
    pub fn frames(&self) -> u64 {
        self.frames
    }

    /// Bytes of coded audio read so far, without tags, cover art or container overhead.
    #[must_use]
    pub fn coded_bytes(&self) -> u64 {
        self.coded_bytes
    }

    /// Packets that did not decode and were skipped. Each is a short dropout on air.
    #[must_use]
    pub fn damaged_packets(&self) -> u64 {
        self.damaged_packets
    }

    /// Replaces `out` with the next block of interleaved frames. Returns `false` at the end.
    ///
    /// `out` keeps its capacity between calls, so a caller that reuses one buffer stops
    /// allocating after the largest packet has been seen.
    pub fn next_block(&mut self, out: &mut Vec<f32>) -> Result<bool, AudioError> {
        if let Some(first) = self.first.take() {
            out.clear();
            out.extend_from_slice(&first);
            self.count(out);
            return Ok(true);
        }
        match self.decode_next(out)? {
            Some(block) => {
                if block.sample_rate != self.info.sample_rate
                    || block.channels != self.info.channels
                {
                    return Err(AudioError::Unsupported(format!(
                        "the format changes inside the file ({} Hz, {} channels, then {} Hz, {} channels)",
                        self.info.sample_rate,
                        self.info.channels,
                        block.sample_rate,
                        block.channels
                    )));
                }
                self.count(out);
                Ok(true)
            }
            None => Ok(false),
        }
    }

    fn count(&mut self, block: &[f32]) {
        self.frames += block.len().checked_div(self.info.channels).unwrap_or(0) as u64;
    }

    /// Decodes packets until one yields frames. `None` at the end of the file.
    fn decode_next(&mut self, out: &mut Vec<f32>) -> Result<Option<Block>, AudioError> {
        out.clear();
        while !self.ended {
            let packet = match self.reader.next_packet() {
                Ok(Some(packet)) => packet,
                Ok(None) => {
                    self.ended = true;
                    break;
                }
                // A file cut short ends where its bytes end.
                Err(SymphoniaError::IoError(e)) if e.kind() == io::ErrorKind::UnexpectedEof => {
                    self.ended = true;
                    break;
                }
                Err(SymphoniaError::IoError(e)) => return Err(AudioError::Io(e)),
                Err(SymphoniaError::ResetRequired) => {
                    return Err(AudioError::Unsupported(
                        "more than one stream chained in one file".to_owned(),
                    ));
                }
                Err(e) => return Err(AudioError::Damaged(e.to_string())),
            };
            if packet.track_id != self.track_id {
                continue;
            }
            self.coded_bytes += packet.data.len() as u64;
            match self.codec.decode(&packet) {
                Ok(decoded) => {
                    if decoded.frames() == 0 {
                        continue;
                    }
                    let block = Block {
                        sample_rate: decoded.spec().rate(),
                        channels: decoded.spec().channels().count(),
                    };
                    if block.sample_rate == 0 || block.channels == 0 {
                        return Err(AudioError::Damaged(
                            "a packet without a sample rate or channels".to_owned(),
                        ));
                    }
                    decoded.copy_to_vec_interleaved(out);
                    // A float file may carry NaN or infinity; one such sample poisons every
                    // sum and filter after it, so it becomes silence here, once, for everyone.
                    for sample in out.iter_mut() {
                        if !sample.is_finite() {
                            *sample = 0.0;
                        }
                    }
                    return Ok(Some(block));
                }
                // One bad packet is a dropout, not the end of the song: count it and go on.
                Err(SymphoniaError::DecodeError(_) | SymphoniaError::IoError(_)) => {
                    self.damaged_packets += 1;
                }
                Err(SymphoniaError::ResetRequired) => {
                    return Err(AudioError::Unsupported(
                        "the format changes inside the file".to_owned(),
                    ));
                }
                Err(e) => return Err(AudioError::Damaged(e.to_string())),
            }
        }
        Ok(None)
    }
}

fn is_lossy(codec: AudioCodecId) -> bool {
    [
        CODEC_ID_MP1,
        CODEC_ID_MP2,
        CODEC_ID_MP3,
        CODEC_ID_AAC,
        CODEC_ID_VORBIS,
        CODEC_ID_OPUS,
    ]
    .contains(&codec)
}
