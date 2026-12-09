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
import { item } from "./library.ts";
import { org, station } from "./org.ts";
import { adSource, breakType } from "./programming.ts";

/**
 * Ads. Advertisers, their spots and their campaigns belong to the organisation, so the stations
 * of a group share them. What a campaign asks of a station (a rule) and where its spots end up
 * (a placement) belong to that station, and name its break types: never a minute of the hour.
 */

/** The station's own list of lines of business, such as Opticians: what sector separation matches on. */
export const sector = pgTable(
  "sector",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("sector_org_id_key").on(t.orgId, t.id),
    unique("sector_org_name_key").on(t.orgId, t.nameKey),
    check("sector_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

export const advertiser = pgTable(
  "advertiser",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    sectorId: text("sector_id"),
    /** The station's own number for the client, as on its invoices. */
    reference: text("reference"),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    vatNumber: text("vat_number"),
    /** Who at the station looks after the client. */
    accountManager: text("account_manager"),
    notes: text("notes"),
    /** An archived advertiser keeps its history and takes no new campaigns. */
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("advertiser_org_id_key").on(t.orgId, t.id),
    unique("advertiser_org_name_key").on(t.orgId, t.nameKey),
    foreignKey({
      name: "advertiser_sector_fk",
      columns: [t.orgId, t.sectorId],
      foreignColumns: [sector.orgId, sector.id],
    }),
    check("advertiser_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

/**
 * What makes a library item an advertiser's spot. The item holds the code, the length and the
 * audio; a new version of the spot is new audio on the same item, so its history stays.
 */
export const spot = pgTable(
  "spot",
  {
    orgId: orgIdColumn().references(() => org.id),
    itemId: text("item_id").primaryKey(),
    advertiserId: text("advertiser_id").notNull(),
    /** Who speaks it, for voice separation. */
    voice: text("voice"),
    /** `nameKey(voice)`: what voice separation matches on. */
    voiceKey: text("voice_key"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("spot_org_item_key").on(t.orgId, t.itemId),
    foreignKey({ name: "spot_item_fk", columns: [t.orgId, t.itemId], foreignColumns: [item.orgId, item.id] }).onDelete(
      "cascade",
    ),
    foreignKey({
      name: "spot_advertiser_fk",
      columns: [t.orgId, t.advertiserId],
      foreignColumns: [advertiser.orgId, advertiser.id],
    }),
    index("spot_advertiser_idx").on(t.orgId, t.advertiserId),
    check("spot_voice_whole", sql`(${t.voice} is null) = (${t.voiceKey} is null)`),
    ...tenantPolicies(),
  ],
);

/**
 * An advertiser's booking: spots that play between two dates. Whether it is planned, running or
 * finished follows from its dates and the day; only a cancellation is recorded.
 */
export const campaign = pgTable(
  "campaign",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    advertiserId: text("advertiser_id").notNull(),
    name: text("name").notNull(),
    /** The contract or order number. */
    reference: text("reference"),
    /** First and last day on air, in each station's own time. */
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    /** From then on nothing of it is planned; what aired stays in the reports. */
    cancelledAt: timestamptz("cancelled_at"),
    /** Which spots may not share a break with this campaign's: see `Separation` in @tinbox/ads. */
    separateAdvertiser: boolean("separate_advertiser").notNull().default(true),
    separateSector: boolean("separate_sector").notNull().default(true),
    separateVoice: boolean("separate_voice").notNull().default(false),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("campaign_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "campaign_advertiser_fk",
      columns: [t.orgId, t.advertiserId],
      foreignColumns: [advertiser.orgId, advertiser.id],
    }),
    index("campaign_advertiser_idx").on(t.orgId, t.advertiserId),
    index("campaign_dates_idx").on(t.orgId, t.endsOn, t.startsOn),
    check("campaign_name_filled", sql`${t.name} <> ''`),
    check("campaign_ends_after_start", sql`${t.endsOn} >= ${t.startsOn}`),
    ...tenantPolicies(),
  ],
);

/** A spot of a campaign and its share of the campaign's plays. */
export const campaignSpot = pgTable(
  "campaign_spot",
  {
    orgId: orgIdColumn().references(() => org.id),
    campaignId: text("campaign_id").notNull(),
    itemId: text("item_id").notNull(),
    /** Against the campaign's other spots: 2 plays twice as often as 1. */
    share: smallint("share").notNull().default(1),
    /** The days the spot runs within the campaign; empty for the campaign's own first or last day. */
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.itemId] }),
    foreignKey({
      name: "campaign_spot_campaign_fk",
      columns: [t.orgId, t.campaignId],
      foreignColumns: [campaign.orgId, campaign.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "campaign_spot_spot_fk",
      columns: [t.orgId, t.itemId],
      foreignColumns: [spot.orgId, spot.itemId],
    }),
    index("campaign_spot_item_idx").on(t.orgId, t.itemId),
    check("campaign_spot_share_range", sql`${t.share} between 1 and 100`),
    check("campaign_spot_ends_after_start", sql`${t.endsOn} >= ${t.startsOn}`),
    ...tenantPolicies(),
  ],
);

/** A place in a break a rule asks for, or none. */
export const RULE_POSITIONS = ["any", "first", "second", "last"] as const;
export type RulePosition = (typeof RULE_POSITIONS)[number];
export const rulePosition = pgEnum("rule_position", RULE_POSITIONS);

/** How a rule's plays fall over the day: see `Spread` in @tinbox/ads. */
export const RULE_SPREADS = ["even", "random", "every_hour"] as const;
export type RuleSpread = (typeof RULE_SPREADS)[number];
export const ruleSpread = pgEnum("rule_spread", RULE_SPREADS);

/** The weeks a rule runs in. `cycle`: one week of every so many, counted from the campaign's first week. */
export const RULE_WEEKS = ["all", "even", "odd", "cycle"] as const;
export type RuleWeeks = (typeof RULE_WEEKS)[number];
export const ruleWeeks = pgEnum("rule_weeks", RULE_WEEKS);

/**
 * What a campaign asks of one station: how often, in which hours of the week, in which break
 * types and where in the break. A campaign runs at every station it has a rule for.
 */
export const campaignRule = pgTable(
  "campaign_rule",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    campaignId: text("campaign_id").notNull(),
    stationId: text("station_id").notNull(),
    /** Plays per day, Monday first. Not used with `every_hour`, where the hours say how many. */
    playsPerDay: smallint("plays_per_day").array().notNull(),
    /** The hours of the week it may play in: 168 characters, `1` for allowed, Monday 00:00 first. */
    hours: text("hours").notNull(),
    position: rulePosition("position").notNull().default("any"),
    spread: ruleSpread("spread").notNull().default("even"),
    weeks: ruleWeeks("weeks").notNull().default("all"),
    /** For `cycle`: week `cycleWeek` (from 1) of every `cycleLength` weeks. */
    cycleLength: smallint("cycle_length"),
    cycleWeek: smallint("cycle_week"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("campaign_rule_org_id_key").on(t.orgId, t.id),
    unique("campaign_rule_station_id_key").on(t.orgId, t.stationId, t.id),
    foreignKey({
      name: "campaign_rule_campaign_fk",
      columns: [t.orgId, t.campaignId],
      foreignColumns: [campaign.orgId, campaign.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "campaign_rule_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    index("campaign_rule_campaign_idx").on(t.orgId, t.campaignId),
    index("campaign_rule_station_idx").on(t.orgId, t.stationId),
    check(
      "campaign_rule_plays_per_weekday",
      sql`array_length(${t.playsPerDay}, 1) = 7 and 0 <= all (${t.playsPerDay}) and 500 >= all (${t.playsPerDay})`,
    ),
    check("campaign_rule_hours_format", sql`${t.hours} ~ '^[01]{168}$'`),
    check(
      "campaign_rule_cycle_whole",
      sql`(${t.weeks} = 'cycle') = (${t.cycleLength} is not null) and (${t.weeks} = 'cycle') = (${t.cycleWeek} is not null)`,
    ),
    check(
      "campaign_rule_cycle_range",
      sql`${t.cycleLength} between 2 and 52 and ${t.cycleWeek} between 1 and ${t.cycleLength}`,
    ),
    ...tenantPolicies(),
  ],
);

/** The break types a rule may play in. A rule without rows plays in any break Tinbox plans. */
export const campaignRuleBreakType = pgTable(
  "campaign_rule_break_type",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    ruleId: text("rule_id").notNull(),
    breakTypeId: text("break_type_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ruleId, t.breakTypeId] }),
    foreignKey({
      name: "campaign_rule_break_type_rule_fk",
      columns: [t.orgId, t.stationId, t.ruleId],
      foreignColumns: [campaignRule.orgId, campaignRule.stationId, campaignRule.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "campaign_rule_break_type_type_fk",
      columns: [t.orgId, t.stationId, t.breakTypeId],
      foreignColumns: [breakType.orgId, breakType.stationId, breakType.id],
    }),
    index("campaign_rule_break_type_type_idx").on(t.orgId, t.breakTypeId),
    ...tenantPolicies(),
  ],
);

/**
 * Which of the station's breaks an ad source's own break name stands for: OnAir Spots names its
 * breaks by the minute, so "14" may be the hour's first Mid-hour break and "42" its second.
 */
export const adSourceBreak = pgTable(
  "ad_source_break",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    sourceId: text("source_id").notNull(),
    /** The source's name for the break. */
    key: text("key").notNull(),
    breakTypeId: text("break_type_id").notNull(),
    /** From 0: which break of that type in the hour, in the order of the clock. */
    ordinal: smallint("ordinal").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.key] }),
    // Two names of the source never land on the same break.
    unique("ad_source_break_target_key").on(t.sourceId, t.breakTypeId, t.ordinal),
    foreignKey({
      name: "ad_source_break_source_fk",
      columns: [t.orgId, t.stationId, t.sourceId],
      foreignColumns: [adSource.orgId, adSource.stationId, adSource.id],
    }).onDelete("cascade"),
    // Only a break type that this source feeds: one source per break type.
    foreignKey({
      name: "ad_source_break_type_fk",
      columns: [t.orgId, t.stationId, t.sourceId, t.breakTypeId],
      foreignColumns: [breakType.orgId, breakType.stationId, breakType.adSourceId, breakType.id],
    }),
    check("ad_source_break_key_filled", sql`${t.key} <> ''`),
    check("ad_source_break_ordinal_range", sql`${t.ordinal} between 0 and 59`),
    ...tenantPolicies(),
  ],
);

/** A day's file of an ad source, as it was last received: proof that the day's ads arrived. */
export const adSourceDay = pgTable(
  "ad_source_day",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    sourceId: text("source_id").notNull(),
    /** The date in the station's own time. */
    day: date("day", { mode: "string" }).notNull(),
    receivedAt: timestamptz("received_at").notNull(),
    /** Lower-case hex SHA-256 of the file: the same file again changes nothing. */
    sha256: text("sha256").notNull(),
    fileName: text("file_name"),
    breaks: integer("breaks").notNull(),
    spots: integer("spots").notNull(),
    /** What could not be placed (`FillProblem[]` of @tinbox/ads and the reader's own problems). */
    problems: jsonb("problems")
      .notNull()
      .default(sql`'[]'::jsonb`),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.day] }),
    foreignKey({
      name: "ad_source_day_source_fk",
      columns: [t.orgId, t.stationId, t.sourceId],
      foreignColumns: [adSource.orgId, adSource.stationId, adSource.id],
    }).onDelete("cascade"),
    index("ad_source_day_station_idx").on(t.orgId, t.stationId, t.day),
    check("ad_source_day_sha256_format", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("ad_source_day_counts_not_negative", sql`${t.breaks} >= 0 and ${t.spots} >= 0`),
    check("ad_source_day_problems_is_array", sql`jsonb_typeof(${t.problems}) = 'array'`),
    ...tenantPolicies(),
  ],
);

