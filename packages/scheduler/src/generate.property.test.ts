import { expect, test } from "bun:test";
import * as fc from "fast-check";
import { fitCost, generate, retime } from "./generate.ts";
import {
  HOUR_MS,
  type Clock,
  type ClockElement,
  type GenerateInput,
  type HourRequest,
  type LibraryItem,
  type Start,
} from "./model.ts";
import { MINUTE, MONDAY } from "./testing.ts";

/**
 * Whatever the library, the clocks and the rules: these hold for every generated hour.
 */

const CATEGORIES = ["a", "b", "c"] as const;
const categories = [
  { id: "a", parentId: null },
  { id: "b", parentId: "a" },
  { id: "c", parentId: null },
];

const item = (index: number): fc.Arbitrary<LibraryItem> =>
  fc.record({
    id: fc.constant(`item${index}`),
    kind: fc.constantFrom<LibraryItem["kind"]>("song", "song", "song", "jingle"),
    titleKey: fc.constantFrom("t1", "t2", "t3", "t4", "t5", "t6"),
    artistIds: fc.uniqueArray(fc.constantFrom("x", "y", "z", "w"), { minLength: 1, maxLength: 2 }),
    categoryIds: fc.uniqueArray(fc.constantFrom(...CATEGORIES), { minLength: 1, maxLength: 2 }),
    durationMs: fc.integer({ min: 5_000, max: 9 * MINUTE }),
    hours: fc.option(
      fc.array(fc.constantFrom("0", "1"), { minLength: 168, maxLength: 168 }).map((bits) => bits.join("")),
      { nil: null, freq: 4 },
    ),
  });

const start: fc.Arbitrary<Start> = fc.oneof(
  { weight: 6, arbitrary: fc.constant<Start>({ kind: "follow" }) },
  {
    weight: 1,
    arbitrary: fc.integer({ min: 0, max: 59 }).map((m): Start => ({ kind: "fixed", offsetMs: m * MINUTE })),
  },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 59 }).map((m): Start => ({ kind: "soft", offsetMs: m * MINUTE })) },
);

/** How long a bulletin or a break is. One in five is empty: a break without spots. */
const length = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 1000, max: 5 * MINUTE }) },
  { weight: 1, arbitrary: fc.constant(0) },
);

const element = (items: number): fc.Arbitrary<ClockElement> =>
  fc.oneof(
    {
      weight: 6,
      arbitrary: fc.record({
        kind: fc.constant("category" as const),
        categoryIds: fc.uniqueArray(fc.constantFrom(...CATEGORIES, "nothing"), { minLength: 1, maxLength: 2 }),
        start,
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant("item" as const),
        itemId: fc.integer({ min: 0, max: items }).map((index) => `item${index}`),
        start,
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant("bulletin" as const),
        feedId: fc.constant("news"),
        durationMs: length,
        start,
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant("break" as const),
        breakTypeId: fc.constant("ads"),
        durationMs: length,
        start,
      }),
    },
  );

const input: fc.Arbitrary<GenerateInput> = fc
  .integer({ min: 0, max: 25 })
  .chain((count) =>
    fc.record({
      items: fc.tuple(...Array.from({ length: count }, (_, index) => item(index))),
      clocks: fc.array(
        fc.array(element(count), { maxLength: 30 }).map((elements): Clock => ({ id: "clock", elements })),
        { minLength: 1, maxLength: 3 },
      ),
      hourCount: fc.integer({ min: 1, max: 6 }),
      gapAfter: fc.option(fc.integer({ min: 0, max: 5 }), { nil: null }),
      endsWith: fc.constantFrom<HourRequest["endsWith"]>("cut", "overrun"),
      lastPlayed: fc.array(fc.tuple(fc.integer({ min: 0, max: count }), fc.integer({ min: 1, max: 500 }))),
      around: fc.array(fc.tuple(fc.integer({ min: 0, max: count }), fc.integer({ min: -180, max: 540 }))),
      artistSeparation: fc.constantFrom(0, 30, 120),
      titleSeparation: fc.constantFrom(0, 30, 120),
      spread: fc.constantFrom(0, 0, 10, 50),
      enforceDayParts: fc.boolean(),
      seed: fc.integer({ min: 0, max: 2 ** 31 }),
      carryInMs: fc.integer({ min: 0, max: 5 * MINUTE }),
    }),
  )
  .map((made): GenerateInput => {
    const hours: HourRequest[] = [];
    let n = 0;
    for (let index = 0; index < made.hourCount; index++) {
      hours.push({
        startsAt: MONDAY + n * HOUR_MS,
        weekHour: n % 168,
        clock: made.clocks[index % made.clocks.length] ?? null,
        endsWith: made.endsWith,
        pins: null,
        added: null,
      });
      n += made.gapAfter === index ? 3 : 1;
    }
    return {
      library: { items: made.items, categories },
      rules: {
        artistSeparationMs: made.artistSeparation * MINUTE,
        titleSeparationMs: made.titleSeparation * MINUTE,
        rotationSpreadPct: made.spread,
        enforceDayParts: made.enforceDayParts,
      },
      hours,
      lastPlayed: new Map(made.lastPlayed.map(([index, ago]) => [`item${index}`, MONDAY - ago * MINUTE])),
      around: made.around.map(([index, minutes]) => ({ itemId: `item${index}`, at: MONDAY + minutes * MINUTE })),
      seed: made.seed,
      carryInMs: made.carryInMs,
    };
  });

