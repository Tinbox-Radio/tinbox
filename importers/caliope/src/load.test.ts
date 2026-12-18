import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { category, item, org } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { eq } from "drizzle-orm";
import { FIXTURE_SCHEMA, FIXTURE_SQL } from "./fixture.ts";
import { describeReport, importLibrary, type ImportReport } from "./load.ts";
import type { CaliopeItem, CaliopeLibrary } from "./model.ts";
import { readCaliopeLibrary } from "./source.ts";

const DAY_ONE = new Date("2026-12-09T08:00:00Z");
const DAY_TWO = new Date("2026-12-10T08:00:00Z");
const AFTERNOON = "000000000000111111000000";

const song = (id: number, name: string, extra: Partial<CaliopeItem> = {}): CaliopeItem => ({
  id,
  name,
  type: "Standard",
  preroll: 0,
  intro: 0,
  outro: 0,
  nextpoint: 0,
  postroll: 0,
  length: 180_000,
  year: null,
  hidden: false,
  mediaId: null,
  album: null,
  dayPartId: null,
  mood: null,
  createdAt: null,
  lastPlayedAt: null,
  folder: "U:\\muziek1",
  fileName: `${name}.mp3`,
  artists: [],
  categoryIds: [],
  gridColumnIds: [],
  ...extra,
});

const tallies = (report: ImportReport) => ({
  categories: report.categories,
  dayParts: report.dayParts,
  attributes: report.attributes,
  attributeValues: report.attributeValues,
  artists: report.artists,
  items: report.items,
});

