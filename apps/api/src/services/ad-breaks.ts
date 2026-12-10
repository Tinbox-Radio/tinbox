import { breakKey } from "@tinbox/ads";
import { newId, type Tx } from "@tinbox/db";
import {
  adPlacement,
  adSource,
  advertiser,
  campaign,
  campaignRule,
  campaignSpot,
  item,
  sector,
  spot,
  type PlacementOrigin,
} from "@tinbox/db/schema";
import type { NotPlayable } from "@tinbox/playout";
import { addDays, hoursOfDay, wallTime, type DayHour } from "@tinbox/scheduler";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { StationContext } from "../principal.ts";
import type { NewPlacement, PlacementPatch } from "../schemas-ads.ts";
import { breaksOfHour, planAds, readBreakLengths, storedBreaks, type PlacementRow } from "./ad-plan.ts";
import { itemLengths } from "./item-length.ts";
import { notPlayable } from "./playout.ts";
import {
  loadProgramme,
  lockSchedule,
  programmeOf,
  readProgramme,
  type BreakTypeInfo,
  type Programme,
} from "./programme.ts";
import { syncBreaks } from "./schedule.ts";

/**
 * A station's breaks as people see and change them: what stands in each break of a day, and the
 * spots a person puts in, moves or locks. After every change the day is planned again around it.
 */

export interface PlacementJson {
  id: string;
  hourStartsAt: string;
  breakTypeId: string;
  ordinal: number;
  /** Its place in the break, from 0. */
  position: number;
  itemId: string;
  origin: PlacementOrigin;
  campaignId: string | null;
  ruleId: string | null;
  sourceId: string | null;
  locked: boolean;
  /** What the play gave up to get its place: see `AD_RULES` in @tinbox/ads. */
  dropped: string[];
  /** For a play a person moved to another hour: the hour it was planned in. */
  standsFor: string | null;
  /** Its time on air; null when not known. */
  durationMs: number | null;
}

export interface BreakJson {
  hourStartsAt: string;
  day: string;
  hour: number;
  breakTypeId: string;
  /** From 0: which break of its type in the hour. */
  ordinal: number;
  /** The ad source that fills it; null when Tinbox plans it from campaigns. */
  sourceId: string | null;
  /** The source's file for the day has not arrived: the length is what the type usually takes. */
  waiting: boolean;
  /** The hour is on air or over: the break stays as it is. */
  started: boolean;
  /** The hour has a schedule. Without one, the break is where the hour's clock puts it. */
  scheduled: boolean;
  /** When the schedule has it go on air; null without a schedule, and for a break that does not play. */
  plannedAt: string | null;
  /** Time on air with the break type's jingles; 0 for a break without spots, which does not play. */
  lengthMs: number;
  maxSpots: number | null;
  maxMs: number | null;
  spots: PlacementJson[];
}

/** The tune that opens or closes the breaks of a type. */
export interface BreakTune {
  title: string;
  /** Its time on air; 0 while neither its cue points nor its file say. */
  lengthMs: number;
}

export interface BreaksJson {
  breaks: BreakJson[];
  /** The break types of the breaks, by id. */
  breakTypes: Record<
    string,
    { name: string; opensWith: BreakTune | null; closesWith: BreakTune | null; archived: boolean }
  >;
  /** The ad sources that fill some of the breaks, by id. */
  sources: Record<string, { name: string }>;
  /** Every item the breaks name. */
  items: Record<string, { title: string; code: string | null; advertiserId: string | null }>;
  /** The spots that cannot go on air as they are, with why: a box is not given them. */
  problems: Record<string, NotPlayable>;
  /** The campaigns, advertisers and their sectors behind the spots, for those who may see them. */
  campaigns: Record<string, { name: string; advertiserId: string }>;
  advertisers: Record<string, { name: string; sectorId: string | null }>;
  sectors: Record<string, { name: string }>;
}

const PlannedBreak = z.object({ at: z.coerce.number(), offset_ms: z.number().int().nullable() });

/**
 * When the schedule has the breaks of its hours go on air: per hour, by the instant it starts,
 * the time into the hour of each break in the order they play; null for one that does not play.
 */
