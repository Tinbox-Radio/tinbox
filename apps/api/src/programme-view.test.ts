import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { addDays, poolKey, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, giveAudio, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Start = z.object({ kind: z.enum(["follow", "fixed", "soft"]), offsetMs: z.number().optional() });
/** A tune around a break: what it is called, how long it plays and why it cannot, when it cannot. */
const Tune = z.strictObject({
  itemId: z.string(),
  title: z.string(),
  lengthMs: z.number(),
  problem: z.string().nullable(),
});
const Programme = z.strictObject({
  clocks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      archived: z.boolean(),
      elements: z.array(z.looseObject({ kind: z.string(), start: Start })),
    }),
  ),
  dayTemplates: z.array(z.object({ id: z.string(), name: z.string(), hours: z.array(z.string().nullable()) })),
  week: z.array(z.string().nullable()),
  specialDays: z.array(z.object({ day: z.string(), templateId: z.string() })),
  rules: z.object({
    artistSeparationMin: z.number(),
    titleSeparationMin: z.number(),
    rotationSpreadPct: z.number(),
    enforceDayParts: z.boolean(),
  }),
  items: z.record(
    z.string(),
    z.strictObject({
      title: z.string(),
      kind: z.string(),
      artists: z.array(z.string()),
      lengthMs: z.number().nullable(),
      problem: z.string().nullable(),
    }),
  ),
  feeds: z.record(
    z.string(),
    z.strictObject({ name: z.string(), kind: z.string(), lengthMs: z.number(), archived: z.boolean() }),
  ),
  breakTypes: z.record(
    z.string(),
    z.strictObject({
      name: z.string(),
      expectedMs: z.number(),
      lengthMs: z.number(),
      maxSpots: z.number().nullable(),
      maxMs: z.number().nullable(),
      positions: z.array(z.string()),
      opensWith: Tune.nullable(),
      closesWith: Tune.nullable(),
      adSourceId: z.string().nullable(),
      archived: z.boolean(),
    }),
  ),
  adSources: z.record(z.string(), z.strictObject({ name: z.string(), format: z.string() })),
  categories: z.record(z.string(), z.strictObject({ name: z.string() })),
  pools: z.record(
    z.string(),
    z.strictObject({ items: z.number(), typicalMs: z.number().nullable(), kind: z.string().nullable() }),
  ),
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ZONE = "Europe/Brussels";

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

