import { createRng, hash32, weekdayOf } from "@tinbox/scheduler";
import { daysBetween, isoWeek, weeksBetween } from "./days.ts";
import {
  AD_RULES,
  breakKey,
  type AdRule,
  type BreakSlot,
  type Campaign,
  type CampaignRule,
  type CampaignSpot,
  type DayInput,
  type DayPlan,
  type KeptSpot,
  type PlannedSpot,
  type Position,
  type Separation,
  type Unplaced,
  type Weeks,
} from "./model.ts";

/**
 * Places a day's campaign plays in its breaks.
 *
 * Each rule first gets its hours: one play in every hour it names, or its plays for the weekday
 * spread over them. Each play then takes the break of its hour that breaks none of its wishes. When
 * there is none, it takes the place that costs the mildest wish (see `AD_RULES`) and the plan says
 * which. A play never leaves its break types or its hours of the week, and a break never holds
 * more than its limits: a play without such a place is reported, not squeezed in.
 *
 * A day is planned on its own: the same day, campaigns, kept spots and seed give the same plan,
 * whatever was planned before or after it.
 */
export function planDay(input: DayInput): DayPlan {
  const breaks = new Map<string, Filling>();
  for (const slot of input.breaks) breaks.set(breakKey(slot), { slot, spots: [] });

  const orphans: string[] = [];
  const campaigns = new Map(input.campaigns.map((campaign) => [campaign.id, campaign]));
  for (const kept of input.kept) {
    const filling = breaks.get(breakKey(kept));
    if (!filling) {
      orphans.push(kept.ref);
      continue;
    }
    filling.spots.push(keptPlay(kept, campaigns.get(kept.campaignId ?? "")));
  }

  const unplaced: Unplaced[] = [];
  const requests: Request[] = [];
  for (const campaign of input.campaigns) {
    if (input.day < campaign.startsOn || input.day > campaign.endsOn) continue;
    const mine: Request[] = [];
    for (const rule of campaign.rules) {
      if (!runsInWeek(rule.weeks, input.day, campaign.startsOn)) continue;
      mine.push(...requestsOf(input, campaign, rule, [...breaks.values()], unplaced));
    }
    assignSpots(input.day, campaign, mine, unplaced);
    requests.push(...mine.filter((request) => request.spot !== null));
  }

  // A play that names its hour goes first, then the one with the fewest breaks to choose from. Of
  // plays that tie, the campaign booked first goes first: a later booking never takes the place of
  // an equal one that was there before it. Campaigns booked together take turns by the seed.
  const turn = (request: Request): number =>
    hash32(`${input.seed}:${input.day}:${request.campaign.id}:${request.rule.id}:${request.hourStartsAt}`);
  const ordered = requests.toSorted(
    (a, b) =>
      Number(b.rule.spread === "every_hour") - Number(a.rule.spread === "every_hour") ||
      a.choices - b.choices ||
      Number(b.rule.position !== "any") - Number(a.rule.position !== "any") ||
      a.campaign.bookingOrder - b.campaign.bookingOrder ||
      turn(a) - turn(b),
  );
  const fillings = [...breaks.values()];
  for (const request of ordered) place(request, fillings, input.seed, unplaced);

  const spots: PlannedSpot[] = [];
  for (const filling of breaks.values()) spots.push(...inOrder(filling, input.seed));
  return { day: input.day, spots, unplaced: merged(unplaced), orphans };
}

/** A spot in a break while the day is being planned. */
interface Working {
  itemId: string;
  durationMs: number;
  campaignId: string | null;
  ruleId: string | null;
  advertiserId: string | null;
  sectorId: string | null;
  voice: string | null;
  separation: Separation;
  /** The position it holds a claim to. */
  wants: Position | "any";
  kept: { ref: string; position: number; standsFor: number | null } | null;
  dropped: AdRule[];
}

interface Filling {
  slot: BreakSlot;
  spots: Working[];
}

