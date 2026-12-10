import type { Attribute, ItemChange, ItemKind, LibraryItem, NewItem, SentCues } from "../api/library.ts";
import type { Asked } from "./box-words.ts";
import { cueWords } from "./library-words.ts";

/**
 * What a form that makes or changes a library item holds, what shows to be wrong with it before
 * it is sent, and what is sent: for a change only what differs from the item as it was read.
 * The API is the judge; this says at a glance what it would refuse for its shape.
 */

/** A form's fields as they are typed: text until they are checked. */
export interface TypedItem {
  kind: ItemKind;
  title: string;
  /** One name per field, first-named first. An empty field names nobody. */
  artists: string[];
  year: string;
  album: string;
  code: string;
  /** Empty: it plays at any hour. */
  dayPartId: string;
  categoryIds: string[];
  /** Attribute id to value id; empty where the attribute says nothing of the item. */
  attributes: Record<string, string>;
}

export const MAX_ARTISTS = 20;
const MAX_TEXT = 200;

export const blankItem = (): TypedItem => ({
  kind: "song",
  title: "",
  artists: [""],
  year: "",
  album: "",
  code: "",
  dayPartId: "",
  categoryIds: [],
  attributes: {},
});

export const typedOf = (item: LibraryItem): TypedItem => ({
  kind: item.kind,
  title: item.title,
  artists: item.artists.length === 0 ? [""] : item.artists.map((artist) => artist.name),
  year: item.year === null ? "" : String(item.year),
  album: item.album ?? "",
  code: item.code ?? "",
  dayPartId: item.dayPartId ?? "",
  categoryIds: [...item.categoryIds],
  attributes: { ...item.attributes },
});

/**
 * What two spellings of a name share: the library takes "the tidelines" and "The Tidelines" for
 * one artist. As the API's own key: without accents, in lower case, white space as one space.
 */
export const nameKey = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();

