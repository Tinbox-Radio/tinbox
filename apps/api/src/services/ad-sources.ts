import { createHash } from "node:crypto";
import {
  fillFromSource,
  parseOnAirSpots,
  spotCodeKey,
  type BreakSlot,
  type BreakTarget,
  type FillProblem,
  type OnAirSpotsProblem,
  type PlannedSpot,
} from "@tinbox/ads";
import { nameKey, newId, type Tx } from "@tinbox/db";
import { adPlacement, adSource, adSourceBreak, adSourceDay, breakType, item } from "@tinbox/db/schema";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { and, asc, eq, gt, gte, inArray, isNull, lt, notInArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { StationContext } from "../principal.ts";
import { PLAN_AHEAD_DAYS, type AdSourceBody } from "../schemas-ads.ts";
import { breaksOfHour, storedBreaks } from "./ad-plan.ts";
import { itemLengths } from "./item-length.ts";
import { loadProgramme, lockSchedule } from "./programme.ts";
import { replanAds, syncBreaks, syncBreaksFrom } from "./schedule.ts";

/**
 * Ad sources: another planner, such as OnAir Spots, whose file of the day fills some of the
 * station's break types. A break type has one source or none; with none Tinbox plans it from
 * campaigns. The same spots are never planned in two places.
 */

type Body = z.output<typeof AdSourceBody>;

export interface AdSourceJson {
  id: string;
  name: string;
  format: (typeof adSource.$inferSelect)["format"];
  /** Which of the station's breaks each of the source's own break names stands for. */
  breaks: { key: string; breakTypeId: string; ordinal: number }[];
}

async function sourcesJson(tx: Tx, orgId: string, stationId: string, sourceId: string | null) {
  const rows = await tx
    .select()
    .from(adSource)
    .where(
      and(
        eq(adSource.orgId, orgId),
        eq(adSource.stationId, stationId),
        sourceId === null ? undefined : eq(adSource.id, sourceId),
      ),
    )
    .orderBy(asc(adSource.nameKey));
  const mapped = await tx
    .select()
    .from(adSourceBreak)
    .where(and(eq(adSourceBreak.orgId, orgId), eq(adSourceBreak.stationId, stationId)))
    .orderBy(asc(adSourceBreak.key));
  return rows.map((row): AdSourceJson => ({
    id: row.id,
    name: row.name,
    format: row.format,
    breaks: mapped
      .filter((entry) => entry.sourceId === row.id)
      .map((entry) => ({ key: entry.key, breakTypeId: entry.breakTypeId, ordinal: entry.ordinal })),
  }));
}

export const listAdSources = (tx: Tx, orgId: string, stationId: string): Promise<AdSourceJson[]> =>
  sourcesJson(tx, orgId, stationId, null);

export async function readAdSource(
  tx: Tx,
  orgId: string,
  stationId: string,
  sourceId: string,
): Promise<AdSourceJson | null> {
  const [found] = await sourcesJson(tx, orgId, stationId, sourceId);
  return found ?? null;
}

export type AdSourceSaved =
  | { outcome: "done"; before: AdSourceJson | null; after: AdSourceJson }
  | { outcome: "not_found" }
  /** A break type the body names is not one of this station's. */
  | { outcome: "unknown_break_type"; breakTypeId: string }
  /** Another source fills this break type already: one source per break type. */
  | { outcome: "fed_by_another"; breakTypeId: string };

/** Says which break types the source feeds, and which of their breaks its names stand for. */
async function writeMapping(
  tx: Tx,
  orgId: string,
  stationId: string,
  sourceId: string,
  breaks: Body["breaks"],
): Promise<Extract<AdSourceSaved, { outcome: "unknown_break_type" | "fed_by_another" }> | null> {
  const typeIds = [...new Set(breaks.map((entry) => entry.breakTypeId))];
  const ofStation = and(eq(breakType.orgId, orgId), eq(breakType.stationId, stationId));
  const types =
    typeIds.length === 0
      ? []
      : await tx
          .select({ id: breakType.id, adSourceId: breakType.adSourceId })
          .from(breakType)
          .where(and(ofStation, inArray(breakType.id, typeIds)))
          .for("update");
  const known = new Map(types.map((type) => [type.id, type.adSourceId]));
  for (const breakTypeId of typeIds) {
    const feeder = known.get(breakTypeId);
    if (feeder === undefined) return { outcome: "unknown_break_type", breakTypeId };
    if (feeder !== null && feeder !== sourceId) return { outcome: "fed_by_another", breakTypeId };
  }
  // The names first, then the break types they pointed at: a name may only point at a break
  // type its source feeds.
  await tx.delete(adSourceBreak).where(and(eq(adSourceBreak.orgId, orgId), eq(adSourceBreak.sourceId, sourceId)));
  await tx
    .update(breakType)
    .set({ adSourceId: null })
    .where(
      and(
        ofStation,
        eq(breakType.adSourceId, sourceId),
        typeIds.length === 0 ? undefined : notInArray(breakType.id, typeIds),
      ),
    );
  if (typeIds.length > 0) {
    await tx
      .update(breakType)
      .set({ adSourceId: sourceId })
      .where(and(ofStation, inArray(breakType.id, typeIds)));
  }
  if (breaks.length > 0) {
    await tx.insert(adSourceBreak).values(breaks.map((entry) => ({ orgId, stationId, sourceId, ...entry })));
  }
  return null;
}

/**
 * After a source's break types or names changed: what it placed in hours to come no longer
 * says where its spots go, so those placements and the days they came from are dropped and the
 * breaks wait for the source's file again. Tinbox's own planner takes over the break types the
 * source let go of, and leaves the ones it took.
 */
async function afterMappingChange(
  tx: Tx,
  orgId: string,
  station: StationContext,
  sourceId: string,
  now: Date,
): Promise<void> {
  const today = wallTime(now.getTime(), station.timezone).day;
  await tx
    .delete(adPlacement)
    .where(and(eq(adPlacement.orgId, orgId), eq(adPlacement.sourceId, sourceId), gt(adPlacement.hourStartsAt, now)));
  await tx
    .delete(adSourceDay)
    .where(and(eq(adSourceDay.orgId, orgId), eq(adSourceDay.sourceId, sourceId), gte(adSourceDay.day, today)));
  await replanAds(tx, orgId, station, { from: today, days: PLAN_AHEAD_DAYS + 1 }, now);
  await syncBreaksFrom(tx, orgId, station.id, await loadProgramme(tx, orgId, station.id), now);
}

const sameMapping = (a: AdSourceJson["breaks"], b: Body["breaks"]): boolean =>
  a.length === b.length &&
  b.every((entry) =>
    a.some(
      (held) => held.key === entry.key && held.breakTypeId === entry.breakTypeId && held.ordinal === entry.ordinal,
    ),
  );

export async function createAdSource(
  tx: Tx,
  orgId: string,
  station: StationContext,
  body: Body,
  now: Date,
): Promise<AdSourceSaved> {
  await lockSchedule(tx, station.id);
  const id = newId("adSource");
  await tx.insert(adSource).values({
    id,
    orgId,
    stationId: station.id,
    name: body.name,
    nameKey: nameKey(body.name),
    format: body.format,
    createdAt: now,
    updatedAt: now,
  });
  const problem = await writeMapping(tx, orgId, station.id, id, body.breaks);
  if (problem) return problem;
  if (body.breaks.length > 0) await afterMappingChange(tx, orgId, station, id, now);
  const after = await readAdSource(tx, orgId, station.id, id);
  if (!after) throw new Error("the ad source was not stored");
  return { outcome: "done", before: null, after };
}

export async function replaceAdSource(
  tx: Tx,
  orgId: string,
  station: StationContext,
  sourceId: string,
  body: Body,
  now: Date,
): Promise<AdSourceSaved> {
  await lockSchedule(tx, station.id);
  const before = await readAdSource(tx, orgId, station.id, sourceId);
  if (!before) return { outcome: "not_found" };
  await tx
    .update(adSource)
    .set({ name: body.name, nameKey: nameKey(body.name), format: body.format, updatedAt: now })
    .where(and(eq(adSource.orgId, orgId), eq(adSource.id, sourceId)));
  if (!sameMapping(before.breaks, body.breaks)) {
    const problem = await writeMapping(tx, orgId, station.id, sourceId, body.breaks);
    if (problem) return problem;
    await afterMappingChange(tx, orgId, station, sourceId, now);
  }
  const after = await readAdSource(tx, orgId, station.id, sourceId);
  if (!after) throw new Error("the ad source was not stored");
  return { outcome: "done", before, after };
}

/**
 * Removes a source that never put a spot on air. Its break types go back to Tinbox's planner.
 * One whose spots aired cannot be removed (the database refuses): its history is in the reports.
 */
export async function deleteAdSource(
  tx: Tx,
  orgId: string,
  station: StationContext,
  sourceId: string,
  now: Date,
): Promise<AdSourceJson | null> {
  await lockSchedule(tx, station.id);
  const before = await readAdSource(tx, orgId, station.id, sourceId);
  if (!before) return null;
  await writeMapping(tx, orgId, station.id, sourceId, []);
  await afterMappingChange(tx, orgId, station, sourceId, now);
  await tx.delete(adSource).where(and(eq(adSource.orgId, orgId), eq(adSource.id, sourceId)));
  return before;
}

export interface AdSourceDayJson {
  day: string;
  receivedAt: string;
  /** SHA-256 of the file as it arrived. */
  sha256: string;
  fileName: string | null;
  /** Breaks with spots in the file, and its spots. */
  breaks: number;
  spots: number;
  /** What could not be read or placed: every spot of the file that will not play is in here. */
  problems: unknown;
}

const dayJson = (row: typeof adSourceDay.$inferSelect): AdSourceDayJson => ({
  day: row.day,
  receivedAt: row.receivedAt.toISOString(),
  sha256: row.sha256,
  fileName: row.fileName,
  breaks: row.breaks,
  spots: row.spots,
  problems: row.problems,
});

/**
 * A day as told to who may not see the clients: a spot the library does not know keeps its
 * code and title, as a break shows a spot by its title, and loses whose it is.
 */
export function withoutClients(day: AdSourceDayJson): AdSourceDayJson {
  if (!Array.isArray(day.problems)) return day;
  return {
    ...day,
    problems: day.problems.map((problem: unknown) => {
      if (typeof problem !== "object" || problem === null || !("advertiser" in problem)) return problem;
      const { advertiser: _, ...rest } = problem;
      return rest;
    }),
  };
}

/** The days whose file arrived, in order. A day that is not listed is still waited for. */
export async function listSourceDays(
  tx: Tx,
  orgId: string,
  stationId: string,
  sourceId: string,
  from: string,
  days: number,
): Promise<AdSourceDayJson[] | null> {
  if (!(await readAdSource(tx, orgId, stationId, sourceId))) return null;
  const rows = await tx
    .select()
    .from(adSourceDay)
    .where(
      and(
        eq(adSourceDay.orgId, orgId),
        eq(adSourceDay.sourceId, sourceId),
        gte(adSourceDay.day, from),
        lt(adSourceDay.day, addDays(from, days)),
      ),
    )
    .orderBy(asc(adSourceDay.day));
  return rows.map(dayJson);
}

export type Received =
  | { outcome: "done"; day: AdSourceDayJson; before: AdSourceDayJson | null; hoursChanged: number }
  | { outcome: "not_found" }
  /** The file is for another day than the one it was sent for. */
  | { outcome: "other_day"; day: string };

const sameSpots = (stored: readonly (typeof adPlacement.$inferSelect)[], planned: readonly PlannedSpot[]): boolean =>
  stored.length === planned.length &&
  planned.every((spot) =>
    stored.some(
      (row) =>
        row.breakTypeId === spot.breakTypeId &&
        row.ordinal === spot.ordinal &&
        row.position === spot.position &&
        row.itemId === spot.itemId,
    ),
  );

/**
 * Takes in a source's file for a day: its spots replace what the source placed in the hours of
 * that day that have not started, and the schedule's breaks follow. The same file again changes
 * nothing. Spots that cannot play (an unknown code, a break the clock does not have) are listed
 * in the day's problems, never dropped in silence.
 */
export async function receiveSourceDay(
  tx: Tx,
  orgId: string,
  station: StationContext,
  sourceId: string,
  day: string,
  file: { bytes: Uint8Array; name: string | null },
  now: Date,
): Promise<Received> {
  await lockSchedule(tx, station.id);
  const source = await readAdSource(tx, orgId, station.id, sourceId);
  if (!source) return { outcome: "not_found" };
  const parsed = parseOnAirSpots(file.bytes);
  // A file without a line is a day without ads.
  if (parsed.day !== null && parsed.day !== day) return { outcome: "other_day", day: parsed.day };

  const programme = await loadProgramme(tx, orgId, station.id);
  const hours = hoursOfDay(day, station.timezone);
  const firstHour = hours[0]?.startsAt ?? 0;
  const lastHour = hours.at(-1)?.startsAt ?? firstHour;
  const stored = await storedBreaks(tx, orgId, station.id, firstHour, lastHour + 1);
  const slots: BreakSlot[] = [];
  for (const hour of hours) {
    for (const found of breaksOfHour(programme, stored, hour)) {
      const type = programme.breakTypes.get(found.breakTypeId);
      if (!type || type.adSourceId !== sourceId) continue;
      slots.push({
        hourStartsAt: hour.startsAt,
        hour: hour.hour,
        weekHour: hour.weekHour,
        breakTypeId: found.breakTypeId,
        ordinal: found.ordinal,
        maxSpots: type.maxSpots,
        maxMs: type.maxMs,
        positions: type.positions,
        closed: hour.startsAt <= now.getTime(),
      });
    }
  }
  const mapping = new Map<string, BreakTarget>(
    source.breaks.map((entry) => [entry.key, { breakTypeId: entry.breakTypeId, ordinal: entry.ordinal }]),
  );

  // The library's items by the code the planner knows them by. A code on two items: the older.
  const codes = [...new Set(parsed.breaks.flatMap((entry) => entry.spots.map((held) => spotCodeKey(held.code))))];
  const items =
    codes.length === 0
      ? []
      : await tx
          .select({ id: item.id, code: item.code })
          .from(item)
          .where(and(eq(item.orgId, orgId), isNull(item.archivedAt), sql`upper(btrim(${item.code})) in ${codes}`))
          .orderBy(asc(item.id));
  const lengths = await itemLengths(
    tx,
    orgId,
    items.map((row) => row.id),
  );
  const spots = new Map<string, { itemId: string; durationMs: number }>();
  for (const row of items) {
    const key = spotCodeKey(row.code ?? "");
    // Without a known length it is still placed: it was sold, and its audio may yet arrive.
    if (!spots.has(key)) spots.set(key, { itemId: row.id, durationMs: lengths.get(row.id) ?? 0 });
  }

  const filled = fillFromSource({ breaks: slots, sourceBreaks: parsed.breaks, mapping, spots });
  const standing = await tx
    .select()
    .from(adPlacement)
    .where(and(eq(adPlacement.orgId, orgId), eq(adPlacement.sourceId, sourceId), eq(adPlacement.day, day)));
  const changed = new Set<number>();
  const inserts: (typeof adPlacement.$inferInsert)[] = [];
  for (const hour of hours) {
    if (hour.startsAt <= now.getTime()) continue;
    const was = standing.filter((row) => row.hourStartsAt.getTime() === hour.startsAt);
    const planned = filled.spots.filter((spot) => spot.hourStartsAt === hour.startsAt);
    if (sameSpots(was, planned)) continue;
    changed.add(hour.startsAt);
    if (was.length > 0) {
      // oxlint-disable-next-line no-await-in-loop
      await tx.delete(adPlacement).where(
        and(
          eq(adPlacement.orgId, orgId),
          inArray(
            adPlacement.id,
            was.map((row) => row.id),
          ),
        ),
      );
    }
    for (const spot of planned) {
      inserts.push({
        id: newId("adPlacement"),
        orgId,
        stationId: station.id,
        hourStartsAt: new Date(spot.hourStartsAt),
        day,
        breakTypeId: spot.breakTypeId,
        ordinal: spot.ordinal,
        position: spot.position,
        itemId: spot.itemId,
        origin: "source",
        sourceId,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  for (let at = 0; at < inserts.length; at += 1000) {
    // oxlint-disable-next-line no-await-in-loop
    await tx.insert(adPlacement).values(inserts.slice(at, at + 1000));
  }

  const problems: (OnAirSpotsProblem | FillProblem)[] = [...parsed.problems, ...filled.problems];
  const [before] = await tx
    .select()
    .from(adSourceDay)
    .where(and(eq(adSourceDay.orgId, orgId), eq(adSourceDay.sourceId, sourceId), eq(adSourceDay.day, day)));
  const values = {
    receivedAt: now,
    sha256: createHash("sha256").update(file.bytes).digest("hex"),
    fileName: file.name,
    breaks: parsed.breaks.length,
    spots: parsed.breaks.reduce((sum, entry) => sum + entry.spots.length, 0),
    problems,
  };
  const [after] = await tx
    .insert(adSourceDay)
    .values({ orgId, stationId: station.id, sourceId, day, ...values })
    .onConflictDoUpdate({ target: [adSourceDay.sourceId, adSourceDay.day], set: values })
    .returning();
  if (!after) throw new Error("the day was not stored");

  // The first file of a day ends the waiting: every break of the day is as long as its spots
  // from now on, also the ones the file has nothing for.
  const toSync = before ? changed : new Set(hours.map((hour) => hour.startsAt));
  await syncBreaks(tx, orgId, station.id, toSync, programme, now);
  return { outcome: "done", day: dayJson(after), before: before ? dayJson(before) : null, hoursChanged: changed.size };
}