describe("importing a Caliope library", () => {
  let t: TestDatabase;
  let library: CaliopeLibrary;
  const orgId = newId("org");
  const otherOrg = newId("org");

  /** What is in Tinbox for the organisation, as plain rows a test can read. */
  const stored = async (forOrg = orgId) => ({
    items: await t.admin(
      `select i.title, i.kind, i.code, i.album, i.year, i.source_path, i.cue_in_ms, i.intro_ms, i.outro_ms, i.segue_ms,
              i.cue_out_ms, i.cue_source, i.archived_at is not null as archived, d.name as day_part,
              (select array_agg(a.name order by ia.position) from item_artist ia join artist a on a.id = ia.artist_id
                where ia.item_id = i.id) as artists,
              (select array_agg(coalesce(p.name || ' > ', '') || c.name order by c.name)
                 from item_category ic join category c on c.id = ic.category_id
                 left join category p on p.id = c.parent_id where ic.item_id = i.id) as categories,
              (select array_agg(at.name || '=' || v.name order by at.name) from item_attribute x
                 join attribute at on at.id = x.attribute_id join attribute_value v on v.id = x.value_id
                where x.item_id = i.id) as attributes
         from item i left join day_part d on d.id = i.day_part_id
        where i.org_id = $1 order by i.title`,
      [forOrg],
    ),
    counts: (
      await t.admin(
        `select (select count(*)::int from item where org_id = $1) as items,
                (select count(*)::int from artist where org_id = $1) as artists,
                (select count(*)::int from category where org_id = $1) as categories,
                (select count(*)::int from day_part where org_id = $1) as day_parts,
                (select count(*)::int from attribute where org_id = $1) as attributes,
                (select count(*)::int from attribute_value where org_id = $1) as attribute_values,
                (select count(*)::int from import_link where org_id = $1) as links,
                (select count(*)::int from audit_log where org_id = $1 and action = 'library.import') as imports`,
        [forOrg],
      )
    )[0],
  });

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const statement of FIXTURE_SQL) await t.admin(statement);
    library = await readCaliopeLibrary((text) => t.admin(text), FIXTURE_SCHEMA);
    for (const [id, slug] of [
      [orgId, "radio-beach"],
      [otherOrg, "radio-other"],
    ] as const) {
      await t.db.withOrg(id, (tx) => tx.insert(org).values({ id, name: slug, slug }));
    }
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("a dry run reports and writes nothing", async () => {
    const report = await importLibrary(t.db, orgId, library, { now: DAY_ONE, dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.items).toEqual({ created: 6, updated: 0, unchanged: 0, archived: 0, skipped: 0, joined: 0 });
    expect((await stored()).counts).toEqual({
      items: 0,
      artists: 0,
      categories: 0,
      day_parts: 0,
      attributes: 0,
      attribute_values: 0,
      links: 0,
      imports: 0,
    });
  });

  test("the first run brings everything in", async () => {
    const report = await importLibrary(t.db, orgId, library, { now: DAY_ONE });
    expect(tallies(report)).toEqual({
      categories: { created: 6, updated: 0, unchanged: 0 },
      // "All day" allows every hour, so it is no day part in Tinbox.
      dayParts: { created: 2, updated: 0, unchanged: 0 },
      // TEMPO has no item, so it stays behind.
      attributes: { created: 2, updated: 0, unchanged: 0 },
      attributeValues: { created: 5, updated: 0, unchanged: 0 },
      artists: { created: 4, unchanged: 0 },
      items: { created: 6, updated: 0, unchanged: 0, archived: 0, skipped: 0, joined: 0 },
    });
    expect(report.notes).toEqual([
      { code: "no_length", count: 1, examples: ["155: WALKING ON SUNSHINE"] },
      { code: "no_audio_file", count: 1, examples: ["25927: De Meeuw - 02042019"] },
      { code: "unused_sound_files", count: 1, examples: [] },
    ]);
  });

  test("items arrive with their artists, categories, attributes, day part and cue points", async () => {
    const { items } = await stored();
    expect(items).toEqual([
      {
        title: "BINNEN",
        kind: "song",
        code: "TI3",
        album: "Vlaams",
        year: 2002,
        source_path: "muziek1/Marco Borsato - Binnen (1999).mp3",
        cue_in_ms: 0,
        intro_ms: 31_648,
        outro_ms: 270_270,
        segue_ms: 270_270,
        cue_out_ms: 276_000,
        cue_source: "import",
        archived: false,
        day_part: null,
        artists: ["MARCO BORSATO"],
        categories: ["2000-2009"],
        attributes: ["Language=Nederlands", "Rating=4 stars"],
      },
      {
        title: "BLACK VELVET",
        kind: "song",
        code: null,
        album: null,
        year: 1989,
        source_path: "muziek1/Alanah Myles - Black Velvet.mp3",
        cue_in_ms: 380,
        intro_ms: 23_241,
        outro_ms: 272_892,
        segue_ms: 273_670,
        cue_out_ms: 279_611,
        cue_source: "import",
        archived: false,
        day_part: "Afternoon",
        artists: ["ALANAH MYLES"],
        categories: ["2000-2009 > Anderstalig"],
        attributes: ["Language=Engels", "Rating=5 stars"],
      },
      {
        title: "De Meeuw - 02042019",
        kind: "spot",
        code: null,
        album: null,
        year: null,
        source_path: null,
        cue_in_ms: 0,
        intro_ms: null,
        outro_ms: null,
        segue_ms: null,
        cue_out_ms: 20_000,
        cue_source: "import",
        archived: true,
        day_part: null,
        artists: null,
        categories: ["Reclame"],
        attributes: null,
      },
      {
        title: "Juwelen zeester 031126",
        kind: "spot",
        code: "CP00000331",
        album: null,
        year: null,
        source_path: "Reclame/commercials voor playout/CP00000331.mp3",
        cue_in_ms: 0,
        intro_ms: null,
        outro_ms: null,
        segue_ms: null,
        cue_out_ms: 86_610,
        cue_source: "import",
        archived: false,
        day_part: null,
        artists: null,
        categories: ["Reclame"],
        attributes: null,
      },
      {
        title: "TIJDSEIN",
        kind: "jingle",
        code: null,
        album: null,
        year: null,
        source_path: "Jingels/tijdsein.mp3",
        cue_in_ms: 0,
        intro_ms: null,
        outro_ms: null,
        segue_ms: null,
        cue_out_ms: 3000,
        cue_source: "import",
        archived: false,
        day_part: null,
        artists: null,
        categories: ["Jingles > Tijdsein"],
        attributes: null,
      },
      {
        // No length in Caliope: no cue points, and hidden there means archived here.
        title: "WALKING ON SUNSHINE",
        kind: "song",
        code: null,
        album: null,
        year: null,
        source_path: "muziek 9/Katrina - Walking on sunshine.mp3",
        cue_in_ms: null,
        intro_ms: null,
        outro_ms: null,
        segue_ms: null,
        cue_out_ms: null,
        cue_source: null,
        archived: true,
        day_part: null,
        artists: ["KATRINA", "THE WAVES"],
        categories: ["2000-2009"],
        attributes: ["Language=Engels"],
      },
    ]);
  });

  test("an item made in Caliope keeps its date; the import itself is in the audit trail", async () => {
    const [velvet] = await t.admin("select created_at from item where org_id = $1 and title = 'BLACK VELVET'", [orgId]);
    expect(velvet).toEqual({ created_at: new Date("2021-03-04T10:00:00Z") });
    const [entry] = await t.admin(
      `select actor_kind, actor_id, entity_id, after->'items'->>'created' as created from audit_log
        where org_id = $1 and action = 'library.import'`,
      [orgId],
    );
    expect(entry).toEqual({ actor_kind: "system", actor_id: "importer:caliope", entity_id: orgId, created: "6" });
  });

  test("Caliope's own cue numbers are kept with the link, to work positions out again later", async () => {
    const [link] = await t.admin(
      "select data from import_link where org_id = $1 and source = 'caliope' and kind = 'item' and ref = '4'",
      [orgId],
    );
    expect(link).toEqual({
      data: {
        preroll: 380,
        intro: 22_861,
        outro: 6719,
        nextpoint: -5941,
        postroll: 11_721,
        length: 291_332,
        mood: 102,
      },
    });
  });

  test("running it again changes nothing", async () => {
    const before = await stored();
    const report = await importLibrary(t.db, orgId, library, { now: DAY_TWO });
    expect(tallies(report)).toEqual({
      categories: { created: 0, updated: 0, unchanged: 6 },
      dayParts: { created: 0, updated: 0, unchanged: 2 },
      attributes: { created: 0, updated: 0, unchanged: 2 },
      attributeValues: { created: 0, updated: 0, unchanged: 5 },
      artists: { created: 0, unchanged: 4 },
      items: { created: 0, updated: 0, unchanged: 6, archived: 0, skipped: 0, joined: 0 },
    });
    const after = await stored();
    expect(after.items).toEqual(before.items);
    expect(after.counts).toEqual({ ...before.counts, imports: 2 });
    const stamps = await t.admin("select distinct updated_at from item where org_id = $1", [orgId]);
    expect(stamps).toEqual([{ updated_at: DAY_ONE }]);
  });

  test("what changed in Caliope changes in Tinbox, and only that", async () => {
    const changed: CaliopeLibrary = {
      ...library,
      categories: library.categories.map((row) =>
        row.id === 17 ? { ...row, name: "Other languages", parentId: null } : row,
      ),
      dayParts: library.dayParts.map((row) =>
        row.id === 1 ? { ...row, days: [...row.days.slice(0, 6), "1".repeat(24)] } : row,
      ),
      items: library.items.map((row) =>
        row.id === 1
          ? { ...row, name: "Binnen", year: 1999, artists: ["MARCO BORSATO", "Trijntje"], gridColumnIds: [65] }
          : row.id === 155
            ? { ...row, hidden: false, length: 239_000 }
            : row,
      ),
    };
    const report = await importLibrary(t.db, orgId, changed, { now: DAY_TWO });
    expect(tallies(report)).toMatchObject({
      categories: { created: 0, updated: 1, unchanged: 5 },
      dayParts: { created: 0, updated: 1, unchanged: 1 },
      artists: { created: 1, unchanged: 4 },
      items: { created: 0, updated: 2, unchanged: 4, archived: 0, skipped: 0, joined: 0 },
    });
    const { items } = await stored();
    expect(items.find((row) => row["title"] === "Binnen")).toMatchObject({
      year: 1999,
      artists: ["MARCO BORSATO", "Trijntje"],
      attributes: ["Language=Engels"],
      categories: ["2000-2009"],
    });
    expect(items.find((row) => row["title"] === "WALKING ON SUNSHINE")).toMatchObject({
      archived: false,
      cue_in_ms: 0,
      cue_out_ms: 239_000,
      cue_source: "import",
    });
    expect(items.find((row) => row["title"] === "BLACK VELVET")).toMatchObject({ categories: ["Other languages"] });
    const untouched = await t.admin("select count(*)::int as n from item where org_id = $1 and updated_at = $2", [
      orgId,
      DAY_ONE,
    ]);
    expect(untouched).toEqual([{ n: 4 }]);
    // Back to the fixture for the tests below.
    await importLibrary(t.db, orgId, library, { now: DAY_TWO });
  });

  test("cue points set in Tinbox survive the next import; the other fields still follow Caliope", async () => {
    await t.admin(
      `update item set cue_in_ms = 120, segue_ms = 271000, cue_source = 'manual'
        where org_id = $1 and title = 'BINNEN'`,
      [orgId],
    );
    const renamed = {
      ...library,
      items: library.items.map((row) => (row.id === 1 ? { ...row, album: "Onderweg" } : row)),
    };
    const report = await importLibrary(t.db, orgId, renamed, { now: DAY_TWO });
    expect(report.items).toMatchObject({ updated: 1, unchanged: 5 });
    const { items } = await stored();
    expect(items.find((row) => row["title"] === "BINNEN")).toMatchObject({
      album: "Onderweg",
      cue_in_ms: 120,
      segue_ms: 271_000,
      cue_out_ms: 276_000,
      cue_source: "manual",
    });
  });

  test("an item's audio is not the import's to touch", async () => {
    const media = newId("media");
    await t.admin("insert into media_file (id, org_id, sha256, bytes) values ($1, $2, $3, 1000)", [
      media,
      orgId,
      "b".repeat(64),
    ]);
    await t.admin("update item set media_file_id = $1 where org_id = $2 and title = 'TIJDSEIN'", [media, orgId]);
    const longer = {
      ...library,
      items: library.items.map((row) => (row.id === 25_700 ? { ...row, length: 3500 } : row)),
    };
    await importLibrary(t.db, orgId, longer, { now: DAY_TWO });
    const [row] = await t.admin("select media_file_id, cue_out_ms from item where org_id = $1 and title = 'TIJDSEIN'", [
      orgId,
    ]);
    expect(row).toEqual({ media_file_id: media, cue_out_ms: 3500 });
  });

  test("an item that is gone from Caliope is archived, not deleted, and comes back if Caliope has it again", async () => {
    const without = { ...library, items: library.items.filter((row) => row.id !== 26_166) };
    const report = await importLibrary(t.db, orgId, without, { now: DAY_TWO });
    expect(report.items).toMatchObject({ archived: 1, created: 0 });
    const gone = await t.admin("select archived_at from item where org_id = $1 and code = 'CP00000331'", [orgId]);
    expect(gone).toEqual([{ archived_at: DAY_TWO }]);
    // Archived already: the next run has nothing left to do for it.
    expect((await importLibrary(t.db, orgId, without, { now: DAY_TWO })).items.archived).toBe(0);

    const back = await importLibrary(t.db, orgId, library, { now: DAY_TWO });
    expect(back.items).toMatchObject({ created: 0, updated: 1 });
    expect((await stored()).counts).toMatchObject({ items: 6 });
  });

  test("an item without any name is skipped and said so", async () => {
    const nameless = { ...library, items: [...library.items, song(900, "  ", { fileName: null, folder: null })] };
    const report = await importLibrary(t.db, orgId, nameless, { now: DAY_TWO, dryRun: true });
    expect(report.items.skipped).toBe(1);
    expect(report.notes).toContainEqual({ code: "no_title", count: 1, examples: ["900: "] });
    expect(describeReport(report)).toContain("1 skipped: no name and no file name");
  });

  test("references to things Caliope does not have are noted, not fatal", async () => {
    const dangling = {
      ...library,
      items: [...library.items, song(901, "Dangling", { categoryIds: [1, 999], dayPartId: 998, gridColumnIds: [997] })],
    };
    const report = await importLibrary(t.db, orgId, dangling, { now: DAY_TWO, dryRun: true });
    expect(report.items.created).toBe(1);
    expect(report.notes).toContainEqual({ code: "unknown_category", count: 1, examples: ["901: Dangling"] });
    expect(report.notes).toContainEqual({ code: "unknown_day_part", count: 1, examples: ["901: Dangling"] });
  });

  test("what the station already made in Tinbox under the same name is taken over, not doubled", async () => {
    const fresh = newId("org");
    const existing = newId("category");
    await t.db.withOrg(fresh, async (tx) => {
      await tx.insert(org).values({ id: fresh, name: "fresh", slug: "radio-fresh" });
      await tx.insert(category).values({ id: existing, orgId: fresh, name: "Jingles", nameKey: "jingles" });
    });
    const report = await importLibrary(t.db, fresh, library, { now: DAY_ONE });
    expect(report.categories).toEqual({ created: 5, updated: 0, unchanged: 1 });
    const rows = await t.admin(
      "select c.id from category c where c.org_id = $1 and c.name_key = 'jingles' and c.parent_id is null",
      [fresh],
    );
    expect(rows).toEqual([{ id: existing }]);
    const [child] = await t.admin("select parent_id from category where org_id = $1 and name = 'Tijdsein'", [fresh]);
    expect(child).toEqual({ parent_id: existing });
  });

  test("names Caliope allows twice are told apart", async () => {
    const fresh = newId("org");
    await t.db.withOrg(fresh, (tx) => tx.insert(org).values({ id: fresh, name: "twice", slug: "radio-twice" }));
    const twice: CaliopeLibrary = {
      categories: [
        { id: 1, name: "Hits", parentId: null },
        { id: 2, name: "HITS", parentId: null },
        // A loop: neither can be the other's parent.
        { id: 3, name: "A", parentId: 4 },
        { id: 4, name: "B", parentId: 3 },
        { id: 5, name: "Orphan", parentId: 77 },
      ],
      dayParts: [
        { id: 1, name: "Late", days: Array<string>(7).fill(AFTERNOON) },
        { id: 2, name: "late", days: Array<string>(7).fill(AFTERNOON) },
      ],
      grids: [],
      items: [song(1, "One", { categoryIds: [2], dayPartId: 2, artists: ["Beyoncé", "BEYONCE"] })],
      unusedSoundFiles: 0,
    };
    await importLibrary(t.db, fresh, twice, { now: DAY_ONE });
    const names = await t.admin(
      `select c.name, p.name as parent from category c left join category p on p.id = c.parent_id
        where c.org_id = $1 order by c.name`,
      [fresh],
    );
    expect(names).toEqual([
      { name: "A", parent: null },
      { name: "B", parent: "A" },
      { name: "Hits", parent: null },
      { name: "HITS (2)", parent: null },
      { name: "Orphan", parent: null },
    ]);
    const { items } = await stored(fresh);
    expect(items).toMatchObject([
      { title: "One", day_part: "late (2)", categories: ["HITS (2)"], artists: ["Beyoncé"] },
    ]);
    // And a second run finds them all again.
    const again = await importLibrary(t.db, fresh, twice, { now: DAY_TWO });
    expect(again.categories).toEqual({ created: 0, updated: 0, unchanged: 5 });
    expect(again.items).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
  });

  test("a failure rolls the whole import back", async () => {
    const before = await stored();
    // A length no file has: the database refuses the cue point, after other rows were written.
    const broken = {
      ...library,
      items: [...library.items, song(950, "Fine"), song(951, "x".repeat(10), { length: 2 ** 40 })],
    };
    const failed = await importLibrary(t.db, orgId, broken, { now: DAY_TWO }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(Error);
    const after = await stored();
    expect(after.counts).toEqual(before.counts);
    expect(after.items).toEqual(before.items);
  });

  test("the other organisation was never touched", async () => {
    expect((await stored(otherOrg)).counts).toEqual({
      items: 0,
      artists: 0,
      categories: 0,
      day_parts: 0,
      attributes: 0,
      attribute_values: 0,
      links: 0,
      imports: 0,
    });
    const rows = await t.db.withOrg(otherOrg, (tx) =>
      tx.select({ id: item.id }).from(item).where(eq(item.orgId, orgId)),
    );
    expect(rows).toEqual([]);
  });

  test("the report reads as a few plain lines", async () => {
    const report = await importLibrary(t.db, orgId, library, { now: DAY_TWO, dryRun: true });
    expect(describeReport(report).split("\n").slice(0, 7)).toEqual([
      "Dry run: nothing was written.",
      "Categories: 0 new, 0 changed, 6 unchanged",
      "Day parts: 0 new, 0 changed, 2 unchanged",
      "Attributes: 0 new, 0 changed, 2 unchanged",
      "Attribute values: 0 new, 0 changed, 5 unchanged",
      "Artists: 0 new, 4 unchanged",
      "Items: 0 new, 0 changed, 6 unchanged, 0 archived, 0 skipped, 0 joined",
    ]);
  });
});

describe("songs that share an audio file in Caliope", () => {
  let t: TestDatabase;
  const orgId = newId("org");
  const stationId = newId("station");
  const media = newId("media");
  const spot = (id: number, extra: Partial<CaliopeItem> = {}): CaliopeItem =>
    song(id, "CP00000001", { type: "Commercial", folder: "U:\\Reclame", categoryIds: [12], ...extra });
  // As at Radio Beach: a song under a decade, which Caliope never plays, and the same file again
  // under that decade's "Anderstalig", where it plays from; a third copy the station hid.
  const library: CaliopeLibrary = {
    categories: [
      { id: 1, name: "2000-2009", parentId: null },
      { id: 17, name: "Anderstalig", parentId: 1 },
      { id: 11, name: "Nederlandstalig", parentId: null },
      { id: 12, name: "Reclame", parentId: null },
    ],
    dayParts: [],
    grids: [],
    items: [
      song(10, "ARCHIVE COPY", { fileName: "Dup Song.mp3", categoryIds: [1], intro: 1000 }),
      song(11, "ON AIR COPY", {
        folder: "u:\\MUZIEK1\\",
        fileName: "dup song.mp3",
        categoryIds: [17],
        intro: 2000,
        lastPlayedAt: new Date("2026-12-01T10:00:00Z"),
      }),
      song(12, "HIDDEN COPY", { fileName: "Dup Song.mp3", categoryIds: [11], hidden: true }),
      spot(20),
      spot(21),
      song(30, "FOLDER A", { folder: "U:\\muziek1980", fileName: "Twin.mp3", categoryIds: [17] }),
      song(31, "FOLDER B", { folder: "U:\\muziek1990", fileName: "Twin.mp3", categoryIds: [17] }),
    ],
    unusedSoundFiles: 0,
  };
  const withItems = (items: CaliopeItem[]): CaliopeLibrary => ({ ...library, items });

  const items = () =>
    t.admin(
      `select i.title, i.kind, i.intro_ms, i.media_file_id, i.archived_at is not null as archived,
              (select array_agg(coalesce(p.name || ' > ', '') || c.name order by c.name)
                 from item_category ic join category c on c.id = ic.category_id
                 left join category p on p.id = c.parent_id where ic.item_id = i.id) as categories,
              (select count(*)::int from play where play.item_id = i.id) as plays
         from item i where i.org_id = $1 order by i.title`,
      [orgId],
    );
  const linked = async (ref: number): Promise<unknown> =>
    (
      await t.admin("select entity_id from import_link where org_id = $1 and kind = 'item' and ref = $2", [
        orgId,
        String(ref),
      ])
    )[0]?.["entity_id"];

  beforeAll(async () => {
    t = await createTestDatabase();
    await t.db.withOrg(orgId, (tx) => tx.insert(org).values({ id: orgId, name: "Beach", slug: "beach" }));
    await t.admin("insert into station (id, org_id, name, slug, timezone) values ($1, $2, 'Beach', 'beach', 'UTC')", [
      stationId,
      orgId,
    ]);
    await t.admin("insert into media_file (id, org_id, sha256, bytes) values ($1, $2, $3, 1000)", [
      media,
      orgId,
      "c".repeat(64),
    ]);
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("songs on one file are one item, in the categories of the copies on the air", async () => {
    const report = await importLibrary(t.db, orgId, library, { now: DAY_ONE });
    expect(report.items).toEqual({ created: 5, updated: 0, unchanged: 0, archived: 0, skipped: 0, joined: 0 });
    expect(report.notes.find((note) => note.code === "same_file")).toMatchObject({ count: 2 });
    const rows = await items();
    expect(rows.map((row) => row["title"])).toEqual([
      "CP00000001",
      "CP00000001",
      "FOLDER A",
      "FOLDER B",
      "ON AIR COPY",
    ]);
    // The copy Caliope plays gives the fields; the hidden copy's category stays out.
    expect(rows.find((row) => row["title"] === "ON AIR COPY")).toMatchObject({
      intro_ms: 2000,
      archived: false,
      categories: ["2000-2009", "2000-2009 > Anderstalig"],
    });
    const kept = await linked(11);
    expect(await linked(10)).toBe(kept);
    expect(await linked(12)).toBe(kept);
    // Spots are one campaign's each, whatever their file.
    expect(await linked(20)).not.toBe(await linked(21));
    const again = await importLibrary(t.db, orgId, library, { now: DAY_ONE });
    expect(again.items).toEqual({ created: 0, updated: 0, unchanged: 5, archived: 0, skipped: 0, joined: 0 });
  });

  test("the copy kept stays kept, also when another copy would now be chosen", async () => {
    const later = withItems(
      library.items.map((row) =>
        row.id === 10 ? { ...row, categoryIds: [17], lastPlayedAt: new Date("2026-12-12T10:00:00Z") } : row,
      ),
    );
    const report = await importLibrary(t.db, orgId, later, { now: DAY_TWO });
    // Only the categories follow the archive copy, which is now under "Anderstalig" too.
    expect(report.items).toMatchObject({ created: 0, updated: 1, unchanged: 4, joined: 0 });
    expect((await items()).find((row) => row["title"] === "ON AIR COPY")).toMatchObject({
      intro_ms: 2000,
      categories: ["2000-2009 > Anderstalig"],
    });
  });

  test("two items an earlier run made of one recording become one: what named either names it", async () => {
    // FOLDER B was moved next to FOLDER A in Caliope; an earlier run gave FOLDER B audio and a play.
    const b = await linked(31);
    await t.admin("update item set media_file_id = $1 where id = $2", [media, b]);
    await t.admin(
      `insert into play (id, org_id, station_id, item_id, started_at, source, source_ref)
       values ($1, $2, $3, $4, $5, 'caliope', '1')`,
      [newId("play"), orgId, stationId, b, DAY_ONE],
    );
    const moved = withItems(library.items.map((row) => (row.id === 31 ? { ...row, folder: "U:\\muziek1980" } : row)));
    const report = await importLibrary(t.db, orgId, moved, { now: DAY_TWO });
    expect(report.items.joined).toBe(1);
    const rows = await items();
    expect(rows.filter((row) => String(row["title"]).startsWith("FOLDER"))).toEqual([
      expect.objectContaining({ title: "FOLDER A", media_file_id: media, plays: 1 }),
    ]);
    expect(await linked(31)).toBe(await linked(30));
    expect(await t.admin("select 1 from item where id = $1", [b])).toEqual([]);
  });

  test("songs Tinbox stores as one audio file are joined, wherever Caliope keeps them", async () => {
    const apart = withItems([
      ...library.items,
      song(40, "COPY ONE", { folder: "U:\\muziek1980", fileName: "Same.mp3", categoryIds: [17] }),
      song(41, "COPY TWO", { folder: "U:\\muziek1990", fileName: "Same.mp3", categoryIds: [11] }),
    ]);
    await importLibrary(t.db, orgId, apart, { now: DAY_TWO });
    const [one, two] = [await linked(40), await linked(41)];
    expect(one).not.toBe(two);
    const other = newId("media");
    await t.admin("insert into media_file (id, org_id, sha256, bytes) values ($1, $2, $3, 1000)", [
      other,
      orgId,
      "d".repeat(64),
    ]);
    await t.admin("update item set media_file_id = $1 where id = any($2)", [other, [one, two]]);
    const report = await importLibrary(t.db, orgId, apart, { now: DAY_TWO });
    expect(report.items.joined).toBe(1);
    expect(await linked(41)).toBe(one);
    expect((await items()).find((row) => row["title"] === "COPY ONE")).toMatchObject({
      categories: ["2000-2009 > Anderstalig", "Nederlandstalig"],
    });
  });
});