/** One play to place: a rule's play, the hour it is meant for and the spot it airs. */
interface Request {
  campaign: Campaign;
  rule: CampaignRule;
  hourStartsAt: number;
  /** How many open breaks of its hour it may go in: 0 when the hour has none. */
  choices: number;
  spot: CampaignSpot | null;
}

const NO_SEPARATION: Separation = { advertiser: false, sector: false, voice: false };

function keptPlay(kept: KeptSpot, campaign: Campaign | undefined): Working {
  return {
    itemId: kept.itemId,
    durationMs: kept.durationMs,
    campaignId: kept.campaignId,
    ruleId: kept.ruleId,
    advertiserId: kept.advertiserId ?? campaign?.advertiserId ?? null,
    sectorId: kept.sectorId ?? campaign?.sectorId ?? null,
    voice: kept.voice,
    separation: campaign?.separation ?? NO_SEPARATION,
    wants: "any",
    kept: { ref: kept.ref, position: kept.position, standsFor: kept.standsFor },
    dropped: [],
  };
}

function runsInWeek(weeks: Weeks, day: string, campaignStartsOn: string): boolean {
  if (weeks.kind === "all") return true;
  if (weeks.kind === "even") return isoWeek(day) % 2 === 0;
  if (weeks.kind === "odd") return isoWeek(day) % 2 === 1;
  const length = Math.max(1, Math.floor(weeks.length));
  const passed = weeksBetween(campaignStartsOn, day);
  return (((passed % length) + length) % length) + 1 === weeks.week;
}

const allows = (rule: CampaignRule, slot: BreakSlot): boolean =>
  rule.hours.charAt(slot.weekHour) === "1" &&
  (rule.breakTypeIds === null || rule.breakTypeIds.includes(slot.breakTypeId));

/** The golden ratio's fraction: multiples of it never settle into a pattern. */
const PHI = 0.618_033_988_749_895;

/**
 * `count` of `size` places, evenly apart. `phase` (0 up to 1) slides the pattern, so each day
 * takes other places.
 */
function evenly(count: number, size: number, phase: number): number[] {
  const picks: number[] = [];
  for (let index = 0; index < count; index++) picks.push(Math.floor(((index + phase) * size) / count));
  return picks;
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let index = out.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    const held = out[index];
    const swapped = out[other];
    if (held === undefined || swapped === undefined) continue;
    out[index] = swapped;
    out[other] = held;
  }
  return out;
}

