import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Clock = z.object({
  id: z.string(),
  name: z.string(),
  archived: z.boolean(),
  elements: z.array(z.record(z.string(), z.unknown())),
});
const Clocks = z.array(Clock);
const Templates = z.array(z.object({ id: z.string(), name: z.string(), hours: z.array(z.string().nullable()) }));

const MINUTE = 60_000;
const noHours = (): (string | null)[] => Array.from({ length: 24 }, () => null);

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

describe("a station's programming", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let programmer: Person;
  let viewer: Person;
  let elsewhere: Person;
  let hits: string;
  let timeSignal: string;
  let news: string;
  let adBreak: string;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });

  const slot = (categoryIds: string[] = [hits]) => ({ kind: "category", categoryIds });
  const wrongClock = (elements: unknown[]) => at(main, programmer).send("POST", "/clocks", { name: "Wrong", elements });
  const wrongFeed = (body: unknown) => at(main, programmer).send("POST", "/feeds", body);

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("beach");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: "Europe/Brussels" },
        }),
      );
    main = await station("main");
    second = await station("second");
    programmer = await api.newMember(org, "programmer@beach.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@beach.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@beach.test", [{ stationId: second, role: "programmer" }]);
    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    hits = await library("/categories", { name: "Hits" });
    timeSignal = await library("/items", { kind: "jingle", title: "Tijdsein" });
    news = made(
      await at(main, programmer).send("POST", "/feeds", { name: "Belga nieuws", kind: "news", expectedMs: 3 * MINUTE }),
    );
    adBreak = made(
      await at(main, programmer).send("POST", "/break-types", { name: "After the news", expectedMs: MINUTE }),
    );
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("clocks", () => {
    let clockId: string;

    test("a clock is saved whole and read back in order", async () => {
      const reply = await at(main, programmer).send("POST", "/clocks", {
        name: "Week 08",
        elements: [
          { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
          { kind: "bulletin", feedId: news },
          { kind: "break", breakTypeId: adBreak },
          slot(),
          { kind: "break", breakTypeId: adBreak, start: { kind: "soft", offsetMs: 14 * MINUTE } },
          slot(),
        ],
      });
      clockId = made(reply);
      const read = await at(main, viewer).get(`/clocks/${clockId}`);
      expect(read.status).toBe(200);
      expect(Clock.parse(read.body)).toMatchObject({
        name: "Week 08",
        archived: false,
        elements: [
          { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
          { kind: "bulletin", feedId: news, start: { kind: "follow" } },
          { kind: "break", breakTypeId: adBreak, start: { kind: "follow" } },
          { kind: "category", categoryIds: [hits], start: { kind: "follow" } },
          { kind: "break", breakTypeId: adBreak, start: { kind: "soft", offsetMs: 14 * MINUTE } },
          { kind: "category", categoryIds: [hits], start: { kind: "follow" } },
        ],
      });
    });

    test("saving a clock again replaces its elements", async () => {
      const reply = await at(main, programmer).send("PUT", `/clocks/${clockId}`, {
        name: "Week 08 Belga",
        elements: [slot(), { kind: "item", itemId: timeSignal }],
      });
      expect(reply.status).toBe(200);
      const listed = Clocks.parse((await at(main, viewer).get("/clocks")).body);
      expect(listed.map((clock) => [clock.name, clock.elements.map((element) => element["kind"])])).toEqual([
        ["Week 08 Belga", ["category", "item"]],
      ]);
      const [elements] = await api.t.admin("select count(*)::int as n from clock_element where clock_id = $1", [
        clockId,
      ]);
      expect(elements).toEqual({ n: 2 });
    });

    test("an empty clock and an archived clock are fine", async () => {
      const reply = await at(main, programmer).send("POST", "/clocks", { name: "Old", elements: [], archived: true });
      expect(reply).toMatchObject({ status: 201, body: { name: "Old", archived: true, elements: [] } });
      const removed = await at(main, programmer).send("DELETE", `/clocks/${made(reply)}`);
      expect(removed.status).toBe(204);
    });

    test("two clocks of a station cannot share a name, whatever the capitals", async () => {
      const reply = await at(main, programmer).send("POST", "/clocks", { name: "WEEK 08 belga", elements: [] });
      expect(reply).toMatchObject({ status: 409, body: { error: { code: "name_taken" } } });
    });

    test("fixed and soft starts must come in the order of their times", async () => {
      const reply = await at(main, programmer).send("POST", "/clocks", {
        name: "Backwards",
        elements: [
          { ...slot(), start: { kind: "fixed", offsetMs: 30 * MINUTE } },
          { ...slot(), start: { kind: "soft", offsetMs: 30 * MINUTE } },
        ],
      });
      expect(reply).toMatchObject({
        status: 400,
        body: { error: { code: "invalid_request", issues: [{ path: "elements.1.start.offsetMs" }] } },
      });
    });

    test("a clock cannot name what does not exist, an empty slot or a time outside the hour", async () => {
      for (const elements of [
        [slot(["cat_00000000000000000000000000"])],
        [{ kind: "item", itemId: "itm_00000000000000000000000000" }],
        [slot([])],
        [slot([hits, hits])],
        [{ ...slot(), start: { kind: "fixed", offsetMs: 3_600_000 } }],
        [{ kind: "bulletin", feedId: hits }],
        [{ kind: "jingle" }],
      ]) {
        expect((await wrongClock(elements)).status).toBe(400);
      }
      const [count] = await api.t.admin("select count(*)::int as n from clock where name = 'Wrong'");
      expect(count).toEqual({ n: 0 });
    });

    test("a clock uses the feeds and break types of its own station only", async () => {
      const reply = await at(second, elsewhere).send("POST", "/clocks", {
        name: "Borrowed",
        elements: [{ kind: "bulletin", feedId: news }],
      });
      expect(reply.status).toBe(400);
    });

    test("who may see the station reads its clocks; only programming roles change them", async () => {
      expect((await at(main, viewer).get("/clocks")).status).toBe(200);
      const denied = await at(main, viewer).send("POST", "/clocks", { name: "Mine", elements: [] });
      expect(denied).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
      expect((await at(main, viewer).send("PUT", `/clocks/${clockId}`, { name: "Mine", elements: [] })).status).toBe(
        403,
      );
      expect((await at(main, viewer).send("DELETE", `/clocks/${clockId}`)).status).toBe(403);
    });

    test("a member with no role at the station does not see it at all", async () => {
      expect((await at(main, elsewhere).get("/clocks")).status).toBe(404);
      expect((await at(main, elsewhere).send("POST", "/clocks", { name: "Mine", elements: [] })).status).toBe(404);
    });

    test("another station of the same organisation has its own clocks", async () => {
      expect((await at(second, elsewhere).get("/clocks")).body).toEqual([]);
      expect((await at(second, elsewhere).get(`/clocks/${clockId}`)).status).toBe(404);
      const replaced = await at(second, elsewhere).send("PUT", `/clocks/${clockId}`, { name: "Taken", elements: [] });
      expect(replaced.status).toBe(404);
      expect((await at(second, elsewhere).send("DELETE", `/clocks/${clockId}`)).status).toBe(404);
      // The same name is free at the other station.
      const same = await at(second, elsewhere).send("POST", "/clocks", { name: "Week 08 Belga", elements: [] });
      expect(same.status).toBe(201);
    });

    test("a station or a clock that does not exist is 'not found'", async () => {
      const ghost = "stn_00000000000000000000000000";
      expect((await at(ghost, org.owner).get("/clocks")).status).toBe(404);
      expect((await at("nonsense", org.owner).get("/clocks")).status).toBe(404);
      expect((await at(main, viewer).get("/clocks/clk_00000000000000000000000000")).status).toBe(404);
      expect((await at(main, viewer).get("/clocks/nonsense")).status).toBe(404);
    });

    test("every change to a clock is in the audit trail", async () => {
      const rows = await api.t.admin(
        `select action, actor_id, station_id, after->>'name' as name from audit_log
          where entity_id = $1 order by id`,
        [clockId],
      );
      expect(rows).toEqual([
        { action: "clock.create", actor_id: programmer.userId, station_id: main, name: "Week 08" },
        { action: "clock.update", actor_id: programmer.userId, station_id: main, name: "Week 08 Belga" },
      ]);
    });
  });

  describe("feeds and break types", () => {
    test("a feed is listed, changed, archived and removed", async () => {
      const id = made(
        await at(main, programmer).send("POST", "/feeds", {
          name: "Weer",
          kind: "weather",
          expectedMs: 45_000,
          introItemId: timeSignal,
        }),
      );
      const changed = await at(main, programmer).send("PATCH", `/feeds/${id}`, {
        name: "Weerbericht",
        introItemId: null,
        outroItemId: timeSignal,
        archived: true,
      });
      expect(changed).toMatchObject({
        status: 200,
        body: {
          name: "Weerbericht",
          kind: "weather",
          expectedMs: 45_000,
          introItemId: null,
          outroItemId: timeSignal,
          archived: true,
        },
      });
      const listed = z.array(z.object({ name: z.string() })).parse((await at(main, viewer).get("/feeds")).body);
      expect(listed.map((feed) => feed.name)).toEqual(["Belga nieuws", "Weerbericht"]);
      expect((await at(main, programmer).send("DELETE", `/feeds/${id}`)).status).toBe(204);
      expect((await at(main, programmer).send("DELETE", `/feeds/${id}`)).status).toBe(404);
    });

    test("a feed needs a known kind, a length within the hour and items that exist", async () => {
      expect((await wrongFeed({ name: "X", kind: "traffic", expectedMs: 1000 })).status).toBe(400);
      expect((await wrongFeed({ name: "X", kind: "news", expectedMs: 3_600_001 })).status).toBe(400);
      expect(
        (await wrongFeed({ name: "X", kind: "news", expectedMs: 1000, introItemId: "itm_00000000000000000000000000" }))
          .status,
      ).toBe(400);
      expect((await wrongFeed({ name: "belga NIEUWS", kind: "news", expectedMs: 1000 })).status).toBe(409);
    });

    test("a break type keeps its limits and its jingles", async () => {
      const id = made(
        await at(main, programmer).send("POST", "/break-types", {
          name: "Mid-hour",
          expectedMs: 2 * MINUTE,
          maxSpots: 10,
          maxMs: 5 * MINUTE,
          openItemId: timeSignal,
          closeItemId: timeSignal,
        }),
      );
      const changed = await at(main, programmer).send("PATCH", `/break-types/${id}`, { maxSpots: null });
      expect(changed).toMatchObject({
        status: 200,
        body: { name: "Mid-hour", maxSpots: null, maxMs: 5 * MINUTE, openItemId: timeSignal, archived: false },
      });
      expect(
        (await at(main, programmer).send("POST", "/break-types", { name: "X", expectedMs: 1, maxSpots: 0 })).status,
      ).toBe(400);
      expect((await at(main, viewer).send("PATCH", `/break-types/${id}`, { maxSpots: 3 })).status).toBe(403);
      expect((await at(main, programmer).send("DELETE", `/break-types/${id}`)).status).toBe(204);
    });

    test("a feed or break type a clock still places cannot be removed", async () => {
      const clockId = made(
        await at(main, programmer).send("POST", "/clocks", {
          name: "Uses both",
          elements: [
            { kind: "bulletin", feedId: news },
            { kind: "break", breakTypeId: adBreak },
          ],
        }),
      );
      expect(await at(main, programmer).send("DELETE", `/feeds/${news}`)).toMatchObject({
        status: 409,
        body: { error: { code: "in_use" } },
      });
      expect((await at(main, programmer).send("DELETE", `/break-types/${adBreak}`)).status).toBe(409);
      expect((await at(main, programmer).send("DELETE", `/clocks/${clockId}`)).status).toBe(204);
    });
  });

  describe("day templates, the week and special days", () => {
    let morning: string;
    let night: string;
    let weekday: string;

    beforeAll(async () => {
      morning = made(await at(main, programmer).send("POST", "/clocks", { name: "Morning", elements: [slot()] }));
      night = made(await at(main, programmer).send("POST", "/clocks", { name: "Night", elements: [slot()] }));
    });

    test("a day template names the clock of each hour", async () => {
      const hours = noHours();
      hours[0] = night;
      hours[7] = morning;
      hours[8] = morning;
      const reply = await at(main, programmer).send("POST", "/day-templates", { name: "Weekday", hours });
      weekday = made(reply);
      const listed = Templates.parse((await at(main, viewer).get("/day-templates")).body);
      expect(listed).toEqual([{ id: weekday, name: "Weekday", hours }]);

      hours[8] = null;
      const saved = await at(main, programmer).send("PUT", `/day-templates/${weekday}`, { name: "Weekdays", hours });
      expect(saved).toMatchObject({ status: 200, body: { name: "Weekdays", hours } });
      expect(Templates.parse((await at(main, viewer).get("/day-templates")).body)[0]?.hours[8]).toBeNull();
    });

    test("a day template has 24 hours and clocks of its own station", async () => {
      const send = (hours: unknown) => at(main, programmer).send("POST", "/day-templates", { name: "Wrong", hours });
      expect((await send([morning])).status).toBe(400);
      expect((await send([...noHours(), null])).status).toBe(400);
      const borrowed = noHours();
      borrowed[3] = morning;
      const reply = await at(second, elsewhere).send("POST", "/day-templates", { name: "Borrowed", hours: borrowed });
      expect(reply.status).toBe(400);
    });

    test("a clock a day template uses cannot be removed", async () => {
      expect((await at(main, programmer).send("DELETE", `/clocks/${morning}`)).status).toBe(409);
    });

    test("the week names the template of each weekday, and starts empty", async () => {
      expect((await at(main, viewer).get("/week")).body).toEqual({ days: [null, null, null, null, null, null, null] });
      const days = [weekday, weekday, weekday, weekday, weekday, null, null];
      expect(await at(main, programmer).send("PUT", "/week", { days })).toMatchObject({ status: 200, body: { days } });
      expect((await at(main, viewer).get("/week")).body).toEqual({ days });
      expect((await at(main, programmer).send("PUT", "/week", { days: [weekday] })).status).toBe(400);
      expect((await at(main, viewer).send("PUT", "/week", { days })).status).toBe(403);
    });

    test("a special day takes a template of its own", async () => {
      const put = await at(main, programmer).send("PUT", "/special-days/2026-12-25", { templateId: weekday });
      expect(put).toMatchObject({ status: 200, body: { day: "2026-12-25", templateId: weekday } });
      expect((await at(main, viewer).get("/special-days")).body).toEqual([{ day: "2026-12-25", templateId: weekday }]);
      expect((await at(main, programmer).send("PUT", "/special-days/2026-02-30", { templateId: weekday })).status).toBe(
        404,
      );
      expect((await at(main, programmer).send("PUT", "/special-days/2026-12-26", { templateId: morning })).status).toBe(
        400,
      );
      expect((await at(main, programmer).send("DELETE", "/special-days/2026-12-25")).status).toBe(204);
      expect((await at(main, programmer).send("DELETE", "/special-days/2026-12-25")).status).toBe(404);
      expect((await at(main, viewer).get("/special-days")).body).toEqual([]);
    });

    test("a template the week uses cannot be removed; a free one can", async () => {
      expect((await at(main, programmer).send("DELETE", `/day-templates/${weekday}`)).status).toBe(409);
      const free = made(await at(main, programmer).send("POST", "/day-templates", { name: "Free", hours: noHours() }));
      expect((await at(main, programmer).send("DELETE", `/day-templates/${free}`)).status).toBe(204);
    });

    test("a template that only days gone by still name is removed with them; a day to come keeps it", async () => {
      const programming = at(main, programmer);
      const holiday = made(await programming.send("POST", "/day-templates", { name: "Holiday", hours: noHours() }));
      // Nobody is shown a special day that is over, so nobody could take it out first.
      expect((await programming.send("PUT", "/special-days/2020-12-25", { templateId: holiday })).status).toBe(200);
      expect((await programming.send("PUT", "/special-days/2099-12-25", { templateId: holiday })).status).toBe(200);
      expect(await programming.send("DELETE", `/day-templates/${holiday}`)).toMatchObject({
        status: 409,
        body: { error: { code: "in_use" } },
      });
      // What was refused took nothing with it.
      expect((await at(main, viewer).get("/special-days")).body).toEqual([
        { day: "2020-12-25", templateId: holiday },
        { day: "2099-12-25", templateId: holiday },
      ]);

      expect((await programming.send("DELETE", "/special-days/2099-12-25")).status).toBe(204);
      expect((await programming.send("DELETE", `/day-templates/${holiday}`)).status).toBe(204);
      expect((await at(main, viewer).get("/special-days")).body).toEqual([]);
      expect((await at(main, viewer).send("DELETE", `/day-templates/${weekday}`)).status).toBe(403);
    });
  });

  describe("rules", () => {
    test("a station starts with the default rules and keeps what it sets", async () => {
      const defaults = {
        artistSeparationMin: 60,
        titleSeparationMin: 120,
        rotationSpreadPct: 10,
        enforceDayParts: true,
      };
      expect((await at(main, viewer).get("/rules")).body).toEqual(defaults);
      const own = { artistSeparationMin: 180, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
      expect(await at(main, programmer).send("PUT", "/rules", own)).toMatchObject({ status: 200, body: own });
      expect((await at(main, viewer).get("/rules")).body).toEqual(own);
      // The other station still has the defaults.
      expect((await at(second, elsewhere).get("/rules")).body).toEqual(defaults);
    });

    test("rules stay within their ranges, and only programming roles set them", async () => {
      const own = { artistSeparationMin: 180, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
      expect((await at(main, programmer).send("PUT", "/rules", { ...own, rotationSpreadPct: 51 })).status).toBe(400);
      expect((await at(main, programmer).send("PUT", "/rules", { ...own, artistSeparationMin: -1 })).status).toBe(400);
      expect((await at(main, programmer).send("PUT", "/rules", { artistSeparationMin: 1 })).status).toBe(400);
      expect((await at(main, viewer).send("PUT", "/rules", own)).status).toBe(403);
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
