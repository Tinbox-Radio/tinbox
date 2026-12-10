import type { Tx } from "@tinbox/db";
import {
  breakType,
  feed,
  item,
  play,
  scheduleEntry,
  scheduleHour,
  type FeedKind,
  type ItemKind,
} from "@tinbox/db/schema";
import {
  airQuality,
  type LoggedPlay,
  type PlannedQualityEntry,
  type PlannedQualityHour,
  type QualityCounts,
} from "@tinbox/playout";
import { HOUR_MS, addDays, hoursOfDay } from "@tinbox/scheduler";
import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import type { StationContext } from "../principal.ts";

/**
 * How a station sounded over a number of days, for the on-air quality report: where its log
 * has nothing, when the emergency list was on air, the bulletins that were old, replaced or
 * missing, the timed starts that came late or not at all, and the files that broke on air. The
 * rules are `airQuality()` of @tinbox/playout; this reads what they need and puts names to the
 * ids. Only what the station's own box logged counts: plays an importer brought say nothing of
 * how Tinbox played.
 */

/** A report covers this many days at most. */
export const QUALITY_DAYS = 31;

/** A report looks at this many plays at most; a box gone wrong cannot make it longer. */
export const MAX_QUALITY_PLAYS = 100_000;

/** Plays this long before and after the days are read too: a start may be early, or late. */
const LOOK_AROUND_MS = HOUR_MS;

/** As many of the newest plays are asked where the log has got to: clips overlap by a fade at most. */
const NEWEST = 10;

/** What something of the plan or of the log is, by the names people know it by. */
export interface QualityNamedJson {
  kind: "item" | "bulletin" | "break";
  /** The item's kind, the feed's, or `spot` for a break; null when it is not known any more. */
  content: ItemKind | FeedKind | null;
  /** The item's title, the feed's name or the break type's; null when it is not known any more. */
  title: string | null;
  itemId: string | null;
}

export interface QualitySpanJson {
  from: string;
  to: string;
}

export interface QualityBulletinJson {
  /** When it aired, or when the plan had it for one that is missing. */
  at: string;
  what: "stale" | "fallback" | "missing";
  feedId: string | null;
  /** The feed's name; null when the plan no longer says which feed the fallback stood in for. */
  feed: string | null;
  content: FeedKind | null;
  /** The clip that played in the bulletin's place, for a fallback. */
  instead: { itemId: string | null; title: string | null } | null;
}

export interface QualityStartJson extends QualityNamedJson {
  start: "fixed" | "soft";
  plannedAt: string;
  /** When it went on air, late; null when it did not, and nothing took its time. */
  startedAt: string | null;
  /** How long after its time that was; null when it did not start. */
  lateMs: number | null;
}

export interface QualityBrokenJson extends QualityNamedJson {
  at: string;
  /** How long it was on air before its file broke. */
  playedMs: number;
}

export interface AirQualityJson {
  from: string;
  days: number;
  /** The last day looked at. */
  to: string;
  timeZone: string;
  now: string;
  /** The first instant of the first day, and the first after the last. */
  startsAt: string;
  endsAt: string;
  /** What the box's log reaches over at this station: its first play and the end of its newest. Null when no box ever logged. */
  log: QualitySpanJson | null;
  /** What of the days the log reaches over, which is all that is judged; null when nothing. */
  covered: QualitySpanJson | null;
  totals: QualityCounts;
  byDay: (QualityCounts & { day: string; startsAt: string; endsAt: string })[];
  /** Stretches with nothing in the log; one may begin before the days and end after them. */
  gaps: QualitySpanJson[];
  /** Stretches of the emergency list. */
  emergencies: (QualitySpanJson & { clips: number })[];
  bulletins: QualityBulletinJson[];
  /** The timed starts that came late or not at all. */
  starts: QualityStartJson[];
  /** Clips whose file broke on air. */
  broken: QualityBrokenJson[];
  /** True when the days hold more plays than a report looks at: it then ends where it stopped looking. */
  more: boolean;
}

const iso = (at: number): string => new Date(at).toISOString();
const spanJson = (span: { from: number; to: number }): QualitySpanJson => ({ from: iso(span.from), to: iso(span.to) });

/** Where a play ended: a box's play always says; one without an end ended where it began. */
const endOf = (row: { startedAt: Date; endedAt: Date | null }): number => (row.endedAt ?? row.startedAt).getTime();

/** The furthest end among some plays; null for none. */
const reachOf = (rows: readonly { startedAt: Date; endedAt: Date | null }[]): number | null =>
  rows.length === 0 ? null : Math.max(...rows.map(endOf));