/** The plays a rule asks for on the day, each with its hour. What cannot have one is reported. */
function requestsOf(
  input: DayInput,
  campaign: Campaign,
  rule: CampaignRule,
  fillings: readonly Filling[],
  unplaced: Unplaced[],
): Request[] {
  const weekday = weekdayOf(input.day);
  // The hours with a break the rule may use, and how many of those breaks are still open.
  const known = new Set<number>();
  const choices = new Map<number, number>();
  for (const { slot } of fillings) {
    if (!allows(rule, slot)) continue;
    known.add(slot.hourStartsAt);
    if (!slot.closed) choices.set(slot.hourStartsAt, (choices.get(slot.hourStartsAt) ?? 0) + 1);
  }
  // What stands already counts towards the rule: a locked play is one play less to place. A
  // play a person moved counts for the hour it was planned in, not the hour it stands in now.
  const standing: number[] = [];
  for (const filling of fillings) {
    for (const spot of filling.spots) {
      if (spot.campaignId !== campaign.id || spot.ruleId !== rule.id) continue;
      standing.push(spot.kept?.standsFor ?? filling.slot.hourStartsAt);
    }
  }
  /** Takes away the play each standing play stands in for: the one nearest to it in time. */
  const withoutStanding = (targets: number[]): number[] => {
    const left = [...targets];
    for (const at of standing) {
      let nearest = -1;
      for (const [index, target] of left.entries()) {
        if (nearest === -1 || Math.abs(target - at) < Math.abs((left[nearest] ?? 0) - at)) nearest = index;
      }
      if (nearest !== -1) left.splice(nearest, 1);
    }
    return left;
  };
  const request = (hourStartsAt: number): Request => ({
    campaign,
    rule,
    hourStartsAt,
    choices: choices.get(hourStartsAt) ?? 0,
    spot: null,
  });
  const report = (reason: Unplaced["reason"], hourStartsAt: number | null, count: number): void => {
    if (count > 0) unplaced.push({ campaignId: campaign.id, ruleId: rule.id, reason, hourStartsAt, count });
  };

  if (rule.spread === "every_hour") {
    const named = input.hours.filter((hour) => rule.hours.charAt(hour.weekHour) === "1").map((hour) => hour.startsAt);
    const out: Request[] = [];
    for (const hour of withoutStanding(named)) {
      if (choices.has(hour)) out.push(request(hour));
      // An hour that has started is over for the planner; an hour without such a break is a gap.
      else if (!fillings.some(({ slot }) => slot.hourStartsAt === hour && slot.closed)) report("no_break", hour, 1);
    }
    return out;
  }

  const wanted = Math.max(0, Math.floor(rule.playsPerDay[weekday - 1] ?? 0));
  if (wanted === 0) return [];
  // The plays are spread over the whole day, also over hours that have started: planning again
  // in the afternoon gives the evening the plays it had, not the morning's on top.
  const hours = [...known].toSorted((a, b) => a - b);
  if (hours.length === 0) {
    report("no_break", null, Math.max(0, wanted - standing.length));
    return [];
  }
  // Every hour gets its whole share first; the plays left over are spread or drawn.
  const each = Math.floor(wanted / hours.length);
  const rest = wanted % hours.length;
  let extra: number[];
  if (rule.spread === "random") {
    const random = createRng(hash32(`${input.seed}:${input.day}:${rule.id}`));
    extra = shuffled(hours, random).slice(0, rest);
  } else {
    const phase = (daysBetween("1970-01-01", input.day) * PHI) % 1;
    extra = evenly(rest, hours.length, phase).flatMap((index) => hours[index] ?? []);
  }
  const targets = [...hours.flatMap((hour) => Array.from({ length: each }, () => hour)), ...extra].toSorted(
    (a, b) => a - b,
  );
  // A play meant for an hour that has started is over; it is not made up for later in the day.
  return withoutStanding(targets)
    .filter((hour) => choices.has(hour))
    .map(request);
}

/** The order a campaign's spots take turns in, by share: 2 and 1 give A B A. */
function rotation(spots: readonly CampaignSpot[]): CampaignSpot[] {
  const shares = spots.map((spot) => Math.min(100, Math.max(1, Math.floor(spot.share))));
  const total = shares.reduce((sum, share) => sum + share, 0);
  const credit = shares.map(() => 0);
  const order: CampaignSpot[] = [];
  for (let step = 0; step < total; step++) {
    let best = 0;
    for (const [index, share] of shares.entries()) {
      credit[index] = (credit[index] ?? 0) + share;
      if ((credit[index] ?? 0) > (credit[best] ?? 0)) best = index;
    }
    credit[best] = (credit[best] ?? 0) - total;
    const spot = spots[best];
    if (spot) order.push(spot);
  }
  return order;
}

/**
 * Gives each of a campaign's plays of the day its spot, in the order of their hours. The turn
 * carries on from day to day, so the shares hold over the campaign and not just within a day.
 */
function assignSpots(day: string, campaign: Campaign, requests: readonly Request[], unplaced: Unplaced[]): void {
  if (requests.length === 0) return;
  const running = campaign.spots.filter(
    (spot) => day >= (spot.startsOn ?? campaign.startsOn) && day <= (spot.endsOn ?? campaign.endsOn),
  );
  const order = rotation(running);
  if (order.length === 0) {
    for (const request of requests) {
      unplaced.push({
        campaignId: campaign.id,
        ruleId: request.rule.id,
        reason: "no_spot",
        hourStartsAt: request.hourStartsAt,
        count: 1,
      });
    }
    return;
  }
  const inTime = requests.toSorted((a, b) => a.hourStartsAt - b.hourStartsAt || (a.rule.id < b.rule.id ? -1 : 1));
  const start = Math.max(0, daysBetween(campaign.startsOn, day)) * inTime.length;
  for (const [index, request] of inTime.entries()) request.spot = order[(start + index) % order.length] ?? null;
}

