import { describe, expect, test } from "bun:test";
import { retime } from "@tinbox/scheduler";
import type { ScheduleEntry, ScheduleHour, Why } from "../api/schedule.ts";
import type { SwapItem } from "./entry-change-words.ts";
import {
  addSaying,
  addNotes,
  addOf,
  addOutcome,
  addProblems,
  addSaid,
  addWords,
  afterOf,
  blankAdd,
  FIRST,
  moveOf,
  moveOutcome,
  moveProblem,
  moveSaid,
  moveSaying,
  moveWords,
  outcomeWords,
  outOutcome,
  placeChoices,
  standsAfter,
  takeOutAsked,
} from "./entry-place-words.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** 8 December 2026, two in the afternoon in Brussels. */
const STARTS = "2026-12-08T13:00:00.000Z";

type Hour = Pick<ScheduleHour, "startsAt" | "entries" | "carryInMs" | "endsWith">;

/** A pick's record as the generator leaves it; the first in line, with no rule in its way. */
const picked = (over: Partial<Why> = {}): Why => ({
  pool: 12,
  rank: 0,
  lastPlayedAt: null,
  broken: [],
  passedOver: [],
  passedOverMore: 0,
  nextInLine: [],
  ...over,
});

const entry = (id: string, durationMs: number, over: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  id,
  position: 0,
  element: 0,
  kind: "item",
  origin: "category",
  itemId: `item_${id}`,
  feedId: null,
  breakTypeId: null,
  categoryIds: ["cat_hits"],
  start: { kind: "follow" },
  offsetMs: null,
  durationMs,
  reserve: false,
  locked: false,
  why: picked(),
  ...over,
});

/** An hour with these entries, laid out as the API lays it out. */
function hourOf(entries: ScheduleEntry[], endsWith: Hour["endsWith"] = "cut", carryInMs = 0): Hour {
  const { offsets } = retime(entries, carryInMs, endsWith);
  return {
    startsAt: STARTS,
    carryInMs,
    endsWith,
    entries: entries.map((one, index) => {
      const offsetMs = offsets[index] ?? null;
      return { ...one, position: index, offsetMs, reserve: offsetMs === null };
    }),
  };
}

const TITLES: Record<string, string> = {
  signal: "Time signal",
  ident: "Station ident",
  tide: "Low Tide",
  rain: "Tin Roof Rain",
  tram: "Evening Tram",
  zero: "Kilometre Zero",
  spare: "Paper Boats",
  news: "News",
  kites: "Glass Kites",
  long: "Harbour Suite",
  late: "Last Ferry",
  last: "Night Bus",
  over: "Slow Tide",
};

/** The rows of an hour's table, as far as a place's name reads them. */
const rowsOf = (hour: Hour) =>
  hour.entries.map((one) => ({
    id: one.id,
    title: TITLES[one.id] ?? one.id,
    startsAt: one.offsetMs === null ? null : Date.parse(hour.startsAt) + one.offsetMs,
  }));

/**
 * An hour as a clock makes it: a time signal on the hour, an ident, music up to the news at
 * half past, music after it. "Kilometre Zero" starts before the news and is cut by it; "Paper
 * Boats" has no time left before the news and "Slow Tide" none before the end of the hour, so
 * both stand in reserve.
 */
const afternoon = (endsWith: Hour["endsWith"] = "cut"): Hour =>
  hourOf(
    [
      entry("signal", 5 * SECOND, { origin: "fixed", why: null, start: { kind: "fixed", offsetMs: 0 } }),
      entry("ident", 8 * SECOND, { origin: "fixed", why: null }),
      entry("tide", 10 * MINUTE),
      entry("rain", 10 * MINUTE),
      entry("tram", 9 * MINUTE),
      entry("zero", 4 * MINUTE),
      entry("spare", 3 * MINUTE),
      entry("news", 3 * MINUTE, {
        kind: "bulletin",
        itemId: null,
        feedId: "feed_news",
        categoryIds: null,
        why: null,
        start: { kind: "fixed", offsetMs: 30 * MINUTE },
      }),
      entry("kites", 20 * MINUTE),
      entry("long", 5 * MINUTE),
      entry("late", 4 * MINUTE),
      entry("over", 3 * MINUTE),
    ],
    endsWith,
  );

