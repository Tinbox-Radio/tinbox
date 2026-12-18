import type { LibraryItem, NotPlayable } from "../api/library.ts";
import type { EntryChange, ScheduleEntry, ScheduleHour } from "../api/schedule.ts";
import { wallClock } from "./clock.ts";
import { problemOf } from "./item-picker-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { placeWord } from "./placement-words.ts";
import type { PlanRow } from "./schedule-words.ts";
import { NOT_PLAYABLE } from "./words.ts";

/**
 * The words and rules of what a person changes about one entry of an hour that has not started
 * (`src/routes/schedule.tsx`): another item of the library in its place, and whether it stays
 * when the hour is generated again. Where an entry stands in its hour is in
 * `entry-place-words.ts`. The API is the judge; what is here says before the call what the
 * page shows already.
 */

// ---------- What may be done to an entry ----------

export interface EntryActs {
  replace: boolean;
  lock: "lock" | "unlock" | null;
  /** To another place in its hour. */
  move: boolean;
  /** Out of its hour. */
  out: boolean;
}

const NOTHING: EntryActs = { replace: false, lock: null, move: false, out: false };

/**
 * What may be done to an entry of an hour that takes changes. A bulletin and a break are
 * filled by their own pages, so only an item's place is a person's to change. An item the
 * clock names comes back with every generating, so there is nothing to hold on to: it has no
 * lock until somebody puts another item there. An item that starts at a time the clock sets
 * keeps its place: it is not moved and not taken out, only replaced. Moving takes another
 * entry to stand before or after (`others`: how many the hour has besides this one).
 */
export function entryActsOf(
  entry: Pick<ScheduleEntry, "kind" | "origin" | "locked" | "start">,
  others: number,
): EntryActs {
  if (entry.kind !== "item") return NOTHING;
  const follows = entry.start.kind === "follow";
  const lock = entry.locked ? "unlock" : entry.origin === "fixed" ? null : "lock";
  return { replace: true, lock, move: follows && others > 0, out: follows };
}

/** The word on the button. */
export const lockWord = (act: "lock" | "unlock"): string => (act === "lock" ? "Lock" : "Unlock");

/** A moment on the station's clock, to the second: "14:28:08". */
const toTheSecond = (at: number, timeZone: string): string => wallClock(new Date(at), timeZone).time;

/**
 * What an entry goes by on its buttons: its title, and where another entry of the hour has the
 * same title (an ident plays more than once) when it starts, or which entry of the hour it is
 * when it stands in reserve.
 */
export function entrySaid(
  row: Pick<PlanRow, "id" | "title" | "startsAt">,
  rows: readonly Pick<PlanRow, "id" | "title">[],
  timeZone: string,
): string {
  if (!rows.some((other) => other.id !== row.id && other.title === row.title)) return row.title;
  if (row.startsAt !== null) return `${row.title} of ${toTheSecond(row.startsAt, timeZone)}`;
  const place = rows.findIndex((other) => other.id === row.id) + 1;
  return `${row.title}, ${placeWord(place, "en").toLowerCase()} in the hour`;
}

// ---------- Another item in an entry's place ----------

/** The item of the library that is to play there, as the search found it. */
export interface SwapItem {
  id: string;
  title: string;
  artists: string[];
  kind: LibraryItem["kind"];
  lengthMs: number | null;
  /** Why it would not go on air as it is; null when it would. */
  problem: NotPlayable | null;
}

export const swapItemOf = (
  item: Pick<LibraryItem, "id" | "title" | "artists" | "kind" | "lengthMs" | "archived" | "audio">,
): SwapItem => ({
  id: item.id,
  title: item.title,
  artists: item.artists.map((artist) => artist.name),
  kind: item.kind,
  lengthMs: item.lengthMs,
  problem: problemOf(item),
});

/**
 * Why an item of the library cannot stand in an hour, as far as the page can tell; null when it
 * can. An hour is planned with every entry's length, so an item nothing says the length of has
 * no place in one; neither has a file that cannot be played. An item whose audio is not stored
 * yet may be planned: a person chose it, and it plays once its audio is there.
 */
