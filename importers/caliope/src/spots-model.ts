/**
 * What the import reads from an OnAir Spots export, as plain data. OnAir Spots is Caliope's ad
 * planner, with a database of its own: the ids here are its ids, not Caliope OnAir's.
 */

/** A line of business: opticians, bike shops. */
export interface SpotsBranch {
  id: number;
  name: string;
}

/** A client. */
export interface SpotsAccount {
  id: number;
  /** Spots' own number for the client, such as AC00000012. */
  number: string | null;
  name: string;
  branchId: number | null;
}

export interface SpotsCommercial {
  id: number;
  name: string;
  /** The name of its file at the playout, such as CP00000313: the library item's code. */
  code: string;
}

/** Spots' campaign states. Whether a campaign is on air follows from its dates, except these. */
export const SPOTS_STATUS = {
  notPlanned: 1,
  planned: 2,
  approved: 3,
  active: 4,
  cancelled: 5,
  finished: 6,
} as const;

export interface SpotsCampaign {
  id: number;
  name: string;
  /** The clients it is booked for: one, in a database that is in order. */
  accountIds: number[];
  /** First and last day, as YYYY-MM-DD. */
  startsOn: string;
  endsOn: string;
  /** See `SPOTS_STATUS`. */
  status: number;
  /** The campaign asks to keep other clients of its branch, or the same voice, out of its block. */
  branchSeparation: boolean;
  voiceSeparation: boolean;
}

/** One weekday of a rule. */
export interface SpotsRuleDay {
  /** 24 characters, one per hour from midnight: `1` where the rule may play. */
  hours: string;
  /** How many times it plays that day. */
  plays: number;
}

/** How a rule's plays fall over the day. */
export const SPOTS_PER = { spread: 1, namedHours: 2 } as const;

/** The weeks a rule's day part is for. Others (a week of the month, named weeks) are not read. */
export const SPOTS_WEEKS = { even: 1, odd: 2, all: 9 } as const;

export interface SpotsRule {
  id: number;
  campaignId: number;
  /** Together they name the blocks of the clock the rule plays in. */
  blockPosition: number;
  event: number;
  /** Spots' place in the block (1 first, 2 last, 3 second, 4 third, 5 fourth); null for any. */
  position: number | null;
  startsOn: string;
  endsOn: string;
  /** See `SPOTS_PER`. */
  per: number;
  /** One for each set of weeks (`SPOTS_WEEKS`) the rule plans, each with its seven days, Monday first. */
  dayParts: { weeks: number; days: SpotsRuleDay[] }[];
}

/** A commercial of a rule. */
export interface SpotsRuleCommercial {
  id: number;
  ruleId: number;
  commercialId: number;
  /** Its share of the rule's plays against the rule's other commercials. */
  percentage: number;
  /** The first day it no longer played, when it was taken out. */
  inactiveFrom: string | null;
  /** The rule's commercial it took the place of. */
  replaces: number | null;
}

/** An ad block of Spots' clock. */
export interface SpotsBlock {
  /** The minute the block is named by: the same number names it in the daily file and in Caliope's clocks. */
  minute: number;
  name: string;
  blockPosition: number;
  event: number;
  /** The most the block may hold; null for no limit. */
  maxSpots: number | null;
  maxMs: number | null;
}

/**
 * The tunes the playout plays before and after every ad block: the names of their files without
 * the extension, which is how the library knows them (an item's code). Null where Spots names none.
 */
export interface SpotsTunes {
  before: string | null;
  after: string | null;
}

export interface SpotsExport {
  branches: SpotsBranch[];
  accounts: SpotsAccount[];
  commercials: SpotsCommercial[];
  campaigns: SpotsCampaign[];
  rules: SpotsRule[];
  ruleCommercials: SpotsRuleCommercial[];
  blocks: SpotsBlock[];
  tunes: SpotsTunes;
}
