import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { z } from "zod";
import { idsIn } from "./services/audit-trail.ts";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";

const Entry = z.strictObject({
  id: z.string().regex(/^\d+$/),
  at: z.iso.datetime(),
  stationId: z.string().nullable(),
  actorKind: z.enum(["user", "box", "system"]),
  actorId: z.string(),
  actorName: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  entityName: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
});
const Trail = z.strictObject({
  entries: z.array(Entry),
  names: z.record(z.string(), z.string()),
  next: z.string().nullable(),
});
type Trail = z.infer<typeof Trail>;
type Entry = z.infer<typeof Entry>;

const Id = z.object({ id: z.string() });
const MadeBox = z.object({ box: Id, code: z.string() });

const ok = <T extends z.ZodType>(schema: T, reply: Reply, status = 200): z.output<T> => {
  if (reply.status !== status) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

/** The id of what a call made. */
const made = async (reply: Promise<Reply>, status = 201) => ok(Id, await reply, status).id;

const actions = (trail: Trail): string[] => trail.entries.map((entry) => entry.action);

const the = (trail: Trail, action: string, entityName?: string): Entry => {
  const found = trail.entries.find(
    (entry) => entry.action === action && (entityName === undefined || entry.entityName === entityName),
  );
  if (!found) throw new Error(`no ${action} in ${actions(trail).join(", ")}`);
  return found;
};

describe("the ids an entry names", () => {
  const clock = newId("clock");
  const item = newId("item");
  const person = newId("user");

  test("are found wherever they stand, each once, the outermost first", () => {
    const found = idsIn([
      person,
      { clockId: clock, elements: [{ kind: "item", itemId: item }, { itemId: item }], [person]: "admin" },
      null,
      7,
    ]);
    expect(found).toEqual([person, clock, item]);
  });

  test("are told from what only looks like one", () => {
    const tail = clock.slice(4);
    expect(
      idsIn([
        `clk_${tail.slice(1)}`,
        `clk_${tail}0`,
        `clock_${tail}`,
        `CLK_${tail}`,
        `clk_${"u".repeat(26)}`,
        ` ${clock}`,
        "operator",
        "2026-12-25",
      ]),
    ).toEqual([]);
  });

  test("stop at the most asked for, and are not looked for without an end", () => {
    const many = Array.from({ length: 30 }, () => newId("item"));
    expect(idsIn([many], 10)).toEqual(many.slice(0, 10));
    expect(idsIn([many], 0)).toEqual([]);
    let deep: unknown = item;
    for (let level = 0; level < 40; level++) deep = { inside: deep };
    expect(idsIn([deep])).toEqual([]);
    const wide = Array.from({ length: 150_000 }, () => "nothing");
    expect(idsIn([[...wide, item]])).toEqual([]);
  });
});

describe("the audit trail", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let other: { orgId: string; owner: Person };
  let dune: string;
  let polder: string;
  let cliff: string;
  let noor: Person;
  let ines: Person;
  let viewer: Person;
  let paperBoats: string;
  let morning: string;
  let oldBreakfast: string;
  let rack: { id: string; code: string };

  const inOrg = (person: Person, path: string, organisation = org.orgId) =>
    api.call("GET", `/api/orgs/${organisation}${path}`, { cookie: person.cookie });
  const send = (person: Person, method: string, path: string, body?: unknown, organisation = org.orgId) =>
    api.call(method, `/api/orgs/${organisation}${path}`, { cookie: person.cookie, body });
  /** A station's trail, as one of its people reads it. */
  const at = (station: string, person: Person, query = "") => inOrg(person, `/stations/${station}/audit${query}`);
  const trailAt = async (station: string, person: Person, query = "") => ok(Trail, await at(station, person, query));
  /** The organisation's trail, as an owner reads it. */
  const all = async (query = "", person = org.owner) => ok(Trail, await inOrg(person, `/audit${query}`));
  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("tide");
    other = await api.newOrg("reef");
    const zone = { timezone: "Europe/Brussels" };
    dune = await made(send(org.owner, "POST", "/stations", { name: "Radio Dune", slug: "dune", ...zone }));
    polder = await made(send(org.owner, "POST", "/stations", { name: "Radio Polder", slug: "polder", ...zone }));
    cliff = await made(
      send(other.owner, "POST", "/stations", { name: "Radio Cliff", slug: "cliff", ...zone }, other.orgId),
    );
    noor = await api.newMember(org, "noor@tide.test", [{ stationId: dune, role: "admin" }]);
    ines = await api.newMember(org, "ines@tide.test", [{ stationId: dune, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@tide.test", [{ stationId: dune, role: "viewer" }]);

    paperBoats = await made(
      send(org.owner, "POST", "/library/items", {
        kind: "song",
        title: "Paper Boats",
        artists: ["Juno Hale"],
        cues: { outMs: 200_000 },
      }),
    );

    // Ines makes a clock at Dune that names the song, and gives it another name.
    const elements = [{ kind: "item", itemId: paperBoats }];
    morning = await made(send(ines, "POST", `/stations/${dune}/clocks`, { name: "Daytime", elements }));
    ok(Id, await send(ines, "PUT", `/stations/${dune}/clocks/${morning}`, { name: "Morning", elements }));
    // A clock that comes and goes.
    oldBreakfast = await made(send(ines, "POST", `/stations/${dune}/clocks`, { name: "Old breakfast", elements: [] }));
    expect((await send(ines, "DELETE", `/stations/${dune}/clocks/${oldBreakfast}`)).status).toBe(204);
    // The other station has a clock of its own.
    await made(send(org.owner, "POST", `/stations/${polder}/clocks`, { name: "Night", elements: [] }));

    // Noor gives Dune a box, a machine enrols as it, and she says who is told of trouble.
    const box = ok(MadeBox, await send(noor, "POST", `/stations/${dune}/boxes`, { name: "Rack at the mast" }), 201);
    rack = { id: box.box.id, code: box.code };
    const enrolled = await api.box("POST", "/enrol", {
      body: { code: rack.code, publicKey: newBoxKey().publicKey, agentVersion: "2027.1.0" },
    });
    expect(enrolled.status).toBe(200);
    const told = await send(noor, "PUT", `/stations/${dune}/monitoring/recipients`, {
      recipients: [{ userId: ines.userId, minSeverity: "error" }],
    });
    expect(told.status).toBe(200);
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("of a station", () => {
    test("is what was changed there, the newest first, with who did it and what it was called", async () => {
      const trail = await trailAt(dune, noor);
      expect(actions(trail)).toEqual([
        "alert_recipients.update",
        "box.enrol",
        "box.create",
        "clock.delete",
        "clock.create",
        "clock.update",
        "clock.create",
        "station.create",
      ]);
      expect(trail.next).toBeNull();
      expect(new Set(trail.entries.map((entry) => entry.stationId))).toEqual(new Set([dune]));
      const ids = trail.entries.map((entry) => BigInt(entry.id));
      expect(ids).toEqual(ids.toSorted((a, b) => (a < b ? 1 : -1)));

      expect(the(trail, "clock.update")).toMatchObject({
        actorKind: "user",
        actorId: ines.userId,
        actorName: "ines",
        entityType: "clock",
        entityId: morning,
        entityName: "Morning",
        before: { name: "Daytime" },
        after: { name: "Morning" },
      });
      expect(the(trail, "station.create")).toMatchObject({
        actorId: org.owner.userId,
        actorName: "owner",
        entityId: dune,
        entityName: "Radio Dune",
        before: null,
      });
    });

    test("names what its entries name by id: the station, people, an item a clock plays", async () => {
      const trail = await trailAt(dune, noor);
      expect(trail.names).toMatchObject({
        [dune]: "Radio Dune",
        [noor.userId]: "noor",
        [ines.userId]: "ines",
        [org.owner.userId]: "owner",
        [morning]: "Morning",
        [paperBoats]: "Paper Boats",
        [rack.id]: "Rack at the mast",
      });
      // Who is told of trouble is recorded by id alone; the names say who that is.
      const told = the(trail, "alert_recipients.update");
      expect(told).toMatchObject({
        actorName: "noor",
        entityType: "station",
        entityName: "Radio Dune",
        before: [],
        after: [{ userId: ines.userId, minSeverity: "error" }],
      });
      // The other station is named nowhere in this one's trail.
      expect(trail.names[polder]).toBeUndefined();
    });

    test("a machine that enrols is the box itself, by the box's name, and no code is in it", async () => {
      const trail = await trailAt(dune, noor);
      expect(the(trail, "box.enrol")).toMatchObject({
        actorKind: "box",
        actorId: rack.id,
        actorName: "Rack at the mast",
        entityId: rack.id,
        entityName: "Rack at the mast",
        before: { state: "pending" },
        after: { state: "enrolled" },
      });
      expect(the(trail, "box.create")).toMatchObject({ actorName: "noor", entityName: "Rack at the mast" });
      const written = JSON.stringify(trail);
      expect(written).not.toContain(rack.code);
      expect(written).not.toContain(rack.code.replaceAll("-", ""));
    });

    test("something that is gone keeps the name it had", async () => {
      const trail = await trailAt(dune, noor);
      expect(the(trail, "clock.delete")).toMatchObject({
        actorName: "ines",
        entityId: oldBreakfast,
        entityName: "Old breakfast",
        after: null,
      });
      expect(trail.names[oldBreakfast]).toBeUndefined();
    });

    test("is read a page at a time, to its first entry, and no page is empty", async () => {
      const whole = await trailAt(dune, noor);
      const read: Entry[] = [];
      let before: string | null = null;
      let pages = 0;
      for (; pages < 20; pages++) {
        const query: string = before === null ? "?limit=3" : `?limit=3&before=${before}`;
        // oxlint-disable-next-line no-await-in-loop
        const page = await trailAt(dune, noor, query);
        expect(page.entries.length).toBeGreaterThan(0);
        read.push(...page.entries);
        before = page.next;
        if (before === null) break;
      }
      expect(pages).toBe(2);
      expect(read).toEqual(whole.entries);
      // Eight entries in pages of four: the second page is the last, and says so.
      const half = await trailAt(dune, noor, "?limit=4");
      expect(half.next).toBe(half.entries.at(-1)?.id ?? "none");
      expect((await trailAt(dune, noor, `?limit=4&before=${half.next}`)).next).toBeNull();
    });

    test("is kept to a kind of thing, one thing, what one person did, and what happened up to a moment", async () => {
      const whole = await trailAt(dune, noor);
      expect(actions(await trailAt(dune, noor, "?entityType=clock"))).toEqual([
        "clock.delete",
        "clock.create",
        "clock.update",
        "clock.create",
      ]);
      // Several kinds at once, as a screen groups them.
      expect(actions(await trailAt(dune, noor, "?entityType=box,station"))).toEqual([
        "alert_recipients.update",
        "box.enrol",
        "box.create",
        "station.create",
      ]);
      expect(actions(await trailAt(dune, noor, "?entityType=feed,device,stream"))).toEqual([]);
      expect(actions(await trailAt(dune, noor, `?entityId=${morning}`))).toEqual(["clock.update", "clock.create"]);
      expect(actions(await trailAt(dune, noor, `?entityType=clock&entityId=${oldBreakfast}`))).toEqual([
        "clock.delete",
        "clock.create",
      ]);
      // The station itself is what several kinds of change are about.
      expect(actions(await trailAt(dune, noor, `?entityId=${dune}`))).toEqual([
        "alert_recipients.update",
        "station.create",
      ]);
      expect(actions(await trailAt(dune, noor, `?actorId=${noor.userId}`))).toEqual([
        "alert_recipients.update",
        "box.create",
      ]);
      expect(actions(await trailAt(dune, noor, `?actorId=${rack.id}`))).toEqual(["box.enrol"]);
      expect(actions(await trailAt(dune, noor, `?actorId=${ines.userId}&entityType=box`))).toEqual([]);

      const renamed = the(whole, "clock.update");
      const until = await trailAt(dune, noor, `?until=${encodeURIComponent(renamed.at)}`);
      expect(until.entries).toEqual(whole.entries.filter((entry) => entry.at <= renamed.at));
      expect(actions(until)).toContain("clock.update");
      // The same moment said on another clock.
      const elsewhere = renamed.at.replace("Z", "+00:00");
      expect((await trailAt(dune, noor, `?until=${encodeURIComponent(elsewhere)}`)).entries).toEqual(until.entries);
      expect((await trailAt(dune, noor, "?until=2000-01-01T00:00:00Z")).entries).toEqual([]);
      // Moments at the ends of what can be written are moments too.
      expect((await trailAt(dune, noor, "?until=0000-01-01T00:00:00Z")).entries).toEqual([]);
      expect((await trailAt(dune, noor, "?until=9999-12-31T23:59:59.999Z")).entries).toEqual(whole.entries);
    });

    test("is an admin's and an owner's; nobody else at the station reads it", async () => {
      expect((await at(dune, noor)).status).toBe(200);
      expect((await at(dune, org.owner)).status).toBe(200);
      expect((await at(dune, ines)).status).toBe(403);
      expect((await at(dune, viewer)).status).toBe(403);
      // A station where one has no role does not exist, like another organisation's.
      expect((await at(polder, noor)).status).toBe(404);
      expect((await at(dune, other.owner)).status).toBe(404);
      expect((await inOrg(other.owner, `/stations/${dune}/audit`, other.orgId)).status).toBe(404);
      expect((await api.call("GET", `/api/orgs/${org.orgId}/stations/${dune}/audit`)).status).toBe(401);
      // The other station's trail is its own.
      expect(actions(await trailAt(polder, org.owner))).toEqual(["clock.create", "station.create"]);
    });

    test("refuses a query it does not know", async () => {
      for (const query of [
        "?limit=0",
        "?limit=201",
        "?limit=ten",
        "?before=abc",
        "?before=0",
        "?before=99999999999999999999",
        "?entityType=Clock",
        "?entityType=",
        "?entityType=clock,",
        "?entityType=clock,,box",
        `?entityType=${Array.from({ length: 13 }, () => "clock").join(",")}`,
        "?entityId=a%20clock",
        "?entityId=%00",
        `?entityId=${"x".repeat(65)}`,
        "?actorId=%27%20or%201%3D1",
        "?until=yesterday",
        "?until=2026-12-10",
        `?stationId=${polder}`,
        "?action=clock.update",
      ]) {
        // oxlint-disable-next-line no-await-in-loop
        expect([query, (await at(dune, noor, query)).status]).toEqual([query, 400]);
      }
    });
  });

  describe("of the organisation", () => {
    test("is everything, also what its stations share and who came in", async () => {
      const trail = await all("?limit=200");
      expect(trail.next).toBeNull();
      expect(actions(trail).at(-1)).toBe("org.create");
      expect(the(trail, "org.create")).toMatchObject({
        stationId: null,
        actorKind: "system",
        actorId: "operator",
        actorName: null,
        entityName: "Radio tide",
      });
      expect(the(trail, "item.create")).toMatchObject({
        stationId: null,
        actorName: "owner",
        entityId: paperBoats,
        entityName: "Paper Boats",
      });
      // An invitation goes by the address it was sent to; who joined by their name.
      expect(the(trail, "invitation.create", "noor@tide.test")).toMatchObject({ actorName: "owner" });
      expect(trail.entries.filter((entry) => entry.action === "member.join").map((entry) => entry.entityName)).toEqual([
        "viewer",
        "ines",
        "noor",
        "owner",
      ]);
      // Both stations' entries are in it, each with its station's name.
      expect(new Set(trail.entries.map((entry) => entry.stationId))).toEqual(new Set([null, dune, polder]));
      expect(trail.names).toMatchObject({ [dune]: "Radio Dune", [polder]: "Radio Polder" });
      expect(the(trail, "clock.create", "Night")).toMatchObject({ stationId: polder });
    });

    test("is kept to one station when asked, with the filters a station's trail has", async () => {
      expect((await all(`?stationId=${dune}`)).entries).toEqual((await trailAt(dune, noor)).entries);
      expect(actions(await all(`?stationId=${polder}&entityType=clock`))).toEqual(["clock.create"]);
      expect(actions(await all("?entityType=clock&limit=200"))).toEqual([
        "clock.create",
        "clock.delete",
        "clock.create",
        "clock.update",
        "clock.create",
      ]);
      expect(actions(await all(`?actorId=${ines.userId}&limit=200`))).toEqual([
        "clock.delete",
        "clock.create",
        "clock.update",
        "clock.create",
        "member.join",
      ]);
      expect(actions(await all("?actorId=operator"))).toEqual(["org.create"]);
      // A station of another organisation, or one that never was, has nothing here.
      expect((await all(`?stationId=${cliff}`)).entries).toEqual([]);
      expect((await all(`?stationId=${newId("station")}`)).entries).toEqual([]);
    });

    test("is its owners' alone, and refuses a query it does not know", async () => {
      for (const person of [noor, ines, viewer]) {
        // oxlint-disable-next-line no-await-in-loop
        expect((await inOrg(person, "/audit")).status).toBe(403);
      }
      expect((await inOrg(other.owner, "/audit")).status).toBe(404);
      expect((await api.call("GET", `/api/orgs/${org.orgId}/audit`)).status).toBe(401);
      for (const query of ["?stationId=dune", "?stationId=", `?stationId=${morning}`, "?station=dune", "?until=now"]) {
        // oxlint-disable-next-line no-await-in-loop
        expect([query, (await inOrg(org.owner, `/audit${query}`)).status]).toEqual([query, 400]);
      }
    });

    test("never names what belongs to another organisation", async () => {
      // A clock called by another organisation's station id, then by its owner's id: each is
      // recorded as the name that was typed, and looking it up finds nothing.
      const sly = await made(send(org.owner, "POST", `/stations/${polder}/clocks`, { name: cliff, elements: [] }));
      const renamed = { name: other.owner.userId, elements: [] };
      ok(Id, await send(org.owner, "PUT", `/stations/${polder}/clocks/${sly}`, renamed));
      const trail = await all(`?entityId=${sly}`);
      expect(trail.entries.map((entry) => entry.entityName)).toEqual([other.owner.userId, cliff]);
      // The names are this organisation's own: its station, its owner, and the clock as it is called now.
      expect(trail.names).toEqual({
        [polder]: "Radio Polder",
        [org.owner.userId]: "owner",
        [sly]: other.owner.userId,
      });
      // And the other organisation's own trail has nothing of this one.
      const reef = ok(Trail, await inOrg(other.owner, "/audit?limit=200", other.orgId));
      expect(actions(reef)).toEqual(["station.create", "member.join", "org.create"]);
      expect(JSON.stringify(reef)).not.toContain("Dune");
    });

    test("who left keeps their name: the entry of their leaving remembers it", async () => {
      expect((await send(org.owner, "DELETE", `/members/${ines.userId}`)).status).toBe(204);
      const trail = await all("?limit=200");
      expect(trail.entries[0]).toMatchObject({
        action: "member.remove",
        actorName: "owner",
        entityType: "member",
        entityId: ines.userId,
        entityName: "ines",
        before: { role: "member", name: "ines" },
      });
      expect(trail.names[ines.userId]).toBe("ines");
      // What she changed still says it was her, to her station's admin too.
      const station = await trailAt(dune, noor);
      expect(the(station, "clock.update")).toMatchObject({ actorId: ines.userId, actorName: "ines" });
      expect(station.names[ines.userId]).toBe("ines");
      // She reads nothing of it any more.
      expect((await at(dune, ines)).status).toBe(404);
    });
  });

  test("holds no secret: a feed's password and a device's community are in no entry", async () => {
    const password = "not-for-the-trail";
    const community = "nor-this-one";
    const feed = await made(
      send(org.owner, "POST", `/stations/${dune}/feeds`, {
        name: "Weather",
        kind: "weather",
        expectedMs: 45_000,
        source: { kind: "http", url: "https://weather.example.test/now.mp3", username: "radio" },
        password,
        checkEveryMin: 10,
        freshRule: "same_day",
        leadMin: 5,
        fallback: "stale",
      }),
    );
    const device = await made(
      send(noor, "POST", `/stations/${dune}/devices`, {
        name: "UPS",
        driver: "ups-rfc1628",
        host: "192.168.1.104",
        community,
      }),
    );
    const trail = await trailAt(dune, noor, "?limit=200");
    expect(the(trail, "feed.create")).toMatchObject({
      entityId: feed,
      entityName: "Weather",
      after: { hasPassword: true },
    });
    expect(the(trail, "device.create")).toMatchObject({ entityId: device, entityName: "UPS" });
    expect(trail.names).toMatchObject({ [feed]: "Weather", [device]: "UPS" });
    const written = JSON.stringify(trail);
    expect(written).not.toContain(password);
    expect(written).not.toContain(community);
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
