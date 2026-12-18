import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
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
import { org, station } from "./org.ts";

/**
 * Boxes: the playout machines at a station, and what they report.
 */

/**
 * What a box is for. The `on_air` box is the one listeners hear: what it reports as played is
 * what the station aired. A `standby` box holds the same days and plays along, on a bench or
 * ready to take over; its plays are kept but count for nothing.
 */
export const BOX_ROLES = ["on_air", "standby"] as const;
export type BoxRole = (typeof BOX_ROLES)[number];
export const boxRole = pgEnum("box_role", BOX_ROLES);

/**
 * One playout box of a station. A person makes it and gets a code (only its hash is kept); the
 * box enrols with the code and its own public key, and from then on signs in with that key.
 * Revoking keeps the row, because what the box reported stays.
 */
export const box = pgTable(
  "box",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    role: boxRole("role").notNull(),
    /** Ed25519, 32 bytes in base64url. Empty until the box has enrolled. */
    publicKey: text("public_key"),
    /** SHA-256 (hex) of the code that enrols this box; empty when no code is out. */
    enrolCodeHash: text("enrol_code_hash"),
    enrolCodeExpiresAt: timestamptz("enrol_code_expires_at"),
    enrolledAt: timestamptz("enrolled_at"),
    revokedAt: timestamptz("revoked_at"),
    /** The last time the box asked for anything with a good token. */
    lastSeenAt: timestamptz("last_seen_at"),
    /** What the box said it runs when it last signed in. */
    agentVersion: text("agent_version"),
    /** Which system the box said it started when it last signed in; null when it named none. */
    systemVersion: text("system_version"),
    /**
     * How far the box's clock was ahead of the cloud's (behind when negative) the last time it
     * sent a report, in milliseconds: the report's own time against the moment it arrived, so a
     * slow line shows as a little behind.
     */
    clockOffsetMs: bigint("clock_offset_ms", { mode: "number" }),
    clockCheckedAt: timestamptz("clock_checked_at"),
    /**
     * The last time the box told of a sound card on USB (a `usb_sound_cards` reading of one or
     * more), by the box's clock and never later than the moment it arrived. Empty for a box
     * that never has since it enrolled: only a box that had a card can have lost one.
     */
    soundCardSeenAt: timestamptz("sound_card_seen_at"),
    /**
     * When a person asked this box to take the newest system now. It covers the systems released
     * before that moment; one released later waits for its own moment.
     */
    updateAskedAt: timestamptz("update_asked_at"),
    /**
     * Until when someone listens to what this box plays (`live_part`), by the cloud's clock. A
     * listener keeps moving it on; the box sends its sound only while it lies ahead.
     */
    listenUntil: timestamptz("listen_until"),
    /**
     * The WireGuard public key of the box's tunnel to the gate, as the box last sent it; empty
     * for a box that never did. No two boxes hold the same one: a machine made another box
     * takes its key along, and the box it was loses it.
     */
    tunnelKey: text("tunnel_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("box_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "box_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    // A code is looked up before anyone knows whose it is, so no two boxes anywhere share one.
    uniqueIndex("box_enrol_code_key")
      .on(t.enrolCodeHash)
      .where(sql`${t.enrolCodeHash} is not null`),
    uniqueIndex("box_one_on_air_key")
      .on(t.orgId, t.stationId)
      .where(sql`${t.role} = 'on_air' and ${t.revokedAt} is null`),
    index("box_station_idx").on(t.orgId, t.stationId),
    uniqueIndex("box_tunnel_key_key")
      .on(t.tunnelKey)
      .where(sql`${t.tunnelKey} is not null`),
    check("box_tunnel_key_form", sql`${t.tunnelKey} ~ '^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$'`),
    check("box_name_filled", sql`btrim(${t.name}) <> ''`),
    check("box_code_with_expiry", sql`(${t.enrolCodeHash} is null) = (${t.enrolCodeExpiresAt} is null)`),
    check("box_enrolled_with_key", sql`(${t.enrolledAt} is null) = (${t.publicKey} is null)`),
    check("box_clock_with_time", sql`(${t.clockOffsetMs} is null) = (${t.clockCheckedAt} is null)`),
    ...tenantPolicies(),
  ],
);

