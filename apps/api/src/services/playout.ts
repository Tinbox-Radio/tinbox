import { createHash } from "node:crypto";
import { breakKey } from "@tinbox/ads";
import type { FreshRule } from "@tinbox/bulletins";
import { AnalysedCues, DayLog, Loudness, type Clip, type FeedEdition } from "@tinbox/contract";
import { inOrder, type Tx } from "@tinbox/db";
import {
  adPlacement,
  breakType,
  category,
  dayLog,
  feed,
  scheduleEntry,
  scheduleHour,
  stationPlayout,
} from "@tinbox/db/schema";
import {
  buildDayLog,
  clipOf,
  EMERGENCY_CLIPS,
  emergencyList,
  emergencySeed,
  newestEditions,
  stableJson,
  type ArrivedEdition,
  type BreakSpot,
  type BreakTypePlay,
  type BuiltDay,
  type FeedPlay,
  type NeededFile,
  type NotPlayable,
  type PlannedEntry,
  type PlannedHour,
  type PlayItem,
  type Problem,
} from "@tinbox/playout";
import { addDays, HOUR_MS, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { StationContext } from "../principal.ts";
import { playable } from "./item-length.ts";

/**
 * What a station's boxes are given: the day logs of the days ahead, the emergency list and the
 * newest bulletin of every feed. The rules are @tinbox/playout's; this reads what they need and
 * keeps each day's log with a version that goes up only when its content changes.
 *
 * A day's log is made again whenever someone asks for it. Nothing has to remember to publish:
 * what the schedule, the breaks, the library and the feeds say now is what the box is given.
 */

/** How many days a box holds, today included. */
export const PLAYOUT_DAYS = 7;

export interface PlayoutSettings {
  /** The loudness every item is brought to, in LUFS. */
  loudnessLufs: number;
  /** No item's true peak ends above this after its gain, in dBTP. */
  peakCeilingDbtp: number;
  /** The category the emergency list is drawn from; null for every song of the library. */
  emergencyCategoryId: string | null;
}

/**
 * How a station plays until someone says otherwise: -18 LUFS, the level ReplayGain 2 brings
 * music to, leaves nearly every file room for its peaks; the station's own processor makes the
 * sound from there.
 */
export const DEFAULT_PLAYOUT: PlayoutSettings = { loudnessLufs: -18, peakCeilingDbtp: -1, emergencyCategoryId: null };

export async function readSettings(tx: Tx, orgId: string, stationId: string): Promise<PlayoutSettings> {
  const [row] = await tx
    .select()
    .from(stationPlayout)
    .where(and(eq(stationPlayout.orgId, orgId), eq(stationPlayout.stationId, stationId)));
  if (!row) return DEFAULT_PLAYOUT;
  return {
    loudnessLufs: row.loudnessLufs,
    peakCeilingDbtp: row.peakCeilingDbtp,
    emergencyCategoryId: row.emergencyCategoryId,
  };
}

export type SettingsChange =
  | { outcome: "done"; before: PlayoutSettings; after: PlayoutSettings }
  | { outcome: "unknown_category" };

export async function saveSettings(
  tx: Tx,
  orgId: string,
  stationId: string,
  settings: PlayoutSettings,
  now: Date,
): Promise<SettingsChange> {
  if (settings.emergencyCategoryId !== null) {
    const [found] = await tx
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.orgId, orgId), eq(category.id, settings.emergencyCategoryId)));
    if (!found) return { outcome: "unknown_category" };
  }
  const before = await readSettings(tx, orgId, stationId);
  await tx
    .insert(stationPlayout)
    .values({ orgId, stationId, ...settings, updatedAt: now })
    .onConflictDoUpdate({
      target: [stationPlayout.orgId, stationPlayout.stationId],
      set: { ...settings, updatedAt: now },
    });
  return { outcome: "done", before, after: settings };
}

const AudioRow = z.object({
  sha256: z.string().nullable(),
  bytes: z.coerce.number().nullable(),
  duration_ms: z.number().nullable(),
  faults: z.array(z.string()).nullable(),
  // A file that was never analysed, or could not be read, has no loudness.
  loudness: Loudness.nullable().catch(null),
});

const ItemRow = AudioRow.extend({
  id: z.string(),
  archived: z.boolean(),
  cue_in_ms: z.number().nullable(),
  segue_ms: z.number().nullable(),
  cue_out_ms: z.number().nullable(),
});