describe("a station's programme on one page", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let viewer: Person;
  let elsewhere: Person;
  let outsider: Person;
  let music: string;
  let hits: string;
  let gold: string;
  let empty: string;
  let timeSignal: string;
  let bed: string;
  let news: string;
  let adBreak: string;
  let oldBreak: string;
  let fedBreak: string;
  let network: string;
  let adsOpen: string;
  let adsClose: string;
  let daytime: string;
  let night: string;
  let weekday: string;
  let today: string;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });
  const read = async (station: string, person: Person): Promise<z.output<typeof Programme>> => {
    const reply = await at(station, person).get("/programme");
    if (reply.status !== 200) throw new Error(`the programme answered ${reply.status}`);
    return Programme.parse(reply.body);
  };

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("dune");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    second = await station("second");
    viewer = await api.newMember(org, "viewer@dune.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@dune.test", [{ stationId: second, role: "viewer" }]);
    outsider = (await api.newOrg("polder")).owner;

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    music = await library("/categories", { name: "Music" });
    hits = await library("/categories", { name: "Hits", parentId: music });
    gold = await library("/categories", { name: "Gold", parentId: music });
    empty = await library("/categories", { name: "Still to fill" });
    const song = async (title: string, categoryId: string, lengthMs: number | null): Promise<string> => {
      const id = await library("/items", {
        kind: "song",
        title,
        artists: ["The Tidelines"],
        categoryIds: [categoryId],
      });
      if (lengthMs !== null) await giveAudio(api, org.orgId, id, lengthMs);
      return id;
    };
    await song("Harbour Wall", hits, 3 * MINUTE);
    await song("Glass Kites", hits, 3 * MINUTE + 20 * SECOND);
    await song("Second Wind", hits, 3 * MINUTE + 40 * SECOND);
    await song("Tin Roof Rain", gold, 4 * MINUTE);
    // Neither of these can be picked: one has no audio, the other is put away.
    await song("Paper Boats", hits, null);
    const away = await song("Deck Chairs", gold, 9 * MINUTE);
    const put = await api.call("PATCH", `/api/orgs/${org.orgId}/library/items/${away}`, {
      cookie: org.owner.cookie,
      body: { archived: true },
    });
    if (put.status !== 200) throw new Error(`putting an item away answered ${put.status}`);

    const jingle = async (title: string, lengthMs: number | null): Promise<string> => {
      const id = await library("/items", { kind: "jingle", title });
      if (lengthMs !== null) await giveAudio(api, org.orgId, id, lengthMs);
      return id;
    };
    timeSignal = await jingle("Time signal", 10 * SECOND);
    bed = await jingle("Weather bed", null);
    const newsIntro = await jingle("News intro", 5 * SECOND);
    adsOpen = await jingle("Ads open", 4 * SECOND);
    adsClose = await jingle("Ads close", null);

    const owner = at(main, org.owner);
    news = made(
      await owner.send("POST", "/feeds", {
        name: "News",
        kind: "news",
        expectedMs: 3 * MINUTE,
        introItemId: newsIntro,
      }),
    );
    adBreak = made(
      await owner.send("POST", "/break-types", { name: "After the news", expectedMs: MINUTE, openItemId: adsOpen }),
    );
    oldBreak = made(
      await owner.send("POST", "/break-types", {
        name: "Late night",
        expectedMs: 2 * MINUTE,
        maxSpots: 3,
        maxMs: 90 * SECOND,
        closeItemId: adsClose,
        positions: ["first", "last"],
      }),
    );
    // A break type another planner fills: its spots come in with that planner's daily file.
    fedBreak = made(await owner.send("POST", "/break-types", { name: "Network", expectedMs: MINUTE }));
    network = made(
      await owner.send("POST", "/ads/sources", {
        name: "Network ads",
        format: "onair_spots",
        breaks: [{ key: "15", breakTypeId: fedBreak }],
      }),
    );
    const away2 = await owner.send("PATCH", `/break-types/${oldBreak}`, { archived: true });
    if (away2.status !== 200) throw new Error(`putting a break type away answered ${away2.status}`);

    daytime = made(
      await owner.send("POST", "/clocks", {
        name: "Daytime",
        elements: [
          { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
          { kind: "bulletin", feedId: news },
          { kind: "break", breakTypeId: adBreak },
          { kind: "category", categoryIds: [hits] },
          { kind: "category", categoryIds: [gold, hits] },
          { kind: "item", itemId: bed, start: { kind: "soft", offsetMs: 30 * MINUTE } },
          { kind: "category", categoryIds: [music] },
          { kind: "category", categoryIds: [empty] },
        ],
      }),
    );
    night = made(
      await owner.send("POST", "/clocks", {
        name: "Night",
        elements: [{ kind: "category", categoryIds: [hits, gold] }],
        archived: true,
      }),
    );
    const hours = Array.from({ length: 24 }, (_, hour) => (hour < 6 ? night : daytime));
    weekday = made(await owner.send("POST", "/day-templates", { name: "Weekday", hours }));
    const week = await owner.send("PUT", "/week", { days: [weekday, weekday, weekday, weekday, weekday, null, null] });
    if (week.status !== 200) throw new Error(`setting the week answered ${week.status}`);
    today = wallTime(api.now().getTime(), ZONE).day;
    for (const day of [addDays(today, -1), addDays(today, 1), addDays(today, 30)]) {
      const special = await owner.send("PUT", `/special-days/${day}`, { templateId: weekday });
      if (special.status !== 200) throw new Error(`setting a special day answered ${special.status}`);
    }
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("everybody who sees the station reads it: the clocks, the days, the week and the rules", async () => {
    const programme = await read(main, viewer);
    expect(programme.clocks.map((clock) => [clock.name, clock.archived])).toEqual([
      ["Daytime", false],
      ["Night", true],
    ]);
    expect(programme.clocks[0]?.elements.map((element) => [element.kind, element.start.kind])).toEqual([
      ["item", "fixed"],
      ["bulletin", "follow"],
      ["break", "follow"],
      ["category", "follow"],
      ["category", "follow"],
      ["item", "soft"],
      ["category", "follow"],
      ["category", "follow"],
    ]);
    expect(programme.dayTemplates).toEqual([
      { id: weekday, name: "Weekday", hours: Array.from({ length: 24 }, (_, hour) => (hour < 6 ? night : daytime)) },
    ]);
    expect(programme.week).toEqual([weekday, weekday, weekday, weekday, weekday, null, null]);
    expect(programme.rules).toEqual({
      artistSeparationMin: 60,
      titleSeparationMin: 120,
      rotationSpreadPct: 10,
      enforceDayParts: true,
    });
  });

  test("a special day that is over is not told any more", async () => {
    const programme = await read(main, viewer);
    expect(programme.specialDays.map((special) => special.day)).toEqual([addDays(today, 1), addDays(today, 30)]);
    expect(programme.specialDays.every((special) => special.templateId === weekday)).toBe(true);
  });

  test("what the clocks name comes along by name and by length", async () => {
    const programme = await read(main, viewer);
    // Only the items the clocks name themselves; the jingles around a bulletin or a break are in its length.
    expect(Object.keys(programme.items).toSorted()).toEqual([timeSignal, bed].toSorted());
    expect(programme.items[timeSignal]).toEqual({
      title: "Time signal",
      kind: "jingle",
      artists: [],
      lengthMs: 10 * SECOND,
      problem: null,
    });
    expect(programme.items[bed]).toEqual({
      title: "Weather bed",
      kind: "jingle",
      artists: [],
      lengthMs: null,
      problem: "no_audio",
    });
    expect(programme.feeds).toEqual({
      [news]: { name: "News", kind: "news", lengthMs: 5 * SECOND + 3 * MINUTE, archived: false },
    });
    // Every break type of the station, also one that no clock names and one that is put away,
    // with what a break of it may hold, the tunes around it and where its spots come from. What
    // its spots usually take is said apart from the length a break is planned with, tunes included.
    expect(programme.breakTypes).toEqual({
      [adBreak]: {
        name: "After the news",
        expectedMs: MINUTE,
        lengthMs: 4 * SECOND + MINUTE,
        maxSpots: null,
        maxMs: null,
        positions: ["first", "second", "last"],
        opensWith: { itemId: adsOpen, title: "Ads open", lengthMs: 4 * SECOND, problem: null },
        closesWith: null,
        adSourceId: null,
        archived: false,
      },
      [oldBreak]: {
        name: "Late night",
        expectedMs: 2 * MINUTE,
        lengthMs: 2 * MINUTE,
        maxSpots: 3,
        maxMs: 90 * SECOND,
        positions: ["first", "last"],
        opensWith: null,
        // A tune without audio says so: the break plays without it.
        closesWith: { itemId: adsClose, title: "Ads close", lengthMs: 0, problem: "no_audio" },
        adSourceId: null,
        archived: true,
      },
      [fedBreak]: {
        name: "Network",
        expectedMs: MINUTE,
        lengthMs: MINUTE,
        maxSpots: null,
        maxMs: null,
        positions: ["first", "second", "last"],
        opensWith: null,
        closesWith: null,
        adSourceId: network,
        archived: false,
      },
    });
    expect(programme.adSources).toEqual({ [network]: { name: "Network ads", format: "onair_spots" } });
    expect(programme.categories).toEqual({
      [hits]: { name: "Hits" },
      [gold]: { name: "Gold" },
      [music]: { name: "Music" },
      [empty]: { name: "Still to fill" },
    });
  });

  test("a slot's pool is counted as the generator counts it: what can be picked, in the categories and below them", async () => {
    const programme = await read(main, viewer);
    expect(programme.pools).toEqual({
      // Paper Boats has no audio.
      [poolKey([hits])]: { items: 3, typicalMs: 3 * MINUTE + 20 * SECOND, kind: "song" },
      // The same pool for both slots that name these two, in either order; Deck Chairs is put away.
      [poolKey([hits, gold])]: { items: 4, typicalMs: 3 * MINUTE + 20 * SECOND, kind: "song" },
      // A parent draws from its children.
      [poolKey([music])]: { items: 4, typicalMs: 3 * MINUTE + 20 * SECOND, kind: "song" },
      [poolKey([empty])]: { items: 0, typicalMs: null, kind: null },
    });
  });

  test("a pool is counted for any set of categories, also one no clock names yet", async () => {
    const pool = async (ids: readonly string[], person = viewer) =>
      at(main, person).get(`/programme/pool?categories=${ids.join(",")}`);
    // What the programme says of a set a clock names, this says too.
    expect((await pool([gold, hits])).body).toEqual({ items: 4, typicalMs: 3 * MINUTE + 20 * SECOND, kind: "song" });
    // No clock picks from Gold alone.
    expect((await read(main, viewer)).pools[poolKey([gold])]).toBeUndefined();
    const alone = await pool([gold]);
    expect(alone.status).toBe(200);
    expect(alone.body).toMatchObject({ items: 1, kind: "song" });
    expect((await pool([empty])).body).toEqual({ items: 0, typicalMs: null, kind: null });
    // A category that is not there has nothing in it.
    expect((await pool(["cat_00000000000000000000000000"])).body).toEqual({ items: 0, typicalMs: null, kind: null });

    expect((await at(main, viewer).get("/programme/pool")).status).toBe(400);
    expect((await pool([])).status).toBe(400);
    expect((await pool(["hits"])).status).toBe(400);
    expect((await pool([gold, gold])).status).toBe(400);
    expect((await pool([gold], elsewhere)).status).toBe(404);
  });

  test("a station that has nothing yet says so with empty lists and the rules it starts with", async () => {
    expect(await read(second, elsewhere)).toEqual({
      clocks: [],
      dayTemplates: [],
      week: [null, null, null, null, null, null, null],
      specialDays: [],
      rules: { artistSeparationMin: 60, titleSeparationMin: 120, rotationSpreadPct: 10, enforceDayParts: true },
      items: {},
      feeds: {},
      breakTypes: {},
      adSources: {},
      categories: {},
      pools: {},
    });
  });

  test("a station is there only for who has a role at it", async () => {
    expect((await at(main, elsewhere).get("/programme")).status).toBe(404);
    expect((await at(main, outsider).get("/programme")).status).toBe(404);
    expect((await api.call("GET", `/api/orgs/${org.orgId}/stations/${main}/programme`)).status).toBe(401);
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
