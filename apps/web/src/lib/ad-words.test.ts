import { describe, expect, test } from "bun:test";
import type { AdBreak, Breaks, PlacedSpot } from "../api/ads.ts";
import {
  breakColumns,
  breakHeading,
  breakNotes,
  breakRows,
  chosenBreak,
  clientOf,
  clientsWords,
  dayStats,
  emptyWords,
  filledWords,
  roomWords,
  shownBreaks,
  spotLines,
  spotName,
  standingWords,
} from "./ad-words.ts";

const ZONE = "Europe/Brussels";
const DAY = "2026-12-16";
/** An hour of that winter's day at the station, as the API writes it. */
const hourAt = (hour: number): string => new Date(Date.UTC(2026, 11, 16, hour - 1)).toISOString();

let made = 0;
const spot = (itemId: string, more: Partial<PlacedSpot> = {}): PlacedSpot => {
  made += 1;
  return {
    id: `pl_${made}`,
    hourStartsAt: hourAt(8),
    breakTypeId: "top",
    ordinal: 0,
    position: 0,
    itemId,
    origin: "planner",
    campaignId: null,
    ruleId: null,
    sourceId: null,
    locked: false,
    dropped: [],
    standsFor: null,
    durationMs: 30_000,
    ...more,
  };
};

const aBreak = (hour: number, breakTypeId: string, ordinal: number, more: Partial<AdBreak> = {}): AdBreak => ({
  hourStartsAt: hourAt(hour),
  day: DAY,
  hour,
  breakTypeId,
  ordinal,
  sourceId: null,
  waiting: false,
  started: false,
  scheduled: false,
  plannedAt: null,
  lengthMs: 0,
  maxSpots: breakTypeId === "top" ? 3 : null,
  maxMs: breakTypeId === "top" ? 120_000 : null,
  spots: [],
  ...more,
});

const names: Omit<Breaks, "breaks"> = {
  breakTypes: {
    top: {
      name: "After the news",
      opensWith: { title: "Ads open", lengthMs: 4000 },
      closesWith: null,
      archived: false,
    },
    mid: { name: "Mid-hour", opensWith: null, closesWith: null, archived: false },
  },
  sources: { src: { name: "Network sales" } },
  items: {
    lens: { title: "Clearview winter", code: "CP0001", advertiserId: "clearview" },
    bike: { title: "Wheelhouse sale", code: "CP0002", advertiserId: "wheelhouse" },
    promo: { title: "Listen on the beach", code: null, advertiserId: null },
    late: { title: "Harbour Fish", code: "CP0009", advertiserId: "fish" },
  },
  problems: { late: "no_audio" },
  campaigns: { winter: { name: "Winter 2026", advertiserId: "clearview" } },
  advertisers: {
    clearview: { name: "Clearview Opticians", sectorId: "optics" },
    wheelhouse: { name: "Wheelhouse Cycles", sectorId: null },
    fish: { name: "Harbour Fish", sectorId: null },
  },
  sectors: { optics: { name: "Opticians" } },
};

/** What somebody without `ads.view` is sent: the spots, and nobody behind them. */
const unnamed: Omit<Breaks, "breaks"> = {
  ...names,
  items: Object.fromEntries(Object.entries(names.items).map(([id, item]) => [id, { ...item, advertiserId: null }])),
  campaigns: {},
  advertisers: {},
  sectors: {},
};

describe("whose spot it is", () => {
  test("the client of its campaign, else whose spot the item is, with the sector", () => {
    expect(clientOf(spot("lens", { campaignId: "winter" }), names)).toEqual({
      id: "clearview",
      name: "Clearview Opticians",
      sector: "Opticians",
    });
    expect(clientOf(spot("bike"), names)).toEqual({ id: "wheelhouse", name: "Wheelhouse Cycles", sector: null });
  });

  test("a promo of the station is nobody's, and goes by its title", () => {
    expect(clientOf(spot("promo"), names)).toBeNull();
    expect(spotName(spot("promo"), names, "en")).toBe("Listen on the beach");
  });

  test("who may not see clients reads the spot's own title", () => {
    expect(spotName(spot("lens", { campaignId: "winter" }), names, "en")).toBe("Clearview Opticians");
    expect(spotName(spot("lens", { campaignId: "winter" }), unnamed, "en")).toBe("Clearview winter");
    expect(spotName(spot("gone"), names, "en")).toBe("A spot that is gone");
  });
});

