import { distinctNames } from "./map.ts";
import {
  SPOTS_PER,
  SPOTS_STATUS,
  SPOTS_WEEKS,
  type SpotsCampaign,
  type SpotsExport,
  type SpotsRule,
  type SpotsRuleCommercial,
} from "./spots-model.ts";

/**
 * OnAir Spots' clients and campaigns in Tinbox's shape, still with Spots' ids. Pure: spots-load.ts
 * turns the ids into Tinbox rows.
 */

export interface MappedSector {
  ref: number;
  name: string;
}

export interface MappedAdvertiser {
  ref: number;
  name: string;
  /** Spots' own number for the client. */
  reference: string | null;
  sectorRef: number | null;
}

/** A commercial and the client whose campaigns play it. */
export interface MappedSpot {
  ref: number;
  /** The library item's code. */
  code: string;
  title: string;
  advertiserRef: number;
}

export interface MappedCampaignSpot {
  commercialRef: number;
  share: number;
  /** The days it runs within the campaign; null for the campaign's own first or last day. */
  startsOn: string | null;
  endsOn: string | null;
}

export interface MappedRule {
  /** Spots' rule and the weeks of its day part, such as "312/9". */
  ref: string;
  /** The ad blocks it plays in, by the minute that names them. */
  blocks: number[];
  /** Monday first. */
  playsPerDay: number[];
  /** 168 characters, Monday 00:00 first. */
  hours: string;
  spread: "even" | "every_hour";
  weeks: "all" | "even" | "odd";
  position: "any" | "first" | "second" | "last";
}

export interface MappedCampaign {
  ref: number;
  advertiserRef: number;
  name: string;
  startsOn: string;
  endsOn: string;
  cancelled: boolean;
  voiceSeparation: boolean;
  spots: MappedCampaignSpot[];
  rules: MappedRule[];
}

export type SpotsNoteCode =
  /** Left out: Spots books it for no client, or for one it no longer has. */
  | "campaign_without_client"
  /** Booked for several clients; it goes to the first. */
  | "campaign_of_several_clients"
  /** Not approved in Spots: brought in as cancelled, so that it does not start playing. */
  | "campaign_not_active"
  /** It never planned anything: brought in without a rule. */
  | "campaign_without_rule"
  /** The rule ran on other days than the campaign: the campaign takes the days its rules ran. */
  | "rule_dates_differ"
  /** A rule for a week of the month or for named weeks: Tinbox cannot say what Spots meant. */
  | "weeks_not_imported"
  /** Third or fourth in the block: Tinbox has first, second and last. */
  | "position_not_imported"
  /** No ad block of Spots' clock is where the rule plays. */
  | "rule_without_block"
  /** A way of spreading plays Spots has and the import does not know: spread evenly. */
  | "spread_not_known"
  /** A commercial that was replaced before it could play: left out of the campaign. */
  | "spot_never_ran"
  /** A campaign names a commercial Spots no longer has. */
  | "unknown_commercial"
  /** Campaigns of several clients play the same commercial; it belongs to the first. */
  | "spot_of_several_clients";

export interface MappedSpots {
  sectors: MappedSector[];
  advertisers: MappedAdvertiser[];
  spots: MappedSpot[];
  campaigns: MappedCampaign[];
  notes: { code: SpotsNoteCode; example: string }[];
}

const DAY_MS = 86_400_000;

const dayBefore = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Spots' place in a block as Tinbox's; null where Tinbox has none for it. */
const POSITIONS: ReadonlyMap<number, MappedRule["position"]> = new Map([
  [1, "first"],
  [2, "last"],
  [3, "second"],
]);

const WEEKS: ReadonlyMap<number, MappedRule["weeks"]> = new Map([
  [SPOTS_WEEKS.all, "all"],
  [SPOTS_WEEKS.even, "even"],
  [SPOTS_WEEKS.odd, "odd"],
]);

/**
 * The blocks a rule plays in: those of the clock with the rule's block position and event.
 *
 * Checked on Radio Beach's export (9 Dec 2026, 129,916 planned positions): every play of a rule
 * with block position 1 sits in the block at :03, the only one with that position (36,121
 * plays), and every play of a rule with position 2 in the block at :14 or :42 (93,780). The
 * station has one event, so that the event has to match as well rests on the column's name.
 */
export function blocksOf(
  rule: Pick<SpotsRule, "blockPosition" | "event">,
  source: Pick<SpotsExport, "blocks">,
): number[] {
  const minutes = source.blocks
    .filter((block) => block.blockPosition === rule.blockPosition && block.event === rule.event)
    .map((block) => block.minute);
  return [...new Set(minutes)].toSorted((a, b) => a - b);
}

