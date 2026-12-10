/**
 * What the generator reads and what it gives back, as plain data. The caller (the API) loads the
 * library, the clocks and the history; nothing here knows a database or a clock on the wall.
 *
 * Times are milliseconds: instants since the Unix epoch, offsets from the start of the hour.
 */

export const HOUR_MS = 3_600_000;

export type ItemKind = "song" | "jingle" | "spot" | "promo" | "other";

export interface LibraryItem {
  id: string;
  kind: ItemKind;
  /** What title separation matches on. */
  titleKey: string;
  artistIds: readonly string[];
  /** The categories the item is in itself. */
  categoryIds: readonly string[];
  /** Its time on air: from where playback starts to where the next item starts. */
  durationMs: number;
  /** When it may play: 168 characters of 0 and 1, Monday 00:00 first. Null for any time. */
  hours: string | null;
}

export interface Library {
  /** Only what may be scheduled: the caller leaves out archived items and those without audio. */
  items: readonly LibraryItem[];
  /** Every category with its parent: a slot for a category also draws from those below it. */
  categories: readonly { id: string; parentId: string | null }[];
}

/**
 * When an element of a clock starts.
 *
 * - `follow`: when the element before it ends.
 * - `fixed`: at this offset, to the second. What is on air is cut, and elements listed before it
 *   that have not started are skipped.
 * - `soft`: when the item on air at this offset ends; elements listed before it that have not
 *   started by then are skipped. It starts earlier when everything before it has played.
 */
export type Start = { kind: "follow" } | { kind: "fixed"; offsetMs: number } | { kind: "soft"; offsetMs: number };

export type ClockElement = { start: Start } & (
  | { kind: "category"; categoryIds: readonly string[] }
  | { kind: "item"; itemId: string }
  | { kind: "bulletin"; feedId: string; durationMs: number }
  | { kind: "break"; breakTypeId: string; durationMs: number }
);

export interface Clock {
  id: string;
  elements: readonly ClockElement[];
}

export interface Rules {
  /** Two songs that share an artist start at least this far apart. 0 switches the rule off. */
  artistSeparationMs: number;
  /** Two songs with the same title start at least this far apart. 0 switches the rule off. */
  titleSeparationMs: number;
  /**
   * 0 plays the item of the category that has rested longest, every time. A higher number picks
   * at random among that share of the category: 10 is the longest-rested tenth.
   */
  rotationSpreadPct: number;
  /** Whether an item's own hours (`LibraryItem.hours`) hold it back. */
  enforceDayParts: boolean;
}

export interface HourRequest {
  /** The instant the hour starts. */
  startsAt: number;
  /** Which hour of the station's week this is: Monday 00:00 is 0, Sunday 23:00 is 167. */
  weekHour: number;
  /** Null when the station has no clock for this hour. */
  clock: Clock | null;
  /**
   * What happens at the end of the hour. `cut`: the next hour starts on time and cuts what is on
   * air (its first element is fixed at 0). `overrun`: the item on air plays out first.
   */
  endsWith: "cut" | "overrun";
  /** Items a person fixed in place, by the index of the clock element they fill. */
  pins: ReadonlyMap<number, string> | null;
  /** Items a person added to the hour and holds on to, in the order they stand in. */
  added: readonly Added[] | null;
}

/**
 * An item a person added to an hour. It fills no place of the clock: it stands after one, and
 * follows it. Such an item is planned like one a person fixed in a place of the clock.
 */
export interface Added {
  /** The index of the clock element it stands after. -1 stands first; past the clock's end is last. */
  after: number;
  itemId: string;
}

export interface Play {
  itemId: string;
  at: number;
}

export interface GenerateInput {
  library: Library;
  rules: Rules;
  /** In time order. They need not follow each other. */
  hours: readonly HourRequest[];
  /** Each item's most recent play before the first hour, planned or aired. */
  lastPlayed: ReadonlyMap<string, number>;
  /** Plays that stand around the hours, before and after them: separation looks both ways. */
  around: readonly Play[];
  /** Same input and seed, same result. */
  seed: number;
  /** How far the item on air runs into the first hour. */
  carryInMs: number;
}

export const RULES = ["title_separation", "artist_separation", "day_part", "same_hour"] as const;
/** A rule a pick can break, mildest first. `same_hour`: the item is already in this hour. */
export type Rule = (typeof RULES)[number];

/** Why this item: the record every pick carries. */
export interface Why {
  /** How many items the slot could draw from. */
  pool: number;
  /** The pick's place in the rotation: 0 had rested longest. */
  rank: number;
  /** When it last played before this; null if never. */
  lastPlayedAt: number | null;
  /** Rules the pick breaks because every candidate broke at least these. Normally empty. */
  broken: Rule[];
  /** Items that had rested longer and were passed over, each with the rule that stopped it. */
  passedOver: { itemId: string; rule: Rule }[];
  /** How many more were passed over than are listed. */
  passedOverMore: number;
  /** Who would have played otherwise: the next in line that break no rule. */
  nextInLine: string[];
  /**
   * Set when the pick is not the rotation's own: it stood a little further down the line and was
   * taken for its length, which fits the time left before the next fixed or soft start.
   */
  fitted?: true;
}

export interface PlannedEntry {
  /** Index of the clock element this entry fills. Null for an item a person added to the hour. */
  element: number | null;
  /** For an item a person added: its index in the request's `added`. Null for a place of the clock. */
  added: number | null;
  kind: "item" | "bulletin" | "break";
  /** `category`: picked for a slot. `fixed`: the clock names the item. `pinned`: a person did. */
  origin: "category" | "fixed" | "pinned";
  itemId: string | null;
  feedId: string | null;
  breakTypeId: string | null;
  /** The slot's categories, for a category element. */
  categoryIds: readonly string[] | null;
  start: Start;
  /** Planned start in the hour. Null for a reserve entry. */
  offsetMs: number | null;
  durationMs: number;
  /**
   * A reserve entry is not expected to play: the hour is full before its turn. It plays when the
   * hour runs short, for instance when a bulletin is missing. It does not count as a play.
   */
  reserve: boolean;
  why: Why | null;
}

export type Warning =
  | { kind: "no_clock" }
  /** A slot whose categories hold nothing that can be scheduled. */
  | { kind: "empty_pool"; element: number }
  /** A fixed or pinned item that cannot be scheduled (archived, no audio, unknown). */
  | { kind: "item_unavailable"; element: number; itemId: string }
  | { kind: "rule_broken"; element: number; rules: Rule[] }
  /** Not enough planned before a fixed element or the end of the hour: silence unless filled. */
  | { kind: "short"; before: number | "hour_end"; shortMs: number }
  /** A soft element that starts before its time because everything before it has played. */
  | { kind: "early"; element: number; earlyMs: number };

export interface PlannedHour {
  startsAt: number;
  clockId: string | null;
  entries: PlannedEntry[];
  warnings: Warning[];
  carryInMs: number;
  /** How far the last item runs into the next hour; 0 when the hour ends with a cut. */
  carryOutMs: number;
}