const offsetsOf = (hour: Hour): Record<string, number | null> =>
  Object.fromEntries(hour.entries.map((one) => [one.id, one.offsetMs]));

const one = (hour: Hour, id: string): ScheduleEntry => {
  const found = hour.entries.find((other) => other.id === id);
  if (found === undefined) throw new Error(`no entry ${id}`);
  return found;
};

const boats = (over: Partial<SwapItem> = {}): SwapItem => ({
  id: "item_boats",
  title: "Paper Boats",
  artists: ["Juno Hale"],
  kind: "song",
  lengthMs: 3 * MINUTE,
  problem: null,
  ...over,
});

test("the hour the tests stand on is laid out as said", () => {
  expect(offsetsOf(afternoon())).toEqual({
    signal: 0,
    ident: 5 * SECOND,
    tide: 13 * SECOND,
    rain: 10 * MINUTE + 13 * SECOND,
    tram: 20 * MINUTE + 13 * SECOND,
    zero: 29 * MINUTE + 13 * SECOND,
    spare: null,
    news: 30 * MINUTE,
    kites: 33 * MINUTE,
    long: 53 * MINUTE,
    late: 58 * MINUTE,
    over: null,
  });
});

describe("the places of an hour", () => {
  test("after each of its entries, named by what stands there and when", () => {
    const hour = afternoon();
    const places = placeChoices(hour, rowsOf(hour), ZONE, "en");
    // The hour opens on the time signal, on the hour: nothing has time to play before it.
    expect(places.map((place) => place.value)).toEqual(hour.entries.map((each) => each.id));
    expect(places.slice(0, 3).map((place) => place.label)).toEqual([
      "Time signal (14:00:00)",
      "Station ident (14:00:05)",
      "Low Tide (14:00:13)",
    ]);
    expect(places.find((place) => place.value === "spare")?.label).toBe("Paper Boats (in reserve)");
    expect(places.find((place) => place.value === "news")?.label).toBe("News (14:30:00)");
  });

  test("first, where the hour does not open on a start at its very beginning", () => {
    const follows = hourOf([entry("tide", 4 * MINUTE), entry("rain", 4 * MINUTE)]);
    expect(placeChoices(follows, rowsOf(follows), ZONE, "en").map((place) => place.label)).toEqual([
      "Nothing: first in the hour",
      "Low Tide (14:00:00)",
      "Tin Roof Rain (14:04:00)",
    ]);
    const later = hourOf([
      entry("news", 3 * MINUTE, { kind: "bulletin", start: { kind: "fixed", offsetMs: 3 * MINUTE } }),
    ]);
    expect(placeChoices(later, rowsOf(later), ZONE, "en")[0]).toEqual({
      value: FIRST,
      label: "Nothing: first in the hour",
    });
    const nothing = hourOf([]);
    expect(placeChoices(nothing, [], ZONE, "en")).toEqual([{ value: FIRST, label: "Nothing: first in the hour" }]);
  });

  test("a break nobody booked has no time, and says so", () => {
    const hour = hourOf([
      entry("tide", 4 * MINUTE),
      entry("ads", 0, { kind: "break", itemId: null, breakTypeId: "break_news", categoryIds: null, why: null }),
    ]);
    const rows = [
      { id: "tide", title: "Low Tide", startsAt: Date.parse(STARTS) },
      { id: "ads", title: "After the news", startsAt: null },
    ];
    expect(placeChoices(hour, rows, ZONE, "en").at(-1)).toEqual({ value: "ads", label: "After the news (empty)" });
  });

  test("for an entry that moves: among the others, and the place it has says so", () => {
    const hour = afternoon();
    const places = placeChoices(hour, rowsOf(hour), ZONE, "en", "tide");
    expect(places.map((place) => place.value)).toEqual(
      hour.entries.filter((each) => each.id !== "tide").map((each) => each.id),
    );
    expect(places.find((place) => place.value === "ident")?.label).toBe(
      "Station ident (14:00:05) · where it stands now",
    );
    expect(places.filter((place) => place.label.includes("where it stands now"))).toHaveLength(1);
    // An entry that stands first can be told so, whatever comes after it.
    const follows = hourOf([entry("tide", 4 * MINUTE), entry("rain", 4 * MINUTE)]);
    expect(placeChoices(follows, rowsOf(follows), ZONE, "en", "tide").map((place) => place.label)).toEqual([
      "Nothing: first in the hour · where it stands now",
      "Tin Roof Rain (14:04:00)",
    ]);
  });

  test("where an entry stands, and what a place asks of the API", () => {
    const hour = afternoon();
    expect(standsAfter(hour, "signal")).toBe(FIRST);
    expect(standsAfter(hour, "tide")).toBe("ident");
    expect(afterOf(FIRST)).toBeNull();
    expect(afterOf("ident")).toBe("ident");
  });
});

