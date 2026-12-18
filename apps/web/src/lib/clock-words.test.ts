import { describe, expect, test } from "bun:test";
import { poolKey } from "@tinbox/scheduler";
import type { Clock, ClockElement, Programme } from "../api/programme.ts";
import {
  ALWAYS,
  chosenClock,
  clockNotes,
  clockParts,
  clockRows,
  clockStats,
  fillsWords,
  hoursAWeek,
  hoursWithoutClock,
  minutesWords,
  pastTheHour,
  playsWords,
  rowLengthWords,
  ruleRows,
  runWords,
  runsOf,
  specialDayRows,
  templateUseWords,
  templateWords,
  weekDays,
  weekTable,
  weekdaysWords,
  type Names,
} from "./clock-words.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const follow = { kind: "follow" } as const;
const fixedAt = (minutes: number) => ({ kind: "fixed", offsetMs: minutes * MINUTE }) as const;
const softAt = (minutes: number) => ({ kind: "soft", offsetMs: minutes * MINUTE }) as const;

const slot = (categoryIds: string[] = ["hits"], start: ClockElement["start"] = follow): ClockElement => ({
  kind: "category",
  categoryIds,
  start,
});
const named = (itemId: string, start: ClockElement["start"] = follow): ClockElement => ({
  kind: "item",
  itemId,
  start,
});
const news = (start: ClockElement["start"] = follow): ClockElement => ({ kind: "bulletin", feedId: "news", start });
const ads = (start: ClockElement["start"] = follow): ClockElement => ({ kind: "break", breakTypeId: "ads", start });

const NAMES: Names = {
  items: {
    signal: { title: "Time signal", kind: "jingle", artists: [], lengthMs: 10 * SECOND, problem: null },
    ident: { title: "Station ident", kind: "jingle", artists: [], lengthMs: 5 * SECOND, problem: null },
    bed: { title: "Weather bed", kind: "jingle", artists: [], lengthMs: null, problem: "no_audio" },
    anthem: { title: "Harbour Wall", kind: "song", artists: ["The Tidelines"], lengthMs: 4 * MINUTE, problem: null },
  },
  feeds: {
    news: { name: "News", kind: "news", lengthMs: 3 * MINUTE, archived: false },
    old: { name: "Traffic", kind: "other", lengthMs: MINUTE, archived: true },
    still: { name: "Weather", kind: "weather", lengthMs: 0, archived: false },
  },
  breakTypes: { ads: { name: "After the news", lengthMs: 2 * MINUTE, archived: false } },
  categories: {
    hits: { name: "Hits" },
    gold: { name: "Gold" },
    empty: { name: "Still to fill" },
    ids: { name: "Sweepers" },
  },
  pools: {
    [poolKey(["hits"])]: { items: 15, typicalMs: 4 * MINUTE, kind: "song" },
    [poolKey(["hits", "gold"])]: { items: 24, typicalMs: 3 * MINUTE + 30 * SECOND, kind: "song" },
    [poolKey(["empty"])]: { items: 0, typicalMs: null, kind: null },
    [poolKey(["ids"])]: { items: 1, typicalMs: 8 * SECOND, kind: "jingle" },
  },
};

const clock = (elements: ClockElement[], more: Partial<Clock> = {}): Clock => ({
  id: "clk",
  name: "Daytime",
  archived: false,
  elements,
  updatedAt: "2026-12-09T08:00:00.000Z",
  ...more,
});

const starts = (elements: ClockElement[]): (string | null)[] =>
  clockRows(clock(elements), NAMES).map((row) => (row.offsetMs === null ? null : pastTheHour(row.offsetMs)));

