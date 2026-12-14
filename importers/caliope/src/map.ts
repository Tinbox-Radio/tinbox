import { nameKey, WEEK_HOURS } from "@tinbox/db";
import type { ItemKind } from "@tinbox/db/schema";
import type { CaliopeDayPart, CaliopeItem } from "./model.ts";

/** Pure mapping from Caliope's words and numbers to Tinbox's. No I/O: every rule has a test. */

const KINDS: Readonly<Record<string, ItemKind>> = {
  standard: "song",
  jingle: "jingle",
  commercial: "spot",
  promo: "promo",
};

/** Caliope's item types Agenda, Info and Background, and items without a type, become `other`. */
export function kindOf(type: string): ItemKind {
  return KINDS[type.trim().toLowerCase()] ?? "other";
}

export interface Cues {
  cueInMs: number;
  introMs: number | null;
  outroMs: number | null;
  segueMs: number | null;
  cueOutMs: number;
}

/** Caliope's own numbers, kept with the import so cue points can be worked out again later. */
export interface RawCues {
  preroll: number;
  intro: number;
  outro: number;
  nextpoint: number;
  postroll: number;
  length: number;
}

export type CueProblem = "no_length" | "cues_out_of_range";

/**
 * Caliope's cue values as positions from the start of the file. What each value is measured
 * from was checked against Radio Beach's play log (6,492 plays of the last 40 days):
 *
 * - `preroll`: silence at the start; playback starts after it.
 * - `postroll`: silence at the end; playback stops `postroll` before the end of the file. The
 *   logged play time is `length - preroll - postroll` (median difference 57 ms).
 * - `nextpoint`: zero or negative, measured from where playback stops. The next item starts
 *   `length - preroll - postroll + nextpoint` after this one (median difference 14 ms).
 * - `outro`: measured back from where playback stops, like `nextpoint`.
 * - `intro`: measured from where playback starts; it is often smaller than `preroll`.
 *
 * `length` is whole seconds for files Caliope never scanned, so positions near the end can be up
 * to a second off until Tinbox has measured the file itself.
 */
export function cuesOf(raw: RawCues): Cues | CueProblem {
  if (raw.length <= 0) return "no_length";
  const cueInMs = Math.max(raw.preroll, 0);
  const cueOutMs = raw.length - Math.max(raw.postroll, 0);
  if (cueOutMs <= cueInMs) return "cues_out_of_range";
  const within = (position: number): number | null => (position > cueInMs && position < cueOutMs ? position : null);
  return {
    cueInMs,
    introMs: raw.intro > 0 ? within(cueInMs + raw.intro) : null,
    outroMs: raw.outro > 0 ? within(cueOutMs - raw.outro) : null,
    // Without a next point the next item starts when this one stops: no position of its own.
    segueMs: raw.nextpoint < 0 ? within(cueOutMs + raw.nextpoint) : null,
    cueOutMs,
  };
}

/**
 * Where the audio sits below the old library folder, with forward slashes: `U:\muziek1` and
 * `Song.mp3` become `muziek1/Song.mp3`. The spelling is kept as Caliope has it; Windows did not
 * mind the case, so whoever looks the file up must not either.
 */
export function sourcePathOf(folder: string | null, fileName: string | null): string | null {
  const name = (fileName ?? "").trim();
  if (name === "") return null;
  const parts = (folder ?? "")
    .replace(/^[a-z]:/i, "")
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return [...parts, name].join("/");
}

const NO_EXTENSION = /\.[a-z0-9]{2,4}$/i;

/** The item's name, or its file name without the extension when Caliope has no name for it. */
export function titleOf(item: Pick<CaliopeItem, "name" | "fileName">): string | null {
  const name = item.name.trim();
  if (nameKey(name) !== "") return name;
  const fromFile = (item.fileName ?? "").trim().replace(NO_EXTENSION, "");
  return nameKey(fromFile) === "" ? null : fromFile;
}

/** A year Caliope really knows; it stores 0 for unknown. */
export function yearOf(year: number | null): number | null {
  return year !== null && year >= 1000 && year <= 2999 ? year : null;
}

export function textOf(value: string | null): string | null {
  const text = (value ?? "").trim();
  return text === "" ? null : text;
}

/** Names worth keeping, first spelling first, each artist once. */
export function artistNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const key = nameKey(name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
  }
  return kept;
}

/**
 * A day part's seven days as Tinbox's 168 hours, Monday first. Null for a day part that allows
 * every hour: in Tinbox an item without a day part may always play.
 */
