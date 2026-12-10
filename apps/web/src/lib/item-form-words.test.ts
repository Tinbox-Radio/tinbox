import { describe, expect, test } from "bun:test";
import type { LibraryItem } from "../api/library.ts";
import {
  awayWords,
  blankItem,
  cueProblems,
  cuesChange,
  hasProblems,
  itemChange,
  itemProblems,
  nameKey,
  namedArtists,
  newItemOf,
  placeOf,
  pointsOf,
  saidOf,
  typedCuesOf,
  typedOf,
  type TypedItem,
} from "./item-form-words.ts";

const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  id: "itm_1",
  kind: "song",
  title: "Harbour Wall",
  artists: [{ id: "art_1", name: "The Tidelines" }],
  categoryIds: ["cat_gold"],
  attributes: { atr_mood: "atv_calm" },
  year: 1987,
  album: null,
  code: null,
  dayPartId: null,
  cues: { inMs: 345, introMs: 12_345, outroMs: null, segueMs: 250_000, outMs: 254_000, source: "import" },
  lengthMs: 249_655,
  audio: {
    id: "med_1",
    bytes: 6_300_000,
    analysed: true,
    durationMs: 254_000,
    loudnessLufs: -9.4,
    format: null,
    faults: [],
  },
  sourcePath: null,
  archived: false,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  ...over,
});

const typed = (over: Partial<TypedItem> = {}): TypedItem => ({ ...typedOf(item()), ...over });