describe("a clock laid out in the hour", () => {
  test("places follow each other; a slot takes the usual length of what it picks from", () => {
    const rows = clockRows(clock([named("signal", fixedAt(0)), news(), ads(), slot(), slot(["gold", "hits"])]), NAMES);
    expect(rows.map((row) => [row.place, row.title, row.offsetMs === null ? null : pastTheHour(row.offsetMs)])).toEqual(
      [
        [1, "Time signal", "00:00"],
        [2, "News", "00:10"],
        [3, "After the news", "03:10"],
        [4, "Pick from Hits", "05:10"],
        [5, "Pick from Gold or Hits", "09:10"],
      ],
    );
    expect(rows.map((row) => rowLengthWords(row))).toEqual(["0:10", "3:00", "2:00", "~4:00", "~3:30"]);
    expect(rows.map((row) => row.exact)).toEqual([true, false, false, false, false]);
  });

  test("what a place sounds like and the line under its title", () => {
    const rows = clockRows(
      clock([named("signal"), named("anthem"), news(), ads(), slot(), slot(["ids"]), slot(["empty"])]),
      NAMES,
    );
    expect(rows.map((row) => [row.content, row.detail])).toEqual([
      ["jingle", null],
      ["song", "The Tidelines"],
      ["news", "The newest bulletin, with its jingles"],
      ["spot", "Ad break, as long as it usually is"],
      ["song", "15 songs to pick from"],
      ["jingle", "1 jingle to pick from"],
      ["song", "Nothing to pick from"],
    ]);
  });

  test("a fixed start takes over: what has not started by then waits in reserve, and a named item is cut", () => {
    // Fifteen slots of four minutes would take an hour; the ident at the half hour takes over after seven and a half.
    const rows = clockRows(
      clock([
        ...Array.from({ length: 9 }, () => slot()),
        named("ident", fixedAt(30)),
        slot(),
        named("anthem"),
        named("signal", fixedAt(36)),
      ]),
      NAMES,
    );
    expect(rows.map((row) => (row.offsetMs === null ? null : pastTheHour(row.offsetMs)))).toEqual([
      "00:00",
      "04:00",
      "08:00",
      "12:00",
      "16:00",
      "20:00",
      "24:00",
      "28:00",
      null,
      "30:00",
      "30:05",
      "34:05",
      "36:00",
    ]);
    expect(rows[8]).toMatchObject({ reserve: true, idle: false, checks: [{ word: "Reserve", tone: "neutral" }] });
    // The slot before the fixed start is on air for two of its four minutes: its pick will be chosen to fit, so no badge.
    expect(rows[7]).toMatchObject({ airMs: 2 * MINUTE, checks: [] });
    expect(rows[9]?.checks).toEqual([{ word: "Fixed at 30:00", tone: "neutral" }]);
    // What the clock names is cut as it is.
    expect(rows[11]).toMatchObject({ airMs: 115 * SECOND, checks: [{ word: "Cut by 2:05", tone: "neutral" }] });
  });

  test("a soft start waits for what is on air, and starts early when everything before it has played", () => {
    expect(starts([slot(), slot(), named("ident", softAt(6)), slot()])).toEqual(["00:00", "04:00", "08:00", "08:05"]);
    expect(starts([slot(), named("ident", softAt(30)), slot()])).toEqual(["00:00", "04:00", "04:05"]);
    // Past its time nothing more of what stands before it starts.
    expect(starts([slot(), slot(), slot(), named("ident", softAt(6)), slot()])).toEqual([
      "00:00",
      "04:00",
      null,
      "08:00",
      "08:05",
    ]);
    const rows = clockRows(clock([slot(), named("ident", softAt(6))]), NAMES);
    expect(rows[1]).toMatchObject({ exact: false, checks: [{ word: "Soft at 06:00", tone: "neutral" }] });
  });

  test("a place with nothing to play stands aside and says why", () => {
    const rows = clockRows(
      clock([
        named("bed", fixedAt(0)),
        named("gone"),
        slot(["empty"]),
        { kind: "bulletin", feedId: "still", start: follow },
        slot(),
      ]),
      NAMES,
    );
    expect(rows.map((row) => [row.idle, row.offsetMs, row.checks.map((check) => check.word)])).toEqual([
      [true, null, ["No audio", "Fixed at 00:00"]],
      [true, null, ["Item gone"]],
      [true, null, ["Nothing to pick"]],
      [true, null, ["No length"]],
      [false, 0, []],
    ]);
    expect(rows[1]?.title).toBe("An item that is no longer in the library");
    expect(rows.every((row) => !row.reserve)).toBe(true);
  });

  test("a feed or a break type that is put away says so, and one that is gone has a name to go by", () => {
    const rows = clockRows(
      clock([
        { kind: "bulletin", feedId: "old", start: follow },
        { kind: "bulletin", feedId: "nobody", start: follow },
        { kind: "break", breakTypeId: "nobody", start: follow },
        slot(["nobody"]),
      ]),
      NAMES,
    );
    expect(rows.map((row) => [row.title, row.checks.map((check) => check.word)])).toEqual([
      ["Traffic", ["Archived"]],
      ["A feed that is gone", ["No length"]],
      ["A break type that is gone", ["No length"]],
      ["Pick from a category that is gone", ["Nothing to pick"]],
    ]);
  });

  test("the strip shows what goes on air, each part as long as it is on air", () => {
    const rows = clockRows(clock([named("signal", fixedAt(0)), news(), slot(), named("ident", fixedAt(5))]), NAMES);
    expect(clockParts(rows)).toEqual([
      { from: 0, to: 10 / 3600, type: "jingles" },
      { from: 10 / 3600, to: 190 / 3600, type: "news" },
      { from: 190 / 3600, to: 300 / 3600, type: "music" },
      { from: 300 / 3600, to: 305 / 3600, type: "jingles" },
    ]);
  });
});

