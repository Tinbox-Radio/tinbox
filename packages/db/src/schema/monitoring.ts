import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { createdAt, timestamptz, updatedAt } from "./columns.ts";
import { member } from "./members.ts";
import { org, station } from "./org.ts";

/**
 * Monitoring: what is wrong at a station, and who was told. The rules are @tinbox/monitoring's;
 * these tables are its memory.
 */

/** A `warning` wants a look today; an `error` is what listeners hear, or will hear soon. */
export const ALERT_SEVERITIES = ["warning", "error"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export const alertSeverity = pgEnum("alert_severity", ALERT_SEVERITIES);

/** What an alert is about. Devices come with their own checks. */
export const ALERT_SUBJECTS = ["box", "feed", "stream", "device"] as const;
export type AlertSubject = (typeof ALERT_SUBJECTS)[number];
export const alertSubject = pgEnum("alert_subject", ALERT_SUBJECTS);

/** Why an alert is over: it came right again, or what it was about is no longer watched. */
export const ALERT_RESOLUTIONS = ["recovered", "gone"] as const;
export type AlertResolution = (typeof ALERT_RESOLUTIONS)[number];
export const alertResolution = pgEnum("alert_resolution", ALERT_RESOLUTIONS);

/** What a notice tells: an alert opened, a warning became an error, or it is over. */
export const ALERT_EVENTS = ["opened", "worse", "resolved"] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];
export const alertEvent = pgEnum("alert_event", ALERT_EVENTS);

/**
 * One time something was wrong: open from `opened_at` until `resolved_at`. A subject has at most
 * one open alert per kind of trouble (`code`, and `aspect` where one kind can be about several
 * things of a subject); when the trouble comes back later, that is a new alert. The subject is named, not pointed at: an alert outlives the box or feed it was about.
 *
 * `detail` holds the facts (the `AlertDetail` of @tinbox/monitoring), made into words when
 * someone reads the alert. `severity` only goes up while the alert is open.
 */
export const alert = pgTable(
  "alert",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** The kind of trouble, such as `box_silent`. */
    code: text("code").notNull(),
    subjectKind: alertSubject("subject_kind").notNull(),
    subjectId: text("subject_id").notNull(),
    /**
     * Which of the subject's troubles of this kind: the reading of a device (`forward_power_w`).
     * Empty for a kind of trouble a subject can have only one of.
     */
    aspect: text("aspect").notNull().default(""),
    /** The subject's name when the alert was last looked at, so it reads well after the subject is gone. */
    subjectName: text("subject_name").notNull(),
    severity: alertSeverity("severity").notNull(),
    detail: jsonb("detail").notNull(),
    /** When the trouble began, as far as the check knows; it may be before the alert opened. */
    since: timestamptz("since"),
    openedAt: timestamptz("opened_at").notNull(),
    /** Since when every look found it right again; the alert is over once that lasted long enough. */
    recoveringSince: timestamptz("recovering_since"),
    resolvedAt: timestamptz("resolved_at"),
    resolution: alertResolution("resolution"),
    /** Someone said "I have seen it". It changes nothing else: the alert stays open until it is over. */
    acknowledgedAt: timestamptz("acknowledged_at"),
    /** The member who did; a user id without a key, since the alert outlives a membership. */
    acknowledgedBy: text("acknowledged_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("alert_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "alert_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    uniqueIndex("alert_one_open_per_aspect_key")
      .on(t.orgId, t.stationId, t.code, t.subjectId, t.aspect)
      .where(sql`${t.resolvedAt} is null`),
    // Ids sort by when they were made, so this lists a station's alerts newest first.
    index("alert_station_idx").on(t.orgId, t.stationId, t.id.desc()),
    // For clearing out what is long over, across organisations.
    index("alert_resolved_idx")
      .on(t.resolvedAt)
      .where(sql`${t.resolvedAt} is not null`),
    check("alert_code_filled", sql`${t.code} <> ''`),
    check("alert_subject_filled", sql`${t.subjectId} <> ''`),
    check("alert_detail_is_object", sql`jsonb_typeof(${t.detail}) = 'object'`),
    check("alert_resolved_with_reason", sql`(${t.resolvedAt} is null) = (${t.resolution} is null)`),
    check("alert_acknowledged_by_someone", sql`(${t.acknowledgedAt} is null) = (${t.acknowledgedBy} is null)`),
    check("alert_recovering_while_open", sql`${t.recoveringSince} is null or ${t.resolvedAt} is null`),
    ...tenantPolicies(),
  ],
);

