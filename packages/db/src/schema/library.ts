import { sql } from "drizzle-orm";
import {
  bigint,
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
} from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { createdAt, timestamptz, updatedAt } from "./columns.ts";
import { org } from "./org.ts";

/**
 * The library belongs to the organisation, so the stations of a group share it. Clocks, which
 * belong to a station, pick from it by category.
 */

/** What an item is on air. Bulletins are not items: they arrive through feeds. */
export const ITEM_KINDS = ["song", "jingle", "spot", "promo", "other"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const itemKind = pgEnum("item_kind", ITEM_KINDS);

/** Where an item's cue points came from. Analysis never overwrites what a person set. */
export const CUE_SOURCES = ["import", "analysis", "manual"] as const;
export type CueSource = (typeof CUE_SOURCES)[number];
export const cueSource = pgEnum("cue_source", CUE_SOURCES);

/**
 * One audio file's content, stored once per organisation under its SHA-256. A row exists only for
 * a file that is in storage and whose hash was checked.
 *
 * The analysis is what `tinbox-analyze` printed for the file (the contract's `AudioAnalysis`),
 * kept whole so that fault limits can change without decoding the file again. `faults` is what
 * `faultsOf()` made of it with the limits of the day; a few numbers are copied out for lists.
 */
export const mediaFile = pgTable(
  "media_file",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    /** Lower-case hex: the file's name in storage, on the box and on the wire. */
    sha256: text("sha256").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    /** The file's name when it arrived, for people; storage never uses it. */
    originalName: text("original_name"),
    createdAt: createdAt(),
    /** Null until the file has been analysed. */
    analysis: jsonb("analysis"),
    /** The analyser's `analysisVersion`: a lower number than today's means "analyse again". */
    analysisVersion: integer("analysis_version"),
    analysedAt: timestamptz("analysed_at"),
    /** From the analysis; null when the file is unreadable. */
    durationMs: integer("duration_ms"),
    /** Integrated loudness in LUFS; null when unreadable, silent or under 0.4 s. */
    loudnessLufs: doublePrecision("loudness_lufs"),
    /** File fault codes (`FILE_FAULTS` in @tinbox/library), sorted; empty when all is well. */
    faults: text("faults")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /**
     * The analysis's `waveform` (the contract's `Waveform`), kept apart from `analysis` so that
     * reading a page of the library does not read tens of kilobytes per file. Null for a file
     * that cannot be played and for one an older analyser measured.
     */
    waveform: jsonb("waveform"),
  },
  (t) => [
    unique("media_file_org_id_key").on(t.orgId, t.id),
    unique("media_file_org_sha256_key").on(t.orgId, t.sha256),
    check("media_file_sha256_format", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("media_file_bytes_positive", sql`${t.bytes} > 0`),
    check(
      "media_file_analysis_whole",
      sql`(${t.analysis} is null) = (${t.analysisVersion} is null) and (${t.analysis} is null) = (${t.analysedAt} is null)`,
    ),
    check("media_file_analysis_is_object", sql`${t.analysis} is null or jsonb_typeof(${t.analysis}) = 'object'`),
    check(
      "media_file_not_analysed_has_no_results",
      sql`${t.analysis} is not null or (${t.durationMs} is null and ${t.loudnessLufs} is null and ${t.faults} = '{}')`,
    ),
    check("media_file_duration_not_negative", sql`${t.durationMs} >= 0`),
    check("media_file_waveform_is_analysed", sql`${t.waveform} is null or ${t.analysis} is not null`),
    index("media_file_faults_idx").using("gin", t.faults),
    ...tenantPolicies(),
  ],
);

export const artist = pgTable(
  "artist",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    name: text("name").notNull(),
    /** `nameKey(name)`: what artist separation and look-ups match on. */
    nameKey: text("name_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("artist_org_id_key").on(t.orgId, t.id),
    unique("artist_org_name_key").on(t.orgId, t.nameKey),
    check("artist_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

/** A station's own grouping of items, as a tree: decades, languages, jingle sets. */
export const category = pgTable(
  "category",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("category_org_id_key").on(t.orgId, t.id),
    // Two categories under one parent, or two at the top, never share a name.
    unique("category_sibling_name_key").on(t.orgId, t.parentId, t.nameKey).nullsNotDistinct(),
    foreignKey({
      name: "category_parent_fk",
      columns: [t.orgId, t.parentId],
      foreignColumns: [t.orgId, t.id],
    }),
    check("category_name_key_filled", sql`${t.nameKey} <> ''`),
    check("category_not_own_parent", sql`${t.parentId} is distinct from ${t.id}`),
    ...tenantPolicies(),
  ],
);

/** Named hours of the week, in the station's own time: when an item may play. */
export const dayPart = pgTable(
  "day_part",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    /** 168 characters, `1` for allowed: Monday 00:00 first, Sunday 23:00 last. */
    hours: text("hours").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("day_part_org_id_key").on(t.orgId, t.id),
    unique("day_part_org_name_key").on(t.orgId, t.nameKey),
    check("day_part_name_key_filled", sql`${t.nameKey} <> ''`),
    check("day_part_hours_format", sql`${t.hours} ~ '^[01]{168}$'`),
    ...tenantPolicies(),
  ],
);

/**
 * A property the station defines for its items, such as Language, Tempo or Rating, with a fixed
 * list of values. An item has at most one value per attribute; rules can then count or separate
 * on it.
 */
export const attribute = pgTable(
  "attribute",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("attribute_org_id_key").on(t.orgId, t.id),
    unique("attribute_org_name_key").on(t.orgId, t.nameKey),
    check("attribute_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

export const attributeValue = pgTable(
  "attribute_value",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    attributeId: text("attribute_id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    /** Order in lists, from 0: Slow, Medium, Fast. */
    position: integer("position").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Target of item_attribute's key, which proves a value belongs to the attribute it is set for.
    unique("attribute_value_org_attribute_id_key").on(t.orgId, t.attributeId, t.id),
    unique("attribute_value_name_key").on(t.orgId, t.attributeId, t.nameKey),
    foreignKey({
      name: "attribute_value_attribute_fk",
      columns: [t.orgId, t.attributeId],
      foreignColumns: [attribute.orgId, attribute.id],
    }).onDelete("cascade"),
    check("attribute_value_name_key_filled", sql`${t.nameKey} <> ''`),
    ...tenantPolicies(),
  ],
);

/**
 * Anything the station can play from its library: a song, a jingle, a spot. Cue points are
 * milliseconds from the start of the file.
 */
export const item = pgTable(
  "item",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    kind: itemKind("kind").notNull(),
    title: text("title").notNull(),
    /** `nameKey(title)`: what search and title separation match on. */
    titleKey: text("title_key").notNull(),
    /** The station's own reference, such as the spot code its ad planner uses. */
    code: text("code"),
    album: text("album"),
    year: integer("year"),
    /** The audio. Empty until the file is stored; such an item cannot be scheduled. */
    mediaFileId: text("media_file_id"),
    /** Where an importer expects the audio, as a path below the old system's library folder. */
    sourcePath: text("source_path"),
    /** When the item may play; empty means any time. */
    dayPartId: text("day_part_id"),
    /** Where playback starts, past any silence. */
    cueInMs: integer("cue_in_ms"),
    /** Where the intro ends: the first vocal. */
    introMs: integer("intro_ms"),
    /** Where the outro starts. */
    outroMs: integer("outro_ms"),
    /** Where the next item starts. */
    segueMs: integer("segue_ms"),
    /** Where playback stops. */
    cueOutMs: integer("cue_out_ms"),
    cueSource: cueSource("cue_source"),
    /** An archived item stays in logs and reports and is never scheduled again. */
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("item_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "item_media_file_fk",
      columns: [t.orgId, t.mediaFileId],
      foreignColumns: [mediaFile.orgId, mediaFile.id],
    }),
    foreignKey({
      name: "item_day_part_fk",
      columns: [t.orgId, t.dayPartId],
      foreignColumns: [dayPart.orgId, dayPart.id],
    }),
    index("item_org_kind_idx").on(t.orgId, t.kind),
    index("item_org_code_idx").on(t.orgId, t.code),
    index("item_org_media_file_idx").on(t.orgId, t.mediaFileId),
    check("item_title_filled", sql`${t.title} <> '' and ${t.titleKey} <> ''`),
    check("item_year_range", sql`${t.year} between 1000 and 2999`),
    check(
      "item_cues_not_negative",
      sql`coalesce(${t.cueInMs}, 0) >= 0 and coalesce(${t.introMs}, 0) >= 0 and coalesce(${t.outroMs}, 0) >= 0
        and coalesce(${t.segueMs}, 0) >= 0 and coalesce(${t.cueOutMs}, 0) >= 0`,
    ),
    check("item_cue_in_before_out", sql`${t.cueInMs} < ${t.cueOutMs}`),
    ...tenantPolicies(),
  ],
);

/** The artists of an item, in billing order. */
export const itemArtist = pgTable(
  "item_artist",
  {
    orgId: orgIdColumn().references(() => org.id),
    itemId: text("item_id").notNull(),
    artistId: text("artist_id").notNull(),
    /** From 0: the first-named artist. */
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.artistId] }),
    foreignKey({
      name: "item_artist_item_fk",
      columns: [t.orgId, t.itemId],
      foreignColumns: [item.orgId, item.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "item_artist_artist_fk",
      columns: [t.orgId, t.artistId],
      foreignColumns: [artist.orgId, artist.id],
    }),
    index("item_artist_artist_idx").on(t.orgId, t.artistId),
    ...tenantPolicies(),
  ],
);

