import { describe, expect, test } from "bun:test";
import {
  LATE_FIXED_MS,
  LATE_SOFT_MS,
  QUALITY_GAP_MS,
  QUALITY_LISTED,
  airQuality,
  type LoggedPlay,
  type PlannedQualityEntry,
  type PlannedQualityHour,
  type QualityCounts,
  type QualityDay,
  type QualityInput,
} from "./quality.ts";
import { at, HOUR } from "./testing.ts";

const S = 1000;
const MIN = 60 * S;
const SONG = 3 * MIN;

/** The test day and the days around it: 0 is 9 December 2026 in Brussels. */
const dayOf = (index: number): QualityDay => ({
  day: `2026-12-${String(9 + index).padStart(2, "0")}`,
  startsAt: at(24 * index),
  endsAt: at(24 * (index + 1)),
});

const play = (startedAt: number, lengthMs = SONG, over: Partial<LoggedPlay> = {}): LoggedPlay => ({
  id: `p${String(startedAt - at(0))}`,
  startedAt,
  endedAt: startedAt + lengthMs,
  entryId: "music",
  part: "clip",
  ending: "complete",
  ...over,
});

/** Songs back to back from one instant to another: the last one ends on it. */
const music = (from: number, to: number): LoggedPlay[] => {
  const plays: LoggedPlay[] = [];
  for (let start = from; start < to; start += SONG) plays.push(play(start, Math.min(SONG, to - start)));
  return plays;
};

const entry = (
  id: string,
  kind: PlannedQualityEntry["kind"],
  over: Partial<Omit<PlannedQualityEntry, "id" | "kind">> = {},
): PlannedQualityEntry => ({ id, kind, start: { kind: "follow" }, reserve: false, offsetMs: 0, ...over });

const hourOf = (hour: number, entries: PlannedQualityEntry[]): PlannedQualityHour => ({ startsAt: at(hour), entries });

/** A day the box logged all of, with the days before and after it logged too. */
const report = (over: Partial<QualityInput> = {}) =>
  airQuality({
    days: [dayOf(0)],
    log: { from: at(-48), to: at(72) },
    plays: [],
    reachBefore: at(-1),
    nextAfter: at(25),
    hours: [],
    ...over,
  });

const filler = (startedAt: number, lengthMs = SONG): LoggedPlay =>
  play(startedAt, lengthMs, { entryId: null, part: "filler" });

const NEWS = 3 * MIN;
/** An hour that opens with the news: its intro, the bulletin, then music to the end. */
const newsHour = (hour: number, id: string, bulletin: LoggedPlay[]): LoggedPlay[] => {
  const length = bulletin.reduce((sum, one) => sum + one.endedAt - one.startedAt, 0);
  return [...bulletin.map((one) => ({ ...one, entryId: id })), ...music(at(hour, length), at(hour + 1))];
};
const intro = (hour: number): LoggedPlay => play(at(hour), 5 * S, { part: "intro" });

const fixed = (offsetMs: number): Partial<PlannedQualityEntry> => ({ start: { kind: "fixed", offsetMs }, offsetMs });
const soft = (offsetMs: number): Partial<PlannedQualityEntry> => ({ start: { kind: "soft", offsetMs }, offsetMs });
/** A day of music in which the hour of ten is the given plays. */
const withTen = (ten: LoggedPlay[]): LoggedPlay[] => [...music(at(-1), at(10)), ...ten, ...music(at(11), at(25))];
const of = (entryId: string, startedAt: number, lengthMs = SONG): LoggedPlay => play(startedAt, lengthMs, { entryId });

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

