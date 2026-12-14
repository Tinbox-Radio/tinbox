import { AnalysedCues, AsRunEntry, OnAirEntry, type AirPart } from "@tinbox/contract";
import type { Tx } from "@tinbox/db";
import {
  FEED_KINDS,
  ITEM_KINDS,
  artist,
  box,
  boxEntry,
  breakType,
  category,
  feed,
  itemArtist,
  itemCategory,
  scheduleEntry,
  scheduleHour,
} from "@tinbox/db/schema";
import {
  onAirView,
  type NotPlayable,
  type OnAirNote,
  type OnAirRow,
  type OnAirState,
  type PlannedOnAirHour,
  type PlannedRow,
  type ToldEnd,
  type ToldStart,
} from "@tinbox/playout";
import { HOUR_MS, hourStartAt } from "@tinbox/scheduler";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { StationContext } from "../principal.ts";
import { boxAudioOf, type BoxAudioView } from "./boxes.ts";
import { airTimeMs } from "./item-length.ts";
import { notPlayable } from "./playout.ts";

/**
 * What a station plays now, for the On air screen: the box's own word on what is on air, the
 * hour's plan with how each entry went, and what is expected next. The rules are
 * `onAirView()` of @tinbox/playout; this reads what they need and puts names to the ids.
 */

/** What a row or the clip on air is. */
export type OnAirKind =
  /** A library item the plan named. */
  | "item"
  | "bulletin"
  | "break"
  /** A clip of the emergency list. */
  | "emergency"
  /** Something that aired and is no entry of the hour's plan as it stands. */
  | "other";

/**
 * What a row or a clip sounds like: the kind of its library item, or of its feed for a
 * bulletin. A break is `spot`.
 */
export type OnAirContent = "song" | "jingle" | "spot" | "promo" | "news" | "weather" | "other";

export interface OnAirRowJson {
  /** The schedule entry; null for what aired without being planned in the hour. */
  entryId: string | null;
  kind: OnAirKind;
  /** Null when the item or the feed is not known any more. */
  content: OnAirContent | null;
  /** The item's title, the feed's name or the break type's name; null when it is not known any more. */
  title: string | null;
  artists: string[];
  /** The item's category, the one the slot asked for when it has several. */
  category: string | null;
  /** How the plan starts it; null for what was not planned. */
  start: "follow" | "fixed" | "soft" | null;
  reserve: boolean;
  /** How long the plan has it; null for what was not planned. */
  lengthMs: number | null;
  state: OnAirState;
  note: OnAirNote | null;
  /** Why the box was not given it, for an entry that has not played: it will not. */
  problem: NotPlayable | null;
  plannedAt: string | null;
  startedAt: string | null;
  playedMs: number | null;
  /** When a queued entry is expected; null when it is not expected to play. */
  expectedAt: string | null;
}

export interface OnAirNowJson {
  kind: OnAirKind;
  part: AirPart;
  /** What the clip itself is: a bulletin's intro is a jingle. */
  content: OnAirContent | null;
  /** The clip's own title: the item's, or the feed's name for a bulletin. */
  title: string | null;
  artists: string[];
  category: string | null;
  /** The break or the feed the clip is a part of, when it is one of several. */
  of: string | null;
  startedAt: string;
  /** When it is expected to hand over; null when nobody knows how long it is. */
  endsAt: string | null;
  /** True when a fixed start will cut it before its own end. */
  cut: boolean;
  /** How long its intro is, from where it starts; null when it has none. */
  introMs: number | null;
  /**
   * The file the clip plays, as the library has it now, for its waveform
   * (`.../library/files/:fileId/waveform`): `fromMs` is where in the file the clip started (its
   * cue in), `untilMs` where it hands over (null when nobody knows). Null when it has no file.
   */
  audio: { fileId: string; fromMs: number; untilMs: number | null } | null;
}

/** Where a clip lies in its file: from its cue in, for as long as it is on air. */
const audioOf = (fileId: string | null, cueInMs: number | null, lengthMs: number | null): OnAirNowJson["audio"] => {
  if (fileId === null) return null;
  const fromMs = cueInMs ?? 0;
  return { fileId, fromMs, untilMs: lengthMs === null ? null : fromMs + lengthMs };
};

