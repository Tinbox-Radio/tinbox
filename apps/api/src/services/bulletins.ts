import {
  airingStatus,
  airingStatuses,
  bulletinOffsets,
  feedAlerts,
  isFetched,
  type AiringPlays,
  type AiringState,
  type AiringStatus,
  type Edition,
  type FeedAlert,
  type FeedRules,
  type FreshRule,
} from "@tinbox/bulletins";
import { selectEditions, type EditionInfo } from "@tinbox/bulletins/ingest";
import type { Tx } from "@tinbox/db";
import {
  authUser,
  feed,
  feedEdition,
  scheduleEntry,
  scheduleHour,
  type EditionOrigin,
  type FeedCheckOutcome,
  type FeedFallback,
  type FeedFreshRule,
  type FeedKind,
  type FeedSourceKind,
} from "@tinbox/db/schema";
import { addDays, hoursOfDay, wallTime, type DayHour } from "@tinbox/scheduler";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { StationContext } from "../principal.ts";
import { clockFor, loadProgramme } from "./programme.ts";
import { sourceOf } from "./programming.ts";

/**
 * How a station's bulletins stand: what arrived for each feed, whether its next airing has a
 * bulletin that is good to air, and what someone must be told. The rules are @tinbox/bulletins';
 * this reads what they need and writes nothing.
 */

export interface EditionJson {
  id: string;
  receivedAt: string;
  origin: EditionOrigin;
  fileName: string | null;
  /**
   * The member who sent it in; null for a bulletin Tinbox fetched. Their name is null once their
   * account is gone.
   */
  uploadedBy: { userId: string; name: string | null } | null;
  sourceModifiedAt: string | null;
  durationMs: number | null;
  bytes: number;
  /** What does not sound right in it (file fault codes); empty when all is well. */
  faults: string[];
}

/** The names of people, by user id. */
type Names = ReadonlyMap<string, string>;

/** The names of whoever sent any of these bulletins in. */
export async function namesOfSenders(tx: Tx, editions: readonly EditionInfo[]): Promise<Names> {
  const ids = [...new Set(editions.flatMap((edition) => (edition.uploadedBy === null ? [] : [edition.uploadedBy])))];
  if (ids.length === 0) return new Map();
  const people = await tx
    .select({ id: authUser.id, name: authUser.name })
    .from(authUser)
    .where(inArray(authUser.id, ids));
  return new Map(people.map((person) => [person.id, person.name]));
}

/** An edition as a reply tells it; `names` are those of `namesOfSenders` for it. */
export const editionJson = (edition: EditionInfo, names: Names): EditionJson => ({
  id: edition.id,
  receivedAt: edition.receivedAt.toISOString(),
  origin: edition.origin,
  fileName: edition.fileName,
  uploadedBy:
    edition.uploadedBy === null ? null : { userId: edition.uploadedBy, name: names.get(edition.uploadedBy) ?? null },
  sourceModifiedAt: edition.sourceModifiedAt?.toISOString() ?? null,
  durationMs: edition.durationMs,
  bytes: edition.bytes,
  faults: edition.faults,
});

/** One edition as a reply tells it, with the name of who sent it in. */
export const editionReply = async (tx: Tx, edition: EditionInfo): Promise<EditionJson> =>
  editionJson(edition, await namesOfSenders(tx, [edition]));

/** An edition as the audit trail keeps it: what arrived and from whom, by id. */
export const editionRecord = (edition: EditionInfo): Record<string, unknown> => ({
  id: edition.id,
  receivedAt: edition.receivedAt.toISOString(),
  origin: edition.origin,
  fileName: edition.fileName,
  uploadedBy: edition.uploadedBy,
  sourceModifiedAt: edition.sourceModifiedAt?.toISOString() ?? null,
  durationMs: edition.durationMs,
  bytes: edition.bytes,
  faults: edition.faults,
});

export interface AiringJson {
  airsAt: string;
  deadline: string;
  state: AiringState;
  plays: AiringPlays;
  editionId: string | null;
}

const airingJson = (airing: AiringStatus): AiringJson => ({
  airsAt: new Date(airing.airsAt).toISOString(),
  deadline: new Date(airing.deadline).toISOString(),
  state: airing.state,
  plays: airing.plays,
  editionId: airing.editionId,
});