/**
 * One notice to one person about one event of an alert. The row is written with the event, in
 * the same transaction, and sent afterwards: a notice is never lost between the two, and one
 * that cannot be sent is tried again (`next_try_at`) until it is given up (`failed_at`).
 */
export const alertNotice = pgTable(
  "alert_notice",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    alertId: text("alert_id").notNull(),
    event: alertEvent("event").notNull(),
    /** The member told; without a key, since who was told stays on record when they leave. */
    userId: text("user_id").notNull(),
    createdAt: createdAt(),
    /** How often sending was started. */
    attempts: integer("attempts").notNull().default(0),
    nextTryAt: timestamptz("next_try_at").notNull(),
    sentAt: timestamptz("sent_at"),
    /** Given up: it could not be sent in time, or the person is no longer a member. */
    failedAt: timestamptz("failed_at"),
  },
  (t) => [
    foreignKey({
      name: "alert_notice_alert_fk",
      columns: [t.orgId, t.alertId],
      foreignColumns: [alert.orgId, alert.id],
    }).onDelete("cascade"),
    index("alert_notice_alert_idx").on(t.orgId, t.alertId),
    // What is still to send, across organisations.
    index("alert_notice_due_idx")
      .on(t.nextTryAt)
      .where(sql`${t.sentAt} is null and ${t.failedAt} is null`),
    check("alert_notice_attempts_counted", sql`${t.attempts} >= 0`),
    check("alert_notice_sent_or_failed", sql`${t.sentAt} is null or ${t.failedAt} is null`),
    ...tenantPolicies(),
  ],
);

/**
 * Who hears about a station's alerts, and from which severity on. A station without any row
 * tells the organisation's owners and its own admins about everything.
 */
export const alertRecipient = pgTable(
  "alert_recipient",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    userId: text("user_id").notNull(),
    minSeverity: alertSeverity("min_severity").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "alert_recipient_pkey", columns: [t.orgId, t.stationId, t.userId] }),
    foreignKey({
      name: "alert_recipient_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }).onDelete("cascade"),
    // Someone who leaves the organisation stops getting its alerts.
    foreignKey({
      name: "alert_recipient_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [member.orgId, member.userId],
    }).onDelete("cascade"),
    ...tenantPolicies(),
  ],
);

/**
 * When the watch last looked at a station. Without it, "no alerts" could mean "all is well" or
 * "nobody is looking": whoever shows a station's health reads this first.
 */
