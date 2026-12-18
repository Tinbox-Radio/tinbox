import { describe, expect, test } from "bun:test";
import type { ScheduleEntry, ScheduleHour, Why } from "../api/schedule.ts";
import {
  chosenHour,
  clockWords,
  dayAsked,
  dayFrom,
  daySummary,
  dayWords,
  filledWords,
  hourInAddress,
  hourNotes,
  hourParts,
  hourSpanWords,
  hourStanding,
  hourStats,
  keyedHours,
  longDayWords,
  nearWords,
  planRows,
  todayAt,
  type Names,
} from "./schedule-words.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** 8 December 2026 in Brussels: one hour ahead of UTC. */
const at = (time: string): string => `2026-12-08T${time}.000Z`;
const ms = (time: string): number => Date.parse(at(time));

const names: Names = {
  items: {
    item_signal: { title: "Time signal", kind: "jingle", artists: [], categoryIds: [] },
    item_ident: { title: "Station ident", kind: "jingle", artists: [], categoryIds: [] },
    item_tide: { title: "Low Tide", kind: "song", artists: ["The Breakwaters"], categoryIds: ["cat_gold", "cat_hits"] },
    item_wall: {
      title: "Harbour Wall",
      kind: "song",
      artists: ["The Tidelines", "Mila Verstraete"],
      categoryIds: ["cat_hits"],
    },
    item_kites: { title: "Glass Kites", kind: "song", artists: ["Juno Vale"], categoryIds: ["cat_gold"] },
    item_promo: { title: "Summer party", kind: "promo", artists: [], categoryIds: ["cat_promos"] },
  },
  clocks: { clock_day: { name: "Daytime" } },
  feeds: { feed_news: { name: "News", kind: "news" }, feed_weather: { name: "Weather", kind: "weather" } },
  breakTypes: { break_news: { name: "After the news" } },
  categories: { cat_hits: { name: "Hits" }, cat_gold: { name: "Gold" }, cat_promos: { name: "Promos" } },
  problems: {},
};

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

let made = 0;
const entry = (over: Partial<ScheduleEntry> = {}): ScheduleEntry => {
  made += 1;
  return {
    id: `entry_${made}`,
    position: made,
    element: made,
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
  };
};

const hour = (over: Partial<ScheduleHour> = {}): ScheduleHour => ({
  id: "hour_14",
  startsAt: at("13:00:00"),
  day: "2026-12-08",
  hour: 14,
  clockId: "clock_day",
  revision: 1,
  endsWith: "cut",
  carryInMs: 0,
  carryOutMs: 0,
  warnings: [],
  generatedAt: "2026-12-07T22:10:00.000Z",
  entries: [],
  ...over,
});

const signal = (over: Partial<ScheduleEntry> = {}): ScheduleEntry =>
  entry({
    origin: "fixed",
    itemId: "item_signal",
    categoryIds: null,
    start: { kind: "fixed", offsetMs: 0 },
    offsetMs: 0,
    durationMs: 5 * SECOND,
    why: null,
    ...over,
  });
const news = (over: Partial<ScheduleEntry> = {}): ScheduleEntry =>
  entry({
    kind: "bulletin",
    origin: "fixed",
    itemId: null,
    feedId: "feed_news",
    categoryIds: null,
    offsetMs: 5 * SECOND,
    durationMs: 3 * MINUTE,
    why: null,
    ...over,
  });
const adBreak = (over: Partial<ScheduleEntry> = {}): ScheduleEntry =>
  entry({
    kind: "break",
    origin: "fixed",
    itemId: null,
    breakTypeId: "break_news",
    categoryIds: null,
    offsetMs: 3 * MINUTE + 5 * SECOND,
    durationMs: 48 * SECOND,
    why: null,
    ...over,
  });

