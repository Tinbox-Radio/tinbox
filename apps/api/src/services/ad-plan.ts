import {
  breakKey,
  breakLengthMs,
  numberedBreaks,
  planDay,
  type AdRule,
  type BreakSlot,
  type Campaign,
  type CampaignRule,
  type KeptSpot,
  type Unplaced,
  type Weeks,
} from "@tinbox/ads";
import { newId, type Tx } from "@tinbox/db";
import {
  adPlacement,
  adSourceDay,
  advertiser,
  campaign,
  campaignRule,
  campaignRuleBreakType,
  campaignSpot,
  spot,
} from "@tinbox/db/schema";
import { addDays, hash32, hoursOfDay, wallTime, type Clock, type DayHour } from "@tinbox/scheduler";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { StationContext } from "../principal.ts";
import { PLAN_AHEAD_DAYS } from "../schemas-ads.ts";
import { itemLengths } from "./item-length.ts";
import { clockFor, lockSchedule, type Programme } from "./programme.ts";

/**
 * Planning a station's ads: the campaigns that run there, the breaks of its days and what stands
 * in them go to `planDay` of @tinbox/ads, and what comes back is stored as placements. Nothing
 * here touches the schedule: the schedule service reads the placements when it lays out an hour.
 */

export type PlacementRow = typeof adPlacement.$inferSelect;

/** A break of an hour: its type and which break of that type in the hour, from 0. */
export interface HourBreak {
  breakTypeId: string;
  ordinal: number;
}

const StoredBreak = z.object({ at: z.coerce.number(), break_type_id: z.string().nullable() });

/**
 * The breaks of the hours that have a schedule, by the instant the hour starts: the type of each
 * break in order. An hour with a schedule and no breaks has an empty list; an hour without a
 * schedule is not in the map.
 */
export async function storedBreaks(
  tx: Tx,
  orgId: string,
  stationId: string,
  from: number,
  to: number,
): Promise<Map<number, string[]>> {
  const found = await tx.execute(
    sql`select (extract(epoch from h.starts_at) * 1000)::bigint as at, e.break_type_id
          from schedule_hour h
          left join schedule_entry e on e.org_id = h.org_id and e.hour_id = h.id and e.kind = 'break'
         where h.org_id = ${orgId} and h.station_id = ${stationId}
           and h.starts_at >= ${new Date(from)} and h.starts_at < ${new Date(to)}
         order by h.starts_at, e.position`,
  );
  const stored = new Map<number, string[]>();
  for (const row of StoredBreak.array().parse(found.rows)) {
    const list = stored.get(row.at) ?? [];
    if (row.break_type_id !== null) list.push(row.break_type_id);
    stored.set(row.at, list);
  }
  return stored;
}

/**
 * The breaks an hour has: those of its schedule when it has one, otherwise those of its clock.
 * `fresh` names hours that are about to get a new schedule, so their clock counts.
 */
export function breaksOfHour(
  programme: Programme,
  stored: ReadonlyMap<number, readonly string[]>,
  hour: Pick<DayHour, "startsAt" | "day" | "hour">,
  fresh: ReadonlySet<number> = new Set(),
): HourBreak[] {
  const scheduled = fresh.has(hour.startsAt) ? undefined : stored.get(hour.startsAt);
  const elements = scheduled
    ? scheduled.map((breakTypeId) => ({ kind: "break", breakTypeId }))
    : (clockFor(programme, hour)?.elements ?? []);
  return numberedBreaks(elements).map(({ breakTypeId, ordinal }) => ({ breakTypeId, ordinal }));
}

/** How long each break of a run of hours is on air. */
export interface BreakLengths {
  of(hour: Pick<DayHour, "startsAt" | "day">, breakTypeId: string, ordinal: number): number;
  /** Whether the break type's ad source has not sent its file for the hour's day yet. */
  waiting(hour: Pick<DayHour, "day">, breakTypeId: string): boolean;
}

