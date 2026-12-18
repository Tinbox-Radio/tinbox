import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { FIXTURE_SCHEMA, FIXTURE_SQL, PROGRAMMING_FIXTURE_SQL } from "./fixture.ts";
import type { CaliopeLibrary, CaliopePlay, CaliopeProgramming } from "./model.ts";
import { readCaliopeLibrary, readCaliopePlays, readCaliopeProgramming } from "./source.ts";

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
      lastPlayedAt: null,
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

describe("reading a Caliope station's programming", () => {
  let t: TestDatabase;
  let programming: CaliopeProgramming;
  const query = (text: string) => t.admin(text);

  const failure = async (window: { timeZone: string; days: number; everyPlayOf?: number[] }): Promise<string> => {
    try {
      await readCaliopePlays(query, window, FIXTURE_SCHEMA).next();
    } catch (error) {
      return String(error);
    }
    return "";
  };

  const playsOf = async (
    days: number,
    timeZone = "Europe/Brussels",
    everyPlayOf: number[] = [],
  ): Promise<CaliopePlay[][]> => {
    const pages: CaliopePlay[][] = [];
    for await (const page of readCaliopePlays(query, { timeZone, days, everyPlayOf }, FIXTURE_SCHEMA)) pages.push(page);
    return pages;
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const statement of [...FIXTURE_SQL, ...PROGRAMMING_FIXTURE_SQL]) await t.admin(statement);
    programming = await readCaliopeProgramming(query, FIXTURE_SCHEMA);
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("commands come with their type, value, length and file", () => {
    expect(programming.commands.find((command) => command.id === 35)).toEqual({
      id: 35,
      type: 8,
      typeName: "News track  (remove both items when not exist)",
      value: 1,
      name: "Belga Nieuws",
      avgLengthMs: 180_000,
      newsFile: "U:\\Nieuws\\Belga\\nieuws.mp3",
    });
    // An empty file name is no file.
    expect(programming.commands.find((command) => command.id === 33)).toMatchObject({
      type: 30,
      value: 14,
      newsFile: null,
    });
  });

  test("a clock's lines come in the order of their counter", () => {
    expect(programming.clocks.map((clock) => [clock.id, clock.name, clock.items.length])).toEqual([
      [1, "Week 09 Belga", 12],
      [2, "Nacht 01-06", 7],
      [3, "Leeg", 0],
    ]);
    // Line 204 was written first but its counter puts it fourth.
    expect(programming.clocks[1]?.items.slice(0, 4)).toEqual([
      { itemId: null, categoryId: null, commandId: 32 },
      { itemId: 25_700, categoryId: null, commandId: null },
      { itemId: null, categoryId: 17, commandId: null },
      { itemId: null, categoryId: null, commandId: 37 },
    ]);
  });

  test("templates, the week and the separations are read", () => {
    expect(programming.templates.map((template) => [template.id, template.name, template.slots.length])).toEqual([
      [1, "Maandag", 24],
      [2, "Zondag", 25],
    ]);
    expect(programming.templates[0]?.slots[6]).toEqual({ hour: 6, minute: 0, clockId: 1 });
    expect(programming.templates[1]?.slots.filter((slot) => slot.hour === 12)).toEqual([
      { hour: 12, minute: 0, clockId: null },
      { hour: 12, minute: 30, clockId: 1 },
    ]);
    expect(programming.week).toHaveLength(7);
    expect(programming.week[6]).toEqual({ licenseId: 1, weekday: 7, templateId: 2 });
    expect({ artist: programming.artistSeparation, title: programming.titleSeparation }).toEqual({
      artist: 3,
      title: 0,
    });
  });

  test("the play log is read in the station's time: every play of the window, and each item's last before it", async () => {
    const [older, recent, ...rest] = await playsOf(90);
    expect(rest).toEqual([]);
    // Before the window: the last play of items that did not play in it. Song 4 did, the spot did.
    expect(older).toEqual([
      { id: 2, itemId: 1, startedAt: new Date("2026-07-01T08:00:00Z"), endedAt: new Date("2026-07-01T08:04:36Z") },
      { id: 1, itemId: 25_700, startedAt: new Date("2026-06-01T10:00:00Z"), endedAt: new Date("2026-06-01T10:00:03Z") },
    ]);
    expect(recent?.map((play) => [play.id, play.itemId, play.startedAt.toISOString()])).toEqual([
      [4, 4, "2026-12-08T07:00:00.500Z"],
      [5, 26_166, "2026-10-25T01:58:33.000Z"],
      [6, 30_000, "2026-12-08T07:04:50.000Z"],
      [7, 26_166, "2026-12-08T08:12:18.000Z"],
    ]);
    // On air while the clocks went back: it ends, on paper, before it started.
    expect(recent?.find((play) => play.id === 5)?.endedAt).toBeNull();
  });

  test("a longer window takes every play, and another time zone moves the times", async () => {
    const all = (await playsOf(365)).flat();
    expect(all.map((play) => play.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const [first] = (await playsOf(365, "UTC")).flat();
    expect(first?.startedAt).toEqual(new Date("2026-06-01T12:00:00Z"));
  });

  test("of the items named, every play is read, however old", async () => {
    // A window of 30 days leaves out the plays of June, July and October.
    expect((await playsOf(30)).map((page) => page.map((play) => play.id))).toEqual([
      [2, 1],
      [4, 6, 7],
    ]);
    // Every play of the spot and of the time signal: neither needs its last play brought along.
    const [older, recent] = await playsOf(30, "Europe/Brussels", [26_166, 25_700]);
    expect(older?.map((play) => play.id)).toEqual([2]);
    expect(recent?.map((play) => play.id)).toEqual([1, 4, 5, 6, 7]);
  });

  test("a time zone or a number of days that could carry SQL is refused", async () => {
    expect(await failure({ timeZone: "UTC'; drop table buma; --", days: 90 })).toContain("not a time zone");
    expect(await failure({ timeZone: "Europe/Brussels", days: 1.5 })).toContain("not a number of days");
    expect(await failure({ timeZone: "Europe/Brussels", days: -1 })).toContain("not a number of days");
    expect(await failure({ timeZone: "Europe/Brussels", days: 90, everyPlayOf: [1.5] })).toContain("not a list");
    expect(await failure({ timeZone: "Europe/Brussels", days: 90, everyPlayOf: [Number.NaN] })).toContain("not a list");
  });
});