describe("what a place comes to", () => {
  test("an item added among the music pushes what follows, up to the news", () => {
    const hour = afternoon();
    // After the ident: the songs start three minutes later, and the one the news cut has no time left.
    const outcome = addOutcome(hour, 3 * MINUTE, "ident");
    expect(outcome).toEqual({ offsetMs: 13 * SECOND, airMs: 3 * MINUTE, toReserve: 1, fromReserve: 0 });
    expect(outcome === null ? [] : outcomeWords(outcome, 3 * MINUTE, hour, ZONE, "en")).toEqual([
      "It would start at 14:00:13.",
      "1 entry that plays now would stand in reserve.",
    ]);
  });

  test("an item added where the next start is near is cut by it", () => {
    const hour = afternoon();
    // After the last song before the end of the hour, which the next hour then cuts.
    const outcome = addOutcome(hour, 4 * MINUTE, "long");
    expect(outcome).toEqual({ offsetMs: 58 * MINUTE, airMs: 2 * MINUTE, toReserve: 1, fromReserve: 0 });
    expect(outcome === null ? [] : outcomeWords(outcome, 4 * MINUTE, hour, ZONE, "en")).toEqual([
      "It would start at 14:58:00 and be cut at 15:00:00, after 2:00 of its 4:00.",
      "1 entry that plays now would stand in reserve.",
    ]);
    // An hour that lets its last item play out does not cut it.
    const runsOver = afternoon("overrun");
    expect(addOutcome(runsOver, 4 * MINUTE, "long")).toMatchObject({ offsetMs: 58 * MINUTE, airMs: 4 * MINUTE });
    // After the last whole song before the news: it gets the 47 seconds that are left, and the
    // song that had them stands in reserve.
    const squeezed = addOutcome(hour, 4 * MINUTE, "tram");
    expect(squeezed).toEqual({
      offsetMs: 29 * MINUTE + 13 * SECOND,
      airMs: 47 * SECOND,
      toReserve: 1,
      fromReserve: 0,
    });
    expect(squeezed === null ? [] : outcomeWords(squeezed, 4 * MINUTE, hour, ZONE, "en")[0]).toBe(
      "It would start at 14:29:13 and be cut at 14:30:00, after 0:47 of its 4:00.",
    );
  });

  test("an item added where nothing has time to play stands in reserve", () => {
    const hour = afternoon();
    const outcome = addOutcome(hour, 3 * MINUTE, "late");
    expect(outcome).toEqual({ offsetMs: null, airMs: null, toReserve: 0, fromReserve: 0 });
    expect(outcome === null ? [] : outcomeWords(outcome, 3 * MINUTE, hour, ZONE, "en")).toEqual([
      "It would stand in reserve there: the box plays it only when the hour runs short.",
    ]);
  });

  test("first in an hour that music opens", () => {
    const hour = hourOf([entry("tide", 4 * MINUTE), entry("rain", 4 * MINUTE)]);
    expect(addOutcome(hour, 3 * MINUTE, FIRST)).toEqual({
      offsetMs: 0,
      airMs: 3 * MINUTE,
      toReserve: 0,
      fromReserve: 0,
    });
    // What runs in from the hour before plays out first.
    const runIn = hourOf([entry("tide", 4 * MINUTE)], "cut", 20 * SECOND);
    expect(addOutcome(runIn, 3 * MINUTE, FIRST)).toMatchObject({ offsetMs: 20 * SECOND });
  });

  test("a place that is not in the hour comes to nothing", () => {
    const hour = afternoon();
    expect(addOutcome(hour, 3 * MINUTE, "gone")).toBeNull();
    expect(moveOutcome(hour, one(hour, "tide"), "gone")).toBeNull();
    expect(moveOutcome(hour, one(hour, "tide"), "tide")).toBeNull();
  });

  test("an entry moved past the news makes room before it and takes room after it", () => {
    const hour = afternoon();
    const outcome = moveOutcome(hour, one(hour, "tide"), "news");
    // Before the news "Paper Boats" comes out of reserve; after it two songs have no time left.
    expect(outcome).toEqual({ offsetMs: 33 * MINUTE, airMs: 10 * MINUTE, toReserve: 2, fromReserve: 1 });
    expect(moveSaid("news", one(hour, "tide"), hour, ZONE, "en")).toEqual([
      "It would start at 14:33:00.",
      "2 entries that play now would stand in reserve.",
      "1 entry in reserve would play.",
    ]);
    // The place it has is no move, and says nothing.
    expect(moveSaid("ident", one(hour, "tide"), hour, ZONE, "en")).toEqual([]);
    expect(moveSaid("gone", one(hour, "tide"), hour, ZONE, "en")).toEqual([]);
  });

  test("an entry taken out lets what follows move up", () => {
    const hour = afternoon();
    expect(outOutcome(hour, "tide")).toEqual({ toReserve: 0, fromReserve: 1 });
    expect(outOutcome(hour, "over")).toEqual({ toReserve: 0, fromReserve: 0 });
  });
});

