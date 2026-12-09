import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { ON_AIR_NEXT, onAirView, type OnAirInput, type PlannedRow, type ToldEnd, type ToldStart } from "./on-air.ts";
import { at, HOUR } from "./testing.ts";

const H = at(14);
const MIN = 60_000;

/** What an arbitrary makes. */
type Made<T> = T extends fc.Arbitrary<infer Value> ? Value : never;

/** What the box did with one entry of the plan before the moment looked at. */
type Did = "played" | "cut" | "broke" | "nothing";

const planned = fc.record({
  kind: fc.constantFrom("item" as const, "item" as const, "item" as const, "bulletin" as const, "break" as const),
  pin: fc.constantFrom("follow" as const, "follow" as const, "follow" as const, "fixed" as const, "soft" as const),
  reserve: fc.boolean(),
  /** One in five is an entry the day log left out; what the box says of it is believed all the same. */
  leftOut: fc.constantFrom(false, false, false, false, true),
  durationMs: fc.integer({ min: 0, max: 9 * MIN }),
  did: fc.constantFrom<Did>("played", "played", "played", "cut", "broke", "nothing"),
  /** How long it really played, for one that did. */
  playedMs: fc.integer({ min: 1, max: 9 * MIN }),
});

const scene = fc.record({
  hour: fc.array(planned, { maxLength: 14 }),
  nextHour: fc.option(fc.array(planned, { maxLength: 6 })),
  /** As many entries of the hour are behind us; the one after them may be on air. */
  done: fc.nat({ max: 14 }),
  onAir: fc.boolean(),
  /** How long the clip on air is, when the library says. */
  lengthMs: fc.option(fc.integer({ min: 1, max: 9 * MIN })),
  /** How far into the clip on air, or past the last thing told, the moment looked at is. */
  sinceMs: fc.integer({ min: 0, max: 12 * MIN }),
  /** Clips of the emergency list that aired in the hour, by how far into it. */
  spare: fc.array(fc.integer({ min: 0, max: HOUR - 1 }), { maxLength: 3 }),
  heardAgoMs: fc.option(fc.integer({ min: 0, max: 5 * MIN })),
});

/** The plan of an hour: entries one after the other, fixed and soft starts at times that go up. */
function planOf(startsAt: number, prefix: string, entries: readonly Made<typeof planned>[]) {
  let offset = 0;
  return {
    startsAt,
    entries: entries.map((entry, index): PlannedRow => {
      const row: PlannedRow = {
        id: `${prefix}${String(index)}`,
        kind: entry.kind,
        start: entry.pin === "follow" ? { kind: "follow" } : { kind: entry.pin, offsetMs: offset },
        reserve: entry.reserve,
        offsetMs: entry.reserve ? null : offset,
        durationMs: entry.durationMs,
        leftOut: entry.leftOut,
      };
      if (!entry.reserve) offset += entry.durationMs;
      return row;
    }),
  };
}

/** The scene as the cloud would see it: the plans, and what the box told up to the moment. */
function inputOf(made: Made<typeof scene>): OnAirInput {
  const hour = planOf(H, "e", made.hour);
  const nextHour = made.nextHour === null ? null : planOf(H + HOUR, "n", made.nextHour);
  const ended: ToldEnd[] = [];
  let clock = H;
  const done = Math.min(made.done, hour.entries.length);
  for (const [index, row] of hour.entries.slice(0, done).entries()) {
    const did = made.hour[index]?.did ?? "nothing";
    if (did === "nothing") continue;
    const playedMs = did === "broke" ? 0 : (made.hour[index]?.playedMs ?? 1);
    const part = row.kind === "bulletin" ? "bulletin" : "clip";
    ended.push({
      at: clock,
      entryId: row.kind === "break" ? `${row.id}:plc_1` : row.id,
      part,
      itemId: `itm_${row.id}`,
      editionId: null,
      playedMs,
      ending: did === "broke" ? "failed" : did === "cut" ? "trimmed" : "complete",
    });
    clock += playedMs + 1;
  }
  for (const offset of made.spare) {
    ended.push({
      at: H + offset,
      entryId: null,
      part: "filler",
      itemId: "itm_spare",
      editionId: null,
      playedMs: 1000,
      ending: "trimmed",
    });
  }
  const live = made.onAir ? hour.entries[done] : undefined;
  // A start comes after everything that ended.
  const lastEnd = Math.max(clock, ...ended.map((end) => end.at + 1));
  const started: ToldStart | null =
    live === undefined
      ? null
      : {
          at: lastEnd,
          entryId: live.kind === "break" ? `${live.id}:open` : live.id,
          part: "clip",
          itemId: `itm_${live.id}`,
          editionId: null,
        };
  const now = lastEnd + made.sinceMs;
  return {
    now,
    hourStartsAt: H,
    hourEndsAt: H + HOUR,
    hour,
    nextHour,
    started,
    startedLengthMs: started === null ? null : made.lengthMs,
    ended,
    heardAt: made.heardAgoMs === null ? null : now - made.heardAgoMs,
  };
}

