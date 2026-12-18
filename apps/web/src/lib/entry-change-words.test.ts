import { describe, expect, test } from "bun:test";
import type { ScheduleEntry, ScheduleHour, Why } from "../api/schedule.ts";
import {
  againSaying,
  entryActsOf,
  entrySaid,
  lockWord,
  swapItemOf,
  swapLengthNote,
  swapNotes,
  swapOf,
  swapProblem,
  swapWords,
  type SwapItem,
} from "./entry-change-words.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** 8 December 2026, two in the afternoon in Brussels. */
const STARTS = "2026-12-08T13:00:00.000Z";
const startsAt = Date.parse(STARTS);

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

const entry = (over: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  id: "entry_1",
  position: 0,
  element: 0,
  kind: "item",
  origin: "category",
  itemId: "item_tide",
  feedId: null,
  breakTypeId: null,
  categoryIds: ["cat_hits"],
  start: { kind: "follow" },
  offsetMs: 0,
  durationMs: 4 * MINUTE,
  reserve: false,
  locked: false,
  why: picked(),
  ...over,
});

const hourOf = (entries: ScheduleEntry[]): Pick<ScheduleHour, "startsAt" | "entries"> => ({
  startsAt: STARTS,
  entries,
});

const kites = (over: Partial<SwapItem> = {}): SwapItem => ({
  id: "item_kites",
  title: "Glass Kites",
  artists: ["Juno Vale"],
  kind: "song",
  lengthMs: 3 * MINUTE + 20 * SECOND,
  problem: null,
  ...over,
});

describe("what may be done to an entry", () => {
  test("an item's place is a person's to change; a bulletin's and a break's are not", () => {
    expect(entryActsOf(entry(), 3)).toEqual({ replace: true, lock: "lock", move: true, out: true });
    const nothing = { replace: false, lock: null, move: false, out: false };
    expect(entryActsOf(entry({ kind: "bulletin", itemId: null, feedId: "feed_news" }), 3)).toEqual(nothing);
    expect(entryActsOf(entry({ kind: "break", itemId: null, breakTypeId: "break_news" }), 3)).toEqual(nothing);
  });

  test("what is locked can be let go, whoever put it there", () => {
    expect(entryActsOf(entry({ locked: true }), 3)).toMatchObject({ replace: true, lock: "unlock" });
    expect(entryActsOf(entry({ origin: "manual", locked: true, why: null }), 3)).toMatchObject({ lock: "unlock" });
    expect(entryActsOf(entry({ origin: "manual", locked: false, why: null }), 3)).toMatchObject({ lock: "lock" });
    expect(lockWord("lock", "en")).toBe("Lock");
    expect(lockWord("unlock", "en")).toBe("Unlock");
  });

  test("an item the clock names has no lock: it comes back with every generating", () => {
    expect(entryActsOf(entry({ origin: "fixed", why: null }), 3)).toMatchObject({ replace: true, lock: null });
    // Somebody locked it all the same, through the API: it can be let go.
    expect(entryActsOf(entry({ origin: "fixed", why: null, locked: true }), 3)).toMatchObject({ lock: "unlock" });
  });

  test("an item that starts at a time the clock sets keeps its place: it is only replaced", () => {
    const signal = entry({ origin: "fixed", why: null, start: { kind: "fixed", offsetMs: 0 } });
    expect(entryActsOf(signal, 3)).toEqual({ replace: true, lock: null, move: false, out: false });
    const soft = entry({ start: { kind: "soft", offsetMs: 30 * MINUTE } });
    expect(entryActsOf(soft, 3)).toEqual({ replace: true, lock: "lock", move: false, out: false });
    // An entry a person added follows on like any other.
    const added = entry({ element: null, origin: "manual", locked: true, why: null });
    expect(entryActsOf(added, 3)).toEqual({ replace: true, lock: "unlock", move: true, out: true });
  });

  test("the only entry of an hour has nowhere to move to", () => {
    expect(entryActsOf(entry(), 0)).toEqual({ replace: true, lock: "lock", move: false, out: true });
  });
});

describe("what an entry goes by on its buttons", () => {
  const rows = [
    { id: "a", title: "Time signal", startsAt },
    { id: "b", title: "Station ident", startsAt: startsAt + 5 * SECOND },
    { id: "c", title: "Low Tide", startsAt: startsAt + 13 * SECOND },
    { id: "d", title: "Station ident", startsAt: startsAt + 30 * MINUTE },
    { id: "e", title: "Station ident", startsAt: null },
  ];
  const said = (id: string): string => {
    const row = rows.find((one) => one.id === id);
    if (row === undefined) throw new Error("no such row");
    return entrySaid(row, rows, ZONE, "en");
  };

  test("its title, when no other entry of the hour has it", () => {
    expect(said("a")).toBe("Time signal");
    expect(said("c")).toBe("Low Tide");
  });

  test("its title and when it starts, when another has it too", () => {
    expect(said("b")).toBe("Station ident of 14:00:05");
    expect(said("d")).toBe("Station ident of 14:30:00");
  });

  test("its title and which entry of the hour it is, when it stands in reserve", () => {
    expect(said("e")).toBe("Station ident, 5th in the hour");
  });
});