describe("a clock's figures and what to look at", () => {
  test("music, breaks and bulletins by what goes on air, and what stays open", () => {
    const elements = [named("signal", fixedAt(0)), news(), ads(), ...Array.from({ length: 12 }, () => slot())];
    const rows = clockRows(clock(elements), NAMES);
    const stats = clockStats(rows, clock(elements));
    expect(stats).toEqual({
      filledMs: 53 * MINUTE + 10 * SECOND,
      openMs: 6 * MINUTE + 50 * SECOND,
      music: { ms: 48 * MINUTE, count: 12 },
      breaks: { ms: 2 * MINUTE, count: 1 },
      bulletins: { ms: 3 * MINUTE, count: 1 },
      airing: 15,
      reserve: 0,
    });
    expect(fillsWords(stats)).toBe("about 6:50 open");
    expect(clockNotes(clock(elements), rows, NAMES)).toEqual([
      "The places end about 6:50 before the hour does, at 53:10.",
    ]);
  });

  test("a clock that lists more than fits fills the hour, and the rest waits in reserve", () => {
    const elements = Array.from({ length: 20 }, () => slot());
    const rows = clockRows(clock(elements), NAMES);
    const stats = clockStats(rows, clock(elements));
    expect(stats).toMatchObject({ filledMs: 60 * MINUTE, openMs: 0, airing: 15, reserve: 5 });
    expect(fillsWords(stats)).toBe("the whole hour");
    expect(clockNotes(clock(elements), rows, NAMES)).toEqual([]);
  });

  test("an hour is an hour: what the last place has left when it ends is not counted", () => {
    const elements = [news(), ...Array.from({ length: 15 }, () => slot())];
    const rows = clockRows(clock(elements), NAMES);
    const stats = clockStats(rows, clock(elements));
    // The fifteenth song starts at 59:00 and would play until 63:00.
    expect(stats).toMatchObject({ filledMs: 60 * MINUTE, openMs: 0, airing: 16, reserve: 0 });
    expect(stats.music).toEqual({ ms: 57 * MINUTE, count: 15 });
    expect(fillsWords(stats)).toBe("the whole hour");
    expect(clockParts(rows).at(-1)).toEqual({ from: 59 / 60, to: 63 / 60, type: "music" });
  });

  test("time that nothing is listed for, before a fixed start", () => {
    const elements = [slot(), slot(), named("ident", fixedAt(30)), ...Array.from({ length: 8 }, () => slot())];
    const rows = clockRows(clock(elements), NAMES);
    expect(clockNotes(clock(elements), rows, NAMES)).toEqual([
      "About 22:00 is open before “Station ident” at 30:00: nothing is listed to play there.",
    ]);
  });

  test("a hole of a few seconds is the difference between a usual song and a real one: not said", () => {
    const elements = [
      named("signal"),
      news(),
      ...Array.from({ length: 14 }, () => slot()),
      named("ident"),
      slot(["ids"]),
      named("ident"),
      slot(["ids"]),
    ];
    const rows = clockRows(clock(elements), NAMES);
    // 0:10 + 3:00 + 56:00 + twice 0:05 + 0:08 = 59:36.
    expect(clockStats(rows, clock(elements)).openMs).toBe(24 * SECOND);
    expect(clockNotes(clock(elements), rows, NAMES)).toEqual([]);
  });

  test("places that play nothing are named, each with why", () => {
    const elements = [
      named("bed", fixedAt(0)),
      named("gone"),
      slot(["empty"]),
      { kind: "bulletin", feedId: "still", start: follow } as const,
      ...Array.from({ length: 15 }, () => slot()),
    ];
    const rows = clockRows(clock(elements), NAMES);
    expect(clockNotes(clock(elements), rows, NAMES)).toEqual([
      "“Weather bed” at place 1 will not play: no audio is stored for it.",
      "An item that is gone at place 2 will not play: it is no longer in the library.",
      "Place 3 picks from Still to fill, where nothing can be planned: no item there has audio that plays.",
      "“Weather” at place 4 has no length, so it takes no time in the hour.",
    ]);
  });

  test("an empty clock, and one of which nothing can play", () => {
    expect(clockNotes(clock([]), [], NAMES)).toEqual(["This clock has no places yet, so an hour with it stays empty."]);
    const elements = [slot(["empty"])];
    expect(clockNotes(clock(elements), clockRows(clock(elements), NAMES), NAMES)).toEqual([
      "Place 1 picks from Still to fill, where nothing can be planned: no item there has audio that plays.",
      "Nothing in this clock goes on air as things are.",
    ]);
  });

  test("which clock shows: the one asked for, else the first in use", () => {
    const clocks = [clock([], { id: "a", archived: true }), clock([], { id: "b" }), clock([], { id: "c" })];
    expect(chosenClock(clocks, "c")?.id).toBe("c");
    expect(chosenClock(clocks, "a")?.id).toBe("a");
    expect(chosenClock(clocks, undefined)?.id).toBe("b");
    expect(chosenClock(clocks, "nonsense")?.id).toBe("b");
    expect(chosenClock([clock([], { id: "a", archived: true })], undefined)?.id).toBe("a");
    expect(chosenClock([], "a")).toBeNull();
  });
});

