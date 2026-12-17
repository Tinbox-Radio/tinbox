import { numberedBreaks } from "@tinbox/ads";
import { inOrder, newId, type Tx } from "@tinbox/db";
import {
  artist,
  breakType,
  category,
  clock,
  feed,
  item,
  itemArtist,
  itemCategory,
  scheduleEntry,
  scheduleHour,
  type EntryOrigin,
  type FeedKind,
  type ItemKind,
} from "@tinbox/db/schema";
import {
  addDays,
  generate,
  hash32,
  HOUR_MS,
  hoursOfDay,
  retime,
  type DayHour,
  type HourRequest,
  type Library,
  type LibraryItem,
  RULES,
  type PlannedHour,
  type Play,
  type Rule,
  type Start,
} from "@tinbox/scheduler";
import { and, asc, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { NotPlayable } from "@tinbox/playout";
import type { StationContext } from "../principal.ts";
import { notPlayable } from "./playout.ts";
import {
  planAds,
  readBreakLengths,
  withBreakLengths,
  type BreakLengths,
  type PlanOutcome,
  type PlanRange,
} from "./ad-plan.ts";
import { airTimeMs, itemLengths, playable } from "./item-length.ts";
import { clockFor, endOf, loadProgramme, lockSchedule, type Programme } from "./programme.ts";
import { readRules } from "./programming.ts";

/**
 * A station's schedule: generating hours from its clocks (packages/scheduler does the picking),
 * reading them back, and the changes a person makes to an hour.
 *
 * A break is as long as the spots planned in it, so the ads of a day are planned before its
 * hours are generated, and an hour is laid out again when its breaks change (`replanAds`).
 */

const ItemRow = z.object({
  id: z.string(),
  kind: z.enum(["song", "jingle", "spot", "promo", "other"]),
  title_key: z.string(),
  cue_in_ms: z.number().nullable(),
  segue_ms: z.number().nullable(),
  cue_out_ms: z.number().nullable(),
  media_ms: z.number().nullable(),
  has_audio: z.boolean(),
  playable: z.boolean(),
  hours: z.string().nullable(),
  artist_ids: z.array(z.string()),
  category_ids: z.array(z.string()),
});

/**
 * What the generator may pick from: live items with a known length and, unless the caller allows
 * otherwise, stored audio. A file that cannot be played is never offered.
 */
export async function loadLibrary(tx: Tx, orgId: string, allowMissingAudio: boolean): Promise<Library> {
  const items = await loadItems(tx, orgId, allowMissingAudio, null);
  const categories = await tx
    .select({ id: category.id, parentId: category.parentId })
    .from(category)
    .where(eq(category.orgId, orgId));
  return { items, categories };
}

/** The items the generator may pick, or just the ones named. */
async function loadItems(
  tx: Tx,
  orgId: string,
  allowMissingAudio: boolean,
  onlyIds: readonly string[] | null,
): Promise<LibraryItem[]> {
  if (onlyIds?.length === 0) return [];
  const only = onlyIds === null ? sql`` : sql`and i.id in ${[...onlyIds]}`;
  const found = await tx.execute(
    sql`select i.id, i.kind::text as kind, i.title_key, i.cue_in_ms, i.segue_ms, i.cue_out_ms,
               m.duration_ms as media_ms,
               (i.media_file_id is not null) as has_audio,
               ${playable} as playable,
               d.hours,
               coalesce((select array_agg(ia.artist_id order by ia.position) from item_artist ia
                          where ia.org_id = i.org_id and ia.item_id = i.id), '{}') as artist_ids,
               coalesce((select array_agg(ic.category_id order by ic.category_id) from item_category ic
                          where ic.org_id = i.org_id and ic.item_id = i.id), '{}') as category_ids
          from item i
          left join media_file m on m.org_id = i.org_id and m.id = i.media_file_id
          left join day_part d on d.org_id = i.org_id and d.id = i.day_part_id
         where i.org_id = ${orgId} and i.archived_at is null ${only}
         order by i.id`,
  );
  const items: LibraryItem[] = [];
  for (const row of ItemRow.array().parse(found.rows)) {
    const durationMs = airTimeMs({
      cueInMs: row.cue_in_ms,
      segueMs: row.segue_ms,
      cueOutMs: row.cue_out_ms,
      mediaMs: row.media_ms,
    });
    if (durationMs === null || !row.playable || (!row.has_audio && !allowMissingAudio)) continue;
    items.push({
      id: row.id,
      kind: row.kind,
      titleKey: row.title_key,
      artistIds: row.artist_ids,
      categoryIds: row.category_ids,
      durationMs,
      hours: row.hours,
    });
  }
  return items;
}

const Count = z.object({ item_id: z.string(), at: z.coerce.number() });

/** Each item's most recent play before an instant: what aired and what is planned to. */
async function lastPlayedBefore(tx: Tx, orgId: string, stationId: string, before: Date): Promise<Map<string, number>> {
  const found = await tx.execute(
    sql`select item_id, (extract(epoch from max(at)) * 1000)::bigint as at from (
          select p.item_id, p.started_at as at from play p
           where p.org_id = ${orgId} and p.station_id = ${stationId} and p.item_id is not null
             and p.started_at < ${before}
          union all
          select e.item_id, h.starts_at + e.offset_ms * interval '1 millisecond' from schedule_entry e
            join schedule_hour h on h.org_id = e.org_id and h.id = e.hour_id
           where h.org_id = ${orgId} and h.station_id = ${stationId} and h.starts_at < ${before}
             and e.item_id is not null and not e.reserve
        ) plays group by item_id`,
  );
  return new Map(
    Count.array()
      .parse(found.rows)
      .map((row) => [row.item_id, row.at]),
  );
}

/** Plays that stand in a window, planned or aired, leaving out the hours about to be generated. */
async function playsAround(
  tx: Tx,
  orgId: string,
  stationId: string,
  from: Date,
  to: Date,
  without: readonly string[],
): Promise<Play[]> {
  const skip = without.length > 0 ? sql`and h.id not in ${[...without]}` : sql``;
  const found = await tx.execute(
    sql`select p.item_id, (extract(epoch from p.started_at) * 1000)::bigint as at from play p
         where p.org_id = ${orgId} and p.station_id = ${stationId} and p.item_id is not null
           and p.started_at >= ${from} and p.started_at < ${to}
        union all
        select e.item_id, (extract(epoch from h.starts_at) * 1000)::bigint + e.offset_ms from schedule_entry e
          join schedule_hour h on h.org_id = e.org_id and h.id = e.hour_id
         where h.org_id = ${orgId} and h.station_id = ${stationId}
           and h.starts_at >= ${new Date(from.getTime() - HOUR_MS)} and h.starts_at < ${to}
           and e.item_id is not null and not e.reserve ${skip}`,
  );
  return Count.array()
    .parse(found.rows)
    .map((row) => ({ itemId: row.item_id, at: row.at }));
}

type HourRow = typeof scheduleHour.$inferSelect;
type EntryRow = typeof scheduleEntry.$inferSelect;

function startOf(row: EntryRow): Start {
  return row.startKind === "follow" || row.startOffsetMs === null
    ? { kind: "follow" }
    : { kind: row.startKind, offsetMs: row.startOffsetMs };
}

export interface GenerateOptions {
  from: string;
  days: number;
  /** Also hours that have a schedule already and have not started; their locked entries stay. */
  replace: boolean;
  allowMissingAudio: boolean;
  /**
   * For the standing job that keeps a station scheduled ahead: an hour its week gives no clock
   * is left without a schedule, so that it is generated once a clock is planned for it, and a
   * stored hour that has no clock and has not started is generated once its week gives it one.
   */
  waitForClock?: boolean;
}

export interface GenerateResult {
  /** Hours given a schedule in this call. */
  generated: number;
  /** Hours left as they were: scheduled already, or on air or past. */
  kept: number;
  entries: number;
  /** Hours the generator had something to say about. */
  hoursWithWarnings: number;
}

interface Target {
  hour: DayHour;
  existing: HourRow | null;
  next: DayHour | undefined;
}

/** Generates and stores a run of hours that follow each other directly. */
async function generateRun(
  tx: Tx,
  orgId: string,
  stationId: string,
  run: readonly Target[],
  programme: Programme,
  library: Library,
  lengths: BreakLengths,
  now: Date,
): Promise<{ entries: number; hoursWithWarnings: number }> {
  const first = run[0];
  const last = run.at(-1);
  if (!first || !last) return { entries: 0, hoursWithWarnings: 0 };
  const rules = await readRules(tx, orgId, stationId);
  const separationMs = Math.max(rules.artistSeparationMin, rules.titleSeparationMin) * 60_000;
  const start = new Date(first.hour.startsAt);
  const replacedIds = run.flatMap((target) => (target.existing ? [target.existing.id] : []));

  // What a person locked stays: an entry of the clock by the element it fills, an entry a person
  // added after the entry of the clock it stood after. So every entry is read, in its order.
  const locked = new Map<string, Map<number, EntryRow>>();
  const added = new Map<string, { after: number; row: EntryRow; itemId: string }[]>();
  if (replacedIds.length > 0) {
    const rows = await tx
      .select()
      .from(scheduleEntry)
      .where(and(eq(scheduleEntry.orgId, orgId), inArray(scheduleEntry.hourId, replacedIds)))
      .orderBy(asc(scheduleEntry.hourId), asc(scheduleEntry.position));
    const stoodAfter = new Map<string, number>();
    for (const row of rows) {
      if (row.element !== null) {
        stoodAfter.set(row.hourId, row.element);
        if (!row.locked) continue;
        const ofHour = locked.get(row.hourId) ?? new Map<number, EntryRow>();
        ofHour.set(row.element, row);
        locked.set(row.hourId, ofHour);
      } else if (row.locked && row.itemId !== null) {
        const ofHour = added.get(row.hourId) ?? [];
        ofHour.push({ after: stoodAfter.get(row.hourId) ?? -1, row, itemId: row.itemId });
        added.set(row.hourId, ofHour);
      }
    }
  }

  const [before] = await tx
    .select({ carryOutMs: scheduleHour.carryOutMs })
    .from(scheduleHour)
    .where(
      and(
        eq(scheduleHour.orgId, orgId),
        eq(scheduleHour.stationId, stationId),
        eq(scheduleHour.startsAt, new Date(first.hour.startsAt - HOUR_MS)),
      ),
    );

  const seed = hash32(`${stationId}:${first.hour.startsAt}:${now.getTime()}`);
  const requests = run.map((target): HourRequest => {
    const pins = new Map<number, string>();
    for (const [element, row] of target.existing ? (locked.get(target.existing.id) ?? []) : []) {
      if (row.itemId !== null) pins.set(element, row.itemId);
    }
    const planned = clockFor(programme, target.hour);
    const more = target.existing ? (added.get(target.existing.id) ?? []) : [];
    return {
      startsAt: target.hour.startsAt,
      weekHour: target.hour.weekHour,
      clock: planned ? withBreakLengths(planned, target.hour, lengths) : null,
      endsWith: endOf(programme, target.next),
      pins: pins.size > 0 ? pins : null,
      added: more.length > 0 ? more.map((one) => ({ after: one.after, itemId: one.itemId })) : null,
    };
  });
  // What a person put in an hour stays there, also when its audio is not stored yet. It joins
  // no category, so no slot picks it.
  const known = new Set(library.items.map((entry) => entry.id));
  const pinned = new Set(
    requests.flatMap((request) => [
      ...(request.pins?.values() ?? []),
      ...(request.added ?? []).map((one) => one.itemId),
    ]),
  );
  const chosen = await loadItems(
    tx,
    orgId,
    true,
    [...pinned].filter((id) => !known.has(id)),
  );
  const planned = generate({
    library: {
      categories: library.categories,
      items:
        chosen.length > 0
          ? [...library.items, ...chosen.map((entry) => ({ ...entry, categoryIds: [] }))]
          : library.items,
    },
    rules: {
      artistSeparationMs: rules.artistSeparationMin * 60_000,
      titleSeparationMs: rules.titleSeparationMin * 60_000,
      rotationSpreadPct: rules.rotationSpreadPct,
      enforceDayParts: rules.enforceDayParts,
    },
    hours: requests,
    lastPlayed: await lastPlayedBefore(tx, orgId, stationId, start),
    around: await playsAround(
      tx,
      orgId,
      stationId,
      new Date(first.hour.startsAt - separationMs),
      new Date(last.hour.startsAt + HOUR_MS + separationMs),
      replacedIds,
    ),
    seed,
    carryInMs: before?.carryOutMs ?? 0,
  });

  if (replacedIds.length > 0) {
    await tx
      .delete(scheduleEntry)
      .where(and(eq(scheduleEntry.orgId, orgId), inArray(scheduleEntry.hourId, replacedIds)));
  }
  const hourRows: (typeof scheduleHour.$inferInsert)[] = [];
  const hourUpdates: (() => Promise<unknown>)[] = [];
  const entryRows: (typeof scheduleEntry.$inferInsert)[] = [];
  let hoursWithWarnings = 0;
  for (const [index, target] of run.entries()) {
    const plan: PlannedHour | undefined = planned[index];
    const request = requests[index];
    if (!plan || !request) continue;
    if (plan.warnings.length > 0) hoursWithWarnings++;
    const values = {
      clockId: plan.clockId,
      seed,
      carryInMs: plan.carryInMs,
      carryOutMs: plan.carryOutMs,
      endsWith: request.endsWith,
      warnings: plan.warnings,
      generatedAt: now,
    };
    const hourId = target.existing?.id ?? newId("scheduleHour");
    if (target.existing) {
      const revision = target.existing.revision + 1;
      hourUpdates.push(() =>
        tx
          .update(scheduleHour)
          .set({ ...values, revision })
          .where(eq(scheduleHour.id, hourId)),
      );
    } else {
      hourRows.push({
        id: hourId,
        orgId,
        stationId,
        startsAt: new Date(target.hour.startsAt),
        day: target.hour.day,
        hour: target.hour.hour,
        ...values,
      });
    }
    const kept = target.existing ? locked.get(target.existing.id) : undefined;
    const keptAdded = target.existing ? added.get(target.existing.id) : undefined;
    for (const [position, entry] of plan.entries.entries()) {
      // A locked entry keeps what it was: a pick someone held on to still shows why it was picked.
      const old =
        entry.added !== null
          ? keptAdded?.[entry.added]?.row
          : entry.origin === "pinned" && entry.element !== null
            ? kept?.get(entry.element)
            : undefined;
      const origin: EntryOrigin = entry.origin === "pinned" ? (old?.origin ?? "manual") : entry.origin;
      entryRows.push({
        id: old?.id ?? newId("scheduleEntry"),
        orgId,
        hourId,
        position,
        element: entry.element,
        kind: entry.kind,
        origin,
        itemId: entry.itemId,
        feedId: entry.feedId,
        breakTypeId: entry.breakTypeId,
        categoryIds: entry.categoryIds ? [...entry.categoryIds] : null,
        startKind: entry.start.kind,
        startOffsetMs: entry.start.kind === "follow" ? null : entry.start.offsetMs,
        offsetMs: entry.offsetMs,
        durationMs: entry.durationMs,
        reserve: entry.reserve,
        locked: entry.origin === "pinned",
        why: entry.origin === "pinned" ? (old?.why ?? null) : entry.why,
      });
    }
  }
  if (hourRows.length > 0) await tx.insert(scheduleHour).values(hourRows);
  await inOrder(hourUpdates);
  for (let from = 0; from < entryRows.length; from += 1000) {
    // oxlint-disable-next-line no-await-in-loop
    await tx.insert(scheduleEntry).values(entryRows.slice(from, from + 1000));
  }
  await flowOn(tx, orgId, stationId, last.hour.startsAt, planned.at(-1)?.carryOutMs ?? 0);
  return { entries: entryRows.length, hoursWithWarnings };
}

/** The most entries one statement moves: two values each, far below what a statement may carry. */
const MOVED_AT_ONCE = 1000;

/**
 * Lays an hour out again from what flows into it: every entry's planned start and what stands in
 * reserve. Returns what flows out of it. The hour's revision goes up, so a box fetches it again.
 */
async function layOut(tx: Tx, orgId: string, hour: HourRow, carryInMs: number): Promise<number> {
  const entries = await tx
    .select()
    .from(scheduleEntry)
    .where(and(eq(scheduleEntry.orgId, orgId), eq(scheduleEntry.hourId, hour.id)))
    .orderBy(asc(scheduleEntry.position));
  const laidOut = retime(
    entries.map((row) => ({ start: startOf(row), durationMs: row.durationMs })),
    carryInMs,
    hour.endsWith,
  );
  const moved: { id: string; offsetMs: number | null }[] = [];
  for (const [index, row] of entries.entries()) {
    const offsetMs = laidOut.offsets[index] ?? null;
    if (offsetMs !== row.offsetMs) moved.push({ id: row.id, offsetMs });
  }
  // One statement for what moved, not one for each entry: another length early in an hour moves
  // all that follows it, and a change to a feed or an item lays out every hour that plays it.
  for (let from = 0; from < moved.length; from += MOVED_AT_ONCE) {
    const places = sql.join(
      moved.slice(from, from + MOVED_AT_ONCE).map((entry) => sql`(${entry.id}, ${entry.offsetMs}::integer)`),
      sql`, `,
    );
    // oxlint-disable-next-line no-await-in-loop
    await tx.execute(
      sql`update schedule_entry e set offset_ms = v.offset_ms, reserve = v.offset_ms is null
            from (values ${places}) as v(id, offset_ms)
           where e.org_id = ${orgId} and e.id = v.id`,
    );
  }
  await tx
    .update(scheduleHour)
    .set({ carryInMs, carryOutMs: laidOut.carryOutMs, revision: hour.revision + 1 })
    .where(eq(scheduleHour.id, hour.id));
  return laidOut.carryOutMs;
}

/** The most hours a change is followed into: a day, far more than any item runs. */
const FLOW_LIMIT = 24;

/**
 * After an hour changed, the hours that follow it start where it now ends. Stops at the first
 * hour that starts as it did before, which an hour that begins on a fixed element always does.
 */
async function flowOn(tx: Tx, orgId: string, stationId: string, afterStartsAt: number, carryOutMs: number) {
  let carry = carryOutMs;
  for (let step = 1; step <= FLOW_LIMIT; step++) {
    // oxlint-disable-next-line no-await-in-loop
    const [next] = await tx
      .select()
      .from(scheduleHour)
      .where(
        and(
          eq(scheduleHour.orgId, orgId),
          eq(scheduleHour.stationId, stationId),
          eq(scheduleHour.startsAt, new Date(afterStartsAt + step * HOUR_MS)),
        ),
      );
    if (!next || next.carryInMs === carry) return;
    // oxlint-disable-next-line no-await-in-loop
    carry = await layOut(tx, orgId, next, carry);
  }
}

/**
 * Gives the breaks of scheduled hours the length of their spots and lays those hours out again.
 * Every hour named gets a new revision, also when no break changed length: its spots did, and a
 * box must fetch it again. Hours that have started, or have no schedule, are left alone.
 */
export async function syncBreaks(
  tx: Tx,
  orgId: string,
  stationId: string,
  hours: Iterable<number>,
  programme: Programme,
  now: Date,
): Promise<void> {
  const wanted = new Set([...hours].filter((at) => at > now.getTime()));
  if (wanted.size === 0) return;
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const at of wanted) {
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  const inRange = await tx
    .select()
    .from(scheduleHour)
    .where(
      and(
        eq(scheduleHour.orgId, orgId),
        eq(scheduleHour.stationId, stationId),
        gte(scheduleHour.startsAt, new Date(first)),
        lt(scheduleHour.startsAt, new Date(last + 1)),
      ),
    )
    .orderBy(asc(scheduleHour.startsAt));
  const rows = inRange.filter((row) => wanted.has(row.startsAt.getTime()));
  if (rows.length === 0) return;
  const lengths = await readBreakLengths(
    tx,
    orgId,
    stationId,
    programme,
    rows.map((row) => ({ startsAt: row.startsAt.getTime(), day: row.day })),
  );
  for (const row of rows) {
    // One hour after the other: each may move the start of the next.
    // oxlint-disable-next-line no-await-in-loop
    const breaks = await tx
      .select({ id: scheduleEntry.id, breakTypeId: scheduleEntry.breakTypeId, durationMs: scheduleEntry.durationMs })
      .from(scheduleEntry)
      .where(and(eq(scheduleEntry.orgId, orgId), eq(scheduleEntry.hourId, row.id), eq(scheduleEntry.kind, "break")))
      .orderBy(asc(scheduleEntry.position));
    const numbered = numberedBreaks(breaks.map((entry) => ({ kind: "break", breakTypeId: entry.breakTypeId })));
    for (const found of numbered) {
      const entry = breaks[found.index];
      const durationMs = lengths.of(
        { startsAt: row.startsAt.getTime(), day: row.day },
        found.breakTypeId,
        found.ordinal,
      );
      if (!entry || entry.durationMs === durationMs) continue;
      // oxlint-disable-next-line no-await-in-loop
      await tx.update(scheduleEntry).set({ durationMs }).where(eq(scheduleEntry.id, entry.id));
    }
    // Read again: laying out an earlier hour may have moved where this one starts.
    // oxlint-disable-next-line no-await-in-loop
    const [current] = await tx.select().from(scheduleHour).where(eq(scheduleHour.id, row.id));
    if (!current) continue;
    // oxlint-disable-next-line no-await-in-loop
    const carryOutMs = await layOut(tx, orgId, current, current.carryInMs);
    if (carryOutMs !== current.carryOutMs) {
      // oxlint-disable-next-line no-await-in-loop
      await flowOn(tx, orgId, stationId, current.startsAt.getTime(), carryOutMs);
    }
  }
}

/** The same for every scheduled hour still to come: after a change to what feeds the breaks. */
export async function syncBreaksFrom(
  tx: Tx,
  orgId: string,
  stationId: string,
  programme: Programme,
  now: Date,
): Promise<void> {
  const rows = await tx
    .select({ startsAt: scheduleHour.startsAt })
    .from(scheduleHour)
    .where(and(eq(scheduleHour.orgId, orgId), eq(scheduleHour.stationId, stationId), gt(scheduleHour.startsAt, now)));
  await syncBreaks(
    tx,
    orgId,
    stationId,
    rows.map((row) => row.startsAt.getTime()),
    programme,
    now,
  );
}

/**
 * Gives the entries that play an item, in the hours of every station that are still to come, the
 * time on air the item has now, and lays those hours out again. For after an item got another
 * file or other cue points: its hours were planned with the length it had then. An item of which
 * nothing says how long it is leaves the plan as it was. The caller holds the stations' locks.
 */
export async function syncItemEntries(tx: Tx, orgId: string, itemId: string, now: Date): Promise<void> {
  const length = (await itemLengths(tx, orgId, [itemId])).get(itemId);
  if (length === undefined) return;
  const stale = await tx
    .select({ id: scheduleEntry.id, hourId: scheduleEntry.hourId })
    .from(scheduleEntry)
    .innerJoin(
      scheduleHour,
      and(eq(scheduleHour.orgId, scheduleEntry.orgId), eq(scheduleHour.id, scheduleEntry.hourId)),
    )
    .where(
      and(
        eq(scheduleEntry.orgId, orgId),
        eq(scheduleEntry.kind, "item"),
        eq(scheduleEntry.itemId, itemId),
        ne(scheduleEntry.durationMs, length),
        gt(scheduleHour.startsAt, now),
      ),
    )
    .orderBy(asc(scheduleHour.stationId), asc(scheduleHour.startsAt));
  if (stale.length === 0) return;
  await tx
    .update(scheduleEntry)
    .set({ durationMs: length })
    .where(
      and(
        eq(scheduleEntry.orgId, orgId),
        inArray(
          scheduleEntry.id,
          stale.map((row) => row.id),
        ),
      ),
    );
  await layOutAgain(
    tx,
    orgId,
    stale.map((row) => row.hourId),
  );
}

/**
 * Lays out again the hours whose entries got another length, and the hours that follow where
 * one of them now ends elsewhere. The hours come in the order of time: each may move the start
 * of the next.
 */
async function layOutAgain(tx: Tx, orgId: string, hourIds: readonly string[]): Promise<void> {
  for (const hourId of new Set(hourIds)) {
    // oxlint-disable-next-line no-await-in-loop
    const [current] = await tx.select().from(scheduleHour).where(eq(scheduleHour.id, hourId));
    if (!current) continue;
    // oxlint-disable-next-line no-await-in-loop
    const carryOutMs = await layOut(tx, orgId, current, current.carryInMs);
    if (carryOutMs !== current.carryOutMs) {
      // oxlint-disable-next-line no-await-in-loop
      await flowOn(tx, orgId, current.stationId, current.startsAt.getTime(), carryOutMs);
    }
  }
}

/**
 * Gives a feed's bulletins, in the station's hours that are still to come, the length the feed
 * is planned with now (its tunes and what a bulletin usually takes), and lays those hours out
 * again. For after a feed got another usual length or other tunes: its hours were planned with
 * what it had then. Hours that have started stay as they are.
 */
export async function syncFeedEntries(
  tx: Tx,
  orgId: string,
  stationId: string,
  feedId: string,
  programme: Programme,
  now: Date,
): Promise<void> {
  const length = programme.feedMs.get(feedId);
  if (length === undefined) return;
  await lockSchedule(tx, stationId);
  const stale = await tx
    .select({ id: scheduleEntry.id, hourId: scheduleEntry.hourId })
    .from(scheduleEntry)
    .innerJoin(
      scheduleHour,
      and(eq(scheduleHour.orgId, scheduleEntry.orgId), eq(scheduleHour.id, scheduleEntry.hourId)),
    )
    .where(
      and(
        eq(scheduleEntry.orgId, orgId),
        eq(scheduleEntry.kind, "bulletin"),
        eq(scheduleEntry.feedId, feedId),
        ne(scheduleEntry.durationMs, length),
        eq(scheduleHour.stationId, stationId),
        gt(scheduleHour.startsAt, now),
      ),
    )
    .orderBy(asc(scheduleHour.startsAt));
  if (stale.length === 0) return;
  await tx
    .update(scheduleEntry)
    .set({ durationMs: length })
    .where(
      and(
        eq(scheduleEntry.orgId, orgId),
        inArray(
          scheduleEntry.id,
          stale.map((row) => row.id),
        ),
      ),
    );
  await layOutAgain(
    tx,
    orgId,
    stale.map((row) => row.hourId),
  );
}

/**
 * Plans the station's ads for the days again and brings the scheduled hours in line with the
 * result. Called after anything that decides where spots go: a campaign, a spot, a break type,
 * a clock, a spot a person moved.
 */
export async function replanAds(
  tx: Tx,
  orgId: string,
  station: StationContext,
  range: PlanRange,
  now: Date,
  dryRun = false,
): Promise<PlanOutcome> {
  let loaded: Promise<Programme> | null = null;
  const programme = (): Promise<Programme> => {
    loaded ??= loadProgramme(tx, orgId, station.id);
    return loaded;
  };
  const outcome = await planAds(tx, orgId, station, range, now, { programme, dryRun });
  if (!dryRun && outcome.changed.size > 0) {
    await syncBreaks(tx, orgId, station.id, outcome.changed, await programme(), now);
  }
  return outcome;
}

/** The hours of a range of days, each with the hour that follows it. */
function hoursOf(station: StationContext, from: string, days: number): Target[] {
  const hours: DayHour[] = [];
  for (let offset = 0; offset <= days; offset++) hours.push(...hoursOfDay(addDays(from, offset), station.timezone));
  const inRange = hours.filter((hour) => hour.day < addDays(from, days));
  return inRange.map((hour, index) => ({ hour, existing: null, next: hours[index + 1] }));
}

async function existingHours(
  tx: Tx,
  orgId: string,
  stationId: string,
  targets: readonly Target[],
): Promise<Map<number, HourRow>> {
  const first = targets[0];
  const last = targets.at(-1);
  if (!first || !last) return new Map();
  const rows = await tx
    .select()
    .from(scheduleHour)
    .where(
      and(
        eq(scheduleHour.orgId, orgId),
        eq(scheduleHour.stationId, stationId),
        gte(scheduleHour.startsAt, new Date(first.hour.startsAt)),
        lt(scheduleHour.startsAt, new Date(last.hour.startsAt + HOUR_MS)),
      ),
    );
  return new Map(rows.map((row) => [row.startsAt.getTime(), row]));
}

/**
 * Gives every hour of the days a schedule. Hours that have one are left alone unless `replace`
 * is set; an hour that has started is never touched.
 */
export async function generateSchedule(
  tx: Tx,
  orgId: string,
  station: StationContext,
  options: GenerateOptions,
  now: Date,
): Promise<GenerateResult> {
  await lockSchedule(tx, station.id);
  const targets = hoursOf(station, options.from, options.days);
  const existing = await existingHours(tx, orgId, station.id, targets);
  const waitForClock = options.waitForClock ?? false;
  let todo: Target[] = [];
  for (const target of targets) {
    const row = existing.get(target.hour.startsAt) ?? null;
    const started = target.hour.startsAt <= now.getTime();
    // An hour on air without a schedule gets one, so a new station can start at once; an hour
    // that is over gets none, because nothing of it would ever play.
    const wanted = row
      ? !started && (options.replace || (waitForClock && row.clockId === null))
      : target.hour.startsAt + HOUR_MS > now.getTime();
    if (wanted) todo.push({ ...target, existing: row });
  }
  // Only what is to be done is looked at further: a station that is scheduled ahead costs a
  // lock and one query.
  const programme = todo.length > 0 ? await loadProgramme(tx, orgId, station.id) : null;
  if (programme && waitForClock) todo = todo.filter((target) => clockFor(programme, target.hour) !== null);
  const result: GenerateResult = {
    generated: todo.length,
    kept: targets.length - todo.length,
    entries: 0,
    hoursWithWarnings: 0,
  };
  if (!programme || todo.length === 0) return result;

  const library = await loadLibrary(tx, orgId, options.allowMissingAudio);
  // The ads come first: a break is as long as its spots, and the music fills what is left.
  const fresh = new Set(todo.map((target) => target.hour.startsAt));
  const ads = await planAds(tx, orgId, station, options, now, { programme: () => Promise.resolve(programme), fresh });
  await syncBreaks(
    tx,
    orgId,
    station.id,
    [...ads.changed].filter((at) => !fresh.has(at)),
    programme,
    now,
  );
  const lengths = await readBreakLengths(
    tx,
    orgId,
    station.id,
    programme,
    todo.map((target) => target.hour),
  );
  // Hours that follow each other are generated together; a gap starts a new run, which reads the
  // history again so that what stands in the gap counts.
  let run: Target[] = [];
  const runs: Target[][] = [];
  for (const target of todo) {
    const previous = run.at(-1);
    if (previous && target.hour.startsAt !== previous.hour.startsAt + HOUR_MS) {
      runs.push(run);
      run = [];
    }
    run.push(target);
  }
  runs.push(run);
  for (const next of runs) {
    // One run after the other: each reads what the one before it wrote.
    // oxlint-disable-next-line no-await-in-loop
    const done = await generateRun(tx, orgId, station.id, next, programme, library, lengths, now);
    result.entries += done.entries;
    result.hoursWithWarnings += done.hoursWithWarnings;
  }
  return result;
}

export type RegenerateOutcome = "done" | "not_found" | "started";

/** Generates one hour again, keeping its locked entries. An hour that has started stays. */
export async function regenerateHour(
  tx: Tx,
  orgId: string,
  station: StationContext,
  hourId: string,
  allowMissingAudio: boolean,
  now: Date,
): Promise<RegenerateOutcome> {
  await lockSchedule(tx, station.id);
  const [row] = await tx
    .select()
    .from(scheduleHour)
    .where(and(eq(scheduleHour.orgId, orgId), eq(scheduleHour.stationId, station.id), eq(scheduleHour.id, hourId)));
  if (!row) return "not_found";
  if (row.startsAt.getTime() <= now.getTime()) return "started";
  // The hour is found again among the hours of its own day and the next: the day gives it its
  // place in the week, the next hour says how it ends.
  const target = hoursOf(station, row.day, 1).find((entry) => entry.hour.startsAt === row.startsAt.getTime());
  if (!target) return "not_found";
  const library = await loadLibrary(tx, orgId, allowMissingAudio);
  const programme = await loadProgramme(tx, orgId, station.id);
  // The hour's breaks are those of its clock from now on, so its day's ads are planned again.
  const fresh = new Set([target.hour.startsAt]);
  const ads = await planAds(tx, orgId, station, { from: row.day, days: 1 }, now, {
    programme: () => Promise.resolve(programme),
    fresh,
  });
  await syncBreaks(
    tx,
    orgId,
    station.id,
    [...ads.changed].filter((at) => !fresh.has(at)),
    programme,
    now,
  );
  const lengths = await readBreakLengths(tx, orgId, station.id, programme, [target.hour]);
  await generateRun(tx, orgId, station.id, [{ ...target, existing: row }], programme, library, lengths, now);
  return "done";
}

export interface EntryJson {
  id: string;
  position: number;
  /** The place of the clock the entry fills; null for an entry a person added to the hour. */
  element: number | null;
  kind: EntryRow["kind"];
  origin: EntryOrigin;
  itemId: string | null;
  feedId: string | null;
  breakTypeId: string | null;
  categoryIds: string[] | null;
  start: Start;
  /** Planned start in the hour; null for a reserve entry. */
  offsetMs: number | null;
  durationMs: number;
  reserve: boolean;
  locked: boolean;
  /** Why this item, for a pick; null for what nobody picked from a rotation. */
  why: WhyJson | null;
}

/**
 * Why this item: what the generator recorded when it picked it for a slot (`Why` of
 * @tinbox/scheduler), with its moment as the wire says moments.
 */
export interface WhyJson {
  /** How many items the slot could draw from. */
  pool: number;
  /** The pick's place in the rotation: 0 had rested longest. */
  rank: number;
  /** When it last played before this, planned or aired; null if never. */
  lastPlayedAt: string | null;
  /** Rules the pick breaks because every candidate broke at least these. Normally empty. */
  broken: Rule[];
  /** Items that had rested longer and were passed over, each with the rule that stopped it. */
  passedOver: { itemId: string; rule: Rule }[];
  /** How many more were passed over than are listed. */
  passedOverMore: number;
  /** Who would have played otherwise: the next in line that break no rule. */
  nextInLine: string[];
  /** Taken a little further down the line for its length, which fits the time before the next start. */
  fitted?: true;
}

export interface HourJson {
  id: string;
  startsAt: string;
  day: string;
  hour: number;
  clockId: string | null;
  revision: number;
  endsWith: HourRow["endsWith"];
  carryInMs: number;
  carryOutMs: number;
  warnings: unknown;
  generatedAt: string;
  entries: EntryJson[];
}

export interface ItemRef {
  title: string;
  kind: ItemKind;
  artists: string[];
  /** The item's own categories, in the order of their names. */
  categoryIds: string[];
}

export interface ScheduleJson {
  hours: HourJson[];
  /** Every item the hours name, also in a pick's "passed over" and "next in line". */
  items: Record<string, ItemRef>;
  /** What else the hours point at, by id, as it is called now (also when it has been put away). */
  clocks: Record<string, { name: string }>;
  feeds: Record<string, { name: string; kind: FeedKind }>;
  breakTypes: Record<string, { name: string }>;
  /** The categories of the slots: what a picked song was picked from. */
  categories: Record<string, { name: string }>;
  /**
   * The planned items that cannot go on air as they are, with why: the judgement a day log is
   * made with, so a box is not given them and plays on with what follows.
   */
  problems: Record<string, NotPlayable>;
}

/** The names of the clocks, feeds, break types and categories with these ids. */
async function namesOf(
  tx: Tx,
  orgId: string,
  ids: {
    clocks: ReadonlySet<string>;
    feeds: ReadonlySet<string>;
    breakTypes: ReadonlySet<string>;
    categories: ReadonlySet<string>;
  },
): Promise<Pick<ScheduleJson, "clocks" | "feeds" | "breakTypes" | "categories">> {
  const names: Pick<ScheduleJson, "clocks" | "feeds" | "breakTypes" | "categories"> = {
    clocks: {},
    feeds: {},
    breakTypes: {},
    categories: {},
  };
  // One query after the other: the transaction's connection takes one at a time.
  if (ids.clocks.size > 0) {
    const rows = await tx
      .select({ id: clock.id, name: clock.name })
      .from(clock)
      .where(and(eq(clock.orgId, orgId), inArray(clock.id, [...ids.clocks])));
    for (const row of rows) names.clocks[row.id] = { name: row.name };
  }
  if (ids.feeds.size > 0) {
    const rows = await tx
      .select({ id: feed.id, name: feed.name, kind: feed.kind })
      .from(feed)
      .where(and(eq(feed.orgId, orgId), inArray(feed.id, [...ids.feeds])));
    for (const row of rows) names.feeds[row.id] = { name: row.name, kind: row.kind };
  }
  if (ids.breakTypes.size > 0) {
    const rows = await tx
      .select({ id: breakType.id, name: breakType.name })
      .from(breakType)
      .where(and(eq(breakType.orgId, orgId), inArray(breakType.id, [...ids.breakTypes])));
    for (const row of rows) names.breakTypes[row.id] = { name: row.name };
  }
  if (ids.categories.size > 0) {
    const rows = await tx
      .select({ id: category.id, name: category.name })
      .from(category)
      .where(and(eq(category.orgId, orgId), inArray(category.id, [...ids.categories])));
    for (const row of rows) names.categories[row.id] = { name: row.name };
  }
  return names;
}

/** A pick's record as it is stored: the generator's own, with its moment as a number. */
const StoredWhy = z.object({
  pool: z.number(),
  rank: z.number(),
  lastPlayedAt: z.number().nullable(),
  broken: z.array(z.enum(RULES)).default([]),
  passedOver: z.array(z.object({ itemId: z.string(), rule: z.enum(RULES) })).default([]),
  passedOverMore: z.number().default(0),
  nextInLine: z.array(z.string()).default([]),
  fitted: z.literal(true).optional(),
});

/** A stored record as the API says it; null for an entry without one, and for one that cannot be read. */
function whyJson(stored: unknown): WhyJson | null {
  const read = StoredWhy.safeParse(stored);
  if (!read.success) return null;
  const { lastPlayedAt, fitted, ...rest } = read.data;
  const last = lastPlayedAt === null ? null : new Date(lastPlayedAt);
  return {
    ...rest,
    // A moment no calendar has is no moment: the pick then says it never played.
    lastPlayedAt: last === null || Number.isNaN(last.getTime()) ? null : last.toISOString(),
    ...(fitted === true ? { fitted } : {}),
  };
}

const entryJson = (row: EntryRow): EntryJson => ({
  id: row.id,
  position: row.position,
  element: row.element,
  kind: row.kind,
  origin: row.origin,
  itemId: row.itemId,
  feedId: row.feedId,
  breakTypeId: row.breakTypeId,
  categoryIds: row.categoryIds,
  start: startOf(row),
  offsetMs: row.offsetMs,
  durationMs: row.durationMs,
  reserve: row.reserve,
  locked: row.locked,
  why: whyJson(row.why),
});

/** The item a warning names, when it names one. */
const WarnedIds = z.array(z.looseObject({ itemId: z.string().optional() }));

/** The title, kind, artists and categories of the items named, by id. */
export async function itemRefs(tx: Tx, orgId: string, ids: ReadonlySet<string>): Promise<Record<string, ItemRef>> {
  const refs: Record<string, ItemRef> = {};
  const wanted = [...ids];
  for (let from = 0; from < wanted.length; from += 5000) {
    const chunk = wanted.slice(from, from + 5000);
    // One query after the other: the transaction's connection takes one at a time.
    // oxlint-disable-next-line no-await-in-loop
    const rows = await tx
      .select({ id: item.id, title: item.title, kind: item.kind })
      .from(item)
      .where(and(eq(item.orgId, orgId), inArray(item.id, chunk)));
    for (const row of rows) refs[row.id] = { title: row.title, kind: row.kind, artists: [], categoryIds: [] };
    // oxlint-disable-next-line no-await-in-loop
    const names = await tx
      .select({ itemId: itemArtist.itemId, name: artist.name })
      .from(itemArtist)
      .innerJoin(artist, and(eq(artist.orgId, itemArtist.orgId), eq(artist.id, itemArtist.artistId)))
      .where(and(eq(itemArtist.orgId, orgId), inArray(itemArtist.itemId, chunk)))
      .orderBy(asc(itemArtist.itemId), asc(itemArtist.position));
    for (const row of names) refs[row.itemId]?.artists.push(row.name);
    // oxlint-disable-next-line no-await-in-loop
    const filed = await tx
      .select({ itemId: itemCategory.itemId, categoryId: itemCategory.categoryId })
      .from(itemCategory)
      .innerJoin(category, and(eq(category.orgId, itemCategory.orgId), eq(category.id, itemCategory.categoryId)))
      .where(and(eq(itemCategory.orgId, orgId), inArray(itemCategory.itemId, chunk)))
      .orderBy(asc(itemCategory.itemId), asc(category.nameKey));
    for (const row of filed) refs[row.itemId]?.categoryIds.push(row.categoryId);
  }
  return refs;
}

async function hoursJson(tx: Tx, orgId: string, rows: readonly HourRow[]): Promise<ScheduleJson> {
  if (rows.length === 0) {
    return { hours: [], items: {}, clocks: {}, feeds: {}, breakTypes: {}, categories: {}, problems: {} };
  }
  const entries = await tx
    .select()
    .from(scheduleEntry)
    .where(
      and(
        eq(scheduleEntry.orgId, orgId),
        inArray(
          scheduleEntry.hourId,
          rows.map((row) => row.id),
        ),
      ),
    )
    .orderBy(asc(scheduleEntry.hourId), asc(scheduleEntry.position));
  const ofHour = new Map<string, EntryJson[]>();
  const ids = new Set<string>();
  /** The items that have a place in an hour: only those are asked whether they can play. */
  const plannedIds = new Set<string>();
  const named = {
    clocks: new Set(rows.flatMap((row) => (row.clockId === null ? [] : [row.clockId]))),
    feeds: new Set<string>(),
    breakTypes: new Set<string>(),
    categories: new Set<string>(),
  };
  for (const row of entries) {
    const said = entryJson(row);
    const list = ofHour.get(row.hourId);
    if (list) list.push(said);
    else ofHour.set(row.hourId, [said]);
    if (row.feedId !== null) named.feeds.add(row.feedId);
    if (row.breakTypeId !== null) named.breakTypes.add(row.breakTypeId);
    for (const id of row.categoryIds ?? []) named.categories.add(id);
    if (row.itemId !== null) {
      ids.add(row.itemId);
      plannedIds.add(row.itemId);
    }
    // The items a pick's record names are said by their titles too.
    for (const passed of said.why?.passedOver ?? []) ids.add(passed.itemId);
    for (const next of said.why?.nextInLine ?? []) ids.add(next);
  }
  // A warning can name an item that got no place in the hour: it is said by its title too.
  for (const row of rows) {
    const warned = WarnedIds.safeParse(row.warnings);
    if (!warned.success) continue;
    for (const warning of warned.data) if (warning.itemId !== undefined) ids.add(warning.itemId);
  }
  const items = await itemRefs(tx, orgId, ids);
  for (const ref of Object.values(items)) for (const id of ref.categoryIds) named.categories.add(id);
  return {
    hours: rows.map((row) => ({
      id: row.id,
      startsAt: row.startsAt.toISOString(),
      day: row.day,
      hour: row.hour,
      clockId: row.clockId,
      revision: row.revision,
      endsWith: row.endsWith,
      carryInMs: row.carryInMs,
      carryOutMs: row.carryOutMs,
      warnings: row.warnings,
      generatedAt: row.generatedAt.toISOString(),
      entries: ofHour.get(row.id) ?? [],
    })),
    items,
    ...(await namesOf(tx, orgId, named)),
    problems: Object.fromEntries(await notPlayable(tx, orgId, plannedIds)),
  };
}

/** The scheduled hours of the days, in order. A day or an hour without a schedule is not listed. */
export async function readSchedule(
  tx: Tx,
  orgId: string,
  stationId: string,
  from: string,
  days: number,
): Promise<ScheduleJson> {
  const rows = await tx
    .select()
    .from(scheduleHour)
    .where(
      and(
        eq(scheduleHour.orgId, orgId),
        eq(scheduleHour.stationId, stationId),
        gte(scheduleHour.day, from),
        lt(scheduleHour.day, addDays(from, days)),
      ),
    )
    .orderBy(asc(scheduleHour.startsAt));
  return hoursJson(tx, orgId, rows);
}

export async function readHour(tx: Tx, orgId: string, stationId: string, hourId: string): Promise<ScheduleJson | null> {
  const rows = await tx
    .select()
    .from(scheduleHour)
    .where(and(eq(scheduleHour.orgId, orgId), eq(scheduleHour.stationId, stationId), eq(scheduleHour.id, hourId)));
  return rows.length === 0 ? null : hoursJson(tx, orgId, rows);
}

export type EntryChange =
  | { outcome: "done"; hourId: string; before: EntryJson; after: EntryJson }
  | { outcome: "not_found" | "started" | "not_an_item" | "item_unavailable" | "no_such_place" | "fixed_start" };

/** The most entries an hour holds: several times what a clock asks for, and a day's log stays small. */
export const MAX_HOUR_ENTRIES = 200;

/** Far above any place in an hour: where its entries wait while they are put in another order. */
const ASIDE = 1_000_000;

/**
 * Gives the entries of an hour their places, in the order of these ids. No two entries may share
 * a place, not even on the way, so they all step aside first. An id that is no entry of the
 * hour yet keeps its place free: the entry that is added next takes it.
 */
async function putInOrder(tx: Tx, orgId: string, hourId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(scheduleEntry)
    .set({ position: sql`${scheduleEntry.position} + ${ASIDE}` })
    .where(and(eq(scheduleEntry.orgId, orgId), eq(scheduleEntry.hourId, hourId)));
  const places = sql.join(
    ids.map((id, position) => sql`(${id}, ${position}::integer)`),
    sql`, `,
  );
  await tx.execute(
    sql`update schedule_entry e set position = v.position
          from (values ${places}) as v(id, position)
         where e.org_id = ${orgId} and e.hour_id = ${hourId} and e.id = v.id`,
  );
}

/** An hour's entries in the order they stand in. */
const entriesOf = (tx: Tx, orgId: string, hourId: string): Promise<EntryRow[]> =>
  tx
    .select()
    .from(scheduleEntry)
    .where(and(eq(scheduleEntry.orgId, orgId), eq(scheduleEntry.hourId, hourId)))
    .orderBy(asc(scheduleEntry.position));

/**
 * The ids in the order they have once `id` stands after `after` (null: first). Null when `after`
 * is no entry of the hour, or the entry itself.
 */
function orderWith(ids: readonly string[], id: string, after: string | null): string[] | null {
  if (after === id) return null;
  const others = ids.filter((one) => one !== id);
  const at = after === null ? 0 : others.indexOf(after) + 1;
  if (after !== null && at === 0) return null;
  return [...others.slice(0, at), id, ...others.slice(at)];
}

/** Lays an hour out again after its entries changed, and the hours after it when it ends elsewhere. */
async function layOutOn(tx: Tx, orgId: string, stationId: string, hour: HourRow): Promise<void> {
  const carryOutMs = await layOut(tx, orgId, hour, hour.carryInMs);
  if (carryOutMs !== hour.carryOutMs) await flowOn(tx, orgId, stationId, hour.startsAt.getTime(), carryOutMs);
}

/** An entry with the hour it is in, for a station; undefined when the station has no such entry. */
async function entryAt(tx: Tx, orgId: string, stationId: string, entryId: string) {
  const [found] = await tx
    .select({ entry: scheduleEntry, hour: scheduleHour })
    .from(scheduleEntry)
    .innerJoin(
      scheduleHour,
      and(eq(scheduleHour.orgId, scheduleEntry.orgId), eq(scheduleHour.id, scheduleEntry.hourId)),
    )
    .where(and(eq(scheduleEntry.orgId, orgId), eq(scheduleHour.stationId, stationId), eq(scheduleEntry.id, entryId)));
  return found;
}

/**
 * Puts another item in an entry, locks and unlocks it, or moves it to another place in its hour
 * (`after`: the entry it comes after, null to stand first). A swapped entry is locked unless the
 * caller says otherwise, and the hour is laid out again around what changed. An entry that starts
 * at a time the clock sets stays where it is: only what follows on is moved.
 */
export async function changeEntry(
  tx: Tx,
  orgId: string,
  stationId: string,
  entryId: string,
  change: { itemId?: string | undefined; locked?: boolean | undefined; after?: string | null | undefined },
  now: Date,
): Promise<EntryChange> {
  await lockSchedule(tx, stationId);
  const found = await entryAt(tx, orgId, stationId, entryId);
  if (!found) return { outcome: "not_found" };
  if (found.hour.startsAt.getTime() <= now.getTime()) return { outcome: "started" };
  const before = entryJson(found.entry);

  // A bulletin or a break is filled by its own module; only an item's place is a person's to change.
  if (found.entry.kind !== "item") return { outcome: "not_an_item" };
  let order: string[] | null = null;
  if (change.after !== undefined) {
    if (found.entry.startKind !== "follow") return { outcome: "fixed_start" };
    const ids = (await entriesOf(tx, orgId, found.hour.id)).map((row) => row.id);
    const next = orderWith(ids, entryId, change.after);
    if (next === null) return { outcome: "no_such_place" };
    if (next.some((id, at) => id !== ids[at])) order = next;
  }
  let chosen: LibraryItem | undefined;
  if (change.itemId !== undefined && change.itemId !== found.entry.itemId) {
    // Without audio is fine here: a person chose it, and the hour is checked before it goes to a box.
    [chosen] = await loadItems(tx, orgId, true, [change.itemId]);
    if (!chosen) return { outcome: "item_unavailable" };
  }

  if (chosen) {
    await tx
      .update(scheduleEntry)
      .set({
        itemId: chosen.id,
        durationMs: chosen.durationMs,
        origin: "manual",
        why: null,
        locked: change.locked ?? true,
      })
      .where(eq(scheduleEntry.id, entryId));
  } else if (change.locked !== undefined) {
    await tx.update(scheduleEntry).set({ locked: change.locked }).where(eq(scheduleEntry.id, entryId));
  }
  if (order) await putInOrder(tx, orgId, found.hour.id, order);
  if (chosen || order) await layOutOn(tx, orgId, stationId, found.hour);
  const [after] = await tx.select().from(scheduleEntry).where(eq(scheduleEntry.id, entryId));
  if (!after) return { outcome: "not_found" };
  return { outcome: "done", hourId: found.hour.id, before, after: entryJson(after) };
}

export type EntryAdded =
  | { outcome: "done"; hourId: string; after: EntryJson }
  | { outcome: "not_found" | "started" | "item_unavailable" | "no_such_place" | "hour_full" };

/**
 * Adds an item to an hour, after one of its entries (`after`; null to stand first). It fills no
 * place of the clock: it follows what stands before it, is a person's own and so is locked, and
 * the hour is laid out again around it.
 */
export async function addEntry(
  tx: Tx,
  orgId: string,
  stationId: string,
  hourId: string,
  add: { itemId: string; after: string | null },
  now: Date,
): Promise<EntryAdded> {
  await lockSchedule(tx, stationId);
  const [hour] = await tx
    .select()
    .from(scheduleHour)
    .where(and(eq(scheduleHour.orgId, orgId), eq(scheduleHour.stationId, stationId), eq(scheduleHour.id, hourId)));
  if (!hour) return { outcome: "not_found" };
  if (hour.startsAt.getTime() <= now.getTime()) return { outcome: "started" };
  const ids = (await entriesOf(tx, orgId, hourId)).map((row) => row.id);
  if (ids.length >= MAX_HOUR_ENTRIES) return { outcome: "hour_full" };
  const id = newId("scheduleEntry");
  const order = orderWith(ids, id, add.after);
  if (order === null) return { outcome: "no_such_place" };
  // Without audio is fine here, as for an item put in an entry's place.
  const [chosen] = await loadItems(tx, orgId, true, [add.itemId]);
  if (!chosen) return { outcome: "item_unavailable" };

  await putInOrder(tx, orgId, hourId, order);
  await tx.insert(scheduleEntry).values({
    id,
    orgId,
    hourId,
    position: order.indexOf(id),
    element: null,
    kind: "item",
    origin: "manual",
    itemId: chosen.id,
    feedId: null,
    breakTypeId: null,
    categoryIds: null,
    startKind: "follow",
    startOffsetMs: null,
    // Its time is the laying out's to say; until then it stands in reserve.
    offsetMs: null,
    durationMs: chosen.durationMs,
    reserve: true,
    locked: true,
    why: null,
  });
  await layOutOn(tx, orgId, stationId, hour);
  const [after] = await tx.select().from(scheduleEntry).where(eq(scheduleEntry.id, id));
  if (!after) return { outcome: "not_found" };
  return { outcome: "done", hourId, after: entryJson(after) };
}

export type EntryRemoved =
  | { outcome: "done"; hourId: string; before: EntryJson }
  | { outcome: "not_found" | "started" | "not_an_item" | "fixed_start" };

/**
 * Takes an item out of an hour; what stood after it moves up. A bulletin and a break belong to
 * the clock, and so does an item that starts at a time the clock sets: those stay.
 */
export async function removeEntry(
  tx: Tx,
  orgId: string,
  stationId: string,
  entryId: string,
  now: Date,
): Promise<EntryRemoved> {
  await lockSchedule(tx, stationId);
  const found = await entryAt(tx, orgId, stationId, entryId);
  if (!found) return { outcome: "not_found" };
  if (found.hour.startsAt.getTime() <= now.getTime()) return { outcome: "started" };
  if (found.entry.kind !== "item") return { outcome: "not_an_item" };
  if (found.entry.startKind !== "follow") return { outcome: "fixed_start" };
  const ids = (await entriesOf(tx, orgId, found.hour.id)).map((row) => row.id);
  await tx.delete(scheduleEntry).where(and(eq(scheduleEntry.orgId, orgId), eq(scheduleEntry.id, entryId)));
  await putInOrder(
    tx,
    orgId,
    found.hour.id,
    ids.filter((id) => id !== entryId),
  );
  await layOutOn(tx, orgId, stationId, found.hour);
  return { outcome: "done", hourId: found.hour.id, before: entryJson(found.entry) };
}