describe("another item in an entry's place", () => {
  test("an item of the library is taken as the search found it", () => {
    const found = {
      id: "item_kites",
      title: "Glass Kites",
      artists: [
        { id: "artist_1", name: "Juno Vale" },
        { id: "artist_2", name: "The Tidelines" },
      ],
      kind: "song" as const,
      lengthMs: 200_000,
      archived: false,
      audio: null,
    };
    expect(swapItemOf(found)).toEqual({
      id: "item_kites",
      title: "Glass Kites",
      artists: ["Juno Vale", "The Tidelines"],
      kind: "song",
      lengthMs: 200_000,
      problem: "no_audio",
    });
  });

  test("nothing is sent before an item is chosen", () => {
    expect(swapProblem(null, entry(), "en")).toBe("Choose the item that plays here.");
    expect(swapOf(null, entry())).toBeNull();
    expect(swapNotes(null, entry(), hourOf([entry()]), ZONE, "en")).toEqual([]);
  });

  test("the item that stands there already is not put there again", () => {
    const same = kites({ id: "item_tide", title: "Low Tide" });
    expect(swapProblem(same, entry(), "en")).toBe("This is the item that stands here already.");
    expect(swapOf(same, entry())).toBeNull();
  });

  test("an hour is planned with lengths: an item without one, or with a file that cannot play, has no place in it", () => {
    expect(swapProblem(kites({ lengthMs: null, problem: "no_length" }), entry(), "en")).toBe(
      "Nothing says how long it is, so it cannot be planned: it needs its audio or its cue points first.",
    );
    expect(swapProblem(kites({ lengthMs: null, problem: "no_audio" }), entry(), "en")).toBe(
      "Nothing says how long it is, so it cannot be planned: it needs its audio or its cue points first.",
    );
    expect(swapProblem(kites({ problem: "bad_file" }), entry(), "en")).toBe(
      "Its file cannot be played, so it cannot be planned.",
    );
    expect(swapProblem(kites({ problem: "archived" }), entry(), "en")).toBe(
      "It is archived in the library, so it cannot be planned.",
    );
    expect(swapOf(kites({ problem: "bad_file" }), entry())).toBeNull();
    // What cannot be sent has nothing more to say.
    expect(swapNotes(kites({ problem: "bad_file" }), entry(), hourOf([entry()]), ZONE, "en")).toEqual([]);
  });

  test("an item that can be planned is sent by its id alone: the API locks it", () => {
    expect(swapProblem(kites(), entry(), "en")).toBeNull();
    expect(swapOf(kites(), entry())).toEqual({ itemId: "item_kites" });
  });

  test("an item whose audio is not stored yet may be planned, and says it will not play as it is", () => {
    const silent = kites({ problem: "no_audio", lengthMs: 4 * MINUTE });
    expect(swapProblem(silent, entry(), "en")).toBeNull();
    expect(swapNotes(silent, entry(), hourOf([entry()]), ZONE, "en")).toEqual([
      "It will not play as it is: no audio is stored for it. It keeps its place in the hour until it can.",
    ]);
  });

  test("an item that stands in the hour already says where", () => {
    const first = entry();
    const later = entry({ id: "entry_2", itemId: "item_kites", offsetMs: 28 * MINUTE + 8 * SECOND });
    const waiting = entry({ id: "entry_3", itemId: "item_kites", offsetMs: null, reserve: true });
    const same = kites();
    expect(swapNotes(same, first, hourOf([first, later]), ZONE, "en")).toEqual([
      "It plays in this hour already, at 14:28:08.",
    ]);
    expect(swapNotes(same, first, hourOf([first, waiting]), ZONE, "en")).toEqual([
      "It stands in this hour already, in reserve.",
    ]);
    // A break or a bulletin is no item, whatever its id fields say.
    const other = entry({ id: "entry_4", kind: "break", itemId: null, breakTypeId: "break_news" });
    expect(swapNotes(same, first, hourOf([first, other]), ZONE, "en")).toEqual([]);
  });

  test("another length says what it does to what follows", () => {
    const here = entry({ durationMs: 4 * MINUTE });
    expect(swapLengthNote(kites({ lengthMs: 3 * MINUTE + 20 * SECOND }), here, "en")).toBe(
      "It is 0:40 shorter than what stands here: what follows it starts that much earlier, up to the next fixed start.",
    );
    expect(swapLengthNote(kites({ lengthMs: 5 * MINUTE + 5 * SECOND }), here, "en")).toBe(
      "It is 1:05 longer than what stands here: what follows it starts that much later, up to the next fixed start.",
    );
    // Less than a second is not worth a word.
    expect(swapLengthNote(kites({ lengthMs: 4 * MINUTE + 400 }), here, "en")).toBeNull();
    // What stands in reserve moves nothing, and neither does what cannot be sent.
    expect(swapLengthNote(kites(), entry({ offsetMs: null, reserve: true }), "en")).toBeNull();
    expect(swapLengthNote(kites({ problem: "bad_file" }), here, "en")).toBeNull();
    expect(swapLengthNote(null, here, "en")).toBeNull();
  });

  test("the words around the buttons", () => {
    expect(swapWords(false, "en")).toBe("Put it there");
    expect(swapWords(true, "en")).toBe("Putting it there…");
    expect(againSaying("en")).toContain("What is locked stays.");
  });
});
