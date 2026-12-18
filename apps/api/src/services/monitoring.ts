import type { FeedAlert } from "@tinbox/bulletins";
import { BOX_SOURCE } from "@tinbox/contract";
import { newId, type Tx } from "@tinbox/db";
import {
  alert,
  alertNotice,
  alertRecipient,
  authUser,
  box,
  device,
  member,
  readingNow,
  stationRole,
  stationWatch,
  stream,
  type AlertEvent,
  type AlertResolution,
  type AlertSeverity,
  type AlertSubject,
} from "@tinbox/db/schema";
import {
  boxFinding,
  boxUnknown,
  DEFAULT_WATCH_LIMITS,
  describe,
  feedFindings,
  DEVICE_CODES,
  deviceFindings,
  HEALTH_CODES,
  healthFindings,
  isWorse,
  reconcile,
  recipientsOf,
  settleFor,
  STREAM_DOWN_REASONS,
  streamFinding,
  whoToTell,
  type AlertCode,
  type Finding,
  type NoticeEvent,
  type OpenAlert,
  type Problem,
  type Recipient,
  type Severity,
  type StreamDownReason,
  type Lang,
  type WatchLimits,
} from "@tinbox/monitoring";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { writeAudit } from "../audit.ts";
import type { Drivers } from "../drivers.ts";
import type { StationContext } from "../principal.ts";
import { feedsNow } from "./bulletins.ts";
import { deviceReadings } from "./devices.ts";

/**
 * Monitoring: what is wrong at a station, and who is told. The rules are @tinbox/monitoring's.
 * This reads what the checks need, writes the alerts that follow (`watchStation`) and answers
 * the people who look at them.
 *
 * Nothing here sends anything: a notice is a row written with its alert, sent afterwards by
 * `sendDueNotices` (`../watch.ts`).
 */

type AlertRow = typeof alert.$inferSelect;

/**
 * The kinds of trouble, by how they are found. What is read off a row or two is looked for in
 * every round: is a box heard from, what did the last look at a stream find. The feeds take
 * the station's programme and schedule, and are looked at less often.
 */
const EVERY_ROUND_CODES = [
  "box_silent",
  "stream_off",
  ...HEALTH_CODES,
  ...DEVICE_CODES,
] as const satisfies readonly AlertCode[];
const FEED_CODES = ["bulletin_late", "source_failing"] as const satisfies readonly AlertCode[];

export interface WatchOptions {
  /**
   * When to look at the feeds too. That reads the station's programme and schedule, so the
   * watch does it less often than it asks whether the boxes are heard from: when the last such
   * look is `everyMs` ago. Feed alerts are left alone in a look without it.
   */
  feeds: "always" | "never" | { everyMs: number };
  /**
   * The cloud hears from no box of any station (`cloudIsDeaf`): no box is called silent, and no
   * alert about one is called over, until it hears again.
   */
  deaf?: boolean;
  limits?: WatchLimits;
  /** The device models Tinbox knows: what a device's readings mean. */
  drivers: Drivers;
}

/** A station whose last look is older than this is not being watched: its health is not known. */
export const WATCH_LATE_AFTER_MS = 120_000;

/** What one look at a station changed. */
export interface WatchReport {
  opened: number;
  worse: number;
  resolved: number;
  /** Notices written for people, to be sent. */
  notices: number;
}

const ms = (at: Date | null): number | null => (at === null ? null : at.getTime());
const date = (at: number | null): Date | null => (at === null ? null : new Date(at));

/** A stream's stored reason, when it is one this version knows. */
const downReason = (stored: string | null): StreamDownReason | null =>
  STREAM_DOWN_REASONS.find((reason) => reason === stored) ?? null;

const isFailing = (found: FeedAlert): found is Extract<FeedAlert, { kind: "source_failing" }> =>
  found.kind === "source_failing";