describe("where the log has nothing", () => {
  test("a day of music without a pause has nothing to tell", () => {
    const told = report({ plays: music(at(-1), at(25)) });
    expect(told.covered).toEqual({ from: at(0), to: at(24) });
    expect(told.totals).toEqual({ ...NOTHING, coveredMs: 24 * HOUR });
    expect(told.days).toEqual([{ day: "2026-12-09", ...NOTHING, coveredMs: 24 * HOUR }]);
    expect(told).toMatchObject({ gaps: [], emergencies: [], bulletins: [], starts: [], broken: [] });
  });

  test("five seconds without a play is a gap, a moment less is not", () => {
    const told = report({
      plays: [
        ...music(at(-1), at(10)),
        // One millisecond short of a gap, and then exactly one.
        ...music(at(10, QUALITY_GAP_MS - 1), at(11, QUALITY_GAP_MS - 1)),
        ...music(at(11, 2 * QUALITY_GAP_MS - 1), at(25)),
      ],
    });
    expect(told.gaps).toEqual([{ from: at(11, QUALITY_GAP_MS - 1), to: at(11, 2 * QUALITY_GAP_MS - 1) }]);
    expect(told.totals).toMatchObject({ gaps: 1, gapMs: QUALITY_GAP_MS });
  });

  test("the furthest end the log reached counts, not the end of the play before", () => {
    const told = report({
      plays: [
        ...music(at(-1), at(10)),
        play(at(10), 10 * MIN),
        // A jingle over the long one: it ends long before the long one does.
        play(at(10, MIN), 10 * S),
        ...music(at(10, 10 * MIN + 3 * S), at(25)),
      ],
    });
    expect(told.gaps).toEqual([]);
  });

  test("a gap across midnight is one gap: it counts where it began, and each day has its share of the time", () => {
    const told = report({
      days: [dayOf(0), dayOf(1)],
      plays: [...music(at(-1), at(23, 50 * MIN)), ...music(at(24, 20 * MIN), at(49))],
      nextAfter: at(49),
    });
    expect(told.gaps).toEqual([{ from: at(23, 50 * MIN), to: at(24, 20 * MIN) }]);
    expect(told.days.map((day) => [day.day, day.gaps, day.gapMs])).toEqual([
      ["2026-12-09", 1, 10 * MIN],
      ["2026-12-10", 0, 20 * MIN],
    ]);
    expect(told.totals).toMatchObject({ coveredMs: 48 * HOUR, gaps: 1, gapMs: 30 * MIN });
  });

  test("a gap that began before the days looked at is theirs for the time that lies in them", () => {
    const told = report({ reachBefore: at(-2), plays: music(at(1), at(25)) });
    expect(told.gaps).toEqual([{ from: at(-2), to: at(1) }]);
    expect(told.totals).toMatchObject({ gaps: 1, gapMs: HOUR });
  });

  test("a gap that runs past the days ends at the next play, wherever that is", () => {
    const told = report({ plays: music(at(-1), at(23)), nextAfter: at(30) });
    expect(told.gaps).toEqual([{ from: at(23), to: at(30) }]);
    expect(told.totals).toMatchObject({ gaps: 1, gapMs: HOUR });
  });

  test("days without a single play between two plays are one gap, on its first day", () => {
    const told = report({ days: [dayOf(0), dayOf(1)], plays: [], reachBefore: at(-3), nextAfter: at(50) });
    expect(told.gaps).toEqual([{ from: at(-3), to: at(50) }]);
    expect(told.days.map((day) => [day.gaps, day.gapMs])).toEqual([
      [1, 24 * HOUR],
      [0, 24 * HOUR],
    ]);
  });

  test("gaps that lie outside the days are not theirs", () => {
    const told = report({
      // Half a minute of nothing in the hour before the day, and in the hour after it.
      plays: [...music(at(-1), at(-1, 30 * MIN)), ...music(at(-1, 31 * MIN), at(24, 10 * MIN))],
      nextAfter: at(24, 11 * MIN),
    });
    expect(told.gaps).toEqual([]);
    expect(told.totals).toMatchObject({ gaps: 0, gapMs: 0 });
  });

  test("what comes after the newest play is no gap: the box may not have said yet", () => {
    const told = report({ log: { from: at(-48), to: at(12) }, plays: music(at(-1), at(12)), nextAfter: null });
    expect(told.gaps).toEqual([]);
    expect(told.covered).toEqual({ from: at(0), to: at(12) });
    expect(told.totals).toMatchObject({ coveredMs: 12 * HOUR, gaps: 0 });
  });

  test("nothing is held against the station before its box's first play", () => {
    const told = report({ log: { from: at(6), to: at(72) }, reachBefore: null, plays: music(at(6), at(25)) });
    expect(told.gaps).toEqual([]);
    expect(told.covered).toEqual({ from: at(6), to: at(24) });
    expect(told.totals).toMatchObject({ coveredMs: 18 * HOUR });
  });

  test("a station whose box never logged, or not in these days, has nothing covered", () => {
    expect(report({ log: null, reachBefore: null, nextAfter: null })).toMatchObject({
      covered: null,
      totals: NOTHING,
    });
    // The log ended the day before.
    expect(report({ log: { from: at(-48), to: at(-2) }, reachBefore: at(-2), nextAfter: null })).toMatchObject({
      covered: null,
      totals: NOTHING,
    });
  });

  test("the plays are taken in order of time, however they are given", () => {
    const plays = [...music(at(-1), at(9)), ...music(at(9, MIN), at(25))];
    expect(report({ plays: plays.toReversed() })).toEqual(report({ plays }));
  });
});

