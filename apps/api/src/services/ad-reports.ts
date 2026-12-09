import { daysBetween, proofOfPlay, type AiredPlay, type PlannedPlay } from "@tinbox/ads";
import type { Tx } from "@tinbox/db";
import {
  adPlacement,
  advertiser,
  breakType,
  campaign,
  campaignRule,
  campaignSpot,
  item,
  play,
  spot,
} from "@tinbox/db/schema";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, max, notInArray, or } from "drizzle-orm";
import type { Cell } from "../csv.ts";
import type { StationContext } from "../principal.ts";
import { readBreaks } from "./ad-breaks.ts";
import { orgToday } from "./ads.ts";

/**
 * What the sales team reads back: proof of play (what was planned against what the play log
 * says went on air), how full the breaks are, and the campaigns that end soon.
 */

const HOUR_MS = 3_600_000;
/** How far outside its hour a play may have started and still prove a spot planned in it. */
export const PROOF_SLACK_MS = 10 * 60_000;

export type ProofState =
  /** Planned, and the play log has it. */
  | "aired"
  /** Planned, and the play log, which reaches past its hour, does not have it. */
  | "missed"
  /** On air without a planned spot: before Tinbox planned the station, or put on by hand. */
  | "unplanned"
  /** Planned in an hour the play log does not reach yet. */
  | "pending";

export interface ProofCounts {
  /** Every planned spot of the period: aired, missed and pending together. */
  planned: number;
  aired: number;
  missed: number;
  unplanned: number;
  pending: number;
  /** Everything that went on air: aired and unplanned together. */
  plays: number;
}

export interface ProofLineJson {
  state: ProofState;
  /** The station's day and hour of the planned spot; of the play for one that was not planned. */
  day: string;
  hour: number;
  itemId: string;
  advertiserId: string | null;
  /** For a play that was not planned: the campaign whose spot it was on that day, if any. */
  campaignId: string | null;
  breakTypeId: string | null;
  plannedHour: string | null;
  airedAt: string | null;
  /** How long it was on air; null when the log does not say. */
  airedMs: number | null;
}

interface SpotCounts extends ProofCounts {
  itemId: string;
  title: string;
  code: string | null;
}
interface CampaignCounts extends ProofCounts {
  campaignId: string | null;
  name: string | null;
  spots: SpotCounts[];
}
interface AdvertiserCounts extends ProofCounts {
  advertiserId: string | null;
  name: string | null;
  campaigns: CampaignCounts[];
}

export interface ProofReportJson {
  from: string;
  to: string;
  /** The start of the newest play the station's log has; null for a station without plays. */
  logUntil: string | null;
  totals: ProofCounts;
  /** By name; plays of spots that are nobody's come last, without a name. */
  advertisers: AdvertiserCounts[];
  /** In time order; only when asked for. */
  lines?: ProofLineJson[];
}

export interface ProofFilter {
  from: string;
  to: string;
  advertiserId?: string | undefined;
  campaignId?: string | undefined;
  lines: boolean;
}

const noCounts = (): ProofCounts => ({ planned: 0, aired: 0, missed: 0, unplanned: 0, pending: 0, plays: 0 });

const count = (counts: ProofCounts, state: ProofState): void => {
  counts[state]++;
  if (state !== "unplanned") counts.planned++;
  if (state === "aired" || state === "unplanned") counts.plays++;
};

const byText = (a: string | null, b: string | null): number =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b, "en", { sensitivity: "base" });

/** A campaign's spot with the days it runs, for finding the campaign of a play nobody planned. */
interface SpotDays {
  campaignId: string;
  startsOn: string;
  endsOn: string;
}

/** The campaign a spot belongs to on a day: of several, the one that started last. */
export function campaignOn(candidates: readonly SpotDays[], day: string): string | null {
  const running = candidates.filter((entry) => entry.startsOn <= day && day <= entry.endsOn);
  const [found] = running.toSorted(
    (a, b) => b.startsOn.localeCompare(a.startsOn) || a.campaignId.localeCompare(b.campaignId),
  );
  return found?.campaignId ?? null;
}

