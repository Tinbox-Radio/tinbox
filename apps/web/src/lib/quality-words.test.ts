import { describe, expect, test } from "bun:test";
import type { AirQuality, QualityCounts } from "../api/log.ts";
import {
  EVENTS_LISTED,
  daysAsked,
  listedWords,
  nothingJudgedWords,
  periodFrom,
  periodHeading,
  periodInAddress,
  periodNearWords,
  qualityDayRows,
  qualityEvents,
  qualityFigures,
  reachWords,
  stoppedWords,
  toLookAt,
  untilAfter,
  untilAsked,
  untilBefore,
  verdictOf,
} from "./quality-words.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Monday 7 December 2026, midnight in Brussels: the first of seven days. */
const MONDAY = Date.parse("2026-12-06T23:00:00.000Z");
const TODAY = "2026-12-13";
const at = (intoMs: number): string => new Date(MONDAY + intoMs).toISOString();
/** So far into a day of the week, counted from Monday as day 0. */
const on = (day: number, intoMs: number): string => at(day * DAY + intoMs);

const NOTHING: QualityCounts = {
  coveredMs: 0,
  gaps: 0,
  gapMs: 0,
  emergencies: 0,
  emergencyMs: 0,
  bulletins: 0,
  stale: 0,
  fallbacks: 0,
  missing: 0,
  starts: 0,
  late: 0,
  notStarted: 0,
  broken: 0,
};

const dayOf = (index: number, counts: Partial<QualityCounts> = {}): AirQuality["byDay"][number] => ({
  ...NOTHING,
  coveredMs: DAY,
  ...counts,
  day: `2026-12-${String(7 + index).padStart(2, "0")}`,
  startsAt: on(index, 0),
  endsAt: on(index + 1, 0),
});

/** A week the box's log has all of, in which nothing went wrong. */
const report = (over: Partial<AirQuality> = {}): AirQuality => ({
  from: "2026-12-07",
  days: 7,
  to: TODAY,
  timeZone: ZONE,
  now: on(7, HOUR),
  startsAt: on(0, 0),
  endsAt: on(7, 0),
  log: { from: on(-30, 0), to: on(7, HOUR) },
  covered: { from: on(0, 0), to: on(7, 0) },
  totals: { ...NOTHING, coveredMs: 7 * DAY },
  byDay: Array.from({ length: 7 }, (_, index) => dayOf(index)),
  gaps: [],
  emergencies: [],
  bulletins: [],
  starts: [],
  broken: [],
  more: false,
  ...over,
});

describe("the days a quality report is asked for", () => {
  test("a week unless the address asks for one of the other periods", () => {
    expect([undefined, "7", 7, "14", 14, "30", 30].map(daysAsked)).toEqual([7, 7, 7, 14, 14, 30, 30]);
    expect(["31", 0, "a month", "7.5", -7].map(daysAsked)).toEqual([7, 7, 7, 7, 7]);
  });

  test("the last day is a real date that has come, else today", () => {
    expect(untilAsked(undefined, TODAY)).toBe(TODAY);
    expect(untilAsked("2026-12-01", TODAY)).toBe("2026-12-01");
    expect(untilAsked(TODAY, TODAY)).toBe(TODAY);
    // A day to come has no log.
    expect(untilAsked("2026-12-14", TODAY)).toBe(TODAY);
    expect(untilAsked("2026-02-30", TODAY)).toBe(TODAY);
    expect(untilAsked("soon", TODAY)).toBe(TODAY);
  });

  test("a period of so many days ends on its last day, also across a month and a year", () => {
    expect(periodFrom(TODAY, 7)).toBe("2026-12-07");
    expect(periodFrom(TODAY, 14)).toBe("2026-11-30");
    expect(periodFrom("2027-01-03", 30)).toBe("2026-12-05");
  });

  test("today and a week are not written in the address", () => {
    expect(periodInAddress(TODAY, 7, TODAY)).toEqual({ until: undefined, days: undefined });
    expect(periodInAddress("2026-12-06", 7, TODAY)).toEqual({ until: "2026-12-06", days: undefined });
    expect(periodInAddress(TODAY, 30, TODAY)).toEqual({ until: undefined, days: 30 });
    expect(periodInAddress("2026-11-29", 14, TODAY)).toEqual({ until: "2026-11-29", days: 14 });
  });

  test("the periods around one: as many days before, and after as far as today", () => {
    expect(untilBefore(TODAY, 7)).toBe("2026-12-06");
    expect(untilBefore(TODAY, 30)).toBe("2026-11-13");
    // Nothing comes after a period that ends today.
    expect(untilAfter(TODAY, 7, TODAY)).toBeNull();
    expect(untilAfter("2026-12-06", 7, TODAY)).toBe(TODAY);
    expect(untilAfter("2026-11-29", 7, TODAY)).toBe("2026-12-06");
    // The period after never ends on a day to come.
    expect(untilAfter("2026-12-10", 7, TODAY)).toBe(TODAY);
    expect(untilAfter("2026-12-01", 30, TODAY)).toBe(TODAY);
  });

  test("a period is headed by its first and last day, and said to be the last days when it ends today", () => {
    expect(periodHeading("2026-12-07", TODAY)).toBe("7 Dec – 13 Dec 2026");
    expect(periodHeading("2026-12-21", "2027-01-03")).toBe("21 Dec 2026 – 3 Jan 2027");
    expect(periodNearWords(TODAY, 7, TODAY)).toBe("The last 7 days");
    expect(periodNearWords(TODAY, 30, TODAY)).toBe("The last 30 days");
    expect(periodNearWords("2026-12-12", 7, TODAY)).toBeNull();
  });
});