test("the same input and seed give the same hours, and the input is left as it was", () => {
  fc.assert(
    fc.property(input, (given) => {
      const before = JSON.stringify({ ...given, lastPlayed: [...given.lastPlayed] });
      const first = generate(given);
      expect(JSON.stringify({ ...given, lastPlayed: [...given.lastPlayed] })).toBe(before);
      expect(generate(given)).toEqual(first);
    }),
    { numRuns: 200 },
  );
});

test("every hour is laid out in order, inside the hour, with reserves marked", () => {
  fc.assert(
    fc.property(input, (given) => {
      const hours = generate(given);
      expect(hours).toHaveLength(given.hours.length);
      for (const [index, hour] of hours.entries()) {
        const request = given.hours[index];
        expect(hour.startsAt).toBe(request?.startsAt ?? -1);
        let previousOffset = -1;
        let previousElement = -1;
        let previousAired = -1;
        let end = hour.carryInMs;
        const elements = request?.clock?.elements ?? [];
        for (const entry of hour.entries) {
          // Nobody added anything: every entry fills a place of the clock.
          expect(entry.added).toBeNull();
          const place = entry.element ?? -1;
          // One entry at most for an element, in the clock's order.
          expect(place).toBeGreaterThan(previousElement);
          previousElement = place;
          expect(entry.reserve).toBe(entry.offsetMs === null);
          expect(entry.durationMs).toBeGreaterThanOrEqual(0);
          if (entry.offsetMs === null) continue;
          expect(entry.offsetMs).toBeGreaterThanOrEqual(previousOffset);
          expect(entry.offsetMs).toBeLessThan(HOUR_MS);
          // Only a fixed element cuts what is on air, and it keeps its time even when it has
          // nothing to play itself.
          const from = previousAired;
          const cut = elements.some((listed, at) => at > from && at <= place && listed.start.kind === "fixed");
          if (!cut) expect(entry.offsetMs).toBeGreaterThanOrEqual(end);
          previousAired = place;
          previousOffset = entry.offsetMs;
          end = entry.offsetMs + entry.durationMs;
        }
        // A fixed element moves the clock even when it has nothing to play, so the plain sums
        // below only hold for clocks without one.
        if (elements.some((listed) => listed.start.kind === "fixed")) continue;
        expect(hour.carryOutMs).toBe(request?.endsWith === "overrun" ? Math.max(0, end - HOUR_MS) : 0);
        const short = hour.warnings.find((warning) => warning.kind === "short" && warning.before === "hour_end");
        expect(short !== undefined).toBe(hour.clockId !== null && end < HOUR_MS);
      }
    }),
    { numRuns: 300 },
  );
});

test("a pick breaks a rule only when it says so, and the hour repeats it as a warning", () => {
  fc.assert(
    fc.property(input, (given) => {
      const items = new Map(given.library.items.map((entry) => [entry.id, entry]));
      for (const hour of generate(given)) {
        const seen = new Set<string>();
        for (const entry of hour.entries) {
          if (entry.itemId === null) continue;
          const picked = items.get(entry.itemId);
          expect(picked).toBeDefined();
          if (entry.origin === "category") {
            const broken = entry.why?.broken ?? [];
            // The same item twice in an hour is always declared.
            if (seen.has(entry.itemId)) expect(broken).toContain("same_hour");
            const warned = hour.warnings.some(
              (warning) => warning.kind === "rule_broken" && warning.element === entry.element,
            );
            expect(warned).toBe(!entry.reserve && broken.length > 0);
          }
          seen.add(entry.itemId);
        }
      }
    }),
    { numRuns: 300 },
  );
});