export const stationWatch = pgTable(
  "station_watch",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    watchedAt: timestamptz("watched_at").notNull(),
    /** The last look that also took in the feeds; those are looked at less often. */
    feedsWatchedAt: timestamptz("feeds_watched_at"),
  },
  (t) => [
    primaryKey({ name: "station_watch_pkey", columns: [t.orgId, t.stationId] }),
    foreignKey({
      name: "station_watch_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }).onDelete("cascade"),
    ...tenantPolicies(),
  ],
);

/** What the last look at a stream found: it plays, it plays without sound, or it cannot be listened to. */
export const STREAM_OUTCOMES = ["ok", "silent", "down"] as const;
export type StreamOutcome = (typeof STREAM_OUTCOMES)[number];
export const streamOutcome = pgEnum("stream_outcome", STREAM_OUTCOMES);

/**
 * A public stream of a station, listened to from outside every `check_every_s` seconds: the
 * address a listener would open. What the listener finds is kept here; the watch makes alerts
 * of it (`streamFinding` of @tinbox/monitoring).
 *
 * The address never holds a name or password: a public stream has none.
 */
export const stream = pgTable(
  "stream",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    url: text("url").notNull(),
    checkEveryS: integer("check_every_s").notNull().default(30),
    /** What the last look found. The listener writes these; nobody edits them. */
    checkedAt: timestamptz("checked_at"),
    checkOutcome: streamOutcome("check_outcome"),
    /** Why it could not be listened to (a `StreamDownReason` of @tinbox/monitoring); empty unless down. */
    checkReason: text("check_reason"),
    /** The loudest channel at the last look that measured one, in dBFS; empty for no signal at all. */
    levelDbfs: doublePrecision("level_dbfs"),
    /** How the stream is coded, as last heard (`StreamFormat`). For people. */
    heard: jsonb("heard"),
    /** How many looks in a row found it down or silent, and since when. */
    badInRow: integer("bad_in_row").notNull().default(0),
    badSince: timestamptz("bad_since"),
    /** When to listen next; empty for a stream that was never listened to. */
    nextCheckAt: timestamptz("next_check_at"),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("stream_org_id_key").on(t.orgId, t.id),
    // An archived stream gives its name back.
    uniqueIndex("stream_station_name_key")
      .on(t.orgId, t.stationId, t.nameKey)
      .where(sql`${t.archivedAt} is null`),
    foreignKey({
      name: "stream_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    index("stream_due_idx")
      .on(t.nextCheckAt)
      .where(sql`${t.archivedAt} is null`),
    check("stream_name_key_filled", sql`${t.nameKey} <> ''`),
    check("stream_url_is_web", sql`${t.url} ~ '^https?://'`),
    check("stream_check_every_range", sql`${t.checkEveryS} between 15 and 3600`),
    check("stream_bad_in_row_counted", sql`${t.badInRow} >= 0`),
    check("stream_bad_run_has_start", sql`(${t.badInRow} = 0) = (${t.badSince} is null)`),
    ...tenantPolicies(),
  ],
);

/** How the box asks a device. SNMP version 3 (a user and keys) is not there yet. */
export const SNMP_VERSIONS = ["v1", "v2c"] as const;
export type SnmpVersion = (typeof SNMP_VERSIONS)[number];
export const snmpVersion = pgEnum("snmp_version", SNMP_VERSIONS);

/**
 * A device at the station that its box reads over the station's own network: an encoder, a
 * processor, a transmitter, a UPS. `driver` names the file that says what this model reports
 * (`drivers/<id>.yaml`, see `Driver` of @tinbox/monitoring). What the device reported last is in
 * `reading_now`, under the device's id as `source`; the watch makes alerts of it.
 *
 * The community is a password in all but name: it is sealed (`community_sealed`, bound to the
 * organisation and the device) and leaves the cloud only in the box's manifest.
 */
export const device = pgTable(
  "device",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    /** The driver's id. A driver that is gone leaves the device watched for answering only. */
    driver: text("driver").notNull(),
    /** Its IP address on the box's network; a name would need a name server the box may not have. */
    host: text("host").notNull(),
    port: integer("port").notNull().default(161),
    snmpVersion: snmpVersion("snmp_version").notNull().default("v2c"),
    communitySealed: text("community_sealed").notNull(),
    pollEveryS: integer("poll_every_s").notNull().default(30),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("device_org_id_key").on(t.orgId, t.id),
    // An archived device gives its name back.
    uniqueIndex("device_station_name_key")
      .on(t.orgId, t.stationId, t.nameKey)
      .where(sql`${t.archivedAt} is null`),
    foreignKey({
      name: "device_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    index("device_station_idx").on(t.orgId, t.stationId),
    check("device_name_key_filled", sql`${t.nameKey} <> ''`),
    check("device_driver_filled", sql`${t.driver} <> ''`),
    check("device_host_filled", sql`${t.host} <> ''`),
    check("device_port_range", sql`${t.port} between 1 and 65535`),
    check("device_poll_every_range", sql`${t.pollEveryS} between 5 and 3600`),
    check("device_community_sealed", sql`${t.communitySealed} <> ''`),
    ...tenantPolicies(),
  ],
);