const audioOf = (row: z.output<typeof AudioRow>): PlayItem["audio"] =>
  row.sha256 === null || row.bytes === null
    ? null
    : {
        sha256: row.sha256,
        bytes: row.bytes,
        durationMs: row.duration_ms,
        loudness: row.loudness,
        faults: row.faults ?? [],
      };

/** The items named, each with its cue points and its file, as the box needs to know them. */
async function loadItems(tx: Tx, orgId: string, ids: Iterable<string>): Promise<Map<string, PlayItem>> {
  const items = new Map<string, PlayItem>();
  const wanted = [...new Set(ids)];
  for (let from = 0; from < wanted.length; from += 5000) {
    // One query after the other: the transaction's connection takes one at a time.
    // oxlint-disable-next-line no-await-in-loop
    const found = await tx.execute(
      sql`select i.id, (i.archived_at is not null) as archived, i.cue_in_ms, i.segue_ms, i.cue_out_ms,
                 m.sha256, m.bytes, m.duration_ms, m.faults, m.analysis->'loudness' as loudness
            from item i
            left join media_file m on m.org_id = i.org_id and m.id = i.media_file_id
           where i.org_id = ${orgId} and i.id in ${wanted.slice(from, from + 5000)}`,
    );
    for (const row of ItemRow.array().parse(found.rows)) {
      items.set(row.id, {
        id: row.id,
        archived: row.archived,
        cueInMs: row.cue_in_ms,
        segueMs: row.segue_ms,
        cueOutMs: row.cue_out_ms,
        audio: audioOf(row),
      });
    }
  }
  return items;
}

/**
 * Why each of the items named cannot go on air, for those that cannot: the same judgement a
 * day log is made with, so what is named here is what a box is not given.
 */
export async function notPlayable(tx: Tx, orgId: string, ids: ReadonlySet<string>): Promise<Map<string, NotPlayable>> {
  const reasons = new Map<string, NotPlayable>();
  if (ids.size === 0) return reasons;
  const items = await loadItems(tx, orgId, ids);
  for (const id of ids) {
    const item = items.get(id);
    // The loudness target sets a clip's gain, never whether it can play.
    const made = item === undefined ? { reason: "unknown_item" as const } : clipOf(item, DEFAULT_PLAYOUT);
    if ("reason" in made) reasons.set(id, made.reason);
  }
  return reasons;
}

const freshRuleOf = (row: { freshRule: "any" | "max_age" | "same_day"; maxAgeMin: number | null }): FreshRule =>
  row.freshRule === "max_age" ? { rule: "max_age", minutes: row.maxAgeMin ?? 0 } : { rule: row.freshRule };

/** What the log needs of a schedule entry; the reasons for a pick stay in the database. */
const entryColumns = {
  id: scheduleEntry.id,
  hourId: scheduleEntry.hourId,
  kind: scheduleEntry.kind,
  itemId: scheduleEntry.itemId,
  feedId: scheduleEntry.feedId,
  breakTypeId: scheduleEntry.breakTypeId,
  startKind: scheduleEntry.startKind,
  startOffsetMs: scheduleEntry.startOffsetMs,
  offsetMs: scheduleEntry.offsetMs,
  reserve: scheduleEntry.reserve,
};
type EntryRow = Pick<typeof scheduleEntry.$inferSelect, keyof typeof entryColumns>;

const planned = (row: EntryRow): PlannedEntry | null => {
  const base = {
    id: row.id,
    start:
      row.startKind === "follow" || row.startOffsetMs === null
        ? ({ kind: "follow" } as const)
        : { kind: row.startKind, offsetMs: row.startOffsetMs },
    reserve: row.reserve,
    offsetMs: row.offsetMs,
  };
  if (row.kind === "item" && row.itemId !== null) return { ...base, kind: "item", itemId: row.itemId };
  if (row.kind === "bulletin" && row.feedId !== null) return { ...base, kind: "bulletin", feedId: row.feedId };
  if (row.kind === "break" && row.breakTypeId !== null) return { ...base, kind: "break", breakTypeId: row.breakTypeId };
  return null;
};

/**
 * Builds the logs of `days` days from `from`, from what the database says now. One read of the
 * schedule, the breaks and the library for all of them.
 */