async function plannedBreakTimes(
  tx: Tx,
  orgId: string,
  stationId: string,
  from: number,
  to: number,
): Promise<Map<number, (number | null)[]>> {
  const found = await tx.execute(
    sql`select (extract(epoch from h.starts_at) * 1000)::bigint as at, e.offset_ms
          from schedule_hour h
          join schedule_entry e on e.org_id = h.org_id and e.hour_id = h.id and e.kind = 'break'
         where h.org_id = ${orgId} and h.station_id = ${stationId}
           and h.starts_at >= ${new Date(from)} and h.starts_at < ${new Date(to)}
         order by h.starts_at, e.position`,
  );
  const times = new Map<number, (number | null)[]>();
  for (const row of PlannedBreak.array().parse(found.rows)) {
    const list = times.get(row.at) ?? [];
    list.push(row.offset_ms);
    times.set(row.at, list);
  }
  return times;
}

const NOTHING: BreaksJson = {
  breaks: [],
  breakTypes: {},
  sources: {},
  items: {},
  problems: {},
  campaigns: {},
  advertisers: {},
  sectors: {},
};

const placementJson = (row: PlacementRow, lengths: ReadonlyMap<string, number>): PlacementJson => ({
  id: row.id,
  hourStartsAt: row.hourStartsAt.toISOString(),
  breakTypeId: row.breakTypeId,
  ordinal: row.ordinal,
  position: row.position,
  itemId: row.itemId,
  origin: row.origin,
  campaignId: row.campaignId,
  ruleId: row.ruleId,
  sourceId: row.sourceId,
  locked: row.locked,
  dropped: row.dropped,
  standsFor: row.standsFor?.toISOString() ?? null,
  durationMs: lengths.get(row.itemId) ?? null,
});