describe("one break", () => {
  test("how full it is, with and without a limit", () => {
    const two = [spot("lens", { durationMs: 39_000 }), spot("bike", { durationMs: 20_000 })];
    expect(filledWords(aBreak(8, "top", 0, { spots: two }), "en")).toBe("2 of 3 spots · 0:59 of 2:00");
    expect(filledWords(aBreak(8, "mid", 0, { spots: two }), "en")).toBe("2 spots · 0:59");
    expect(filledWords(aBreak(8, "mid", 0), "en")).toBe("0 spots · 0:00");
  });

  test("what still fits, only where something can still be added", () => {
    const one = [spot("lens", { durationMs: 39_000 })];
    expect(roomWords(aBreak(8, "top", 0, { spots: one }), "en")).toBe("2 places and 1:21 free");
    expect(roomWords(aBreak(8, "top", 0, { spots: [spot("lens"), spot("bike"), spot("promo")] }), "en")).toBe("Full");
    expect(roomWords(aBreak(8, "top", 0, { spots: [spot("lens", { durationMs: 120_000 })] }), "en")).toBe("Full");
    expect(roomWords(aBreak(8, "top", 0, { maxMs: null, spots: one }), "en")).toBe("2 places free");
    // No limit, an hour that has started, a break another planner fills: nothing to say.
    expect(roomWords(aBreak(8, "mid", 0, { spots: one }), "en")).toBeNull();
    expect(roomWords(aBreak(8, "top", 0, { started: true }), "en")).toBeNull();
    expect(roomWords(aBreak(8, "top", 0, { sourceId: "src" }), "en")).toBeNull();
  });

  test("where it stands", () => {
    const held = [spot("lens")];
    expect(standingWords(aBreak(8, "top", 0, { started: true, spots: held }), ZONE, "en")).toBe("On air or over");
    expect(standingWords(aBreak(8, "top", 0, { started: true }), ZONE, "en")).toBe(
      "Over: it was empty and did not play",
    );
    const at = new Date(Date.parse(hourAt(8)) + 190_000).toISOString();
    expect(standingWords(aBreak(8, "top", 0, { scheduled: true, plannedAt: at, spots: held }), ZONE, "en")).toBe(
      "Planned at 08:03:10",
    );
    expect(standingWords(aBreak(8, "top", 0, { scheduled: true }), ZONE, "en")).toBe("Empty: it does not play");
    expect(standingWords(aBreak(8, "top", 0, { scheduled: true, spots: held }), ZONE, "en")).toBe(
      "In reserve: it plays only when the hour runs short",
    );
    expect(standingWords(aBreak(8, "top", 0, { spots: held }), ZONE, "en")).toBe(
      "The hour has no schedule yet: the ad break plays where the hour's clock puts it",
    );
    expect(standingWords(aBreak(8, "top", 0), ZONE, "en")).toBe("Empty: it will not play");
  });

  test("its spots in order, each with whose it is and what stands out", () => {
    const of = aBreak(8, "top", 0, {
      spots: [
        spot("lens", { campaignId: "winter", durationMs: 39_000, dropped: ["sector_separation", "position"] }),
        spot("promo", { origin: "manual", locked: true, standsFor: hourAt(7) }),
        spot("late", { origin: "source", sourceId: "src", durationMs: null }),
      ],
    });
    expect(spotLines(of, names, ZONE, "en")).toEqual([
      {
        id: expect.any(String),
        place: 1,
        title: "Clearview winter",
        code: "CP0001",
        client: "Clearview Opticians",
        sector: "Opticians",
        campaign: "Winter 2026",
        lengthMs: 39_000,
        checks: [
          { word: "Same sector twice", tone: "warning" },
          { word: "Not at its place", tone: "warning" },
        ],
      },
      {
        id: expect.any(String),
        place: 2,
        title: "Listen on the beach",
        code: null,
        client: null,
        sector: null,
        campaign: null,
        lengthMs: 30_000,
        checks: [
          { word: "Placed by hand", tone: "neutral" },
          { word: "Locked", tone: "neutral" },
          { word: "Moved from 07:00", tone: "neutral" },
        ],
      },
      {
        id: expect.any(String),
        place: 3,
        title: "Harbour Fish",
        code: "CP0009",
        client: "Harbour Fish",
        sector: null,
        campaign: null,
        lengthMs: null,
        checks: [
          { word: "From Network sales", tone: "neutral" },
          { word: "No audio", tone: "warning" },
        ],
      },
    ]);
    // A spot that stayed in its own hour was not moved, and a wish this page never heard of is still one.
    const plain = aBreak(8, "top", 0, { spots: [spot("bike", { standsFor: hourAt(8), dropped: ["weather"] })] });
    expect(spotLines(plain, names, ZONE, "en")[0]?.checks).toEqual([{ word: "A wish given up", tone: "warning" }]);
  });

  test("what there is to look at in it, in sentences", () => {
    expect(breakNotes(aBreak(8, "top", 0, { spots: [spot("lens"), spot("bike")] }), names, "en")).toEqual([]);
    const of = aBreak(8, "top", 0, {
      sourceId: "src",
      waiting: true,
      maxSpots: 2,
      maxMs: 60_000,
      spots: [
        spot("lens", { campaignId: "winter", durationMs: 39_000, dropped: ["sector_separation"] }),
        spot("late", { durationMs: null }),
        spot("bike", { durationMs: 40_000, dropped: ["somethingNew"] }),
      ],
    });
    expect(breakNotes(of, names, "en")).toEqual([
      "The file of Network sales for this day has not arrived: the ad break is planned with the length it usually has.",
      "Clearview Opticians shares the ad break with a spot of the same sector.",
      "Harbour Fish will not play: no audio is stored for it.",
      "Wheelhouse Cycles gave up a wish of its campaign to get a place.",
      "It holds 3 spots, 1 more than its type allows.",
      "Its spots take 1:19, 0:19 more than its type allows.",
    ]);
  });
});