describe("what of the days the log has", () => {
  test("all of them", () => {
    expect(reachWords(report())).toEqual(["The box's log has all of these days."]);
  });

  test("days the log starts in: nothing before the box's first play is judged", () => {
    const covered = { from: on(2, 9 * HOUR), to: on(7, 0) };
    expect(reachWords(report({ covered }))).toEqual([
      "The box's log has these days from Wed 9 Dec 09:00:00 to their end: 4 days 15 h.",
      "Nothing before the box's first play is judged.",
    ]);
  });

  test("days that are still filling: nothing after the newest play is judged", () => {
    const covered = { from: on(0, 0), to: on(6, 21 * HOUR + 12 * MINUTE + 5 * SECOND) };
    expect(reachWords(report({ covered }))).toEqual([
      "The box's log has these days from their start to Sun 13 Dec 21:12:05: 6 days 21 h.",
      "Nothing after the newest play the box reported is judged: a clip is in the log once it has ended.",
    ]);
  });

  test("days the log starts and ends in", () => {
    const covered = { from: on(6, 9 * HOUR), to: on(6, 11 * HOUR + 12 * MINUTE) };
    expect(reachWords(report({ covered }))).toEqual([
      "The box's log has these days from Sun 13 Dec 09:00:00 to Sun 13 Dec 11:12:00: 2 h 12 min.",
      "Nothing before the box's first play is judged, and nothing after its newest.",
    ]);
  });

  test("days the log has nothing of say nothing here", () => {
    expect(reachWords(report({ covered: null }))).toEqual([]);
  });
});

describe("days with nothing to judge", () => {
  test("days the log has something of are judged", () => {
    expect(nothingJudgedWords(report(), TODAY)).toBeNull();
  });

  test("no box ever logged", () => {
    expect(nothingJudgedWords(report({ log: null, covered: null }), TODAY)).toEqual({
      title: "Nothing has been on air yet",
      text: "The report fills by itself once a box is on air at the station: it is told from what the box says it played.",
      until: null,
      go: null,
    });
  });

  test("days before the box's first play lead to the first days of the log", () => {
    const early = report({ covered: null, log: { from: on(9, 9 * HOUR), to: on(30, 0) } });
    expect(nothingJudgedWords(early, "2026-12-31")).toEqual({
      title: "The log starts on Wed 16 Dec 2026",
      text: "Nothing was written down before that day, so there is nothing to judge.",
      until: "2026-12-22",
      go: "Go to the first days of the log",
    });
    // The first days never end on a day to come.
    expect(nothingJudgedWords(early, "2026-12-18")?.until).toBe("2026-12-18");
    expect(nothingJudgedWords({ ...early, days: 30 }, "2026-12-31")?.until).toBe("2026-12-31");
  });

  test("days after the box's newest play lead to the last days of the log", () => {
    const late = report({
      covered: null,
      log: { from: on(-30, 0), to: on(-3, 14 * HOUR + 20 * MINUTE + 31 * SECOND) },
    });
    expect(nothingJudgedWords(late, TODAY)).toEqual({
      title: "The box logged nothing in these days",
      text: "The newest play it reported ended on Fri 4 Dec at 14:20:31.",
      until: "2026-12-04",
      go: "Go to the last days of the log",
    });
  });

  test("a report that stopped looking says where", () => {
    expect(stoppedWords(report({ covered: { from: on(0, 0), to: on(3, 4 * HOUR + 30 * SECOND) } }))).toBe(
      "The report stops on Thu 10 Dec 04:00:30. Choose fewer days to see the rest.",
    );
    expect(stoppedWords(report({ covered: null }))).toBe("Choose fewer days to see all of them.");
  });
});