/** The breaks of the days with what stands in them, in the order they play. */
export async function readBreaks(
  tx: Tx,
  orgId: string,
  station: StationContext,
  from: string,
  days: number,
  now: Date,
  withNames: boolean,
): Promise<BreaksJson> {
  const source = await readProgramme(tx, orgId, station.id);
  const programme = programmeOf(source);
  const hours: DayHour[] = [];
  for (let offset = 0; offset < days; offset++) hours.push(...hoursOfDay(addDays(from, offset), station.timezone));
  const first = hours[0];
  const last = hours.at(-1);
  if (!first || !last) return NOTHING;

  const stored = await storedBreaks(tx, orgId, station.id, first.startsAt, last.startsAt + 1);
  const plannedTimes = await plannedBreakTimes(tx, orgId, station.id, first.startsAt, last.startsAt + 1);
  const rows = await tx
    .select()
    .from(adPlacement)
    .where(
      and(
        eq(adPlacement.orgId, orgId),
        eq(adPlacement.stationId, station.id),
        gte(adPlacement.day, from),
        lt(adPlacement.day, addDays(from, days)),
      ),
    )
    .orderBy(asc(adPlacement.hourStartsAt), asc(adPlacement.position), asc(adPlacement.id));
  const itemIds = [...new Set(rows.map((row) => row.itemId))];
  const lengths = await itemLengths(tx, orgId, itemIds);
  const breakLengths = await readBreakLengths(tx, orgId, station.id, programme, hours);
  const held = new Map<string, PlacementJson[]>();
  for (const row of rows) {
    const key = breakKey({ ...row, hourStartsAt: row.hourStartsAt.getTime() });
    const list = held.get(key) ?? [];
    list.push(placementJson(row, lengths));
    held.set(key, list);
  }

  const breaks: BreakJson[] = [];
  for (const hour of hours) {
    // The schedule's break entries and the breaks of the hour are the same list, in the same order.
    const times = plannedTimes.get(hour.startsAt) ?? [];
    for (const [nth, found] of breaksOfHour(programme, stored, hour).entries()) {
      const type = programme.breakTypes.get(found.breakTypeId);
      if (!type) continue;
      const spots = held.get(breakKey({ hourStartsAt: hour.startsAt, ...found })) ?? [];
      const offsetMs = times[nth] ?? null;
      breaks.push({
        hourStartsAt: new Date(hour.startsAt).toISOString(),
        day: hour.day,
        hour: hour.hour,
        breakTypeId: found.breakTypeId,
        ordinal: found.ordinal,
        sourceId: type.adSourceId,
        waiting: breakLengths.waiting(hour, found.breakTypeId),
        started: hour.startsAt <= now.getTime(),
        scheduled: stored.has(hour.startsAt),
        plannedAt: offsetMs === null ? null : new Date(hour.startsAt + offsetMs).toISOString(),
        lengthMs: breakLengths.of(hour, found.breakTypeId, found.ordinal),
        maxSpots: type.maxSpots,
        maxMs: type.maxMs,
        spots,
      });
    }
  }

  const items: BreaksJson["items"] = {};
  const campaigns: BreaksJson["campaigns"] = {};
  const advertisers: BreaksJson["advertisers"] = {};
  const sectors: BreaksJson["sectors"] = {};

  const typeIds = new Set(breaks.map((entry) => entry.breakTypeId));
  const types = source.breakTypes.filter((type) => typeIds.has(type.id));
  const tuneIds = types.flatMap((type) => [type.openItemId, type.closeItemId]).filter((id) => id !== null);
  const tuneTitles = new Map<string, string>();
  if (tuneIds.length > 0) {
    const named = await tx
      .select({ id: item.id, title: item.title })
      .from(item)
      .where(and(eq(item.orgId, orgId), inArray(item.id, tuneIds)));
    for (const row of named) tuneTitles.set(row.id, row.title);
  }
  const tune = (itemId: string | null): BreakTune | null => {
    const title = itemId === null ? undefined : tuneTitles.get(itemId);
    return itemId === null || title === undefined ? null : { title, lengthMs: source.jingleMs.get(itemId) ?? 0 };
  };
  const breakTypes: BreaksJson["breakTypes"] = {};
  for (const type of types) {
    breakTypes[type.id] = {
      name: type.name,
      opensWith: tune(type.openItemId),
      closesWith: tune(type.closeItemId),
      archived: type.archived,
    };
  }
  const sources: BreaksJson["sources"] = {};
  const sourceIds = [...new Set(breaks.flatMap((entry) => (entry.sourceId === null ? [] : [entry.sourceId])))];
  if (sourceIds.length > 0) {
    const named = await tx
      .select({ id: adSource.id, name: adSource.name })
      .from(adSource)
      .where(and(eq(adSource.orgId, orgId), inArray(adSource.id, sourceIds)));
    for (const row of named) sources[row.id] = { name: row.name };
  }

  if (itemIds.length > 0) {
    const named = await tx
      .select({ id: item.id, title: item.title, code: item.code, advertiserId: spot.advertiserId })
      .from(item)
      .leftJoin(spot, and(eq(spot.orgId, item.orgId), eq(spot.itemId, item.id)))
      .where(and(eq(item.orgId, orgId), inArray(item.id, itemIds)));
    for (const row of named) {
      items[row.id] = { title: row.title, code: row.code, advertiserId: withNames ? row.advertiserId : null };
    }
  }
  const campaignIds = [...new Set(rows.flatMap((row) => (row.campaignId === null ? [] : [row.campaignId])))];
  if (withNames && campaignIds.length > 0) {
    const named = await tx
      .select({ id: campaign.id, name: campaign.name, advertiserId: campaign.advertiserId })
      .from(campaign)
      .where(and(eq(campaign.orgId, orgId), inArray(campaign.id, campaignIds)));
    for (const row of named) campaigns[row.id] = { name: row.name, advertiserId: row.advertiserId };
  }
  const advertiserIds = [
    ...new Set([
      ...Object.values(campaigns).map((entry) => entry.advertiserId),
      ...Object.values(items).flatMap((entry) => (entry.advertiserId === null ? [] : [entry.advertiserId])),
    ]),
  ];
  if (withNames && advertiserIds.length > 0) {
    const named = await tx
      .select({ id: advertiser.id, name: advertiser.name, sectorId: advertiser.sectorId })
      .from(advertiser)
      .where(and(eq(advertiser.orgId, orgId), inArray(advertiser.id, advertiserIds)));
    for (const row of named) advertisers[row.id] = { name: row.name, sectorId: row.sectorId };
    const sectorIds = [...new Set(named.flatMap((row) => (row.sectorId === null ? [] : [row.sectorId])))];
    if (sectorIds.length > 0) {
      const lines = await tx
        .select({ id: sector.id, name: sector.name })
        .from(sector)
        .where(and(eq(sector.orgId, orgId), inArray(sector.id, sectorIds)));
      for (const row of lines) sectors[row.id] = { name: row.name };
    }
  }
  const problems = Object.fromEntries(await notPlayable(tx, orgId, new Set(itemIds)));
  return { breaks, breakTypes, sources, items, problems, campaigns, advertisers, sectors };
}