export const itemCategory = pgTable(
  "item_category",
  {
    orgId: orgIdColumn().references(() => org.id),
    itemId: text("item_id").notNull(),
    categoryId: text("category_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.categoryId] }),
    foreignKey({
      name: "item_category_item_fk",
      columns: [t.orgId, t.itemId],
      foreignColumns: [item.orgId, item.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "item_category_category_fk",
      columns: [t.orgId, t.categoryId],
      foreignColumns: [category.orgId, category.id],
    }),
    index("item_category_category_idx").on(t.orgId, t.categoryId),
    ...tenantPolicies(),
  ],
);

/** The value an item has for an attribute: at most one per attribute. */
export const itemAttribute = pgTable(
  "item_attribute",
  {
    orgId: orgIdColumn().references(() => org.id),
    itemId: text("item_id").notNull(),
    attributeId: text("attribute_id").notNull(),
    valueId: text("value_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.attributeId] }),
    foreignKey({
      name: "item_attribute_item_fk",
      columns: [t.orgId, t.itemId],
      foreignColumns: [item.orgId, item.id],
    }).onDelete("cascade"),
    // The value must be one of this attribute's values. Removing a value clears it from items.
    foreignKey({
      name: "item_attribute_value_fk",
      columns: [t.orgId, t.attributeId, t.valueId],
      foreignColumns: [attributeValue.orgId, attributeValue.attributeId, attributeValue.id],
    }).onDelete("cascade"),
    index("item_attribute_value_idx").on(t.orgId, t.valueId),
    ...tenantPolicies(),
  ],
);

/**
 * What an importer brought in, by the id the old system gave it. Running an import again finds
 * the same rows through these links and updates them instead of making new ones. `data` keeps
 * source values the import may need later, such as cue offsets measured from the end of the file.
 */
export const importLink = pgTable(
  "import_link",
  {
    orgId: orgIdColumn().references(() => org.id),
    /** The system imported from, such as `caliope`. */
    source: text("source").notNull(),
    /** What kind of thing, in Tinbox's words: `item`, `category`, `day_part`. */
    kind: text("kind").notNull(),
    /** Its id in the old system. */
    ref: text("ref").notNull(),
    /** Its id in Tinbox. */
    entityId: text("entity_id").notNull(),
    data: jsonb("data"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.source, t.kind, t.ref] }),
    index("import_link_entity_idx").on(t.orgId, t.entityId),
    ...tenantPolicies(),
  ],
);
