/** Builders for planner tests: a day of breaks and campaigns without the noise. */
import { HOUR_MS, weekdayOf } from "@tinbox/scheduler";
import type { BreakSlot, Campaign, CampaignRule, CampaignSpot, DayInput, KeptSpot, PlannedSpot } from "./model.ts";

export const SECOND = 1000;

/** A Monday. The tests' station keeps UTC, so its hours are easy to read. */
export const MONDAY = "2026-01-05";

/** The instant an hour of a day starts. */
export const hourAt = (day: string, hour: number): number => Date.parse(`${day}T00:00:00Z`) + hour * HOUR_MS;

export const hoursOf = (day: string): DayInput["hours"] =>
  Array.from({ length: 24 }, (_, hour) => ({
    startsAt: hourAt(day, hour),
    weekHour: (weekdayOf(day) - 1) * 24 + hour,
  }));

/** A break of an hour. Its type is "mid" unless named. */
export function breakAt(day: string, hour: number, options: Partial<BreakSlot> = {}): BreakSlot {
  return {
    hourStartsAt: hourAt(day, hour),
    hour,
    weekHour: (weekdayOf(day) - 1) * 24 + hour,
    breakTypeId: "mid",
    ordinal: 0,
    maxSpots: null,
    maxMs: null,
    positions: ["first", "second", "last"],
    closed: false,
    ...options,
  };
}

/** A week of allowed hours: the given hours of the day, on every weekday or on those named (1 is Monday). */
export function hoursMask(hours: readonly number[], weekdays: readonly number[] = [1, 2, 3, 4, 5, 6, 7]): string {
  let mask = "";
  for (let weekday = 1; weekday <= 7; weekday++) {
    for (let hour = 0; hour < 24; hour++) mask += weekdays.includes(weekday) && hours.includes(hour) ? "1" : "0";
  }
  return mask;
}

export const ALL_HOURS = "1".repeat(168);

export const spot = (itemId: string, options: Partial<Omit<CampaignSpot, "itemId">> = {}): CampaignSpot => ({
  itemId,
  share: 1,
  durationMs: 30 * SECOND,
  voice: null,
  startsOn: null,
  endsOn: null,
  ...options,
});

export const rule = (id: string, options: Partial<Omit<CampaignRule, "id">> = {}): CampaignRule => ({
  id,
  playsPerDay: [4, 4, 4, 4, 4, 4, 4],
  hours: ALL_HOURS,
  breakTypeIds: null,
  position: "any",
  spread: "even",
  weeks: { kind: "all" },
  ...options,
});

/** A campaign with one spot (`spot of <id>`) and one rule (`rule of <id>`) unless given others. */
export function campaign(id: string, options: Partial<Omit<Campaign, "id">> = {}): Campaign {
  return {
    id,
    advertiserId: `advertiser of ${id}`,
    sectorId: null,
    bookingOrder: 0,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
    separation: { advertiser: true, sector: true, voice: false },
    spots: [spot(`spot of ${id}`)],
    rules: [rule(`rule of ${id}`)],
    ...options,
  };
}

export const kept = (
  ref: string,
  at: Pick<BreakSlot, "hourStartsAt" | "breakTypeId" | "ordinal">,
  options: Partial<KeptSpot> = {},
): KeptSpot => ({
  ref,
  hourStartsAt: at.hourStartsAt,
  breakTypeId: at.breakTypeId,
  ordinal: at.ordinal,
  position: 0,
  standsFor: null,
  itemId: `item of ${ref}`,
  durationMs: 30 * SECOND,
  campaignId: null,
  ruleId: null,
  advertiserId: null,
  sectorId: null,
  voice: null,
  ...options,
});

export function dayOf(day: string, options: Partial<Omit<DayInput, "day">> = {}): DayInput {
  return { day, hours: hoursOf(day), breaks: [], campaigns: [], kept: [], seed: 1, ...options };
}

/** The hours of the day a campaign's spots play in, in order. */
export const hoursPlayed = (spots: readonly PlannedSpot[], campaignId: string, day: string): number[] =>
  spots
    .filter((placed) => placed.campaignId === campaignId)
    .map((placed) => (placed.hourStartsAt - hourAt(day, 0)) / HOUR_MS)
    .toSorted((a, b) => a - b);

/** The items of one break in the order they air. */
export const itemsIn = (
  spots: readonly PlannedSpot[],
  slot: Pick<BreakSlot, "hourStartsAt" | "breakTypeId" | "ordinal">,
): string[] =>
  spots
    .filter(
      (placed) =>
        placed.hourStartsAt === slot.hourStartsAt &&
        placed.breakTypeId === slot.breakTypeId &&
        placed.ordinal === slot.ordinal,
    )
    .toSorted((a, b) => a.position - b.position)
    .map((placed) => placed.itemId);