export type PlacementChange =
  | { outcome: "done"; before: PlacementJson | null; after: PlacementJson | null }
  | {
      outcome:
        | "not_found"
        /** The hour is on air or over. */
        | "hour_started"
        /** The hour has no such break. */
        | "no_such_break"
        /** An ad source fills this break type: its spots come from the source's file. */
        | "fed_by_source"
        /** The spot was placed by an ad source: change it there. */
        | "from_source"
        /** The break holds as much as its type allows. */
        | "break_full"
        /** The item is not a spot or a promo. */
        | "not_a_spot"
        /** The campaign has no rule at this station, does not run that day, or does not play the item on it. */
        | "not_in_campaign"
        /** A campaign asked for this play: change the campaign, or unlock the spot. */
        | "planned_by_campaign";
    };

type Refusal = Exclude<PlacementChange, { outcome: "done" }>["outcome"];

interface Target {
  hour: DayHour;
  type: BreakTypeInfo;
  breakTypeId: string;
  ordinal: number;
}

/** The break a person names, if the hour has it, has not started and Tinbox plans it. */
async function openBreak(
  tx: Tx,
  orgId: string,
  station: StationContext,
  programme: Programme,
  at: { hourStartsAt: Date; breakTypeId: string; ordinal: number },
  now: Date,
): Promise<Target | Refusal> {
  const instant = at.hourStartsAt.getTime();
  const { day } = wallTime(instant, station.timezone);
  const hour = hoursOfDay(day, station.timezone).find((entry) => entry.startsAt === instant);
  if (!hour) return "no_such_break";
  if (instant <= now.getTime()) return "hour_started";
  const stored = await storedBreaks(tx, orgId, station.id, instant, instant + 1);
  const found = breaksOfHour(programme, stored, hour).some(
    (entry) => entry.breakTypeId === at.breakTypeId && entry.ordinal === at.ordinal,
  );
  const type = programme.breakTypes.get(at.breakTypeId);
  if (!found || !type) return "no_such_break";
  if (type.adSourceId !== null) return "fed_by_source";
  return { hour, type, breakTypeId: at.breakTypeId, ordinal: at.ordinal };
}

/** The spots of a break, without one of them. */
async function spotsIn(
  tx: Tx,
  orgId: string,
  stationId: string,
  at: { hourStartsAt: Date; breakTypeId: string; ordinal: number },
  without: string | null,
) {
  const rows = await tx
    .select()
    .from(adPlacement)
    .where(
      and(
        eq(adPlacement.orgId, orgId),
        eq(adPlacement.stationId, stationId),
        eq(adPlacement.hourStartsAt, at.hourStartsAt),
        eq(adPlacement.breakTypeId, at.breakTypeId),
        eq(adPlacement.ordinal, at.ordinal),
      ),
    );
  return rows.filter((row) => row.id !== without);
}

/**
 * Makes the place a person asked for free and answers it: the break's other spots keep their
 * order, and what stood at that place or after it moves one place on. A place past the end is
 * the last one. The planner seats what people hold in place first, each at the place it has, so
 * two spots that said the same place would be seated by chance.
 */
