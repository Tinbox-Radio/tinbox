import type { Db, Tx } from "@tinbox/db";
import { alert, alertNotice, authUser, box, member, station } from "@tinbox/db/schema";
import { cloudIsDeaf, DEFAULT_WATCH_LIMITS, noticeText, type WatchLimits } from "@tinbox/monitoring";
import { and, asc, count, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Drivers } from "./drivers.ts";
import type { Mailer } from "./mailer.ts";
import { pruneBoxEntries } from "./services/boxes.ts";
import { pruneLiveParts } from "./services/live.ts";
import { watchStation, type WatchOptions, type WatchReport } from "./services/monitoring.ts";

/**
 * The watch: the standing job that looks at every station, writes down what is wrong
 * (`watchOnce`), and tells people (`sendDueNotices`). It is not a request: `scripts/watch.ts`
 * runs it next to the API. Several may run side by side: a station is looked at by one of them
 * at a time, and a notice is claimed by one.
 */

export interface WatchDeps {
  db: Db;
  mailer: Mailer;
  now: () => Date;
  /** Where people open Tinbox; every notice ends with it. */
  publicUrl: string;
  /** The device models Tinbox knows (`loadDrivers`). */
  drivers: Drivers;
  limits?: WatchLimits;
  /** Told when one station's look or one notice breaks; everything else goes on. Never given an address. */
  onError: (error: unknown, what: string) => void;
}

export interface RoundReport extends WatchReport {
  stations: number;
  /** Stations whose look broke. */
  broken: number;
  /**
   * No box of any station is heard from, and there are enough of them to say it is the cloud
   * that cannot hear (`cloudIsDeaf`): no box was called silent in this round.
   */
  deaf: boolean;
}

/** What Postgres gives for the newest "heard from": a time, or nothing when there is no box. */
const HeardAt = z.coerce.date().nullable();

/**
 * One look at every station: are its boxes heard from, and, as often as `feeds` says, does every
 * feed have its bulletin.
 *
 * When no box of any station is heard from, that is taken for the cloud's own trouble: the round
 * says `deaf` and calls no box silent.
 */
export async function watchOnce(deps: WatchDeps, options: Pick<WatchOptions, "feeds">): Promise<RoundReport> {
  const now = deps.now();
  const limits = deps.limits ?? DEFAULT_WATCH_LIMITS;
  const { stations, deaf } = await deps.db.withSystem("fan-out", async (tx) => {
    // An archived station is not watched: what was open there is about nothing any more.
    await tx
      .update(alert)
      .set({ resolvedAt: now, resolution: "gone", recoveringSince: null, updatedAt: now })
      .where(
        and(
          isNull(alert.resolvedAt),
          sql`${alert.stationId} in (select s.id from station s where s.archived_at is not null)`,
        ),
      );
    const live = await tx
      .select({ orgId: station.orgId, id: station.id, timezone: station.timezone })
      .from(station)
      .where(isNull(station.archivedAt))
      .orderBy(asc(station.id));
    // Every watched box of every station, and the last time any of them was heard from. A box
    // counts as heard from when it enrolled, as it does for its own alert (`boxFinding`).
    const [all] = await tx
      .select({
        boxes: count(),
        lastHeardAt: sql<Date | null>`max(greatest(coalesce(${box.lastSeenAt}, ${box.enrolledAt}), ${box.enrolledAt}))`,
      })
      .from(box)
      .innerJoin(station, and(eq(station.orgId, box.orgId), eq(station.id, box.stationId)))
      .where(and(isNotNull(box.enrolledAt), isNull(box.revokedAt), isNull(station.archivedAt)));
    const heard = HeardAt.parse(all?.lastHeardAt ?? null);
    return {
      stations: live,
      deaf: cloudIsDeaf({ boxes: all?.boxes ?? 0, lastHeardAt: heard?.getTime() ?? null }, now.getTime(), limits),
    };
  });

  const report: RoundReport = { stations: 0, broken: 0, deaf, opened: 0, worse: 0, resolved: 0, notices: 0 };
  for (const { orgId, ...found } of stations) {
    report.stations += 1;
    try {
      // One station after the other: a round is a handful of small queries each.
      // oxlint-disable-next-line no-await-in-loop
      const one = await deps.db.withOrg(orgId, (tx) =>
        watchStation(tx, orgId, found, now, { feeds: options.feeds, deaf, limits, drivers: deps.drivers }),
      );
      report.opened += one.opened;
      report.worse += one.worse;
      report.resolved += one.resolved;
      report.notices += one.notices;
    } catch (error) {
      report.broken += 1;
      deps.onError(error, `watching ${found.id}`);
    }
  }
  return report;
}

