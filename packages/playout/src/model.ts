import type { FreshRule } from "@tinbox/bulletins";
import type { Loudness } from "@tinbox/contract";
import type { LoudnessTarget } from "@tinbox/library";
import type { Start } from "@tinbox/scheduler";

/**
 * What the cloud knows about a station's day, as the day log builder is given it. Everything is
 * plain data: the service that reads the database fills these in, and tests write them by hand.
 */

/** A stored audio file. */
export interface StoredAudio {
  sha256: string;
  bytes: number;
  /** The length of the decoded audio; null when it was never measured. */
  durationMs: number | null;
  /** Null when the file has not been analysed: it then plays as it is. */
  loudness: Loudness | null;
  /** The file's fault codes (`FILE_FAULTS` of @tinbox/library). */
  faults: readonly string[];
}

/** Anything with cue points that plays from one file: a library item, or a bulletin that arrived. */
export interface PlayItem {
  id: string;
  /** Put away in the library: it plays nowhere, also where it was planned before. */
  archived: boolean;
  cueInMs: number | null;
  segueMs: number | null;
  cueOutMs: number | null;
  /** Null while no file is stored for it. */
  audio: StoredAudio | null;
}

interface PlannedBase {
  /** The schedule entry's id: what the box reports back as played. */
  id: string;
  start: Start;
  /** Planned past the next fixed start: plays only when the hour runs short. */
  reserve: boolean;
  /** The planned start in the hour; null for a reserve entry. */
  offsetMs: number | null;
}

export type PlannedEntry =
  | (PlannedBase & { kind: "item"; itemId: string })
  | (PlannedBase & { kind: "bulletin"; feedId: string })
  | (PlannedBase & { kind: "break"; breakTypeId: string });

/** One scheduled hour with its entries in order. */
export interface PlannedHour {
  /** Milliseconds since 1970. */
  startsAt: number;
  entries: readonly PlannedEntry[];
}

/** What a bulletin slot needs to know of its feed. */
export interface FeedPlay {
  id: string;
  /** How long a bulletin usually is. */
  expectedMs: number;
  fresh: FreshRule;
  fallback: "skip" | "stale" | "item";
  fallbackItemId: string | null;
  introItemId: string | null;
  outroItemId: string | null;
}

/** The jingles around a break of this type. */
export interface BreakTypePlay {
  id: string;
  openItemId: string | null;
  closeItemId: string | null;
}

/** One spot standing in a break. */
export interface BreakSpot {
  /** The placement's id. */
  id: string;
  itemId: string;
}

export interface DayInput {
  stationId: string;
  /** The station's day, YYYY-MM-DD. */
  date: string;
  timeZone: string;
  /** The hours of the day that have a schedule. */
  hours: readonly PlannedHour[];
  /** Whether the last hour of the day before has a schedule: the day then goes on from it. */
  scheduledBefore: boolean;
  /** Every item the day names: entries, spots, jingles, fallbacks. */
  items: ReadonlyMap<string, PlayItem>;
  feeds: ReadonlyMap<string, FeedPlay>;
  breakTypes: ReadonlyMap<string, BreakTypePlay>;
  /** The spots of each break in the order they play, by `breakKey()` of @tinbox/ads. */
  spots: ReadonlyMap<string, readonly BreakSpot[]>;
  target: LoudnessTarget;
}

/** Why something planned is not in the log. */
export type NotPlayable =
  /** The item is put away in the library. */
  | "archived"
  /** No file is stored for the item. */
  | "no_audio"
  /** Its file cannot be played: unreadable, nothing to hear, or a sample rate the box refuses. */
  | "bad_file"
  /** Its cue points and its file leave nothing to play. */
  | "no_length"
  /** The item is not in the library (any more). */
  | "unknown_item";

/** What the item was to be in the log. */
export type ClipRole = "item" | "spot" | "break_open" | "break_close" | "intro" | "outro" | "fallback";

/** Something the day planned that the box will not play as planned. */
export type Problem =
  | { kind: "not_playable"; reason: NotPlayable; role: ClipRole; entryId: string; itemId: string }
  | { kind: "unknown_feed"; entryId: string; feedId: string };

/** A file the box must hold. */
export interface NeededFile {
  sha256: string;
  sizeBytes: number;
}
