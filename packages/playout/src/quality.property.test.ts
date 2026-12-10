import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  QUALITY_GAP_MS,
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

/** The report is cheap to make: enough scenes that every rule is met many times. */
const RUNS = 400;

/** What an arbitrary makes. */
type Made<T> = T extends fc.Arbitrary<infer Value> ? Value : never;

const dayOf = (index: number): QualityDay => ({
  day: `2026-12-${String(9 + index).padStart(2, "0")}`,
  startsAt: at(24 * index),
  endsAt: at(24 * (index + 1)),
});

const planned = fc.record({
  kind: fc.constantFrom("item" as const, "item" as const, "bulletin" as const, "break" as const),
  pin: fc.constantFrom("follow" as const, "follow" as const, "fixed" as const, "soft" as const),
  reserve: fc.constantFrom(false, false, false, true),
  lengthMs: fc.integer({ min: 0, max: 20 * MIN }),
});

const clip = fc.record({
  /** Mostly none; sometimes a moment, sometimes long enough to be a gap. */
  pauseMs: fc.oneof(
    { weight: 6, arbitrary: fc.constant(0) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 2 * QUALITY_GAP_MS }) },
    { weight: 1, arbitrary: fc.integer({ min: QUALITY_GAP_MS, max: 9 * HOUR }) },
  ),
  lengthMs: fc.integer({ min: 1, max: 5 * HOUR }),
  part: fc.constantFrom(
    "clip" as const,
    "clip" as const,
    "clip" as const,
    "filler" as const,
    "filler" as const,
    "intro" as const,
    "bulletin" as const,
    "stale_bulletin" as const,
    "fallback" as const,
  ),
  ending: fc.constantFrom("complete" as const, "complete" as const, "trimmed" as const, "failed" as const),
  /** Which entry of the plan it names, by its place among all of them; past the end is none of them. */
  names: fc.nat({ max: 24 }),
  /** A clip of a break names its entry with its part. */
  inBreak: fc.boolean(),
});

const scene = fc.record({
  days: fc.integer({ min: 1, max: 3 }),
  /** How long before the first day the log begins: with or without plays before it. */
  leadMs: fc.integer({ min: 0, max: 30 * HOUR }),
  earlier: fc.boolean(),
  later: fc.boolean(),
  clips: fc.array(clip, { maxLength: 60 }),
  /** Hours of the days that have a plan, by their place in them, with their entries. */
  hours: fc.uniqueArray(fc.record({ hour: fc.nat({ max: 71 }), entries: fc.array(planned, { maxLength: 6 }) }), {
    maxLength: 8,
    selector: (hour) => hour.hour,
  }),
});

/** The scene as the report is given it: a log that is one line of plays, and the hours' plans. */
function inputOf(made: Made<typeof scene>): QualityInput {
  const days = Array.from({ length: made.days }, (_, index) => dayOf(index));
  const hours: PlannedQualityHour[] = made.hours
    .filter((hour) => hour.hour < 24 * made.days)
    .map((hour) => {
      let offset = 0;
      return {
        startsAt: at(hour.hour),
        entries: hour.entries.map((entry, index): PlannedQualityEntry => {
          const row: PlannedQualityEntry = {
            id: `h${String(hour.hour)}e${String(index)}`,
            kind: entry.kind,
            start: entry.pin === "follow" ? { kind: "follow" } : { kind: entry.pin, offsetMs: offset },
            reserve: entry.reserve,
            offsetMs: entry.reserve ? null : offset,
          };
          if (!entry.reserve) offset = Math.min(offset + entry.lengthMs, HOUR - 1);
          return row;
        }),
      };
    });
  const entries = hours.flatMap((hour) => hour.entries);

  const begins = at(0) - made.leadMs;
  let clock = begins;
  const plays = made.clips.map((one, index): LoggedPlay => {
    clock += one.pauseMs;
    const named = one.part === "filler" ? undefined : entries[one.names];
    const play: LoggedPlay = {
      id: `p${String(index)}`,
      startedAt: clock,
      endedAt: clock + one.lengthMs,
      entryId: named === undefined ? null : one.inBreak ? `${named.id}:x` : named.id,
      part: one.part,
      ending: one.ending,
    };
    clock += one.lengthMs;
    return play;
  });
  const reachBefore = made.earlier ? begins : null;
  const nextAfter = made.later ? clock + 2 * QUALITY_GAP_MS : null;
  const from = made.earlier ? begins - HOUR : (plays[0]?.startedAt ?? nextAfter);
  return {
    days,
    log: from === null ? null : { from, to: nextAfter === null ? clock : nextAfter + MIN },
    plays,
    reachBefore,
    nextAfter,
    hours,
  };
}