/**
 * Proof of play for a station and a period of its days. A planned spot is proved by a play of the
 * same item that started in its hour (see `proofOfPlay`). Plays count when the item is a spot, is
 * somebody's spot, or was planned in the period: a jingle in the music is no ad, and neither is
 * the tune that opens or closes a break.
 */
export async function proofReport(
  tx: Tx,
  orgId: string,
  station: StationContext,
  filter: ProofFilter,
): Promise<ProofReportJson> {
  const start = hoursOfDay(filter.from, station.timezone)[0]?.startsAt ?? 0;
  const end = hoursOfDay(addDays(filter.to, 1), station.timezone)[0]?.startsAt ?? start;

  // An hour either side: a play just outside the period may prove a spot planned inside it, and
  // a play just inside it a spot of the hour before.
  const placements = await tx
    .select({
      id: adPlacement.id,
      itemId: adPlacement.itemId,
      hourStartsAt: adPlacement.hourStartsAt,
      breakTypeId: adPlacement.breakTypeId,
      campaignId: adPlacement.campaignId,
    })
    .from(adPlacement)
    .where(
      and(
        eq(adPlacement.orgId, orgId),
        eq(adPlacement.stationId, station.id),
        gte(adPlacement.hourStartsAt, new Date(start - HOUR_MS)),
        lt(adPlacement.hourStartsAt, new Date(end + HOUR_MS)),
      ),
    );
  const placedItems = [...new Set(placements.map((row) => row.itemId))];
  // The tune that opens or closes a break is part of the break, whatever kind of item it is.
  const tunes = await tx
    .select({ open: breakType.openItemId, close: breakType.closeItemId })
    .from(breakType)
    .where(and(eq(breakType.orgId, orgId), eq(breakType.stationId, station.id)));
  const tuneIds = [...new Set(tunes.flatMap((row) => [row.open, row.close]).filter((id) => id !== null))];
  const plays = await tx
    .select({ id: play.id, itemId: item.id, startedAt: play.startedAt, endedAt: play.endedAt })
    .from(play)
    .innerJoin(item, and(eq(item.orgId, play.orgId), eq(item.id, play.itemId)))
    .leftJoin(spot, and(eq(spot.orgId, item.orgId), eq(spot.itemId, item.id)))
    .where(
      and(
        eq(play.orgId, orgId),
        eq(play.stationId, station.id),
        gte(play.startedAt, new Date(start - HOUR_MS - PROOF_SLACK_MS)),
        lt(play.startedAt, new Date(end + HOUR_MS + PROOF_SLACK_MS)),
        or(
          eq(item.kind, "spot"),
          isNotNull(spot.advertiserId),
          placedItems.length > 0 ? inArray(item.id, placedItems) : undefined,
        ),
        tuneIds.length > 0 ? notInArray(item.id, tuneIds) : undefined,
      ),
    );
  const [newest] = await tx
    .select({ at: max(play.startedAt) })
    .from(play)
    .where(and(eq(play.orgId, orgId), eq(play.stationId, station.id)));
  const logUntil = newest?.at ?? null;

  const placementOf = new Map(placements.map((row) => [row.id, row]));
  const playOf = new Map(plays.map((row) => [row.id, row]));
  const planned: PlannedPlay[] = placements.map((row) => ({
    ref: row.id,
    itemId: row.itemId,
    from: row.hourStartsAt.getTime(),
    to: row.hourStartsAt.getTime() + HOUR_MS,
  }));
  const aired: AiredPlay[] = plays.map((row) => ({ ref: row.id, itemId: row.itemId, at: row.startedAt.getTime() }));
  const proof = proofOfPlay(planned, aired, PROOF_SLACK_MS);

  // Whose spot each item is, and the campaigns it runs in, for plays nobody planned.
  const itemIds = [...new Set([...placedItems, ...plays.map((row) => row.itemId)])];
  const items = new Map<string, { title: string; code: string | null; advertiserId: string | null }>();
  const spotDays = new Map<string, SpotDays[]>();
  const campaigns = new Map<string, { name: string; advertiserId: string }>();
  if (itemIds.length > 0) {
    const named = await tx
      .select({ id: item.id, title: item.title, code: item.code, advertiserId: spot.advertiserId })
      .from(item)
      .leftJoin(spot, and(eq(spot.orgId, item.orgId), eq(spot.itemId, item.id)))
      .where(and(eq(item.orgId, orgId), inArray(item.id, itemIds)));
    for (const row of named) items.set(row.id, row);
    const running = await tx
      .select({
        itemId: campaignSpot.itemId,
        campaignId: campaign.id,
        startsOn: campaign.startsOn,
        endsOn: campaign.endsOn,
        spotStartsOn: campaignSpot.startsOn,
        spotEndsOn: campaignSpot.endsOn,
      })
      .from(campaignSpot)
      .innerJoin(campaign, and(eq(campaign.orgId, campaignSpot.orgId), eq(campaign.id, campaignSpot.campaignId)))
      .where(and(eq(campaignSpot.orgId, orgId), inArray(campaignSpot.itemId, itemIds)));
    for (const row of running) {
      const list = spotDays.get(row.itemId) ?? [];
      list.push({
        campaignId: row.campaignId,
        startsOn: row.spotStartsOn !== null && row.spotStartsOn > row.startsOn ? row.spotStartsOn : row.startsOn,
        endsOn: row.spotEndsOn !== null && row.spotEndsOn < row.endsOn ? row.spotEndsOn : row.endsOn,
      });
      spotDays.set(row.itemId, list);
    }
  }

  const lines: ProofLineJson[] = [];
  for (const line of proof.lines) {
    const placed = line.planned ? placementOf.get(line.planned.ref) : undefined;
    const heard = line.aired ? playOf.get(line.aired.ref) : undefined;
    const at = placed?.hourStartsAt.getTime() ?? heard?.startedAt.getTime();
    const itemId = placed?.itemId ?? heard?.itemId;
    // A line belongs to the period by its planned hour, or by its own time when it had none.
    if (at === undefined || itemId === undefined || at < start || at >= end) continue;
    const wall = wallTime(at, station.timezone);
    const state: ProofState = !placed
      ? "unplanned"
      : heard
        ? "aired"
        : logUntil !== null && at + HOUR_MS + PROOF_SLACK_MS <= logUntil.getTime()
          ? "missed"
          : "pending";
    lines.push({
      state,
      day: wall.day,
      hour: wall.hour,
      itemId,
      advertiserId: null,
      campaignId: placed ? placed.campaignId : campaignOn(spotDays.get(itemId) ?? [], wall.day),
      breakTypeId: placed?.breakTypeId ?? null,
      plannedHour: placed?.hourStartsAt.toISOString() ?? null,
      airedAt: heard?.startedAt.toISOString() ?? null,
      airedMs: heard?.endedAt ? heard.endedAt.getTime() - heard.startedAt.getTime() : null,
    });
  }

  const campaignIds = [...new Set(lines.flatMap((line) => (line.campaignId === null ? [] : [line.campaignId])))];
  if (campaignIds.length > 0) {
    const named = await tx
      .select({ id: campaign.id, name: campaign.name, advertiserId: campaign.advertiserId })
      .from(campaign)
      .where(and(eq(campaign.orgId, orgId), inArray(campaign.id, campaignIds)));
    for (const row of named) campaigns.set(row.id, row);
  }
  // A spot is its campaign's client's; outside a campaign, the client it is the spot of.
  for (const line of lines) {
    const ofCampaign = line.campaignId === null ? undefined : campaigns.get(line.campaignId);
    line.advertiserId = ofCampaign?.advertiserId ?? items.get(line.itemId)?.advertiserId ?? null;
  }
  const kept = lines.filter(
    (line) =>
      (filter.advertiserId === undefined || line.advertiserId === filter.advertiserId) &&
      (filter.campaignId === undefined || line.campaignId === filter.campaignId),
  );

  const advertiserIds = [...new Set(kept.flatMap((line) => (line.advertiserId === null ? [] : [line.advertiserId])))];
  const advertiserNames = new Map<string, string>();
  if (advertiserIds.length > 0) {
    const named = await tx
      .select({ id: advertiser.id, name: advertiser.name })
      .from(advertiser)
      .where(and(eq(advertiser.orgId, orgId), inArray(advertiser.id, advertiserIds)));
    for (const row of named) advertiserNames.set(row.id, row.name);
  }

  const totals = noCounts();
  const tree = new Map<string | null, AdvertiserCounts & { byCampaign: Map<string | null, CampaignCounts> }>();
  for (const line of kept) {
    let ofAdvertiser = tree.get(line.advertiserId);
    if (!ofAdvertiser) {
      ofAdvertiser = {
        advertiserId: line.advertiserId,
        name: line.advertiserId === null ? null : (advertiserNames.get(line.advertiserId) ?? null),
        ...noCounts(),
        campaigns: [],
        byCampaign: new Map(),
      };
      tree.set(line.advertiserId, ofAdvertiser);
    }
    let ofCampaign = ofAdvertiser.byCampaign.get(line.campaignId);
    if (!ofCampaign) {
      ofCampaign = {
        campaignId: line.campaignId,
        name: line.campaignId === null ? null : (campaigns.get(line.campaignId)?.name ?? null),
        ...noCounts(),
        spots: [],
      };
      ofAdvertiser.byCampaign.set(line.campaignId, ofCampaign);
    }
    let ofSpot = ofCampaign.spots.find((entry) => entry.itemId === line.itemId);
    if (!ofSpot) {
      const named = items.get(line.itemId);
      ofSpot = { itemId: line.itemId, title: named?.title ?? "", code: named?.code ?? null, ...noCounts() };
      ofCampaign.spots.push(ofSpot);
    }
    for (const counts of [totals, ofAdvertiser, ofCampaign, ofSpot]) count(counts, line.state);
  }
  const advertisers = [...tree.values()]
    .map(({ byCampaign, ...entry }) => ({
      ...entry,
      campaigns: [...byCampaign.values()]
        .map((held) => ({ ...held, spots: held.spots.toSorted((a, b) => byText(a.title, b.title)) }))
        .toSorted((a, b) => byText(a.name, b.name)),
    }))
    .toSorted((a, b) => byText(a.name, b.name));

  return {
    from: filter.from,
    to: filter.to,
    logUntil: logUntil?.toISOString() ?? null,
    totals,
    advertisers,
    ...(filter.lines ? { lines: kept } : {}),
  };
}