async function makeRoomAt(tx: Tx, orgId: string, others: readonly PlacementRow[], position: number): Promise<number> {
  const inOrder = others.toSorted((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const place = Math.min(position, inOrder.length);
  const moved = inOrder.flatMap((row, index) => {
    const to = index < place ? index : index + 1;
    return row.position === to ? [] : [{ id: row.id, to }];
  });
  if (moved.length === 0) return place;
  // One statement: a break holds a hundred spots at most.
  const places = sql.join(
    moved.map((row) => sql`(${row.id}, ${row.to}::integer)`),
    sql`, `,
  );
  await tx.execute(
    sql`update ad_placement p set position = v.position
          from (values ${places}) as v(id, position)
         where p.org_id = ${orgId} and p.id = v.id`,
  );
  return place;
}

/** Whether one more spot of this length goes in the break. */
async function hasRoom(tx: Tx, orgId: string, target: Target, standing: readonly PlacementRow[], itemId: string) {
  const { maxSpots, maxMs } = target.type;
  if (maxSpots !== null && standing.length >= maxSpots) return false;
  if (maxMs === null) return true;
  const lengths = await itemLengths(tx, orgId, [itemId, ...standing.map((row) => row.itemId)]);
  const total = [itemId, ...standing.map((row) => row.itemId)].reduce((sum, id) => sum + (lengths.get(id) ?? 0), 0);
  return total <= maxMs;
}

/** Plans the days around a change again and lays out the hours it touched. */
async function settle(
  tx: Tx,
  orgId: string,
  station: StationContext,
  programme: Programme,
  touched: readonly { startsAt: number; day: string }[],
  now: Date,
): Promise<void> {
  const hours = new Set(touched.map((hour) => hour.startsAt));
  for (const day of new Set(touched.map((hour) => hour.day))) {
    // One day after the other: the transaction's connection takes one query at a time.
    // oxlint-disable-next-line no-await-in-loop
    const outcome = await planAds(tx, orgId, station, { from: day, days: 1 }, now, {
      programme: () => Promise.resolve(programme),
    });
    for (const at of outcome.changed) hours.add(at);
  }
  await syncBreaks(tx, orgId, station.id, hours, programme, now);
}

async function readPlacement(tx: Tx, orgId: string, stationId: string, placementId: string) {
  const [row] = await tx
    .select()
    .from(adPlacement)
    .where(and(eq(adPlacement.orgId, orgId), eq(adPlacement.stationId, stationId), eq(adPlacement.id, placementId)));
  if (!row) return null;
  return { row, json: placementJson(row, await itemLengths(tx, orgId, [row.itemId])) };
}

/** Puts a spot in a break by hand. It is locked there, and the planner works around it. */
export async function addPlacement(
  tx: Tx,
  orgId: string,
  station: StationContext,
  body: z.output<typeof NewPlacement>,
  now: Date,
): Promise<PlacementChange> {
  await lockSchedule(tx, station.id);
  const programme = await loadProgramme(tx, orgId, station.id);
  const target = await openBreak(tx, orgId, station, programme, body, now);
  if (typeof target === "string") return { outcome: target };

  const [found] = await tx
    .select({ kind: item.kind, archivedAt: item.archivedAt })
    .from(item)
    .where(and(eq(item.orgId, orgId), eq(item.id, body.itemId)));
  if (!found || found.archivedAt !== null || (found.kind !== "spot" && found.kind !== "promo")) {
    return { outcome: "not_a_spot" };
  }
  if (body.campaignId !== null) {
    // What the planner goes by when it keeps a spot a person placed (`stillRuns` of `planAds`):
    // the campaign has a rule at this station, runs that day and plays this spot on it. A play
    // it would not keep must not be taken in.
    const [runs] = await tx
      .select({
        startsOn: campaign.startsOn,
        endsOn: campaign.endsOn,
        cancelledAt: campaign.cancelledAt,
        spotStartsOn: campaignSpot.startsOn,
        spotEndsOn: campaignSpot.endsOn,
      })
      .from(campaign)
      .innerJoin(campaignSpot, and(eq(campaignSpot.orgId, campaign.orgId), eq(campaignSpot.campaignId, campaign.id)))
      .where(and(eq(campaign.orgId, orgId), eq(campaign.id, body.campaignId), eq(campaignSpot.itemId, body.itemId)));
    const [here] = await tx
      .select({ id: campaignRule.id })
      .from(campaignRule)
      .where(
        and(
          eq(campaignRule.orgId, orgId),
          eq(campaignRule.campaignId, body.campaignId),
          eq(campaignRule.stationId, station.id),
        ),
      )
      .limit(1);
    const { day } = target.hour;
    if (
      !runs ||
      !here ||
      runs.cancelledAt !== null ||
      day < runs.startsOn ||
      day > runs.endsOn ||
      day < (runs.spotStartsOn ?? runs.startsOn) ||
      day > (runs.spotEndsOn ?? runs.endsOn)
    ) {
      return { outcome: "not_in_campaign" };
    }
  }
  const standing = await spotsIn(tx, orgId, station.id, body, null);
  if (!(await hasRoom(tx, orgId, target, standing, body.itemId))) return { outcome: "break_full" };
  const position = body.position === undefined ? standing.length : await makeRoomAt(tx, orgId, standing, body.position);

  const id = newId("adPlacement");
  await tx.insert(adPlacement).values({
    id,
    orgId,
    stationId: station.id,
    hourStartsAt: body.hourStartsAt,
    day: target.hour.day,
    breakTypeId: target.breakTypeId,
    ordinal: target.ordinal,
    position,
    itemId: body.itemId,
    origin: "manual",
    campaignId: body.campaignId,
    locked: true,
    createdAt: now,
    updatedAt: now,
  });
  await settle(tx, orgId, station, programme, [target.hour], now);
  const after = await readPlacement(tx, orgId, station.id, id);
  return { outcome: "done", before: null, after: after?.json ?? null };
}

/** Moves a spot to another break or place, or locks and unlocks it. A moved spot is locked. */
export async function changePlacement(
  tx: Tx,
  orgId: string,
  station: StationContext,
  placementId: string,
  patch: z.output<typeof PlacementPatch>,
  now: Date,
): Promise<PlacementChange> {
  await lockSchedule(tx, station.id);
  const before = await readPlacement(tx, orgId, station.id, placementId);
  if (!before) return { outcome: "not_found" };
  const { row } = before;
  if (row.origin === "source") return { outcome: "from_source" };
  if (row.hourStartsAt.getTime() <= now.getTime()) return { outcome: "hour_started" };

  const programme = await loadProgramme(tx, orgId, station.id);
  const to = {
    hourStartsAt: patch.hourStartsAt ?? row.hourStartsAt,
    breakTypeId: patch.breakTypeId ?? row.breakTypeId,
    ordinal: patch.ordinal ?? row.ordinal,
  };
  const otherBreak =
    to.hourStartsAt.getTime() !== row.hourStartsAt.getTime() ||
    to.breakTypeId !== row.breakTypeId ||
    to.ordinal !== row.ordinal;
  const moved = otherBreak || (patch.position !== undefined && patch.position !== row.position);
  const touched = [{ startsAt: row.hourStartsAt.getTime(), day: row.day }];
  let position = row.position;
  let day = row.day;
  if (moved) {
    const standing = await spotsIn(tx, orgId, station.id, to, row.id);
    if (otherBreak) {
      const target = await openBreak(tx, orgId, station, programme, to, now);
      if (typeof target === "string") return { outcome: target };
      if (!(await hasRoom(tx, orgId, target, standing, row.itemId))) return { outcome: "break_full" };
      day = target.hour.day;
      touched.push(target.hour);
    }
    // Without a place it goes last in another break; with one, what stands there makes room.
    position = patch.position === undefined ? standing.length : await makeRoomAt(tx, orgId, standing, patch.position);
  }
  // Where a person put it is where it stays: only a spot left in its place can be unlocked.
  const locked = moved ? true : (patch.locked ?? row.locked);
  // A campaign's play that goes to another hour still is the play of the hour it was planned
  // in, until it is unlocked and the planner takes over again.
  const plannedFor = row.standsFor ?? row.hourStartsAt;
  const elsewhere = row.ruleId !== null && to.hourStartsAt.getTime() !== plannedFor.getTime();
  await tx
    .update(adPlacement)
    .set({ ...to, day, position, locked, standsFor: locked && elsewhere ? plannedFor : null, updatedAt: now })
    .where(eq(adPlacement.id, row.id));
  await settle(tx, orgId, station, programme, touched, now);
  // Unlocked, the planner may have taken it away to place the play elsewhere.
  const after = await readPlacement(tx, orgId, station.id, placementId);
  return { outcome: "done", before: before.json, after: after?.json ?? null };
}

/** Takes out a spot a person put in. A campaign's own plays are changed in the campaign. */
export async function removePlacement(
  tx: Tx,
  orgId: string,
  station: StationContext,
  placementId: string,
  now: Date,
): Promise<PlacementChange> {
  await lockSchedule(tx, station.id);
  const before = await readPlacement(tx, orgId, station.id, placementId);
  if (!before) return { outcome: "not_found" };
  const { row } = before;
  if (row.origin === "source") return { outcome: "from_source" };
  if (row.hourStartsAt.getTime() <= now.getTime()) return { outcome: "hour_started" };
  if (row.origin !== "manual") return { outcome: "planned_by_campaign" };
  await tx.delete(adPlacement).where(eq(adPlacement.id, row.id));
  const programme = await loadProgramme(tx, orgId, station.id);
  await settle(tx, orgId, station, programme, [{ startsAt: row.hourStartsAt.getTime(), day: row.day }], now);
  return { outcome: "done", before: before.json, after: null };
}