describe("what the On air screen is given", () => {
  test("holds every entry of the hour once, in the plan's order, with what aired besides", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const seen = onAirView(input);
        expect(seen.rows.flatMap((row) => (row.planned === null ? [] : [row.planned.id]))).toEqual(
          (input.hour?.entries ?? []).map((row) => row.id),
        );
        // Every clip of the emergency list that aired in the hour is a row.
        expect(seen.rows.filter((row) => row.emergency).length).toBe(made.spare.length);
        // Rows that went on air are in the order they did.
        const times = seen.rows.flatMap((row) => (row.startedAt === null ? [] : [row.startedAt]));
        expect(times).toEqual(times.toSorted((a, b) => a - b));
      }),
      { numRuns: 300 },
    );
  });

  test("has one clip on air at most, and never calls an entry skipped that may still come", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const seen = onAirView(input);
        const onAir = seen.rows.filter((row) => row.state === "on_air");
        expect(onAir.length).toBeLessThanOrEqual(1);
        expect(seen.current === null).toBe(input.started === null);
        if (seen.current !== null && seen.current.planned !== null) {
          expect(onAir.map((row) => row.planned)).toEqual([seen.current.planned]);
        }
        const ofPlan = seen.rows.filter((row) => row.planned !== null);
        const lastHeard = ofPlan.findLastIndex((row) => row.state !== "queued" && row.state !== "skipped");
        for (const [index, row] of ofPlan.entries()) {
          if (row.state === "skipped") expect(index).toBeLessThan(lastHeard);
          if (row.state === "queued") expect(index).toBeGreaterThan(lastHeard);
        }
      }),
      { numRuns: 300 },
    );
  });

  test("expects only what is queued, given to the box and not in reserve, never before now, and never out of order", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        const seen = onAirView(input);
        const expected = seen.rows.filter((row) => row.expectedAt !== null);
        for (const row of expected) {
          expect(row.state).toBe("queued");
          expect(row.planned?.reserve).toBe(false);
          expect(row.planned?.leftOut).toBe(false);
          expect(row.expectedAt).toBeGreaterThanOrEqual(input.now);
        }
        const times = [...expected, ...seen.next].map((row) => row.expectedAt ?? 0);
        const ofHour = times.slice(0, expected.length);
        expect(ofHour).toEqual(ofHour.toSorted((a, b) => a - b));
        // What is next is the first of them, in order, and goes on into the hour after.
        expect(seen.next.length).toBeLessThanOrEqual(ON_AIR_NEXT);
        expect(seen.next.slice(0, expected.length)).toEqual(expected.slice(0, ON_AIR_NEXT));
        const next = seen.next.map((row) => row.expectedAt ?? 0);
        expect(next).toEqual(next.toSorted((a, b) => a - b));
        // The clip on air never ends later for being cut.
        if (seen.current?.cut === true && input.startedLengthMs !== null && seen.current.endsAt !== null) {
          expect(seen.current.endsAt).toBeLessThan(seen.current.at + input.startedLengthMs);
        }
      }),
      { numRuns: 300 },
    );
  });

  test("is the same for the same input", () => {
    fc.assert(
      fc.property(scene, (made) => {
        const input = inputOf(made);
        expect(onAirView(input)).toEqual(onAirView(structuredClone(input)));
      }),
      { numRuns: 100 },
    );
  });
});
