import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { createTestApp, type Person, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Item = z.object({
  id: z.string(),
  title: z.string(),
  artists: z.array(z.object({ id: z.string(), name: z.string() })),
  categoryIds: z.array(z.string()),
  attributes: z.record(z.string(), z.string()),
  archived: z.boolean(),
});
const Items = z.object({ items: z.array(Item), total: z.number() });
const Attribute = z.object({ id: z.string(), values: z.array(z.object({ id: z.string(), name: z.string() })) });
const Categories = z.object({
  categories: z.array(
    z.object({ id: z.string(), name: z.string(), parentId: z.string().nullable(), items: z.number() }),
  ),
});
const Artists = z.object({ artists: z.array(z.object({ id: z.string(), name: z.string(), items: z.number() })) });

const sha = (digit: string) => digit.repeat(64);

const ALWAYS = "1".repeat(168);
const NIGHTS = "111111000000000000000000".repeat(7);

describe("the library", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let programmer: Person;
  let viewer: Person;
  let bare: Person;

  const as = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/library${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/library${path}`, { cookie: person.cookie, body }),
  });

  const make = async (path: string, body: unknown): Promise<string> => {
    const reply = await as(programmer).send("POST", path, body);
    if (reply.status !== 201) throw new Error(`POST ${path} answered ${reply.status}: ${JSON.stringify(reply.body)}`);
    return Id.parse(reply.body).id;
  };

  const titles = async (query: string): Promise<string[]> => {
    const reply = await as(viewer).get(`/items?${query}`);
    if (reply.status !== 200) throw new Error(`GET /items?${query} answered ${reply.status}`);
    return Items.parse(reply.body).items.map((item) => item.title);
  };

  /** Stores a file for the organisation the way the ingest does, and points items at it. */
  const storeAudio = async (
    digit: string,
    ofItems: string[],
    analysed: { durationMs: number | null; loudnessLufs: number | null; faults: string[]; format?: unknown } | null,
  ): Promise<void> => {
    const id = `med_${digit.repeat(26)}`;
    await api.t.admin(
      `insert into media_file (id, org_id, sha256, bytes, original_name, analysis, analysis_version, analysed_at,
                               duration_ms, loudness_lufs, faults)
       values ($1, $2, $3, 4096, 'file.mp3', $4, $5, $6, $7, $8, $9)`,
      [
        id,
        org.orgId,
        sha(digit),
        analysed ? { kind: "measured", ...(analysed.format === undefined ? {} : { format: analysed.format }) } : null,
        analysed ? 1 : null,
        analysed ? new Date("2026-12-09T09:00:00Z") : null,
        analysed?.durationMs ?? null,
        analysed?.loudnessLufs ?? null,
        analysed?.faults ?? [],
      ],
    );
    await api.t.admin(`update item set media_file_id = $1 where org_id = $2 and title = any($3)`, [
      id,
      org.orgId,
      ofItems,
    ]);
  };

  // A small library every test can lean on.
  let decade: string; // category "2000-2009"
  let dutch: string; // category "Dutch" below it
  let jingles: string; // category "Jingles"
  let language: { id: string; nl: string; en: string };
  let nights: string; // day part
  let binnen: string; // item

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("coast");
    const station = await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
      cookie: org.owner.cookie,
      body: { name: "Main", slug: "main", timezone: "Europe/Brussels" },
    });
    const stationId = Id.parse(station.body).id;
    programmer = await api.newMember(org, "programmer@coast.test", [{ stationId, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@coast.test", [{ stationId, role: "viewer" }]);
    bare = await api.newMember(org, "bare@coast.test");

    decade = await make("/categories", { name: "2000-2009" });
    dutch = await make("/categories", { name: "Dutch", parentId: decade });
    jingles = await make("/categories", { name: "Jingles" });
    nights = await make("/day-parts", { name: "Nights", hours: NIGHTS });
    const created = await as(programmer).send("POST", "/attributes", {
      name: "Language",
      values: ["Dutch", "English"],
    });
    const attribute = Attribute.parse(created.body);
    language = { id: attribute.id, nl: attribute.values[0]?.id ?? "", en: attribute.values[1]?.id ?? "" };

    binnen = await make("/items", {
      kind: "song",
      title: "Binnen",
      artists: ["Marco Borsato"],
      categoryIds: [dutch],
      attributes: { [language.id]: language.nl },
      year: 2002,
      album: "Luid en duidelijk",
      cues: { inMs: 0, introMs: 31_648, segueMs: 270_270, outMs: 276_000 },
    });
    await make("/items", {
      kind: "song",
      title: "Eye in the Sky",
      artists: ["Alan Parsons Project"],
      categoryIds: [decade],
      attributes: { [language.id]: language.en },
      year: 1982,
    });
    await make("/items", { kind: "song", title: "Café del Mar 100%", artists: ["Energy 52", "Beyoncé"], year: 1993 });
    await make("/items", { kind: "jingle", title: "Top of the hour", categoryIds: [jingles], dayPartId: nights });
    await make("/items", { kind: "spot", title: "Juwelen Zeester", code: "CP00000331" });
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("who may do what", () => {
    test("every station role reads the library; a member without a role does not", async () => {
      for (const path of ["/items", "/categories", "/artists", "/day-parts", "/attributes", `/items/${binnen}`]) {
        expect({ path, status: (await as(viewer).get(path)).status }).toEqual({ path, status: 200 });
        expect({ path, status: (await as(bare).get(path)).status }).toEqual({ path, status: 403 });
      }
    });

    test("a viewer changes nothing", async () => {
      const attempts: [string, string, unknown][] = [
        ["POST", "/items", { kind: "song", title: "Nope" }],
        ["PATCH", `/items/${binnen}`, { title: "Nope" }],
        ["POST", "/categories", { name: "Nope" }],
        ["PATCH", `/categories/${decade}`, { name: "Nope" }],
        ["DELETE", `/categories/${jingles}`, undefined],
        ["POST", "/day-parts", { name: "Nope", hours: ALWAYS }],
        ["PATCH", `/day-parts/${nights}`, { name: "Nope" }],
        ["DELETE", `/day-parts/${nights}`, undefined],
        ["POST", "/attributes", { name: "Nope" }],
        ["PATCH", `/attributes/${language.id}`, { name: "Nope" }],
        ["DELETE", `/attributes/${language.id}`, undefined],
      ];
      for (const [method, path, body] of attempts) {
        const reply = await as(viewer).send(method, path, body);
        expect({ method, path, status: reply.status }).toEqual({ method, path, status: 403 });
      }
    });

    test("the organisation view lists what the caller may do with the library", async () => {
      const permissions = async (person: Person): Promise<unknown> => {
        const view = await api.call("GET", `/api/orgs/${org.orgId}`, { cookie: person.cookie });
        return z.object({ permissions: z.array(z.string()) }).parse(view.body).permissions;
      };
      expect(await permissions(org.owner)).toEqual([
        "org.manage",
        "library.view",
        "library.edit",
        "ads.view",
        "ads.edit",
      ]);
      expect(await permissions(programmer)).toEqual(["library.view", "library.edit", "ads.view"]);
      expect(await permissions(viewer)).toEqual(["library.view"]);
      expect(await permissions(bare)).toEqual([]);
    });
  });

  describe("items", () => {
    test("an item comes back whole", async () => {
      const reply = await as(viewer).get(`/items/${binnen}`);
      expect(reply).toMatchObject({
        status: 200,
        body: {
          id: binnen,
          kind: "song",
          title: "Binnen",
          artists: [{ name: "Marco Borsato" }],
          categoryIds: [dutch],
          attributes: { [language.id]: language.nl },
          year: 2002,
          album: "Luid en duidelijk",
          code: null,
          dayPartId: null,
          cues: { inMs: 0, introMs: 31_648, outroMs: null, segueMs: 270_270, outMs: 276_000, source: "manual" },
          audio: null,
          archived: false,
        },
      });
    });

    test("an item without cue points says so with null", async () => {
      const [first] = Items.parse((await as(viewer).get("/items?kind=spot")).body).items;
      expect(await as(viewer).get(`/items/${first?.id}`)).toMatchObject({ body: { cues: null, code: "CP00000331" } });
    });

    test("artists are matched by name, whatever the case or accents, and never made twice", async () => {
      const id = await make("/items", {
        kind: "song",
        title: "Halo",
        artists: ["BEYONCE", "beyoncé", " Marco  Borsato "],
      });
      const item = Item.parse((await as(viewer).get(`/items/${id}`)).body);
      // The spelling first used stays; the repeated name counts once.
      expect(item.artists.map((artist) => artist.name)).toEqual(["Beyoncé", "Marco Borsato"]);
      const [rows] = await api.t.admin("select count(*)::int as n from artist where org_id = $1", [org.orgId]);
      expect(rows).toEqual({ n: 4 });
    });

    test("an item needs a kind and a title, and nothing unknown", async () => {
      for (const body of [
        { title: "No kind" },
        { kind: "song" },
        { kind: "song", title: "   " },
        // Only accents: nothing is left to match the title on.
        { kind: "song", title: "\u0301\u0300" },
        { kind: "podcast", title: "X" },
        { kind: "song", title: "X", year: 12 },
        { kind: "song", title: "X", artists: [""] },
        { kind: "song", title: "X", categoryIds: ["not-an-id"] },
        { kind: "song", title: "X", surprise: true },
      ]) {
        const reply = await as(programmer).send("POST", "/items", body);
        expect({ body, status: reply.status }).toEqual({ body, status: 400 });
      }
    });

    test("cue points must be in order", async () => {
      for (const cues of [
        { inMs: 5000, outMs: 5000 },
        { inMs: 5000, outMs: 100 },
        { inMs: 1000, introMs: 500, outMs: 9000 },
        { segueMs: 9001, outMs: 9000 },
        { inMs: -1 },
        { inMs: 1.5 },
        { fadeMs: 3 },
      ]) {
        const reply = await as(programmer).send("POST", "/items", { kind: "song", title: "X", cues });
        expect({ cues, status: reply.status }).toEqual({ cues, status: 400 });
      }
    });

    test("naming a category, day part or value that does not exist is a 400 that says which", async () => {
      const cases: [Record<string, unknown>, string][] = [
        [{ categoryIds: ["cat_00000000000000000000000000"] }, "categoryIds"],
        [{ dayPartId: "dpt_00000000000000000000000000" }, "dayPartId"],
        [{ attributes: { [language.id]: "atv_00000000000000000000000000" } }, "attributes"],
      ];
      for (const [extra, path] of cases) {
        const reply = await as(programmer).send("POST", "/items", { kind: "song", title: "X", ...extra });
        expect(reply).toMatchObject({ status: 400, body: { error: { code: "invalid_request", issues: [{ path }] } } });
      }
      // Nothing of the refused items stayed behind.
      expect(await titles("q=x")).toEqual([]);
    });

    test("a patch changes only what it names", async () => {
      const id = await make("/items", {
        kind: "song",
        title: "Draft",
        artists: ["Someone"],
        categoryIds: [decade],
        attributes: { [language.id]: language.en },
        year: 2001,
        cues: { inMs: 10, outMs: 2000 },
      });
      api.advance(60_000);
      const renamed = await as(programmer).send("PATCH", `/items/${id}`, { title: "Final" });
      expect(renamed).toMatchObject({
        status: 200,
        body: {
          title: "Final",
          artists: [{ name: "Someone" }],
          categoryIds: [decade],
          attributes: { [language.id]: language.en },
          year: 2001,
          cues: { inMs: 10, outMs: 2000, source: "manual" },
        },
      });
      const cleared = await as(programmer).send("PATCH", `/items/${id}`, {
        artists: [],
        categoryIds: [dutch, jingles],
        attributes: { [language.id]: null },
        year: null,
        cues: null,
        dayPartId: nights,
        kind: "promo",
      });
      expect(cleared.body).toMatchObject({
        title: "Final",
        kind: "promo",
        artists: [],
        attributes: {},
        year: null,
        cues: null,
        dayPartId: nights,
      });
      expect(Item.parse(cleared.body).categoryIds.toSorted()).toEqual([dutch, jingles].toSorted());
      const stamps = z.object({ createdAt: z.string(), updatedAt: z.string() }).parse(cleared.body);
      expect(Date.parse(stamps.updatedAt) - Date.parse(stamps.createdAt)).toBe(60_000);
      await as(programmer).send("PATCH", `/items/${id}`, { archived: true });
    });

    test("an archived item leaves the list and can come back", async () => {
      const id = await make("/items", { kind: "song", title: "Old hit" });
      expect(await as(programmer).send("PATCH", `/items/${id}`, { archived: true })).toMatchObject({
        body: { archived: true },
      });
      expect(await titles("q=old+hit")).toEqual([]);
      expect(await titles("q=old+hit&archived=only")).toEqual(["Old hit"]);
      expect(await titles("q=old+hit&archived=include")).toEqual(["Old hit"]);
      expect(await as(programmer).send("PATCH", `/items/${id}`, { archived: false })).toMatchObject({
        body: { archived: false },
      });
      expect(await titles("q=old+hit")).toEqual(["Old hit"]);
      await as(programmer).send("PATCH", `/items/${id}`, { archived: true });
    });

    test("an unknown item is not found", async () => {
      expect((await as(programmer).get("/items/itm_00000000000000000000000000")).status).toBe(404);
      expect((await as(programmer).send("PATCH", "/items/itm_00000000000000000000000000", { title: "X" })).status).toBe(
        404,
      );
    });
  });

  describe("finding items", () => {
    test("the list is sorted by title and counts everything that matches", async () => {
      const reply = Items.parse((await as(viewer).get("/items?limit=2")).body);
      expect(reply.items.map((item) => item.title)).toEqual(["Binnen", "Café del Mar 100%"]);
      expect(reply.total).toBe(6);
      const next = Items.parse((await as(viewer).get("/items?limit=2&offset=2")).body);
      expect(next.items.map((item) => item.title)).toEqual(["Eye in the Sky", "Halo"]);
    });

    test("words are looked for in the title, the artists and the code, in any order", async () => {
      expect(await titles("q=borsato")).toEqual(["Binnen", "Halo"]);
      expect(await titles("q=binnen+BORSATO")).toEqual(["Binnen"]);
      expect(await titles("q=parsons+sky")).toEqual(["Eye in the Sky"]);
      expect(await titles("q=cp0000")).toEqual(["Juwelen Zeester"]);
      expect(await titles("q=borsato+sky")).toEqual([]);
    });

    test("accents do not matter, and % and _ are ordinary characters", async () => {
      expect(await titles("q=cafe")).toEqual(["Café del Mar 100%"]);
      expect(await titles("q=BEYONCÉ+del")).toEqual(["Café del Mar 100%"]);
      expect(await titles(`q=${encodeURIComponent("100%")}`)).toEqual(["Café del Mar 100%"]);
      expect(await titles(`q=${encodeURIComponent("%")}`)).toEqual(["Café del Mar 100%"]);
      expect(await titles("q=_")).toEqual([]);
    });

    test("by kind, by artist, and by category with everything below it", async () => {
      expect(await titles("kind=jingle")).toEqual(["Top of the hour"]);
      expect(await titles(`categoryId=${dutch}`)).toEqual(["Binnen"]);
      expect(await titles(`categoryId=${decade}`)).toEqual(["Binnen", "Eye in the Sky"]);
      const artists = Artists.parse((await as(viewer).get("/artists?q=beyonce")).body).artists;
      expect(await titles(`artistId=${artists[0]?.id}`)).toEqual(["Café del Mar 100%", "Halo"]);
    });

    test("by year, oldest first, items without a year last; and newest first", async () => {
      expect(await titles("sort=year&kind=song")).toEqual(["Eye in the Sky", "Café del Mar 100%", "Binnen", "Halo"]);
      expect((await titles("sort=newest")).at(-1)).toBe("Binnen");
    });

    test("no item has audio yet, so all of them miss it", async () => {
      expect(Items.parse((await as(viewer).get("/items?audio=missing")).body).total).toBe(6);
      expect(Items.parse((await as(viewer).get("/items?audio=present")).body).total).toBe(0);
    });

    test("a query that makes no sense is refused", async () => {
      for (const query of [
        "limit=0",
        "limit=500",
        "offset=-1",
        "kind=podcast",
        "categoryId=nope",
        "sort=random",
        "x=1",
      ]) {
        expect({ query, status: (await as(viewer).get(`/items?${query}`)).status }).toEqual({ query, status: 400 });
      }
    });
  });

  describe("categories", () => {
    test("the list is a tree with the number of live items in each", async () => {
      const { categories } = Categories.parse((await as(viewer).get("/categories")).body);
      expect(categories.map(({ name, parentId, items }) => ({ name, parentId, items }))).toEqual([
        { name: "2000-2009", parentId: null, items: 1 },
        { name: "Dutch", parentId: decade, items: 1 },
        { name: "Jingles", parentId: null, items: 1 },
      ]);
    });

    test("a name is taken only under the same parent", async () => {
      expect(await as(programmer).send("POST", "/categories", { name: "DUTCH", parentId: decade })).toMatchObject({
        status: 409,
        body: { error: { code: "name_taken" } },
      });
      expect(await as(programmer).send("POST", "/categories", { name: "jingles" })).toMatchObject({ status: 409 });
      const nineties = await make("/categories", { name: "1990-1999" });
      const other = await make("/categories", { name: "Dutch", parentId: nineties });
      expect((await as(programmer).send("DELETE", `/categories/${other}`)).status).toBe(204);
      expect((await as(programmer).send("DELETE", `/categories/${nineties}`)).status).toBe(204);
    });

    test("a category moves and is renamed, but never below itself", async () => {
      const temp = await make("/categories", { name: "Temp" });
      expect(
        await as(programmer).send("PATCH", `/categories/${temp}`, { name: "Seasonal", parentId: dutch }),
      ).toMatchObject({
        status: 200,
        body: { id: temp, name: "Seasonal", parentId: dutch },
      });
      // decade > dutch > temp: neither decade nor dutch may move below temp, nor temp below itself.
      for (const [id, parentId] of [
        [decade, temp],
        [dutch, temp],
        [temp, temp],
      ]) {
        const reply = await as(programmer).send("PATCH", `/categories/${id}`, { parentId });
        expect(reply).toMatchObject({ status: 400, body: { error: { issues: [{ path: "parentId" }] } } });
      }
      expect(await as(programmer).send("PATCH", `/categories/${temp}`, { parentId: null })).toMatchObject({
        body: { parentId: null },
      });
      expect(
        await as(programmer).send("PATCH", `/categories/${temp}`, { parentId: "cat_00000000000000000000000000" }),
      ).toMatchObject({ status: 400, body: { error: { issues: [{ path: "parentId" }] } } });
      expect((await as(programmer).send("DELETE", `/categories/${temp}`)).status).toBe(204);
    });

    test("a category with items or sub-categories stays", async () => {
      for (const id of [decade, dutch]) {
        expect(await as(programmer).send("DELETE", `/categories/${id}`)).toMatchObject({
          status: 409,
          body: { error: { code: "category_in_use" } },
        });
      }
      expect((await as(programmer).send("DELETE", "/categories/cat_00000000000000000000000000")).status).toBe(404);
    });
  });

  describe("artists", () => {
    test("the list counts live items and searches by name", async () => {
      const all = Artists.parse((await as(viewer).get("/artists")).body).artists;
      expect(all.map(({ name, items }) => ({ name, items }))).toEqual([
        { name: "Alan Parsons Project", items: 1 },
        { name: "Beyoncé", items: 2 },
        { name: "Energy 52", items: 1 },
        { name: "Marco Borsato", items: 2 },
        { name: "Someone", items: 0 },
      ]);
      const found = Artists.parse((await as(viewer).get("/artists?q=PARSONS+alan")).body).artists;
      expect(found.map((artist) => artist.name)).toEqual(["Alan Parsons Project"]);
    });

    test("an artist is renamed once, for every item", async () => {
      const [parsons] = Artists.parse((await as(viewer).get("/artists?q=parsons")).body).artists;
      expect(
        await as(programmer).send("PATCH", `/artists/${parsons?.id}`, { name: "The Alan Parsons Project" }),
      ).toMatchObject({ status: 200, body: { name: "The Alan Parsons Project" } });
      expect(await titles("q=the+alan")).toEqual(["Eye in the Sky"]);
      expect(await as(programmer).send("PATCH", `/artists/${parsons?.id}`, { name: "beyonce" })).toMatchObject({
        status: 409,
        body: { error: { code: "name_taken" } },
      });
      expect(
        (await as(programmer).send("PATCH", "/artists/art_00000000000000000000000000", { name: "X" })).status,
      ).toBe(404);
    });
  });

  describe("day parts", () => {
    test("hours are 168 zeroes and ones", async () => {
      for (const hours of ["", "1", ALWAYS.slice(1), `${ALWAYS}1`, ALWAYS.replace("1", "x")]) {
        const reply = await as(programmer).send("POST", "/day-parts", { name: "Bad", hours });
        expect({ hours: hours.length, status: reply.status }).toEqual({ hours: hours.length, status: 400 });
      }
    });

    test("a day part is listed, changed and removed; one in use stays", async () => {
      const always = await make("/day-parts", { name: "Always", hours: ALWAYS });
      expect(await as(viewer).get("/day-parts")).toMatchObject({
        body: {
          dayParts: [
            { id: always, name: "Always", hours: ALWAYS, items: 0 },
            { id: nights, name: "Nights", hours: NIGHTS, items: 1 },
          ],
        },
      });
      expect(await as(programmer).send("POST", "/day-parts", { name: "nights", hours: ALWAYS })).toMatchObject({
        status: 409,
        body: { error: { code: "name_taken" } },
      });
      expect(await as(programmer).send("PATCH", `/day-parts/${always}`, { name: "Any time" })).toMatchObject({
        status: 200,
        body: { name: "Any time", hours: ALWAYS },
      });
      expect((await as(programmer).send("DELETE", `/day-parts/${always}`)).status).toBe(204);
      expect(await as(programmer).send("DELETE", `/day-parts/${nights}`)).toMatchObject({
        status: 409,
        body: { error: { code: "day_part_in_use" } },
      });
      expect((await as(programmer).send("DELETE", `/day-parts/${always}`)).status).toBe(404);
    });
  });

  describe("attributes", () => {
    test("values keep their order, and two cannot share a name", async () => {
      expect(await as(viewer).get("/attributes")).toMatchObject({
        body: { attributes: [{ id: language.id, name: "Language", values: [{ name: "Dutch" }, { name: "English" }] }] },
      });
      expect(
        (await as(programmer).send("POST", "/attributes", { name: "Tempo", values: ["Slow", "slow"] })).status,
      ).toBe(400);
      expect(await as(programmer).send("POST", "/attributes", { name: "LANGUAGE" })).toMatchObject({
        status: 409,
        body: { error: { code: "name_taken" } },
      });
    });

    test("a value belongs to one attribute", async () => {
      const tempo = Attribute.parse(
        (await as(programmer).send("POST", "/attributes", { name: "Tempo", values: ["Slow", "Fast"] })).body,
      );
      const reply = await as(programmer).send("PATCH", `/items/${binnen}`, {
        attributes: { [language.id]: tempo.values[0]?.id },
      });
      expect(reply).toMatchObject({ status: 400, body: { error: { issues: [{ path: "attributes" }] } } });
      expect(
        await as(programmer).send("PATCH", `/items/${binnen}`, { attributes: { [tempo.id]: tempo.values[0]?.id } }),
      ).toMatchObject({
        status: 200,
        body: { attributes: { [language.id]: language.nl, [tempo.id]: tempo.values[0]?.id } },
      });
      expect((await as(programmer).send("DELETE", `/attributes/${tempo.id}`)).status).toBe(204);
      // Removing the attribute took its value off the item.
      expect(Item.parse((await as(viewer).get(`/items/${binnen}`)).body).attributes).toEqual({
        [language.id]: language.nl,
      });
      expect((await as(programmer).send("DELETE", `/attributes/${tempo.id}`)).status).toBe(404);
    });

    test("the list of values is replaced: renamed, reordered, added and removed in one go", async () => {
      const mood = Attribute.parse(
        (await as(programmer).send("POST", "/attributes", { name: "Mood", values: ["Calm", "Bright", "Dark"] })).body,
      );
      const [calm, bright, dark] = mood.values;
      const song = await make("/items", { kind: "song", title: "Moody", attributes: { [mood.id]: dark?.id } });

      // Calm and Bright swap names, Dark goes, Wild is new and comes first.
      const reply = await as(programmer).send("PATCH", `/attributes/${mood.id}`, {
        name: "Feel",
        values: [{ name: "Wild" }, { id: bright?.id, name: "Calm" }, { id: calm?.id, name: "Bright" }],
      });
      expect(reply).toMatchObject({
        status: 200,
        body: {
          name: "Feel",
          values: [{ name: "Wild" }, { id: bright?.id, name: "Calm" }, { id: calm?.id, name: "Bright" }],
        },
      });
      expect(Item.parse((await as(viewer).get(`/items/${song}`)).body).attributes).toEqual({});

      const stranger = await as(programmer).send("PATCH", `/attributes/${mood.id}`, {
        values: [{ id: language.nl, name: "Dutch" }],
      });
      expect(stranger).toMatchObject({ status: 400, body: { error: { issues: [{ path: "values.0.id" }] } } });
      const twice = await as(programmer).send("PATCH", `/attributes/${mood.id}`, {
        values: [
          { id: calm?.id, name: "One" },
          { id: calm?.id, name: "Two" },
        ],
      });
      expect(twice.status).toBe(400);
      expect(
        (await as(programmer).send("PATCH", "/attributes/atr_00000000000000000000000000", { name: "X" })).status,
      ).toBe(404);
      await as(programmer).send("PATCH", `/items/${song}`, { archived: true });
      expect((await as(programmer).send("DELETE", `/attributes/${mood.id}`)).status).toBe(204);
    });
  });

  describe("audio", () => {
    const Audio = z.object({
      id: z.string(),
      sha256: z.string(),
      bytes: z.number(),
      analysed: z.boolean(),
      durationMs: z.number().nullable(),
      loudnessLufs: z.number().nullable(),
      format: z
        .object({
          container: z.string(),
          codec: z.string(),
          lossy: z.boolean(),
          sampleRate: z.number(),
          channels: z.number(),
          bitrateKbps: z.number(),
        })
        .nullable(),
      faults: z.array(z.string()),
    });
    const MP3 = { container: "mp3", codec: "mp3", lossy: true, sampleRate: 44_100, channels: 2, bitrateKbps: 192 };
    beforeAll(async () => {
      await storeAudio("1", ["Binnen"], { durationMs: 276_000, loudnessLufs: -9.4, faults: [], format: MP3 });
      // One recording planned as two items: the duplicate a library collects over the years.
      await storeAudio("2", ["Eye in the Sky", "Café del Mar 100%"], {
        durationMs: 251_000,
        loudnessLufs: -14.2,
        faults: ["flipped_channel", "low_bitrate"],
      });
      await storeAudio("3", ["Juwelen Zeester"], { durationMs: null, loudnessLufs: null, faults: ["unreadable"] });
      await storeAudio("4", ["Top of the hour"], null);
    });

    afterAll(async () => {
      await api.t.admin(`update item set media_file_id = null where org_id = $1`, [org.orgId]);
      await api.t.admin(`delete from media_file where org_id = $1`, [org.orgId]);
    });

    test("an item shows its file: length, loudness, how it is coded and what is wrong with it", async () => {
      const reply = await as(viewer).get(`/items/${binnen}`);
      expect(z.object({ audio: Audio }).parse(reply.body).audio).toEqual({
        id: `med_${"1".repeat(26)}`,
        sha256: sha("1"),
        bytes: 4096,
        analysed: true,
        durationMs: 276_000,
        loudnessLufs: -9.4,
        format: MP3,
        faults: [],
      });
      // A measurement that says nothing of the coding, as an older one may: the rest still shows.
      const [sky] = Items.parse((await as(viewer).get("/items?q=eye+in+the+sky")).body).items;
      const older = await as(viewer).get(`/items/${sky?.id}`);
      expect(z.object({ audio: Audio }).parse(older.body).audio).toMatchObject({ durationMs: 251_000, format: null });
    });

    test("an item says how long it is on air: by its cue points, else by its file, else not at all", async () => {
      const Length = z.object({ items: z.array(z.object({ title: z.string(), lengthMs: z.number().nullable() })) });
      const lengthOf = async (query: string): Promise<(number | null)[]> =>
        Length.parse((await as(viewer).get(`/items?${query}`)).body).items.map((one) => one.lengthMs);
      // From where it starts to where the next item takes over.
      expect(await lengthOf("q=binnen")).toEqual([270_270]);
      // No cue points: the whole file.
      expect(await lengthOf("q=eye+in+the+sky")).toEqual([251_000]);
      // A file nobody could read, and no cue points either.
      expect(await lengthOf("q=juwelen+zeester")).toEqual([null]);
      const single = await as(viewer).get(`/items/${binnen}`);
      expect(single).toMatchObject({ status: 200, body: { lengthMs: 270_270 } });
    });

    test("a file that is stored but not analysed yet says so", async () => {
      const [jingle] = Items.parse((await as(viewer).get("/items?kind=jingle")).body).items;
      const reply = await as(viewer).get(`/items/${jingle?.id}`);
      expect(z.object({ audio: Audio }).parse(reply.body).audio).toMatchObject({
        analysed: false,
        durationMs: null,
        loudnessLufs: null,
        faults: [],
      });
    });

    test("items are found by one fault, or by having any", async () => {
      expect(await titles("fault=flipped_channel")).toEqual(["Café del Mar 100%", "Eye in the Sky"]);
      expect(await titles("fault=unreadable")).toEqual(["Juwelen Zeester"]);
      expect(await titles("fault=clipping")).toEqual([]);
      expect(await titles("fault=any")).toEqual(["Café del Mar 100%", "Eye in the Sky", "Juwelen Zeester"]);
      expect(await titles("fault=any&kind=song&q=sky")).toEqual(["Eye in the Sky"]);
    });

    test("items with, without and sharing a file", async () => {
      expect((await titles("audio=present")).length).toBe(5);
      expect(Items.parse((await as(viewer).get("/items?audio=missing")).body).total).toBe(1);
      expect(await titles("audio=shared")).toEqual(["Café del Mar 100%", "Eye in the Sky"]);
    });

    test("an archived twin no longer makes a duplicate", async () => {
      const [twin] = Items.parse((await as(viewer).get("/items?q=eye+sky")).body).items;
      await as(programmer).send("PATCH", `/items/${twin?.id}`, { archived: true });
      expect(await titles("audio=shared")).toEqual([]);
      await as(programmer).send("PATCH", `/items/${twin?.id}`, { archived: false });
      expect(await titles("audio=shared")).toEqual(["Café del Mar 100%", "Eye in the Sky"]);
    });

    test("the audio check counts live items per problem", async () => {
      const reply = await as(viewer).get("/audio-check");
      expect(reply.status).toBe(200);
      expect(reply.body).toEqual({
        items: 6,
        withoutAudio: 1,
        notAnalysed: 1,
        sharingAudio: 2,
        // Two items play one file with two faults, a third has a file nobody can read.
        withFault: 3,
        faults: {
          unreadable: 1,
          silent: 0,
          flipped_channel: 2,
          one_side_silent: 0,
          low_bitrate: 2,
          low_sample_rate: 0,
          odd_sample_rate: 0,
          clipping: 0,
          dropouts: 0,
          dead_air: 0,
        },
      });
    });

    test("a fault nobody defined is a query that makes no sense", async () => {
      expect((await as(viewer).get("/items?fault=too_loud")).status).toBe(400);
      expect((await as(viewer).get("/items?audio=broken")).status).toBe(400);
    });

    test("a member without a role does not see the audio check", async () => {
      expect((await as(bare).get("/audio-check")).status).toBe(403);
    });
  });

  test("every change is in the audit trail, with who made it", async () => {
    const rows = await api.t.admin(
      `select action, count(*)::int as n, count(distinct actor_id)::int as actors from audit_log
        where org_id = $1 and entity_type in ('item', 'category', 'artist', 'day_part', 'attribute')
        group by action order by action`,
      [org.orgId],
    );
    const actions = rows.map((row) => String(row["action"]));
    expect(actions).toEqual([
      "artist.update",
      "attribute.create",
      "attribute.remove",
      "attribute.update",
      "category.create",
      "category.remove",
      "category.update",
      "day_part.create",
      "day_part.remove",
      "day_part.update",
      "item.create",
      "item.update",
    ]);
    const [update] = await api.t.admin(
      `select before->>'title' as before, after->>'title' as after, actor_id from audit_log
        where org_id = $1 and action = 'item.update' order by id limit 1`,
      [org.orgId],
    );
    expect(update).toEqual({ before: "Draft", after: "Final", actor_id: programmer.userId });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