/**
 * Reads how long the breaks of these hours are: as long as their spots, with the break type's
 * jingles around them. A break without spots has no length. Only a break that waits for an ad
 * source's file of the day is planned with what a break of its type usually takes.
 */
export async function readBreakLengths(
  tx: Tx,
  orgId: string,
  stationId: string,
  programme: Programme,
  hours: readonly Pick<DayHour, "startsAt" | "day">[],
): Promise<BreakLengths> {
  const spots = new Map<string, number[]>();
  const received = new Set<string>();
  const first = hours[0];
  if (first) {
    let from = first.startsAt;
    let to = first.startsAt;
    let firstDay = first.day;
    let lastDay = first.day;
    for (const hour of hours) {
      from = Math.min(from, hour.startsAt);
      to = Math.max(to, hour.startsAt);
      if (hour.day < firstDay) firstDay = hour.day;
      if (hour.day > lastDay) lastDay = hour.day;
    }
    const rows = await tx
      .select({
        hourStartsAt: adPlacement.hourStartsAt,
        breakTypeId: adPlacement.breakTypeId,
        ordinal: adPlacement.ordinal,
        itemId: adPlacement.itemId,
      })
      .from(adPlacement)
      .where(
        and(
          eq(adPlacement.orgId, orgId),
          eq(adPlacement.stationId, stationId),
          gte(adPlacement.hourStartsAt, new Date(from)),
          lte(adPlacement.hourStartsAt, new Date(to)),
        ),
      );
    const lengths = await itemLengths(
      tx,
      orgId,
      rows.map((row) => row.itemId),
    );
    for (const row of rows) {
      const key = breakKey({ ...row, hourStartsAt: row.hourStartsAt.getTime() });
      const list = spots.get(key) ?? [];
      list.push(lengths.get(row.itemId) ?? 0);
      spots.set(key, list);
    }
    const days = await tx
      .select({ sourceId: adSourceDay.sourceId, day: adSourceDay.day })
      .from(adSourceDay)
      .where(
        and(
          eq(adSourceDay.orgId, orgId),
          eq(adSourceDay.stationId, stationId),
          gte(adSourceDay.day, firstDay),
          lte(adSourceDay.day, lastDay),
        ),
      );
    for (const row of days) received.add(`${row.sourceId}:${row.day}`);
  }
  const waiting: BreakLengths["waiting"] = (hour, breakTypeId) => {
    const sourceId = programme.breakTypes.get(breakTypeId)?.adSourceId ?? null;
    return sourceId !== null && !received.has(`${sourceId}:${hour.day}`);
  };
  return {
    waiting,
    of(hour, breakTypeId, ordinal) {
      const type = programme.breakTypes.get(breakTypeId);
      if (!type) return 0;
      const held = spots.get(breakKey({ hourStartsAt: hour.startsAt, breakTypeId, ordinal }));
      if (held) return breakLengthMs(type.openMs, held, type.closeMs);
      return waiting(hour, breakTypeId) && type.expectedMs > 0 ? type.openMs + type.expectedMs + type.closeMs : 0;
    },
  };
}

/** A clock with each break as long as it is in this hour. */
export function withBreakLengths(clock: Clock, hour: Pick<DayHour, "startsAt" | "day">, lengths: BreakLengths): Clock {
  const numbered = new Map(numberedBreaks(clock.elements).map((found) => [found.index, found]));
  return {
    ...clock,
    elements: clock.elements.map((element, index) => {
      const found = numbered.get(index);
      return found && element.kind === "break"
        ? { ...element, durationMs: lengths.of(hour, found.breakTypeId, found.ordinal) }
        : element;
    }),
  };
}

const weeksOf = (row: typeof campaignRule.$inferSelect): Weeks => {
  if (row.weeks !== "cycle") return { kind: row.weeks };
  return { kind: "cycle", length: row.cycleLength ?? 1, week: row.cycleWeek ?? 1 };
};

