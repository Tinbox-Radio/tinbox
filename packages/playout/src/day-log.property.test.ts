import { describe, expect, test } from "bun:test";
import { breakKey, numberedBreaks } from "@tinbox/ads";
import { DayLog } from "@tinbox/contract";
import * as fc from "fast-check";
import { buildDayLog } from "./day-log.ts";
import type { BreakSpot, DayInput, PlannedEntry, PlannedHour, PlayItem } from "./model.ts";
import { at, audio, DAY, feed, song, TARGET, ZONE } from "./testing.ts";

/** A small library: some items have no file, one cannot be read, one has no cue points, one is put away. */
const LIBRARY: PlayItem[] = [
  song("s1"),
  song("s2"),
  song("s3", { cueInMs: null, segueMs: null, cueOutMs: null }),
  song("nofile", { audio: null }),
  song("broken", { audio: audio("broken", { faults: ["unreadable"] }) }),
  song("away", { archived: true }),
  song("spot1", { segueMs: 29_000, cueOutMs: 30_000 }),
  song("spot2", { segueMs: 19_000, cueOutMs: 20_000 }),
  song("jingle", { segueMs: 4_000, cueOutMs: 5_000 }),
];
const ITEM_IDS = [...LIBRARY.map((item) => item.id), "gone"];

const start = fc.oneof(
  { weight: 5, arbitrary: fc.constant({ kind: "follow" as const }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("fixed" as const), offsetMs: fc.integer({ min: 0, max: 3_599_999 }) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("soft" as const), offsetMs: fc.integer({ min: 0, max: 3_599_999 }) }),
  },
);

const entry = fc
  .record({
    start,
    reserve: fc.boolean(),
    what: fc.oneof(
      { weight: 5, arbitrary: fc.record({ kind: fc.constant("item" as const), itemId: fc.constantFrom(...ITEM_IDS) }) },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant("bulletin" as const),
          feedId: fc.constantFrom("fed_news", "fed_weather", "fed_gone"),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({ kind: fc.constant("break" as const), breakTypeId: fc.constantFrom("brk_a", "brk_b") }),
      },
    ),
  })
  .map(({ start: own, reserve, what }) => ({ start: own, reserve, offsetMs: reserve ? null : 0, ...what }));

const dayInput = fc
  .record({
    hours: fc.uniqueArray(
      fc.record({ hour: fc.integer({ min: 0, max: 23 }), entries: fc.array(entry, { maxLength: 12 }) }),
      { selector: (hour) => hour.hour, maxLength: 24 },
    ),
    scheduledBefore: fc.boolean(),
    spotsPerBreak: fc.array(fc.array(fc.constantFrom("spot1", "spot2", "nofile", "away"), { maxLength: 3 }), {
      minLength: 1,
      maxLength: 8,
    }),
  })
  .map(({ hours, scheduledBefore, spotsPerBreak }): DayInput => {
    let made = 0;
    const planned: PlannedHour[] = hours.map(({ hour, entries }) => ({
      startsAt: at(hour),
      entries: entries.map((one): PlannedEntry => ({ ...one, id: `e${made++}` })),
    }));
    const spots = new Map<string, BreakSpot[]>();
    let breaks = 0;
    for (const hour of planned) {
      for (const found of numberedBreaks(hour.entries)) {
        const list = spotsPerBreak[breaks++ % spotsPerBreak.length] ?? [];
        spots.set(
          breakKey({ hourStartsAt: hour.startsAt, breakTypeId: found.breakTypeId, ordinal: found.ordinal }),
          list.map((itemId, place) => ({ id: `p${breaks}x${place}`, itemId })),
        );
      }
    }
    return {
      stationId: "stn_test",
      date: DAY,
      timeZone: ZONE,
      hours: planned,
      scheduledBefore,
      items: new Map(LIBRARY.map((item) => [item.id, item])),
      feeds: new Map([
        ["fed_news", feed("fed_news", { fresh: { rule: "max_age", minutes: 30 }, introItemId: "jingle" })],
        ["fed_weather", feed("fed_weather", { fallback: "item", fallbackItemId: "nofile" })],
      ]),
      breakTypes: new Map([
        ["brk_a", { id: "brk_a", openItemId: "jingle", closeItemId: null }],
        ["brk_b", { id: "brk_b", openItemId: null, closeItemId: "nofile" }],
      ]),
      spots,
      target: TARGET,
    };
  });

describe("whatever a day's schedule holds", () => {
  test("the log is one a box takes, and names only files the day lists", () => {
    fc.assert(
      fc.property(dayInput, (input) => {
        const built = buildDayLog(input);
        const log = DayLog.parse({ ...built.log, version: 1 });

        const ids = log.entries.map((one) => one.id);
        expect(new Set(ids).size).toBe(ids.length);

        const listed = new Set(built.files.map((file) => file.sha256));
        const named = new Set<string>();
        for (const one of log.entries) {
          if (one.kind === "clip") named.add(one.clip.sha256);
          else {
            for (const part of [one.intro, one.outro, one.fallback.kind === "clip" ? one.fallback.clip : null]) {
              if (part) named.add(part.sha256);
            }
          }
        }
        expect([...named].toSorted()).toEqual([...listed].toSorted());
        // Never a file that cannot play, nor that of an item that is put away.
        expect(listed.has(audio("broken").sha256)).toBe(false);
        expect(listed.has(audio("away").sha256)).toBe(false);
      }),
      { numRuns: 300 },
    );
  });

  test("entries stay in the order of the schedule, and every clip of an item is its schedule entry", () => {
    fc.assert(
      fc.property(dayInput, (input) => {
        const built = buildDayLog(input);
        const order = input.hours
          .toSorted((a, b) => a.startsAt - b.startsAt)
          .flatMap((hour) => hour.entries.map((one) => one.id));
        const places = built.log.entries.map((one) => order.indexOf(one.id.split(":")[0] ?? ""));
        expect(places.every((place) => place >= 0)).toBe(true);
        expect(places).toEqual(places.toSorted((a, b) => a - b));
      }),
      { numRuns: 300 },
    );
  });

  test("an hour that does not go on from a scheduled hour never starts by following", () => {
    fc.assert(
      fc.property(dayInput, (input) => {
        const built = buildDayLog(input);
        const hours = input.hours.toSorted((a, b) => a.startsAt - b.startsAt);
        for (const [index, hour] of hours.entries()) {
          const before = hours[index - 1];
          const goesOn = before
            ? before.startsAt + 3_600_000 === hour.startsAt
            : input.scheduledBefore && hour.startsAt === at(0);
          if (goesOn) continue;
          // The first entry of the hour that is in the log and not in reserve.
          const first = built.log.entries.find(
            (one) => !one.reserve && hour.entries.some((planned) => planned.id === one.id.split(":")[0]),
          );
          if (first) expect(first.start.kind).toBe("fixed");
        }
      }),
      { numRuns: 300 },
    );
  });

  test("the same day twice gives the same log", () => {
    fc.assert(
      fc.property(dayInput, (input) => {
        expect(buildDayLog(input)).toEqual(buildDayLog(input));
      }),
      { numRuns: 50 },
    );
  });
});
