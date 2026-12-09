import { breakKey, type BreakSlot, type PlannedSpot } from "./model.ts";

/**
 * Ads booked elsewhere: another planner's day, laid onto the station's own breaks. The other
 * planner names its breaks its own way (OnAir Spots by the minute of the hour); the station maps
 * each of those names to one of its break types, and to which break of that type in the hour.
 */

export interface SourceSpot {
  /** The planner's code for the spot, which the library item carries too. */
  code: string;
  title: string;
  advertiser: string;
}

/** One break as the other planner wrote it. */
export interface SourceBreak {
  /** The hour of the day on the station's wall clock, and the minute the planner gives the break. */
  hour: number;
  minute: number;
  /** The planner's name for this kind of break: what the station's mapping matches on. */
  key: string;
  spots: readonly SourceSpot[];
}

export interface BreakTarget {
  breakTypeId: string;
  /** From 0: which break of that type in the hour. */
  ordinal: number;
}

export interface FillInput {
  /** The day's breaks of the types this planner feeds, in time order. */
  breaks: readonly BreakSlot[];
  sourceBreaks: readonly SourceBreak[];
  /** The station's mapping: the planner's break name to the station's break. */
  mapping: ReadonlyMap<string, BreakTarget>;
  /** The library's spots by `spotCodeKey(code)`. */
  spots: ReadonlyMap<string, { itemId: string; durationMs: number }>;
}

interface At {
  hour: number;
  minute: number;
}

export type FillProblem =
  /** The station has not said which of its breaks this name stands for. */
  | ({ kind: "unmapped_break"; key: string; spots: number } & At)
  /** The hour's clock has no such break, so its spots have nowhere to play. */
  | ({ kind: "no_break_in_clock"; breakTypeId: string; ordinal: number; spots: number } & At)
  /** Two breaks of the file land on the same break of the clock; the later one's spots are left out. */
  | ({ kind: "break_twice"; breakTypeId: string; ordinal: number; spots: number } & At)
  /** No spot in the library has this code. */
  | ({ kind: "unknown_spot"; code: string; title: string; advertiser: string } & At)
  /** More than the break type allows. The spots are placed all the same: they were sold. */
  | ({ kind: "over_limit"; breakTypeId: string; limit: "spots" | "length"; allowed: number; planned: number } & At);

export interface FillResult {
  spots: PlannedSpot[];
  problems: FillProblem[];
}

/** One spelling for a spot code: planners pad and re-case them. */
export const spotCodeKey = (code: string): string => code.trim().toUpperCase();

/** Lays a planner's day onto the station's breaks. Every spot that cannot play is a problem. */
export function fillFromSource(input: FillInput): FillResult {
  const spots: PlannedSpot[] = [];
  const problems: FillProblem[] = [];
  const used = new Set<string>();
  for (const source of input.sourceBreaks) {
    const at = { hour: source.hour, minute: source.minute };
    const target = input.mapping.get(source.key);
    if (!target) {
      problems.push({ kind: "unmapped_break", ...at, key: source.key, spots: source.spots.length });
      continue;
    }
    const candidates = input.breaks.filter(
      (slot) => slot.hour === source.hour && slot.breakTypeId === target.breakTypeId && slot.ordinal === target.ordinal,
    );
    // On the day the clocks go back an hour comes twice: the file's breaks take them in order.
    const slot = candidates.find((candidate) => !used.has(breakKey(candidate)));
    if (!slot) {
      problems.push({
        kind: candidates.length > 0 ? "break_twice" : "no_break_in_clock",
        ...at,
        ...target,
        spots: source.spots.length,
      });
      continue;
    }
    used.add(breakKey(slot));
    let position = 0;
    let lengthMs = 0;
    for (const spot of source.spots) {
      const known = input.spots.get(spotCodeKey(spot.code));
      if (!known) {
        problems.push({ kind: "unknown_spot", ...at, code: spot.code, title: spot.title, advertiser: spot.advertiser });
        continue;
      }
      spots.push({
        hourStartsAt: slot.hourStartsAt,
        breakTypeId: slot.breakTypeId,
        ordinal: slot.ordinal,
        position: position++,
        itemId: known.itemId,
        durationMs: known.durationMs,
        campaignId: null,
        ruleId: null,
        keptRef: null,
        dropped: [],
      });
      lengthMs += known.durationMs;
    }
    const over = { kind: "over_limit" as const, ...at, breakTypeId: slot.breakTypeId };
    if (slot.maxSpots !== null && position > slot.maxSpots) {
      problems.push({ ...over, limit: "spots", allowed: slot.maxSpots, planned: position });
    }
    if (slot.maxMs !== null && lengthMs > slot.maxMs) {
      problems.push({ ...over, limit: "length", allowed: slot.maxMs, planned: lengthMs });
    }
  }
  return { spots, problems };
}
