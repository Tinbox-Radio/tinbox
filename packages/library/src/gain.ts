import type { Loudness } from "@tinbox/contract";

/** What a station wants every item to sound like, before its own processor. */
export interface LoudnessTarget {
  /** Integrated loudness to bring every item to, in LUFS. */
  readonly loudnessLufs: number;
  /** No item's true peak may end above this after the gain, in dBTP. */
  readonly peakCeilingDbtp: number;
}

/**
 * The gain, in dB, the engine applies to one file so that it plays at the station's target.
 *
 * A quiet file is turned up only as far as its peaks allow: the engine has no limiter, and a
 * peak over the ceiling would clip. A file that could not be measured (too short, silent)
 * plays as it is. Rounded to 0.1 dB, which nobody hears and everybody can read.
 */
export function playbackGainDb(loudness: Loudness, target: LoudnessTarget): number {
  if (loudness.integratedLufs === null) return 0;
  const wanted = target.loudnessLufs - loudness.integratedLufs;
  const headroom =
    loudness.truePeakDbtp === null ? Number.POSITIVE_INFINITY : target.peakCeilingDbtp - loudness.truePeakDbtp;
  const gain = Math.min(wanted, headroom);
  return Math.round(gain * 10) / 10 + 0;
}