export type FeedAlertJson =
  | { kind: "late"; airsAt: string; deadline: string; plays: AiringPlays }
  | { kind: "source_failing"; since: string | null; failures: number; error: string | null };

const alertJson = (alert: FeedAlert): FeedAlertJson =>
  alert.kind === "late"
    ? {
        kind: "late",
        airsAt: new Date(alert.airsAt).toISOString(),
        deadline: new Date(alert.deadline).toISOString(),
        plays: alert.plays,
      }
    : {
        kind: "source_failing",
        since: alert.since === null ? null : new Date(alert.since).toISOString(),
        failures: alert.failures,
        error: alert.error,
      };

export interface FeedStatusJson {
  feedId: string;
  name: string;
  kind: FeedKind;
  sourceKind: FeedSourceKind;
  freshRule: FeedFreshRule;
  maxAgeMin: number | null;
  leadMin: number;
  fallback: FeedFallback;
  fallbackItemId: string | null;
  /** The newest bulletin there is, however old. */
  edition: EditionJson | null;
  /** The last look at the source; null for a feed people upload to and one not looked at yet. */
  check: {
    at: string;
    outcome: FeedCheckOutcome;
    error: string | null;
    failuresInRow: number;
    failingSince: string | null;
    nextAt: string | null;
  } | null;
  /** The next time it airs, within a week from now. */
  next: AiringJson | null;
  /** Its airings on the days asked for. */
  airings: AiringJson[];
  alerts: FeedAlertJson[];
}

export interface BulletinStatusJson {
  from: string;
  days: number;
  now: string;
  feeds: FeedStatusJson[];
}

/** How far ahead "the next airing" is looked for. */
const AHEAD_DAYS = 7;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const freshRuleOf = (row: { freshRule: FeedFreshRule; maxAgeMin: number | null }): FreshRule => {
  if (row.freshRule === "max_age") return { rule: "max_age", minutes: row.maxAgeMin ?? 0 };
  return { rule: row.freshRule };
};

/** How long before an airing a bulletin can have arrived and still count for it. */
const lookBackMs = (rule: FreshRule): number => {
  if (rule.rule === "max_age") return rule.minutes * MINUTE_MS;
  // The start of the day it airs on: never more than a day and the hour the clocks give back.
  return rule.rule === "same_day" ? 26 * 60 * MINUTE_MS : 0;
};

/**
 * When each feed airs in these hours. An hour that has a schedule says so to the millisecond;
 * an hour without one is read from its clock, where a bulletin counts from the last fixed start
 * before it. An hour that ended without ever getting a schedule has no airings: nothing that
 * was planned played in it, so nothing is said of it.
 */
async function airingsOf(
  tx: Tx,
  orgId: string,
  stationId: string,
  hours: readonly DayHour[],
  nowMs: number,
): Promise<Map<string, number[]>> {
  const airings = new Map<string, number[]>();
  const add = (feedId: string, at: number): void => {
    const list = airings.get(feedId);
    if (list) list.push(at);
    else airings.set(feedId, [at]);
  };
  const [first] = hours;
  const last = hours.at(-1);
  if (first === undefined || last === undefined) return airings;
  const inRange = and(
    eq(scheduleHour.orgId, orgId),
    eq(scheduleHour.stationId, stationId),
    gte(scheduleHour.startsAt, new Date(first.startsAt)),
    lt(scheduleHour.startsAt, new Date(last.startsAt + 1)),
  );
  const stored = new Set(
    (await tx.select({ startsAt: scheduleHour.startsAt }).from(scheduleHour).where(inRange)).map((row) =>
      row.startsAt.getTime(),
    ),
  );
  const planned = await tx
    .select({ startsAt: scheduleHour.startsAt, feedId: scheduleEntry.feedId, offsetMs: scheduleEntry.offsetMs })
    .from(scheduleEntry)
    .innerJoin(
      scheduleHour,
      and(eq(scheduleHour.orgId, scheduleEntry.orgId), eq(scheduleHour.id, scheduleEntry.hourId)),
    )
    .where(and(inRange, eq(scheduleEntry.kind, "bulletin"), isNotNull(scheduleEntry.offsetMs)));
  for (const row of planned) {
    if (row.feedId !== null && row.offsetMs !== null) add(row.feedId, row.startsAt.getTime() + row.offsetMs);
  }

  const programme = await loadProgramme(tx, orgId, stationId);
  for (const hour of hours) {
    if (stored.has(hour.startsAt) || hour.startsAt + HOUR_MS <= nowMs) continue;
    const clock = clockFor(programme, hour);
    if (clock === null) continue;
    for (const [feedId, offsets] of bulletinOffsets(clock.elements)) {
      for (const offset of offsets) add(feedId, hour.startsAt + offset);
    }
  }
  return airings;
}

