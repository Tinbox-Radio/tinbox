import { hoursOfDay, wallTime } from "@tinbox/scheduler";

/**
 * When is a bulletin good to air, and is one in on time? Pure rules: the instant "now" and the
 * station's time zone are inputs. All instants are milliseconds since 1970.
 *
 * A bulletin's age counts from the moment Tinbox had it (`receivedAt`), not from a date its source
 * claims: a server with a wrong clock must not make old news look new, or new news look old.
 */

/**
 * `any`: whatever arrived last is good. `max_age`: it arrived at most so many minutes before it
 * airs. `same_day`: it arrived on the station's day it airs on.
 */
export type FreshRule = { rule: "any" } | { rule: "max_age"; minutes: number } | { rule: "same_day" };

/**
 * What a slot plays without a good bulletin. `skip`: nothing. `item`: an item of the library.
 * `stale`: the newest bulletin there is, however old.
 */
export type Fallback = "skip" | "item" | "stale";

export interface FeedRules {
  fresh: FreshRule;
  /** The deadline: this long before it airs, a good bulletin must be in. */
  leadMs: number;
  fallback: Fallback;
}

export interface Edition {
  id: string;
  receivedAt: number;
}

const MINUTE_MS = 60_000;

/** The first instant of a station's day. */
function startOfDay(day: string, timeZone: string): number {
  const [first] = hoursOfDay(day, timeZone);
  if (first === undefined) throw new RangeError(`${day} has no hours in ${timeZone}`);
  return first.startsAt;
}

/**
 * The earliest a bulletin may have arrived and still be good to air at `airsAt`. Anything that
 * arrived from then on, up to the airing, is good. `-Infinity` when the feed has no rule.
 */
export function freshFrom(rule: FreshRule, airsAt: number, timeZone: string): number {
  if (rule.rule === "any") return Number.NEGATIVE_INFINITY;
  if (rule.rule === "max_age") return airsAt - rule.minutes * MINUTE_MS;
  return startOfDay(wallTime(airsAt, timeZone).day, timeZone);
}

/**
 * How one airing stands. Behind us: `fresh` (a good bulletin was in when it aired) or `fallback`
 * (none was). Ahead: `ready` (one is in that will still be good), `waiting` (none yet, and the
 * deadline has not passed) or `late` (none, and the deadline has passed: someone must be told).
 */
export type AiringState = "fresh" | "fallback" | "ready" | "waiting" | "late";

/** What the slot plays: the bulletin, an old bulletin, the fallback item, or nothing. */
export type AiringPlays = "bulletin" | "stale_bulletin" | "item" | "nothing";

export interface AiringStatus {
  airsAt: number;
  deadline: number;
  state: AiringState;
  /**
   * The bulletin for this airing: the one that was on air, or the one that would air if nothing
   * newer arrives. Null when there is none at all.
   */
  editionId: string | null;
  /** What the slot played, or plays if nothing changes. */
  plays: AiringPlays;
}

/** The newest edition that was in at `at`. */
function newestAt(editions: readonly Edition[], at: number): Edition | null {
  let newest: Edition | null = null;
  for (const edition of editions) {
    if (edition.receivedAt <= at && (newest === null || edition.receivedAt > newest.receivedAt)) newest = edition;
  }
  return newest;
}

/** How the airing at `airsAt` stands at `now`, given every edition the feed has. */
export function airingStatus(
  rules: FeedRules,
  editions: readonly Edition[],
  airsAt: number,
  now: number,
  timeZone: string,
): AiringStatus {
  const deadline = airsAt - rules.leadMs;
  const aired = airsAt <= now;
  // What was there when it aired, or what is there now.
  const newest = newestAt(editions, aired ? airsAt : now);
  const good = newest !== null && newest.receivedAt >= freshFrom(rules.fresh, airsAt, timeZone);

  let state: AiringState;
  if (aired) state = good ? "fresh" : "fallback";
  else if (good) state = "ready";
  else state = now < deadline ? "waiting" : "late";

  let plays: AiringPlays = "nothing";
  if (good) plays = "bulletin";
  else if (rules.fallback === "stale" && newest !== null) plays = "stale_bulletin";
  else if (rules.fallback === "item") plays = "item";

  return { airsAt, deadline, state, editionId: newest?.id ?? null, plays };
}

/** Every airing of a list, in order of time. */
export function airingStatuses(
  rules: FeedRules,
  editions: readonly Edition[],
  airings: readonly number[],
  now: number,
  timeZone: string,
): AiringStatus[] {
  return airings.toSorted((a, b) => a - b).map((airsAt) => airingStatus(rules, editions, airsAt, now, timeZone));
}

/** A source that failed this many times in a row is worth telling someone about. */
export const SOURCE_FAILING_AFTER = 3;

export interface SourceCheck {
  /** How many looks at the source failed since the last one that worked. */
  failuresInRow: number;
  /** When the first of those failed. */
  failingSince: number | null;
  /** Why, in words for people. */
  error: string | null;
}

/**
 * What someone must be told about a feed. `late`: its next airing has no good bulletin and the
 * deadline has passed. `source_failing`: Tinbox cannot read where the bulletin comes from.
 */
export type FeedAlert =
  | { kind: "late"; airsAt: number; deadline: number; plays: AiringPlays }
  | { kind: "source_failing"; since: number | null; failures: number; error: string | null };

/** The alerts a feed raises now, from its next airing and from the last looks at its source. */
export function feedAlerts(next: AiringStatus | null, check: SourceCheck | null): FeedAlert[] {
  const alerts: FeedAlert[] = [];
  if (next?.state === "late") {
    alerts.push({ kind: "late", airsAt: next.airsAt, deadline: next.deadline, plays: next.plays });
  }
  if (check !== null && check.failuresInRow >= SOURCE_FAILING_AFTER) {
    alerts.push({
      kind: "source_failing",
      since: check.failingSince,
      failures: check.failuresInRow,
      error: check.error,
    });
  }
  return alerts;
}

/** The part of a clock element that says where a bulletin sits. */
export interface ClockSlot {
  kind: string;
  start: { kind: "follow" } | { kind: "fixed" | "soft"; offsetMs: number };
  feedId?: string;
  durationMs?: number;
}

/**
 * Where in its hour a clock plays each feed, in milliseconds, for an hour that has no schedule
 * yet. An element that follows another starts no earlier than the last fixed or soft start
 * before it, so that is what a bulletin's deadline is counted from: never too late. A bulletin
 * without length does not play.
 */
export function bulletinOffsets(elements: readonly ClockSlot[]): Map<string, number[]> {
  const offsets = new Map<string, number[]>();
  let floor = 0;
  for (const element of elements) {
    if (element.start.kind !== "follow") floor = Math.max(floor, element.start.offsetMs);
    if (element.kind !== "bulletin" || element.feedId === undefined || (element.durationMs ?? 0) <= 0) continue;
    const list = offsets.get(element.feedId);
    if (list) list.push(floor);
    else offsets.set(element.feedId, [floor]);
  }
  return offsets;
}