/** A notice is tried this often, with a longer wait each time (1, 2, 4, 8 minutes), then given up. */
export const NOTICE_ATTEMPTS = 5;

const Claimed = z.array(z.object({ id: z.string(), org_id: z.string(), attempts: z.number() }));

export interface SendReport {
  sent: number;
  /** Could not be sent this time; tried again later. */
  waiting: number;
  /** Given up. */
  failed: number;
}

/** A notice with everything its words need, as it stands now. Null when it is not there to send. */
async function loadNotice(tx: Tx, orgId: string, noticeId: string) {
  const [row] = await tx
    .select({
      event: alertNotice.event,
      at: alertNotice.createdAt,
      userId: alertNotice.userId,
      code: alert.code,
      subjectName: alert.subjectName,
      severity: alert.severity,
      detail: alert.detail,
      openedAt: alert.openedAt,
      stationName: station.name,
      timeZone: station.timezone,
    })
    .from(alertNotice)
    .innerJoin(alert, and(eq(alert.orgId, alertNotice.orgId), eq(alert.id, alertNotice.alertId)))
    .innerJoin(station, and(eq(station.orgId, alert.orgId), eq(station.id, alert.stationId)))
    .where(and(eq(alertNotice.orgId, orgId), eq(alertNotice.id, noticeId), isNull(alertNotice.sentAt)));
  if (!row) return null;
  // Only someone who is still a member is written to.
  const [person] = await tx
    .select({ email: authUser.email, language: authUser.language })
    .from(member)
    .innerJoin(authUser, eq(authUser.id, member.userId))
    .where(and(eq(member.orgId, orgId), eq(member.userId, row.userId)));
  // A notice is in the language its person reads Tinbox in.
  return { ...row, email: person?.email ?? null, lang: person?.language === "nl" ? ("nl" as const) : ("en" as const) };
}

/**
 * Sends the notices whose time has come, across all organisations. Claiming a notice moves its
 * next try forward in the same statement, so two senders never take the same one, and one that
 * breaks half way is simply tried again. A notice may therefore arrive twice; it is never lost.
 */
export async function sendDueNotices(deps: WatchDeps, options: { limit?: number } = {}): Promise<SendReport> {
  const now = deps.now();
  const at = now.toISOString();
  const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
  const claimed = await deps.db.withSystem("fan-out", async (tx) => {
    const result = await tx.execute(sql`
      update alert_notice
         set attempts = attempts + 1,
             next_try_at = ${at}::timestamptz + least(power(2, attempts)::int, 16) * interval '1 minute'
       where id in (
               select id from alert_notice
                where sent_at is null and failed_at is null and next_try_at <= ${at}::timestamptz
                order by next_try_at, id
                limit ${limit}
                  for update skip locked)
      returning id, org_id, attempts`);
    return Claimed.parse(result.rows);
  });

  const report: SendReport = { sent: 0, waiting: 0, failed: 0 };
  const mark = (orgId: string, id: string, outcome: "sent" | "failed"): Promise<unknown> =>
    deps.db.withOrg(orgId, (tx) =>
      tx
        .update(alertNotice)
        .set(outcome === "sent" ? { sentAt: now } : { failedAt: now })
        .where(and(eq(alertNotice.orgId, orgId), eq(alertNotice.id, id))),
    );

  for (const { id, org_id: orgId, attempts } of claimed) {
    // One mail after the other: a mail service wants no burst, and there are few.
    /* oxlint-disable no-await-in-loop */
    try {
      const notice = await deps.db.withOrg(orgId, (tx) => loadNotice(tx, orgId, id));
      if (notice === null) continue;
      if (notice.email === null) {
        await mark(orgId, id, "failed");
        report.failed += 1;
        continue;
      }
      const words = noticeText({
        event: notice.event,
        alert: { ...notice, openedAt: notice.openedAt.getTime() },
        station: { name: notice.stationName, timeZone: notice.timeZone },
        at: notice.at.getTime(),
        link: deps.publicUrl,
        lang: notice.lang,
      });
      // The notice's id as the key: a notice sent but not marked (the mark broke) goes once all the same.
      await deps.mailer.send({ to: notice.email, subject: words.subject, text: words.text, key: `notice-${id}` });
      await mark(orgId, id, "sent");
      report.sent += 1;
    } catch (error) {
      deps.onError(error, `sending notice ${id}`);
      if (attempts >= NOTICE_ATTEMPTS) {
        await mark(orgId, id, "failed").catch((failure: unknown) => deps.onError(failure, `giving up notice ${id}`));
        report.failed += 1;
      } else {
        report.waiting += 1;
      }
    }
    /* oxlint-enable no-await-in-loop */
  }
  return report;
}