export async function qualityReport(
  tx: Tx,
  orgId: string,
  station: StationContext,
  from: string,
  days: number,
  now: Date,
  /** As many plays are looked at. */
  most: number = MAX_QUALITY_PLAYS,
): Promise<AirQualityJson> {
  const period = Array.from({ length: days }, (_, index) => {
    const day = addDays(from, index);
    const hours = hoursOfDay(day, station.timezone);
    const startsAt = hours[0]?.startsAt ?? Date.parse(`${day}T00:00:00Z`);
    return { day, startsAt, endsAt: (hours.at(-1)?.startsAt ?? startsAt) + HOUR_MS };
  });
  const startsAt = period[0]?.startsAt ?? now.getTime();
  const endsAt = period.at(-1)?.endsAt ?? startsAt;
  const lookFrom = startsAt - LOOK_AROUND_MS;
  const lookTo = endsAt + LOOK_AROUND_MS;
  const ofBox = and(eq(play.orgId, orgId), eq(play.stationId, station.id), eq(play.source, "box"));
  const ends = { startedAt: play.startedAt, endedAt: play.endedAt };

  // What the log reaches over at all: from its first play to the end of its newest.
  const [first] = await tx.select(ends).from(play).where(ofBox).orderBy(asc(play.startedAt)).limit(1);
  const newest = await tx.select(ends).from(play).where(ofBox).orderBy(desc(play.startedAt)).limit(NEWEST);
  let log = first === undefined ? null : { from: first.startedAt.getTime(), to: reachOf(newest) ?? endOf(first) };

  const before = await tx
    .select(ends)
    .from(play)
    .where(and(ofBox, lt(play.startedAt, new Date(lookFrom))))
    .orderBy(desc(play.startedAt))
    .limit(NEWEST);
  const rows = await tx
    .select({
      id: play.id,
      startedAt: play.startedAt,
      endedAt: play.endedAt,
      part: play.part,
      ending: play.ending,
      entryId: play.entryId,
      itemId: play.itemId,
      feedId: play.feedId,
    })
    .from(play)
    .where(and(ofBox, gte(play.startedAt, new Date(lookFrom)), lt(play.startedAt, new Date(lookTo))))
    .orderBy(asc(play.startedAt), asc(play.id))
    .limit(most + 1);
  const shown = rows.slice(0, most);
  // The first play left out is where the report stops looking: nothing after it is judged.
  const leftOut = rows[most];
  let nextAfter: number | null = leftOut?.startedAt.getTime() ?? null;
  if (leftOut === undefined) {
    const [after] = await tx
      .select({ startedAt: play.startedAt })
      .from(play)
      .where(and(ofBox, gte(play.startedAt, new Date(lookTo))))
      .orderBy(asc(play.startedAt))
      .limit(1);
    nextAfter = after?.startedAt.getTime() ?? null;
  } else if (log !== null) {
    log = { from: log.from, to: Math.min(log.to, leftOut.startedAt.getTime()) };
  }
  const plays = shown.flatMap((row): LoggedPlay[] =>
    row.part === null || row.ending === null
      ? []
      : [
          {
            id: row.id,
            startedAt: row.startedAt.getTime(),
            endedAt: endOf(row),
            entryId: row.entryId,
            part: row.part,
            ending: row.ending,
          },
        ],
  );

  // The plan of the days' hours as far as the log has got: the rules judge the hours it reaches
  // over from start to end, and what aired in the others is still named by its entry.
  const planFrom = log === null ? null : startsAt;
  const planTo = log === null ? null : Math.min(log.to, endsAt);
  const entryRows =
    planFrom === null || planTo === null || planTo <= planFrom
      ? []
      : await tx
          .select({
            hourStartsAt: scheduleHour.startsAt,
            id: scheduleEntry.id,
            kind: scheduleEntry.kind,
            startKind: scheduleEntry.startKind,
            startOffsetMs: scheduleEntry.startOffsetMs,
            offsetMs: scheduleEntry.offsetMs,
            reserve: scheduleEntry.reserve,
            itemId: scheduleEntry.itemId,
            feedId: scheduleEntry.feedId,
            breakTypeId: scheduleEntry.breakTypeId,
          })
          .from(scheduleEntry)
          .innerJoin(
            scheduleHour,
            and(eq(scheduleHour.orgId, scheduleEntry.orgId), eq(scheduleHour.id, scheduleEntry.hourId)),
          )
          .where(
            and(
              eq(scheduleHour.orgId, orgId),
              eq(scheduleHour.stationId, station.id),
              gte(scheduleHour.startsAt, new Date(planFrom)),
              lt(scheduleHour.startsAt, new Date(planTo)),
            ),
          )
          .orderBy(asc(scheduleHour.startsAt), asc(scheduleEntry.position));
  const hours = new Map<number, PlannedQualityEntry[]>();
  for (const row of entryRows) {
    const at = row.hourStartsAt.getTime();
    const entries = hours.get(at) ?? [];
    hours.set(at, entries);
    entries.push({
      id: row.id,
      kind: row.kind,
      start:
        row.startKind === "follow" || row.startOffsetMs === null
          ? { kind: "follow" }
          : { kind: row.startKind, offsetMs: row.startOffsetMs },
      reserve: row.reserve,
      offsetMs: row.offsetMs,
    });
  }
  const planned: PlannedQualityHour[] = [...hours].map(([at, entries]) => ({ startsAt: at, entries }));

  const told = airQuality({ days: period, log, plays, reachBefore: reachOf(before), nextAfter, hours: planned });

  // The names behind the ids: the entries and plays that are told of, their items, feeds and break types.
  const entries = new Map(entryRows.map((row) => [row.id, row]));
  const logged = new Map(shown.map((row) => [row.id, row]));
  const entryIds = [
    ...told.starts.map((start) => start.entryId),
    ...told.bulletins.flatMap((one) => one.entryId ?? []),
  ];
  const playIds = [...told.bulletins.flatMap((one) => one.playId ?? []), ...told.broken.map((one) => one.playId)];
  const toldEntries = entryIds.flatMap((id) => entries.get(id) ?? []);
  const toldPlays = playIds.flatMap((id) => logged.get(id) ?? []);
  const itemIds = [...new Set([...toldEntries, ...toldPlays].flatMap((row) => row.itemId ?? []))];
  const feedIds = [...new Set([...toldEntries, ...toldPlays].flatMap((row) => row.feedId ?? []))];
  const breakTypeIds = [...new Set(toldEntries.flatMap((row) => row.breakTypeId ?? []))];
  const items =
    itemIds.length === 0
      ? []
      : await tx
          .select({ id: item.id, kind: item.kind, title: item.title })
          .from(item)
          .where(and(eq(item.orgId, orgId), inArray(item.id, itemIds)));
  const feeds =
    feedIds.length === 0
      ? []
      : await tx
          .select({ id: feed.id, name: feed.name, kind: feed.kind })
          .from(feed)
          .where(and(eq(feed.orgId, orgId), inArray(feed.id, feedIds)));
  const breakTypes =
    breakTypeIds.length === 0
      ? []
      : await tx
          .select({ id: breakType.id, name: breakType.name })
          .from(breakType)
          .where(and(eq(breakType.orgId, orgId), inArray(breakType.id, breakTypeIds)));
  const itemsById = new Map(items.map((row) => [row.id, row]));
  const feedsById = new Map(feeds.map((row) => [row.id, row]));
  const breakNames = new Map(breakTypes.map((row) => [row.id, row.name]));

  const itemJson = (itemId: string | null): QualityNamedJson => {
    const named = itemsById.get(itemId ?? "");
    return { kind: "item", content: named?.kind ?? null, title: named?.title ?? null, itemId };
  };
  const feedJson = (feedId: string | null): QualityNamedJson => {
    const named = feedsById.get(feedId ?? "");
    return { kind: "bulletin", content: named?.kind ?? null, title: named?.name ?? null, itemId: null };
  };
  /** An entry of the plan by its name: its item, its feed, or its break type. */
  const entryJson = (entryId: string): QualityNamedJson => {
    const entry = entries.get(entryId);
    if (entry?.kind === "bulletin") return feedJson(entry.feedId);
    if (entry?.kind === "break") {
      return { kind: "break", content: "spot", title: breakNames.get(entry.breakTypeId ?? "") ?? null, itemId: null };
    }
    return itemJson(entry?.itemId ?? null);
  };

  return {
    from,
    days,
    to: period.at(-1)?.day ?? from,
    timeZone: station.timezone,
    now: now.toISOString(),
    startsAt: iso(startsAt),
    endsAt: iso(endsAt),
    log: log === null ? null : spanJson(log),
    covered: told.covered === null ? null : spanJson(told.covered),
    totals: told.totals,
    byDay: told.days.map((counts, index) => ({
      ...counts,
      startsAt: iso(period[index]?.startsAt ?? startsAt),
      endsAt: iso(period[index]?.endsAt ?? endsAt),
    })),
    gaps: told.gaps.map(spanJson),
    emergencies: told.emergencies.map((stretch) => ({ ...spanJson(stretch), clips: stretch.clips })),
    bulletins: told.bulletins.map((one): QualityBulletinJson => {
      const aired = one.playId === null ? undefined : logged.get(one.playId);
      // A stale bulletin is a play of its feed; a fallback and a missing one are the plan's to name.
      const feedId = aired?.feedId ?? (one.entryId === null ? null : (entries.get(one.entryId)?.feedId ?? null));
      const named = feedsById.get(feedId ?? "");
      return {
        at: iso(one.at),
        what: one.what,
        feedId,
        feed: named?.name ?? null,
        content: named?.kind ?? null,
        instead:
          one.what === "fallback"
            ? { itemId: aired?.itemId ?? null, title: itemsById.get(aired?.itemId ?? "")?.title ?? null }
            : null,
      };
    }),
    starts: told.starts.map((start): QualityStartJson => ({
      ...entryJson(start.entryId),
      start: start.start,
      plannedAt: iso(start.plannedAt),
      startedAt: start.startedAt === null ? null : iso(start.startedAt),
      lateMs: start.startedAt === null ? null : start.startedAt - start.plannedAt,
    })),
    broken: told.broken.map((one): QualityBrokenJson => {
      const aired = logged.get(one.playId);
      const named =
        aired?.feedId === null || aired === undefined ? itemJson(aired?.itemId ?? null) : feedJson(aired.feedId);
      return { ...named, at: iso(one.at), playedMs: one.playedMs };
    }),
    more: leftOut !== undefined,
  };
}