/**
 * A rule's day parts as Tinbox rules: one for each set of weeks.
 *
 * "Schedule in specific hours" is one play in every hour the day part names. Checked on Radio
 * Beach's export: on 25,533 of 25,625 days of such rules the planned hours are exactly the named
 * ones, and every day part names as many hours as it has plays (2,093 weekdays). "Equal spread
 * during day" is taken at its word: no planned positions of such a rule are left to check it on.
 */
function rulesOf(
  rule: SpotsRule,
  source: SpotsExport,
  note: (code: SpotsNoteCode, example: string) => void,
): MappedRule[] {
  const where = `rule ${rule.id} of campaign ${rule.campaignId}`;
  const blocks = blocksOf(rule, source);
  if (blocks.length === 0) {
    note("rule_without_block", where);
    return [];
  }
  let position: MappedRule["position"] = "any";
  if (rule.position !== null) {
    const known = POSITIONS.get(rule.position);
    if (known) position = known;
    else note("position_not_imported", where);
  }
  let spread: MappedRule["spread"] = "even";
  if (rule.per === SPOTS_PER.namedHours) spread = "every_hour";
  else if (rule.per !== SPOTS_PER.spread) note("spread_not_known", where);

  const mapped: MappedRule[] = [];
  for (const part of rule.dayParts) {
    const weeks = WEEKS.get(part.weeks);
    if (!weeks || part.days.length !== 7) {
      note("weeks_not_imported", where);
      continue;
    }
    mapped.push({
      ref: `${rule.id}/${part.weeks}`,
      blocks,
      playsPerDay: part.days.map((day) => Math.max(0, day.plays)),
      hours: part.days.map((day) => day.hours).join(""),
      spread,
      weeks,
      position,
    });
  }
  return mapped;
}

/** A commercial's share and days within a campaign; null for the campaign's own first or last day. */
interface Window {
  percentage: number;
  startsOn: string | null;
  endsOn: string | null;
}

/** A commercial on two of a campaign's rules runs whenever either does. */
const either = (a: Window, b: Window): Window => ({
  percentage: Math.max(a.percentage, b.percentage),
  startsOn: a.startsOn === null || b.startsOn === null ? null : ([a.startsOn, b.startsOn].toSorted()[0] ?? null),
  endsOn: a.endsOn === null || b.endsOn === null ? null : ([a.endsOn, b.endsOn].toSorted()[1] ?? null),
});

/**
 * The commercials of a campaign's rules with the days each ran. A commercial that was taken out
 * ends the day before; the one that replaced it starts that day.
 */
function spotsOf(
  campaign: SpotsCampaign,
  dates: { startsOn: string; endsOn: string },
  used: readonly SpotsRuleCommercial[],
  commercials: ReadonlySet<number>,
  note: (code: SpotsNoteCode, example: string) => void,
): MappedCampaignSpot[] {
  const byCommercial = new Map<number, Window>();
  for (const row of used) {
    const where = `commercial ${row.commercialId} of campaign ${campaign.id} "${campaign.name}"`;
    if (!commercials.has(row.commercialId)) {
      note("unknown_commercial", where);
      continue;
    }
    const replaced =
      row.replaces === null
        ? undefined
        : used.find(
            (other) =>
              other.ruleId === row.ruleId &&
              other !== row &&
              [other.id, other.commercialId].includes(row.replaces ?? 0),
          );
    let startsOn = replaced?.inactiveFrom ?? null;
    let endsOn = row.inactiveFrom === null ? null : dayBefore(row.inactiveFrom);
    if (startsOn !== null && startsOn <= dates.startsOn) startsOn = null;
    if (endsOn !== null && endsOn >= dates.endsOn) endsOn = null;
    if ((startsOn ?? dates.startsOn) > (endsOn ?? dates.endsOn)) {
      note("spot_never_ran", where);
      continue;
    }
    const window: Window = { percentage: row.percentage, startsOn, endsOn };
    const known = byCommercial.get(row.commercialId);
    byCommercial.set(row.commercialId, known ? either(known, window) : window);
  }
  const whole = [...byCommercial.values()].map((spot) => Math.max(1, Math.round(spot.percentage)));
  const divisor = whole.reduce(gcd, 0) || 1;
  return [...byCommercial.entries()].map(([commercialRef, spot]) => ({
    commercialRef,
    share: Math.min(100, Math.max(1, Math.round(Math.max(1, Math.round(spot.percentage)) / divisor))),
    startsOn: spot.startsOn,
    endsOn: spot.endsOn,
  }));
}