describe("the emergency list on air", () => {
  test("is one stretch from its first clip to the end of its last", () => {
    const told = report({
      plays: [
        ...music(at(-1), at(10, 40 * MIN)),
        filler(at(10, 40 * MIN)),
        filler(at(10, 43 * MIN)),
        // The log came back and cut the third.
        { ...filler(at(10, 46 * MIN), 14 * MIN), ending: "trimmed" },
        ...music(at(11), at(15)),
        filler(at(15), MIN),
        ...music(at(15, MIN), at(25)),
      ],
    });
    expect(told.emergencies).toEqual([
      { from: at(10, 40 * MIN), to: at(11), clips: 3 },
      { from: at(15), to: at(15, MIN), clips: 1 },
    ]);
    expect(told.totals).toMatchObject({ emergencies: 2, emergencyMs: 21 * MIN, gaps: 0 });
  });

  test("a gap in it makes two stretches", () => {
    const told = report({
      plays: [
        ...music(at(-1), at(10)),
        filler(at(10)),
        filler(at(10, SONG + QUALITY_GAP_MS)),
        ...music(at(11), at(25)),
      ],
    });
    expect(told.emergencies.map((stretch) => stretch.clips)).toEqual([1, 1]);
    expect(told.totals).toMatchObject({ emergencies: 2, emergencyMs: 2 * SONG });
  });

  test("across midnight it counts on the day it began, with each day's share of the time", () => {
    const told = report({
      days: [dayOf(0), dayOf(1)],
      plays: [
        ...music(at(-1), at(23, 58 * MIN)),
        filler(at(23, 58 * MIN)),
        filler(at(24, MIN)),
        ...music(at(24, 4 * MIN), at(49)),
      ],
      nextAfter: at(49),
    });
    expect(told.emergencies).toEqual([{ from: at(23, 58 * MIN), to: at(24, 4 * MIN), clips: 2 }]);
    expect(told.days.map((day) => [day.emergencies, day.emergencyMs])).toEqual([
      [1, 2 * MIN],
      [0, 4 * MIN],
    ]);
  });
});

