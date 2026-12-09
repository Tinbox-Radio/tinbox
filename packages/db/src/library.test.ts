import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { newId } from "./ids.ts";
import {
  artist,
  attribute,
  attributeValue,
  category,
  dayPart,
  item,
  itemArtist,
  itemAttribute,
  itemCategory,
  mediaFile,
  org,
} from "./schema/index.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";
import { nameKey } from "./text.ts";

const ALWAYS = "1".repeat(168);
const SHA = "a".repeat(64);

interface Side {
  org: string;
  item: string;
  artist: string;
  category: string;
  dayPart: string;
  attribute: string;
  value: string;
  media: string;
}

const side = (): Side => ({
  org: newId("org"),
  item: newId("item"),
  artist: newId("artist"),
  category: newId("category"),
  dayPart: newId("dayPart"),
  attribute: newId("attribute"),
  value: newId("attributeValue"),
  media: newId("media"),
});

/** Two organisations with the same small library. Can a row of one lean on a row of the other? */
describe("the library keeps organisations apart", () => {
  let t: TestDatabase;
  const a = side();
  const b = side();

  /** A media file of organisation A that is not there yet; the letter makes its hash. */
  const file = (letter: string) => ({ id: newId("media"), orgId: a.org, sha256: letter.repeat(64), bytes: 1000 });
  const analysed = { analysis: { kind: "measured" }, analysisVersion: 1, analysedAt: new Date("2026-12-09T09:00:00Z") };

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const [s, slug] of [
      [a, "radio-a"],
      [b, "radio-b"],
    ] as const) {
      await t.db.withOrg(s.org, async (tx) => {
        await tx.insert(org).values({ id: s.org, name: slug, slug });
        await tx.insert(mediaFile).values({ id: s.media, orgId: s.org, sha256: SHA, bytes: 1000 });
        await tx.insert(artist).values({ id: s.artist, orgId: s.org, name: "Marco Borsato", nameKey: "marco borsato" });
        await tx.insert(category).values({ id: s.category, orgId: s.org, name: "2000-2009", nameKey: "2000-2009" });
        await tx
          .insert(dayPart)
          .values({ id: s.dayPart, orgId: s.org, name: "Always", nameKey: "always", hours: ALWAYS });
        await tx.insert(attribute).values({ id: s.attribute, orgId: s.org, name: "Language", nameKey: "language" });
        await tx.insert(attributeValue).values({
          id: s.value,
          orgId: s.org,
          attributeId: s.attribute,
          name: "Dutch",
          nameKey: "dutch",
          position: 0,
        });
        await tx.insert(item).values({
          id: s.item,
          orgId: s.org,
          kind: "song",
          title: "Binnen",
          titleKey: "binnen",
          mediaFileId: s.media,
          dayPartId: s.dayPart,
        });
        await tx.insert(itemArtist).values({ orgId: s.org, itemId: s.item, artistId: s.artist, position: 0 });
        await tx.insert(itemCategory).values({ orgId: s.org, itemId: s.item, categoryId: s.category });
        await tx
          .insert(itemAttribute)
          .values({ orgId: s.org, itemId: s.item, attributeId: s.attribute, valueId: s.value });
      });
    }
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("each organisation sees only its own library", async () => {
    const seen = await t.db.withOrg(a.org, async (tx) => ({
      items: await tx.select({ id: item.id }).from(item),
      artists: await tx.select({ id: artist.id }).from(artist),
      categories: await tx.select({ id: category.id }).from(category),
      files: await tx.select({ id: mediaFile.id }).from(mediaFile),
      values: await tx.select({ id: attributeValue.id }).from(attributeValue),
      links: await tx.select({ id: itemArtist.itemId }).from(itemArtist),
    }));
    expect(seen).toEqual({
      items: [{ id: a.item }],
      artists: [{ id: a.artist }],
      categories: [{ id: a.category }],
      files: [{ id: a.media }],
      values: [{ id: a.value }],
      links: [{ id: a.item }],
    });
  });

  test("two organisations can hold the same file, artist and category name", async () => {
    const rows = await t.admin("select count(*)::int as n from media_file where sha256 = $1", [SHA]);
    expect(rows).toEqual([{ n: 2 }]);
  });

  test("an item cannot use another organisation's file, day part, artist, category or value", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "item_media_file_fk",
        () => t.db.withOrg(a.org, (tx) => tx.update(item).set({ mediaFileId: b.media }).where(eq(item.id, a.item))),
      ],
      [
        "item_day_part_fk",
        () => t.db.withOrg(a.org, (tx) => tx.update(item).set({ dayPartId: b.dayPart }).where(eq(item.id, a.item))),
      ],
      [
        "item_artist_artist_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(itemArtist).values({ orgId: a.org, itemId: a.item, artistId: b.artist, position: 1 }),
          ),
      ],
      [
        "item_category_category_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(itemCategory).values({ orgId: a.org, itemId: a.item, categoryId: b.category }),
          ),
      ],
      [
        "item_attribute_value_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.update(itemAttribute).set({ valueId: b.value }).where(eq(itemAttribute.itemId, a.item)),
          ),
      ],
      [
        "category_parent_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx
              .insert(category)
              .values({ id: newId("category"), orgId: a.org, parentId: b.category, name: "Other", nameKey: "other" }),
          ),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });

  test("a value must belong to the attribute it is set for", async () => {
    const tempo = newId("attribute");
    const fast = newId("attributeValue");
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(attribute).values({ id: tempo, orgId: a.org, name: "Tempo", nameKey: "tempo" });
      await tx
        .insert(attributeValue)
        .values({ id: fast, orgId: a.org, attributeId: tempo, name: "Fast", nameKey: "fast", position: 0 });
    });
    // "Fast" is a tempo, not a language.
    const attempt = t.db.withOrg(a.org, (tx) =>
      tx.update(itemAttribute).set({ valueId: fast }).where(eq(itemAttribute.itemId, a.item)),
    );
    expect(await databaseError(attempt)).toContain("item_attribute_value_fk");
  });

  test("names are unique by their key: per organisation, and per parent for categories", async () => {
    const again = t.db.withOrg(a.org, (tx) =>
      tx
        .insert(artist)
        .values({ id: newId("artist"), orgId: a.org, name: "MARCO BORSATO", nameKey: nameKey("MARCO BORSATO") }),
    );
    expect(await databaseError(again)).toContain("artist_org_name_key");

    const sameTopName = t.db.withOrg(a.org, (tx) =>
      tx.insert(category).values({ id: newId("category"), orgId: a.org, name: "2000-2009", nameKey: "2000-2009" }),
    );
    expect(await databaseError(sameTopName)).toContain("category_sibling_name_key");

    // The same name under two different parents is fine: "Other languages" per decade.
    await t.db.withOrg(a.org, async (tx) => {
      const nineties = newId("category");
      await tx.insert(category).values({ id: nineties, orgId: a.org, name: "1990-1999", nameKey: "1990-1999" });
      await tx.insert(category).values([
        { id: newId("category"), orgId: a.org, parentId: a.category, name: "Other", nameKey: "other" },
        { id: newId("category"), orgId: a.org, parentId: nineties, name: "Other", nameKey: "other" },
      ]);
    });
  });

  test("the database refuses values that cannot be right", async () => {
    const base = { orgId: a.org, kind: "song", title: "x", titleKey: "x" } as const;
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "item_cue_in_before_out",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(item).values({ ...base, id: newId("item"), cueInMs: 5000, cueOutMs: 5000 }),
          ),
      ],
      [
        "item_cues_not_negative",
        () => t.db.withOrg(a.org, (tx) => tx.insert(item).values({ ...base, id: newId("item"), segueMs: -1 })),
      ],
      [
        "item_year_range",
        () => t.db.withOrg(a.org, (tx) => tx.insert(item).values({ ...base, id: newId("item"), year: 0 })),
      ],
      [
        "item_title_filled",
        () => t.db.withOrg(a.org, (tx) => tx.insert(item).values({ ...base, id: newId("item"), titleKey: "" })),
      ],
      [
        "day_part_hours_format",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx
              .insert(dayPart)
              .values({ id: newId("dayPart"), orgId: a.org, name: "Short", nameKey: "short", hours: "101" }),
          ),
      ],
      [
        "media_file_sha256_format",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(mediaFile).values({ id: newId("media"), orgId: a.org, sha256: "ABC", bytes: 1 }),
          ),
      ],
      [
        "category_not_own_parent",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.update(category).set({ parentId: a.category }).where(eq(category.id, a.category)),
          ),
      ],
      // An analysis comes whole: the result, the analyser's version and when it ran.
      [
        "media_file_analysis_whole",
        () =>
          t.db.withOrg(a.org, (tx) => tx.insert(mediaFile).values({ ...file("b"), analysis: { kind: "measured" } })),
      ],
      [
        "media_file_analysis_whole",
        () => t.db.withOrg(a.org, (tx) => tx.insert(mediaFile).values({ ...file("b"), analysisVersion: 1 })),
      ],
      [
        "media_file_analysis_is_object",
        () =>
          t.db.withOrg(a.org, (tx) => tx.insert(mediaFile).values({ ...file("b"), ...analysed, analysis: "measured" })),
      ],
      // A file nobody analysed cannot have a length, a loudness or a fault.
      [
        "media_file_not_analysed_has_no_results",
        () => t.db.withOrg(a.org, (tx) => tx.insert(mediaFile).values({ ...file("b"), faults: ["clipping"] })),
      ],
      [
        "media_file_not_analysed_has_no_results",
        () => t.db.withOrg(a.org, (tx) => tx.insert(mediaFile).values({ ...file("b"), durationMs: 1000 })),
      ],
      [
        "media_file_duration_not_negative",
        () => t.db.withOrg(a.org, (tx) => tx.insert(mediaFile).values({ ...file("b"), ...analysed, durationMs: -1 })),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });

  test("a media file starts without an analysis and takes one whole", async () => {
    const id = newId("media");
    const [fresh] = await t.db.withOrg(a.org, (tx) =>
      tx
        .insert(mediaFile)
        .values({ ...file("c"), id })
        .returning(),
    );
    expect(fresh).toMatchObject({
      analysis: null,
      analysisVersion: null,
      analysedAt: null,
      durationMs: null,
      faults: [],
    });

    const [done] = await t.db.withOrg(a.org, (tx) =>
      tx
        .update(mediaFile)
        .set({ ...analysed, durationMs: 204_000, loudnessLufs: -9.4, faults: ["clipping", "low_bitrate"] })
        .where(eq(mediaFile.id, id))
        .returning(),
    );
    expect(done).toMatchObject({
      analysis: { kind: "measured" },
      analysisVersion: 1,
      durationMs: 204_000,
      loudnessLufs: -9.4,
      faults: ["clipping", "low_bitrate"],
    });
  });

  test("removing an item removes its links; an artist or category in use cannot be removed", async () => {
    const extra = newId("item");
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(item).values({ id: extra, orgId: a.org, kind: "song", title: "Extra", titleKey: "extra" });
      await tx.insert(itemArtist).values({ orgId: a.org, itemId: extra, artistId: a.artist, position: 0 });
      await tx.insert(itemCategory).values({ orgId: a.org, itemId: extra, categoryId: a.category });
      await tx.delete(item).where(eq(item.id, extra));
    });
    const left = await t.admin("select count(*)::int as n from item_artist where item_id = $1", [extra]);
    expect(left).toEqual([{ n: 0 }]);

    const artistInUse = t.db.withOrg(a.org, (tx) => tx.delete(artist).where(eq(artist.id, a.artist)));
    expect(await databaseError(artistInUse)).toContain("item_artist_artist_fk");
    // The category has sub-categories by now, and items of its own: both keep it.
    const parentInUse = t.db.withOrg(a.org, (tx) => tx.delete(category).where(eq(category.id, a.category)));
    expect(await databaseError(parentInUse)).toContain("category_parent_fk");
    const categoryInUse = t.db.withOrg(b.org, (tx) => tx.delete(category).where(eq(category.id, b.category)));
    expect(await databaseError(categoryInUse)).toContain("item_category_category_fk");
  });
});