export function mapSpots(source: SpotsExport): MappedSpots {
  const notes: MappedSpots["notes"] = [];
  const note = (code: SpotsNoteCode, example: string): void => {
    notes.push({ code, example });
  };

  const sectorNames = distinctNames(source.branches);
  const sectors = source.branches.map((branch) => ({
    ref: branch.id,
    name: sectorNames.get(branch.id) ?? branch.name,
  }));
  const sectorRefs = new Set(sectors.map((sector) => sector.ref));

  const advertiserNames = distinctNames(source.accounts);
  const advertisers = source.accounts.map((account) => ({
    ref: account.id,
    name: advertiserNames.get(account.id) ?? account.name,
    reference: account.number,
    sectorRef: account.branchId !== null && sectorRefs.has(account.branchId) ? account.branchId : null,
  }));
  const advertiserRefs = new Set(advertisers.map((advertiser) => advertiser.ref));

  const commercials = new Map(source.commercials.map((commercial) => [commercial.id, commercial]));
  const commercialIds = new Set(commercials.keys());
  const rulesByCampaign = new Map<number, SpotsRule[]>();
  for (const rule of source.rules) {
    rulesByCampaign.set(rule.campaignId, [...(rulesByCampaign.get(rule.campaignId) ?? []), rule]);
  }
  const usedByRule = new Map<number, SpotsRuleCommercial[]>();
  for (const row of source.ruleCommercials) usedByRule.set(row.ruleId, [...(usedByRule.get(row.ruleId) ?? []), row]);

  const campaigns: MappedCampaign[] = [];
  /** The client of each commercial: the first campaign that plays it decides. */
  const ownerOf = new Map<number, number>();
  for (const campaign of source.campaigns.toSorted((a, b) => a.id - b.id)) {
    const where = `campaign ${campaign.id} "${campaign.name}"`;
    const advertiserRef = campaign.accountIds.find((id) => advertiserRefs.has(id));
    if (advertiserRef === undefined) {
      note("campaign_without_client", where);
      continue;
    }
    if (campaign.accountIds.length > 1) note("campaign_of_several_clients", where);

    const rules = rulesByCampaign.get(campaign.id) ?? [];
    if (rules.length === 0) note("campaign_without_rule", where);
    // The days the campaign was on air: the days its rules ran, within its own.
    let { startsOn, endsOn } = campaign;
    const from = rules.map((rule) => rule.startsOn).toSorted()[0];
    const to = rules
      .map((rule) => rule.endsOn)
      .toSorted()
      .at(-1);
    if (from !== undefined && to !== undefined && (from !== startsOn || to !== endsOn)) {
      const first = from > startsOn ? from : startsOn;
      const last = to < endsOn ? to : endsOn;
      if (first <= last) {
        startsOn = first;
        endsOn = last;
      }
      note("rule_dates_differ", where);
    }
    if (endsOn < startsOn) endsOn = startsOn;

    const notActive = campaign.status === SPOTS_STATUS.notPlanned || campaign.status === SPOTS_STATUS.approved;
    if (notActive) note("campaign_not_active", where);

    const spots = spotsOf(
      campaign,
      { startsOn, endsOn },
      rules.flatMap((rule) => usedByRule.get(rule.id) ?? []),
      commercialIds,
      note,
    );
    for (const spot of spots) {
      const owner = ownerOf.get(spot.commercialRef);
      if (owner === undefined) ownerOf.set(spot.commercialRef, advertiserRef);
      else if (owner !== advertiserRef) note("spot_of_several_clients", `commercial ${spot.commercialRef}, ${where}`);
    }

    campaigns.push({
      ref: campaign.id,
      advertiserRef,
      name: campaign.name.trim() === "" ? `Campaign ${campaign.id}` : campaign.name.trim(),
      startsOn,
      endsOn,
      cancelled: campaign.status === SPOTS_STATUS.cancelled || notActive,
      voiceSeparation: campaign.voiceSeparation,
      spots,
      rules: rules.flatMap((rule) => rulesOf(rule, source, note)),
    });
  }

  const spots: MappedSpot[] = [];
  for (const [commercialRef, advertiserRef] of ownerOf) {
    const commercial = commercials.get(commercialRef);
    if (!commercial) continue;
    spots.push({
      ref: commercialRef,
      code: commercial.code,
      title: commercial.name.trim(),
      advertiserRef,
    });
  }
  spots.sort((a, b) => a.ref - b.ref);

  return { sectors, advertisers, spots, campaigns, notes };
}
