import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { newId } from "./ids.ts";
import { feed, feedEdition, item, mediaFile, org, station } from "./schema/index.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";

interface Side {
  org: string;
  station: string;
  feed: string;
  item: string;
  media: string;
}

const side = (): Side => ({
  org: newId("org"),
  station: newId("station"),
  feed: newId("feed"),
  item: newId("item"),
  media: newId("media"),
});

const EIGHT = new Date("2027-01-11T07:00:00Z");

const edition = (s: Side, more: Partial<typeof feedEdition.$inferInsert> = {}) => ({
  id: newId("feedEdition"),
  orgId: s.org,
  stationId: s.station,
  feedId: s.feed,
  mediaFileId: s.media,
  receivedAt: EIGHT,
  origin: "fetch" as const,
  ...more,
});

/** Two organisations, each with a station, a feed, a jingle and one stored file. */
describe("feeds and their editions", () => {
  let t: TestDatabase;
  const a = side();
  const b = side();
  /** A second station of organisation A, with a feed of its own. */
  const other = { ...side(), org: a.org };

  const stationWithFeed = async (s: Side) => {
    await t.db.withOrg(s.org, async (tx) => {
      await tx
        .insert(station)
        .values({ id: s.station, orgId: s.org, name: "Main", slug: s.station.slice(4), timezone: "UTC" });
      await tx.insert(feed).values({
        id: s.feed,
        orgId: s.org,
        stationId: s.station,
        name: "Weather",
        nameKey: "weather",
        kind: "weather",
        expectedMs: 60_000,
      });
    });
  };

  const setFeed = (s: Side, values: Partial<typeof feed.$inferInsert>) => () =>
    t.db.withOrg(s.org, (tx) => tx.update(feed).set(values).where(eq(feed.id, s.feed)));

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const [s, slug, hex] of [
      [a, "radio-a", "a"],
      [b, "radio-b", "b"],
    ] as const) {
      await t.db.withOrg(s.org, async (tx) => {
        await tx.insert(org).values({ id: s.org, name: slug, slug });
        await tx
          .insert(item)
          .values({ id: s.item, orgId: s.org, kind: "jingle", title: "No news", titleKey: "no news" });
        await tx.insert(mediaFile).values({ id: s.media, orgId: s.org, sha256: hex.repeat(64), bytes: 1000 });
      });
      await stationWithFeed(s);
    }
    await stationWithFeed(other);
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("a new feed waits for uploads, takes whatever arrived last and skips its slot without one", async () => {
    const [row] = await t.db.withOrg(a.org, (tx) => tx.select().from(feed).where(eq(feed.id, a.feed)));
    expect(row).toMatchObject({
      source: { kind: "upload" },
      sourceSecret: null,
      checkEveryMin: 5,
      freshRule: "any",
      maxAgeMin: null,
      leadMin: 15,
      fallback: "skip",
      fallbackItemId: null,
      failuresInRow: 0,
      nextCheckAt: null,
    });
  });

  test("a feed's rules hold together", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      ["feed_max_age_matches", setFeed(a, { freshRule: "max_age" })],
      ["feed_max_age_matches", setFeed(a, { freshRule: "same_day", maxAgeMin: 60 })],
      ["feed_max_age_range", setFeed(a, { freshRule: "max_age", maxAgeMin: 0 })],
      ["feed_lead_range", setFeed(a, { leadMin: 1441 })],
      ["feed_check_every_range", setFeed(a, { checkEveryMin: 0 })],
      ["feed_fallback_matches", setFeed(a, { fallback: "item" })],
      ["feed_fallback_matches", setFeed(a, { fallback: "stale", fallbackItemId: a.item })],
      ["feed_fallback_item_fk", setFeed(a, { fallback: "item", fallbackItemId: b.item })],
      ["feed_source_kind_known", setFeed(a, { source: { kind: "carrier pigeon" } })],
      ["feed_source_kind_known", setFeed(a, { source: ["http"] })],
      ["feed_secret_needs_source", setFeed(a, { sourceSecret: "v1.sealed" })],
      ["feed_failures_not_negative", setFeed(a, { failuresInRow: -1 })],
      ["feed_source_state_is_object", setFeed(a, { sourceState: "etag" })],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }

    const save = setFeed(a, {
      source: { kind: "ftp", host: "ftp.example.test", port: 21, path: "/news.mp3", username: "radio", secure: false },
      sourceSecret: "v1.sealed",
      freshRule: "max_age",
      maxAgeMin: 70,
      fallback: "item",
      fallbackItemId: a.item,
    });
    await save();
  });

  test("an edition belongs to a feed of its own station and a file of its own organisation", async () => {
    const insert = (s: Side, values: typeof feedEdition.$inferInsert) => () =>
      t.db.withOrg(s.org, (tx) => tx.insert(feedEdition).values(values));

    const attempts: [string, () => Promise<unknown>][] = [
      // Another organisation's feed or file.
      ["feed_edition_feed_fk", insert(a, edition(a, { stationId: b.station, feedId: b.feed }))],
      ["feed_edition_media_file_fk", insert(a, edition(a, { mediaFileId: b.media }))],
      // The feed of the organisation's other station, named under this one.
      ["feed_edition_feed_fk", insert(a, edition(a, { feedId: other.feed }))],
      // Only a person's upload has an uploader.
      ["feed_edition_uploader_matches", insert(a, edition(a, { uploadedBy: newId("user") }))],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
    // Writing into another organisation is stopped by row-level security itself.
    expect(await databaseError(insert(a, edition(b))())).toContain("row-level security");

    await insert(a, edition(a))();
    await insert(
      a,
      edition(a, { origin: "upload", uploadedBy: newId("user"), receivedAt: new Date(EIGHT.getTime() + 60_000) }),
    )();
    await insert(b, edition(b))();
    const seen = await t.db.withOrg(b.org, (tx) => tx.select({ feedId: feedEdition.feedId }).from(feedEdition));
    expect(seen).toEqual([{ feedId: b.feed }]);
  });

  test("a file that is an edition stays, and a feed takes its editions with it", async () => {
    const fileGone = t.db.withOrg(a.org, (tx) => tx.delete(mediaFile).where(eq(mediaFile.id, a.media)));
    expect(await databaseError(fileGone)).toContain("feed_edition_media_file_fk");

    await t.db.withOrg(a.org, (tx) => tx.delete(feed).where(eq(feed.id, a.feed)));
    const left = await t.db.withOrg(a.org, (tx) => tx.select({ id: feedEdition.id }).from(feedEdition));
    expect(left).toEqual([]);
  });
});