const two = (value: number): string => String(value).padStart(2, "0");

/** An instant as the station's wall shows it, to the second: 2026-12-14 10:03:27. */
const wallClock = (at: string, timeZone: string): string => {
  const ms = new Date(at).getTime();
  const wall = wallTime(ms, timeZone);
  // Every time zone is whole minutes from UTC: the seconds are the same everywhere.
  return `${wall.day} ${two(wall.hour)}:${two(wall.minute)}:${two(Math.floor(ms / 1000) % 60)}`;
};

export const PROOF_CSV_HEADER = [
  "Day",
  "Hour",
  "State",
  "Advertiser",
  "Campaign",
  "Spot",
  "Code",
  "On air at",
  "Seconds on air",
] as const;

/** The report's lines as the rows of a spreadsheet, with names in place of ids. */
export function proofRows(report: ProofReportJson, timeZone: string): Cell[][] {
  const advertisers = new Map<string | null, string | null>();
  const campaigns = new Map<string | null, string | null>();
  const spots = new Map<string, { title: string; code: string | null }>();
  for (const ofAdvertiser of report.advertisers) {
    advertisers.set(ofAdvertiser.advertiserId, ofAdvertiser.name);
    for (const ofCampaign of ofAdvertiser.campaigns) {
      campaigns.set(ofCampaign.campaignId, ofCampaign.name);
      for (const ofSpot of ofCampaign.spots) spots.set(ofSpot.itemId, ofSpot);
    }
  }
  return (report.lines ?? []).map((line) => [
    line.day,
    line.hour,
    line.state,
    advertisers.get(line.advertiserId) ?? null,
    campaigns.get(line.campaignId) ?? null,
    spots.get(line.itemId)?.title ?? null,
    spots.get(line.itemId)?.code ?? null,
    line.airedAt === null ? null : wallClock(line.airedAt, timeZone),
    line.airedMs === null ? null : Math.round(line.airedMs / 1000),
  ]);
}

