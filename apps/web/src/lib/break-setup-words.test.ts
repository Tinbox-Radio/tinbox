import { describe, expect, test } from "bun:test";
import { poolKey } from "@tinbox/scheduler";
import type { Campaign, CampaignRule } from "../api/ads.ts";
import type { BreakType, Clock, ClockElement, Programme } from "../api/programme.ts";
import {
  breaksAWeek,
  campaignsIn,
  clockBreaks,
  clockSetups,
  perDayWords,
  placesWords,
  setupNotes,
  setupStats,
  sourceRows,
  typeRows,
  withoutWords,
} from "./break-setup-words.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const follow = { kind: "follow" } as const;
const fixedAt = (minutes: number) => ({ kind: "fixed", offsetMs: minutes * MINUTE }) as const;
const softAt = (minutes: number) => ({ kind: "soft", offsetMs: minutes * MINUTE }) as const;

const slot = (): ClockElement => ({ kind: "category", categoryIds: ["hits"], start: follow });
const named = (itemId: string, start: ClockElement["start"] = follow): ClockElement => ({
  kind: "item",
  itemId,
  start,
});
const news = (): ClockElement => ({ kind: "bulletin", feedId: "news", start: follow });
const ads = (breakTypeId: string, start: ClockElement["start"] = follow): ClockElement => ({
  kind: "break",
  breakTypeId,
  start,
});

const clock = (id: string, name: string, elements: ClockElement[], archived = false): Clock => ({
  id,
  name,
  archived,
  elements,
  updatedAt: "2026-12-09T08:00:00.000Z",
});

const type = (name: string, more: Partial<BreakType> = {}): BreakType => ({
  name,
  expectedMs: MINUTE,
  lengthMs: MINUTE,
  maxSpots: null,
  maxMs: null,
  positions: ["first", "second", "last"],
  opensWith: null,
  closesWith: null,
  adSourceId: null,
  archived: false,
  ...more,
});

/**
 * A station with a day clock (the news and three breaks an hour), a night that plays music only,
 * and a clock that is put away. Weekdays play the day clock around the clock, the weekend from
 * seven to seven.
 */
const DAY = clock("day", "Daytime", [
  named("signal", fixedAt(0)),
  news(),
  ads("top"),
  slot(),
  slot(),
  ads("mid"),
  slot(),
  ads("mid", fixedAt(40)),
  slot(),
  slot(),
  ads("mid", softAt(50)),
  slot(),
]);
const NIGHT = clock("night", "Night", [slot(), slot(), slot()]);
const OLD = clock("old", "Old breakfast", [ads("top"), slot()], true);

const STATION: Pick<
  Programme,
  "clocks" | "dayTemplates" | "week" | "breakTypes" | "adSources" | "items" | "feeds" | "categories" | "pools"
> = {
  clocks: [DAY, NIGHT, OLD],
  dayTemplates: [
    { id: "weekday", name: "Weekday", hours: Array.from({ length: 24 }, () => "day") },
    {
      id: "weekend",
      name: "Weekend",
      hours: Array.from({ length: 24 }, (_, hour) => (hour < 7 || hour >= 19 ? "night" : "day")),
    },
  ],
  week: ["weekday", "weekday", "weekday", "weekday", "weekday", "weekend", "weekend"],
  breakTypes: {
    top: type("After the news", {
      lengthMs: 64 * SECOND,
      maxSpots: 3,
      maxMs: 90 * SECOND,
      opensWith: { itemId: "open", title: "Ads open", lengthMs: 4 * SECOND, problem: null },
    }),
    mid: type("Mid-hour", { lengthMs: 2 * MINUTE, maxSpots: 4, maxMs: 2 * MINUTE, positions: ["first", "last"] }),
    net: type("Network", {
      adSourceId: "feed",
      closesWith: { itemId: "close", title: "Ads close", lengthMs: 0, problem: "no_audio" },
    }),
    late: type("Late night", { archived: true, positions: ["first", "middle"] }),
  },
  adSources: {
    feed: { name: "Network ads", format: "onair_spots" },
    spare: { name: "A spare feed", format: "a_format_to_come" },
  },
  items: {
    signal: { title: "Time signal", kind: "jingle", artists: [], lengthMs: 10 * SECOND, problem: null },
  },
  feeds: { news: { name: "News", kind: "news", lengthMs: 3 * MINUTE, archived: false } },
  categories: { hits: { name: "Hits" } },
  pools: { [poolKey(["hits"])]: { items: 15, typicalMs: 4 * MINUTE, kind: "song" } },
};