const COST: Record<AdRule, number> = {
  position: 1,
  spread: 2,
  voice_separation: 4,
  sector_separation: 8,
  advertiser_separation: 16,
};

const rulesIn = (mask: number): AdRule[] => AD_RULES.filter((rule) => (mask & COST[rule]) !== 0);

const totalMs = (filling: Filling): number => filling.spots.reduce((sum, spot) => sum + spot.durationMs, 0);

function fits(filling: Filling, spot: CampaignSpot): boolean {
  const { maxSpots, maxMs } = filling.slot;
  if (maxSpots !== null && filling.spots.length >= maxSpots) return false;
  return maxMs === null || totalMs(filling) + spot.durationMs <= maxMs;
}

/** Whether a position in the break is still to be had. */
function positionFree(filling: Filling, position: Position): boolean {
  if (!filling.slot.positions.includes(position)) return false;
  if (filling.spots.some((spot) => spot.wants === position)) return false;
  // A spot a person put first or second holds that place.
  const index = position === "first" ? 0 : position === "second" ? 1 : -1;
  return !filling.spots.some((spot) => spot.kept?.position === index);
}

/** What the play would give up in this break, as a sum of costs; 0 when nothing. */
function costOf(request: Request, spot: CampaignSpot, filling: Filling): number {
  const { campaign, rule } = request;
  let mask = 0;
  if (rule.position !== "any" && !positionFree(filling, rule.position)) mask |= COST.position;
  if (filling.slot.hourStartsAt !== request.hourStartsAt) mask |= COST.spread;
  for (const other of filling.spots) {
    const sameAdvertiser = other.advertiserId !== null && other.advertiserId === campaign.advertiserId;
    if (sameAdvertiser && (campaign.separation.advertiser || other.separation.advertiser)) {
      mask |= COST.advertiser_separation;
    }
    if (
      !sameAdvertiser &&
      campaign.sectorId !== null &&
      other.sectorId === campaign.sectorId &&
      (campaign.separation.sector || other.separation.sector)
    ) {
      mask |= COST.sector_separation;
    }
    if (spot.voice !== null && other.voice === spot.voice && (campaign.separation.voice || other.separation.voice)) {
      mask |= COST.voice_separation;
    }
  }
  return mask;
}

interface Candidate {
  filling: Filling;
  /** What the play gives up here. */
  mask: number;
  /** Plays of the same campaign in the break's hour. */
  mine: number;
  /** How far the break's hour is from the hour the play was meant for. */
  apart: number;
  turn: number;
}

/** The place that costs least; then the hour with fewest plays of the campaign, the nearest, the emptiest. */
const better = (a: Candidate, b: Candidate): boolean =>
  (a.mask - b.mask ||
    a.mine - b.mine ||
    a.apart - b.apart ||
    a.filling.spots.length - b.filling.spots.length ||
    totalMs(a.filling) - totalMs(b.filling) ||
    a.turn - b.turn) < 0;