export interface FillCounts {
  /** Breaks the clocks have in the period. */
  breaks: number;
  /** Of those, the breaks with at least one spot. */
  used: number;
  spots: number;
  /** The spots' time on air, without the break's jingles. */
  spotMs: number;
  /** Places and time still free under the break types' limits; null where a type has no limit. */
  freeSpots: number | null;
  freeMs: number | null;
}

export interface FillReportJson {
  from: string;
  days: number;
  totals: FillCounts;
  breakTypes: (FillCounts & { breakTypeId: string; name: string; maxSpots: number | null; maxMs: number | null })[];
  /** By hour of the day (0 to 23) and break type. */
  hours: (FillCounts & { hour: number; breakTypeId: string })[];
  byDay: (FillCounts & { day: string })[];
}

const noFill = (): FillCounts => ({ breaks: 0, used: 0, spots: 0, spotMs: 0, freeSpots: 0, freeMs: 0 });

/** The row of a key in a map, made when it is not there yet. */
const into = <Key, Row>(map: Map<Key, Row>, key: Key, make: () => Row): Row => {
  const found = map.get(key) ?? make();
  map.set(key, found);
  return found;
};

/** How full the station's breaks are over a number of days: planned spots against the limits. */
export async function fillReport(
  tx: Tx,
  orgId: string,
  station: StationContext,
  from: string,
  days: number,
  now: Date,
): Promise<FillReportJson> {
  const view = await readBreaks(tx, orgId, station, from, days, now, false);
  const types = await tx
    .select({ id: breakType.id, name: breakType.name, maxSpots: breakType.maxSpots, maxMs: breakType.maxMs })
    .from(breakType)
    .where(and(eq(breakType.orgId, orgId), eq(breakType.stationId, station.id)))
    .orderBy(asc(breakType.nameKey));

  const totals = noFill();
  const byType = new Map<string, FillCounts>();
  const byHour = new Map<string, FillCounts & { hour: number; breakTypeId: string }>();
  const byDay = new Map<string, FillCounts>();
  for (const held of view.breaks) {
    const spotMs = held.spots.reduce((sum, entry) => sum + (entry.durationMs ?? 0), 0);
    const targets = [
      totals,
      into(byType, held.breakTypeId, noFill),
      into(byHour, `${held.hour}:${held.breakTypeId}`, () => ({
        ...noFill(),
        hour: held.hour,
        breakTypeId: held.breakTypeId,
      })),
      into(byDay, held.day, noFill),
    ];
    for (const counts of targets) {
      counts.breaks++;
      if (held.spots.length > 0) counts.used++;
      counts.spots += held.spots.length;
      counts.spotMs += spotMs;
      // One break without a limit and nobody can say how much is free.
      counts.freeSpots =
        counts.freeSpots === null || held.maxSpots === null
          ? null
          : counts.freeSpots + Math.max(0, held.maxSpots - held.spots.length);
      counts.freeMs =
        counts.freeMs === null || held.maxMs === null ? null : counts.freeMs + Math.max(0, held.maxMs - spotMs);
    }
  }
  return {
    from,
    days,
    totals,
    breakTypes: types.flatMap((type) => {
      const counts = byType.get(type.id);
      return counts
        ? [{ breakTypeId: type.id, name: type.name, maxSpots: type.maxSpots, maxMs: type.maxMs, ...counts }]
        : [];
    }),
    hours: [...byHour.values()].toSorted((a, b) => a.hour - b.hour || a.breakTypeId.localeCompare(b.breakTypeId)),
    byDay: [...byDay.entries()].map(([day, counts]) => ({ day, ...counts })),
  };
}