describe("what the days come to", () => {
  test("a clean report says what was there to judge, and nothing of what was not", () => {
    expect(toLookAt(NOTHING)).toBe(0);
    expect(verdictOf({ ...NOTHING, coveredMs: 7 * DAY })).toEqual({
      tone: "ok",
      title: "Nothing to look at in these days",
      text: "No gap in the log, the emergency list never played and no file broke on air.",
    });
    expect(verdictOf({ ...NOTHING, coveredMs: 7 * DAY, bulletins: 168, starts: 336 }).text).toBe(
      "No gap in the log, the emergency list never played, all 168 bulletins were fresh, all 336 timed starts came on time and no file broke on air.",
    );
    expect(verdictOf({ ...NOTHING, coveredMs: HOUR, bulletins: 1, starts: 1 }).text).toBe(
      "No gap in the log, the emergency list never played, the one bulletin was fresh, the one timed start came on time and no file broke on air.",
    );
  });

  test("everything to look at is counted and named", () => {
    const totals: QualityCounts = {
      coveredMs: 7 * DAY,
      gaps: 2,
      gapMs: HOUR + 45 * MINUTE + 50 * SECOND,
      emergencies: 3,
      emergencyMs: 12 * MINUTE + 40 * SECOND,
      bulletins: 160,
      stale: 1,
      fallbacks: 2,
      missing: 5,
      starts: 336,
      late: 1,
      notStarted: 4,
      broken: 1,
    };
    expect(toLookAt(totals)).toBe(19);
    expect(verdictOf(totals)).toEqual({
      tone: "warning",
      title: "19 things to look at in these days",
      text: "2 gaps in the log (1:45:50 without a play), the emergency list played 3 times (12:40), 1 stale bulletin, 2 bulletins replaced by a fallback clip, 5 bulletins missing, 1 timed start late, 4 timed starts that did not come and 1 broken file.",
    });
  });

  test("one thing is one thing", () => {
    expect(verdictOf({ ...NOTHING, gaps: 1, gapMs: 12 * SECOND })).toEqual({
      tone: "warning",
      title: "1 thing to look at in these days",
      text: "1 gap in the log (0:12 without a play).",
    });
    expect(verdictOf({ ...NOTHING, emergencies: 1, emergencyMs: 90 * SECOND }).text).toBe(
      "The emergency list played once (1:30).",
    );
    expect(verdictOf({ ...NOTHING, emergencies: 2, emergencyMs: 90 * SECOND, missing: 1 }).text).toBe(
      "The emergency list played twice (1:30) and 1 bulletin missing.",
    );
  });

  test("the figures of clean days", () => {
    expect(qualityFigures({ ...NOTHING, coveredMs: 7 * DAY, bulletins: 168, starts: 336 }, 7)).toEqual([
      { label: "In the log", value: "7 days 0 h", note: "of 7 days" },
      { label: "Gaps", value: "0", note: "no time without a play" },
      { label: "Emergency list", value: "0", note: "never on air" },
      { label: "Bulletins", value: "168", note: "all fresh" },
      { label: "Timed starts", value: "336", note: "all on time" },
      { label: "Broken files", value: "0", note: "none broke on air" },
    ]);
  });

  test("the figures of days with nothing planned to judge", () => {
    const figures = qualityFigures({ ...NOTHING, coveredMs: 24 * MINUTE + 40 * SECOND }, 1);
    expect(figures.map((figure) => [figure.value, figure.note])).toEqual([
      ["24 min", "of 1 day"],
      ["0", "no time without a play"],
      ["0", "never on air"],
      ["0", "none was due"],
      ["0", "none to judge"],
      ["0", "none broke on air"],
    ]);
  });

  test("the figures of days with something to look at: a bulletin that was due counts whether it aired or not", () => {
    const figures = qualityFigures(
      {
        coveredMs: 2 * DAY + 4 * HOUR,
        gaps: 1,
        gapMs: HOUR + 45 * MINUTE + 50 * SECOND,
        emergencies: 2,
        emergencyMs: 12 * MINUTE,
        bulletins: 40,
        stale: 1,
        fallbacks: 2,
        missing: 3,
        starts: 90,
        late: 1,
        notStarted: 2,
        broken: 1,
      },
      14,
    );
    expect(figures.map((figure) => [figure.value, figure.note])).toEqual([
      ["2 days 4 h", "of 14 days"],
      ["1", "1:45:50 without a play"],
      ["2", "12:00 on air"],
      ["46", "1 stale, 2 replaced, 3 missing"],
      ["90", "1 late, 2 did not come"],
      ["1", "broke on air"],
    ]);
  });
});