const COUNTS = Object.keys(
  airQuality(inputOf({ days: 1, leadMs: 0, earlier: false, later: false, clips: [], hours: [] })).totals,
);

/** A count by its name, as the report gives it. */
const countOf = (counts: QualityCounts, key: string): number =>
  Object.entries(counts).find(([name]) => name === key)?.[1] ?? Number.NaN;

describe("the on-air quality report, for any log and any plan", () => {
  test("the totals are the days added up, and no day has more trouble than time", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const told = airQuality(input);
        expect(told.days.map((day) => day.day)).toEqual(input.days.map((day) => day.day));
        expect(COUNTS).toHaveLength(13);
        for (const key of COUNTS) {
          expect(countOf(told.totals, key)).toBe(told.days.reduce((sum, day) => sum + countOf(day, key), 0));
        }
        for (const [index, day] of told.days.entries()) {
          for (const key of COUNTS) expect(countOf(day, key)).toBeGreaterThanOrEqual(0);
          const length = (input.days[index]?.endsAt ?? 0) - (input.days[index]?.startsAt ?? 0);
          expect(day.coveredMs).toBeLessThanOrEqual(length);
          // A gap and the emergency list never share a moment, and both lie where the log reaches.
          expect(day.gapMs + day.emergencyMs).toBeLessThanOrEqual(day.coveredMs);
          expect(day.late + day.notStarted).toBeLessThanOrEqual(day.starts);
        }
      }),
      { numRuns: RUNS },
    );
  });

  test("a gap is five seconds or more in which no play is on air, and gaps come in order", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const told = airQuality(input);
        const first = input.days[0]?.startsAt ?? 0;
        const last = input.days.at(-1)?.endsAt ?? 0;
        let before = Number.NEGATIVE_INFINITY;
        for (const gap of told.gaps) {
          expect(gap.to - gap.from).toBeGreaterThanOrEqual(QUALITY_GAP_MS);
          expect(gap.to).toBeGreaterThan(first);
          expect(gap.from).toBeLessThan(last);
          expect(gap.from).toBeGreaterThanOrEqual(before);
          before = gap.to;
          for (const play of input.plays) {
            expect(play.endedAt <= gap.from || play.startedAt >= gap.to).toBe(true);
          }
        }
        expect(told.gaps).toHaveLength(told.totals.gaps);
      }),
      { numRuns: RUNS },
    );
  });

  test("everything listed is counted, and only timed starts and planned bulletins of judged hours are held against the plan", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const told = airQuality(input);
        expect(told.emergencies).toHaveLength(told.totals.emergencies);
        expect(told.broken).toHaveLength(told.totals.broken);
        expect(told.bulletins).toHaveLength(told.totals.stale + told.totals.fallbacks + told.totals.missing);
        expect(told.starts).toHaveLength(told.totals.late + told.totals.notStarted);
        const hourOf = (entryId: string) =>
          input.hours.find((hour) => hour.entries.some((entry) => entry.id === entryId));
        const judged = [
          ...told.starts.map((start) => start.entryId),
          ...told.bulletins.flatMap((one) => (one.what === "missing" && one.entryId !== null ? [one.entryId] : [])),
        ];
        for (const entryId of judged) {
          const hour = hourOf(entryId);
          const entry = hour?.entries.find((one) => one.id === entryId);
          expect(entry?.reserve).toBe(false);
          expect(told.covered).not.toBeNull();
          expect(hour?.startsAt ?? 0).toBeGreaterThanOrEqual(told.covered?.from ?? 0);
          expect((hour?.startsAt ?? 0) + HOUR).toBeLessThanOrEqual(told.covered?.to ?? 0);
        }
        for (const start of told.starts) {
          expect(hourOf(start.entryId)?.entries.find((one) => one.id === start.entryId)?.start.kind).toBe(start.start);
        }
      }),
      { numRuns: RUNS },
    );
  });

  test("the same log gives the same report, in whatever order its plays are given", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const told = airQuality(input);
        expect(airQuality(input)).toEqual(told);
        expect(airQuality({ ...input, plays: input.plays.toReversed() })).toEqual(told);
      }),
      { numRuns: RUNS },
    );
  });

  test("a day has the same time of gaps and of the emergency list, and the same plays, alone or among its neighbours", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const together = airQuality(input);
        for (const [index, day] of input.days.entries()) {
          const alone = airQuality({ ...input, days: [day] }).days[0];
          const among = together.days[index];
          for (const key of ["coveredMs", "gapMs", "emergencyMs", "bulletins", "stale", "fallbacks", "broken"]) {
            expect(alone === undefined ? Number.NaN : countOf(alone, key)).toBe(
              among === undefined ? Number.NaN : countOf(among, key),
            );
          }
        }
      }),
      { numRuns: RUNS },
    );
  });
});