describe("bulletins", () => {
  const plan = [9, 10, 11, 12, 13].map((hour) =>
    hourOf(hour, [entry(`news${String(hour)}`, "bulletin"), entry(`s${String(hour)}`, "item", { offsetMs: NEWS })]),
  );

  const told = report({
    hours: plan,
    plays: [
      ...music(at(-1), at(9)),
      ...newsHour(9, "news9", [intro(9), play(at(9, 5 * S), NEWS, { part: "bulletin" })]),
      ...newsHour(10, "news10", [intro(10), play(at(10, 5 * S), NEWS, { part: "stale_bulletin" })]),
      ...newsHour(11, "news11", [play(at(11), 30 * S, { part: "fallback" })]),
      // Only the intro went on air: the bulletin's file broke before a sound.
      ...newsHour(12, "news12", [intro(12)]),
      // Nothing of the news at all.
      ...music(at(13), at(25)),
    ],
  });

  test("one that aired counts as the box told it: good, stale, or the fallback clip in its place", () => {
    expect(told.totals).toMatchObject({ bulletins: 1, stale: 1, fallbacks: 1 });
    expect(told.bulletins.slice(0, 2)).toEqual([
      { at: at(10, 5 * S), what: "stale", entryId: "news10", playId: `p${String(10 * HOUR + 5 * S)}` },
      { at: at(11), what: "fallback", entryId: "news11", playId: `p${String(11 * HOUR)}` },
    ]);
  });

  test("one the plan had is missing when neither it nor anything in its place was logged", () => {
    expect(told.totals).toMatchObject({ missing: 2 });
    expect(told.bulletins.slice(2)).toEqual([
      { at: at(12), what: "missing", entryId: "news12", playId: null },
      { at: at(13), what: "missing", entryId: "news13", playId: null },
    ]);
  });

  test("a stale bulletin of an entry the plan does not hold is still told, without the entry", () => {
    const aside = report({
      plays: [
        ...music(at(-1), at(9)),
        play(at(9), NEWS, { part: "stale_bulletin", entryId: "gone" }),
        ...music(at(9, NEWS), at(25)),
      ],
    });
    expect(aside.bulletins).toEqual([{ at: at(9), what: "stale", entryId: null, playId: "p32400000" }]);
  });

  test("one in reserve, and one in an hour the log does not reach the end of, is not judged", () => {
    const hours = [
      hourOf(9, [entry("reserve", "bulletin", { reserve: true, offsetMs: null })]),
      hourOf(11, [entry("later", "bulletin", { offsetMs: 30 * MIN })]),
    ];
    const plays = music(at(-1), at(11, 59 * MIN));
    // The log ends a minute before the hour does: its bulletin may still be on its way.
    const open = report({ hours, plays, log: { from: at(-48), to: at(11, 59 * MIN) }, nextAfter: null });
    expect(open.totals).toMatchObject({ missing: 0 });
    // Once the log has passed the end of the hour, it is.
    const closed = report({ hours, plays: music(at(-1), at(12)), log: { from: at(-48), to: at(12) }, nextAfter: null });
    expect(closed.bulletins).toEqual([{ at: at(11, 30 * MIN), what: "missing", entryId: "later", playId: null }]);
  });

  test("a missing bulletin is told at its place in the hour, or at the time of its start when it has none", () => {
    const hours = [
      hourOf(9, [
        entry("placed", "bulletin", { start: { kind: "soft", offsetMs: 30 * MIN }, offsetMs: 31 * MIN }),
        entry("timed", "bulletin", { start: { kind: "fixed", offsetMs: 45 * MIN }, offsetMs: null }),
      ]),
    ];
    expect(report({ hours, plays: music(at(-1), at(25)) }).bulletins).toEqual([
      { at: at(9, 31 * MIN), what: "missing", entryId: "placed", playId: null },
      { at: at(9, 45 * MIN), what: "missing", entryId: "timed", playId: null },
    ]);
  });
});