describe("the days one by one", () => {
  test("a clean day, a day with something to look at, today, and a day the log has nothing of", () => {
    const rows = qualityDayRows(
      {
        byDay: [
          dayOf(0),
          dayOf(1, {
            gaps: 1,
            gapMs: 20 * MINUTE,
            emergencies: 2,
            emergencyMs: 6 * MINUTE + 5 * SECOND,
            stale: 1,
            missing: 2,
            late: 1,
            notStarted: 3,
            broken: 2,
          }),
          dayOf(6, { coveredMs: 9 * HOUR + 12 * MINUTE, fallbacks: 1 }),
          dayOf(7, { coveredMs: 0 }),
        ],
      },
      TODAY,
    );
    expect(rows).toEqual([
      {
        day: "2026-12-07",
        name: "Mon 7 Dec",
        today: false,
        standing: "clean",
        logged: "all of it",
        gaps: null,
        emergencies: null,
        bulletins: null,
        starts: null,
        broken: null,
      },
      {
        day: "2026-12-08",
        name: "Tue 8 Dec",
        today: false,
        standing: "look",
        logged: "all of it",
        gaps: "1 gap · 20:00",
        emergencies: "2 times · 6:05",
        bulletins: "1 stale, 2 missing",
        starts: "1 late, 3 did not come",
        broken: "2",
      },
      {
        day: TODAY,
        name: "Sun 13 Dec",
        today: true,
        standing: "look",
        logged: "9 h 12 min",
        gaps: null,
        emergencies: null,
        bulletins: "1 replaced",
        starts: null,
        broken: null,
      },
      {
        day: "2026-12-14",
        name: "Mon 14 Dec",
        today: false,
        standing: "none",
        logged: null,
        gaps: null,
        emergencies: null,
        bulletins: null,
        starts: null,
        broken: null,
      },
    ]);
  });

  test("a gap that began the day before leaves its time, and the day is one to look at", () => {
    const [row] = qualityDayRows(
      { byDay: [dayOf(3, { gapMs: 3 * HOUR + 10 * MINUTE, emergencyMs: 40 * SECOND })] },
      TODAY,
    );
    expect([row?.standing, row?.gaps, row?.emergencies]).toEqual([
      "look",
      "3:10:00 from the day before",
      "0:40 from the day before",
    ]);
  });

  test("a day the clocks change on is all in the log with its 23 or 25 hours", () => {
    const short = { ...dayOf(0, { coveredMs: 23 * HOUR }), endsAt: on(0, 23 * HOUR) };
    const cut = { ...dayOf(0, { coveredMs: 23 * HOUR }) };
    expect(qualityDayRows({ byDay: [short, cut] }, TODAY).map((row) => row.logged)).toEqual([
      "all of it",
      "23 h 00 min",
    ]);
  });
});

