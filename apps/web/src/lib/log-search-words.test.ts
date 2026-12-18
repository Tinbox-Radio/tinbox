import { describe, expect, test } from "bun:test";
import type { FoundPlays, LogPlay } from "../api/log.ts";
import { PAGE_SIZE } from "./library-words.ts";
import {
  SEARCH_PERIODS,
  foundRows,
  foundWords,
  isSearched,
  itemSaid,
  logSearchAsked,
  nothingFoundWords,
  periodChoiceWords,
  searchAddressOf,
  searchAskedOf,
  type SearchAsked,
} from "./log-search-words.ts";

const ZONE = "Europe/Brussels";
const TODAY = "2026-12-10";
const BOATS = "itm_01jeh3q0v4k8m2n6p9r1s5t7w0";
const NOTHING_ASKED: SearchAsked = { q: "", item: null, days: null, page: 1 };

const play = (startedAt: string, over: Partial<LogPlay> = {}): LogPlay => ({
  id: `ply_${startedAt}`,
  startedAt,
  playedMs: 200_000,
  kind: "item",
  content: "song",
  itemId: BOATS,
  title: "Paper Boats",
  artists: ["Juno Hale", "The Low Tides"],
  part: "clip",
  ending: "complete",
  source: "box",
  ...over,
});

const ITEM: NonNullable<FoundPlays["item"]> = {
  id: BOATS,
  kind: "song",
  title: "Paper Boats",
  artists: ["Juno Hale", "The Low Tides"],
  archived: false,
};

/** An answer's count and its first and newest play. */
const found = (total: number, first: string | null, newest: string | null) => ({
  total,
  first,
  newest,
  timeZone: ZONE,
});

describe("what the address of a search asks for", () => {
  test("words, one item, a period and a page are read from it", () => {
    expect(searchAskedOf({ q: "  paper boats ", item: BOATS, days: "30", page: "3" })).toEqual({
      q: "paper boats",
      item: BOATS,
      days: 30,
      page: 3,
    });
    // The router reads figures as numbers.
    expect(searchAskedOf({ q: 1999, days: 7, page: 2 })).toEqual({ q: "1999", item: null, days: 7, page: 2 });
  });

  test("what it does not know is not asked for", () => {
    expect(searchAskedOf({})).toEqual(NOTHING_ASKED);
    expect(searchAskedOf({ q: ["a"], item: "boats", days: "14", page: "0" })).toEqual(NOTHING_ASKED);
    expect(searchAskedOf({ item: "stn_01jeh3q0v4k8m2n6p9r1s5t7w0", days: "all", page: 1.5 })).toEqual(NOTHING_ASKED);
    expect(searchAskedOf({ item: `${BOATS}x`, page: "many" })).toEqual(NOTHING_ASKED);
    expect(searchAskedOf({ q: "a".repeat(140) }).q).toBe("a".repeat(100));
  });

  test("the address says only what differs from a plain search", () => {
    expect(searchAddressOf(NOTHING_ASKED)).toEqual({});
    expect(searchAddressOf({ q: "tram", item: null, days: null, page: 1 })).toEqual({ q: "tram" });
    expect(searchAddressOf({ q: "tram", item: BOATS, days: 365, page: 4 })).toEqual({
      q: "tram",
      item: BOATS,
      days: 365,
      page: 4,
    });
    for (const asked of [NOTHING_ASKED, { q: "evening tram", item: BOATS, days: 7, page: 2 } as const]) {
      expect(searchAskedOf(searchAddressOf(asked))).toEqual(asked);
    }
  });

  test("nothing is looked for without words and without an item", () => {
    expect(isSearched(NOTHING_ASKED)).toBe(false);
    expect(isSearched({ q: "", item: null })).toBe(false);
    expect(isSearched({ q: "tram", item: null })).toBe(true);
    expect(isSearched({ q: "", item: BOATS })).toBe(true);
  });
});

describe("what is asked of the API", () => {
  test("words and an item go as they are, a page at a time", () => {
    expect(logSearchAsked({ q: "tram", item: null, days: null, page: 1 }, TODAY)).toEqual({
      q: "tram",
      limit: PAGE_SIZE,
      offset: 0,
    });
    expect(logSearchAsked({ q: "", item: BOATS, days: null, page: 3 }, TODAY)).toEqual({
      itemId: BOATS,
      limit: PAGE_SIZE,
      offset: 2 * PAGE_SIZE,
    });
  });

  test("a period is so many days that end today, on the station's date", () => {
    expect(logSearchAsked({ q: "tram", item: null, days: 7, page: 1 }, TODAY)).toMatchObject({
      from: "2026-12-04",
      to: TODAY,
    });
    expect(logSearchAsked({ q: "tram", item: null, days: 30, page: 1 }, TODAY)).toMatchObject({
      from: "2026-11-11",
      to: TODAY,
    });
    expect(logSearchAsked({ q: "tram", item: null, days: 365, page: 1 }, TODAY)).toMatchObject({
      from: "2025-12-11",
      to: TODAY,
    });
  });

  test("the periods are offered by a name", () => {
    expect([null, ...SEARCH_PERIODS].map((days) => periodChoiceWords(days))).toEqual([
      "All the log",
      "7 days",
      "30 days",
      "A year",
    ]);
  });
});