const rule = (more: Partial<CampaignRule> = {}): CampaignRule => ({
  id: "rule",
  stationId: "dune",
  playsPerDay: [2, 2, 2, 2, 2, 2, 2],
  hours: "1".repeat(168),
  breakTypeIds: null,
  position: "any",
  spread: "even",
  weeks: { kind: "all" },
  ...more,
});

const campaign = (name: string, rules: CampaignRule[], status: Campaign["status"] = "running"): Campaign => ({
  id: name,
  advertiserId: "client",
  name,
  reference: null,
  startsOn: "2026-12-01",
  endsOn: "2027-01-31",
  status,
  cancelledAt: null,
  separation: { advertiser: false, sector: false, voice: false },
  notes: null,
  spots: [],
  rules,
});

describe("where the breaks lie in a clock", () => {
  test("a break says what its start goes by: what stands before it, the minute, or the end of what is on air", () => {
    expect(clockBreaks(DAY, STATION)).toEqual([
      {
        place: 3,
        breakTypeId: "top",
        name: "After the news",
        offsetMs: 190 * SECOND,
        reserve: false,
        when: "After “News”",
      },
      {
        place: 6,
        breakTypeId: "mid",
        name: "Mid-hour",
        // The time signal, the news, the break with its tune and two songs of about four minutes.
        offsetMs: (190 + 64 + 480) * SECOND,
        reserve: false,
        when: "After the pick at place 5",
      },
      { place: 8, breakTypeId: "mid", name: "Mid-hour", offsetMs: 40 * MINUTE, reserve: false, when: "Fixed at 40:00" },
      {
        place: 11,
        breakTypeId: "mid",
        name: "Mid-hour",
        offsetMs: 50 * MINUTE,
        reserve: false,
        when: "Soft at 50:00: once what is on air then has ended",
      },
    ]);
  });

  test("a break that opens the hour, and one nothing gives a usual length: it has no place in the sketch", () => {
    const odd = clock("c", "Odd", [ads("top"), named("signal"), ads("gone"), ads("top")]);
    expect(clockBreaks(odd, STATION).map((one) => [one.name, one.offsetMs, one.when])).toEqual([
      ["After the news", 0, "At the top of the hour"],
      ["An ad break that is gone", null, "After “Time signal”"],
      ["After the news", 74 * SECOND, "After an ad break"],
    ]);
    // It is a break of the hour all the same: its spots give it its length.
    expect(clockSetups({ ...STATION, clocks: [odd] }, "en").withBreaks.map((one) => one.words)).toEqual([
      "3 ad breaks an hour",
    ]);
  });

  test("a break that a fixed start leaves no room for waits in reserve, and is not counted", () => {
    const full = clock("full", "Full", [
      ...Array.from({ length: 8 }, () => slot()),
      ads("mid"),
      named("signal", fixedAt(30)),
      ads("top"),
    ]);
    expect(clockBreaks(full, STATION).map((one) => [one.offsetMs, one.reserve, one.when])).toEqual([
      [null, true, "In reserve: it plays only when the hour runs short"],
      [30 * MINUTE + 10 * SECOND, false, "After “Time signal”"],
    ]);
    const week = breaksAWeek({ ...STATION, clocks: [full], dayTemplates: [], week: [] });
    expect(week.size).toBe(0);
    const { withBreaks } = clockSetups({ ...STATION, clocks: [full] }, "en");
    expect(withBreaks.map((one) => one.words)).toEqual(["1 ad break an hour"]);
  });
});

