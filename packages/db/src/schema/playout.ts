import { sql } from "drizzle-orm";
import {
  check,
  date,
  doublePrecision,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { timestamptz, updatedAt } from "./columns.ts";
import { category } from "./library.ts";
import { org, station } from "./org.ts";

/**
 * Playout: what a station's boxes are given to play. The schedule, the breaks and the feeds say
 * what is planned; these tables hold how it should sound (`station_playout`) and the day logs as
 * the boxes get them (`day_log`).
 */

/**
 * How a station sounds on its boxes. A station without a row plays with the defaults
 * (`DEFAULT_PLAYOUT` in the API's playout service), so nobody has to set anything up.
 */
export const stationPlayout = pgTable(
  "station_playout",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** The loudness every item is brought to, in LUFS (EBU R 128). */
    loudnessLufs: doublePrecision("loudness_lufs").notNull(),
    /** No item's true peak ends above this after its gain, in dBTP. */
    peakCeilingDbtp: doublePrecision("peak_ceiling_dbtp").notNull(),
    /**
     * The emergency list is drawn from this category and everything below it; empty means from
     * every song of the library.
     */
    emergencyCategoryId: text("emergency_category_id"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: "station_playout_pkey", columns: [t.orgId, t.stationId] }),
    foreignKey({
      name: "station_playout_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "station_playout_category_fk",
      columns: [t.orgId, t.emergencyCategoryId],
      foreignColumns: [category.orgId, category.id],
    }),
    check("station_playout_loudness_range", sql`${t.loudnessLufs} between -40 and -5`),
    check("station_playout_ceiling_range", sql`${t.peakCeilingDbtp} between -20 and 0`),
    ...tenantPolicies(),
  ],
);

/**
 * One station's day as its boxes play it: the contract's `DayLog`, built from the schedule. A
 * row is written again only when the day's content changes, and its version then goes up by
 * one: a box that holds this version of the day holds this content.
 */
export const dayLog = pgTable(
  "day_log",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** The station's day, in its own time zone. */
    day: date("day", { mode: "string" }).notNull(),
    version: integer("version").notNull(),
    /** SHA-256 of the log without its version, in one spelling (`stableJson`). */
    contentHash: text("content_hash").notNull(),
    /** The `DayLog` as a box gets it, version included. */
    log: jsonb("log").notNull(),
    /** Every file the log names: `{ sha256, sizeBytes }[]`. */
    files: jsonb("files").notNull(),
    /** What was planned and is not in the log, and why (`Problem[]` of @tinbox/playout). */
    problems: jsonb("problems").notNull(),
    /** When this version was made. */
    builtAt: timestamptz("built_at").notNull(),
  },
  (t) => [
    primaryKey({ name: "day_log_pkey", columns: [t.orgId, t.stationId, t.day] }),
    foreignKey({
      name: "day_log_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }).onDelete("cascade"),
    check("day_log_version_positive", sql`${t.version} >= 1`),
    check("day_log_hash_format", sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check("day_log_log_is_object", sql`jsonb_typeof(${t.log}) = 'object'`),
    check(
      "day_log_lists_are_arrays",
      sql`jsonb_typeof(${t.files}) = 'array' and jsonb_typeof(${t.problems}) = 'array'`,
    ),
    ...tenantPolicies(),
  ],
);
