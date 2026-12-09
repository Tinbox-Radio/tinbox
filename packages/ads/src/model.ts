/**
 * What the ads planner reads and what it gives back, as plain data. The caller (the API) loads
 * campaigns, the day's breaks and what a person locked; nothing here knows a database or a clock
 * on the wall.
 *
 * Times are milliseconds: instants since the Unix epoch, lengths of audio. Days are YYYY-MM-DD in
 * the station's own time.
 */

/** A place in a break a rule can ask for. */
export const POSITIONS = ["first", "second", "last"] as const;
export type Position = (typeof POSITIONS)[number];

/**
 * How a rule's plays fall over the day. `even`: spread evenly over its hours, a different set of
 * hours each day. `random`: hours drawn by lot. `every_hour`: one play in each of its hours.
 */
export const SPREADS = ["even", "random", "every_hour"] as const;
export type Spread = (typeof SPREADS)[number];

/**
 * The weeks a rule runs in. `even` and `odd` go by the ISO week number. `cycle`: week `week`
 * (from 1) of every `length` weeks, counted from the week the campaign starts in.
 */
export type Weeks =
  | { kind: "all" }
  | { kind: "even" }
  | { kind: "odd" }
  | { kind: "cycle"; length: number; week: number };

/**
 * One advertising break of a day: the nth break of its type in the hour, in the order of the
 * hour's clock. Campaigns name break types, never minutes, so the planner does not know or care
 * when in the hour the break plays.
 */
export interface BreakSlot {
  /** The instant the hour starts. */
  hourStartsAt: number;
  /** 0 to 23 on the station's wall clock. */
  hour: number;
  /** Monday 00:00 is 0, Sunday 23:00 is 167: the index into a rule's hours of the week. */
  weekHour: number;
  breakTypeId: string;
  /** From 0: which break of this type in the hour. */
  ordinal: number;
  /** The most the break may hold; null for no limit. Jingles around the break do not count. */
  maxSpots: number | null;
  maxMs: number | null;
  /** The positions a rule may ask for in a break of this type. */
  positions: readonly Position[];
  /** The hour has started: what stands in the break stays, and nothing is added. */
  closed: boolean;
}

export interface CampaignSpot {
  itemId: string;
  /** Its part of the campaign's plays, against the other spots: 2 plays twice as often as 1. */
  share: number;
  durationMs: number;
  /** Who speaks it, for voice separation; null when unknown. */
  voice: string | null;
  /** The days the spot runs within the campaign; null for the campaign's own first or last day. */
  startsOn: string | null;
  endsOn: string | null;
}

export interface CampaignRule {
  id: string;
  /** Plays per day, Monday first. Not used with `every_hour`, where the hours say how many. */
  playsPerDay: readonly number[];
  /** The hours of the week it may play in: 168 characters of 0 and 1, Monday 00:00 first. */
  hours: string;
  /** The break types it may play in; null for any. */
  breakTypeIds: readonly string[] | null;
  position: Position | "any";
  spread: Spread;
  weeks: Weeks;
}

/** Which spots may not share a break with this campaign's. Either side asking is enough. */
export interface Separation {
  /** No second spot of the same advertiser. */
  advertiser: boolean;
  /** No spot of another advertiser in the same sector: no two opticians in one break. */
  sector: boolean;
  /** No second spot with the same voice. */
  voice: boolean;
}

export interface Campaign {
  id: string;
  advertiserId: string;
  sectorId: string | null;
  /**
   * Its turn among the campaigns, lower for one booked earlier: of two plays that are otherwise
   * equal, the campaign booked first is placed first. Any numbers do, only their order counts.
   */
  bookingOrder: number;
  /** First and last day on air. */
  startsOn: string;
  endsOn: string;
  separation: Separation;
  spots: readonly CampaignSpot[];
  rules: readonly CampaignRule[];
}

/** A spot that stays where it is: a person locked it, put it there by hand, or its hour started. */
export interface KeptSpot {
  /** The caller's own name for it, given back in the plan. */
  ref: string;
  hourStartsAt: number;
  breakTypeId: string;
  ordinal: number;
  /** Its place in the break, from 0. */
  position: number;
  /**
   * For a play a person moved: the hour the planner had it in. It stands in for that hour's play,
   * so none is planned there again. Null for a spot that stands where it was planned or placed.
   */
  standsFor: number | null;
  itemId: string;
  durationMs: number;
  /** The campaign and rule it plays for; null for a spot placed without one. */
  campaignId: string | null;
  ruleId: string | null;
  advertiserId: string | null;
  sectorId: string | null;
  voice: string | null;
}

export interface DayInput {
  day: string;
  /** Every hour of the day in order: 24, or 23 or 25 when the clocks change. */
  hours: readonly { startsAt: number; weekHour: number }[];
  /** The day's breaks that the planner fills, in time order. */
  breaks: readonly BreakSlot[];
  /** The campaigns to place. Those that do not run on the day are skipped. */
  campaigns: readonly Campaign[];
  kept: readonly KeptSpot[];
  /** Same input and seed, same plan. */
  seed: number;
}

/**
 * What a play can give up when its break is full, mildest first. A play never gives up its break
 * type, its hours of the week or the break's limits: then it is not placed at all.
 */
export const AD_RULES = [
  "position",
  "spread",
  "voice_separation",
  "sector_separation",
  "advertiser_separation",
] as const;
export type AdRule = (typeof AD_RULES)[number];

export interface PlannedSpot {
  hourStartsAt: number;
  breakTypeId: string;
  ordinal: number;
  /** Its place in the break, from 0. */
  position: number;
  itemId: string;
  durationMs: number;
  campaignId: string | null;
  ruleId: string | null;
  /** The `ref` of the kept spot this is; null for a spot the planner placed. */
  keptRef: string | null;
  /** What the play gave up to get a place; normally empty. */
  dropped: AdRule[];
}

/**
 * Plays that got no place. `no_spot`: no spot of the campaign runs on the day. `no_break`: the
 * day has no open break of the rule's types in its hours. `full`: such breaks exist and are full.
 */
export interface Unplaced {
  campaignId: string;
  ruleId: string;
  reason: "no_spot" | "no_break" | "full";
  /** The hour the play was meant for; null when it had none. */
  hourStartsAt: number | null;
  count: number;
}

export interface DayPlan {
  day: string;
  /** Every spot of the day's breaks, kept ones included, break by break in order. */
  spots: PlannedSpot[];
  unplaced: Unplaced[];
  /** Kept spots whose break is no longer in the day's clocks: the `ref` of each. */
  orphans: string[];
}

/** The name of a break within its day: what spots, placements and schedule entries agree on. */
export const breakKey = (slot: { hourStartsAt: number; breakTypeId: string; ordinal: number }): string =>
  `${slot.hourStartsAt}:${slot.breakTypeId}:${slot.ordinal}`;