export function weekMaskOf(dayPart: CaliopeDayPart): string | null {
  const mask = dayPart.days.join("");
  if (mask.length !== WEEK_HOURS) throw new Error(`day part ${dayPart.id} does not have 7 days of 24 hours`);
  return mask.includes("0") ? mask : null;
}

/** "LANGUAGE" reads better as "Language"; a name already in mixed case is left alone. */
export function tidyLabel(label: string): string {
  const text = label.trim();
  if (text === "" || text !== text.toUpperCase()) return text;
  return text.charAt(0) + text.slice(1).toLowerCase();
}

/**
 * Gives every name a key no other has, in the order given: a second "Jingles" in the same place
 * becomes "Jingles (2)". Returns the names to use, by the caller's own ids.
 */
export function distinctNames<Id>(entries: readonly { id: Id; name: string }[]): Map<Id, string> {
  const taken = new Set<string>();
  const result = new Map<Id, string>();
  for (const entry of entries) {
    const base = nameKey(entry.name) === "" ? "Unnamed" : entry.name.trim();
    let name = base;
    for (let n = 2; taken.has(nameKey(name)); n++) name = `${base} (${n})`;
    taken.add(nameKey(name));
    result.set(entry.id, name);
  }
  return result;
}

/** What deciding on twins needs to know of one Caliope item. */
export interface TwinCandidate {
  id: number;
  kind: ItemKind;
  hidden: boolean;
  /** Where its audio lies, as `pathKey` makes it; null without a file. */
  fileKey: string | null;
  /** The audio Tinbox already stores for the item an earlier run made of it, if any. */
  mediaFileId: string | null;
  /** In at least one category that has no categories below it. */
  inLeafCategory: boolean;
  lastPlayedAt: Date | null;
}

/**
 * Songs that are one recording: Caliope puts an item in one category, so a song a station wanted
 * in two categories became two items on one file. Checked on Radio Beach's copy of 8 Dec 2026:
 * 1,061 files had 2 to 4 items, nearly all a song under a decade (which Caliope never plays) and
 * the same song again under "Anderstalig" or a language; 62 more songs were the same file saved
 * in two folders, which Tinbox sees once it stores both under one SHA-256.
 *
 * Songs sharing a file or a stored audio file are joined, also through each other. Spots, jingles
 * and the rest stay apart: a spot is one campaign's, whatever its file.
 *
 * Returns, for every item of a group of two or more, the item that the group becomes. The one
 * kept before stays kept, so a second run does not swap the fields over; otherwise the first of:
 * not hidden, in a category without children (where Caliope plays from), played last, the
 * oldest id. On Radio Beach this keeps the copy that aired most in 1,045 of 1,055 groups; the
 * other 10 keep the copy the station has not hidden.
 */
export function keepersOf(
  items: readonly TwinCandidate[],
  keptBefore: ReadonlySet<number> = new Set(),
): Map<number, number> {
  const songs = items.filter((one) => one.kind === "song");
  const parent = new Map<number, number>(songs.map((one) => [one.id, one.id]));
  const rootOf = (id: number): number => {
    let root = id;
    for (let up = parent.get(root); up !== undefined && up !== root; up = parent.get(root)) root = up;
    parent.set(id, root);
    return root;
  };
  const firstBy = new Map<string, number>();
  const join = (key: string, id: number): void => {
    const first = firstBy.get(key);
    if (first === undefined) firstBy.set(key, id);
    else parent.set(rootOf(id), rootOf(first));
  };
  for (const one of songs) {
    if (one.fileKey !== null) join(`file:${one.fileKey}`, one.id);
    if (one.mediaFileId !== null) join(`media:${one.mediaFileId}`, one.id);
  }

  const groups = new Map<number, TwinCandidate[]>();
  for (const one of songs) {
    const root = rootOf(one.id);
    groups.set(root, [...(groups.get(root) ?? []), one]);
  }
  const played = (one: TwinCandidate): number => one.lastPlayedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const keepers = new Map<number, number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [keeper] = group.toSorted(
      (a, b) =>
        Number(a.hidden) - Number(b.hidden) ||
        Number(keptBefore.has(b.id)) - Number(keptBefore.has(a.id)) ||
        Number(b.inLeafCategory) - Number(a.inLeafCategory) ||
        played(b) - played(a) ||
        a.id - b.id,
    );
    if (!keeper) continue;
    for (const one of group) keepers.set(one.id, keeper.id);
  }
  return keepers;
}