/** What the checks say about the station now. */
async function findingsOf(
  tx: Tx,
  orgId: string,
  station: StationContext,
  now: Date,
  feeds: boolean,
  deaf: boolean,
  limits: WatchLimits,
  drivers: Drivers,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const boxes = await tx
    .select({
      id: box.id,
      name: box.name,
      role: box.role,
      enrolledAt: box.enrolledAt,
      revokedAt: box.revokedAt,
      lastSeenAt: box.lastSeenAt,
      clockOffsetMs: box.clockOffsetMs,
      clockCheckedAt: box.clockCheckedAt,
      soundCardSeenAt: box.soundCardSeenAt,
    })
    .from(box)
    .where(and(eq(box.orgId, orgId), eq(box.stationId, station.id)));
  const readings =
    boxes.length === 0
      ? []
      : await tx
          .select({ boxId: readingNow.boxId, metric: readingNow.metric, value: readingNow.value, at: readingNow.at })
          .from(readingNow)
          .where(
            and(
              eq(readingNow.orgId, orgId),
              inArray(
                readingNow.boxId,
                boxes.map((row) => row.id),
              ),
              eq(readingNow.source, BOX_SOURCE),
            ),
          );
  for (const row of boxes) {
    const watched = {
      id: row.id,
      name: row.name,
      role: row.role,
      enrolledAt: ms(row.enrolledAt),
      revokedAt: ms(row.revokedAt),
      lastSeenAt: ms(row.lastSeenAt),
    };
    const finding = deaf ? boxUnknown(watched) : boxFinding(watched, now.getTime(), limits);
    if (finding !== null) findings.push(finding);
    // What the box measured stands whether or not the cloud hears boxes right now: a reading
    // that is too old says nothing by itself.
    findings.push(
      ...healthFindings(
        {
          ...watched,
          readings: readings
            .filter((reading) => reading.boxId === row.id)
            .map((reading) => ({ metric: reading.metric, value: reading.value, at: reading.at.getTime() })),
          clock:
            row.clockOffsetMs === null || row.clockCheckedAt === null
              ? null
              : { offsetMs: row.clockOffsetMs, checkedAt: row.clockCheckedAt.getTime() },
          soundCardSeenAt: ms(row.soundCardSeenAt),
        },
        now.getTime(),
        limits.health,
      ),
    );
  }
  const devices = await tx
    .select({ id: device.id, name: device.name, driver: device.driver, archivedAt: device.archivedAt })
    .from(device)
    .where(and(eq(device.orgId, orgId), eq(device.stationId, station.id), isNull(device.archivedAt)));
  const told = await deviceReadings(
    tx,
    orgId,
    devices.map((row) => row.id),
  );
  for (const row of devices) {
    findings.push(
      ...deviceFindings(
        { id: row.id, name: row.name, archivedAt: ms(row.archivedAt), readings: told.get(row.id) ?? [] },
        drivers.get(row.driver) ?? null,
        now.getTime(),
        limits.devices,
      ),
    );
  }
  const streams = await tx
    .select({
      id: stream.id,
      name: stream.name,
      archivedAt: stream.archivedAt,
      checkEveryS: stream.checkEveryS,
      checkedAt: stream.checkedAt,
      outcome: stream.checkOutcome,
      reason: stream.checkReason,
      levelDbfs: stream.levelDbfs,
      badInRow: stream.badInRow,
      badSince: stream.badSince,
    })
    .from(stream)
    .where(and(eq(stream.orgId, orgId), eq(stream.stationId, station.id), isNull(stream.archivedAt)));
  for (const row of streams) {
    const finding = streamFinding(
      {
        ...row,
        archivedAt: ms(row.archivedAt),
        checkedAt: ms(row.checkedAt),
        badSince: ms(row.badSince),
        reason: downReason(row.reason),
      },
      now.getTime(),
      limits.stream,
    );
    if (finding !== null) findings.push(finding);
  }
  if (feeds) {
    for (const standing of await feedsNow(tx, orgId, station, now)) {
      const failing = standing.alerts.find(isFailing);
      findings.push(
        ...feedFindings({
          id: standing.row.id,
          name: standing.row.name,
          next: standing.next,
          fetched: standing.fetched,
          failing: failing ?? null,
        }),
      );
    }
  }
  return findings;
}