export async function buildDays(
  tx: Tx,
  orgId: string,
  station: StationContext,
  from: string,
  days: number,
): Promise<Map<string, BuiltDay>> {
  const dates = Array.from({ length: days }, (_, offset) => addDays(from, offset));
  const settings = await readSettings(tx, orgId, station.id);

  const hourRows = await tx
    .select({ id: scheduleHour.id, startsAt: scheduleHour.startsAt, day: scheduleHour.day })
    .from(scheduleHour)
    .where(
      and(
        eq(scheduleHour.orgId, orgId),
        eq(scheduleHour.stationId, station.id),
        // The day before too: whether its last hour has a schedule decides how the first day starts.
        gte(scheduleHour.day, addDays(from, -1)),
        lt(scheduleHour.day, addDays(from, days)),
      ),
    )
    .orderBy(asc(scheduleHour.startsAt));
  const inWindow = hourRows.filter((row) => row.day >= from);
  const entryRows =
    inWindow.length === 0
      ? []
      : await tx
          .select(entryColumns)
          .from(scheduleEntry)
          .where(
            and(
              eq(scheduleEntry.orgId, orgId),
              inArray(
                scheduleEntry.hourId,
                inWindow.map((row) => row.id),
              ),
            ),
          )
          .orderBy(asc(scheduleEntry.hourId), asc(scheduleEntry.position));
  const entriesOf = new Map<string, PlannedEntry[]>();
  for (const row of entryRows) {
    const entry = planned(row);
    if (entry === null) continue;
    const list = entriesOf.get(row.hourId);
    if (list) list.push(entry);
    else entriesOf.set(row.hourId, [entry]);
  }
  const scheduled = new Set(hourRows.map((row) => row.startsAt.getTime()));
  const hoursOf = new Map<string, PlannedHour[]>();
  for (const row of inWindow) {
    const hour = { startsAt: row.startsAt.getTime(), entries: entriesOf.get(row.id) ?? [] };
    const list = hoursOf.get(row.day);
    if (list) list.push(hour);
    else hoursOf.set(row.day, [hour]);
  }

  const feedRows = await tx
    .select()
    .from(feed)
    .where(and(eq(feed.orgId, orgId), eq(feed.stationId, station.id)));
  const feeds = new Map(
    feedRows.map((row): [string, FeedPlay] => [
      row.id,
      {
        id: row.id,
        expectedMs: row.expectedMs,
        fresh: freshRuleOf(row),
        fallback: row.fallback,
        fallbackItemId: row.fallbackItemId,
        introItemId: row.introItemId,
        outroItemId: row.outroItemId,
      },
    ]),
  );
  const typeRows = await tx
    .select({ id: breakType.id, openItemId: breakType.openItemId, closeItemId: breakType.closeItemId })
    .from(breakType)
    .where(and(eq(breakType.orgId, orgId), eq(breakType.stationId, station.id)));
  const breakTypes = new Map(typeRows.map((row): [string, BreakTypePlay] => [row.id, row]));

  const placementRows = await tx
    .select({
      id: adPlacement.id,
      hourStartsAt: adPlacement.hourStartsAt,
      breakTypeId: adPlacement.breakTypeId,
      ordinal: adPlacement.ordinal,
      itemId: adPlacement.itemId,
    })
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
  const spots = new Map<string, BreakSpot[]>();
  for (const row of placementRows) {
    const key = breakKey({ ...row, hourStartsAt: row.hourStartsAt.getTime() });
    const list = spots.get(key);
    const spot = { id: row.id, itemId: row.itemId };
    if (list) list.push(spot);
    else spots.set(key, [spot]);
  }

  const itemIds = new Set<string>();
  for (const row of entryRows) if (row.itemId !== null) itemIds.add(row.itemId);
  for (const row of placementRows) itemIds.add(row.itemId);
  for (const row of feedRows) {
    for (const id of [row.introItemId, row.outroItemId, row.fallbackItemId]) if (id !== null) itemIds.add(id);
  }
  for (const row of typeRows) {
    for (const id of [row.openItemId, row.closeItemId]) if (id !== null) itemIds.add(id);
  }
  const items = await loadItems(tx, orgId, itemIds);

  const built = new Map<string, BuiltDay>();
  for (const date of dates) {
    const first = hoursOfDay(date, station.timezone)[0];
    built.set(
      date,
      buildDayLog({
        stationId: station.id,
        date,
        timeZone: station.timezone,
        hours: hoursOf.get(date) ?? [],
        scheduledBefore: first !== undefined && scheduled.has(first.startsAt - HOUR_MS),
        items,
        feeds,
        breakTypes,
        spots,
        target: settings,
      }),
    );
  }
  return built;
}

