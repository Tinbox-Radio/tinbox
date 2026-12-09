import type { AudioAnalysis } from "@tinbox/contract";
import type { Finding, StreamDownReason, Subject } from "./model.ts";

/**
 * A station's public stream, judged from outside: Tinbox listens to a few seconds of it the way
 * a listener would, every half minute. This is the one check that still works when the whole
 * site is cut off, and the only one that hears what listeners hear.
 *
 * Listening itself is `./probe`; here is what a look means.
 */

export interface StreamLimits {
  /** Quieter than this on every channel is silence. Programme sound sits 30 dB and more above it. */
  silentBelowDbfs: number;
  /** Less sound than this is too little to call silence. */
  judgeFromMs: number;
  /**
   * This many looks in a row must find the stream down or silent before anyone is told: one
   * look that fails is a hiccup of the internet more often than a stream that is off.
   */
  badInRow: number;
  /** A stream must be found right this long without a gap before its alert is over. */
  settleMs: number;
  /** A stream that was not listened to for this many of its own turns is not being watched. */
  staleAfterTurns: number;
  /** ... and never sooner than this. */
  staleAfterMs: number;
}

export const DEFAULT_STREAM_LIMITS: StreamLimits = {
  silentBelowDbfs: -50,
  judgeFromMs: 1000,
  badInRow: 2,
  settleMs: 60_000,
  staleAfterTurns: 4,
  staleAfterMs: 120_000,
};

/** How a stream is coded, as far as its server and its sound say. For people; nothing is decided on it. */
export interface StreamFormat {
  contentType: string | null;
  codec: string | null;
  bitrateKbps: number | null;
  sampleRate: number | null;
  channels: number | null;
}

/**
 * What one look at a stream found.
 *
 * - `ok`: it plays. `judged` is false when Tinbox has no decoder for it (AAC, until its licence
 *   is taken): then it is known to be up, and nothing is known about silence.
 * - `silent`: it plays, without sound.
 * - `down`: it could not be listened to.
 */
export type StreamLook =
  | { outcome: "ok"; judged: boolean; levelDbfs: number | null; format: StreamFormat }
  | { outcome: "silent"; levelDbfs: number | null; format: StreamFormat }
  | { outcome: "down"; reason: StreamDownReason };

/** The loudest channel, where null is "no signal at all". */
function loudest(levels: readonly (number | null)[]): number | null {
  let level: number | null = null;
  for (const one of levels) {
    if (one !== null && (level === null || one > level)) level = one;
  }
  return level;
}

/**
 * What the analyser's measurement of a few captured seconds says about the stream. The analyser
 * measures; this judges. A capture it cannot decode says nothing about silence.
 */
export function lookOf(
  analysis: AudioAnalysis,
  contentType: string | null,
  limits: StreamLimits = DEFAULT_STREAM_LIMITS,
): Extract<StreamLook, { outcome: "ok" | "silent" }> {
  if (analysis.kind === "unreadable") {
    return {
      outcome: "ok",
      judged: false,
      levelDbfs: null,
      format: { contentType, codec: null, bitrateKbps: null, sampleRate: null, channels: null },
    };
  }
  const format: StreamFormat = {
    contentType,
    codec: analysis.format.codec,
    bitrateKbps: analysis.format.bitrateKbps,
    sampleRate: analysis.format.sampleRate,
    channels: analysis.format.channels,
  };
  const levelDbfs = loudest(analysis.channels.map((channel) => channel.rmsDbfs));
  const quiet = levelDbfs === null || levelDbfs < limits.silentBelowDbfs;
  if (!quiet) return { outcome: "ok", judged: true, levelDbfs, format };
  // A fraction of a second without sound is a pause, not a silent stream.
  if (analysis.durationMs < limits.judgeFromMs) return { outcome: "ok", judged: false, levelDbfs, format };
  return { outcome: "silent", levelDbfs, format };
}

/** How many looks in a row found the stream wrong, and since when. */
export interface StreamRun {
  badInRow: number;
  badSince: number | null;
}

/** The run after one more look: a good look ends it, a bad one adds to it. */
export function runAfter(run: StreamRun, look: StreamLook, now: number): StreamRun {
  if (look.outcome === "ok") return { badInRow: 0, badSince: null };
  return { badInRow: Math.max(0, run.badInRow) + 1, badSince: run.badSince ?? now };
}

export interface WatchedStream extends StreamRun {
  id: string;
  name: string;
  archivedAt: number | null;
  /** How often it is listened to, in seconds. */
  checkEveryS: number;
  checkedAt: number | null;
  outcome: StreamLook["outcome"] | null;
  /** Why it was down at the last look; null unless it was. */
  reason: StreamDownReason | null;
  /** The level at the last look that measured one. */
  levelDbfs: number | null;
}

/** After how long without a look a stream counts as not listened to. */
export function staleAfterMs(checkEveryS: number, limits: StreamLimits = DEFAULT_STREAM_LIMITS): number {
  return Math.max(limits.staleAfterMs, limits.staleAfterTurns * checkEveryS * 1000);
}

/**
 * Is the stream on? An archived stream is not watched. One that was never listened to, or not
 * lately (nobody is listening: the worker is away), or that failed once so far, is not known
 * either way: nothing opens and nothing is called over.
 */
export function streamFinding(
  stream: WatchedStream,
  now: number,
  limits: StreamLimits = DEFAULT_STREAM_LIMITS,
): Finding | null {
  if (stream.archivedAt !== null) return null;
  const subject: Subject = { kind: "stream", id: stream.id, name: stream.name };
  const unknown: Finding = { subject, code: "stream_off", level: "unknown" };
  if (stream.checkedAt === null || stream.outcome === null) return unknown;
  if (now - stream.checkedAt > staleAfterMs(stream.checkEveryS, limits)) return unknown;
  if (stream.outcome === "ok") return { subject, code: "stream_off", level: "ok" };
  if (stream.badInRow < limits.badInRow) return unknown;
  const down = stream.outcome === "down";
  return {
    subject,
    code: "stream_off",
    level: "error",
    since: stream.badSince,
    detail: {
      code: "stream_off",
      state: stream.outcome,
      reason: down ? (stream.reason ?? "bad_response") : null,
      levelDbfs: down ? null : stream.levelDbfs,
    },
  };
}