export interface OnAirJson {
  now: string;
  /**
   * The box on air; null when the station has none. `audio`: how far it is in fetching the
   * audio it plays, as it last said (a new box is silent until its first day is whole).
   */
  box: { id: string; name: string; lastSeenAt: string | null; heard: boolean; audio: BoxAudioView | null } | null;
  current: OnAirNowJson | null;
  /** The entries expected next, of this hour or the one after it. */
  next: OnAirRowJson[];
  hour: { startsAt: string; endsAt: string; scheduled: boolean; rows: OnAirRowJson[] };
}

/** Clips of an hour's entries can go on air a little before the hour: this far back is looked. */
const LOOK_BACK_MS = 10 * 60_000;

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

const startOf = (told: OnAirEntry): ToldStart => ({
  at: Date.parse(told.at),
  entryId: told.entryId,
  part: told.part,
  itemId: told.itemId,
  editionId: told.editionId,
});

const endOf = (told: AsRunEntry): ToldEnd => ({
  at: Date.parse(told.at),
  entryId: told.entryId,
  part: told.part,
  itemId: told.itemId,
  editionId: told.editionId,
  playedMs: told.playedMs,
  ending: told.ending,
});

/** The entries of one kind in what was read; a body that is not what the contract says is passed over. */
function parsed<T>(schema: z.ZodType<T>, rows: readonly { body: unknown }[]): T[] {
  return rows.flatMap((row) => {
    const read = schema.safeParse(row.body);
    return read.success ? [read.data] : [];
  });
}

type EntryRow = typeof scheduleEntry.$inferSelect;

const plannedOf = (row: EntryRow, leftOut: boolean): PlannedRow | null => {
  if (row.kind !== "item" && row.kind !== "bulletin" && row.kind !== "break") return null;
  return {
    id: row.id,
    kind: row.kind,
    start:
      row.startKind === "follow" || row.startOffsetMs === null
        ? { kind: "follow" }
        : { kind: row.startKind, offsetMs: row.startOffsetMs },
    reserve: row.reserve,
    offsetMs: row.offsetMs,
    durationMs: row.durationMs,
    leftOut,
  };
};

const ItemRow = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  title: z.string(),
  cue_in_ms: z.number().nullable(),
  intro_ms: z.number().nullable(),
  segue_ms: z.number().nullable(),
  cue_out_ms: z.number().nullable(),
  media_ms: z.number().nullable(),
  media_file_id: z.string().nullable(),
});

/** What the screen says of a library item. */
interface Named {
  kind: (typeof ITEM_KINDS)[number];
  title: string;
  artists: string[];
  /** Its categories by id, with their names. */
  categories: Map<string, string>;
  /** Its time on air; null when neither its cue points nor its audio say. */
  lengthMs: number | null;
  introMs: number | null;
  fileId: string | null;
  cueInMs: number | null;
}

async function namedItems(tx: Tx, orgId: string, ids: ReadonlySet<string>): Promise<Map<string, Named>> {
  const named = new Map<string, Named>();
  if (ids.size === 0) return named;
  const wanted = [...ids];
  const found = await tx.execute(
    sql`select i.id, i.kind::text as kind, i.title, i.cue_in_ms, i.intro_ms, i.segue_ms, i.cue_out_ms, m.duration_ms as media_ms,
               i.media_file_id
          from item i
          left join media_file m on m.org_id = i.org_id and m.id = i.media_file_id
         where i.org_id = ${orgId} and i.id in ${wanted}`,
  );
  for (const row of ItemRow.array().parse(found.rows)) {
    const start = row.cue_in_ms ?? 0;
    named.set(row.id, {
      kind: row.kind,
      title: row.title,
      artists: [],
      categories: new Map(),
      lengthMs: airTimeMs({
        cueInMs: row.cue_in_ms,
        segueMs: row.segue_ms,
        cueOutMs: row.cue_out_ms,
        mediaMs: row.media_ms,
      }),
      introMs: row.intro_ms !== null && row.intro_ms > start ? row.intro_ms - start : null,
      fileId: row.media_file_id,
      cueInMs: row.cue_in_ms,
    });
  }
  const names = await tx
    .select({ itemId: itemArtist.itemId, name: artist.name })
    .from(itemArtist)
    .innerJoin(artist, and(eq(artist.orgId, itemArtist.orgId), eq(artist.id, itemArtist.artistId)))
    .where(and(eq(itemArtist.orgId, orgId), inArray(itemArtist.itemId, wanted)))
    .orderBy(asc(itemArtist.itemId), asc(itemArtist.position));
  for (const row of names) named.get(row.itemId)?.artists.push(row.name);
  const categories = await tx
    .select({ itemId: itemCategory.itemId, id: category.id, name: category.name })
    .from(itemCategory)
    .innerJoin(category, and(eq(category.orgId, itemCategory.orgId), eq(category.id, itemCategory.categoryId)))
    .where(and(eq(itemCategory.orgId, orgId), inArray(itemCategory.itemId, wanted)))
    .orderBy(asc(itemCategory.itemId), asc(category.nameKey));
  for (const row of categories) named.get(row.itemId)?.categories.set(row.id, row.name);
  return named;
}

