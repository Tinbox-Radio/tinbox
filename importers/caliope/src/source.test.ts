import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { FIXTURE_SCHEMA, FIXTURE_SQL } from "./fixture.ts";
import type { CaliopeLibrary } from "./model.ts";
import { readCaliopeLibrary } from "./source.ts";

/** Reads a small Caliope database, built in a schema of the test database, with the real queries. */
describe("reading a Caliope database", () => {
  let t: TestDatabase;
  let library: CaliopeLibrary;

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const statement of FIXTURE_SQL) await t.admin(statement);
    library = await readCaliopeLibrary((text) => t.admin(text), FIXTURE_SCHEMA);
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("categories come with their parent", () => {
    expect(library.categories).toEqual([
      { id: 1, name: "2000-2009", parentId: null },
      { id: 9, name: "Jingles", parentId: null },
      { id: 12, name: "Reclame", parentId: null },
      { id: 17, name: "Anderstalig", parentId: 1 },
      { id: 27, name: "Tijdsein", parentId: 9 },
      { id: 30, name: "Reclame", parentId: 9 },
    ]);
  });

  test("day parts carry seven days of 24 hours, Monday first", () => {
    expect(library.dayParts.map((part) => part.name)).toEqual(["Afternoon", "All day", "Never"]);
    expect(library.dayParts[0]?.days).toEqual(Array<string>(7).fill("000000000000111111000000"));
  });

  test("grids list their columns in their own order", () => {
    expect(library.grids.map((grid) => [grid.name, grid.columns.map((column) => column.name)])).toEqual([
      ["TEMPO", ["Snel", "Medium"]],
      ["RATING", ["NO STARS", "4 STARS", "5 STARS"]],
      ["LANGUAGE", ["Engels", "Nederlands"]],
    ]);
  });

  test("an item comes with its file, artists in order, categories and grid columns", () => {
    expect(library.items.find((row) => row.id === 4)).toEqual({
      id: 4,
      name: "BLACK VELVET",
      type: "Standard",
      preroll: 380,
      intro: 22_861,
      outro: 6719,
      nextpoint: -5941,
      postroll: 11_721,
      length: 291_332,
      year: 1989,
      hidden: false,
      mediaId: "",
      album: "",
      dayPartId: 1,
      mood: 102,
      createdAt: new Date("2021-03-04T10:00:00Z"),
      folder: "u:\\muziek1",
      fileName: "Alanah Myles - Black Velvet.mp3",
      artists: ["ALANAH MYLES"],
      categoryIds: [17],
      gridColumnIds: [63, 65],
    });
    // `ordering` decides, not the order the rows were written in.
    expect(library.items.find((row) => row.id === 155)?.artists).toEqual(["KATRINA", "THE WAVES"]);
  });

  test("an item without a sound file is still read", () => {
    expect(library.items.find((row) => row.id === 25_927)).toMatchObject({
      type: "Commercial",
      hidden: true,
      folder: null,
      fileName: null,
    });
  });

  test("every item is read, and unused sound files are counted", () => {
    expect(library.items.map((row) => row.id)).toEqual([1, 4, 155, 25_700, 25_927, 26_166]);
    expect(library.unusedSoundFiles).toBe(1);
  });

  test("a schema name that could carry SQL is refused", async () => {
    const attempt = readCaliopeLibrary((text) => t.admin(text), "public; drop table item");
    expect(
      await attempt.then(
        () => null,
        (error: unknown) => String(error),
      ),
    ).toContain("not a schema name");
  });
});