describe("breaks a day", () => {
  test("a week counts each clock's breaks for every hour a weekday plays it", () => {
    const week = breaksAWeek(STATION);
    expect(week.get("top")).toEqual([24, 24, 24, 24, 24, 12, 12]);
    expect(week.get("mid")).toEqual([72, 72, 72, 72, 72, 36, 36]);
    // No clock the week plays has these.
    expect(week.has("net")).toBe(false);
    expect(week.has("late")).toBe(false);
  });

  test("a weekday without a day, and a day that names a clock that is gone, have no breaks", () => {
    const week = breaksAWeek({
      ...STATION,
      dayTemplates: [
        { id: "odd", name: "Odd", hours: Array.from({ length: 24 }, (_, hour) => (hour < 2 ? "day" : "gone")) },
      ],
      week: ["odd", null, "gone", null, null, null, null],
    });
    expect(week.get("top")).toEqual([2, 0, 0, 0, 0, 0, 0]);
  });

  test("in words: one number when every day has as many, else the least and the most", () => {
    expect(perDayWords([24, 24, 24, 24, 24, 24, 24], "en")).toBe("24");
    expect(perDayWords([24, 24, 24, 24, 24, 12, 12], "en")).toBe("12 to 24");
    expect(perDayWords([3, 0, 0, 0, 0, 0, 0], "en")).toBe("0 to 3");
    expect(perDayWords([0, 0, 0, 0, 0, 0, 0], "en")).toBe("None");
    expect(perDayWords([], "en")).toBe("None");
  });
});

describe("the break types", () => {
  test("a row tells what a break may hold, its tunes, what a rule may ask for and how often it plays", () => {
    const rows = typeRows(STATION, null, "dune", "en");
    // The ones in use by name, then the ones put away.
    expect(rows.map((row) => row.name)).toEqual(["After the news", "Mid-hour", "Network", "Late night"]);
    expect(rows[0]).toEqual({
      id: "top",
      name: "After the news",
      archived: false,
      detail: null,
      mostSpots: "3",
      mostTime: "1:30",
      usual: "1:04",
      opens: { title: "Ads open", length: "0:04", problem: null },
      closes: null,
      places: ["Any", "First", "Second", "Last"],
      perDay: "12 to 24",
      aWeek: 144,
      campaigns: null,
      checks: [],
    });
    expect(rows[1]).toMatchObject({ mostSpots: "4", mostTime: "2:00", places: ["Any", "First", "Last"], aWeek: 432 });
  });

  test("a type another planner fills says so, one in no clock and one put away carry a badge", () => {
    const rows = typeRows(STATION, null, "dune", "en");
    expect(rows[2]).toMatchObject({
      name: "Network",
      detail: "Filled by Network ads",
      mostSpots: null,
      mostTime: null,
      closes: { title: "Ads close", length: "0:00", problem: "No audio" },
      perDay: "None",
      aWeek: 0,
      checks: [{ word: "In no clock", tone: "warning" }],
    });
    expect(rows[3]).toMatchObject({
      name: "Late night",
      archived: true,
      checks: [{ word: "Archived", tone: "neutral" }],
    });
    // A source that is gone is still said to fill it.
    const lost = typeRows({ ...STATION, adSources: {} }, null, "dune", "en");
    expect(lost[2]?.detail).toBe("Filled by a source that is gone");
  });

  test("a type that only a clock put away has, counts as in no clock; one the week still plays does not", () => {
    const onlyOld = { ...STATION, clocks: [NIGHT, OLD] };
    expect(typeRows(onlyOld, null, "dune", "en")[0]?.checks).toEqual([{ word: "In no clock", tone: "warning" }]);
    const stillPlayed = {
      ...onlyOld,
      dayTemplates: [{ id: "weekday", name: "Weekday", hours: Array.from({ length: 24 }, () => "old") }],
    };
    expect(typeRows(stillPlayed, null, "dune", "en")[0]).toMatchObject({ checks: [], perDay: "0 to 24", aWeek: 120 });
  });

  test("a place this page does not know yet is still a place", () => {
    expect(placesWords({ positions: ["first", "middle", "third"] }, "en")).toEqual(["Any", "First", "Another place"]);
    expect(placesWords({ positions: [] }, "en")).toEqual(["Any"]);
  });

  test("campaigns are counted for who sees what is booked: by the rules they have at this station", () => {
    const book = [
      campaign("names the top", [rule({ breakTypeIds: ["top"] })]),
      campaign("any break", [rule()]),
      campaign("names both", [rule({ breakTypeIds: ["top", "mid"] })]),
      campaign("names the network", [rule({ breakTypeIds: ["net"] })]),
      campaign("is over", [rule({ breakTypeIds: ["top"] })], "finished"),
      campaign("was cancelled", [rule()], "cancelled"),
      campaign("plays elsewhere", [rule({ stationId: "polder", breakTypeIds: ["top"] })]),
      campaign("asks nothing yet", []),
      campaign("is to come", [rule({ breakTypeIds: ["mid"] })], "planned"),
    ];
    const rows = typeRows(STATION, book, "dune", "en");
    // "Any ad break" is every break Tinbox plans: not one another planner fills, not one put away.
    expect(rows.map((row) => [row.name, row.campaigns])).toEqual([
      ["After the news", 3],
      ["Mid-hour", 3],
      ["Network", 1],
      ["Late night", 0],
    ]);
    expect(campaignsIn("top", { adSourceId: null, archived: false }, book, "polder")).toBe(1);
  });
});