const day = (id: string, name: string, at: (hour: number) => string | null) => ({
  id,
  name,
  hours: Array.from({ length: 24 }, (_, hour) => at(hour)),
});

const WEEK: Pick<Programme, "dayTemplates" | "week" | "specialDays"> = {
  dayTemplates: [
    day("weekday", "Weekday", (hour) => (hour < 6 ? "night" : "day")),
    day("weekend", "Weekend", (hour) => (hour < 7 ? "night" : hour < 19 ? "flow" : hour === 23 ? null : "night")),
    day("holiday", "Holiday", () => "flow"),
    day("spare", "Spare", () => "gone"),
  ],
  week: ["weekday", "weekday", "weekday", "weekday", "weekday", "weekend", "weekend"],
  specialDays: [
    { day: "2026-12-25", templateId: "holiday" },
    { day: "2027-01-01", templateId: "holiday" },
    { day: "2027-04-05", templateId: "missing" },
  ],
};

describe("the week", () => {
  test("a day's hours as runs of one clock", () => {
    expect(runsOf(["a", "a", "b", null, null, "a"])).toEqual([
      { from: 0, to: 2, clockId: "a" },
      { from: 2, to: 3, clockId: "b" },
      { from: 3, to: 5, clockId: null },
      { from: 5, to: 6, clockId: "a" },
    ]);
    expect(runsOf([])).toEqual([]);
    expect(runWords({ from: 0, to: 6 })).toBe("00 to 06");
    expect(runWords({ from: 19, to: 24 })).toBe("19 to 24");
    expect(runWords({ from: 14, to: 15 })).toBe("14");
  });

  test("how many hours of the week a clock plays, and where a clock stands that plays none", () => {
    expect(hoursAWeek("day", WEEK)).toBe(5 * 18);
    expect(hoursAWeek("night", WEEK)).toBe(5 * 6 + 2 * 11);
    expect(hoursAWeek("flow", WEEK)).toBe(2 * 12);
    expect(playsWords("day", WEEK)).toBe("90 hours a week");
    expect(playsWords("gone", WEEK)).toBe("Not in the week");
    expect(playsWords("nowhere", WEEK)).toBe("In no day");
    expect(
      playsWords("one", {
        dayTemplates: [day("d", "D", (hour) => (hour === 0 ? "one" : null))],
        week: ["d", null, null, null, null, null, null],
      }),
    ).toBe("1 hour a week");
  });

  test("Monday to Sunday with their day and its runs; a weekday without a day has none", () => {
    const days = weekDays({ ...WEEK, week: ["weekday", null, "missing", "weekday", "weekday", "weekend", "weekend"] });
    expect(days.map((one) => [one.short, one.template?.name ?? null, one.runs.length])).toEqual([
      ["Mon", "Weekday", 2],
      ["Tue", null, 0],
      ["Wed", null, 0],
      ["Thu", "Weekday", 2],
      ["Fri", "Weekday", 2],
      ["Sat", "Weekend", 4],
      ["Sun", "Weekend", 4],
    ]);
  });

  test("the timetable: each run is a cell where it starts, as many hours high as it lasts", () => {
    const table = weekTable(
      weekDays({ ...WEEK, week: ["weekday", null, "weekday", "weekday", "weekday", "weekend", "weekend"] }),
    );
    expect(table).toHaveLength(24);
    expect(table[0]?.cells.map((cell) => [cell.weekday, cell.run?.clockId ?? null, cell.hours])).toEqual([
      [0, "night", 6],
      [1, null, 24],
      [2, "night", 6],
      [3, "night", 6],
      [4, "night", 6],
      [5, "night", 7],
      [6, "night", 7],
    ]);
    expect(table[6]?.cells.map((cell) => [cell.weekday, cell.run?.clockId, cell.hours])).toEqual([
      [0, "day", 18],
      [2, "day", 18],
      [3, "day", 18],
      [4, "day", 18],
    ]);
    expect(table[7]?.cells.map((cell) => [cell.weekday, cell.run?.clockId, cell.hours])).toEqual([
      [5, "flow", 12],
      [6, "flow", 12],
    ]);
    // An hour without a clock is a run of its own, so the cell is there and says so.
    expect(table[23]?.cells.map((cell) => [cell.weekday, cell.run?.clockId, cell.hours])).toEqual([
      [5, null, 1],
      [6, null, 1],
    ]);
    // Every weekday's cells cover the whole day.
    for (let weekday = 0; weekday < 7; weekday++) {
      const hours = table.flatMap((row) =>
        row.cells.filter((cell) => cell.weekday === weekday).map((cell) => cell.hours),
      );
      expect(hours.reduce((sum, value) => sum + value, 0)).toBe(24);
    }
  });

  test("weekdays as people say them", () => {
    expect(weekdaysWords([0, 1, 2, 3, 4])).toBe("Monday to Friday");
    expect(weekdaysWords([5, 6])).toBe("Saturday and Sunday");
    expect(weekdaysWords([0, 2, 4])).toBe("Monday, Wednesday and Friday");
    expect(weekdaysWords([6, 0, 1, 2, 3, 4, 5])).toBe("Every day");
    expect(weekdaysWords([3])).toBe("Thursday");
    expect(weekdaysWords([4, 5, 6, 0])).toBe("Monday, Friday, Saturday and Sunday");
    expect(weekdaysWords([])).toBe("");
  });

  test("when a day template plays, and its hours in a line", () => {
    expect(templateUseWords("weekday", WEEK)).toBe("Monday to Friday");
    expect(templateUseWords("weekend", WEEK)).toBe("Saturday and Sunday");
    expect(templateUseWords("holiday", WEEK)).toBe("2 special days");
    expect(templateUseWords("spare", WEEK)).toBe("Not in use");
    expect(templateUseWords("weekday", { ...WEEK, specialDays: [{ day: "2026-12-25", templateId: "weekday" }] })).toBe(
      "Monday to Friday, and 1 special day",
    );
    const clocks = [
      { id: "night", name: "Night" },
      { id: "day", name: "Daytime" },
      { id: "flow", name: "Weekend flow" },
    ];
    expect(templateWords(WEEK.dayTemplates[0] ?? { hours: [] }, clocks)).toBe("Night 00 to 06 · Daytime 06 to 24");
    expect(templateWords(WEEK.dayTemplates[1] ?? { hours: [] }, clocks)).toBe(
      "Night 00 to 07 · Weekend flow 07 to 19 · Night 19 to 23 · No clock 23",
    );
    expect(templateWords(WEEK.dayTemplates[3] ?? { hours: [] }, clocks)).toBe("A clock that is gone 00 to 24");
  });

  test("the special days to come, and the hours of the week nothing is set for", () => {
    expect(specialDayRows(WEEK)).toEqual([
      { day: "2026-12-25", words: "Fri 25 Dec 2026", template: "Holiday" },
      { day: "2027-01-01", words: "Fri 1 Jan 2027", template: "Holiday" },
      { day: "2027-04-05", words: "Mon 5 Apr 2027", template: "A day that is gone" },
    ]);
    expect(hoursWithoutClock(WEEK)).toBe(2);
    expect(hoursWithoutClock({ ...WEEK, week: ["weekday", null, null, null, null, null, null] })).toBe(6 * 24);
  });
});