/** The category to show for an item: the one its slot asked for, else its first by name. */
const categoryOf = (named: Named | undefined, slot: readonly string[] | null): string | null => {
  if (named === undefined) return null;
  for (const id of slot ?? []) {
    const name = named.categories.get(id);
    if (name !== undefined) return name;
  }
  const [first] = named.categories.values();
  return first ?? null;
};

const EditionRow = z.object({
  media_file_id: z.string(),
  feed_name: z.string(),
  feed_kind: z.enum(FEED_KINDS),
  duration_ms: z.number().nullable(),
  cues: AnalysedCues.nullable().catch(null),
});

/** The feed's name and the length of a bulletin that arrived; null when it is not this station's. */
async function editionOf(
  tx: Tx,
  orgId: string,
  stationId: string,
  editionId: string,
): Promise<{
  feedName: string;
  feedKind: (typeof FEED_KINDS)[number];
  lengthMs: number | null;
  fileId: string;
  cueInMs: number | null;
} | null> {
  const found = await tx.execute(
    sql`select e.media_file_id, f.name as feed_name, f.kind::text as feed_kind, m.duration_ms, m.analysis->'cues' as cues
          from feed_edition e
          join feed f on f.org_id = e.org_id and f.id = e.feed_id
          join media_file m on m.org_id = e.org_id and m.id = e.media_file_id
         where e.org_id = ${orgId} and e.station_id = ${stationId} and e.id = ${editionId}`,
  );
  const [row] = EditionRow.array().parse(found.rows);
  if (row === undefined) return null;
  return {
    feedName: row.feed_name,
    feedKind: row.feed_kind,
    fileId: row.media_file_id,
    cueInMs: row.cues?.inMs ?? null,
    // A bulletin plays to its end: nothing starts over its last words.
    lengthMs: airTimeMs({
      cueInMs: row.cues?.inMs ?? null,
      segueMs: null,
      cueOutMs: row.cues?.outMs ?? null,
      mediaMs: row.duration_ms,
    }),
  };
}