/**
 * The campaigns that run at the station on any of the days, as the planner reads them. A spot
 * whose length is not known, whose file cannot be played or that is archived is left out: a
 * campaign with no other spot is then reported as having none.
 */
async function liveCampaigns(
  tx: Tx,
  orgId: string,
  stationId: string,
  from: string,
  to: string,
): Promise<Map<string, Campaign>> {
  const rules = await tx
    .select({ rule: campaignRule, campaign, sectorId: advertiser.sectorId })
    .from(campaignRule)
    .innerJoin(campaign, and(eq(campaign.orgId, campaignRule.orgId), eq(campaign.id, campaignRule.campaignId)))
    .innerJoin(advertiser, and(eq(advertiser.orgId, campaign.orgId), eq(advertiser.id, campaign.advertiserId)))
    .where(
      and(
        eq(campaignRule.orgId, orgId),
        eq(campaignRule.stationId, stationId),
        isNull(campaign.cancelledAt),
        gte(campaign.endsOn, from),
        lte(campaign.startsOn, to),
      ),
    )
    .orderBy(campaignRule.id);
  const campaignIds = [...new Set(rules.map((row) => row.campaign.id))];
  if (campaignIds.length === 0) return new Map();

  const types = await tx
    .select({ ruleId: campaignRuleBreakType.ruleId, breakTypeId: campaignRuleBreakType.breakTypeId })
    .from(campaignRuleBreakType)
    .where(and(eq(campaignRuleBreakType.orgId, orgId), eq(campaignRuleBreakType.stationId, stationId)));
  const typesOf = new Map<string, string[]>();
  for (const row of types) {
    const list = typesOf.get(row.ruleId) ?? [];
    list.push(row.breakTypeId);
    typesOf.set(row.ruleId, list);
  }

  const spots = await tx
    .select({
      campaignId: campaignSpot.campaignId,
      itemId: campaignSpot.itemId,
      share: campaignSpot.share,
      startsOn: campaignSpot.startsOn,
      endsOn: campaignSpot.endsOn,
      voice: spot.voiceKey,
    })
    .from(campaignSpot)
    .innerJoin(spot, and(eq(spot.orgId, campaignSpot.orgId), eq(spot.itemId, campaignSpot.itemId)))
    .where(and(eq(campaignSpot.orgId, orgId), inArray(campaignSpot.campaignId, campaignIds)))
    .orderBy(campaignSpot.campaignId, campaignSpot.itemId);
  const lengths = await itemLengths(
    tx,
    orgId,
    spots.map((row) => row.itemId),
    true,
  );

  // The order the campaigns were booked in: by the time they were made, then by id (an id starts
  // with the time it was made) for campaigns made at the same moment.
  const made = new Map(rules.map((row) => [row.campaign.id, row.campaign.createdAt.getTime()]));
  const booked = new Map(
    [...made].toSorted(([a, madeA], [b, madeB]) => madeA - madeB || (a < b ? -1 : 1)).map(([id], index) => [id, index]),
  );

  const campaigns = new Map<string, Campaign & { spots: Campaign["spots"][number][]; rules: CampaignRule[] }>();
  for (const { rule, campaign: of, sectorId } of rules) {
    const known = campaigns.get(of.id) ?? {
      id: of.id,
      advertiserId: of.advertiserId,
      sectorId,
      bookingOrder: booked.get(of.id) ?? 0,
      startsOn: of.startsOn,
      endsOn: of.endsOn,
      separation: { advertiser: of.separateAdvertiser, sector: of.separateSector, voice: of.separateVoice },
      spots: [],
      rules: [],
    };
    known.rules.push({
      id: rule.id,
      playsPerDay: rule.playsPerDay,
      hours: rule.hours,
      breakTypeIds: typesOf.get(rule.id) ?? null,
      position: rule.position,
      spread: rule.spread,
      weeks: weeksOf(rule),
    });
    campaigns.set(of.id, known);
  }
  for (const row of spots) {
    const durationMs = lengths.get(row.itemId);
    if (durationMs === undefined) continue;
    campaigns.get(row.campaignId)?.spots.push({
      itemId: row.itemId,
      share: row.share,
      durationMs,
      voice: row.voice,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
    });
  }
  return campaigns;
}