describe("an item added to an hour", () => {
  const hour = afternoon();
  const places = placeChoices(hour, rowsOf(hour), ZONE, "en");

  test("the form opens empty; an hour with one place has it chosen", () => {
    expect(blankAdd(places)).toEqual({ item: null, place: "" });
    expect(blankAdd([{ value: FIRST, label: "Nothing: first in the hour" }])).toEqual({ item: null, place: FIRST });
  });

  test("both the item and its place are asked for", () => {
    expect(addProblems({ item: null, place: "" }, places, "en")).toEqual({
      item: "Choose the item to add.",
      place: "Choose what it comes after.",
    });
    expect(addProblems({ item: boats(), place: "ident" }, places, "en")).toEqual({});
    expect(addOf({ item: null, place: "ident" }, places)).toBeNull();
    expect(addOf({ item: boats(), place: "" }, places)).toBeNull();
    expect(addOf({ item: boats(), place: "ident" }, places)).toEqual({ itemId: "item_boats", after: "ident" });
    const open = [{ value: FIRST, label: "Nothing: first in the hour" }];
    expect(addOf({ item: boats(), place: FIRST }, open)).toEqual({ itemId: "item_boats", after: null });
  });

  test("an item that cannot be planned is not sent", () => {
    const away = { item: boats({ problem: "archived" }), place: "ident" };
    expect(addProblems(away, places, "en").item).toBe("It is archived in the library, so it cannot be planned.");
    expect(addOf(away, places)).toBeNull();
    const unknown = { item: boats({ lengthMs: null }), place: "ident" };
    expect(addProblems(unknown, places, "en").item).toContain("Nothing says how long it is");
    expect(addSaid(unknown, hour, ZONE, "en")).toEqual([]);
    expect(addNotes(unknown, hour, ZONE, "en")).toEqual([]);
  });

  test("an entry that left the hour while the form was open is no place any more", () => {
    const typed = { item: boats(), place: "gone" };
    expect(addProblems(typed, places, "en")).toEqual({
      place: "That entry is not in the hour any more: choose another place.",
    });
    expect(addOf(typed, places)).toBeNull();
    expect(addSaid(typed, hour, ZONE, "en")).toEqual([]);
  });

  test("what to look at: it will not play as it is, it is in the hour already", () => {
    expect(addNotes({ item: boats(), place: "" }, hour, ZONE, "en")).toEqual([]);
    expect(addNotes({ item: boats({ problem: "no_audio" }), place: "" }, hour, ZONE, "en")[0]).toStartWith(
      "It will not play as it is:",
    );
    expect(addNotes({ item: boats({ id: "item_tide" }), place: "" }, hour, ZONE, "en")).toEqual([
      "It plays in this hour already, at 14:00:13.",
    ]);
    expect(addNotes({ item: null, place: "ident" }, hour, ZONE, "en")).toEqual([]);
  });

  test("what it comes to is said once both are chosen", () => {
    expect(addSaid({ item: boats(), place: "" }, hour, ZONE, "en")).toEqual([]);
    expect(addSaid({ item: null, place: "ident" }, hour, ZONE, "en")).toEqual([]);
    expect(addSaid({ item: boats(), place: "ident" }, hour, ZONE, "en")).toEqual([
      "It would start at 14:00:13.",
      "1 entry that plays now would stand in reserve.",
    ]);
  });

  test("the words on and beside the button", () => {
    expect(addWords(false, "en")).toBe("Add it");
    expect(addWords(true, "en")).toBe("Adding it…");
    expect(addSaying("en")).toContain("It is locked");
  });
});

