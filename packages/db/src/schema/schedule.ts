import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { createdAt, timestamptz } from "./columns.ts";
import { item } from "./library.ts";
import { org, station } from "./org.ts";
import { breakType, clock, feed, startKind } from "./programming.ts";

/**
 * The schedule: what a station plans to play, hour by hour, and what it did play. The generator
 * (packages/scheduler) fills hours from their clocks; people then change and lock entries.
 */

/** What happens at the end of the hour: the next hour cuts in on time, or the item on air plays out. */
export const HOUR_ENDS = ["cut", "overrun"] as const;
export type HourEnd = (typeof HOUR_ENDS)[number];
export const hourEnd = pgEnum("hour_end", HOUR_ENDS);

/** One hour on air at one station. Hours are keyed by their instant, so a day with 23 or 25 hours fits. */
export const scheduleHour = pgTable(
  "schedule_hour",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    startsAt: timestamptz("starts_at").notNull(),
    /** The date and hour in the station's own time, for people and for lists by day. */
    day: date("day", { mode: "string" }).notNull(),
    hour: smallint("hour").notNull(),
    /** The clock the hour was generated from; empty when the station had none for it. */
    clockId: text("clock_id"),
    /** The generator's seed: the same clock, library, history and seed give the same hour. */
    seed: bigint("seed", { mode: "number" }).notNull(),
    /** Goes up each time the hour is generated again. */
    revision: integer("revision").notNull().default(1),
    /** How far the item on air runs into this hour, and out of it into the next. */
    carryInMs: integer("carry_in_ms").notNull(),
    carryOutMs: integer("carry_out_ms").notNull(),
    endsWith: hourEnd("ends_with").notNull(),
    /** What the generator had to say about the hour (`Warning[]` of @tinbox/scheduler). */
    warnings: jsonb("warnings")
      .notNull()
      .default(sql`'[]'::jsonb`),
    generatedAt: timestamptz("generated_at").notNull(),
  },
  (t) => [
    unique("schedule_hour_org_id_key").on(t.orgId, t.id),
    unique("schedule_hour_station_starts_key").on(t.orgId, t.stationId, t.startsAt),
    foreignKey({
      name: "schedule_hour_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    foreignKey({
      name: "schedule_hour_clock_fk",
      columns: [t.orgId, t.stationId, t.clockId],
      foreignColumns: [clock.orgId, clock.stationId, clock.id],
    }),
    index("schedule_hour_station_day_idx").on(t.orgId, t.stationId, t.day),
    check("schedule_hour_hour_range", sql`${t.hour} between 0 and 23`),
    check("schedule_hour_on_the_hour", sql`extract(epoch from ${t.startsAt})::bigint % 900 = 0`),
    check("schedule_hour_carry_not_negative", sql`${t.carryInMs} >= 0 and ${t.carryOutMs} >= 0`),
    check("schedule_hour_warnings_is_array", sql`jsonb_typeof(${t.warnings}) = 'array'`),
    ...tenantPolicies(),
  ],
);

export const ENTRY_KINDS = ["item", "bulletin", "break"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const entryKind = pgEnum("entry_kind", ENTRY_KINDS);

/** How an entry came to be: picked for a category slot, named by the clock, or chosen by a person. */
export const ENTRY_ORIGINS = ["category", "fixed", "manual"] as const;
export type EntryOrigin = (typeof ENTRY_ORIGINS)[number];
export const entryOrigin = pgEnum("entry_origin", ENTRY_ORIGINS);

export const scheduleEntry = pgTable(
  "schedule_entry",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    hourId: text("hour_id").notNull(),
    /** From 0: the order in the hour. */
    position: integer("position").notNull(),
    /**
     * Index of the clock element the entry fills; what generating the hour again matches on.
     * Empty for an entry a person added to the hour: it fills no place of the clock.
     */
    element: integer("element"),
    kind: entryKind("kind").notNull(),
    origin: entryOrigin("origin").notNull(),
    itemId: text("item_id"),
    feedId: text("feed_id"),
    breakTypeId: text("break_type_id"),
    /** The categories the slot picks from, as they were when the hour was generated. */
    categoryIds: text("category_ids").array(),
    startKind: startKind("start_kind").notNull(),
    startOffsetMs: integer("start_offset_ms"),
    /** Planned start, in milliseconds into the hour. Empty for a reserve entry. */
    offsetMs: integer("offset_ms"),
    durationMs: integer("duration_ms").notNull(),
    /** Not expected to play: it plays only when the hour runs short. */
    reserve: boolean("reserve").notNull(),
    /** Generating the hour again keeps a locked entry's item. */
    locked: boolean("locked").notNull().default(false),
    /** Why this item (`Why` of @tinbox/scheduler); empty for what was not picked. */
    why: jsonb("why"),
  },
  (t) => [
    unique("schedule_entry_org_id_key").on(t.orgId, t.id),
    unique("schedule_entry_position_key").on(t.hourId, t.position),
    foreignKey({
      name: "schedule_entry_hour_fk",
      columns: [t.orgId, t.hourId],
      foreignColumns: [scheduleHour.orgId, scheduleHour.id],
    }).onDelete("cascade"),
    foreignKey({ name: "schedule_entry_item_fk", columns: [t.orgId, t.itemId], foreignColumns: [item.orgId, item.id] }),
    foreignKey({ name: "schedule_entry_feed_fk", columns: [t.orgId, t.feedId], foreignColumns: [feed.orgId, feed.id] }),
    foreignKey({
      name: "schedule_entry_break_type_fk",
      columns: [t.orgId, t.breakTypeId],
      foreignColumns: [breakType.orgId, breakType.id],
    }),
    index("schedule_entry_item_idx").on(t.orgId, t.itemId),
    check(
      "schedule_entry_kind_matches",
      sql`(${t.itemId} is not null) = (${t.kind} = 'item')
        and (${t.feedId} is not null) = (${t.kind} = 'bulletin')
        and (${t.breakTypeId} is not null) = (${t.kind} = 'break')`,
    ),
    check("schedule_entry_reserve_has_no_time", sql`${t.reserve} = (${t.offsetMs} is null)`),
    check("schedule_entry_times_not_negative", sql`${t.offsetMs} >= 0 and ${t.durationMs} >= 0 and ${t.position} >= 0`),
    check("schedule_entry_start_whole", sql`(${t.startOffsetMs} is null) = (${t.startKind} = 'follow')`),
    check("schedule_entry_why_is_object", sql`${t.why} is null or jsonb_typeof(${t.why}) = 'object'`),
    ...tenantPolicies(),
  ],
);