/**
 * Everything a box reported, as it came: one row per outbox entry, keyed on the box, its outbox
 * and the entry's sequence number, so an entry sent twice is kept once. A box draws a new outbox
 * id when it starts counting again (a new disk), so its numbers never meet the old ones. `body`
 * is the contract's `OutboxEntry`. What aired on the on-air box is also written to `play`.
 */
export const boxEntry = pgTable(
  "box_entry",
  {
    orgId: orgIdColumn().references(() => org.id),
    boxId: text("box_id").notNull(),
    outboxId: text("outbox_id").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    /** The entry's kind: `as_run`, `on_air`, `reading` or `alarm`. */
    kind: text("kind").notNull(),
    /** When it happened, by the box's clock. */
    at: timestamptz("at").notNull(),
    body: jsonb("body").notNull(),
    receivedAt: timestamptz("received_at").notNull(),
  },
  (t) => [
    primaryKey({ name: "box_entry_pkey", columns: [t.orgId, t.boxId, t.outboxId, t.seq] }),
    foreignKey({
      name: "box_entry_box_fk",
      columns: [t.orgId, t.boxId],
      foreignColumns: [box.orgId, box.id],
    }),
    index("box_entry_kind_at_idx").on(t.orgId, t.boxId, t.kind, t.at),
    // What is older than it is kept goes, across every organisation at once.
    index("box_entry_received_idx").on(t.receivedAt),
    check("box_entry_seq_positive", sql`${t.seq} >= 1`),
    check("box_entry_outbox_filled", sql`${t.outboxId} <> ''`),
    check("box_entry_kind_filled", sql`${t.kind} <> ''`),
    check("box_entry_body_is_object", sql`jsonb_typeof(${t.body}) = 'object'`),
    ...tenantPolicies(),
  ],
);

/**
 * How things stand at a box: the newest reading of everything it measures, one row per source
 * and metric. `box_entry` has every reading as it came; this is what the watch and the screens
 * read. Only readings Tinbox knows the name of get a row, so a box cannot fill the table.
 */
export const readingNow = pgTable(
  "reading_now",
  {
    orgId: orgIdColumn().references(() => org.id),
    boxId: text("box_id").notNull(),
    /** `box` for the box itself, else a device's id. */
    source: text("source").notNull(),
    metric: text("metric").notNull(),
    value: doublePrecision("value").notNull(),
    /** When it was measured, by the box's clock. */
    at: timestamptz("at").notNull(),
    receivedAt: timestamptz("received_at").notNull(),
  },
  (t) => [
    primaryKey({ name: "reading_now_pkey", columns: [t.orgId, t.boxId, t.source, t.metric] }),
    foreignKey({
      name: "reading_now_box_fk",
      columns: [t.orgId, t.boxId],
      foreignColumns: [box.orgId, box.id],
    }),
    check("reading_now_source_filled", sql`${t.source} <> ''`),
    check("reading_now_metric_filled", sql`${t.metric} <> ''`),
    ...tenantPolicies(),
  ],
);

/** Bytes as they are, in a `bytea`. */
const bytes = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
});

/**
 * What a box plays, as it sends it while someone listens: a part of an MP3 stream, half a second
 * or so long, in the order it came (`id`). Only the last minute is kept: a listener is handed the
 * newest parts and then each that follows, and a part that is older than that is gone.
 */
export const livePart = pgTable(
  "live_part",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: orgIdColumn().references(() => org.id),
    boxId: text("box_id").notNull(),
    /** When it came in, by the cloud's clock. */
    receivedAt: timestamptz("received_at").notNull(),
    /** When its sound played, by the box's clock, as the box said; null when it did not say. */
    playedAt: timestamptz("played_at"),
    sound: bytes("sound").notNull(),
  },
  (t) => [
    foreignKey({
      name: "live_part_box_fk",
      columns: [t.orgId, t.boxId],
      foreignColumns: [box.orgId, box.id],
    }).onDelete("cascade"),
    index("live_part_box_idx").on(t.orgId, t.boxId, t.id),
    index("live_part_received_idx").on(t.receivedAt),
    check("live_part_sound_filled", sql`octet_length(${t.sound}) > 0`),
    ...tenantPolicies(),
  ],
);