describe("an entry moved", () => {
  const hour = afternoon();
  const tide = one(hour, "tide");
  const places = placeChoices(hour, rowsOf(hour), ZONE, "en", "tide");

  test("another place is sent; the place it has is not", () => {
    expect(moveOf("news", tide, hour, places)).toEqual({ after: "news" });
    expect(moveOf("ident", tide, hour, places)).toBeNull();
    expect(moveProblem("ident", places, "en")).toBeNull();
    const follows = hourOf([entry("tide", 4 * MINUTE), entry("rain", 4 * MINUTE)]);
    const among = placeChoices(follows, rowsOf(follows), ZONE, "en", "rain");
    expect(moveOf(FIRST, one(follows, "rain"), follows, among)).toEqual({ after: null });
  });

  test("a place that left the hour is said, and not sent", () => {
    expect(moveProblem("gone", places, "en")).toBe("That entry is not in the hour any more: choose another place.");
    expect(moveOf("gone", tide, hour, places)).toBeNull();
    // An entry is no place for itself.
    expect(moveProblem("tide", places, "en")).not.toBeNull();
  });

  test("what a move does and does not do, by where the entry comes from", () => {
    expect(moveSaying(tide, "en")).toContain("goes back to the place the clock has for it");
    expect(moveSaying({ element: null }, "en")).toContain("as long as it is locked");
    expect(moveWords(false, "en")).toBe("Move it");
    expect(moveWords(true, "en")).toBe("Moving it…");
  });
});

describe("an entry taken out", () => {
  test("an entry of the clock: its place stays empty until the hour is generated again", () => {
    const hour = afternoon();
    expect(takeOutAsked("Low Tide", one(hour, "tide"), hour, "en")).toEqual({
      question: "Take Low Tide out of this hour?",
      said: "Its place in the clock stays empty until the hour is generated again. What follows it moves up, to the next fixed start. 1 entry in reserve would play.",
      yes: "Take it out",
      doing: "Taking it out…",
    });
  });

  test("an entry a person added, in reserve: nothing brings it back and nothing moves", () => {
    const base = afternoon();
    const hour = hourOf([
      ...base.entries,
      entry("extra", 3 * MINUTE, { element: null, origin: "manual", locked: true, why: null }),
    ]);
    expect(takeOutAsked("Paper Boats", one(hour, "extra"), hour, "en").said).toBe(
      "A person added it to the hour, so nothing brings it back. It stands in reserve, so nothing else moves.",
    );
  });
});
