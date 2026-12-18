import { describe, expect, test } from "bun:test";
import type { ScheduleEntry, Why } from "../api/schedule.ts";
import type { Names } from "./schedule-words.ts";
import { isPicked, whyNote, whyTitle, whyWords, type Picked } from "./why-words.ts";

const ZONE = "Europe/Brussels";
const MINUTE = 60_000;

const names: Pick<Names, "items" | "categories"> = {
  items: {
    item_kites: { title: "Glass Kites", kind: "song", artists: ["Mara Quist"], categoryIds: ["cat_hits"] },
    item_boats: {
      title: "Paper Boats",
      kind: "song",
      artists: ["Juno Hale", "The Low Tides"],
      categoryIds: ["cat_hits"],
    },
    item_tide: { title: "Low Tide", kind: "song", artists: ["The Breakwaters"], categoryIds: ["cat_gold"] },
    item_wall: { title: "Harbour Wall", kind: "song", artists: ["The Tidelines"], categoryIds: ["cat_gold"] },
    item_ident: { title: "Station ident", kind: "jingle", artists: [], categoryIds: ["cat_idents"] },
  },
  categories: { cat_hits: { name: "Hits" }, cat_gold: { name: "Gold" }, cat_idents: { name: "Idents" } },
};

/** A pick's record as the generator leaves it; the first in line, with no rule in its way. */
const record = (over: Partial<Why> = {}): Why => ({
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
  position: 3,
  element: 3,
  kind: "item",
  origin: "category",
  itemId: "item_kites",
  feedId: null,
  breakTypeId: null,
  categoryIds: ["cat_hits"],
  start: { kind: "follow" },
  offsetMs: 8 * MINUTE,
  durationMs: 4 * MINUTE,
  reserve: false,
  locked: false,
  why: record(),
  ...over,
});

/** A pick, as the page only says why of one. */
function pick(over: Partial<ScheduleEntry> = {}): Picked {
  const made = entry(over);
  if (!isPicked(made)) throw new Error("not a pick");
  return made;
}

const facts = (over: Partial<ScheduleEntry> = {}): Record<string, string> =>
  Object.fromEntries(whyWords(pick(over), names, ZONE, "en").facts.map((fact) => [fact.label, fact.text]));

describe("which entries say why", () => {
  test("a pick for a slot does, also when somebody holds on to it", () => {
    expect(isPicked(entry())).toBe(true);
    expect(isPicked(entry({ locked: true }))).toBe(true);
    expect(isPicked(entry({ reserve: true, offsetMs: null }))).toBe(true);
  });

  test("what a person placed, what the clock names, a bulletin and a break do not", () => {
    expect(isPicked(entry({ origin: "manual", why: null }))).toBe(false);
    expect(isPicked(entry({ origin: "fixed", why: null }))).toBe(false);
    expect(isPicked(entry({ kind: "bulletin", itemId: null, feedId: "feed_news", origin: "fixed", why: null }))).toBe(
      false,
    );
    expect(
      isPicked(entry({ kind: "break", itemId: null, breakTypeId: "break_news", origin: "fixed", why: null })),
    ).toBe(false);
    // A record without its pick, or a pick without its record, has nothing to say.
    expect(isPicked(entry({ why: null }))).toBe(false);
    expect(isPicked(entry({ itemId: null }))).toBe(false);
    expect(isPicked(entry({ origin: "manual" }))).toBe(false);
  });
});

