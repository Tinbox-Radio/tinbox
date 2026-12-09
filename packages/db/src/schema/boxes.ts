import { sql } from "drizzle-orm";
import {
  bigint,
  check,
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
    check("box_name_filled", sql`btrim(${t.name}) <> ''`),
    check("box_code_with_expiry", sql`(${t.enrolCodeHash} is null) = (${t.enrolCodeExpiresAt} is null)`),
    check("box_enrolled_with_key", sql`(${t.enrolledAt} is null) = (${t.publicKey} is null)`),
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
    /** The entry's kind: `as_run`, `reading` or `alarm`. */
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
    check("box_entry_seq_positive", sql`${t.seq} >= 1`),
    check("box_entry_outbox_filled", sql`${t.outboxId} <> ''`),
    check("box_entry_kind_filled", sql`${t.kind} <> ''`),
    check("box_entry_body_is_object", sql`jsonb_typeof(${t.body}) = 'object'`),
    ...tenantPolicies(),
  ],
);