describe("what happened", () => {
  const busy = report({
    gaps: [
      { from: on(1, 14 * HOUR + 24 * MINUTE + 40 * SECOND), to: on(1, 16 * HOUR + 10 * MINUTE + 30 * SECOND) },
      // One that runs across midnight.
      { from: on(2, 23 * HOUR + 47 * MINUTE + 50 * SECOND), to: on(3, 10 * MINUTE + 30 * SECOND) },
    ],
    emergencies: [{ from: on(3, 10 * MINUTE + 30 * SECOND), to: on(3, 13 * MINUTE + 45 * SECOND), clips: 1 }],
    bulletins: [
      {
        at: on(4, 9 * HOUR + 10 * SECOND),
        what: "stale",
        feedId: "feed-1",
        feed: "News",
        content: "news",
        instead: null,
      },
      {
        at: on(4, 10 * HOUR + 10 * SECOND),
        what: "fallback",
        feedId: "feed-1",
        feed: "News",
        content: "news",
        instead: { itemId: "item-9", title: "No news tonight" },
      },
      {
        at: on(4, 11 * HOUR + 10 * SECOND),
        what: "missing",
        feedId: "feed-2",
        feed: "Weather",
        content: "weather",
        instead: null,
      },
      {
        at: on(4, 12 * HOUR),
        what: "fallback",
        feedId: null,
        feed: null,
        content: null,
        instead: { itemId: null, title: null },
      },
    ],
    starts: [
      {
        kind: "item",
        content: "jingle",
        title: "Station ident",
        itemId: "item-1",
        start: "fixed",
        plannedAt: on(5, 14 * HOUR + 30 * MINUTE),
        startedAt: on(5, 14 * HOUR + 30 * MINUTE + 20 * SECOND),
        lateMs: 20 * SECOND,
      },
      {
        kind: "bulletin",
        content: "news",
        title: "News",
        itemId: null,
        start: "soft",
        plannedAt: on(5, 15 * HOUR),
        startedAt: null,
        lateMs: null,
      },
      {
        kind: "break",
        content: "spot",
        title: null,
        itemId: null,
        start: "fixed",
        plannedAt: on(5, 15 * HOUR + 20 * MINUTE),
        startedAt: null,
        lateMs: null,
      },
    ],
    broken: [
      {
        kind: "item",
        content: "song",
        title: "Paper Boats",
        itemId: "item-2",
        at: on(6, 8 * HOUR + 3 * MINUTE),
        playedMs: 40 * SECOND,
      },
      {
        kind: "item",
        content: null,
        title: null,
        itemId: null,
        at: on(6, 8 * HOUR + 5 * MINUTE),
        playedMs: 2 * SECOND,
      },
    ],
  });

  test("everything in one list, the newest first, each in a sentence", () => {
    expect(qualityEvents(busy).map((event) => [event.day, event.time, event.badge.word, event.said])).toEqual([
      [
        "Sun 13 Dec",
        "08:05:00",
        "Failed",
        "An item that is no longer in the library broke off after 0:02: its file could not be played",
      ],
      ["Sun 13 Dec", "08:03:00", "Failed", "Paper Boats broke off after 0:40: its file could not be played"],
      [
        "Sat 12 Dec",
        "15:20:00",
        "Did not start",
        "An ad break did not start, and nothing took its time (a fixed start)",
      ],
      ["Sat 12 Dec", "15:00:00", "Did not start", "News did not start, and nothing took its time (a soft start)"],
      ["Sat 12 Dec", "14:30:00", "Late", "Station ident started 0:20 late, at 14:30:20 (a fixed start)"],
      ["Fri 11 Dec", "12:00:00", "Fallback", "A clip played in place of a bulletin"],
      [
        "Fri 11 Dec",
        "11:00:10",
        "Missing",
        "Weather was planned, and neither it nor anything in its place is in the log",
      ],
      ["Fri 11 Dec", "10:00:10", "Fallback", "No news tonight played in place of News"],
      ["Fri 11 Dec", "09:00:10", "Stale", "News was older than its feed allows: no fresher one had come in"],
      ["Thu 10 Dec", "00:10:30", "Emergency list", "The emergency list played until 00:13:45: 1 clip, 3:15"],
      ["Wed 9 Dec", "23:47:50", "Gap", "Nothing in the log until Thu 10 Dec 00:10:30 (22:40)"],
      ["Tue 8 Dec", "14:24:40", "Gap", "Nothing in the log until 16:10:30 (1:45:50)"],
    ]);
  });

  test("what is worse is red: a gap, something missing, a start that did not come, a broken file", () => {
    const tones = new Map(qualityEvents(busy).map((event) => [event.badge.word, event.badge.tone]));
    expect([...tones]).toEqual([
      ["Failed", "error"],
      ["Did not start", "error"],
      ["Late", "warning"],
      ["Fallback", "warning"],
      ["Missing", "error"],
      ["Stale", "warning"],
      ["Emergency list", "warning"],
      ["Gap", "error"],
    ]);
  });

  test("each thing leads to its hour of the log, and has a key of its own", () => {
    const events = qualityEvents(busy);
    expect(events.map((event) => `${event.log.day} ${event.log.hour}`)).toEqual([
      "2026-12-13 8",
      "2026-12-13 8",
      "2026-12-12 15",
      "2026-12-12 15",
      "2026-12-12 14",
      "2026-12-11 12",
      "2026-12-11 11",
      "2026-12-11 10",
      "2026-12-11 9",
      "2026-12-10 0",
      "2026-12-09 23",
      "2026-12-08 14",
    ]);
    expect(new Set(events.map((event) => event.key)).size).toBe(events.length);
  });

  test("the second 02:00 of the night the clocks go back is the Log's hour 2b", () => {
    // 25 October 2026 in Brussels: 02:00 comes twice, at 00:00 and at 01:00 UTC.
    const night = report({
      gaps: [
        { from: "2026-10-25T00:20:00.000Z", to: "2026-10-25T00:30:00.000Z" },
        { from: "2026-10-25T01:20:00.000Z", to: "2026-10-25T01:30:00.000Z" },
        { from: "2026-10-25T02:20:00.000Z", to: "2026-10-25T02:30:00.000Z" },
      ],
    });
    expect(qualityEvents(night).map((event) => [event.time, event.log.day, event.log.hour])).toEqual([
      ["03:20:00", "2026-10-25", "3"],
      ["02:20:00", "2026-10-25", "2b"],
      ["02:20:00", "2026-10-25", "2"],
    ]);
  });

  test("a time zone the browser does not know is read as UTC, and nothing breaks", () => {
    const [event] = qualityEvents(
      report({ timeZone: "Mars/Olympus", gaps: [{ from: on(0, HOUR), to: on(0, 2 * HOUR) }] }),
    );
    expect([event?.day, event?.time, event?.log]).toEqual(["Mon 7 Dec", "00:00:00", { day: "2026-12-07", hour: "0" }]);
  });

  test("a clean report lists nothing, and nothing is left out", () => {
    expect(qualityEvents(report())).toEqual([]);
    expect(listedWords(report(), 0)).toBeNull();
  });

  test("what the list leaves out is said", () => {
    const counted = {
      ...busy,
      totals: {
        ...NOTHING,
        gaps: 2,
        emergencies: 1,
        stale: 1,
        fallbacks: 2,
        missing: 1,
        late: 1,
        notStarted: 2,
        broken: 2,
      },
    };
    expect(toLookAt(counted.totals)).toBe(12);
    expect(listedWords(counted, 12)).toBeNull();
    expect(listedWords(counted, 5)).toBe("The newest 5 of 12 are listed. The figures above count them all.");
    // The report itself gives the newest of each kind only.
    const many = { ...counted, totals: { ...counted.totals, gaps: 640 } };
    expect(listedWords(many, 12)).toBe("Of each kind the newest 500 are listed. The figures above count them all.");
    expect(listedWords(many, 5)).toBe("The newest 5 of 650 are listed. The figures above count them all.");
    expect(EVENTS_LISTED).toBe(200);
  });
});