describe("the rules of the rotation", () => {
  test("a separation in the words people use", () => {
    expect(minutesWords(60)).toBe("1 hour");
    expect(minutesWords(120)).toBe("2 hours");
    expect(minutesWords(90)).toBe("90 minutes");
    expect(minutesWords(1)).toBe("1 minute");
    expect(minutesWords(45)).toBe("45 minutes");
  });

  test("each rule with what is set and what that does", () => {
    const rows = ruleRows({
      artistSeparationMin: 60,
      titleSeparationMin: 120,
      rotationSpreadPct: 10,
      enforceDayParts: true,
    });
    expect(rows.map((row) => [row.name, row.value, row.on])).toEqual([
      ["Same artist", "1 hour apart", true],
      ["Same title", "2 hours apart", true],
      ["Day parts", "Kept", true],
      ["Rotation", "Among the first 10 %", true],
    ]);
    expect(rows[0]?.means).toBe("Two songs that share an artist start at least 1 hour apart.");
    expect(rows[3]?.means).toContain("one of the 10 %");
  });

  test("rules that are off say what that lets through", () => {
    const rows = ruleRows({
      artistSeparationMin: 0,
      titleSeparationMin: 0,
      rotationSpreadPct: 0,
      enforceDayParts: false,
    });
    expect(rows.map((row) => [row.value, row.on])).toEqual([
      ["Off", false],
      ["Off", false],
      ["Not looked at", false],
      ["Longest rested first", true],
    ]);
    expect(rows[0]?.means).toBe("Songs of the same artist may follow each other.");
    expect(rows[3]?.means).toContain("has rested longest");
    expect(ALWAYS.length).toBeGreaterThan(0);
  });
});