describe("why this song", () => {
  test("a song is called a song, anything else an item", () => {
    expect(whyTitle(pick(), names, "en")).toBe("Why this song");
    expect(whyTitle(pick({ itemId: "item_ident", categoryIds: ["cat_idents"] }), names, "en")).toBe("Why this item");
    expect(whyTitle(pick({ itemId: "item_gone" }), names, "en")).toBe("Why this item");
    expect(whyNote("en")).toContain("when it made this pick");
  });

  test("the first in line that broke no rule: what it was picked from, its turn, and that it never played", () => {
    const words = whyWords(pick(), names, ZONE, "en");
    expect(words.said).toBe("Glass Kites by Mara Quist");
    expect(words.facts).toEqual([
      { label: "Picked from", text: "Hits: 12 items" },
      { label: "Its turn", text: "First in line: it had rested the longest." },
      { label: "Before this", text: "It had no turn at this station yet." },
      { label: "Rules", text: "It broke none." },
    ]);
    expect(words.passedOver).toEqual([]);
    expect(words.passedOverMore).toBeNull();
    expect(words.nextInLine).toEqual([]);
  });

  test("a slot that draws from more categories names them, and one item is one item", () => {
    expect(facts({ categoryIds: ["cat_hits", "cat_gold"], why: record({ pool: 214 }) })["Picked from"]).toBe(
      "Hits and Gold: 214 items",
    );
    expect(facts({ why: record({ pool: 1 }) })["Picked from"]).toBe("Hits: 1 item");
    // A category that is gone is not named; with none left only the count is said.
    expect(facts({ categoryIds: ["cat_gone", "cat_gold"] })["Picked from"]).toBe("Gold: 12 items");
    expect(facts({ categoryIds: ["cat_gone"] })["Picked from"]).toBe("12 items");
    expect(facts({ categoryIds: null })["Picked from"]).toBe("12 items");
  });

  test("further down the line it says how many had rested longer", () => {
    expect(facts({ why: record({ rank: 1 }) })["Its turn"]).toBe("Number 2 in line: 1 item had rested longer.");
    expect(facts({ why: record({ rank: 4 }) })["Its turn"]).toBe("Number 5 in line: 4 items had rested longer.");
  });

  test("a reserve says where in the line it comes from, and why from there", () => {
    expect(facts({ reserve: true, offsetMs: null, why: record({ rank: 4 }) })["Its turn"]).toBe(
      "Number 5 of 12 in line. A reserve comes from further down the line: neither due for its turn nor just played.",
    );
  });

  test("its turn before this one is said on the station's clock", () => {
    // 15:10 UTC is 16:10 in Brussels in winter.
    expect(facts({ why: record({ lastPlayedAt: "2026-12-05T15:10:00.000Z" }) })["Before this"]).toBe(
      "Its last turn was on Sat 5 Dec 2026 at 16:10.",
    );
    // Half past eleven at night in UTC is the next day in Brussels.
    expect(facts({ why: record({ lastPlayedAt: "2026-12-05T23:30:00.000Z" }) })["Before this"]).toBe(
      "Its last turn was on Sun 6 Dec 2026 at 00:30.",
    );
  });

  test("a pick that broke a rule says that everything in line did, and which it broke", () => {
    expect(facts({ why: record({ rank: 2, broken: ["artist_separation"] }) })["Rules"]).toBe(
      "Everything in line broke a rule. This pick broke the least: artist separation.",
    );
    expect(facts({ why: record({ broken: ["title_separation", "artist_separation"] }) })["Rules"]).toBe(
      "Everything in line broke a rule. This pick broke the least: title separation and artist separation.",
    );
    expect(facts({ why: record({ broken: ["day_part", "same_hour"] }) })["Rules"]).toBe(
      "Everything in line broke a rule. This pick broke the least: its own hours and once in an hour.",
    );
  });

  test("a pick taken for its length says so, between its turn and its turn before", () => {
    const words = whyWords(pick({ why: record({ rank: 3, fitted: true }) }), names, ZONE, "en");
    expect(words.facts.map((fact) => fact.label)).toEqual([
      "Picked from",
      "Its turn",
      "Its length",
      "Before this",
      "Rules",
    ]);
    expect(words.facts[2]?.text).toContain("its length fits the time left before the next start");
    // Without the mark nothing is said about its length.
    expect(facts({ why: record({ fitted: false }) })["Its length"]).toBeUndefined();
  });

  test("what was passed over is named with the rule that stopped it, in the record's order", () => {
    const words = whyWords(
      pick({
        why: record({
          rank: 3,
          passedOver: [
            { itemId: "item_boats", rule: "artist_separation" },
            { itemId: "item_tide", rule: "title_separation" },
            { itemId: "item_wall", rule: "day_part" },
            { itemId: "item_ident", rule: "same_hour" },
          ],
          passedOverMore: 3,
        }),
      }),
      names,
      ZONE,
      "en",
    );
    expect(words.passedOver).toEqual([
      { id: "item_boats", said: "Paper Boats by Juno Hale and The Low Tides", stopped: "Too close to the same artist" },
      { id: "item_tide", said: "Low Tide by The Breakwaters", stopped: "Too close to the same title" },
      { id: "item_wall", said: "Harbour Wall by The Tidelines", stopped: "Outside its own hours" },
      { id: "item_ident", said: "Station ident", stopped: "Already in this hour" },
    ]);
    expect(words.passedOverMore).toBe("and 3 more");
  });

  test("what would have played otherwise is named, the first in line first", () => {
    const words = whyWords(pick({ why: record({ nextInLine: ["item_tide", "item_boats"] }) }), names, ZONE, "en");
    expect(words.nextInLine).toEqual([
      { id: "item_tide", said: "Low Tide by The Breakwaters", stopped: null },
      { id: "item_boats", said: "Paper Boats by Juno Hale and The Low Tides", stopped: null },
    ]);
  });

  test("an item the library no longer has is still a line", () => {
    const words = whyWords(
      pick({
        itemId: "item_gone",
        why: record({ passedOver: [{ itemId: "item_lost", rule: "title_separation" }], nextInLine: ["item_away"] }),
      }),
      names,
      ZONE,
      "en",
    );
    expect(words.said).toBe("An item that is no longer in the library");
    expect(words.passedOver.map((other) => other.said)).toEqual(["An item that is no longer in the library"]);
    expect(words.nextInLine.map((other) => other.said)).toEqual(["An item that is no longer in the library"]);
  });
});