export async function onAir(tx: Tx, orgId: string, station: StationContext, now: Date): Promise<OnAirJson> {
  const nowMs = now.getTime();
  const hourStartsAt = hourStartAt(nowMs, station.timezone);
  const hourEndsAt = hourStartsAt + HOUR_MS;

  const [onAirBox] = await tx
    .select({ id: box.id, name: box.name, lastSeenAt: box.lastSeenAt })
    .from(box)
    .where(and(eq(box.orgId, orgId), eq(box.stationId, station.id), eq(box.role, "on_air"), isNull(box.revokedAt)))
    .limit(1);

  // The plan: the hour now, and the one after it for what comes next.
  const hourRows = await tx
    .select({ id: scheduleHour.id, startsAt: scheduleHour.startsAt })
    .from(scheduleHour)
    .where(
      and(
        eq(scheduleHour.orgId, orgId),
        eq(scheduleHour.stationId, station.id),
        inArray(scheduleHour.startsAt, [new Date(hourStartsAt), new Date(hourEndsAt)]),
      ),
    );
  const entryRows =
    hourRows.length === 0
      ? []
      : await tx
          .select()
          .from(scheduleEntry)
          .where(
            and(
              eq(scheduleEntry.orgId, orgId),
              inArray(
                scheduleEntry.hourId,
                hourRows.map((row) => row.id),
              ),
            ),
          )
          .orderBy(asc(scheduleEntry.hourId), asc(scheduleEntry.position));
  const entries = new Map(entryRows.map((row) => [row.id, row]));
  // An item that cannot play is not in the day log: the box never hears of its entry.
  const problems = await notPlayable(
    tx,
    orgId,
    new Set(entryRows.flatMap((row) => (row.kind === "item" && row.itemId !== null ? [row.itemId] : []))),
  );
  const problemOf = (row: EntryRow | undefined): NotPlayable | null =>
    row?.kind === "item" && row.itemId !== null ? (problems.get(row.itemId) ?? null) : null;
  const planOf = (startsAt: number): PlannedOnAirHour | null => {
    const hour = hourRows.find((row) => row.startsAt.getTime() === startsAt);
    if (hour === undefined) return null;
    return {
      startsAt,
      entries: entryRows
        .filter((row) => row.hourId === hour.id)
        .flatMap((row) => plannedOf(row, problemOf(row) !== null) ?? []),
    };
  };
  const hour = planOf(hourStartsAt);

  // What the box said: the newest clip that went on air, what left the air in the hour, and the
  // newest clip that left it at all, which is what says that an old start is over.
  let started: ToldStart | null = null;
  let ended: ToldEnd[] = [];
  if (onAirBox !== undefined) {
    const ofBox = and(eq(boxEntry.orgId, orgId), eq(boxEntry.boxId, onAirBox.id));
    const newest = await tx
      .select({ body: boxEntry.body })
      .from(boxEntry)
      .where(and(ofBox, eq(boxEntry.kind, "on_air")))
      .orderBy(desc(boxEntry.at), desc(boxEntry.seq))
      .limit(1);
    started = parsed(OnAirEntry, newest).map(startOf)[0] ?? null;
    const inHour = await tx
      .select({ body: boxEntry.body })
      .from(boxEntry)
      .where(and(ofBox, eq(boxEntry.kind, "as_run"), gte(boxEntry.at, new Date(hourStartsAt - LOOK_BACK_MS))))
      .orderBy(asc(boxEntry.at), asc(boxEntry.seq));
    ended = parsed(AsRunEntry, inHour).map(endOf);
    if (ended.length === 0) {
      const last = await tx
        .select({ body: boxEntry.body })
        .from(boxEntry)
        .where(and(ofBox, eq(boxEntry.kind, "as_run")))
        .orderBy(desc(boxEntry.at), desc(boxEntry.seq))
        .limit(1);
      ended = parsed(AsRunEntry, last).map(endOf);
    }
  }

  // The names behind the ids: items, feeds, break types, and the bulletin the box named last.
  const edition =
    started !== null && started.editionId !== null ? await editionOf(tx, orgId, station.id, started.editionId) : null;
  const itemIds = new Set<string>();
  for (const row of entryRows) if (row.itemId !== null) itemIds.add(row.itemId);
  for (const told of [...ended, ...(started === null ? [] : [started])]) {
    if (told.editionId === null) itemIds.add(told.itemId);
  }
  const items = await namedItems(tx, orgId, itemIds);
  const feedIds = [...new Set(entryRows.flatMap((row) => row.feedId ?? []))];
  const feeds =
    feedIds.length === 0
      ? []
      : await tx
          .select({ id: feed.id, name: feed.name, kind: feed.kind })
          .from(feed)
          .where(and(eq(feed.orgId, orgId), inArray(feed.id, feedIds)));
  const feedsById = new Map(feeds.map((row) => [row.id, row]));
  const breakTypeIds = [...new Set(entryRows.flatMap((row) => row.breakTypeId ?? []))];
  const breakTypes =
    breakTypeIds.length === 0
      ? []
      : await tx
          .select({ id: breakType.id, name: breakType.name })
          .from(breakType)
          .where(and(eq(breakType.orgId, orgId), inArray(breakType.id, breakTypeIds)));
  const breakNames = new Map(breakTypes.map((row) => [row.id, row.name]));

  const view = onAirView({
    now: nowMs,
    hourStartsAt,
    hourEndsAt,
    hour,
    nextHour: planOf(hourEndsAt),
    started,
    startedLengthMs:
      started === null
        ? null
        : started.editionId === null
          ? (items.get(started.itemId)?.lengthMs ?? null)
          : (edition?.lengthMs ?? null),
    ended,
    heardAt: onAirBox?.lastSeenAt?.getTime() ?? null,
  });

  /** The name of a plan's entry that is not one item: its feed, or its break type. */
  const nameOf = (entry: EntryRow | undefined): string | null => {
    if (entry?.kind === "bulletin") return feedsById.get(entry.feedId ?? "")?.name ?? null;
    if (entry?.kind === "break") return breakNames.get(entry.breakTypeId ?? "") ?? null;
    return null;
  };

  const rowJson = (row: OnAirRow): OnAirRowJson => {
    const entry = row.planned === null ? undefined : entries.get(row.planned.id);
    const named = items.get((row.planned === null ? row.itemId : entry?.itemId) ?? "");
    const ofItem = row.planned === null || row.planned.kind === "item";
    let kind: OnAirKind = row.emergency ? "emergency" : "other";
    if (row.planned !== null) kind = row.planned.kind;
    let content: OnAirContent | null = named?.kind ?? null;
    if (entry?.kind === "bulletin") content = feedsById.get(entry.feedId ?? "")?.kind ?? null;
    else if (entry?.kind === "break") content = "spot";
    return {
      entryId: row.planned?.id ?? null,
      kind,
      content,
      title: ofItem ? (named?.title ?? null) : nameOf(entry),
      artists: ofItem ? (named?.artists ?? []) : [],
      category: ofItem ? categoryOf(named, entry?.categoryIds ?? null) : null,
      start: row.planned?.start.kind ?? null,
      reserve: row.planned?.reserve ?? false,
      lengthMs: row.planned?.durationMs ?? null,
      state: row.state,
      note: row.note,
      problem: row.state === "queued" || row.state === "skipped" ? problemOf(entry) : null,
      plannedAt: iso(row.plannedAt),
      startedAt: iso(row.startedAt),
      playedMs: row.playedMs,
      expectedAt: iso(row.expectedAt),
    };
  };

  let current: OnAirNowJson | null = null;
  if (view.current !== null) {
    const clip = view.current;
    const entry = clip.planned === null ? undefined : entries.get(clip.planned.id);
    // A bulletin is no library item: it goes by its feed's name. Everything else is an item.
    const named = clip.editionId === null ? items.get(clip.itemId) : undefined;
    const group = nameOf(entry) ?? edition?.feedName ?? null;
    let kind: OnAirKind = clip.part === "filler" ? "emergency" : "other";
    if (clip.planned !== null) kind = clip.planned.kind;
    else if (clip.editionId !== null) kind = "bulletin";
    current = {
      kind,
      part: clip.part,
      content:
        clip.editionId === null
          ? (named?.kind ?? null)
          : (edition?.feedKind ?? feedsById.get(entry?.feedId ?? "")?.kind ?? null),
      title: clip.editionId === null ? (named?.title ?? null) : group,
      artists: named?.artists ?? [],
      category: categoryOf(named, entry?.kind === "item" ? entry.categoryIds : null),
      of: clip.editionId === null ? group : null,
      startedAt: new Date(clip.at).toISOString(),
      endsAt: iso(clip.endsAt),
      cut: clip.cut,
      introMs: named?.introMs ?? null,
      audio:
        clip.editionId === null
          ? audioOf(named?.fileId ?? null, named?.cueInMs ?? null, named?.lengthMs ?? null)
          : audioOf(edition?.fileId ?? null, edition?.cueInMs ?? null, edition?.lengthMs ?? null),
    };
  }

  return {
    now: now.toISOString(),
    box:
      onAirBox === undefined
        ? null
        : {
            id: onAirBox.id,
            name: onAirBox.name,
            lastSeenAt: iso(onAirBox.lastSeenAt?.getTime() ?? null),
            heard: view.heard,
            audio: await boxAudioOf(tx, orgId, onAirBox.id),
          },
    current,
    next: view.next.map(rowJson),
    hour: {
      startsAt: new Date(hourStartsAt).toISOString(),
      endsAt: new Date(hourEndsAt).toISOString(),
      scheduled: hour !== null,
      rows: view.rows.map(rowJson),
    },
  };
}