describe("the day as a grid", () => {
  const view: Breaks = {
    ...names,
    breaks: [
      // The night's clock has one break; the day's has three.
      aBreak(6, "mid", 0),
      aBreak(7, "top", 0, { started: true, spots: [spot("lens", { campaignId: "winter" })] }),
      aBreak(7, "mid", 0, { started: true }),
      aBreak(7, "mid", 1, { started: true, spots: [spot("promo")] }),
      aBreak(8, "top", 0, { spots: [spot("bike"), spot("lens", { campaignId: "winter", dropped: ["spread"] })] }),
      aBreak(8, "mid", 0, { spots: [spot("late", { durationMs: null })] }),
      aBreak(8, "mid", 1),
    ],
  };
  const columns = breakColumns(view, "en");
  const rows = breakRows(view, columns, "en");

  test("a column per break an hour can have, where it usually plays, numbered when its type comes twice", () => {
    expect(columns).toEqual([
      { key: "top:0", breakTypeId: "top", ordinal: 0, title: "After the news", limits: "Up to 3 spots, 2:00" },
      { key: "mid:0", breakTypeId: "mid", ordinal: 0, title: "Mid-hour 1", limits: null },
      { key: "mid:1", breakTypeId: "mid", ordinal: 1, title: "Mid-hour 2", limits: null },
    ]);
    const once = breakColumns({ breakTypes: names.breakTypes, breaks: [aBreak(8, "mid", 0, { maxSpots: 4 })] }, "en");
    expect(once.map((column) => [column.title, column.limits])).toEqual([["Mid-hour", "Up to 4 spots"]]);
    const unknown = breakColumns({ breakTypes: {}, breaks: [aBreak(8, "gone", 0, { maxMs: 90_000 })] }, "en");
    expect(unknown.map((column) => [column.title, column.limits])).toEqual([["An ad break", "Up to 1:30"]]);
  });

  test("a row per hour with a break, each break under its column", () => {
    expect(rows.map((row) => [row.key, row.started, row.cells.map((cell) => cell?.nr ?? null)])).toEqual([
      ["6", false, [null, 1, null]],
      ["7", true, [1, 2, 3]],
      ["8", false, [1, 2, 3]],
    ]);
    const eight = rows[2]?.cells ?? [];
    expect(eight.map((cell) => cell?.names)).toEqual([
      ["Wheelhouse Cycles", "Clearview Opticians"],
      ["Harbour Fish"],
      [],
    ]);
    expect(eight.map((cell) => cell?.count)).toEqual(["2/3", "1", "0"]);
    expect(eight.map((cell) => cell?.notes)).toEqual([1, 1, 0]);
  });

  test("the hour that comes twice on an autumn night keeps both, the second as 2b", () => {
    const night: Breaks = {
      ...names,
      breaks: [
        aBreak(2, "mid", 0, { hourStartsAt: "2026-10-25T00:00:00.000Z", day: "2026-10-25" }),
        aBreak(2, "mid", 0, { hourStartsAt: "2026-10-25T01:00:00.000Z", day: "2026-10-25" }),
      ],
    };
    expect(breakRows(night, breakColumns(night, "en"), "en").map((row) => row.key)).toEqual(["2", "2b"]);
  });

  test("which break opens: the one asked for, else the next with spots, else the first with spots, else the first", () => {
    const opened = (hour?: string, nr?: number): string | null => {
      const chosen = chosenBreak(rows, columns, hour, nr);
      return chosen === null ? null : `${chosen.row.key}.${chosen.cell.nr} ${chosen.column.title}`;
    };
    expect(opened("7", 3)).toBe("7.3 Mid-hour 2");
    expect(opened("6")).toBe("6.1 Mid-hour 1");
    // Nothing asked, or something the day does not have: the next break that holds a spot.
    expect(opened()).toBe("8.1 After the news");
    expect(opened("19", 1)).toBe("8.1 After the news");
    expect(opened("8", 9)).toBe("8.1 After the news");

    const over = rows.filter((row) => row.started);
    expect(chosenBreak(over, columns, undefined, undefined)?.row.key).toBe("7");
    const bare = rows.filter((row) => row.key === "6");
    expect(chosenBreak(bare, columns, undefined, undefined)?.cell.nr).toBe(1);
    expect(chosenBreak([], columns, undefined, undefined)).toBeNull();

    const chosen = chosenBreak(rows, columns, "8", 2);
    expect(chosen === null ? null : breakHeading(chosen, ZONE)).toBe("08:00 · Mid-hour 1");
  });

  test("an hour that started without a schedule and without a spot had no breaks to show", () => {
    const early: Breaks = {
      ...names,
      breaks: [
        // Before the station's first schedule: nothing of Tinbox's played.
        aBreak(5, "top", 0, { started: true }),
        aBreak(5, "mid", 0, { started: true }),
        // The same, but a spot was booked there: it was missed, and that is worth seeing.
        aBreak(6, "top", 0, { started: true, spots: [spot("bike")] }),
        aBreak(6, "mid", 0, { started: true }),
        // A scheduled hour that is over, and an hour still to come without a schedule.
        aBreak(7, "top", 0, { started: true, scheduled: true }),
        aBreak(8, "top", 0),
        aBreak(8, "mid", 0),
      ],
    };
    const shown = shownBreaks(early);
    expect(shown.breaks.map((one) => [one.hour, one.breakTypeId])).toEqual([
      [6, "top"],
      [6, "mid"],
      [7, "top"],
      [8, "top"],
      [8, "mid"],
    ]);
    expect(breakRows(shown, breakColumns(shown, "en"), "en").map((row) => row.key)).toEqual(["6", "7", "8"]);
    // A day with nothing to leave out is the day as it was told.
    expect(shownBreaks(view)).toBe(view);
  });

  test("the day in figures", () => {
    expect(dayStats(view, true)).toEqual({
      breaks: 7,
      used: 4,
      spots: 5,
      clients: 3,
      ownSpots: 1,
      spotMs: 120_000,
      maxMs: null,
      toCome: 3,
      flagged: 2,
    });
    // Who does not see the clients is not told how many there are either.
    expect(dayStats({ ...view, ...unnamed }, false)).toMatchObject({ spots: 5, clients: null, ownSpots: null });
    const limited: Breaks = { ...names, breaks: [aBreak(8, "top", 0), aBreak(9, "top", 0)] };
    expect(dayStats(limited, true)).toMatchObject({ maxMs: 240_000, toCome: null, used: 0, flagged: 0 });
    expect(dayStats({ ...names, breaks: [] }, true)).toMatchObject({ breaks: 0, maxMs: null, toCome: null });
  });

  test("the words under the figures", () => {
    expect(clientsWords({ spots: 5, clients: 3, ownSpots: 1 }, "en")).toBe("3 advertisers and 1 of the station's own");
    expect(clientsWords({ spots: 4, clients: 1, ownSpots: 0 }, "en")).toBe("1 advertiser");
    expect(clientsWords({ spots: 2, clients: 0, ownSpots: 2 }, "en")).toBe("all the station's own");
    expect(clientsWords({ spots: 5, clients: null, ownSpots: null }, "en")).toBeNull();
    expect(clientsWords({ spots: 0, clients: 0, ownSpots: 0 }, "en")).toBeNull();
    expect(emptyWords({ breaks: 39, used: 34 }, "en")).toBe("5 empty");
    expect(emptyWords({ breaks: 3, used: 3 }, "en")).toBe("none empty");
  });
});