/** A day's log as the boxes have it. */
export interface PublishedDay {
  date: string;
  version: number;
  /** When this version was made. */
  builtAt: string;
  log: DayLog;
  files: NeededFile[];
  problems: Problem[];
}

const hashOf = (content: unknown): string => createHash("sha256").update(stableJson(content)).digest("hex");

const Files = z.array(z.object({ sha256: z.string(), sizeBytes: z.number() }));

/**
 * The logs of `days` days from `from`, as they stand now. A day whose content changed since it
 * was last asked for gets the next version; a day that is the same keeps its version, so a box
 * that has it fetches nothing.
 */
export async function publishDays(
  tx: Tx,
  orgId: string,
  station: StationContext,
  from: string,
  days: number,
  now: Date,
): Promise<PublishedDay[]> {
  // One at a time per station: two askers at once would both make the same next version.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`day_log:${station.id}`}, 0))`);
  const built = await buildDays(tx, orgId, station, from, days);
  const stored = await tx
    .select({
      day: dayLog.day,
      version: dayLog.version,
      contentHash: dayLog.contentHash,
      builtAt: dayLog.builtAt,
      files: dayLog.files,
      problems: dayLog.problems,
    })
    .from(dayLog)
    .where(
      and(
        eq(dayLog.orgId, orgId),
        eq(dayLog.stationId, station.id),
        gte(dayLog.day, from),
        lt(dayLog.day, addDays(from, days)),
      ),
    );
  const held = new Map(stored.map((row) => [row.day, row]));

  const published: PublishedDay[] = [];
  const writes: (() => Promise<unknown>)[] = [];
  for (const [date, day] of built) {
    const contentHash = hashOf(day.log);
    const before = held.get(date);
    const same = before?.contentHash === contentHash;
    const version = same ? before.version : (before?.version ?? 0) + 1;
    const log: DayLog = { ...day.log, version };
    const builtAt = same ? before.builtAt : now;
    published.push({ date, version, builtAt: builtAt.toISOString(), log, files: day.files, problems: day.problems });

    const key = and(eq(dayLog.orgId, orgId), eq(dayLog.stationId, station.id), eq(dayLog.day, date));
    if (!before) {
      writes.push(() =>
        tx.insert(dayLog).values({
          orgId,
          stationId: station.id,
          day: date,
          version,
          contentHash,
          log,
          files: day.files,
          problems: day.problems,
          builtAt,
        }),
      );
    } else if (!same) {
      writes.push(() =>
        tx
          .update(dayLog)
          .set({ version, contentHash, log, files: day.files, problems: day.problems, builtAt })
          .where(key),
      );
    } else if (
      stableJson(before.problems) !== stableJson(day.problems) ||
      stableJson(before.files) !== stableJson(day.files)
    ) {
      // The same log for another reason (an item that had no file now has one that cannot play).
      writes.push(() => tx.update(dayLog).set({ files: day.files, problems: day.problems }).where(key));
    }
  }
  await inOrder(writes);
  return published;
}

const NotPlayableProblem = z.object({
  kind: z.literal("not_playable"),
  reason: z.enum(["no_audio", "bad_file", "no_length", "unknown_item"]),
  role: z.enum(["item", "spot", "break_open", "break_close", "intro", "outro", "fallback"]),
  entryId: z.string(),
  itemId: z.string(),
});
const UnknownFeedProblem = z.object({ kind: z.literal("unknown_feed"), entryId: z.string(), feedId: z.string() });
const Problems: z.ZodType<Problem[]> = z.array(z.discriminatedUnion("kind", [NotPlayableProblem, UnknownFeedProblem]));

/** A day's log as it was last made, without making it again. */
export async function storedDay(tx: Tx, orgId: string, stationId: string, date: string): Promise<PublishedDay | null> {
  const [row] = await tx
    .select()
    .from(dayLog)
    .where(and(eq(dayLog.orgId, orgId), eq(dayLog.stationId, stationId), eq(dayLog.day, date)));
  if (!row) return null;
  return {
    date: row.day,
    version: row.version,
    builtAt: row.builtAt.toISOString(),
    log: DayLog.parse(row.log),
    files: Files.parse(row.files),
    problems: Problems.parse(row.problems),
  };
}

const IdRow = z.object({ id: z.string() });

export interface EmergencyStock {
  clips: Clip[];
  files: NeededFile[];
}

/**
 * The station's emergency list for the week `today` lies in: songs with a file that can play,
 * from the category the station named (with everything below it) or from the whole library,
 * drawn by the week's seed.
 */