export function planProblem(item: SwapItem): string | null {
  if (item.problem === "archived") return "It is put away in the library, so it cannot be planned.";
  if (item.problem === "bad_file") return "Its file cannot be played, so it cannot be planned.";
  if (item.lengthMs === null)
    return "Nothing says how long it is, so it cannot be planned: it needs its audio or its cue points first.";
  return null;
}

/** What is wrong with the choice, as far as the page can tell; null when it can be sent. */
export function swapProblem(item: SwapItem | null, entry: Pick<ScheduleEntry, "itemId">): string | null {
  if (item === null) return "Choose the item that plays here.";
  if (item.id === entry.itemId) return "This is the item that stands here already.";
  return planProblem(item);
}

/**
 * What another length does to what follows, for a choice that can be sent; null when it moves
 * nothing worth a word: less than a second, or an entry in reserve, which has no place in the
 * hour yet.
 */
export function swapLengthNote(
  item: SwapItem | null,
  entry: Pick<ScheduleEntry, "itemId" | "durationMs" | "reserve">,
): string | null {
  if (item === null || swapProblem(item, entry) !== null) return null;
  if (item.lengthMs === null || entry.reserve) return null;
  const more = item.lengthMs - entry.durationMs;
  if (Math.abs(more) < 1000) return null;
  const by = `${lengthWords(Math.abs(more))} ${more > 0 ? "longer" : "shorter"}`;
  return `It is ${by} than what stands here: what follows it starts that much ${more > 0 ? "later" : "earlier"}, up to the next fixed start.`;
}

/**
 * What to look at about an item that can be planned in an hour, before it is: that it will not
 * play as it is, and that it stands in the hour already (in another entry than `but`).
 */
export function choiceNotes(
  item: SwapItem,
  hour: Pick<ScheduleHour, "startsAt" | "entries">,
  timeZone: string,
  but: string | null = null,
): string[] {
  const notes: string[] = [];
  if (item.problem !== null) {
    notes.push(
      `It will not play as it is: ${NOT_PLAYABLE[item.problem].said}. It keeps its place in the hour until it can.`,
    );
  }
  const twin = hour.entries.find((other) => other.id !== but && other.kind === "item" && other.itemId === item.id);
  if (twin !== undefined) {
    notes.push(
      twin.offsetMs === null
        ? "It stands in this hour already, in reserve."
        : `It plays in this hour already, at ${toTheSecond(Date.parse(hour.startsAt) + twin.offsetMs, timeZone)}.`,
    );
  }
  return notes;
}

/** What to look at about a choice that can be sent, before it is. */
export function swapNotes(
  item: SwapItem | null,
  entry: Pick<ScheduleEntry, "id" | "itemId">,
  hour: Pick<ScheduleHour, "startsAt" | "entries">,
  timeZone: string,
): string[] {
  if (item === null || swapProblem(item, entry) !== null) return [];
  return choiceNotes(item, hour, timeZone, entry.id);
}

/** What is sent; null while there is nothing to send. */
export function swapOf(item: SwapItem | null, entry: Pick<ScheduleEntry, "itemId">): EntryChange | null {
  return item === null || swapProblem(item, entry) !== null ? null : { itemId: item.id };
}

/** Beside the button: what putting an item there does besides. */
export const SWAP_SAYING =
  "It is locked in its place: it stays when the hour is generated again, until somebody unlocks it. The hour is laid out again around its length.";

export const swapWords = (pending: boolean): string => (pending ? "Putting it there…" : "Put it there");

/** What the question to generate an hour again says of what stays. */
export const AGAIN_SAYING =
  "The hour is made from its clock again: every pick is made anew, an entry that was moved goes back to its place, one that was taken out comes back and one that was added goes. What is locked stays.";

/** Under the plan, for who may change it. */
export const CHANGING_NOTE =
  "An entry that is locked stays when its hour is generated again. Bulletins and breaks are filled by their own pages, and an entry with a fixed start keeps its place.";
