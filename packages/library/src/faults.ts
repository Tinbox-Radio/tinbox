import type { AudioAnalysis, AudioMeasurement } from "@tinbox/contract";

/**
 * What can be wrong with an audio file, worked out from its analysis. The analyser measures; this
 * decides. Limits are data, so a station can be stricter or looser without a file being decoded
 * again: run `faultsOf` over the stored analyses.
 */
export const FILE_FAULTS = [
  /** The decoder cannot play it: an unknown format (WMA), no audio in it, or broken beyond repair. */
  "unreadable",
  /** It plays, and there is nothing to hear. */
  "silent",
  /** One side is upside down: fine on headphones, hollow or gone on a mono radio. */
  "flipped_channel",
  /** Left or right is dead, or nearly. */
  "one_side_silent",
  /** Coded with fewer bits than a transmitter's processing forgives. */
  "low_bitrate",
  /** Sampled too slowly to carry the 15 kHz that FM does. */
  "low_sample_rate",
  /** Sampled at a rate the box cannot bring to 48 kHz, such as 44,101 Hz from a broken header. */
  "odd_sample_rate",
  /** The top of the wave is cut off, again and again. */
  "clipping",
  /** Damaged spots the decoder had to skip: each one is a short dropout. */
  "dropouts",
  /** Silence in the middle, long enough to sound like the station fell off air. */
  "dead_air",
] as const;
export type FileFault = (typeof FILE_FAULTS)[number];

export const isFileFault = (value: string): value is FileFault => FILE_FAULTS.some((fault) => fault === value);

/** A count per fault, all at zero: the start of a report. */
export const noFaultsCounted = (): Record<FileFault, number> => ({
  unreadable: 0,
  silent: 0,
  flipped_channel: 0,
  one_side_silent: 0,
  low_bitrate: 0,
  low_sample_rate: 0,
  odd_sample_rate: 0,
  clipping: 0,
  dropouts: 0,
  dead_air: 0,
});

export interface FaultLimits {
  /** Left against right at or below this is a flipped channel (-1 is a perfect flip, 0 unrelated). */
  readonly flippedCorrelation: number;
  /** One side this many dB under the other counts as silent. */
  readonly sideImbalanceDb: number;
  /** The lowest good bit rate per lossy codec, in kbit/s; `other` covers codecs not named. */
  readonly minBitrateKbps: Readonly<Record<string, number>> & { readonly other: number };
  /** The lowest good sample rate in Hz. */
  readonly minSampleRate: number;
  /** This many clipped runs per minute of audio is clipping. One loud snare is not. */
  readonly clippedRunsPerMinute: number;
  /** Silence inside the file from this length on is dead air. */
  readonly deadAirMs: number;
}

/**
 * Where a careful station would draw the lines, checked on 516 files of Radio Beach's own library
 * (9 Dec 2026: 462 songs from MUZIEK7, Muziek11, Muziek12, Jaren2010 and Muziek Kerst, 54 jingles):
 *
 * - Bit rate: 99.5% of the files Caliope measured are at 160 kbit/s or more; in the sample one
 *   file of 516 is under it (140 kbit/s). The rest is the list to redo.
 * - Clipping: 95% of files have under 12 clipped runs a minute and 3 in 4 have none. At 100 a
 *   minute 6 files (1.2%) are flagged, all hot masters from 2002 on, two of them past 900.
 * - Dead air: the longest silence inside a song is 1.7 s (at the end of a song, before a last
 *   chord) and 2.8 s inside an a cappella jingle. 3 s catches a real hole without those.
 * - Channels: correlation is never under +0.1 and the two sides are never more than 2.9 dB apart,
 *   so the flip and one-side limits are far from anything a healthy file does.
 */
export const DEFAULT_FAULT_LIMITS: FaultLimits = {
  flippedCorrelation: -0.2,
  sideImbalanceDb: 20,
  minBitrateKbps: { mp3: 160, mp2: 192, mp1: 256, vorbis: 112, aac: 112, opus: 96, other: 128 },
  minSampleRate: 32_000,
  clippedRunsPerMinute: 100,
  deadAirMs: 3_000,
};

/** The box's output rate: every file is resampled to it when it is opened. */
const BOX_RATE = 48_000;
/** The rates the engine opens at all. */
const LOWEST_RATE = 4_000;
const HIGHEST_RATE = 384_000;
/** The engine resamples in stretches of `rate / gcd(rate, 48000)` frames and refuses longer ones. */
const LONGEST_STRETCH = 640;

/**
 * Whether the box's engine opens a file at this sample rate. A copy of the rule in
 * `box/crates/engine/src/source.rs` (`Resample::new`); change both together. 44.1 kHz needs a
 * stretch of 147 frames; a rate nobody uses, such as 44,101 Hz, needs the whole rate.
 */
export function boxPlaysRate(sampleRate: number): boolean {
  if (!Number.isInteger(sampleRate) || sampleRate < LOWEST_RATE || sampleRate > HIGHEST_RATE) return false;
  return sampleRate / gcd(sampleRate, BOX_RATE) <= LONGEST_STRETCH;
}

function gcd(a: number, b: number): number {
  let [x, y] = [a, b];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** The faults of one analysed file, in the order of `FILE_FAULTS`. */
export function faultsOf(analysis: AudioAnalysis, limits: FaultLimits = DEFAULT_FAULT_LIMITS): FileFault[] {
  if (analysis.kind === "unreadable") return ["unreadable"];
  const found = new Set<FileFault>(measuredFaults(analysis, limits));
  return FILE_FAULTS.filter((fault) => found.has(fault));
}

function* measuredFaults(m: AudioMeasurement, limits: FaultLimits): Generator<FileFault> {
  if (m.cues === null) {
    // Nothing above -60 dBFS: every other number of this file is the level of its noise.
    yield "silent";
    return;
  }

  if (m.correlation !== null && m.correlation <= limits.flippedCorrelation) yield "flipped_channel";
  if (oneSideSilent(m, limits.sideImbalanceDb)) yield "one_side_silent";

  if (m.format.lossy) {
    const floor = limits.minBitrateKbps[m.format.codec] ?? limits.minBitrateKbps.other;
    if (m.format.bitrateKbps < floor) yield "low_bitrate";
  }
  if (m.format.sampleRate < limits.minSampleRate) yield "low_sample_rate";
  if (!boxPlaysRate(m.format.sampleRate)) yield "odd_sample_rate";

  const minutes = m.durationMs / 60_000;
  if (minutes > 0 && m.clipping.runs / minutes >= limits.clippedRunsPerMinute) yield "clipping";

  if (m.damagedPackets > 0) yield "dropouts";
  if (m.longestGapMs >= limits.deadAirMs) yield "dead_air";
}

function oneSideSilent(m: AudioMeasurement, imbalanceDb: number): boolean {
  const [left, right] = m.channels;
  if (m.channels.length !== 2 || left === undefined || right === undefined) return false;
  // A null level is minus infinity: that side is digital silence.
  if (left.rmsDbfs === null || right.rmsDbfs === null) return left.rmsDbfs !== right.rmsDbfs;
  return Math.abs(left.rmsDbfs - right.rmsDbfs) >= imbalanceDb;
}