export async function emergencyStock(
  tx: Tx,
  orgId: string,
  station: StationContext,
  settings: PlayoutSettings,
  today: string,
): Promise<EmergencyStock> {
  const seed = emergencySeed(station.id, today);
  const inCategory =
    settings.emergencyCategoryId === null
      ? sql``
      : sql`and exists (
          with recursive branch as (
            select c.id from category c where c.org_id = ${orgId} and c.id = ${settings.emergencyCategoryId}
            union all
            select c.id from category c join branch b on c.parent_id = b.id where c.org_id = ${orgId}
          )
          select 1 from item_category ic
           where ic.org_id = i.org_id and ic.item_id = i.id and ic.category_id in (select id from branch))`;
  const found = await tx.execute(
    sql`select i.id
          from item i
          join media_file m on m.org_id = i.org_id and m.id = i.media_file_id
         where i.org_id = ${orgId} and i.kind = 'song' and i.archived_at is null and ${playable} ${inCategory}
         order by md5(i.id || ${seed}), i.id
         limit ${EMERGENCY_CLIPS + 20}`,
  );
  const ids = IdRow.array()
    .parse(found.rows)
    .map((row) => row.id);
  const items = await loadItems(tx, orgId, ids);
  const drawn = ids.flatMap((id) => {
    const item = items.get(id);
    return item ? [item] : [];
  });
  // A few were drawn to spare: an item whose cue points leave nothing to play drops out.
  const fit = drawn.filter((item) => "clip" in clipOf(item, settings)).slice(0, EMERGENCY_CLIPS);
  return emergencyList(fit, settings);
}

const EditionRow = AudioRow.extend({
  feed_id: z.string(),
  id: z.string(),
  received_at: z.coerce.date(),
  cues: AnalysedCues.nullable().catch(null),
});

export interface EditionStock {
  editions: FeedEdition[];
  files: NeededFile[];
}

/** The newest bulletin of every feed of the station that is still in use. */
export async function editionStock(
  tx: Tx,
  orgId: string,
  stationId: string,
  settings: PlayoutSettings,
): Promise<EditionStock> {
  const found = await tx.execute(
    sql`select distinct on (e.feed_id)
               e.feed_id, e.id, e.received_at,
               m.sha256, m.bytes, m.duration_ms, m.faults,
               m.analysis->'loudness' as loudness, m.analysis->'cues' as cues
          from feed_edition e
          join feed f on f.org_id = e.org_id and f.id = e.feed_id
          join media_file m on m.org_id = e.org_id and m.id = e.media_file_id
         where e.org_id = ${orgId} and e.station_id = ${stationId} and f.archived_at is null
         order by e.feed_id, e.received_at desc, e.id desc`,
  );
  const arrived = EditionRow.array()
    .parse(found.rows)
    .map((row): ArrivedEdition => ({
      feedId: row.feed_id,
      editionId: row.id,
      receivedAt: row.received_at.getTime(),
      audio: {
        id: row.id,
        // A bulletin is never put away: its feed is, and that is asked above.
        archived: false,
        cueInMs: row.cues?.inMs ?? null,
        // A bulletin is speech: what follows starts when it has ended, never over its last words.
        segueMs: row.cues?.outMs ?? null,
        cueOutMs: row.cues?.outMs ?? null,
        audio: audioOf(row),
      },
    }));
  return newestEditions(arrived, settings);
}

/** Everything a station's boxes are given, as it stands now. */
export interface StationStock {
  settings: PlayoutSettings;
  days: PublishedDay[];
  emergency: EmergencyStock;
  editions: EditionStock;
  /** Every file a box must hold for all of it, each once. */
  files: NeededFile[];
}

export async function stationStock(tx: Tx, orgId: string, station: StationContext, now: Date): Promise<StationStock> {
  const today = wallTime(now.getTime(), station.timezone).day;
  const settings = await readSettings(tx, orgId, station.id);
  const days = await publishDays(tx, orgId, station, today, PLAYOUT_DAYS, now);
  const emergency = await emergencyStock(tx, orgId, station, settings, today);
  const editions = await editionStock(tx, orgId, station.id, settings);
  const bytes = new Map<string, number>();
  for (const file of [...days.flatMap((day) => day.files), ...emergency.files, ...editions.files]) {
    bytes.set(file.sha256, file.sizeBytes);
  }
  const files = [...bytes]
    .map(([sha256, sizeBytes]) => ({ sha256, sizeBytes }))
    .toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  return { settings, days, emergency, editions, files };
}
