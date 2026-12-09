import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { createdAt, timestamptz, updatedAt } from "./columns.ts";
import { category, item } from "./library.ts";
import { org, station } from "./org.ts";

/**
 * Programming belongs to a station: what each hour sounds like (clocks), which clock plays when
 * (day templates, the week, special days) and the rules a pick must keep. Every table carries the
 * station in its keys, so a clock can only use the feeds and break types of its own station.
 */

/** What a bulletin is, for people and for reports. */
export const FEED_KINDS = ["news", "weather", "other"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
export const feedKind = pgEnum("feed_kind", FEED_KINDS);

/** Where a bulletin comes from: people send it, or Tinbox reads an address itself. */
export const FEED_SOURCE_KINDS = ["upload", "http", "ftp"] as const;
export type FeedSourceKind = (typeof FEED_SOURCE_KINDS)[number];

/**
 * When a bulletin is still good to air. `any`: whatever arrived last. `max_age`: it arrived at
 * most `max_age_min` minutes before it airs. `same_day`: it arrived on the day it airs.
 */
export const FEED_FRESH_RULES = ["any", "max_age", "same_day"] as const;
export type FeedFreshRule = (typeof FEED_FRESH_RULES)[number];
export const feedFreshRule = pgEnum("feed_fresh_rule", FEED_FRESH_RULES);

/**
 * What its slot plays when no bulletin is good to air. `skip`: nothing, the music goes on.
 * `item`: one item of the library. `stale`: the newest bulletin there is, however old.
 */
export const FEED_FALLBACKS = ["skip", "item", "stale"] as const;
export type FeedFallback = (typeof FEED_FALLBACKS)[number];
export const feedFallback = pgEnum("feed_fallback", FEED_FALLBACKS);

/**
 * What the last look at a feed's source found. `new`: another bulletin than before. `unchanged`:
 * the one Tinbox has. `failed`: the source could not be read. `refused`: it gave something that
 * is no bulletin (no audio, or silence).
 */
export const FEED_CHECK_OUTCOMES = ["new", "unchanged", "failed", "refused"] as const;
export type FeedCheckOutcome = (typeof FEED_CHECK_OUTCOMES)[number];
export const feedCheckOutcome = pgEnum("feed_check_outcome", FEED_CHECK_OUTCOMES);

/**
 * Audio that arrives from outside and is replaced again and again: the news, the weather. A clock
 * plays "the newest of this feed"; each arrival is a `feed_edition`.
 */
export const feed = pgTable(
  "feed",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    kind: feedKind("kind").notNull(),
    /** How long a bulletin usually is: what the schedule plans with. */
    expectedMs: integer("expected_ms").notNull(),
    /** Played before and after the bulletin, and only when the bulletin itself plays. */
    introItemId: text("intro_item_id"),
    outroItemId: text("outro_item_id"),
    /** Where an old system read the bulletin from, kept for setting up ingest. */
    sourcePath: text("source_path"),
    /**
     * How the bulletin arrives (`FeedSource` of @tinbox/bulletins): `{ kind: "upload" }`, or an
     * address Tinbox reads every `check_every_min` minutes. Never holds a password.
     */
    source: jsonb("source")
      .notNull()
      .default(sql`'{"kind":"upload"}'::jsonb`),
    /** The source's password, sealed with the service's key; only the feed checker opens it. */
    sourceSecret: text("source_secret"),
    checkEveryMin: integer("check_every_min").notNull().default(5),
    freshRule: feedFreshRule("fresh_rule").notNull().default("any"),
    maxAgeMin: integer("max_age_min"),
    /** The deadline: this long before it airs, a good bulletin must be in, or someone is told. */
    leadMin: integer("lead_min").notNull().default(15),
    fallback: feedFallback("fallback").notNull().default("skip"),
    fallbackItemId: text("fallback_item_id"),
    /** What the last look at the source found. The checker writes these; nobody edits them. */
    checkedAt: timestamptz("checked_at"),
    checkOutcome: feedCheckOutcome("check_outcome"),
    /** For people: why the last look failed or what was refused. */
    checkError: text("check_error"),
    failuresInRow: integer("failures_in_row").notNull().default(0),
    failingSince: timestamptz("failing_since"),
    /** When to look next; empty for a feed that has never been looked at. */
    nextCheckAt: timestamptz("next_check_at"),
    /** What the source said about its file last time (size, date, tag), to ask only for changes. */
    sourceState: jsonb("source_state"),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("feed_org_id_key").on(t.orgId, t.id),
    unique("feed_station_id_key").on(t.orgId, t.stationId, t.id),
    unique("feed_station_name_key").on(t.orgId, t.stationId, t.nameKey),
    foreignKey({
      name: "feed_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    foreignKey({
      name: "feed_intro_item_fk",
      columns: [t.orgId, t.introItemId],
      foreignColumns: [item.orgId, item.id],
    }),
    foreignKey({
      name: "feed_outro_item_fk",
      columns: [t.orgId, t.outroItemId],
      foreignColumns: [item.orgId, item.id],
    }),
    foreignKey({
      name: "feed_fallback_item_fk",
      columns: [t.orgId, t.fallbackItemId],
      foreignColumns: [item.orgId, item.id],
    }),
    check("feed_name_key_filled", sql`${t.nameKey} <> ''`),
    check("feed_expected_range", sql`${t.expectedMs} between 0 and 3600000`),
    check(
      "feed_source_kind_known",
      sql`jsonb_typeof(${t.source}) = 'object' and ${t.source}->>'kind' in ('upload', 'http', 'ftp')`,
    ),
    check("feed_secret_needs_source", sql`${t.sourceSecret} is null or ${t.source}->>'kind' <> 'upload'`),
    check("feed_check_every_range", sql`${t.checkEveryMin} between 1 and 1440`),
    check("feed_max_age_matches", sql`(${t.freshRule} = 'max_age') = (${t.maxAgeMin} is not null)`),
    check("feed_max_age_range", sql`${t.maxAgeMin} between 1 and 10080`),
    check("feed_lead_range", sql`${t.leadMin} between 0 and 1440`),
    check("feed_fallback_matches", sql`(${t.fallback} = 'item') = (${t.fallbackItemId} is not null)`),
    check("feed_failures_not_negative", sql`${t.failuresInRow} >= 0`),
    check("feed_source_state_is_object", sql`${t.sourceState} is null or jsonb_typeof(${t.sourceState}) = 'object'`),
    ...tenantPolicies(),
  ],
);