describe("starts with a time", () => {
  test("a fixed start on its frame is on time, and ten seconds after it is late", () => {
    const hours = [hourOf(10, [entry("signal", "item", fixed(0)), entry("ident", "item", fixed(30 * MIN))])];
    const told = report({
      hours,
      plays: withTen([
        of("signal", at(10), 5 * S),
        ...music(at(10, 5 * S), at(10, 30 * MIN + LATE_FIXED_MS)),
        of("ident", at(10, 30 * MIN + LATE_FIXED_MS), 5 * S),
        ...music(at(10, 30 * MIN + LATE_FIXED_MS + 5 * S), at(11)),
      ]),
    });
    expect(told.totals).toMatchObject({ starts: 2, late: 1, notStarted: 0 });
    expect(told.starts).toEqual([
      {
        entryId: "ident",
        start: "fixed",
        plannedAt: at(10, 30 * MIN),
        startedAt: at(10, 30 * MIN + LATE_FIXED_MS),
      },
    ]);
    // A millisecond sooner it is on time.
    const sooner = report({
      hours,
      plays: withTen([
        of("signal", at(10), 5 * S),
        ...music(at(10, 5 * S), at(10, 30 * MIN + LATE_FIXED_MS - 1)),
        of("ident", at(10, 30 * MIN + LATE_FIXED_MS - 1), 5 * S),
        ...music(at(10, 30 * MIN + LATE_FIXED_MS + 5 * S), at(11)),
      ]),
    });
    expect(sooner.totals).toMatchObject({ starts: 2, late: 0 });
    expect(sooner.starts).toEqual([]);
  });

  test("a soft start waits for what is on air: it is late from five minutes, and never for being early", () => {
    const hours = [
      hourOf(10, [
        entry("early", "item", soft(10 * MIN)),
        entry("waited", "item", soft(20 * MIN)),
        entry("long", "item", soft(40 * MIN)),
      ]),
    ];
    const told = report({
      hours,
      plays: withTen([
        ...music(at(10), at(10, 9 * MIN)),
        of("early", at(10, 9 * MIN)),
        ...music(at(10, 12 * MIN), at(10, 24 * MIN)),
        of("waited", at(10, 20 * MIN + LATE_SOFT_MS - 1), SONG),
        ...music(at(10, 28 * MIN), at(10, 45 * MIN)),
        of("long", at(10, 40 * MIN + LATE_SOFT_MS)),
        ...music(at(10, 48 * MIN), at(11)),
      ]),
    });
    expect(told.totals).toMatchObject({ starts: 3, late: 1, notStarted: 0 });
    expect(told.starts.map((start) => [start.entryId, start.start, start.startedAt])).toEqual([
      ["long", "soft", at(10, 40 * MIN + LATE_SOFT_MS)],
    ]);
  });

  test("the first clip of a break or of a bulletin is its start", () => {
    const told = report({
      hours: [hourOf(10, [entry("news", "bulletin", fixed(0)), entry("ads", "break", fixed(30 * MIN))])],
      plays: withTen([
        play(at(10), 5 * S, { entryId: "news", part: "intro" }),
        play(at(10, 5 * S), 3 * MIN, { entryId: "news", part: "bulletin" }),
        ...music(at(10, 3 * MIN + 5 * S), at(10, 30 * MIN)),
        of("ads:open", at(10, 30 * MIN), 3 * S),
        of("ads:plc_1", at(10, 30 * MIN + 3 * S), 20 * S),
        ...music(at(10, 30 * MIN + 23 * S), at(11)),
      ]),
    });
    expect(told.totals).toMatchObject({ starts: 2, late: 0, notStarted: 0 });
  });

  test("when the entry did not air, what followed it may have taken its time", () => {
    const hours = [
      hourOf(10, [
        entry("signal", "item", fixed(0)),
        entry("spare", "item", { reserve: true, offsetMs: null }),
        entry("first", "item", { offsetMs: 5 * S }),
        entry("ident", "item", fixed(30 * MIN)),
        entry("second", "item", { offsetMs: 30 * MIN + 5 * S }),
      ]),
    ];
    // The time signal has no audio: the song after it starts on the hour, and the start is kept.
    // The ident is gone too, and what followed it came a minute late: that start was not kept.
    const told = report({
      hours,
      plays: withTen([
        of("first", at(10)),
        ...music(at(10, SONG), at(10, 30 * MIN)),
        of("second", at(10, 31 * MIN)),
        ...music(at(10, 34 * MIN), at(11)),
      ]),
    });
    expect(told.totals).toMatchObject({ starts: 2, late: 0, notStarted: 1, gaps: 1 });
    expect(told.starts).toEqual([{ entryId: "ident", start: "fixed", plannedAt: at(10, 30 * MIN), startedAt: null }]);
  });

  test("a start that nothing took did not start: the next timed entry has its own time", () => {
    const hours = [
      hourOf(10, [
        entry("signal", "item", fixed(0)),
        entry("first", "item", { offsetMs: 5 * S }),
        entry("ident", "item", fixed(30 * MIN)),
        entry("last", "item", fixed(59 * MIN)),
      ]),
    ];
    const told = report({
      hours,
      // The box was off until the ident.
      plays: [
        ...music(at(-1), at(9, 50 * MIN)),
        of("ident", at(10, 30 * MIN), 5 * S),
        ...music(at(10, 30 * MIN + 5 * S), at(25)),
      ],
    });
    expect(told.totals).toMatchObject({ starts: 3, late: 0, notStarted: 2 });
    expect(told.starts).toEqual([
      { entryId: "signal", start: "fixed", plannedAt: at(10), startedAt: null },
      { entryId: "last", start: "fixed", plannedAt: at(10, 59 * MIN), startedAt: null },
    ]);
  });

  test("an entry in reserve with a time is not judged, and neither is an hour the log has not passed", () => {
    const hours = [
      hourOf(10, [
        entry("spare", "break", { start: { kind: "fixed", offsetMs: 20 * MIN }, reserve: true, offsetMs: null }),
      ]),
      hourOf(23, [entry("late", "item", fixed(0))]),
    ];
    const told = report({
      hours,
      plays: music(at(-1), at(23, 30 * MIN)),
      log: { from: at(-48), to: at(23, 30 * MIN) },
      nextAfter: null,
    });
    expect(told.totals).toMatchObject({ starts: 0, late: 0, notStarted: 0 });
  });

  test("an hour before the box's first play is not judged", () => {
    const hours = [hourOf(5, [entry("before", "item", fixed(0))]), hourOf(7, [entry("after", "item", fixed(0))])];
    const told = report({
      hours,
      log: { from: at(5, 30 * MIN), to: at(72) },
      reachBefore: null,
      plays: [...music(at(5, 30 * MIN), at(7)), of("after", at(7)), ...music(at(7, SONG), at(25))],
    });
    expect(told.totals).toMatchObject({ starts: 1, late: 0, notStarted: 0 });
  });
});