/**
 * Who hears about the station's alerts: the people chosen for it, or, while nobody is chosen,
 * the organisation's owners and the station's admins.
 */
async function recipientsAt(tx: Tx, orgId: string, stationId: string): Promise<Recipient[]> {
  const chosen = await tx
    .select({ userId: alertRecipient.userId, minSeverity: alertRecipient.minSeverity })
    .from(alertRecipient)
    .where(and(eq(alertRecipient.orgId, orgId), eq(alertRecipient.stationId, stationId)))
    .orderBy(asc(alertRecipient.userId));
  if (chosen.length > 0) return recipientsOf(chosen, []);
  const owners = await tx
    .select({ userId: member.userId })
    .from(member)
    .where(and(eq(member.orgId, orgId), eq(member.role, "owner")))
    .orderBy(asc(member.userId));
  const admins = await tx
    .select({ userId: stationRole.userId })
    .from(stationRole)
    .where(and(eq(stationRole.orgId, orgId), eq(stationRole.stationId, stationId), eq(stationRole.role, "admin")))
    .orderBy(asc(stationRole.userId));
  return recipientsOf(
    [],
    [...owners, ...admins].map((row) => row.userId),
  );
}

/** Writes one notice per person who wants to hear of an alert of this severity. */
async function queueNotices(
  tx: Tx,
  orgId: string,
  alertId: string,
  event: NoticeEvent,
  severity: Severity,
  recipients: readonly Recipient[],
  now: Date,
): Promise<number> {
  const users = whoToTell(recipients, severity);
  if (users.length === 0) return 0;
  await tx.insert(alertNotice).values(
    users.map((userId) => ({
      id: newId("alertNotice"),
      orgId,
      alertId,
      event,
      userId,
      createdAt: now,
      nextTryAt: now,
    })),
  );
  return users.length;
}

const factsOf = (finding: Problem) => ({
  subjectName: finding.subject.name,
  detail: finding.detail,
  since: date(finding.since),
  recoveringSince: null,
});

/**
 * One look at a station: what the checks find, set against the alerts that are open, and
 * written down. One watcher at a time per station, so two never open the same alert.
 */
