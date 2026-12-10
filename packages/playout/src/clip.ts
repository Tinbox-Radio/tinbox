import type { Clip } from "@tinbox/contract";
import { playbackGainDb, type LoudnessTarget } from "@tinbox/library";
import type { NeededFile, NotPlayable, PlayItem } from "./model.ts";

/** Faults that keep a file off air, whatever else is allowed. */
const OFF_AIR: ReadonlySet<string> = new Set(["unreadable", "silent", "odd_sample_rate"]);

/** The contract's limits for a clip's gain. */
const GAIN_MIN_DB = -60;
const GAIN_MAX_DB = 30;

export type ClipResult = { clip: Clip; file: NeededFile } | { reason: NotPlayable };

/**
 * An item as the box plays it: its file, where to start, where the next entry starts, where to
 * stop, and the gain that brings it to the station's loudness.
 *
 * An item without cue points plays its whole file. Cue points past the end of the audio are
 * brought back to it, and the segue point always lies between start and stop, so the engine
 * never has to mend a clip.
 *
 * An item that is put away does not play, wherever it still stands: that is asked first, since it
 * is what a person decided, whatever its file is like.
 */
export function clipOf(item: PlayItem, target: LoudnessTarget): ClipResult {
  if (item.archived) return { reason: "archived" };
  const audio = item.audio;
  if (audio === null) return { reason: "no_audio" };
  if (audio.faults.some((fault) => OFF_AIR.has(fault))) return { reason: "bad_file" };

  const cueInMs = Math.max(0, item.cueInMs ?? 0);
  const end = item.cueOutMs ?? audio.durationMs;
  if (end === null) return { reason: "no_length" };
  const cueOutMs = audio.durationMs === null ? end : Math.min(end, audio.durationMs);
  if (cueOutMs <= cueInMs) return { reason: "no_length" };
  const segueMs = Math.min(cueOutMs, Math.max(cueInMs, item.segueMs ?? cueOutMs));

  const gain = audio.loudness === null ? 0 : playbackGainDb(audio.loudness, target);
  return {
    clip: {
      itemId: item.id,
      sha256: audio.sha256,
      cueInMs,
      segueMs,
      cueOutMs,
      gainDb: Math.min(GAIN_MAX_DB, Math.max(GAIN_MIN_DB, gain)),
      flipRight: audio.faults.includes("flipped_channel"),
    },
    file: { sha256: audio.sha256, sizeBytes: audio.bytes },
  };
}

/** Collects the files a box needs, each once, in the order of their names. */
export class Files {
  readonly #bytes = new Map<string, number>();

  add(file: NeededFile): void {
    this.#bytes.set(file.sha256, file.sizeBytes);
  }

  list(): NeededFile[] {
    return [...this.#bytes]
      .map(([sha256, sizeBytes]) => ({ sha256, sizeBytes }))
      .toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  }
}