describe("a form for a library item", () => {
  test("starts from the item as it is, with one empty field where it names no artist", () => {
    expect(typedOf(item())).toEqual({
      kind: "song",
      title: "Harbour Wall",
      artists: ["The Tidelines"],
      year: "1987",
      album: "",
      code: "",
      dayPartId: "",
      categoryIds: ["cat_gold"],
      attributes: { atr_mood: "atv_calm" },
    });
    expect(typedOf(item({ artists: [], year: null })).artists).toEqual([""]);
    expect(typedOf(item({ artists: [], year: null })).year).toBe("");
    expect(blankItem()).toMatchObject({ kind: "song", title: "", artists: [""] });
  });

  test("two spellings of a name are one name", () => {
    expect(nameKey("  The   TIDELINES ")).toBe("the tidelines");
    expect(nameKey("Café Luna")).toBe(nameKey("cafe luna"));
    expect(nameKey(" ́ ")).toBe("");
  });

  test("names each artist once, first-named first, and leaves empty fields out", () => {
    expect(namedArtists(typed({ artists: [" Juno Hale ", "", "The Tidelines", "juno hale"] }))).toEqual([
      "Juno Hale",
      "The Tidelines",
    ]);
    expect(namedArtists(typed({ artists: ["", "  "] }))).toEqual([]);
  });

  test("says what shows to be wrong before anything is sent", () => {
    expect(itemProblems(typed())).toEqual({});
    expect(hasProblems(itemProblems(typed()))).toBe(false);
    expect(itemProblems(typed({ title: "   " })).title).toBe("Give it a title.");
    expect(itemProblems(typed({ title: "x".repeat(201) })).title).toBe("A title is 200 characters at most.");
    // A title needs no letter: "!!!" is one.
    expect(itemProblems(typed({ title: "!!!" }))).toEqual({});
    expect(itemProblems(typed({ year: "87" })).year).toBe("A year is four digits, such as 1987.");
    expect(itemProblems(typed({ year: "3000" })).year).toBeDefined();
    expect(itemProblems(typed({ year: " 2024 " }))).toEqual({});
    expect(itemProblems(typed({ album: "x".repeat(201) })).album).toBeDefined();
    expect(itemProblems(typed({ code: "x".repeat(201) })).code).toBeDefined();
    expect(itemProblems(typed({ artists: ["Juno Hale", "y".repeat(201), "́"] })).artist).toEqual({
      1: "A name is 200 characters at most.",
      2: "A name needs a letter or a digit.",
    });
    const many = Array.from({ length: 21 }, (_, index) => `Artist ${index}`);
    expect(itemProblems(typed({ artists: many })).artists).toBe("An item names 20 artists at most.");
    expect(itemProblems(typed({ artists: many.slice(0, 20) }))).toEqual({});
  });

  test("becomes a new item: trimmed, empty as nothing, attributes only where one is set", () => {
    expect(
      newItemOf({
        kind: "jingle",
        title: "  Station ident ",
        artists: ["", " Radio Dune "],
        year: " 2024 ",
        album: " ",
        code: " J-12 ",
        dayPartId: "",
        categoryIds: ["cat_idents"],
        attributes: { atr_mood: "", atr_tempo: "atv_fast" },
      }),
    ).toEqual({
      kind: "jingle",
      title: "Station ident",
      artists: ["Radio Dune"],
      categoryIds: ["cat_idents"],
      attributes: { atr_tempo: "atv_fast" },
      year: 2024,
      album: null,
      code: "J-12",
      dayPartId: null,
    });
  });

  test("changes only what differs from the item as it was read", () => {
    expect(itemChange(item(), typed())).toBeNull();
    // Another spelling of the same artist, white space around a title: nothing to send.
    expect(itemChange(item(), typed({ title: " Harbour Wall ", artists: ["the tidelines", ""] }))).toBeNull();
    expect(itemChange(item(), typed({ title: "Harbour Walls" }))).toEqual({ title: "Harbour Walls" });
    expect(itemChange(item(), typed({ kind: "promo", year: "", album: "Low Tide", code: "S-1" }))).toEqual({
      kind: "promo",
      year: null,
      album: "Low Tide",
      code: "S-1",
    });
    // The artists are sent as a whole list, in their order.
    expect(itemChange(item(), typed({ artists: ["Juno Hale", "The Tidelines"] }))).toEqual({
      artists: ["Juno Hale", "The Tidelines"],
    });
    expect(itemChange(item(), typed({ artists: [""] }))).toEqual({ artists: [] });
    // Categories are a set: their order says nothing.
    const two = item({ categoryIds: ["cat_gold", "cat_new"] });
    expect(itemChange(two, { ...typedOf(two), categoryIds: ["cat_new", "cat_gold"] })).toBeNull();
    expect(itemChange(two, { ...typedOf(two), categoryIds: ["cat_new"] })).toEqual({ categoryIds: ["cat_new"] });
    expect(itemChange(item(), typed({ dayPartId: "dpt_night" }))).toEqual({ dayPartId: "dpt_night" });
    // An attribute that is taken off is sent as null; one that stays is not sent.
    expect(itemChange(item(), typed({ attributes: { atr_mood: "", atr_tempo: "atv_fast" } }))).toEqual({
      attributes: { atr_mood: null, atr_tempo: "atv_fast" },
    });
    expect(itemChange(item(), typed({ attributes: { atr_mood: "atv_calm", atr_tempo: "" } }))).toBeNull();
  });

  test("says what the attributes say of an item, in their order, and leaves out what is gone", () => {
    const mood = { id: "atr_mood", name: "Mood", values: [{ id: "atv_calm", name: "Calm" }] };
    const tempo = { id: "atr_tempo", name: "Tempo", values: [{ id: "atv_fast", name: "Fast" }] };
    expect(saidOf(item(), [tempo, mood])).toEqual([{ attribute: "Mood", value: "Calm" }]);
    expect(saidOf(item({ attributes: { atr_mood: "atv_calm", atr_tempo: "atv_fast" } }), [tempo, mood])).toEqual([
      { attribute: "Tempo", value: "Fast" },
      { attribute: "Mood", value: "Calm" },
    ]);
    expect(saidOf(item({ attributes: { atr_mood: "atv_gone", atr_old: "atv_x" } }), [mood])).toEqual([]);
  });

  test("asks before an item is put away, and before it is brought back", () => {
    expect(awayWords(item())).toMatchObject({ question: 'Put "Harbour Wall" away?', yes: "Put it away" });
    expect(awayWords(item()).said).toContain("It keeps its file and can be brought back.");
    expect(awayWords(item({ archived: true }))).toMatchObject({
      question: 'Bring "Harbour Wall" back?',
      yes: "Bring it back",
    });
  });
});