/** How a spot came to stand in a break: placed by the planner, by a person, or read from an ad source. */
export const PLACEMENT_ORIGINS = ["planner", "manual", "source"] as const;
export type PlacementOrigin = (typeof PLACEMENT_ORIGINS)[number];
export const placementOrigin = pgEnum("placement_origin", PLACEMENT_ORIGINS);

/**
 * A spot in a break. The break is named by its hour, its type and which break of that type in
 * the hour, so a break that moves within its clock keeps its spots. Placements are planned as far
 * ahead as campaigns run; the schedule reads them when it lays out an hour.
 */
export const adPlacement = pgTable(
  "ad_placement",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    /** The instant the break's hour starts, and its date in the station's own time. */
    hourStartsAt: timestamptz("hour_starts_at").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    breakTypeId: text("break_type_id").notNull(),
    /** From 0: which break of the type in the hour. */
    ordinal: smallint("ordinal").notNull(),
    /** From 0: the spot's place in the break. */
    position: smallint("position").notNull(),
    itemId: text("item_id").notNull(),
    origin: placementOrigin("origin").notNull(),
    /** The campaign it plays for; empty for a source's spot and for one placed without a campaign. */
    campaignId: text("campaign_id"),
    /** The rule that asked for it. No foreign key: a rule can be rewritten after the spot aired. */
    ruleId: text("rule_id"),
    sourceId: text("source_id"),
    /** Planning again leaves a locked spot where it is. */
    locked: boolean("locked").notNull().default(false),
    /**
     * For a campaign's play that a person moved to another hour: the hour the planner had it in.
     * The moved play is that hour's play, so the planner does not place another one there.
     */
    standsFor: timestamptz("stands_for"),
    /** What the play gave up to get its place (`AdRule[]` of @tinbox/ads); empty normally. */
    dropped: text("dropped")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("ad_placement_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "ad_placement_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    foreignKey({
      name: "ad_placement_break_type_fk",
      columns: [t.orgId, t.stationId, t.breakTypeId],
      foreignColumns: [breakType.orgId, breakType.stationId, breakType.id],
    }),
    foreignKey({ name: "ad_placement_item_fk", columns: [t.orgId, t.itemId], foreignColumns: [item.orgId, item.id] }),
    foreignKey({
      name: "ad_placement_campaign_fk",
      columns: [t.orgId, t.campaignId],
      foreignColumns: [campaign.orgId, campaign.id],
    }),
    foreignKey({
      name: "ad_placement_source_fk",
      columns: [t.orgId, t.stationId, t.sourceId],
      foreignColumns: [adSource.orgId, adSource.stationId, adSource.id],
    }),
    index("ad_placement_station_hour_idx").on(t.orgId, t.stationId, t.hourStartsAt),
    index("ad_placement_station_day_idx").on(t.orgId, t.stationId, t.day),
    index("ad_placement_campaign_idx").on(t.orgId, t.campaignId),
    index("ad_placement_item_idx").on(t.orgId, t.itemId, t.hourStartsAt),
    check("ad_placement_on_the_hour", sql`extract(epoch from ${t.hourStartsAt})::bigint % 900 = 0`),
    check("ad_placement_places_not_negative", sql`${t.ordinal} >= 0 and ${t.position} >= 0`),
    check("ad_placement_source_whole", sql`(${t.sourceId} is not null) = (${t.origin} = 'source')`),
    check("ad_placement_planner_has_campaign", sql`${t.origin} <> 'planner' or ${t.campaignId} is not null`),
    check(
      "ad_placement_dropped_known",
      sql`${t.dropped} <@ '{position,spread,voice_separation,sector_separation,advertiser_separation}'::text[]`,
    ),
    ...tenantPolicies(),
  ],
);