/** The top of an hour as a programmer reads it: signal, news, break, a song, then a song the ident cuts, the ident, and a song in reserve. */
const planned = (): ScheduleHour =>
  hour({
    entries: [
      signal(),
      news(),
      adBreak(),
      entry({ offsetMs: 3 * MINUTE + 53 * SECOND, durationMs: 4 * MINUTE }),
      entry({
        itemId: "item_wall",
        offsetMs: 7 * MINUTE + 53 * SECOND,
        durationMs: 4 * MINUTE + 14 * SECOND,
        why: picked({ broken: ["artist_separation"] }),
      }),
      entry({
        origin: "fixed",
        itemId: "item_ident",
        categoryIds: null,
        start: { kind: "fixed", offsetMs: 10 * MINUTE },
        offsetMs: 10 * MINUTE,
        durationMs: 5 * SECOND,
        why: null,
      }),
      entry({ itemId: "item_kites", categoryIds: ["cat_hits", "cat_gold"], offsetMs: null, reserve: true }),
    ],
  });

/** A long item that takes the hour to its end, so that nothing is open. */
const filler = (): ScheduleEntry =>
  entry({ itemId: "item_promo", categoryIds: ["cat_promos"], offsetMs: 12 * MINUTE, durationMs: 48 * MINUTE });

/** The category and the badges of an hour's only entry. */
const category = (over: Partial<ScheduleEntry>): string | null =>
  planRows(hour({ entries: [entry(over)] }), names)[0]?.category ?? null;
const checks = (over: Partial<ScheduleEntry>): string[] =>
  (planRows(hour({ entries: [entry(over)] }), names)[0]?.checks ?? []).map((check) => check.word);