/** Alerts that are over are kept this long: thirteen months, so a year can be looked back on. */
export const KEEP_ALERTS_DAYS = 400;

/** Removes alerts that have been over for longer than they are kept, with their notices. */
export async function pruneAlerts(deps: WatchDeps, keepDays = KEEP_ALERTS_DAYS): Promise<number> {
  const before = new Date(deps.now().getTime() - keepDays * 24 * 60 * 60 * 1000);
  const removed = await deps.db.withSystem("fan-out", (tx) =>
    tx
      .delete(alert)
      .where(and(isNotNull(alert.resolvedAt), lt(alert.resolvedAt, before)))
      .returning({ id: alert.id }),
  );
  return removed.length;
}

export interface WatchLoopOptions {
  /** Stops the loop: the round in hand is finished first. */
  signal: AbortSignal;
  /** How long to rest between rounds. */
  restMs: number;
  /**
   * How often a station's bulletins are looked at; in between, a round only asks whether its
   * boxes are heard from. Kept per station in the database, so it holds across watchers.
   */
  feedsEveryMs: number;
  /** How often old alerts, and what boxes reported long ago, are cleared out. */
  pruneEveryMs?: number;
  /** Told after every round that changed or sent something. */
  onRound?: (round: RoundReport, mail: SendReport) => void;
  /** Resting, for tests: resolves after `ms` or as soon as the signal aborts. */
  rest?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Waits `ms`, or less when the signal aborts. The timer and the listener are both taken away again. */
export function restFor(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

const HOUR_MS = 60 * 60 * 1000;

/** Runs until `signal` aborts. Resolves with the number of rounds it made. */
export async function runWatchLoop(deps: WatchDeps, options: WatchLoopOptions): Promise<number> {
  const rest = options.rest ?? restFor;
  const pruneEveryMs = options.pruneEveryMs ?? HOUR_MS;
  let rounds = 0;
  let prunedAt = Number.NEGATIVE_INFINITY;
  let wasDeaf = false;
  while (!options.signal.aborted) {
    // One round after the other: that is the loop.
    /* oxlint-disable no-await-in-loop */
    try {
      const started = deps.now().getTime();
      const round = await watchOnce(deps, { feeds: { everyMs: options.feedsEveryMs } });
      const mail = await sendDueNotices(deps);
      if (started - prunedAt >= pruneEveryMs) {
        await pruneAlerts(deps);
        await pruneBoxEntries(deps.db, deps.now());
        await pruneLiveParts(deps.db, deps.now());
        prunedAt = started;
      }
      rounds += 1;
      const changed =
        round.opened + round.worse + round.resolved + round.broken + mail.sent + mail.waiting + mail.failed;
      // Going deaf and hearing again are each said once, not in every round of the spell.
      if (changed > 0 || round.deaf !== wasDeaf) options.onRound?.(round, mail);
      wasDeaf = round.deaf;
    } catch (error) {
      deps.onError(error, "a round of the watch");
    }
    await rest(options.restMs, options.signal);
    /* oxlint-enable no-await-in-loop */
  }
  return rounds;
}

/** One line for the log about a round. */
export function describeRound(round: RoundReport, mail: SendReport): string {
  const parts = [
    `${round.stations} stations`,
    `${round.opened} opened`,
    `${round.worse} worse`,
    `${round.resolved} over`,
    `${mail.sent} notices sent`,
  ];
  if (mail.waiting > 0) parts.push(`${mail.waiting} notices to try again`);
  if (mail.failed > 0) parts.push(`${mail.failed} notices given up`);
  if (round.broken > 0) parts.push(`${round.broken} stations broke`);
  if (round.deaf)
    parts.push("no box of any station is heard from: taken for the cloud's own trouble, no box called silent");
  return `watch: ${parts.join(", ")}`;
}