describe("what was found, in words", () => {
  test("how often it aired, and from when to when on the station's clock", () => {
    expect(foundWords(found(1234, "2024-06-22T07:00:00.000Z", "2026-12-08T23:10:10.000Z"), { days: null })).toEqual({
      title: "1,234 plays",
      // Ten past midnight in Brussels is the next day there.
      text: "The first on Sat 22 Jun 2024 at 09:00, the newest on Wed 9 Dec 2026 at 00:10.",
    });
    expect(foundWords(found(2, "2026-12-08T08:03:25.000Z", "2026-12-09T08:03:25.000Z"), { days: 7 })).toEqual({
      title: "2 plays in the last 7 days",
      text: "The first on Tue 8 Dec 2026 at 09:03, the newest on Wed 9 Dec 2026 at 09:03.",
    });
  });

  test("one play is said as one", () => {
    expect(foundWords(found(1, "2026-12-08T08:03:25.000Z", "2026-12-08T08:03:25.000Z"), { days: 365 })).toEqual({
      title: "1 play in the last year",
      text: "It aired on Tue 8 Dec 2026 at 09:03.",
    });
  });

  test("an item is named with who performs it", () => {
    expect(itemSaid(ITEM)).toBe("Paper Boats by Juno Hale and The Low Tides");
    expect(itemSaid({ title: "News intro", artists: [] })).toBe("News intro");
    expect(itemSaid({ title: "Trio", artists: ["Ada", "Bo", "Cy"] })).toBe("Trio by Ada, Bo and Cy");
  });
});

describe("why nothing shows", () => {
  const words: SearchAsked = { q: "paper boats", item: null, days: null, page: 1 };

  test("words that nothing in the log has say what they are matched on", () => {
    expect(nothingFoundWords({ total: 0, item: null }, words)).toEqual({
      title: "Nothing like that aired",
      text: "Every word has to be in the title, the code or an artist of one item, or in the name of a bulletin's feed.",
      go: null,
    });
  });

  test("within a period the way leads to all the log", () => {
    const said = nothingFoundWords({ total: 0, item: null }, { ...words, days: 30, page: 2 });
    expect(said.title).toBe("Nothing like that aired in the last 30 days");
    expect(said.go).toEqual({ asked: { ...words, days: null, page: 1 }, label: "Look in all the log" });
  });

  test("an item that never aired is named", () => {
    expect(nothingFoundWords({ total: 0, item: ITEM }, { q: "", item: BOATS, days: null, page: 1 })).toEqual({
      title: "It has not aired here",
      text: "The log of this station has no play of Paper Boats by Juno Hale and The Low Tides.",
      go: null,
    });
    const lately = nothingFoundWords({ total: 0, item: ITEM }, { q: "", item: BOATS, days: 365, page: 1 });
    expect(lately.title).toBe("It has not aired here in the last year");
    expect(lately.text).toBe(
      "The log of this station has no play of Paper Boats by Juno Hale and The Low Tides in the last year.",
    );
    expect(lately.go?.label).toBe("Look in all the log");
  });

  test("words beside an item that do not fit it lead to the words alone", () => {
    const said = nothingFoundWords({ total: 0, item: ITEM }, { q: "kites", item: BOATS, days: 7, page: 1 });
    expect(said.title).toBe("Nothing like that aired in the last 7 days");
    expect(said.text).toStartWith("Paper Boats does not have these words");
    expect(said.go).toEqual({
      asked: { q: "kites", item: null, days: 7, page: 1 },
      label: "Look for the words alone",
    });
  });

  test("an item the library does not have says so", () => {
    const gone = nothingFoundWords({ total: 0, item: null }, { q: "", item: BOATS, days: null, page: 1 });
    expect(gone.title).toBe("The library has no such item");
    expect(gone.go).toBeNull();
    const withWords = nothingFoundWords({ total: 0, item: null }, { q: "boats", item: BOATS, days: null, page: 1 });
    expect(withWords.go).toEqual({
      asked: { q: "boats", item: null, days: null, page: 1 },
      label: "Look for the words alone",
    });
  });

  test("a page past the last one leads to the first", () => {
    expect(nothingFoundWords({ total: 61, item: null }, { ...words, days: 7, page: 5 })).toEqual({
      title: "There is no such page",
      text: "What is looked for has 61 plays.",
      go: { asked: { ...words, days: 7, page: 1 }, label: "To the first page" },
    });
    expect(nothingFoundWords({ total: 1, item: ITEM }, { ...words, page: 2 }).text).toBe(
      "What is looked for has 1 play.",
    );
  });
});

describe("the plays that were found", () => {
  test("each says its day and time on the station's clock and where the Log has it", () => {
    const rows = foundRows({
      timeZone: ZONE,
      plays: [play("2026-12-08T23:10:10.000Z"), play("2026-12-08T08:03:25.400Z"), play("2024-06-22T07:00:00.000Z")],
    });
    expect(rows.map((row) => [row.day, row.time, row.log])).toEqual([
      ["Wed 9 Dec 2026", "00:10:10", { day: "2026-12-09", hour: "0" }],
      ["Tue 8 Dec 2026", "09:03:25", { day: "2026-12-08", hour: "9" }],
      ["Sat 22 Jun 2024", "09:00:00", { day: "2024-06-22", hour: "9" }],
    ]);
    expect(rows[1]?.play.title).toBe("Paper Boats");
  });

  test("the second 02:00 of the night the clocks go back is its own hour of the Log", () => {
    const rows = foundRows({
      timeZone: ZONE,
      plays: [play("2026-10-25T01:30:00.000Z"), play("2026-10-25T00:30:00.000Z")],
    });
    expect(rows.map((row) => [row.time, row.log.hour])).toEqual([
      ["02:30:00", "2b"],
      ["02:30:00", "2"],
    ]);
  });

  test("a time zone the browser does not know is read as UTC", () => {
    const [row] = foundRows({ timeZone: "Mars/Olympus", plays: [play("2026-12-08T23:10:10.000Z")] });
    expect([row?.day, row?.time, row?.log.hour]).toEqual(["Tue 8 Dec 2026", "23:10:10", "23"]);
  });
});