/**
 * Which part of the plan a play was, as its box told it (`AirPart` of @tinbox/contract): the
 * clip of an entry; a bulletin slot's intro, its bulletin (good, or stale), its outro or what
 * played instead; `filler` is a clip of the emergency list.
 */
export const PLAY_PARTS = ["clip", "intro", "bulletin", "stale_bulletin", "outro", "fallback", "filler"] as const;
export type PlayPart = (typeof PLAY_PARTS)[number];
export const playPart = pgEnum("play_part", PLAY_PARTS);

/** How a play left the air (`AirEnding` of @tinbox/contract): at its own end, cut, or its file broke. */
export const PLAY_ENDINGS = ["complete", "trimmed", "failed"] as const;
export type PlayEnding = (typeof PLAY_ENDINGS)[number];
export const playEnding = pgEnum("play_ending", PLAY_ENDINGS);

/**
 * What went on air, one row per play: the station's history. Boxes report it; an importer brings
 * the years before Tinbox. Rotation, rights reports and proof of play all read this. A play is
 * of a library item or of a feed's bulletin, never of both.
 */
export const play = pgTable(
  "play",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** Empty for a bulletin, and when what played is not in the library (any more). */
    itemId: text("item_id"),
    /** The feed whose bulletin it was; empty for everything else. */
    feedId: text("feed_id"),
    /** What the box said of it; both empty for a play an importer brought. */
    part: playPart("part"),
    ending: playEnding("ending"),
    /**
     * The entry of the day log it was a clip of, as the box named it: a schedule entry's id, or
     * `<entry>:<part>` for a clip of a break. Empty for the emergency list, and for a play an
     * importer brought. No foreign key: the plan may change, what aired stays.
     */
    entryId: text("entry_id"),
    startedAt: timestamptz("started_at").notNull(),
    endedAt: timestamptz("ended_at"),
    /** Who reported it: `box`, or the system an importer read, such as `caliope`. */
    source: text("source").notNull(),
    /** The play's id at the source, so that bringing it in twice makes one row. */
    sourceRef: text("source_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("play_source_ref_key").on(t.orgId, t.stationId, t.source, t.sourceRef),
    foreignKey({
      name: "play_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    foreignKey({ name: "play_item_fk", columns: [t.orgId, t.itemId], foreignColumns: [item.orgId, item.id] }),
    foreignKey({
      name: "play_feed_fk",
      columns: [t.orgId, t.stationId, t.feedId],
      foreignColumns: [feed.orgId, feed.stationId, feed.id],
    }),
    index("play_station_item_idx").on(t.orgId, t.stationId, t.itemId, t.startedAt),
    index("play_station_started_idx").on(t.orgId, t.stationId, t.startedAt),
    // What the station's own box logged, without the years an importer brought before it.
    index("play_station_box_idx")
      .on(t.orgId, t.stationId, t.startedAt)
      .where(sql`${t.source} = 'box'`),
    check("play_ends_after_start", sql`${t.endedAt} >= ${t.startedAt}`),
    check("play_source_filled", sql`${t.source} <> ''`),
    check("play_item_or_feed", sql`${t.itemId} is null or ${t.feedId} is null`),
    check("play_entry_only_with_part", sql`${t.entryId} is null or (${t.part} is not null and ${t.entryId} <> '')`),
    check(
      "play_bulletin_has_feed",
      sql`(${t.feedId} is not null) = coalesce(${t.part} in ('bulletin', 'stale_bulletin'), false)`,
    ),
    ...tenantPolicies(),
  ],
);
