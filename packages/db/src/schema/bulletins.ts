import { sql } from "drizzle-orm";
import { check, foreignKey, index, pgEnum, pgTable, text, unique } from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { timestamptz } from "./columns.ts";
import { mediaFile } from "./library.ts";
import { org } from "./org.ts";
import { feed } from "./programming.ts";

/**
 * Bulletins: what arrived for a feed. The feed itself (its source, deadline, freshness rule and
 * fallback) is programming and lives in `programming.ts`.
 */

/** How an edition came in: Tinbox read the feed's source, or a person sent the file. */
export const EDITION_ORIGINS = ["fetch", "upload"] as const;
export type EditionOrigin = (typeof EDITION_ORIGINS)[number];
export const editionOrigin = pgEnum("edition_origin", EDITION_ORIGINS);

/**
 * One arrival of a feed's audio: the news of eight o'clock, today's weather. The newest edition
 * is the one on air; older ones stay as the record of what was there when. Its age counts from
 * `received_at`, the moment Tinbox had it, never from a date the source claims.
 */
export const feedEdition = pgTable(
  "feed_edition",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    feedId: text("feed_id").notNull(),
    mediaFileId: text("media_file_id").notNull(),
    receivedAt: timestamptz("received_at").notNull(),
    origin: editionOrigin("origin").notNull(),
    /** The member who sent it; empty for an edition Tinbox fetched. */
    uploadedBy: text("uploaded_by"),
    /** The file's name where it came from, for people. */
    fileName: text("file_name"),
    /** When the source says its file was last changed, if it says so. For people only. */
    sourceModifiedAt: timestamptz("source_modified_at"),
  },
  (t) => [
    unique("feed_edition_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "feed_edition_feed_fk",
      columns: [t.orgId, t.stationId, t.feedId],
      foreignColumns: [feed.orgId, feed.stationId, feed.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "feed_edition_media_file_fk",
      columns: [t.orgId, t.mediaFileId],
      foreignColumns: [mediaFile.orgId, mediaFile.id],
    }),
    index("feed_edition_feed_received_idx").on(t.orgId, t.feedId, t.receivedAt.desc()),
    check("feed_edition_uploader_matches", sql`${t.uploadedBy} is null or ${t.origin} = 'upload'`),
    ...tenantPolicies(),
  ],
);
