import { levelBytes, type WaveLevels, type WaveMark } from "@tinbox/ui";
import type { Cues, FileWaveform, SentCues } from "../api/library.ts";
import { say, type Lang, type Said } from "./language.ts";
import { cueWords } from "./library-words.ts";

/**
 * What an item's page says and does around its sound: the waveform with the cue points on it,
 * cue points moved by dragging, and where to listen from. The page draws; this decides.
 */

/** The five cue points, in the order they come in a file. */
export const CUE_KEYS = ["inMs", "introMs", "outroMs", "segueMs", "outMs"] as const;
export type CueKey = (typeof CUE_KEYS)[number];

/** Each cue point's short flag on the waveform and its name, as the Cue points table says it. */
const NAMES: Readonly<Record<CueKey, { flag: Said; name: Said }>> = {
  inMs: { flag: { en: "Start", nl: "Start" }, name: { en: "Start", nl: "Start" } },
  introMs: { flag: { en: "Intro", nl: "Intro" }, name: { en: "Intro ends", nl: "Einde intro" } },
  outroMs: { flag: { en: "Outro", nl: "Outro" }, name: { en: "Outro starts", nl: "Begin outro" } },
  segueMs: { flag: { en: "Next", nl: "Volgende" }, name: { en: "Next starts", nl: "Volgende start" } },
  outMs: { flag: { en: "End", nl: "Einde" }, name: { en: "End", nl: "Einde" } },
};

/** A cue point's flag and name in the reader's language. */
export const cueName = (key: CueKey, lang: Lang = "en"): { flag: string; name: string } => ({
  flag: say(lang, NAMES[key].flag),
  name: say(lang, NAMES[key].name),
});

export const CUE_NAMES: Readonly<Record<CueKey, { flag: string; name: string }>> = {
  inMs: cueName("inMs"),
  introMs: cueName("introMs"),
  outroMs: cueName("outroMs"),
  segueMs: cueName("segueMs"),
  outMs: cueName("outMs"),
};

export const isCueKey = (key: string): key is CueKey => (CUE_KEYS as readonly string[]).includes(key);

/** The waveform's levels from the API's answer. */
export const levelsOf = (waveform: FileWaveform): WaveLevels => ({
  pointMs: waveform.pointMs,
  peak: levelBytes(waveform.peak),
  rms: levelBytes(waveform.rms),
});

/** The cue points that are set, as marks on the waveform. */
export function cueMarks(cues: SentCues | null, lang: Lang = "en"): WaveMark[] {
  if (cues === null) return [];
  return CUE_KEYS.flatMap((key) => {
    const atMs = cues[key];
    const { flag, name } = cueName(key, lang);
    return atMs === null ? [] : [{ key, atMs, label: flag, name }];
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
  lang: Lang = "en",
): { key: CueKey; name: string; from: number; to: number }[] {
  return CUE_KEYS.flatMap((key) => {
    const from = before[key];
    const to = after[key];
    return from === null || to === null || from === to ? [] : [{ key, name: cueName(key, lang).name, from, to }];
  });
}

/** What was moved, in a sentence. */
export function movedWords(moved: ReturnType<typeof cuesMoved>, lang: Lang = "en"): string {
  return moved
    .map(({ name, from, to }) =>
      say(lang, {
        en: `${name} from ${cueWords(from)} to ${cueWords(to)}`,
        nl: `${name} van ${cueWords(from)} naar ${cueWords(to)}`,
      }),
    )
    .join(", ");
}

/** To hear where something ends and the next takes over, listening starts this long before it. */
export const LEAD_IN_MS = 5000;

/** Where listening from a cue point starts: at it, or a little before a point where something ends. */
export function listenFrom(key: CueKey, atMs: number): number {
  return key === "inMs" || key === "introMs" ? atMs : Math.max(0, atMs - LEAD_IN_MS);
}

/** What the button that listens from a cue point says to a screen reader. */
export function listenWords(key: CueKey, lang: Lang = "en"): string {
  const name = cueName(key, lang).name.toLowerCase();
  const seconds = LEAD_IN_MS / 1000;
  return key === "inMs" || key === "introMs"
    ? say(lang, { en: `Listen from "${name}"`, nl: `Luister vanaf "${name}"` })
    : say(lang, {
        en: `Listen to the ${seconds} seconds before "${name}"`,
        nl: `Luister naar de ${seconds} seconden vóór "${name}"`,
      });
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
export const playerWords = (atMs: number, fileMs: number, lang: Lang = "en"): string =>
  `${cueWords(atMs)} ${say(lang, { en: "of", nl: "van" })} ${cueWords(fileMs)}`;