export interface RenewalJson {
  campaignId: string;
  name: string;
  advertiserId: string;
  advertiserName: string;
  startsOn: string;
  endsOn: string;
  /** 0 for a campaign that ends today; below 0 for one that has ended. */
  daysLeft: number;
  /** The stations it plays on. */
  stationIds: string[];
  /** The client's campaign that carries on after this one: the first that ends later. */
  next: { campaignId: string; name: string; startsOn: string; endsOn: string } | null;
}

export interface RenewalsJson {
  today: string;
  /** The first and last day a campaign in the list ends on. */
  from: string;
  until: string;
  campaigns: RenewalJson[];
}

/**
 * The campaigns that end within the days to come, and those that ended in the last `endedDays`
 * days, soonest first, each with what its client has after it: the list of clients to call.
 */
export async function renewals(
  tx: Tx,
  orgId: string,
  window: { days: number; endedDays: number },
  now: Date,
): Promise<RenewalsJson> {
  const today = await orgToday(tx, orgId, now);
  const from = addDays(today, -window.endedDays);
  const until = addDays(today, window.days);
  const ending = await tx
    .select({
      id: campaign.id,
      name: campaign.name,
      advertiserId: campaign.advertiserId,
      advertiserName: advertiser.name,
      startsOn: campaign.startsOn,
      endsOn: campaign.endsOn,
    })
    .from(campaign)
    .innerJoin(advertiser, and(eq(advertiser.orgId, campaign.orgId), eq(advertiser.id, campaign.advertiserId)))
    .where(
      and(
        eq(campaign.orgId, orgId),
        isNull(campaign.cancelledAt),
        gte(campaign.endsOn, from),
        lte(campaign.endsOn, until),
      ),
    )
    .orderBy(asc(campaign.endsOn), asc(advertiser.nameKey), asc(campaign.id));
  if (ending.length === 0) return { today, from, until, campaigns: [] };

  const advertiserIds = [...new Set(ending.map((row) => row.advertiserId))];
  const others = await tx
    .select({
      id: campaign.id,
      name: campaign.name,
      advertiserId: campaign.advertiserId,
      startsOn: campaign.startsOn,
      endsOn: campaign.endsOn,
    })
    .from(campaign)
    .where(
      and(
        eq(campaign.orgId, orgId),
        isNull(campaign.cancelledAt),
        inArray(campaign.advertiserId, advertiserIds),
        gte(campaign.endsOn, from),
      ),
    )
    .orderBy(asc(campaign.startsOn), asc(campaign.id));
  const rules = await tx
    .selectDistinct({ campaignId: campaignRule.campaignId, stationId: campaignRule.stationId })
    .from(campaignRule)
    .where(
      and(
        eq(campaignRule.orgId, orgId),
        inArray(
          campaignRule.campaignId,
          ending.map((row) => row.id),
        ),
      ),
    )
    .orderBy(asc(campaignRule.stationId));

  return {
    today,
    from,
    until,
    campaigns: ending.map((row) => {
      const next = others.find(
        (other) => other.advertiserId === row.advertiserId && other.id !== row.id && other.endsOn > row.endsOn,
      );
      return {
        campaignId: row.id,
        name: row.name,
        advertiserId: row.advertiserId,
        advertiserName: row.advertiserName,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        daysLeft: daysBetween(today, row.endsOn),
        stationIds: rules.filter((rule) => rule.campaignId === row.id).map((rule) => rule.stationId),
        next: next ? { campaignId: next.id, name: next.name, startsOn: next.startsOn, endsOn: next.endsOn } : null,
      };
    }),
  };
}
