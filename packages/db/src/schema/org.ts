import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { currentOrg, orgIdColumn, tenantPolicies } from "../tenancy.ts";

const createdAt = () => timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

/**
 * An organisation is the paying account. It holds one or more stations; the library, ads and
 * reports belong to the organisation so a group can share them.
 */
export const org = pgTable(
  "org",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** Lower-case name for URLs, unique across Tinbox. */
    slug: text("slug").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("org_slug_key").on(t.slug),
    check("org_slug_format", sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    // An organisation sees its own row and no other.
    ...tenantPolicies(sql`id = ${currentOrg}`),
  ],
);

/** A station: one programme with its own clocks, schedule, boxes and devices. */
export const station = pgTable(
  "station",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /** IANA time zone of the broadcast day, such as Europe/Brussels. */
    timezone: text("timezone").notNull(),
    createdAt: createdAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    // Target of the composite foreign keys that keep a row and its station in one organisation.
    unique("station_org_id_key").on(t.orgId, t.id),
    uniqueIndex("station_org_slug_key").on(t.orgId, t.slug),
    check("station_slug_format", sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    ...tenantPolicies(),
  ],
);