/** The editions that can matter for airings from `since` on: every one that may be fresh, and the newest before. */
async function editionsSince(tx: Tx, orgId: string, feedId: string, since: Date): Promise<EditionInfo[]> {
  const recent = await selectEditions(
    tx,
    orgId,
    and(eq(feedEdition.feedId, feedId), gte(feedEdition.receivedAt, since)),
    10_000,
  );
  const before = await selectEditions(
    tx,
    orgId,
    and(eq(feedEdition.feedId, feedId), lt(feedEdition.receivedAt, since)),
    1,
  );
  return [...recent, ...before];
}

type FeedRow = typeof feed.$inferSelect;

/** How one feed stands at `now`, before it is made into an answer. */
export interface FeedStanding {
  row: FeedRow;
  /** Does Tinbox read its bulletin from a source itself? */
  fetched: boolean;
  rules: FeedRules;
  /** What arrived, newest first: everything that can matter for the hours asked for. */
  editions: EditionInfo[];
  times: Edition[];
  /** Every airing in the hours asked for, in order of time. */
  airings: number[];
  /** Its next airing after `now`, if the hours asked for hold one. */
  next: AiringStatus | null;
  alerts: FeedAlert[];
}

/** Every feed of the station that is not archived, with its airings in these hours. */
async function feedStandings(
  tx: Tx,
  orgId: string,
  station: StationContext,
  hours: readonly DayHour[],
  now: Date,
): Promise<FeedStanding[]> {
  const rows = await tx
    .select()
    .from(feed)
    .where(and(eq(feed.orgId, orgId), eq(feed.stationId, station.id), isNull(feed.archivedAt)))
    .orderBy(asc(feed.nameKey));
  if (rows.length === 0) return [];
  const airings = await airingsOf(tx, orgId, station.id, hours, now.getTime());
  const earliest = hours[0]?.startsAt ?? now.getTime();

  const standings: FeedStanding[] = [];
  for (const row of rows) {
    const rules: FeedRules = { fresh: freshRuleOf(row), leadMs: row.leadMin * MINUTE_MS, fallback: row.fallback };
    const since = new Date(Math.min(earliest, now.getTime() - DAY_MS) - lookBackMs(rules.fresh));
    // A handful of feeds per station, each with its own rule for how far back to look.
    // oxlint-disable-next-line no-await-in-loop
    const editions = await editionsSince(tx, orgId, row.id, since);
    const times: Edition[] = editions.map((edition) => ({ id: edition.id, receivedAt: edition.receivedAt.getTime() }));
    const all = (airings.get(row.id) ?? []).toSorted((a, b) => a - b);
    const nextAt = all.find((at) => at > now.getTime());
    const next = nextAt === undefined ? null : airingStatus(rules, times, nextAt, now.getTime(), station.timezone);
    const fetched = isFetched(sourceOf(row));
    const alerts = feedAlerts(
      next,
      fetched
        ? { failuresInRow: row.failuresInRow, failingSince: row.failingSince?.getTime() ?? null, error: row.checkError }
        : null,
    );
    standings.push({ row, fetched, rules, editions, times, airings: all, next, alerts });
  }
  return standings;
}

/** The hours of today and the week ahead, where a feed's next airing is looked for. */
const hoursAhead = (station: StationContext, now: Date): DayHour[] => {
  const today = wallTime(now.getTime(), station.timezone).day;
  return Array.from({ length: AHEAD_DAYS + 1 }, (_, index) => addDays(today, index)).flatMap((day) =>
    hoursOfDay(day, station.timezone),
  );
};