export async function watchStation(
  tx: Tx,
  orgId: string,
  station: StationContext,
  now: Date,
  options: WatchOptions,
): Promise<WatchReport> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`monitoring:${station.id}`}, 0))`);
  const limits = options.limits ?? DEFAULT_WATCH_LIMITS;
  const [last] = await tx
    .select({ feedsWatchedAt: stationWatch.feedsWatchedAt })
    .from(stationWatch)
    .where(and(eq(stationWatch.orgId, orgId), eq(stationWatch.stationId, station.id)));
  const feedsWatchedAt = last?.feedsWatchedAt ?? null;
  const feeds =
    options.feeds === "always" ||
    (options.feeds !== "never" &&
      (feedsWatchedAt === null || now.getTime() - feedsWatchedAt.getTime() >= options.feeds.everyMs));
  const findings = await findingsOf(tx, orgId, station, now, feeds, options.deaf === true, limits, options.drivers);
  // Written with whatever the look changes, or not at all: a look that breaks did not happen.
  const looked = { watchedAt: now, feedsWatchedAt: feeds ? now : feedsWatchedAt };
  await tx
    .insert(stationWatch)
    .values({ orgId, stationId: station.id, ...looked })
    .onConflictDoUpdate({ target: [stationWatch.orgId, stationWatch.stationId], set: looked });
  const rows = await tx
    .select()
    .from(alert)
    .where(and(eq(alert.orgId, orgId), eq(alert.stationId, station.id), isNull(alert.resolvedAt)));
  const open: OpenAlert[] = rows.map((row) => ({
    id: row.id,
    code: row.code,
    subjectId: row.subjectId,
    aspect: row.aspect,
    subjectName: row.subjectName,
    severity: row.severity,
    since: ms(row.since),
    detail: row.detail,
    recoveringSince: ms(row.recoveringSince),
  }));
  const severityOf = new Map(rows.map((row) => [row.id, row.severity]));
  const changes = reconcile({
    open,
    findings,
    codes: new Set<AlertCode>(feeds ? [...EVERY_ROUND_CODES, ...FEED_CODES] : EVERY_ROUND_CODES),
    now: now.getTime(),
    settleMs: settleFor(limits),
  });

  const report: WatchReport = { opened: 0, worse: 0, resolved: 0, notices: 0 };
  if (changes.length === 0) return report;
  // Read only when someone may have to be told.
  let recipients: Recipient[] | null = null;
  const tell = async (alertId: string, event: NoticeEvent, severity: Severity): Promise<void> => {
    recipients ??= await recipientsAt(tx, orgId, station.id);
    report.notices += await queueNotices(tx, orgId, alertId, event, severity, recipients, now);
  };
  const mine = (alertId: string) => and(eq(alert.orgId, orgId), eq(alert.id, alertId), isNull(alert.resolvedAt));

  for (const change of changes) {
    // One change after the other: each is a statement or two on the same transaction.
    /* oxlint-disable no-await-in-loop */
    if (change.kind === "open") {
      const { finding } = change;
      const id = newId("alert");
      await tx.insert(alert).values({
        id,
        orgId,
        stationId: station.id,
        code: finding.code,
        subjectKind: finding.subject.kind,
        subjectId: finding.subject.id,
        aspect: finding.aspect ?? "",
        severity: finding.level,
        openedAt: now,
        updatedAt: now,
        ...factsOf(finding),
      });
      report.opened += 1;
      await tell(id, "opened", finding.level);
    } else if (change.kind === "worse") {
      await tx
        .update(alert)
        .set({ severity: change.finding.level, updatedAt: now, ...factsOf(change.finding) })
        .where(mine(change.alertId));
      report.worse += 1;
      await tell(change.alertId, "worse", change.finding.level);
    } else if (change.kind === "refresh") {
      // The facts of now; the severity stays what it was, since an alert never gets milder.
      await tx
        .update(alert)
        .set({ updatedAt: now, ...factsOf(change.finding) })
        .where(mine(change.alertId));
    } else if (change.kind === "recovering") {
      await tx
        .update(alert)
        .set({ recoveringSince: new Date(change.since), updatedAt: now })
        .where(mine(change.alertId));
    } else {
      await tx
        .update(alert)
        .set({ resolvedAt: now, resolution: change.resolution, recoveringSince: null, updatedAt: now })
        .where(mine(change.alertId));
      report.resolved += 1;
      const severity = severityOf.get(change.alertId);
      // Whoever was told it began is told it is over. Nobody is told that something was taken away.
      if (change.resolution === "recovered" && severity !== undefined) {
        await tell(change.alertId, "resolved", severity);
      }
    }
    /* oxlint-enable no-await-in-loop */
  }
  return report;
}

export type AlertState = "open" | "recovering" | "resolved";

/** An alert as people see it: the facts, and the same in words on the station's clock. */
export interface AlertJson {
  id: string;
  code: string;
  severity: AlertSeverity;
  state: AlertState;
  subject: { kind: AlertSubject; id: string; name: string };
  /** What is wrong, or was: one line. `state` says whether it still is. */
  title: string;
  text: string;
  detail: unknown;
  since: string | null;
  openedAt: string;
  resolvedAt: string | null;
  resolution: AlertResolution | null;
  acknowledgedAt: string | null;
  /** The member who said "I have seen it". Their name is null once their account is gone. */
  acknowledgedBy: { userId: string; name: string | null } | null;
}

/** The names of people, by user id. */
type Names = ReadonlyMap<string, string>;

/** The names of whoever said "I have seen it" to any of these alerts. */
async function namesOfSeers(tx: Tx, rows: readonly AlertRow[]): Promise<Names> {
  const ids = [...new Set(rows.flatMap((row) => (row.acknowledgedBy === null ? [] : [row.acknowledgedBy])))];
  if (ids.length === 0) return new Map();
  const people = await tx
    .select({ id: authUser.id, name: authUser.name })
    .from(authUser)
    .where(inArray(authUser.id, ids));
  return new Map(people.map((person) => [person.id, person.name]));
}

const iso = (at: Date | null): string | null => (at === null ? null : at.toISOString());

const stateOf = (row: AlertRow): AlertState => {
  if (row.resolvedAt !== null) return "resolved";
  return row.recoveringSince === null ? "open" : "recovering";
};

function alertJson(row: AlertRow, now: Date, timeZone: string, names: Names, lang: Lang): AlertJson {
  const words = describe(row, now.getTime(), timeZone, lang);
  return {
    id: row.id,
    code: row.code,
    severity: row.severity,
    state: stateOf(row),
    subject: { kind: row.subjectKind, id: row.subjectId, name: row.subjectName },
    title: words.title,
    text: words.text,
    detail: row.detail,
    since: iso(row.since),
    openedAt: row.openedAt.toISOString(),
    resolvedAt: iso(row.resolvedAt),
    resolution: row.resolution,
    acknowledgedAt: iso(row.acknowledgedAt),
    acknowledgedBy:
      row.acknowledgedBy === null ? null : { userId: row.acknowledgedBy, name: names.get(row.acknowledgedBy) ?? null },
  };
}

const atStation = (orgId: string, stationId: string) => and(eq(alert.orgId, orgId), eq(alert.stationId, stationId));

export interface MonitoringJson {
  now: string;
  /**
   * What a health light shows: the worst that is open, `ok` when nothing is, and `unknown` when
   * nothing is open but nobody has looked lately either.
   */
  level: "ok" | AlertSeverity | "unknown";
  /** When the watch last looked at the station, and whether that is too long ago to go by. */
  watch: { at: string | null; late: boolean };
  /** Every open alert, errors first, then the oldest first. */
  alerts: AlertJson[];
}

/** How the station stands: everything that is wrong now. */
export async function monitoringOverview(
  tx: Tx,
  orgId: string,
  station: StationContext,
  now: Date,
  lang: Lang = "en",
): Promise<MonitoringJson> {
  const rows = await tx
    .select()
    .from(alert)
    .where(and(atStation(orgId, station.id), isNull(alert.resolvedAt)))
    .orderBy(asc(alert.openedAt), asc(alert.id));
  const sorted = rows.toSorted(
    (a, b) => Number(isWorse(b.severity, a.severity)) - Number(isWorse(a.severity, b.severity)),
  );
  const [worst] = sorted;
  const [last] = await tx
    .select({ watchedAt: stationWatch.watchedAt })
    .from(stationWatch)
    .where(and(eq(stationWatch.orgId, orgId), eq(stationWatch.stationId, station.id)));
  const late = last === undefined || now.getTime() - last.watchedAt.getTime() > WATCH_LATE_AFTER_MS;
  const names = await namesOfSeers(tx, sorted);
  return {
    now: now.toISOString(),
    level: worst?.severity ?? (late ? "unknown" : "ok"),
    watch: { at: iso(last?.watchedAt ?? null), late },
    alerts: sorted.map((row) => alertJson(row, now, station.timezone, names, lang)),
  };
}

export interface AlertsQuery {
  state: "open" | "resolved" | "all";
  limit: number;
  /** Only alerts that opened before this one did: the last id of the page before. */
  before?: string | undefined;
}

/** The station's alerts, the newest first. Ids sort by when they were made, so they page. */
export async function listAlerts(
  tx: Tx,
  orgId: string,
  station: StationContext,
  query: AlertsQuery,
  now: Date,
  lang: Lang = "en",
): Promise<{ alerts: AlertJson[]; more: boolean }> {
  const state =
    query.state === "open"
      ? isNull(alert.resolvedAt)
      : query.state === "resolved"
        ? isNotNull(alert.resolvedAt)
        : undefined;
  const rows = await tx
    .select()
    .from(alert)
    .where(
      and(atStation(orgId, station.id), state, query.before === undefined ? undefined : lt(alert.id, query.before)),
    )
    .orderBy(desc(alert.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const names = await namesOfSeers(tx, page);
  return {
    alerts: page.map((row) => alertJson(row, now, station.timezone, names, lang)),
    more: rows.length > query.limit,
  };
}

export interface NoticeJson {
  event: AlertEvent;
  userId: string;
  /** The person's name, while they are a member. */
  name: string | null;
  createdAt: string;
  sentAt: string | null;
  /** Given up: it could not be sent. */
  failedAt: string | null;
}

/** One alert with who was told what, and when. */
export async function findAlert(
  tx: Tx,
  orgId: string,
  station: StationContext,
  alertId: string,
  now: Date,
  lang: Lang = "en",
): Promise<(AlertJson & { notices: NoticeJson[] }) | null> {
  const [row] = await tx
    .select()
    .from(alert)
    .where(and(atStation(orgId, station.id), eq(alert.id, alertId)));
  if (!row) return null;
  const notices = await tx
    .select({
      event: alertNotice.event,
      userId: alertNotice.userId,
      name: authUser.name,
      createdAt: alertNotice.createdAt,
      sentAt: alertNotice.sentAt,
      failedAt: alertNotice.failedAt,
    })
    .from(alertNotice)
    .leftJoin(authUser, eq(authUser.id, alertNotice.userId))
    .where(and(eq(alertNotice.orgId, orgId), eq(alertNotice.alertId, alertId)))
    .orderBy(asc(alertNotice.createdAt), asc(alertNotice.id));
  return {
    ...alertJson(row, now, station.timezone, await namesOfSeers(tx, [row]), lang),
    notices: notices.map((notice) => ({
      event: notice.event,
      userId: notice.userId,
      name: notice.name,
      createdAt: notice.createdAt.toISOString(),
      sentAt: iso(notice.sentAt),
      failedAt: iso(notice.failedAt),
    })),
  };
}

/**
 * "I have seen it." The alert stays open until it is over; this only says someone is on it. The
 * first to say so is kept. Null when the station has no such alert.
 */
export async function acknowledgeAlert(
  tx: Tx,
  orgId: string,
  station: StationContext,
  actor: { userId: string },
  alertId: string,
  now: Date,
  lang: Lang = "en",
): Promise<AlertJson | null> {
  const [row] = await tx
    .select()
    .from(alert)
    .where(and(atStation(orgId, station.id), eq(alert.id, alertId)))
    .for("update");
  if (!row) return null;
  if (row.acknowledgedAt !== null || row.resolvedAt !== null) {
    return alertJson(row, now, station.timezone, await namesOfSeers(tx, [row]), lang);
  }
  const [after] = await tx
    .update(alert)
    .set({ acknowledgedAt: now, acknowledgedBy: actor.userId, updatedAt: now })
    .where(and(eq(alert.orgId, orgId), eq(alert.id, alertId)))
    .returning();
  if (!after) return null;
  await writeAudit(tx, {
    orgId,
    stationId: station.id,
    actor: { kind: "user", id: actor.userId },
    action: "alert.acknowledge",
    entityType: "alert",
    entityId: alertId,
    before: { acknowledgedAt: null },
    after: { acknowledgedAt: now.toISOString() },
  });
  return alertJson(after, now, station.timezone, await namesOfSeers(tx, [after]), lang);
}

export interface PersonJson {
  userId: string;
  name: string;
}

export interface RecipientsJson {
  /** The people chosen for this station. Empty: nobody is chosen, and `told` are the defaults. */
  recipients: (PersonJson & { minSeverity: AlertSeverity })[];
  /** Who is told as things stand: the chosen ones, or the organisation's owners and the station's admins. */
  told: (PersonJson & { minSeverity: AlertSeverity })[];
  /** Everyone who can be chosen: who can see the station. */
  candidates: PersonJson[];
}

/** Everyone who can see the station: the organisation's owners and whoever holds a role at it. */
async function peopleAt(tx: Tx, orgId: string, stationId: string): Promise<PersonJson[]> {
  const atIt = tx
    .select({ userId: stationRole.userId })
    .from(stationRole)
    .where(and(eq(stationRole.orgId, orgId), eq(stationRole.stationId, stationId)));
  return tx
    .select({ userId: member.userId, name: authUser.name })
    .from(member)
    .innerJoin(authUser, eq(authUser.id, member.userId))
    .where(and(eq(member.orgId, orgId), or(eq(member.role, "owner"), inArray(member.userId, atIt))))
    .orderBy(asc(authUser.name), asc(member.userId));
}

export async function readRecipients(tx: Tx, orgId: string, stationId: string): Promise<RecipientsJson> {
  const candidates = await peopleAt(tx, orgId, stationId);
  const names = new Map(candidates.map((person) => [person.userId, person.name]));
  const named = (list: readonly Recipient[]) =>
    list.flatMap((recipient) => {
      const name = names.get(recipient.userId);
      return name === undefined ? [] : [{ userId: recipient.userId, name, minSeverity: recipient.minSeverity }];
    });
  const chosen = await tx
    .select({ userId: alertRecipient.userId, minSeverity: alertRecipient.minSeverity })
    .from(alertRecipient)
    .where(and(eq(alertRecipient.orgId, orgId), eq(alertRecipient.stationId, stationId)))
    .orderBy(asc(alertRecipient.userId));
  return {
    recipients: named(chosen),
    told: named(await recipientsAt(tx, orgId, stationId)),
    candidates,
  };
}

export type RecipientsChange = { outcome: "ok"; value: RecipientsJson } | { outcome: "not_at_station"; userId: string };

/** Replaces the station's recipients. Everyone named must be able to see the station. */
export async function writeRecipients(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: { userId: string },
  recipients: readonly Recipient[],
): Promise<RecipientsChange> {
  const allowed = new Set((await peopleAt(tx, orgId, stationId)).map((person) => person.userId));
  const stranger = recipients.find((recipient) => !allowed.has(recipient.userId));
  if (stranger !== undefined) return { outcome: "not_at_station", userId: stranger.userId };

  const ofStation = and(eq(alertRecipient.orgId, orgId), eq(alertRecipient.stationId, stationId));
  const before = await tx
    .select({ userId: alertRecipient.userId, minSeverity: alertRecipient.minSeverity })
    .from(alertRecipient)
    .where(ofStation)
    .orderBy(asc(alertRecipient.userId));
  await tx.delete(alertRecipient).where(ofStation);
  // The last word about a person counts when the list names them twice.
  const wanted = new Map(recipients.map((recipient) => [recipient.userId, recipient.minSeverity]));
  const after = [...wanted]
    .map(([userId, minSeverity]) => ({ userId, minSeverity }))
    .toSorted((a, b) => (a.userId < b.userId ? -1 : 1));
  if (after.length > 0) {
    await tx.insert(alertRecipient).values(after.map((recipient) => ({ orgId, stationId, ...recipient })));
  }
  await writeAudit(tx, {
    orgId,
    stationId,
    actor: { kind: "user", id: actor.userId },
    action: "alert_recipients.update",
    entityType: "station",
    entityId: stationId,
    before,
    after,
  });
  return { outcome: "ok", value: await readRecipients(tx, orgId, stationId) };
}