/** Who a spot belongs to, for the separation rules around a spot that stays where it is. */
async function spotOwners(
  tx: Tx,
  orgId: string,
  itemIds: readonly string[],
): Promise<Map<string, { advertiserId: string; sectorId: string | null; voice: string | null }>> {
  const owners = new Map<string, { advertiserId: string; sectorId: string | null; voice: string | null }>();
  const wanted = [...new Set(itemIds)];
  for (let from = 0; from < wanted.length; from += 5000) {
    // One query after the other: the transaction's connection takes one at a time.
    // oxlint-disable-next-line no-await-in-loop
    const rows = await tx
      .select({
        itemId: spot.itemId,
        advertiserId: spot.advertiserId,
        voice: spot.voiceKey,
        sectorId: advertiser.sectorId,
      })
      .from(spot)
      .innerJoin(advertiser, and(eq(advertiser.orgId, spot.orgId), eq(advertiser.id, spot.advertiserId)))
      .where(and(eq(spot.orgId, orgId), inArray(spot.itemId, wanted.slice(from, from + 5000))));
    for (const row of rows) owners.set(row.itemId, row);
  }
  return owners;
}

export interface PlanRange {
  from: string;
  days: number;
}

export interface PlanOptions {
  /** The station's programme, loaded when the planner needs it. */
  programme: () => Promise<Programme>;
  /** Hours about to get a new schedule: their breaks are those of their clock. */
  fresh?: ReadonlySet<number>;
  /** Plan without storing anything. */
  dryRun?: boolean;
}

export interface PlanOutcome {
  /** The days planned: from today on, and no further ahead than ads are planned. */
  from: string;
  days: number;
  /** Spots standing in the breaks Tinbox plans, after planning. */
  placed: number;
  added: number;
  removed: number;
  /** Plays that got no place, day by day. */
  unplaced: (Unplaced & { day: string })[];
  /** The hours whose breaks changed, by the instant they start. */
  changed: Set<number>;
}

const identity = (at: {
  hourStartsAt: number;
  breakTypeId: string;
  ordinal: number;
  itemId: string;
  campaignId: string | null;
  ruleId: string | null;
}): string => `${breakKey(at)}:${at.itemId}:${at.campaignId}:${at.ruleId}`;

const sameRules = (a: readonly string[], b: readonly AdRule[]): boolean =>
  a.length === b.length && b.every((rule) => a.includes(rule));

/**
 * Plans the station's campaigns into the breaks of the days and stores the result. What a person
 * locked or placed by hand stays, and so does every hour that has started. Planning again with
 * nothing changed changes nothing. The caller lays out the hours named in `changed`.
 */