/** How every feed of the station stands now, for whoever watches over it (monitoring). */
export function feedsNow(tx: Tx, orgId: string, station: StationContext, now: Date): Promise<FeedStanding[]> {
  return feedStandings(tx, orgId, station, hoursAhead(station, now), now);
}

export async function bulletinStatus(
  tx: Tx,
  orgId: string,
  station: StationContext,
  range: { from?: string | undefined; days: number },
  now: Date,
): Promise<BulletinStatusJson> {
  const today = wallTime(now.getTime(), station.timezone).day;
  const from = range.from ?? today;
  const listed = new Set(Array.from({ length: range.days }, (_, index) => addDays(from, index)));
  // The days asked for, and the week ahead for each feed's next airing.
  const days = new Set([...listed, ...Array.from({ length: AHEAD_DAYS + 1 }, (_, index) => addDays(today, index))]);
  const hours = [...days].toSorted().flatMap((day) => hoursOfDay(day, station.timezone));
  const inListedDays = (at: number): boolean => listed.has(wallTime(at, station.timezone).day);

  const standings = await feedStandings(tx, orgId, station, hours, now);
  // Only each feed's newest bulletin is told here, so only its sender is looked up.
  const names = await namesOfSenders(
    tx,
    standings.flatMap((standing) => standing.editions.slice(0, 1)),
  );
  const feeds: FeedStatusJson[] = [];
  for (const standing of standings) {
    const { row, rules, editions, times, next } = standing;
    const check =
      row.checkedAt === null || row.checkOutcome === null
        ? null
        : {
            at: row.checkedAt.toISOString(),
            outcome: row.checkOutcome,
            error: row.checkError,
            failuresInRow: row.failuresInRow,
            failingSince: row.failingSince?.toISOString() ?? null,
            nextAt: row.nextCheckAt?.toISOString() ?? null,
          };
    const [newest] = editions;
    feeds.push({
      feedId: row.id,
      name: row.name,
      kind: row.kind,
      sourceKind: sourceOf(row).kind,
      freshRule: row.freshRule,
      maxAgeMin: row.maxAgeMin,
      leadMin: row.leadMin,
      fallback: row.fallback,
      fallbackItemId: row.fallbackItemId,
      edition: newest ? editionJson(newest, names) : null,
      check,
      next: next && airingJson(next),
      airings: airingStatuses(rules, times, standing.airings.filter(inListedDays), now.getTime(), station.timezone).map(
        airingJson,
      ),
      alerts: standing.alerts.map(alertJson),
    });
  }
  return { from, days: range.days, now: now.toISOString(), feeds };
}

/** A feed of this station as the bulletin routes need it; null when the station has no such feed. */
export async function feedAtStation(
  tx: Tx,
  orgId: string,
  stationId: string,
  feedId: string,
): Promise<{ archived: boolean; fetched: boolean; checkedAt: Date | null } | null> {
  const [row] = await tx
    .select({ source: feed.source, archivedAt: feed.archivedAt, checkedAt: feed.checkedAt })
    .from(feed)
    .where(and(eq(feed.orgId, orgId), eq(feed.stationId, stationId), eq(feed.id, feedId)));
  if (!row) return null;
  return { archived: row.archivedAt !== null, fetched: isFetched(sourceOf(row)), checkedAt: row.checkedAt };
}

/** What arrived for a feed, newest first. */
export async function listEditions(tx: Tx, orgId: string, feedId: string, limit: number): Promise<EditionJson[]> {
  const editions = await selectEditions(tx, orgId, eq(feedEdition.feedId, feedId), limit);
  const names = await namesOfSenders(tx, editions);
  return editions.map((edition) => editionJson(edition, names));
}

/** One edition by its id; null when the organisation has none such. */
export async function findEdition(tx: Tx, orgId: string, editionId: string): Promise<EditionJson | null> {
  const [edition] = await selectEditions(tx, orgId, eq(feedEdition.id, editionId), 1);
  return edition ? editionReply(tx, edition) : null;
}