describe("the clocks", () => {
  test("the clocks in use that have a break, each with its hour as a strip; the others by name", () => {
    const { withBreaks, without } = clockSetups(STATION, "en");
    // A clock that is put away and plays in no day is left out.
    expect(withBreaks.map((one) => [one.name, one.plays, one.words, one.breaks.length])).toEqual([
      ["Daytime", "144 hours a week", "4 ad breaks an hour", 4],
    ]);
    expect(without).toEqual(["Night"]);
    const spots = withBreaks[0]?.parts.filter((part) => part.type === "ads") ?? [];
    expect(spots.map((part) => Math.round(part.from * 3600))).toEqual([190, 734, 2400, 3000]);
  });

  test("a clock put away that the week still plays is listed", () => {
    const { withBreaks } = clockSetups(
      {
        ...STATION,
        week: ["old-day", null, null, null, null, null, null],
        dayTemplates: [{ id: "old-day", name: "Old day", hours: Array.from({ length: 24 }, () => "old") }],
      },
      "en",
    );
    expect(withBreaks.map((one) => [one.name, one.archived, one.plays])).toEqual([
      ["Daytime", false, "In no day"],
      ["Old breakfast", true, "24 hours a week"],
    ]);
  });

  test("the clocks without a break, in a sentence", () => {
    expect(withoutWords([], "en")).toBeNull();
    expect(withoutWords(["Night"], "en")).toBe("The clock Night has no ad break: its hours play without ads.");
    expect(withoutWords(["Night", "Sunday morning", "Mass"], "en")).toBe(
      "3 clocks have no ad break, so their hours play without ads: Night, Sunday morning and Mass.",
    );
  });
});

