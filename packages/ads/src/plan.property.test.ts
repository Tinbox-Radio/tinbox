import { expect, test } from "bun:test";
import { weekdayOf } from "@tinbox/scheduler";
import * as fc from "fast-check";
import {
  breakKey,
  POSITIONS,
  type BreakSlot,
  type Campaign,
  type CampaignRule,
  type CampaignSpot,
  type DayInput,
  type KeptSpot,
  type Position,
} from "./model.ts";
import { planDay } from "./plan.ts";
import { breakAt, hourAt, hoursOf, MONDAY, SECOND } from "./testing.ts";

/** Whatever the breaks, the campaigns and what a person locked: these hold for every planned day. */

const TYPES = ["top", "mid"] as const;
const HOURS = [6, 7, 8, 9, 10] as const;

const slots: fc.Arbitrary<BreakSlot[]> = fc
  .uniqueArray(
    fc.record({
      hour: fc.constantFrom(...HOURS),
      breakTypeId: fc.constantFrom(...TYPES),
      ordinal: fc.constantFrom(0, 1),
      maxSpots: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null }),
      maxMs: fc.option(fc.integer({ min: 20, max: 150 }), { nil: null }),
      positions: fc.subarray<Position>([...POSITIONS]),
    }),
    { minLength: 0, maxLength: 12, selector: (slot) => `${slot.hour}:${slot.breakTypeId}:${slot.ordinal}` },
  )
  .chain((list) =>
    fc.array(fc.boolean(), { minLength: list.length, maxLength: list.length }).map((closed) =>
      list
        .toSorted((a, b) => a.hour - b.hour)
        .map((slot, index) =>
          breakAt(MONDAY, slot.hour, {
            ...slot,
            maxMs: slot.maxMs === null ? null : slot.maxMs * SECOND,
            // Hours start in order, so the closed ones are the first of the day.
            closed: (closed[index] ?? false) && slot.hour <= 7,
          }),
        ),
    ),
  );

const mask: fc.Arbitrary<string> = fc
  .array(fc.constantFrom("0", "1", "1"), { minLength: 24, maxLength: 24 })
  .map((bits) => bits.join("").repeat(7));

const adSpot = (id: string): fc.Arbitrary<CampaignSpot> =>
  fc.record({
    itemId: fc.constant(id),
    share: fc.integer({ min: 1, max: 5 }),
    durationMs: fc.integer({ min: 5, max: 60 }).map((seconds) => seconds * SECOND),
    voice: fc.constantFrom(null, "an", "bert"),
    startsOn: fc.constantFrom(null, "2026-01-01", "2026-01-06"),
    endsOn: fc.constantFrom(null, "2026-01-04", "2026-12-31"),
  });

const adRule = (id: string): fc.Arbitrary<CampaignRule> =>
  fc.record({
    id: fc.constant(id),
    playsPerDay: fc.array(fc.integer({ min: 0, max: 7 }), { minLength: 7, maxLength: 7 }),
    hours: mask,
    breakTypeIds: fc.option(fc.subarray([...TYPES], { minLength: 1 }), { nil: null }),
    position: fc.constantFrom<CampaignRule["position"]>("any", "any", "first", "second", "last"),
    spread: fc.constantFrom<CampaignRule["spread"]>("even", "random", "every_hour"),
    weeks: fc.constantFrom<CampaignRule["weeks"]>(
      { kind: "all" },
      { kind: "all" },
      { kind: "even" },
      { kind: "odd" },
      { kind: "cycle", length: 3, week: 2 },
    ),
  });

const adCampaign = (index: number): fc.Arbitrary<Campaign> =>
  fc.record({
    id: fc.constant(`c${index}`),
    advertiserId: fc.constantFrom("adv1", "adv2", "adv3"),
    sectorId: fc.constantFrom(null, "bikes", "bars"),
    bookingOrder: fc.integer({ min: 0, max: 2 }),
    startsOn: fc.constantFrom("2025-12-01", "2026-01-05", "2026-01-06"),
    endsOn: fc.constantFrom("2026-01-04", "2026-01-05", "2026-06-30"),
    separation: fc.record({ advertiser: fc.boolean(), sector: fc.boolean(), voice: fc.boolean() }),
    spots: fc
      .integer({ min: 0, max: 3 })
      .chain((count) => fc.tuple(...Array.from({ length: count }, (_, spot) => adSpot(`c${index}s${spot}`)))),
    rules: fc
      .integer({ min: 0, max: 2 })
      .chain((count) => fc.tuple(...Array.from({ length: count }, (_, rule) => adRule(`c${index}r${rule}`)))),
  });