/** The file formats Tinbox reads another ad planner's day from. */
export const AD_SOURCE_FORMATS = ["onair_spots"] as const;
export type AdSourceFormat = (typeof AD_SOURCE_FORMATS)[number];
export const adSourceFormat = pgEnum("ad_source_format", AD_SOURCE_FORMATS);

/**
 * Ads booked outside Tinbox: another planner, a network or a sales house that sends a file per
 * day. A break type fed by a source takes its spots from that file and from nowhere else.
 */
export const adSource = pgTable(
  "ad_source",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    format: adSourceFormat("format").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("ad_source_station_id_key").on(t.orgId, t.stationId, t.id),
    unique("ad_source_station_name_key").on(t.orgId, t.stationId, t.nameKey),
    foreignKey({
      name: "ad_source_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    check("ad_source_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

/** The places in a break a campaign's rule can ask for. */
export const BREAK_POSITIONS = ["first", "second", "last"] as const;
export type BreakPosition = (typeof BREAK_POSITIONS)[number];

/**
 * A kind of advertising break the station names itself, such as "After the news". Tinbox has none
 * built in. Clocks place breaks of a type; campaigns and price lists name the type, so moving a
 * break in a clock never touches a campaign.
 */
export const breakType = pgTable(
  "break_type",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    /**
     * How long a break of this type usually is. The schedule plans with it only while the day's
     * file of an ad source has not arrived; otherwise a break is as long as its spots.
     */
    expectedMs: integer("expected_ms").notNull(),
    /** The most a break may hold; empty for no limit. */
    maxSpots: integer("max_spots"),
    maxMs: integer("max_ms"),
    /** The jingles that open and close the break. */
    openItemId: text("open_item_id"),
    closeItemId: text("close_item_id"),
    /** The positions a campaign's rule may ask for in a break of this type. */
    positions: text("positions")
      .array()
      .$type<BreakPosition[]>()
      .notNull()
      .default(sql`'{first,second,last}'::text[]`),
    /** Where its spots come from: an ad source's daily file, or Tinbox's own campaigns when empty. */
    adSourceId: text("ad_source_id"),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("break_type_org_id_key").on(t.orgId, t.id),
    unique("break_type_station_id_key").on(t.orgId, t.stationId, t.id),
    // Target of ad_source_break's key, which proves a mapped break type is fed by that source.
    unique("break_type_source_id_key").on(t.orgId, t.stationId, t.adSourceId, t.id),
    foreignKey({
      name: "break_type_ad_source_fk",
      columns: [t.orgId, t.stationId, t.adSourceId],
      foreignColumns: [adSource.orgId, adSource.stationId, adSource.id],
    }),
    check("break_type_positions_known", sql`${t.positions} <@ '{first,second,last}'::text[]`),
    unique("break_type_station_name_key").on(t.orgId, t.stationId, t.nameKey),
    foreignKey({
      name: "break_type_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    foreignKey({
      name: "break_type_open_item_fk",
      columns: [t.orgId, t.openItemId],
      foreignColumns: [item.orgId, item.id],
    }),
    foreignKey({
      name: "break_type_close_item_fk",
      columns: [t.orgId, t.closeItemId],
      foreignColumns: [item.orgId, item.id],
    }),
    check("break_type_name_key_filled", sql`${t.nameKey} <> ''`),
    check("break_type_expected_range", sql`${t.expectedMs} between 0 and 3600000`),
    check("break_type_limits_positive", sql`${t.maxSpots} > 0 and ${t.maxMs} > 0`),
    ...tenantPolicies(),
  ],
);

/** What one hour sounds like: an ordered list of elements. */
export const clock = pgTable(
  "clock",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("clock_org_id_key").on(t.orgId, t.id),
    unique("clock_station_id_key").on(t.orgId, t.stationId, t.id),
    unique("clock_station_name_key").on(t.orgId, t.stationId, t.nameKey),
    foreignKey({
      name: "clock_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    check("clock_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

/**
 * `category`: a pick from one or more categories. `item`: always this item, such as the time
 * signal. `bulletin`: the newest audio of a feed. `break`: an advertising break of a type.
 */
export const ELEMENT_KINDS = ["category", "item", "bulletin", "break"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];
export const elementKind = pgEnum("element_kind", ELEMENT_KINDS);

/**
 * When an element starts. `follow`: after the one before it. `fixed`: at its offset, to the
 * second, cutting what is on air. `soft`: when the item on air at its offset ends.
 */
export const START_KINDS = ["follow", "fixed", "soft"] as const;
export type StartKind = (typeof START_KINDS)[number];
export const startKind = pgEnum("start_kind", START_KINDS);

export const clockElement = pgTable(
  "clock_element",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    clockId: text("clock_id").notNull(),
    /** From 0: the order in the hour. */
    position: integer("position").notNull(),
    kind: elementKind("kind").notNull(),
    itemId: text("item_id"),
    feedId: text("feed_id"),
    breakTypeId: text("break_type_id"),
    startKind: startKind("start_kind").notNull().default("follow"),
    /** Milliseconds into the hour, for a fixed or soft start. */
    startOffsetMs: integer("start_offset_ms"),
  },
  (t) => [
    unique("clock_element_org_id_key").on(t.orgId, t.id),
    unique("clock_element_position_key").on(t.clockId, t.position),
    foreignKey({
      name: "clock_element_clock_fk",
      columns: [t.orgId, t.stationId, t.clockId],
      foreignColumns: [clock.orgId, clock.stationId, clock.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "clock_element_item_fk",
      columns: [t.orgId, t.itemId],
      foreignColumns: [item.orgId, item.id],
    }),
    foreignKey({
      name: "clock_element_feed_fk",
      columns: [t.orgId, t.stationId, t.feedId],
      foreignColumns: [feed.orgId, feed.stationId, feed.id],
    }),
    foreignKey({
      name: "clock_element_break_type_fk",
      columns: [t.orgId, t.stationId, t.breakTypeId],
      foreignColumns: [breakType.orgId, breakType.stationId, breakType.id],
    }),
    check("clock_element_position_not_negative", sql`${t.position} >= 0`),
    // Exactly what its kind needs, and nothing else.
    check(
      "clock_element_kind_matches",
      sql`(${t.itemId} is not null) = (${t.kind} = 'item')
        and (${t.feedId} is not null) = (${t.kind} = 'bulletin')
        and (${t.breakTypeId} is not null) = (${t.kind} = 'break')`,
    ),
    check("clock_element_start_whole", sql`(${t.startOffsetMs} is null) = (${t.startKind} = 'follow')`),
    check("clock_element_start_in_hour", sql`${t.startOffsetMs} between 0 and 3599999`),
    ...tenantPolicies(),
  ],
);

/** The categories a `category` element picks from: each one with everything below it. */
export const clockElementCategory = pgTable(
  "clock_element_category",
  {
    orgId: orgIdColumn().references(() => org.id),
    elementId: text("element_id").notNull(),
    categoryId: text("category_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.elementId, t.categoryId] }),
    foreignKey({
      name: "clock_element_category_element_fk",
      columns: [t.orgId, t.elementId],
      foreignColumns: [clockElement.orgId, clockElement.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "clock_element_category_category_fk",
      columns: [t.orgId, t.categoryId],
      foreignColumns: [category.orgId, category.id],
    }),
    index("clock_element_category_category_idx").on(t.orgId, t.categoryId),
    ...tenantPolicies(),
  ],
);

/** A kind of day, such as Weekday or Sunday: which clock plays in each hour. */
export const dayTemplate = pgTable(
  "day_template",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("day_template_station_id_key").on(t.orgId, t.stationId, t.id),
    unique("day_template_station_name_key").on(t.orgId, t.stationId, t.nameKey),
    foreignKey({
      name: "day_template_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    check("day_template_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

/** The clock of one hour of a day template. An hour without a row has no clock. */
export const dayTemplateHour = pgTable(
  "day_template_hour",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    templateId: text("template_id").notNull(),
    /** 0 to 23, in the station's own time. */
    hour: smallint("hour").notNull(),
    clockId: text("clock_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.templateId, t.hour] }),
    foreignKey({
      name: "day_template_hour_template_fk",
      columns: [t.orgId, t.stationId, t.templateId],
      foreignColumns: [dayTemplate.orgId, dayTemplate.stationId, dayTemplate.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "day_template_hour_clock_fk",
      columns: [t.orgId, t.stationId, t.clockId],
      foreignColumns: [clock.orgId, clock.stationId, clock.id],
    }),
    index("day_template_hour_clock_idx").on(t.orgId, t.clockId),
    check("day_template_hour_range", sql`${t.hour} between 0 and 23`),
    ...tenantPolicies(),
  ],
);

/** The station's normal week: the day template of each weekday. */
export const weekDay = pgTable(
  "week_day",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** 1 is Monday, 7 is Sunday. */
    weekday: smallint("weekday").notNull(),
    templateId: text("template_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.stationId, t.weekday] }),
    foreignKey({
      name: "week_day_template_fk",
      columns: [t.orgId, t.stationId, t.templateId],
      foreignColumns: [dayTemplate.orgId, dayTemplate.stationId, dayTemplate.id],
    }),
    check("week_day_range", sql`${t.weekday} between 1 and 7`),
    ...tenantPolicies(),
  ],
);

/** A date that does not follow the normal week, such as Christmas Day. */
export const specialDay = pgTable(
  "special_day",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** The date in the station's own time, as YYYY-MM-DD. */
    day: date("day", { mode: "string" }).notNull(),
    templateId: text("template_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.stationId, t.day] }),
    foreignKey({
      name: "special_day_template_fk",
      columns: [t.orgId, t.stationId, t.templateId],
      foreignColumns: [dayTemplate.orgId, dayTemplate.stationId, dayTemplate.id],
    }),
    ...tenantPolicies(),
  ],
);

/** The rules of a station that has set none. */
export const DEFAULT_SCHEDULING_RULES = {
  artistSeparationMin: 60,
  titleSeparationMin: 120,
  rotationSpreadPct: 10,
  enforceDayParts: true,
} as const;

/** The rules every pick at a station keeps. A station without a row uses the defaults. */
export const schedulingRules = pgTable(
  "scheduling_rules",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").primaryKey(),
    /** Minutes between two songs that share an artist; 0 for no rule. */
    artistSeparationMin: integer("artist_separation_min").notNull(),
    /** Minutes between two songs with the same title; 0 for no rule. */
    titleSeparationMin: integer("title_separation_min").notNull(),
    /** 0: always the longest-rested item. 10: at random among the longest-rested tenth. */
    rotationSpreadPct: smallint("rotation_spread_pct").notNull(),
    /** Whether an item's day part holds it back. */
    enforceDayParts: boolean("enforce_day_parts").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: "scheduling_rules_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    check(
      "scheduling_rules_separation_range",
      sql`${t.artistSeparationMin} between 0 and 10080 and ${t.titleSeparationMin} between 0 and 10080`,
    ),
    check("scheduling_rules_spread_range", sql`${t.rotationSpreadPct} between 0 and 50`),
    ...tenantPolicies(),
  ],
);
