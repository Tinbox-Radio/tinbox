import { z } from "zod";
import { FileRef } from "./box-v1.ts";

/**
 * What `tinbox-analyze` (box/crates/analyze) prints for one audio file, one JSON object per line.
 *
 * It measures and never judges: whether a number is a fault (a flipped channel, a low bitrate,
 * clipping) is decided in the cloud, so a station's limits can change without decoding 26,000
 * files again. Positions are milliseconds from the start of the decoded audio, as the engine
 * plays it: both run on the same decoder.
 */

/** Bump when a measurement changes meaning, so the cloud knows which files to analyse again. */
export const ANALYSIS_VERSION = 2;

const AnalysisVersion = z.int().min(1);
const Milliseconds = z.int().min(0);
/** A level in dB. `null` stands for "no signal at all" (minus infinity), which JSON cannot carry. */
const Level = z.number().nullable();

export const AudioFormat = z
  .strictObject({
    container: z.string().min(1),
    codec: z.string().min(1),
    lossy: z.boolean(),
    sampleRate: z.int().min(1),
    channels: z.int().min(1),
    bitrateKbps: z.int().min(0),
  })
  .meta({
    id: "AudioFormat",
    description:
      "How the file is coded. The bit rate is the audio data only (no tags, no cover art), averaged over the file.",
  });

export const Loudness = z
  .strictObject({
    integratedLufs: Level,
    rangeLu: z.number().min(0).nullable(),
    truePeakDbtp: Level,
  })
  .meta({
    id: "Loudness",
    description:
      "EBU R 128 (ITU-R BS.1770). Integrated loudness and range are null when nothing passes the gate: silence, or under 0.4 s of audio.",
  });

export const ChannelLevel = z
  .strictObject({
    rmsDbfs: Level,
    peakDbfs: Level,
  })
  .meta({ id: "ChannelLevel", description: "One channel over the whole file." });

export const AnalysedCues = z
  .strictObject({
    inMs: Milliseconds,
    segueMs: Milliseconds,
    outMs: Milliseconds,
  })
  .meta({
    id: "AnalysedCues",
    description:
      "Where the audio starts and ends (silence trimmed) and where the next item should start: after segueMs the level never comes back near programme level.",
  });

export const Clipping = z
  .strictObject({
    runs: z.int().min(0),
    samples: z.int().min(0),
    longestRunSamples: z.int().min(0),
  })
  .meta({
    id: "Clipping",
    description: "Runs of three or more samples in a row at full scale, counted per channel.",
  });

/** Base64 of one byte per point, in the standard alphabet with padding. */
const Levels = z.base64();

export const Waveform = z
  .strictObject({
    pointMs: z.int().min(1),
    peak: Levels,
    rms: Levels,
  })
  .meta({
    id: "Waveform",
    description:
      "The file's level through time, for drawing it: one point per pointMs from the start (the last may be shorter), as many as the file needs. Each point is one byte in peak and one in rms, the loudest sample of any channel and the mean square of all channels over the point: a byte b is (b - 255) / 2 dBFS, so 255 is full scale, every step half a decibel, and 0 is -127.5 dBFS or nothing at all.",
  });

export const AudioMeasurement = z
  .strictObject({
    kind: z.literal("measured"),
    analysisVersion: AnalysisVersion,
    file: FileRef,
    format: AudioFormat,
    durationMs: Milliseconds,
    damagedPackets: z.int().min(0),
    loudness: Loudness,
    channels: z.array(ChannelLevel).min(1).max(64),
    correlation: z.number().min(-1).max(1).nullable(),
    clipping: Clipping,
    cues: AnalysedCues.nullable(),
    longestGapMs: Milliseconds,
    longestGapAtMs: Milliseconds,
    waveform: Waveform,
  })
  .meta({
    id: "AudioMeasurement",
    description:
      "A file that decodes. correlation is left against right (null unless stereo with signal on both sides); cues is null for a silent file; the longest gap is silence between cue in and cue out.",
  });

export const AudioUnreadable = z
  .strictObject({
    kind: z.literal("unreadable"),
    analysisVersion: AnalysisVersion,
    file: FileRef,
    reason: z.enum(["unsupported", "no_audio", "damaged"]),
    detail: z.string(),
  })
  .meta({
    id: "AudioUnreadable",
    description: "A file the decoder cannot play, so the engine could not either.",
  });

export const AudioAnalysis = z
  .discriminatedUnion("kind", [AudioMeasurement, AudioUnreadable])
  .meta({ id: "AudioAnalysis" });

export type AudioFormat = z.infer<typeof AudioFormat>;
export type Loudness = z.infer<typeof Loudness>;
export type ChannelLevel = z.infer<typeof ChannelLevel>;
export type AnalysedCues = z.infer<typeof AnalysedCues>;
export type Waveform = z.infer<typeof Waveform>;
export type Clipping = z.infer<typeof Clipping>;
export type AudioMeasurement = z.infer<typeof AudioMeasurement>;
export type AudioUnreadable = z.infer<typeof AudioUnreadable>;
export type AudioAnalysis = z.infer<typeof AudioAnalysis>;

/** The analyser's output. Each has golden fixtures in fixtures/, parsed by both test suites. */
export const analysisMessages = { AudioAnalysis } as const;