const day: fc.Arbitrary<DayInput> = fc
  .record({
    breaks: slots,
    campaigns: fc
      .integer({ min: 0, max: 5 })
      .chain((count) => fc.tuple(...Array.from({ length: count }, (_, index) => adCampaign(index)))),
    seed: fc.integer({ min: 0, max: 1000 }),
    keeps: fc.array(
      fc.record({
        slot: fc.nat(20),
        position: fc.integer({ min: 0, max: 4 }),
        durationMs: fc.integer({ min: 5, max: 40 }).map((seconds) => seconds * SECOND),
        campaign: fc.option(fc.nat(4), { nil: null }),
        gone: fc.boolean(),
        /** The hour a moved play came from, for some of them. */
        from: fc.option(fc.constantFrom(...HOURS), { nil: null }),
      }),
      { maxLength: 4 },
    ),
  })
  .map(({ breaks, campaigns, seed, keeps }) => {
    const kept: KeptSpot[] = [];
    for (const [index, keep] of keeps.entries()) {
      const slot = breaks[keep.slot % Math.max(1, breaks.length)];
      const campaign = keep.campaign === null ? undefined : campaigns[keep.campaign];
      const at = keep.gone || !slot ? { hourStartsAt: 1, breakTypeId: "gone", ordinal: 0 } : slot;
      kept.push({
        ref: `kept${index}`,
        hourStartsAt: at.hourStartsAt,
        breakTypeId: at.breakTypeId,
        ordinal: at.ordinal,
        position: keep.position,
        standsFor: keep.from === null ? null : hourAt(MONDAY, keep.from),
        itemId: `kept item ${index}`,
        durationMs: keep.durationMs,
        campaignId: campaign?.id ?? null,
        ruleId: campaign?.rules[0]?.id ?? null,
        advertiserId: null,
        sectorId: null,
        voice: null,
      });
    }
    return { day: MONDAY, hours: hoursOf(MONDAY), breaks, campaigns, kept, seed };
  });

const RUNS = { numRuns: 400 };

test("the same input gives the same plan", () => {
  fc.assert(
    fc.property(day, (input) => {
      expect(planDay(input)).toEqual(planDay(input));
    }),
    RUNS,
  );
});

test("every kept spot is in the plan in its own break, or named as an orphan", () => {
  fc.assert(
    fc.property(day, (input) => {
      const plan = planDay(input);
      const known = new Set(input.breaks.map(breakKey));
      for (const kept of input.kept) {
        const placed = plan.spots.filter((spot) => spot.keptRef === kept.ref);
        if (known.has(breakKey(kept))) {
          expect(placed.map(breakKey)).toEqual([breakKey(kept)]);
          expect(placed[0]?.itemId).toBe(kept.itemId);
          expect(plan.orphans).not.toContain(kept.ref);
        } else {
          expect(placed).toEqual([]);
          expect(plan.orphans).toContain(kept.ref);
        }
      }
    }),
    RUNS,
  );
});

test("the places in a break count from 0 without gaps, and the breaks come in the day's order", () => {
  fc.assert(
    fc.property(day, (input) => {
      const plan = planDay(input);
      const order = input.breaks.map(breakKey);
      let last = -1;
      let expected = 0;
      for (const spot of plan.spots) {
        const index = order.indexOf(breakKey(spot));
        expect(index).toBeGreaterThanOrEqual(last);
        if (index !== last) expected = 0;
        expect(spot.position).toBe(expected++);
        last = index;
      }
    }),
    RUNS,
  );
});

test("the planner never puts a spot in a closed break, nor fills a break past its limits", () => {
  fc.assert(
    fc.property(day, (input) => {
      const plan = planDay(input);
      for (const slot of input.breaks) {
        const inBreak = plan.spots.filter((spot) => breakKey(spot) === breakKey(slot));
        const added = inBreak.filter((spot) => spot.keptRef === null);
        if (slot.closed) expect(added).toEqual([]);
        if (added.length === 0) continue;
        // What a person locked may be over a limit already; then the planner adds nothing.
        if (slot.maxSpots !== null) expect(inBreak.length).toBeLessThanOrEqual(slot.maxSpots);
        const length = inBreak.reduce((sum, spot) => sum + spot.durationMs, 0);
        if (slot.maxMs !== null) expect(length).toBeLessThanOrEqual(slot.maxMs);
      }
    }),
    RUNS,
  );
});