/** The artists a form names: the fields that are not empty, each artist once, first-named first. */
export function namedArtists(typed: TypedItem): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const field of typed.artists) {
    const name = field.trim();
    const key = nameKey(name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

export interface ItemProblems {
  title?: string;
  /** About the artists as a whole. */
  artists?: string;
  /** About one artist's field, by its place in the list. */
  artist?: Record<number, string>;
  year?: string;
  album?: string;
  code?: string;
}

const tooLong = (text: string): boolean => text.trim().length > MAX_TEXT;

/** What shows to be wrong with a form before it is sent. */
export function itemProblems(typed: TypedItem): ItemProblems {
  const problems: ItemProblems = {};
  if (nameKey(typed.title) === "") problems.title = "Give it a title.";
  else if (tooLong(typed.title)) problems.title = `A title is ${MAX_TEXT} characters at most.`;

  const artist: Record<number, string> = {};
  typed.artists.forEach((name, index) => {
    if (tooLong(name)) artist[index] = `A name is ${MAX_TEXT} characters at most.`;
    else if (name.trim() !== "" && nameKey(name) === "") artist[index] = "A name needs a letter or a digit.";
  });
  if (Object.keys(artist).length > 0) problems.artist = artist;
  if (namedArtists(typed).length > MAX_ARTISTS) problems.artists = `An item names ${MAX_ARTISTS} artists at most.`;

  const year = typed.year.trim();
  if (year !== "" && !/^[12]\d{3}$/.test(year)) problems.year = "A year is four digits, such as 1987.";
  if (tooLong(typed.album)) problems.album = `An album's name is ${MAX_TEXT} characters at most.`;
  if (tooLong(typed.code)) problems.code = `A code is ${MAX_TEXT} characters at most.`;
  return problems;
}

export const hasProblems = (problems: object): boolean => Object.keys(problems).length > 0;

const orNull = (text: string): string | null => (text.trim() === "" ? null : text.trim());

const setAttributes = (typed: TypedItem): Record<string, string> =>
  Object.fromEntries(Object.entries(typed.attributes).filter(([, valueId]) => valueId !== ""));

/** A form as a new item. Call it for a form without problems. */
export const newItemOf = (typed: TypedItem): NewItem => ({
  kind: typed.kind,
  title: typed.title.trim(),
  artists: namedArtists(typed),
  categoryIds: [...typed.categoryIds],
  attributes: setAttributes(typed),
  year: typed.year.trim() === "" ? null : Number(typed.year.trim()),
  album: orNull(typed.album),
  code: orNull(typed.code),
  dayPartId: orNull(typed.dayPartId),
});

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((one, index) => one === b[index]);

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  sameList([...new Set(a)].toSorted(), [...new Set(b)].toSorted());

/**
 * What a form changes of its item: only what differs, so that what somebody else changed in the
 * meantime stays. Null when nothing differs. Another spelling of the same artist is no change:
 * the library keeps the artist's own.
 */
export function itemChange(item: LibraryItem, typed: TypedItem): ItemChange | null {
  const sent = newItemOf(typed);
  const change: ItemChange = {};
  if (sent.kind !== item.kind) change.kind = sent.kind;
  if (sent.title !== item.title) change.title = sent.title;
  const artistsWere = item.artists.map((artist) => nameKey(artist.name));
  if (!sameList(sent.artists.map(nameKey), artistsWere)) change.artists = sent.artists;
  if (!sameSet(sent.categoryIds, item.categoryIds)) change.categoryIds = sent.categoryIds;
  const attributes: Record<string, string | null> = {};
  for (const attributeId of new Set([...Object.keys(item.attributes), ...Object.keys(sent.attributes)])) {
    const now = sent.attributes[attributeId] ?? null;
    if (now !== (item.attributes[attributeId] ?? null)) attributes[attributeId] = now;
  }
  if (Object.keys(attributes).length > 0) change.attributes = attributes;
  if (sent.year !== item.year) change.year = sent.year;
  if (sent.album !== item.album) change.album = sent.album;
  if (sent.code !== item.code) change.code = sent.code;
  if (sent.dayPartId !== item.dayPartId) change.dayPartId = sent.dayPartId;
  return Object.keys(change).length === 0 ? null : change;
}

/**
 * What the organisation's attributes say of an item, in the attributes' own order: "Mood: Calm".
 * An attribute or a value the list no longer has is left out.
 */
export function saidOf(item: LibraryItem, attributes: readonly Attribute[]): { attribute: string; value: string }[] {
  return attributes.flatMap((attribute) => {
    const value = attribute.values.find((one) => one.id === item.attributes[attribute.id]);
    return value === undefined ? [] : [{ attribute: attribute.name, value: value.name }];
  });
}

/** What is asked before an item is put away, or brought back. */
export function awayWords(item: LibraryItem): Asked {
  if (item.archived) {
    return {
      question: `Bring "${item.title}" back?`,
      said: "It shows in the library again, and plays wherever an hour, a clock, a rotation or a campaign has it.",
      yes: "Bring it back",
      doing: "Bringing it back…",
    };
  }
  return {
    question: `Put "${item.title}" away?`,
    said: "It plays nowhere from then on: no rotation picks it, and an hour or a break that already has it goes on without it. It keeps its file and can be brought back.",
    yes: "Put it away",
    doing: "Putting it away…",
  };
}

/** The cue points of an item, in the order they come in the file. */
export const CUE_POINTS = ["inMs", "introMs", "outroMs", "segueMs", "outMs"] as const;
export type CuePoint = (typeof CUE_POINTS)[number];

/** What a form calls each point, and what happens there. */
export const CUE_FIELDS: Readonly<Record<CuePoint, { label: string; hint: string }>> = {
  inMs: { label: "Start", hint: "Where it goes on air. Empty: the file's first second." },
  introMs: { label: "Intro ends", hint: "Where the singing starts: a voice may talk up to here." },
  outroMs: { label: "Outro starts", hint: "Where the singing ends." },
  segueMs: { label: "Next starts", hint: "Where the next item starts, over what is left of this one." },
  outMs: { label: "End", hint: "Where it is off air. Empty: the file's last second." },
};

/** The cue points as they are typed: a place in the file as `m:ss.t`, or nothing. */
export type TypedCues = Record<CuePoint, string>;

const placeWords = (ms: number | null): string => (ms === null ? "" : cueWords(ms));

export const typedCuesOf = (item: LibraryItem): TypedCues => ({
  inMs: placeWords(item.cues?.inMs ?? null),
  introMs: placeWords(item.cues?.introMs ?? null),
  outroMs: placeWords(item.cues?.outroMs ?? null),
  segueMs: placeWords(item.cues?.segueMs ?? null),
  outMs: placeWords(item.cues?.outMs ?? null),
});

const PLACE = /^(?:(?:(\d{1,2}):)?(\d{1,3}):)?(\d{1,5})(?:[.,](\d{1,3}))?$/;
const DAY_MS = 24 * 3600 * 1000;

/**
 * A place in a file as somebody types it, in milliseconds: `3:25`, `3:25.4`, `1:02:03`, or
 * seconds alone (`12.5`). Null for an empty field; undefined for what is not a place.
 */
export function placeOf(text: string): number | null | undefined {
  const typed = text.trim();
  if (typed === "") return null;
  const found = PLACE.exec(typed);
  if (found === null) return undefined;
  const [, hours, minutes, seconds, fraction] = found;
  // Under minutes, seconds run to 59; alone they count as far as they go.
  if (minutes !== undefined && Number(seconds) > 59) return undefined;
  if (hours !== undefined && Number(minutes) > 59) return undefined;
  const ms =
    (Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds)) * 1000 +
    Number((fraction ?? "").padEnd(3, "0"));
  return ms > DAY_MS ? undefined : ms;
}

/**
 * The points a form stands for. A field that still says what the item had keeps the item's own
 * number: the form shows tenths, and reading "0:12.3" back must not move a point set at 12.345.
 */
export function pointsOf(item: LibraryItem, typed: TypedCues): Record<CuePoint, number | null | undefined> {
  const was = typedCuesOf(item);
  const point = (name: CuePoint) =>
    typed[name].trim() === was[name] ? (item.cues?.[name] ?? null) : placeOf(typed[name]);
  return {
    inMs: point("inMs"),
    introMs: point("introMs"),
    outroMs: point("outroMs"),
    segueMs: point("segueMs"),
    outMs: point("outMs"),
  };
}

export type CueProblems = Partial<Record<CuePoint, string>>;

/**
 * What shows to be wrong with cue points before they are sent: a field that is no place, an end
 * that does not come after the start, a point outside the two, and a place the file never reaches.
 */
export function cueProblems(item: LibraryItem, typed: TypedCues): CueProblems {
  const points = pointsOf(item, typed);
  const problems: CueProblems = {};
  for (const name of CUE_POINTS) {
    if (points[name] === undefined) problems[name] = "Write a place in the file, such as 3:25 or 3:25.4.";
  }
  const fileMs = item.audio?.durationMs ?? null;
  if (fileMs !== null) {
    for (const name of CUE_POINTS) {
      const at = points[name];
      if (problems[name] === undefined && at !== null && at !== undefined && at > fileMs) {
        problems[name] = `The file ends at ${cueWords(fileMs)}.`;
      }
    }
  }
  const start = points.inMs ?? 0;
  const end = points.outMs;
  if (
    problems.inMs === undefined &&
    problems.outMs === undefined &&
    end !== null &&
    end !== undefined &&
    start >= end
  ) {
    problems.outMs = "The end comes after the start.";
    return problems;
  }
  for (const name of ["introMs", "outroMs", "segueMs"] as const) {
    const at = points[name];
    if (problems[name] !== undefined || at === null || at === undefined) continue;
    if (at < start) problems[name] = "This lies before the start.";
    else if (end !== null && end !== undefined && at > end) problems[name] = "This lies after the end.";
  }
  return problems;
}

/**
 * What a form changes of its item's cue points: all five as they now stand, null when none is
 * left (the file then plays from its first second to its last), undefined when nothing differs.
 * Call it for a form without problems.
 */
export function cuesChange(item: LibraryItem, typed: TypedCues): SentCues | null | undefined {
  const points = pointsOf(item, typed);
  const sent: SentCues = {
    inMs: points.inMs ?? null,
    introMs: points.introMs ?? null,
    outroMs: points.outroMs ?? null,
    segueMs: points.segueMs ?? null,
    outMs: points.outMs ?? null,
  };
  if (CUE_POINTS.every((name) => sent[name] === (item.cues?.[name] ?? null))) return undefined;
  return CUE_POINTS.every((name) => sent[name] === null) ? null : sent;
}