function place(request: Request, fillings: readonly Filling[], seed: number, unplaced: Unplaced[]): void {
  const { campaign, rule, spot } = request;
  if (!spot) return;
  let anyBreak = false;
  let best: Candidate | null = null;
  for (const filling of fillings) {
    const { slot } = filling;
    if (slot.closed || !allows(rule, slot)) continue;
    // A play that names its hour stays in it.
    if (rule.spread === "every_hour" && slot.hourStartsAt !== request.hourStartsAt) continue;
    anyBreak = true;
    if (!fits(filling, spot)) continue;
    const candidate: Candidate = {
      filling,
      mask: costOf(request, spot, filling),
      mine: fillings
        .filter((other) => other.slot.hourStartsAt === slot.hourStartsAt)
        .reduce((sum, other) => sum + other.spots.filter((held) => held.campaignId === campaign.id).length, 0),
      apart: Math.abs(slot.hourStartsAt - request.hourStartsAt),
      // Breaks that are equal take turns, so a campaign is not always in the first break of the hour.
      turn: hash32(`${seed}:${breakKey(slot)}:${campaign.id}`),
    };
    if (best === null || better(candidate, best)) best = candidate;
  }
  if (!best) {
    unplaced.push({
      campaignId: campaign.id,
      ruleId: rule.id,
      reason: anyBreak ? "full" : "no_break",
      hourStartsAt: request.hourStartsAt,
      count: 1,
    });
    return;
  }
  const dropped = rulesIn(best.mask);
  best.filling.spots.push({
    itemId: spot.itemId,
    durationMs: spot.durationMs,
    campaignId: campaign.id,
    ruleId: rule.id,
    advertiserId: campaign.advertiserId,
    sectorId: campaign.sectorId,
    voice: spot.voice,
    separation: campaign.separation,
    wants: dropped.includes("position") ? "any" : rule.position,
    kept: null,
    dropped,
  });
}

/** The break's spots in the order they air. */
function inOrder(filling: Filling, seed: number): PlannedSpot[] {
  const { slot, spots } = filling;
  const places: (Working | undefined)[] = Array.from({ length: spots.length });
  const free = (from: number, step: 1 | -1): number => {
    for (let index = from; index >= 0 && index < places.length; index += step) {
      if (places[index] === undefined) return index;
    }
    for (let index = from; index >= 0 && index < places.length; index -= step) {
      if (places[index] === undefined) return index;
    }
    return -1;
  };
  const seat = (spot: Working, from: number, step: 1 | -1): void => {
    const index = free(Math.min(Math.max(from, 0), places.length - 1), step);
    if (index !== -1) places[index] = spot;
  };
  // What a person placed keeps its place; then the positions rules asked for; the others take
  // the places left, in an order that changes from break to break.
  const kept = spots.filter((spot) => spot.kept).toSorted((a, b) => (a.kept?.position ?? 0) - (b.kept?.position ?? 0));
  for (const spot of kept) seat(spot, spot.kept?.position ?? 0, 1);
  for (const spot of spots) if (!spot.kept && spot.wants === "first") seat(spot, 0, 1);
  for (const spot of spots) if (!spot.kept && spot.wants === "last") seat(spot, places.length - 1, -1);
  for (const spot of spots) if (!spot.kept && spot.wants === "second") seat(spot, 1, 1);
  const turn = (spot: Working): number => hash32(`${seed}:${breakKey(slot)}:${spot.campaignId}:${spot.itemId}`);
  const others = spots.filter((spot) => !spot.kept && spot.wants === "any");
  for (const spot of others.toSorted((a, b) => turn(a) - turn(b))) seat(spot, 0, 1);

  const out: PlannedSpot[] = [];
  for (const spot of places) {
    if (!spot) continue;
    out.push({
      hourStartsAt: slot.hourStartsAt,
      breakTypeId: slot.breakTypeId,
      ordinal: slot.ordinal,
      position: out.length,
      itemId: spot.itemId,
      durationMs: spot.durationMs,
      campaignId: spot.campaignId,
      ruleId: spot.ruleId,
      keptRef: spot.kept?.ref ?? null,
      dropped: spot.dropped,
    });
  }
  return out;
}

/** One line per rule, reason and hour. */
function merged(unplaced: readonly Unplaced[]): Unplaced[] {
  const lines = new Map<string, Unplaced>();
  for (const entry of unplaced) {
    const key = `${entry.campaignId}:${entry.ruleId}:${entry.reason}:${entry.hourStartsAt}`;
    const line = lines.get(key);
    if (line) line.count += entry.count;
    else lines.set(key, { ...entry });
  }
  return [...lines.values()];
}