describe("files that broke on air, and the size of the lists", () => {
  test("a clip the box said failed after it had sounded is told with how long it played", () => {
    const told = report({
      plays: [
        ...music(at(-1), at(9)),
        play(at(9), 40 * S, { ending: "failed" }),
        // A cut song is no fault of its file.
        play(at(9, 40 * S), 20 * S, { ending: "trimmed" }),
        ...music(at(9, MIN), at(25)),
      ],
    });
    expect(told.broken).toEqual([{ playId: "p32400000", at: at(9), playedMs: 40 * S }]);
    expect(told.totals).toMatchObject({ broken: 1 });
  });

  test("a list holds the newest of its kind, the counts are of all", () => {
    const plays = Array.from({ length: QUALITY_LISTED + 100 }, (_, index) => play(at(0, index * 2 * MIN), MIN));
    const told = report({ plays, reachBefore: at(0), nextAfter: at(25) });
    // The last minute's gap runs to the play after the day.
    expect(told.totals.gaps).toBe(QUALITY_LISTED + 100);
    expect(told.gaps).toHaveLength(QUALITY_LISTED);
    expect(told.gaps.at(-1)?.to).toBe(at(25));
    expect(told.gaps[0]?.from).toBe(at(0, 100 * 2 * MIN + MIN));
  });

  test("no days, no report", () => {
    expect(airQuality({ days: [], log: null, plays: [], reachBefore: null, nextAfter: null, hours: [] })).toEqual({
      covered: null,
      days: [],
      totals: NOTHING,
      gaps: [],
      emergencies: [],
      bulletins: [],
      starts: [],
      broken: [],
    });
  });
});
