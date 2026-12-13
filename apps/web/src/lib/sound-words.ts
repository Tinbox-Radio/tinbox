import { levelBytes, type WaveLevels, type WaveMark } from "@tinbox/ui";
import type { Cues, FileWaveform, SentCues } from "../api/library.ts";
import { cueWords } from "./library-words.ts";

/**
 * What an item's page says and does around its sound: the waveform with the cue points on it,
 * cue points moved by dragging, and where to listen from. The page draws; this decides.
 */

/** The five cue points, in the order they come in a file. */
export const CUE_KEYS = ["inMs", "introMs", "outroMs", "segueMs", "outMs"] as const;
export type CueKey = (typeof CUE_KEYS)[number];

/** Each cue point's short flag on the waveform and its name, as the Cue points table says it. */
export const CUE_NAMES: Readonly<Record<CueKey, { flag: string; name: string }>> = {
  inMs: { flag: "Start", name: "Start" },
  introMs: { flag: "Intro", name: "Intro ends" },
  outroMs: { flag: "Outro", name: "Outro starts" },
  segueMs: { flag: "Next", name: "Next starts" },
  outMs: { flag: "End", name: "End" },
};

export const isCueKey = (key: string): key is CueKey => (CUE_KEYS as readonly string[]).includes(key);

/** The waveform's levels from the API's answer. */
export const levelsOf = (waveform: FileWaveform): WaveLevels => ({
  pointMs: waveform.pointMs,
  peak: levelBytes(waveform.peak),
  rms: levelBytes(waveform.rms),
});

/** The cue points that are set, as marks on the waveform. */
export function cueMarks(cues: SentCues | null): WaveMark[] {
  if (cues === null) return [];
  return CUE_KEYS.flatMap((key) => {
    const atMs = cues[key];
    return atMs === null ? [] : [{ key, atMs, label: CUE_NAMES[key].flag, name: CUE_NAMES[key].name }];
  });
}

/** The five points of an item, as they are sent; all null when it has none. */
export const sentOf = (cues: Cues | null): SentCues => ({
  inMs: cues?.inMs ?? null,
  introMs: cues?.introMs ?? null,
  outroMs: cues?.outroMs ?? null,
  segueMs: cues?.segueMs ?? null,
  outMs: cues?.outMs ?? null,
});

const set = (value: number | null): value is number => value !== null;

/**
 * A cue point moved to a place, kept where it may lie: the start before everything else, the
 * end after everything else, the others between start and end, and all inside the file. It
 * stops at a neighbour rather than jump over it.
 */
export function moveCue(cues: SentCues, key: CueKey, atMs: number, fileMs: number): SentCues {
  const others = CUE_KEYS.filter((other) => other !== key)
    .map((other) => cues[other])
    .filter(set);
  let low = 0;
  let high = fileMs;
  if (key === "inMs") high = Math.min(high, ...others);
  else if (key === "outMs") low = Math.max(low, ...others);
  else {
    if (cues.inMs !== null) low = cues.inMs;
    if (cues.outMs !== null) high = Math.min(high, cues.outMs);
  }
  // Intro and outro keep their order too: the singing starts before it ends.
  if (key === "introMs" && cues.outroMs !== null) high = Math.min(high, cues.outroMs);
  if (key === "outroMs" && cues.introMs !== null) low = Math.max(low, cues.introMs);
  const place = Math.round(Math.min(Math.max(atMs, low), Math.max(low, high)));
  return { ...cues, [key]: place };
}

/** What differs between the cue points as they are and as they were moved; empty when nothing does. */
export function cuesMoved(
  before: SentCues,
  after: SentCues,
): { key: CueKey; name: string; from: number; to: number }[] {
  return CUE_KEYS.flatMap((key) => {
    const from = before[key];
    const to = after[key];
    return from === null || to === null || from === to ? [] : [{ key, name: CUE_NAMES[key].name, from, to }];
  });
}

/** What was moved, in a sentence. */
export function movedWords(moved: ReturnType<typeof cuesMoved>): string {
  return moved.map(({ name, from, to }) => `${name} from ${cueWords(from)} to ${cueWords(to)}`).join(", ");
}

/** To hear where something ends and the next takes over, listening starts this long before it. */
export const LEAD_IN_MS = 5000;

/** Where listening from a cue point starts: at it, or a little before a point where something ends. */
export function listenFrom(key: CueKey, atMs: number): number {
  return key === "inMs" || key === "introMs" ? atMs : Math.max(0, atMs - LEAD_IN_MS);
}

/** What the button that listens from a cue point says to a screen reader. */
export function listenWords(key: CueKey): string {
  const name = CUE_NAMES[key].name.toLowerCase();
  return key === "inMs" || key === "introMs"
    ? `Listen from "${name}"`
    : `Listen to the ${LEAD_IN_MS / 1000} seconds before "${name}"`;
}

/** The stretch around a cue point that the close look shows. */
export const DETAIL_MS = 6000;

/** The close look's stretch around a place, kept inside the file. */
export function detailAround(atMs: number, fileMs: number): { fromMs: number; toMs: number } {
  const span = Math.min(DETAIL_MS, fileMs);
  const fromMs = Math.min(Math.max(0, atMs - span / 2), fileMs - span);
  return { fromMs, toMs: fromMs + span };
}

/** Where the player stands, against the length of the file. */
export const playerWords = (atMs: number, fileMs: number): string => `${cueWords(atMs)} of ${cueWords(fileMs)}`;