describe("days", () => {
  test("today is the station's date, whatever the date is elsewhere", () => {
    // Half past eleven at night in UTC is half past midnight the next day in Brussels.
    const late = new Date("2026-12-08T23:30:00Z");
    expect(todayAt(late, ZONE)).toBe("2026-12-09");
    expect(todayAt(late, "America/New_York")).toBe("2026-12-08");
    // A zone this browser does not know reads as UTC, like every clock of the app.
    expect(todayAt(late, "Mars/Olympus")).toBe("2026-12-08");
  });

  test("the day an address asks for is used when it is a real date", () => {
    expect(dayAsked("2026-12-24", "2026-12-08")).toBe("2026-12-24");
    expect(dayAsked(undefined, "2026-12-08")).toBe("2026-12-08");
    for (const odd of ["", "tomorrow", "2026-02-30", "2026-13-01", "20261208", "2026-12-08T10:00"]) {
      expect(dayAsked(odd, "2026-12-08")).toBe("2026-12-08");
    }
  });

  test("a day on or back crosses months and years, and stays put where the calendar ends", () => {
    expect(dayFrom("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayFrom("2027-03-01", -1)).toBe("2027-02-28");
    expect(dayFrom("9999-12-31", 1)).toBe("9999-12-31");
  });

  test("a day is said with its weekday, short as a heading and in full beside an hour", () => {
    expect(dayWords("2026-12-08")).toBe("Tue 8 Dec 2026");
    expect(longDayWords("2026-12-08")).toBe("Tuesday 8 December");
    expect(dayWords("2027-01-01")).toBe("Fri 1 Jan 2027");
  });

  test("only the days around today get a word of their own", () => {
    expect(nearWords("2026-12-08", "2026-12-08")).toBe("Today");
    expect(nearWords("2026-12-09", "2026-12-08")).toBe("Tomorrow");
    expect(nearWords("2026-12-07", "2026-12-08")).toBe("Yesterday");
    expect(nearWords("2026-12-10", "2026-12-08")).toBeNull();
  });
});

describe("the hours of a day", () => {
  const day = [13, 14, 15].map((number) =>
    hour({ id: `hour_${number}`, hour: number, startsAt: at(`${number - 1}:00:00`) }),
  );

  test("an hour is named by its number on the station's clock, and the second 02:00 of an autumn night by 2b", () => {
    expect(keyedHours(day).map(({ key }) => key)).toEqual(["13", "14", "15"]);
    const autumn = [1, 2, 2, 3].map((number, index) => hour({ id: `hour_${index}`, hour: number }));
    expect(keyedHours(autumn).map(({ key }) => key)).toEqual(["1", "2", "2b", "3"]);
  });

  test("the address carries an hour as a number where it is one", () => {
    expect(hourInAddress("14")).toBe(14);
    expect(hourInAddress("0")).toBe(0);
    expect(hourInAddress("2b")).toBe("2b");
  });

  test("an hour has been, runs or is to come", () => {
    const [, two] = day;
    if (two === undefined) throw new Error("no hour");
    expect(hourStanding(two, ms("12:59:59"))).toBe("ahead");
    expect(hourStanding(two, ms("13:00:00"))).toBe("on_air");
    expect(hourStanding(two, ms("13:59:59"))).toBe("on_air");
    expect(hourStanding(two, ms("14:00:00"))).toBe("over");
  });

  test("the hour asked for opens; without one, the hour that runs, else the next, else the first", () => {
    const keyed = keyedHours(day);
    expect(chosenHour(keyed, "15", ms("13:20:00"))?.hour.id).toBe("hour_15");
    expect(chosenHour(keyed, undefined, ms("13:20:00"))?.hour.id).toBe("hour_14");
    // An hour the day does not have is not asked for.
    expect(chosenHour(keyed, "22", ms("13:20:00"))?.hour.id).toBe("hour_14");
    // Before the day's first planned hour: the first to come. After its last: the first of the day.
    expect(chosenHour(keyed, undefined, ms("09:00:00"))?.hour.id).toBe("hour_13");
    expect(chosenHour(keyed, undefined, ms("20:00:00"))?.hour.id).toBe("hour_13");
    // The hour between two planned ones that has none: the next one to come.
    const gap = keyedHours([day[0], day[2]].flatMap((one) => (one === undefined ? [] : [one])));
    expect(chosenHour(gap, undefined, ms("13:20:00"))?.hour.id).toBe("hour_15");
    expect(chosenHour([], undefined, ms("13:20:00"))).toBeNull();
  });

  test("an hour is a span on the station's clock, and its clock is said by name", () => {
    expect(hourSpanWords(hour(), ZONE)).toBe("14:00–15:00");
    expect(hourSpanWords(hour({ startsAt: at("22:00:00") }), ZONE)).toBe("23:00–00:00");
    expect(clockWords(hour(), names)).toBe("Daytime");
    expect(clockWords(hour({ clockId: null }), names)).toBeNull();
    expect(clockWords(hour({ clockId: "clock_gone" }), names)).toBeNull();
  });
});

describe("the rows of an hour", () => {
  test("every entry says when it starts, what it is and what to know about it", () => {
    const rows = planRows(planned(), names);
    expect(rows.map((row) => [row.title, row.artists, row.category])).toEqual([
      ["Time signal", null, "Jingle"],
      ["News", null, "News"],
      ["After the news", null, "Ads"],
      ["Low Tide", "The Breakwaters", "Hits"],
      ["Harbour Wall", "The Tidelines, Mila Verstraete", "Hits"],
      ["Station ident", null, "Jingle"],
      ["Glass Kites", "Juno Vale", "Gold"],
    ]);
    expect(rows.map((row) => row.content)).toEqual(["jingle", "news", "spot", "song", "song", "jingle", "song"]);
    expect(rows.map((row) => (row.startsAt === null ? null : row.startsAt - ms("13:00:00")))).toEqual([
      0,
      5 * SECOND,
      3 * MINUTE + 5 * SECOND,
      3 * MINUTE + 53 * SECOND,
      7 * MINUTE + 53 * SECOND,
      10 * MINUTE,
      null,
    ]);
    expect(rows.map((row) => row.checks.map((check) => check.word))).toEqual([
      ["Fixed start"],
      ["From clock"],
      ["From clock"],
      ["Rules met"],
      // The ident starts on the minute and cuts the song before it.
      ["Artist separation", "Cut by 2:07"],
      ["Fixed start"],
      ["Reserve"],
    ]);
    expect(rows.map((row) => row.reserve)).toEqual([false, false, false, false, false, false, true]);
    expect(rows[3]?.checks).toEqual([{ word: "Rules met", tone: "ok" }]);
    expect(rows[4]?.checks[0]).toEqual({ word: "Artist separation", tone: "warning" });
  });

  test("a song is on air as long as the next start lets it, and the hour's last one to the hour's end", () => {
    const rows = planRows(planned(), names);
    expect(rows.map((row) => row.airMs)).toEqual([
      5 * SECOND,
      3 * MINUTE,
      48 * SECOND,
      4 * MINUTE,
      2 * MINUTE + 7 * SECOND,
      5 * SECOND,
      null,
    ]);
    const last = entry({ offsetMs: 58 * MINUTE, durationMs: 4 * MINUTE });
    expect(planRows(hour({ entries: [last] }), names)[0]).toMatchObject({
      airMs: 2 * MINUTE,
      lengthMs: 4 * MINUTE,
      checks: [
        { word: "Rules met", tone: "ok" },
        { word: "Cut by 2:00", tone: "neutral" },
      ],
    });
    // An hour that lets its last item play out cuts nothing.
    expect(planRows(hour({ entries: [last], endsWith: "overrun", carryOutMs: 2 * MINUTE }), names)[0]).toMatchObject({
      airMs: 4 * MINUTE,
      checks: [{ word: "Rules met", tone: "ok" }],
    });
  });

  test("the category is the one the slot asked for, else the item's first, else what the entry is", () => {
    // Low Tide is in Gold and Hits; the slot draws from Hits.
    expect(category({ categoryIds: ["cat_hits"] })).toBe("Hits");
    // A slot on a category above the item's own names none of them: the item's first by name.
    expect(category({ categoryIds: ["cat_parent"] })).toBe("Gold");
    expect(category({ categoryIds: null, origin: "manual", why: null })).toBe("Gold");
    expect(category({ itemId: "item_promo", categoryIds: null, origin: "fixed", why: null })).toBe("Promos");
    expect(category({ itemId: "item_ident", categoryIds: null, origin: "fixed", why: null })).toBe("Jingle");
    expect(category({ kind: "bulletin", itemId: null, feedId: "feed_weather", categoryIds: null })).toBe("Weather");
  });

  test("what a person did to an entry shows", () => {
    // What a person put there is locked until somebody lets it go; both show.
    expect(checks({ origin: "manual", locked: true, why: null })).toEqual(["Placed by hand", "Locked"]);
    expect(checks({ origin: "manual", locked: false, why: null })).toEqual(["Placed by hand"]);
    expect(checks({ locked: true })).toEqual(["Rules met", "Locked"]);
    expect(checks({ origin: "fixed", locked: true, why: null })).toEqual(["From clock", "Locked"]);
    expect(checks({ reserve: true, offsetMs: null, locked: true })).toEqual(["Reserve", "Locked"]);
    // A bulletin and a break are nobody's to lock.
    expect(checks({ kind: "break", itemId: null, breakTypeId: "break_news", locked: true, origin: "fixed" })).toEqual([
      "From clock",
    ]);
    // The generator took it for its length: it ends where the next start takes over.
    expect(checks({ why: picked({ fitted: true }) })).toEqual(["Rules met", "Picked to fit"]);
    expect(checks({ why: picked({ broken: ["title_separation", "artist_separation", "day_part"] }) })).toEqual([
      "Title separation",
      "Artist separation",
      "Outside its hours",
    ]);
    expect(checks({ start: { kind: "soft", offsetMs: 30 * MINUTE }, origin: "fixed", why: null })).toEqual([
      "Soft start",
    ]);
  });

  test("an item that cannot play says why, before it is on air", () => {
    const withProblems: Names = { ...names, problems: { item_wall: "no_audio", item_kites: "bad_file" } };
    const rows = planRows(planned(), withProblems);
    // Harbour Wall is planned; Glass Kites stands in reserve.
    expect(rows[4]?.checks).toEqual([
      { word: "No audio", tone: "warning" },
      { word: "Artist separation", tone: "warning" },
      { word: "Cut by 2:07", tone: "neutral" },
    ]);
    expect(rows[6]?.checks).toEqual([
      { word: "Bad file", tone: "warning" },
      { word: "Reserve", tone: "neutral" },
    ]);
    // What stands in reserve may never be asked for: only what is planned to play is worth a note.
    expect(hourNotes(planned(), withProblems, ZONE)).toEqual([
      "“Harbour Wall” at 14:07:53 will not play: no audio is stored for it. The box goes on with what follows.",
      "“Harbour Wall” at 14:07:53 is too close to the same artist. Nothing else in its categories did better.",
      "The plan ends 49:55 before the hour does, at 14:10:05.",
    ]);
    const gone = hour({ entries: [entry({ itemId: "item_gone", origin: "manual", why: null })] });
    const told = { ...names, problems: { item_gone: "unknown_item" as const } };
    expect(planRows(gone, told)[0]?.checks.map((check) => check.word)).toEqual(["Item gone", "Placed by hand"]);
    expect(hourNotes(gone, told, ZONE)[0]).toBe(
      "An item at 14:00:00 will not play: it is no longer in the library. The box goes on with what follows.",
    );
  });

  test("an item that was put away after the hour was made is said to play no more", () => {
    const away: Names = { ...names, problems: { item_wall: "archived" } };
    expect(planRows(planned(), away)[4]?.checks[0]).toEqual({ word: "Archived", tone: "warning" });
    expect(hourNotes(planned(), away, ZONE)[0]).toBe(
      "“Harbour Wall” at 14:07:53 will not play: it is archived in the library. The box goes on with what follows.",
    );
  });

  test("a break nobody booked and what is gone from the library still have a row", () => {
    const rows = planRows(
      hour({
        entries: [
          adBreak({ offsetMs: null, durationMs: 0, reserve: true }),
          news({ feedId: "feed_gone" }),
          adBreak({ breakTypeId: "break_gone" }),
          entry({ itemId: "item_gone" }),
        ],
      }),
      names,
    );
    expect(rows[0]).toMatchObject({
      title: "After the news",
      startsAt: null,
      airMs: null,
      reserve: false,
      checks: [{ word: "Nothing booked", tone: "neutral" }],
    });
    expect(rows.slice(1).map((row) => [row.title, row.content, row.category])).toEqual([
      ["A feed that is gone", null, null],
      ["An ad break that is gone", "spot", "Ads"],
      ["An item that is no longer in the library", null, null],
    ]);
  });
});

describe("an hour's figures", () => {
  test("music, breaks and bulletins are counted as they go on air", () => {
    const stats = hourStats(planned(), names);
    expect(stats.music).toEqual({ ms: 6 * MINUTE + 7 * SECOND, count: 2 });
    expect(stats.breaks).toEqual({ ms: 48 * SECOND, count: 1 });
    expect(stats.bulletins).toEqual({ ms: 3 * MINUTE, count: 1 });
    expect(stats.picks).toEqual({ count: 2, met: 1 });
    expect(stats.reserve).toBe(1);
    // Planned to five seconds past the ident at ten past.
    expect(stats.filledMs).toBe(10 * MINUTE + 5 * SECOND);
    expect(stats.openMs).toBe(HOUR - 10 * MINUTE - 5 * SECOND);
    expect(filledWords(stats, "en")).toBe("49:55 open");
  });

  test("an hour that is full says so, and one that runs over says how far", () => {
    const songs = Array.from({ length: 15 }, (_, index) => entry({ offsetMs: index * 4 * MINUTE }));
    const full = hourStats(hour({ entries: songs }), names);
    expect(full).toMatchObject({ filledMs: HOUR, openMs: 0, overMs: 0, music: { ms: HOUR, count: 15 } });
    expect(filledWords(full, "en")).toBe("the whole hour");

    const long = [...songs.slice(0, 14), entry({ offsetMs: 56 * MINUTE, durationMs: 6 * MINUTE })];
    const over = hourStats(hour({ entries: long, endsWith: "overrun", carryOutMs: 2 * MINUTE }), names);
    expect(over).toMatchObject({ filledMs: HOUR, openMs: 0, overMs: 2 * MINUTE });
    // All of the last song is music, also the part that plays in the next hour.
    expect(over.music).toEqual({ ms: HOUR + 2 * MINUTE, count: 15 });
    expect(filledWords(over, "en")).toBe("runs 2:00 over");
  });

  test("what runs in from the hour before fills the start of the hour", () => {
    const stats = hourStats(
      hour({ carryInMs: 90 * SECOND, entries: [entry({ offsetMs: 90 * SECOND, durationMs: 4 * MINUTE })] }),
      names,
    );
    expect(stats.filledMs).toBe(5 * MINUTE + 30 * SECOND);
    expect(hourParts(hour({ carryInMs: 90 * SECOND }), names)).toEqual([{ from: 0, to: 0.025, type: null }]);
  });

  test("an hour without a schedule has nothing but an open hour", () => {
    expect(hourStats(hour({ clockId: null }), names)).toEqual({
      filledMs: 0,
      openMs: HOUR,
      overMs: 0,
      music: { ms: 0, count: 0 },
      breaks: { ms: 0, count: 0 },
      bulletins: { ms: 0, count: 0 },
      picks: { count: 0, met: 0 },
      reserve: 0,
    });
  });

  test("the strip has every entry that goes on air where it lies, in the colour of what it is", () => {
    expect(hourParts(planned(), names)).toEqual([
      { from: 0, to: (5 * SECOND) / HOUR, type: "jingles" },
      { from: (5 * SECOND) / HOUR, to: (3 * MINUTE + 5 * SECOND) / HOUR, type: "news" },
      { from: (3 * MINUTE + 5 * SECOND) / HOUR, to: (3 * MINUTE + 53 * SECOND) / HOUR, type: "ads" },
      { from: (3 * MINUTE + 53 * SECOND) / HOUR, to: (7 * MINUTE + 53 * SECOND) / HOUR, type: "music" },
      { from: (7 * MINUTE + 53 * SECOND) / HOUR, to: (10 * MINUTE) / HOUR, type: "music" },
      { from: (10 * MINUTE) / HOUR, to: (10 * MINUTE + 5 * SECOND) / HOUR, type: "jingles" },
    ]);
  });
});

describe("what to look at in an hour", () => {
  test("a rule that could not be kept and an hour that ends early are said from the entries", () => {
    expect(hourNotes(planned(), names, ZONE)).toEqual([
      "“Harbour Wall” at 14:07:53 is too close to the same artist. Nothing else in its categories did better.",
      "The plan ends 49:55 before the hour does, at 14:10:05.",
    ]);
  });

  test("a full hour with every rule kept has nothing to look at, whatever the generator once said", () => {
    const songs = Array.from({ length: 15 }, (_, index) => entry({ offsetMs: index * 4 * MINUTE }));
    // The warnings are those of the day the hour was generated; a person has filled it since.
    const warned = hour({
      entries: songs,
      warnings: [
        { kind: "short", before: "hour_end", shortMs: 8 * MINUTE },
        { kind: "rule_broken", element: 3, rules: ["artist_separation"] },
        { kind: "early", element: 9, earlyMs: MINUTE },
      ],
    });
    expect(hourNotes(warned, names, ZONE)).toEqual([]);
  });

  test("a pick that stood twice in its hour is said only as long as the other one is still there", () => {
    const twice = entry({ offsetMs: 8 * MINUTE, why: picked({ broken: ["same_hour"] }) });
    const full = (first: ScheduleEntry): ScheduleHour =>
      hour({
        endsWith: "overrun",
        entries: [first, entry({ itemId: "item_wall", offsetMs: 4 * MINUTE }), twice, filler()],
      });
    const badges = (one: ScheduleHour): string[] =>
      (planRows(one, names).find((row) => row.id === twice.id)?.checks ?? []).map((check) => check.word);

    // As the generator left it: the same song opens the hour.
    const generated = full(entry({ offsetMs: 0 }));
    expect(badges(generated)).toEqual(["Twice this hour"]);
    expect(hourNotes(generated, names, ZONE)).toEqual([
      "“Low Tide” at 14:08:00 plays a second time in this hour. Nothing else in its categories did better.",
    ]);
    expect(hourStats(generated, names).picks).toEqual({ count: 4, met: 3 });

    // A person put another song at the top of the hour: what the generator once said is no longer so.
    const changed = full(entry({ itemId: "item_kites", origin: "manual", why: null, locked: true, offsetMs: 0 }));
    expect(badges(changed)).toEqual(["Rules met"]);
    expect(hourNotes(changed, names, ZONE)).toEqual([]);
    expect(hourStats(changed, names).picks).toEqual({ count: 3, met: 3 });
  });

  test("time that is open before a fixed start, and a soft start that comes early", () => {
    const notes = hourNotes(
      hour({
        endsWith: "overrun",
        entries: [
          entry({ offsetMs: 0, durationMs: 4 * MINUTE }),
          signal({ start: { kind: "fixed", offsetMs: 5 * MINUTE }, offsetMs: 5 * MINUTE }),
          news({ start: { kind: "soft", offsetMs: 30 * MINUTE }, offsetMs: 5 * MINUTE + 5 * SECOND }),
          entry({ offsetMs: 8 * MINUTE + 5 * SECOND, durationMs: 52 * MINUTE }),
        ],
      }),
      names,
      ZONE,
    );
    expect(notes).toEqual([
      "1:00 is open before “Time signal” at 14:05:00.",
      "“News” starts 24:55 before its time, at 14:05:05: everything before it has played by then.",
    ]);
  });

  test("an entry that loses most of itself to a fixed start or to the end of the hour", () => {
    const notes = hourNotes(
      hour({
        entries: [
          entry({ offsetMs: 0, durationMs: 29 * MINUTE + 54 * SECOND }),
          entry({ itemId: "item_wall", offsetMs: 29 * MINUTE + 54 * SECOND, durationMs: 4 * MINUTE + 14 * SECOND }),
          signal({ start: { kind: "fixed", offsetMs: 30 * MINUTE }, offsetMs: 30 * MINUTE }),
          // Half of it and more plays: cut, as the badge says, but nothing to look at.
          entry({ offsetMs: 30 * MINUTE + 5 * SECOND, durationMs: 27 * MINUTE + 55 * SECOND }),
          entry({ offsetMs: 58 * MINUTE, durationMs: 4 * MINUTE }),
          entry({ itemId: "item_kites", offsetMs: null, reserve: true }),
        ],
      }),
      names,
      ZONE,
    );
    expect(notes).toEqual([
      "“Harbour Wall” at 14:29:54 plays only 0:06 of its 4:14: “Time signal” cuts it at 14:30:00.",
    ]);
    const last = hour({ entries: [entry({ offsetMs: 0, durationMs: 59 * MINUTE }), entry({ offsetMs: 59 * MINUTE })] });
    expect(hourNotes(last, names, ZONE)).toEqual([
      "“Low Tide” at 14:59:00 plays only 1:00 of its 4:00: the next hour cuts it.",
    ]);
    // An hour that lets its last item play out loses nothing.
    expect(hourNotes({ ...last, endsWith: "overrun", carryOutMs: 3 * MINUTE }, names, ZONE)).toEqual([]);
  });

  test("what left no entry behind is the generator's word: no clock, an empty slot, an item that cannot play", () => {
    expect(hourNotes(hour({ clockId: null, warnings: [{ kind: "no_clock" }] }), names, ZONE)).toEqual([
      "No clock is set for this hour, so nothing is planned in it.",
    ]);
    const full = Array.from({ length: 15 }, (_, index) => entry({ offsetMs: index * 4 * MINUTE }));
    const notes = hourNotes(
      hour({
        entries: full,
        warnings: [
          { kind: "empty_pool", element: 6 },
          { kind: "item_unavailable", element: 0, itemId: "item_kites" },
          { kind: "item_unavailable", element: 11, itemId: "item_gone" },
        ],
      }),
      names,
      ZONE,
    );
    expect(notes).toEqual([
      "Place 7 of the clock found nothing to play: no item in its categories can be planned.",
      "“Glass Kites” has no place in this hour: it cannot be planned as it is (no audio, no length, or archived).",
      "Place 12 of the clock names an item that is no longer in the library.",
    ]);
  });

  test("an hour with a clock where nothing goes on air says so", () => {
    const empty = hour({ entries: [adBreak({ offsetMs: null, durationMs: 0, reserve: true })] });
    expect(hourNotes(empty, names, ZONE)).toEqual(["Nothing in this hour goes on air as it is planned."]);
  });
});

describe("a day at a glance", () => {
  test("how many hours, how many to look at, and when it was last planned", () => {
    const hours = [
      hour({ id: "a", generatedAt: "2026-12-07T22:10:00.000Z" }),
      hour({ id: "b", generatedAt: "2026-12-08T08:12:00.000Z" }),
      hour({ id: "c" }),
    ];
    const now = new Date(at("13:20:00"));
    expect(daySummary(hours, (one) => (one.id === "b" ? 2 : 0), ZONE, now, "en")).toEqual([
      "3 hours",
      "1 hour to look at",
      "planned 09:12",
    ]);
    expect(daySummary(hours.slice(0, 1), () => 0, ZONE, now, "en")).toEqual([
      "1 hour",
      "nothing to look at",
      "planned 7 Dec 23:10",
    ]);
    expect(daySummary([], () => 0, ZONE, now, "en")).toEqual([]);
  });
});