test("with no rules and no spread, every pick that airs had rested longest in its slot, or fits and stood in the first tenth", () => {
  const onlySlots = input.map((given): GenerateInput => ({
    ...given,
    rules: { artistSeparationMs: 0, titleSeparationMs: 0, rotationSpreadPct: 0, enforceDayParts: false },
  }));
  fc.assert(
    fc.property(onlySlots, (given) => {
      const parents = new Map(categories.map((category) => [category.id, category.parentId]));
      const under = (categoryId: string, slotIds: readonly string[]): boolean => {
        for (let at: string | null | undefined = categoryId; at; at = parents.get(at)) {
          if (slotIds.includes(at)) return true;
        }
        return false;
      };
      const lastPlayed = new Map(given.lastPlayed);
      for (const hour of generate(given)) {
        const inHour = new Set<string>();
        for (const entry of hour.entries) {
          if (entry.itemId === null) continue;
          if (entry.origin === "category" && !entry.reserve && entry.why?.broken.length === 0) {
            const slotIds = entry.categoryIds ?? [];
            const rested = lastPlayed.get(entry.itemId) ?? Number.NEGATIVE_INFINITY;
            let restedLonger = 0;
            for (const other of given.library.items) {
              if (inHour.has(other.id) || !other.categoryIds.some((id) => under(id, slotIds))) continue;
              if ((lastPlayed.get(other.id) ?? Number.NEGATIVE_INFINITY) < rested) restedLonger++;
            }
            // A pick taken for its length comes from the first tenth of the rotation.
            expect(restedLonger).toBeLessThanOrEqual(
              entry.why.fitted === true ? Math.ceil(entry.why.pool / 10) - 1 : 0,
            );
          }
          inHour.add(entry.itemId);
          if (!entry.reserve && entry.offsetMs !== null) lastPlayed.set(entry.itemId, hour.startsAt + entry.offsetMs);
        }
      }
    }),
    { numRuns: 300 },
  );
});

test("where every item is as long as the next, no pick is taken for its length", () => {
  const oneLength = fc
    .tuple(input, fc.integer({ min: 5_000, max: 9 * MINUTE }))
    .map(([given, durationMs]): GenerateInput => ({
      ...given,
      library: { ...given.library, items: given.library.items.map((one) => ({ ...one, durationMs })) },
    }));
  fc.assert(
    fc.property(oneLength, (given) => {
      for (const hour of generate(given)) {
        for (const entry of hour.entries) expect(entry.why?.fitted).toBeUndefined();
      }
    }),
    { numRuns: 200 },
  );
});

test("a length never costs less than nothing, and one that ends on the start costs nothing", () => {
  const time = fc.integer({ min: 0, max: 20 * MINUTE });
  fc.assert(
    fc.property(time, time, time, time, fc.boolean(), (durationMs, targetMs, a, b, last) => {
      const [shortMs, longMs] = a < b ? [a, b] : [b, a];
      expect(fitCost(durationMs, { targetMs, last }, shortMs, longMs)).toBeGreaterThanOrEqual(0);
      expect(fitCost(durationMs, { targetMs: durationMs, last }, shortMs, longMs)).toBe(0);
      // What goes past the start is what is lost, whatever else is in the pool.
      if (durationMs >= targetMs) {
        expect(fitCost(durationMs, { targetMs, last }, shortMs, longMs)).toBe(durationMs - targetMs);
      }
    }),
    { numRuns: 500 },
  );
});

test("songs of one artist that air keep their distance unless the pick says it could not", () => {
  fc.assert(
    fc.property(input, (given) => {
      const separation = given.rules.artistSeparationMs;
      if (separation === 0) return;
      const items = new Map(given.library.items.map((entry) => [entry.id, entry]));
      const plays: { at: number; artists: readonly string[] }[] = [];
      for (const play of given.around) {
        const known = items.get(play.itemId);
        if (known?.kind === "song") plays.push({ at: play.at, artists: known.artistIds });
      }
      for (const hour of generate(given)) {
        for (const entry of hour.entries) {
          if (entry.itemId === null || entry.offsetMs === null) continue;
          const picked = items.get(entry.itemId);
          if (picked?.kind !== "song") continue;
          const at = hour.startsAt + entry.offsetMs;
          const clash = plays.some(
            (play) => Math.abs(play.at - at) < separation && play.artists.some((id) => picked.artistIds.includes(id)),
          );
          if (entry.origin === "category" && clash) {
            const broken = entry.why?.broken ?? [];
            expect(broken.some((rule) => rule !== "title_separation")).toBe(true);
          }
          plays.push({ at, artists: picked.artistIds });
        }
      }
    }),
    { numRuns: 300 },
  );
});

test("an empty break or bulletin has no time, and the hour is laid out as if it were not there", () => {
  fc.assert(
    fc.property(input, (given) => {
      for (const [index, hour] of generate(given).entries()) {
        const empty = hour.entries.filter((entry) => entry.kind !== "item" && entry.durationMs === 0);
        for (const entry of empty) expect([entry.offsetMs, entry.reserve]).toEqual([null, true]);
        const rest = hour.entries.filter((entry) => !empty.includes(entry));
        const endsWith = given.hours[index]?.endsWith ?? "cut";
        const without = retime(rest, hour.carryInMs, endsWith);
        expect(without.offsets).toEqual(rest.map((entry) => entry.offsetMs));
        expect(without.carryOutMs).toBe(hour.carryOutMs);
        // And laying the whole hour out again gives what generating it gave.
        expect(retime(hour.entries, hour.carryInMs, endsWith).offsets).toEqual(
          hour.entries.map((entry) => entry.offsetMs),
        );
      }
    }),
    { numRuns: 300 },
  );
});