describe("where spots come from", () => {
  test("Tinbox's planner first, then the other planners by name, each with the types it fills", () => {
    expect(sourceRows(STATION, "en")).toEqual([
      {
        id: null,
        name: "Tinbox planner",
        how: "Places the campaigns by their airing plans",
        types: ["After the news", "Mid-hour"],
        fills: "Fills After the news and Mid-hour",
      },
      {
        id: "spare",
        name: "A spare feed",
        how: "Another planner: its file of the day",
        types: [],
        fills: "Fills no break type",
      },
      {
        id: "feed",
        name: "Network ads",
        how: "Another planner: its file of the day, as OnAir Spots writes it",
        types: ["Network"],
        fills: "Fills Network",
      },
    ]);
  });

  test("a station without break types still has its planner", () => {
    expect(sourceRows({ breakTypes: {}, adSources: {} }, "en")).toEqual([
      {
        id: null,
        name: "Tinbox planner",
        how: "Places the campaigns by their airing plans",
        types: [],
        fills: "Fills no break type",
      },
    ]);
  });
});

describe("the figures and what to look at", () => {
  test("the figures count the types in use, the breaks of a day and the clocks that have one", () => {
    expect(setupStats(STATION, "en")).toEqual({
      types: 3,
      putAway: 1,
      perDay: "48 to 96",
      aWeek: 576,
      clocksWith: 1,
      clocks: 2,
    });
    expect(setupStats({ ...STATION, clocks: [], breakTypes: {} }, "en")).toEqual({
      types: 0,
      putAway: 0,
      perDay: "None",
      aWeek: 0,
      clocksWith: 0,
      clocks: 0,
    });
  });

  test("a type nothing plays in and a tune that will not play are said; a type put away is left alone", () => {
    expect(setupNotes(STATION, null, "dune", "en")).toEqual([
      "No clock has the break type “Network”, so nothing plays in it.",
      "“Ads close” closes the break type “Network” but will not play: no audio is stored for it.",
    ]);
  });

  test("a type only in clocks no day plays, and one put away that the week still has", () => {
    const spare = clock("spare", "Spare", [ads("net"), ads("late"), slot()]);
    expect(setupNotes({ ...STATION, clocks: [DAY, spare] }, null, "dune", "en")).toEqual([
      "The break type “Network” is only in clocks that no day of the week plays.",
      "“Ads close” closes the break type “Network” but will not play: no audio is stored for it.",
    ]);
    const played = {
      ...STATION,
      clocks: [DAY, spare],
      week: ["weekday", "weekday", "weekday", "weekday", "weekday", "weekend", "spare-day"],
      dayTemplates: [
        ...STATION.dayTemplates,
        {
          id: "spare-day",
          name: "Spare day",
          hours: Array.from({ length: 24 }, (_, hour) => (hour === 9 ? "spare" : null)),
        },
      ],
    };
    expect(setupNotes(played, null, "dune", "en")).toEqual([
      "The break type “Late night” is archived, but the week still has 1 ad break of it: no campaign is planned there.",
      "“Ads close” closes the break type “Network” but will not play: no audio is stored for it.",
    ]);
  });

  test("an opening tune that will not play is said like a closing one", () => {
    const broken = {
      ...STATION,
      breakTypes: {
        top: type("After the news", {
          opensWith: { itemId: "open", title: "Ads open", lengthMs: 4 * SECOND, problem: "bad_file" },
        }),
      },
    };
    expect(setupNotes(broken, null, "dune", "en")).toEqual([
      "“Ads open” opens the break type “After the news” but will not play: its file cannot be played.",
    ]);
  });

  test("who sees what is booked is told of campaigns that ask for a break Tinbox does not plan", () => {
    const book = [
      campaign("names the network", [rule({ breakTypeIds: ["net"] })]),
      campaign("names it too", [rule({ breakTypeIds: ["net", "top"] })]),
      campaign("names the old one", [rule({ breakTypeIds: ["late"] })]),
      campaign("any break", [rule()]),
    ];
    expect(setupNotes(STATION, book, "dune", "en")).toEqual([
      "1 campaign asks for the break type “Late night”, which is archived: Tinbox plans nothing there.",
      "No clock has the break type “Network”, so nothing plays in it.",
      "“Ads close” closes the break type “Network” but will not play: no audio is stored for it.",
      "2 campaigns ask for the break type “Network”, which Network ads fills: Tinbox plans nothing there.",
    ]);
  });
});