describe("cue points as they are typed", () => {
  test("a place in a file reads as minutes and seconds, hours before them, or seconds alone", () => {
    expect(placeOf("")).toBeNull();
    expect(placeOf("  ")).toBeNull();
    expect(placeOf("3:25")).toBe(205_000);
    expect(placeOf("3:25.4")).toBe(205_400);
    expect(placeOf("3:25,45")).toBe(205_450);
    expect(placeOf("0:12.345")).toBe(12_345);
    expect(placeOf("1:02:03")).toBe(3_723_000);
    expect(placeOf("12.5")).toBe(12_500);
    expect(placeOf("90")).toBe(90_000);
    expect(placeOf("125:30")).toBe(7_530_000);
    expect(placeOf("3:5")).toBe(185_000);
    // Under minutes the seconds run to 59, and nothing lasts longer than a day.
    expect(placeOf("3:60")).toBeUndefined();
    expect(placeOf("1:60:00")).toBeUndefined();
    expect(placeOf("99999")).toBeUndefined();
    expect(placeOf("24:00:00")).toBe(86_400_000);
    expect(placeOf("24:00:01")).toBeUndefined();
    for (const not of ["soon", "3:", ":25", "3.25.4", "-5", "1:2:3:4", "3:25.4567"]) {
      expect(placeOf(not)).toBeUndefined();
    }
  });

  test("the form shows tenths, and a field left alone keeps the item's own number", () => {
    expect(typedCuesOf(item())).toEqual({
      inMs: "0:00.3",
      introMs: "0:12.3",
      outroMs: "",
      segueMs: "4:10.0",
      outMs: "4:14.0",
    });
    expect(typedCuesOf(item({ cues: null }))).toEqual({ inMs: "", introMs: "", outroMs: "", segueMs: "", outMs: "" });
    const was = typedCuesOf(item());
    expect(pointsOf(item(), was)).toEqual({
      inMs: 345,
      introMs: 12_345,
      outroMs: null,
      segueMs: 250_000,
      outMs: 254_000,
    });
    expect(pointsOf(item(), { ...was, introMs: "0:12.4", outroMs: "x" })).toMatchObject({
      inMs: 345,
      introMs: 12_400,
      outroMs: undefined,
    });
    expect(cuesChange(item(), was)).toBeUndefined();
    expect(cuesChange(item(), { ...was, outMs: " 4:14.0 " })).toBeUndefined();
  });

  test("says what shows to be wrong: no place, an end before the start, a point outside, past the file", () => {
    const was = typedCuesOf(item());
    expect(cueProblems(item(), was)).toEqual({});
    expect(cueProblems(item(), { ...was, introMs: "soon" })).toEqual({
      introMs: "Write a place in the file, such as 3:25 or 3:25.4.",
    });
    expect(cueProblems(item(), { ...was, outMs: "4:20" })).toEqual({ outMs: "The file ends at 4:14.0." });
    // A file whose length is not known holds no such limit.
    expect(cueProblems(item({ audio: null }), { ...was, outMs: "4:20" })).toEqual({});
    expect(cueProblems(item(), { ...was, inMs: "4:14", segueMs: "", introMs: "" })).toEqual({
      outMs: "The end comes after the start.",
    });
    expect(cueProblems(item(), { ...was, inMs: "0:30" })).toEqual({ introMs: "This lies before the start." });
    expect(cueProblems(item(), { ...was, outMs: "4:00" })).toEqual({ segueMs: "This lies after the end." });
    // Without an end the points may lie anywhere after the start.
    expect(cueProblems(item(), { ...was, outMs: "" })).toEqual({});
    // An unreadable start says so once, and nothing is told from it.
    expect(cueProblems(item(), { ...was, inMs: "x" })).toEqual({
      inMs: "Write a place in the file, such as 3:25 or 3:25.4.",
    });
  });

  test("sends all five points as they now stand, nothing when all are taken away", () => {
    const was = typedCuesOf(item());
    expect(cuesChange(item(), { ...was, introMs: "0:14", outroMs: "3:58.5" })).toEqual({
      inMs: 345,
      introMs: 14_000,
      outroMs: 238_500,
      segueMs: 250_000,
      outMs: 254_000,
    });
    expect(cuesChange(item(), { inMs: "", introMs: "", outroMs: "", segueMs: "", outMs: "" })).toBeNull();
    const none = item({ cues: null });
    expect(cuesChange(none, typedCuesOf(none))).toBeUndefined();
    expect(cuesChange(none, { ...typedCuesOf(none), introMs: "0:09" })).toEqual({
      inMs: null,
      introMs: 9000,
      outroMs: null,
      segueMs: null,
      outMs: null,
    });
  });
});