export async function planAds(
  tx: Tx,
  orgId: string,
  station: StationContext,
  range: PlanRange,
  now: Date,
  options: PlanOptions,
): Promise<PlanOutcome> {
  await lockSchedule(tx, station.id);
  const today = wallTime(now.getTime(), station.timezone).day;
  const from = range.from < today ? today : range.from;
  const last = [addDays(range.from, range.days - 1), addDays(today, PLAN_AHEAD_DAYS)].toSorted()[0] ?? from;
  const outcome: PlanOutcome = { from, days: 0, placed: 0, added: 0, removed: 0, unplaced: [], changed: new Set() };
  if (last < from) return outcome;

  const campaigns = await liveCampaigns(tx, orgId, station.id, from, last);
  const existing = await tx
    .select()
    .from(adPlacement)
    .where(
      and(
        eq(adPlacement.orgId, orgId),
        eq(adPlacement.stationId, station.id),
        gte(adPlacement.day, from),
        lte(adPlacement.day, last),
      ),
    )
    .orderBy(adPlacement.hourStartsAt, adPlacement.position, adPlacement.id);
  for (let day = from; day <= last; day = addDays(day, 1)) outcome.days++;
  // Nothing to place and nothing standing: the days are as they should be.
  if (campaigns.size === 0 && existing.length === 0) return outcome;

  const programme = await options.programme();
  const fresh = options.fresh ?? new Set<number>();
  const firstHour = hoursOfDay(from, station.timezone)[0]?.startsAt ?? 0;
  const lastHour = hoursOfDay(last, station.timezone).at(-1)?.startsAt ?? firstHour;
  const stored = await storedBreaks(tx, orgId, station.id, firstHour, lastHour + 1);
  const itemIds = existing.map((row) => row.itemId);
  const lengths = await itemLengths(tx, orgId, itemIds);
  const owners = await spotOwners(tx, orgId, itemIds);
  const byDay = new Map<string, PlacementRow[]>();
  for (const row of existing) {
    const list = byDay.get(row.day) ?? [];
    list.push(row);
    byDay.set(row.day, list);
  }

  const started = (at: number): boolean => at <= now.getTime();
  const plannedHere = (breakTypeId: string): boolean => {
    const type = programme.breakTypes.get(breakTypeId);
    return type !== undefined && type.adSourceId === null && !type.archived;
  };
  const asKept = (row: PlacementRow): KeptSpot => {
    const owner = owners.get(row.itemId);
    return {
      ref: row.id,
      hourStartsAt: row.hourStartsAt.getTime(),
      breakTypeId: row.breakTypeId,
      ordinal: row.ordinal,
      position: row.position,
      standsFor: row.standsFor?.getTime() ?? null,
      itemId: row.itemId,
      durationMs: lengths.get(row.itemId) ?? 0,
      campaignId: row.campaignId,
      ruleId: row.ruleId,
      advertiserId: owner?.advertiserId ?? null,
      sectorId: owner?.sectorId ?? null,
      voice: owner?.voice ?? null,
    };
  };
  /** Whether a spot a person holds in place may still play there: its campaign runs and has it. */
  const stillRuns = (row: PlacementRow): boolean => {
    if (row.campaignId === null) return true;
    const of = campaigns.get(row.campaignId);
    if (!of || row.day < of.startsOn || row.day > of.endsOn) return false;
    return of.spots.some(
      (held) =>
        held.itemId === row.itemId &&
        row.day >= (held.startsOn ?? of.startsOn) &&
        row.day <= (held.endsOn ?? of.endsOn),
    );
  };

  const inserts: (typeof adPlacement.$inferInsert)[] = [];
  const deletes: string[] = [];
  const moves: { id: string; position: number; dropped: AdRule[] | null }[] = [];
  for (let day = from; day <= last; day = addDays(day, 1)) {
    const hours = hoursOfDay(day, station.timezone);
    const slots: BreakSlot[] = [];
    for (const hour of hours) {
      for (const found of breaksOfHour(programme, stored, hour, fresh)) {
        const type = programme.breakTypes.get(found.breakTypeId);
        if (!type || !plannedHere(found.breakTypeId)) continue;
        slots.push({
          hourStartsAt: hour.startsAt,
          hour: hour.hour,
          weekHour: hour.weekHour,
          breakTypeId: found.breakTypeId,
          ordinal: found.ordinal,
          maxSpots: type.maxSpots,
          maxMs: type.maxMs,
          positions: type.positions,
          closed: started(hour.startsAt),
        });
      }
    }

    // What stays whatever the planner thinks, and what it may place again or take away.
    const kept = new Map<string, PlacementRow>();
    const loose = new Map<string, PlacementRow[]>();
    for (const row of byDay.get(day) ?? []) {
      const at = row.hourStartsAt.getTime();
      if (row.origin === "source") {
        // A source's spot in a break that Tinbox plans itself now has no place any more.
        if (!started(at) && plannedHere(row.breakTypeId)) {
          deletes.push(row.id);
          outcome.changed.add(at);
        }
        continue;
      }
      if (started(at) || ((row.locked || row.origin === "manual") && stillRuns(row))) {
        kept.set(row.id, row);
        continue;
      }
      const key = identity({ ...row, hourStartsAt: at });
      const list = loose.get(key) ?? [];
      list.push(row);
      loose.set(key, list);
    }

    const plan = planDay({
      day,
      hours: hours.map((hour) => ({ startsAt: hour.startsAt, weekHour: hour.weekHour })),
      breaks: slots,
      campaigns: [...campaigns.values()],
      kept: [...kept.values()].map(asKept),
      seed: hash32(`${station.id}:${day}`),
    });
    for (const line of plan.unplaced) outcome.unplaced.push({ ...line, day });
    outcome.placed += plan.spots.length;

    for (const placed of plan.spots) {
      const row = placed.keptRef === null ? loose.get(identity(placed))?.shift() : kept.get(placed.keptRef);
      if (!row) {
        if (placed.campaignId === null) continue;
        inserts.push({
          id: newId("adPlacement"),
          orgId,
          stationId: station.id,
          hourStartsAt: new Date(placed.hourStartsAt),
          day,
          breakTypeId: placed.breakTypeId,
          ordinal: placed.ordinal,
          position: placed.position,
          itemId: placed.itemId,
          origin: "planner",
          campaignId: placed.campaignId,
          ruleId: placed.ruleId,
          dropped: placed.dropped,
          createdAt: now,
          updatedAt: now,
        });
        outcome.added++;
        outcome.changed.add(placed.hourStartsAt);
        continue;
      }
      // An hour that has started is history: not even a place in the break is tidied up.
      if (started(placed.hourStartsAt)) continue;
      // A spot that is held keeps what it says it gave up; only its place can shift.
      const dropped = placed.keptRef === null && !sameRules(row.dropped, placed.dropped) ? placed.dropped : null;
      if (row.position === placed.position && dropped === null) continue;
      moves.push({ id: row.id, position: placed.position, dropped });
      outcome.changed.add(placed.hourStartsAt);
    }
    // Plays the plan no longer has, and held spots whose break is no longer in the hour.
    const gone = [...loose.values()].flat();
    for (const ref of plan.orphans) {
      const row = kept.get(ref);
      if (row && !started(row.hourStartsAt.getTime())) gone.push(row);
    }
    for (const row of gone) {
      deletes.push(row.id);
      outcome.removed++;
      outcome.changed.add(row.hourStartsAt.getTime());
    }
  }

  if (options.dryRun === true) return outcome;
  for (let at = 0; at < deletes.length; at += 5000) {
    // One query after the other: the transaction's connection takes one at a time.
    // oxlint-disable-next-line no-await-in-loop
    await tx
      .delete(adPlacement)
      .where(and(eq(adPlacement.orgId, orgId), inArray(adPlacement.id, deletes.slice(at, at + 5000))));
  }
  for (const move of moves) {
    // oxlint-disable-next-line no-await-in-loop
    await tx
      .update(adPlacement)
      .set({ position: move.position, ...(move.dropped ? { dropped: move.dropped } : {}), updatedAt: now })
      .where(and(eq(adPlacement.orgId, orgId), eq(adPlacement.id, move.id)));
  }
  for (let at = 0; at < inserts.length; at += 1000) {
    // oxlint-disable-next-line no-await-in-loop
    await tx.insert(adPlacement).values(inserts.slice(at, at + 1000));
  }
  return outcome;
}