test("a planned spot is always in a break type and an hour its rule allows, on a day its campaign and spot run", () => {
  fc.assert(
    fc.property(day, (input) => {
      const plan = planDay(input);
      const slotOf = new Map(input.breaks.map((slot) => [breakKey(slot), slot]));
      for (const placed of plan.spots) {
        if (placed.keptRef !== null) continue;
        const campaign = input.campaigns.find((entry) => entry.id === placed.campaignId);
        const rule = campaign?.rules.find((entry) => entry.id === placed.ruleId);
        const spot = campaign?.spots.find((entry) => entry.itemId === placed.itemId);
        const slot = slotOf.get(breakKey(placed));
        expect(campaign && rule && spot && slot).toBeTruthy();
        if (!campaign || !rule || !spot || !slot) continue;
        expect(input.day >= campaign.startsOn && input.day <= campaign.endsOn).toBe(true);
        expect(input.day >= (spot.startsOn ?? campaign.startsOn) && input.day <= (spot.endsOn ?? campaign.endsOn)).toBe(
          true,
        );
        expect(rule.hours.charAt(slot.weekHour)).toBe("1");
        if (rule.breakTypeIds) expect(rule.breakTypeIds).toContain(slot.breakTypeId);
        expect(placed.durationMs).toBe(spot.durationMs);
      }
    }),
    RUNS,
  );
});

test("a rule never gets more plays than it asks for, and every play it misses is reported", () => {
  fc.assert(
    fc.property(day, (input) => {
      const plan = planDay(input);
      const weekday = weekdayOf(input.day);
      for (const campaign of input.campaigns) {
        for (const rule of campaign.rules) {
          const placed = plan.spots.filter((spot) => spot.campaignId === campaign.id && spot.ruleId === rule.id);
          const added = placed.filter((spot) => spot.keptRef === null).length;
          const missed = plan.unplaced
            .filter((entry) => entry.campaignId === campaign.id && entry.ruleId === rule.id)
            .reduce((sum, entry) => sum + entry.count, 0);
          const hours = input.hours.filter((hour) => rule.hours.charAt(hour.weekHour) === "1").length;
          const wanted = rule.spread === "every_hour" ? hours : (rule.playsPerDay[weekday - 1] ?? 0);
          expect(added).toBeLessThanOrEqual(wanted);
          if (input.day < campaign.startsOn || input.day > campaign.endsOn) expect(added + missed).toBe(0);
          // With nothing kept and no hour started, placed and reported plays add up to what was asked.
          const untouched = input.kept.length === 0 && input.breaks.every((slot) => !slot.closed);
          const runs = added + missed > 0 || wanted === 0;
          if (untouched && runs && rule.spread !== "every_hour") expect(added + missed).toBe(wanted);
        }
      }
    }),
    RUNS,
  );
});

test("a play that gave nothing up breaks no separation and holds the position it asked for", () => {
  fc.assert(
    fc.property(day, (input) => {
      // Without kept spots, so that every spot in a break has a campaign to ask.
      const plan = planDay({ ...input, kept: [] });
      const campaignOf = new Map(input.campaigns.map((campaign) => [campaign.id, campaign]));
      const perBreak = new Map<string, typeof plan.spots>();
      for (const spot of plan.spots) perBreak.set(breakKey(spot), [...(perBreak.get(breakKey(spot)) ?? []), spot]);
      const wants = (spot: (typeof plan.spots)[number]): string | undefined =>
        campaignOf.get(spot.campaignId ?? "")?.rules.find((entry) => entry.id === spot.ruleId)?.position;
      for (const inBreak of perBreak.values()) {
        const clean = inBreak.every((spot) => spot.dropped.length === 0);
        if (!clean) continue;
        for (const [index, spot] of inBreak.entries()) {
          const mine = campaignOf.get(spot.campaignId ?? "");
          const rule = mine?.rules.find((entry) => entry.id === spot.ruleId);
          if (!mine || !rule) continue;
          if (rule.position === "first") expect(spot.position).toBe(0);
          if (rule.position === "last") expect(spot.position).toBe(inBreak.length - 1);
          // In a break of two, a spot that asked to be last has the second place.
          const lastTaken = inBreak.length === 2 && inBreak.some((other) => other !== spot && wants(other) === "last");
          if (rule.position === "second") expect(spot.position).toBe(inBreak.length === 1 || lastTaken ? 0 : 1);
          for (const other of inBreak.slice(index + 1)) {
            const theirs = campaignOf.get(other.campaignId ?? "");
            if (!theirs) continue;
            const sameAdvertiser = mine.advertiserId === theirs.advertiserId;
            if (mine.separation.advertiser || theirs.separation.advertiser) expect(sameAdvertiser).toBe(false);
            if (!sameAdvertiser && mine.sectorId !== null && (mine.separation.sector || theirs.separation.sector)) {
              expect(theirs.sectorId).not.toBe(mine.sectorId);
            }
          }
        }
      }
    }),
    RUNS,
  );
});
