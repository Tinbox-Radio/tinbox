import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { createTestApp, type Person, type TestApp } from "./testing.ts";

const Station = z.object({ id: z.string() });
const Audit = z.object({
  entries: z.array(
    z.object({ id: z.string(), action: z.string(), before: z.unknown(), after: z.unknown(), actorId: z.string() }),
  ),
  next: z.string().nullable(),
});

describe("stations, members and the audit trail", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let north: string;
  let south: string;
  let admin: Person; // admin at north only
  let viewer: Person; // viewer at north only
  let bare: Person; // a member with no role anywhere

  const as = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}${path}`, { cookie: person.cookie, body }),
  });

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("coast");
    const owner = as(org.owner);
    north = Station.parse(
      (await owner.send("POST", "/stations", { name: "North", slug: "north", timezone: "Europe/Brussels" })).body,
    ).id;
    south = Station.parse(
      (await owner.send("POST", "/stations", { name: "South", slug: "south", timezone: "Europe/Amsterdam" })).body,
    ).id;
    admin = await api.newMember(org, "admin@coast.test", [{ stationId: north, role: "admin" }]);
    viewer = await api.newMember(org, "viewer@coast.test", [{ stationId: north, role: "viewer" }]);
    bare = await api.newMember(org, "bare@coast.test");
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("stations", () => {
    test("an owner sees every station with every permission", async () => {
      const view = await as(org.owner).get("");
      expect(view).toMatchObject({
        status: 200,
        body: {
          org: { id: org.orgId, name: "Radio coast", slug: "coast" },
          role: "owner",
          stations: [
            { id: north, name: "North", timezone: "Europe/Brussels", archived: false, roles: [] },
            { id: south, name: "South", timezone: "Europe/Amsterdam" },
          ],
        },
      });
      expect(JSON.stringify(view.body)).toContain(
        '"permissions":["station.view","station.manage","audit.view","programming.edit","ads.plan","bulletins.edit","boxes.manage","alerts.acknowledge","monitoring.manage"]',
      );
    });

    test("a member sees only the stations where they hold a role", async () => {
      expect(await as(viewer).get("")).toMatchObject({
        body: { role: "member", stations: [{ id: north, roles: ["viewer"], permissions: ["station.view"] }] },
      });
      expect(await as(bare).get("")).toMatchObject({ status: 200, body: { stations: [] } });
    });

    test("only an owner adds a station", async () => {
      const body = { name: "East", slug: "east", timezone: "Europe/Brussels" };
      expect((await as(admin).send("POST", "/stations", body)).status).toBe(403);
      expect((await as(bare).send("POST", "/stations", body)).status).toBe(403);
    });

    test("a station needs a valid name, slug and time zone", async () => {
      const owner = as(org.owner);
      for (const body of [
        { name: "", slug: "x", timezone: "Europe/Brussels" },
        { name: "X", slug: "Not A Slug", timezone: "Europe/Brussels" },
        { name: "X", slug: "x", timezone: "Mars/Olympus" },
        { name: "X", slug: "x", timezone: "Europe/Brussels", extra: true },
      ]) {
        expect(await owner.send("POST", "/stations", body)).toMatchObject({
          status: 400,
          body: { error: { code: "invalid_request" } },
        });
      }
    });

    test("a slug is unique within the organisation", async () => {
      const reply = await as(org.owner).send("POST", "/stations", { name: "North 2", slug: "north", timezone: "UTC" });
      expect(reply).toMatchObject({ status: 409, body: { error: { code: "slug_taken" } } });
    });

    test("a station admin changes their station's settings, a viewer may not", async () => {
      expect(await as(admin).send("PATCH", `/stations/${north}`, { name: "North FM" })).toMatchObject({
        status: 200,
        body: { id: north, name: "North FM", timezone: "Europe/Brussels" },
      });
      expect((await as(viewer).send("PATCH", `/stations/${north}`, { name: "Nope" })).status).toBe(403);
    });

    test("a station where the member has no role is not found for them", async () => {
      expect((await as(admin).send("PATCH", `/stations/${south}`, { name: "Nope" })).status).toBe(404);
      expect((await as(bare).send("PATCH", `/stations/${north}`, { name: "Nope" })).status).toBe(404);
    });

    test("archiving is for owners; an archived station can come back", async () => {
      expect((await as(admin).send("PATCH", `/stations/${north}`, { archived: true })).status).toBe(403);
      const owner = as(org.owner);
      expect(await owner.send("PATCH", `/stations/${south}`, { archived: true })).toMatchObject({
        body: { archived: true },
      });
      expect(await owner.send("PATCH", `/stations/${south}`, { archived: false })).toMatchObject({
        body: { archived: false },
      });
    });

    test("an unknown station is not found", async () => {
      const reply = await as(org.owner).send("PATCH", "/stations/stn_00000000000000000000000000", { name: "X" });
      expect(reply.status).toBe(404);
    });
  });

  describe("members", () => {
    test("only an owner lists members", async () => {
      expect((await as(admin).get("/members")).status).toBe(403);
      const list = await as(org.owner).get("/members");
      expect(list).toMatchObject({
        status: 200,
        body: {
          members: [
            { email: "admin@coast.test", role: "member", stationRoles: [{ stationId: north, role: "admin" }] },
            { email: "bare@coast.test", role: "member", stationRoles: [] },
            { email: "owner@coast.test", role: "owner" },
            { email: "viewer@coast.test" },
          ],
        },
      });
    });

    test("an owner replaces a member's roles", async () => {
      const update = await as(org.owner).send("PUT", `/members/${bare.userId}`, {
        role: "member",
        stationRoles: [
          { stationId: north, role: "bulletin_editor" },
          { stationId: north, role: "ad_sales" },
          { stationId: south, role: "viewer" },
        ],
      });
      expect(update.status).toBe(200);
      expect(await as(bare).get("")).toMatchObject({
        body: {
          stations: [
            { id: north, permissions: ["station.view", "ads.plan", "bulletins.edit", "alerts.acknowledge"] },
            { id: south, roles: ["viewer"] },
          ],
        },
      });
      await as(org.owner).send("PUT", `/members/${bare.userId}`, { role: "member", stationRoles: [] });
      expect(await as(bare).get("")).toMatchObject({ body: { stations: [] } });
    });

    test("roles for a station of another organisation are refused", async () => {
      const other = await api.newOrg("inland");
      const created = await api.call("POST", `/api/orgs/${other.orgId}/stations`, {
        cookie: other.owner.cookie,
        body: { name: "Inland", slug: "inland", timezone: "UTC" },
      });
      const foreign = Station.parse(created.body).id;
      const reply = await as(org.owner).send("PUT", `/members/${bare.userId}`, {
        role: "member",
        stationRoles: [{ stationId: foreign, role: "admin" }],
      });
      expect(reply.status).toBe(400);
      expect(await api.t.admin("select 1 from station_role where station_id = $1", [foreign])).toEqual([]);
    });

    test("the last owner cannot be demoted or removed", async () => {
      const owner = as(org.owner);
      expect(
        await owner.send("PUT", `/members/${org.owner.userId}`, { role: "member", stationRoles: [] }),
      ).toMatchObject({
        status: 409,
        body: { error: { code: "last_owner" } },
      });
      expect((await owner.send("DELETE", `/members/${org.owner.userId}`)).status).toBe(409);
    });

    test("with a second owner, the first can step down", async () => {
      const owner = as(org.owner);
      expect((await owner.send("PUT", `/members/${admin.userId}`, { role: "owner", stationRoles: [] })).status).toBe(
        200,
      );
      expect(
        (await as(admin).send("PUT", `/members/${org.owner.userId}`, { role: "member", stationRoles: [] })).status,
      ).toBe(200);
      expect((await owner.get("/members")).status).toBe(403);
      // Put it back for the tests below.
      expect(
        (await as(admin).send("PUT", `/members/${org.owner.userId}`, { role: "owner", stationRoles: [] })).status,
      ).toBe(200);
      const back = [{ stationId: north, role: "admin" }];
      expect((await owner.send("PUT", `/members/${admin.userId}`, { role: "member", stationRoles: back })).status).toBe(
        200,
      );
    });

    test("a removed member loses access at once, but keeps their account", async () => {
      const gone = await api.newMember(org, "gone@coast.test", [{ stationId: north, role: "viewer" }]);
      expect((await as(gone).get("")).status).toBe(200);
      expect((await as(org.owner).send("DELETE", `/members/${gone.userId}`)).status).toBe(204);
      expect((await as(gone).get("")).status).toBe(404);
      expect(await api.call("GET", "/api/me", { cookie: gone.cookie })).toMatchObject({
        status: 200,
        body: { orgs: [] },
      });
      expect((await as(org.owner).send("DELETE", `/members/${gone.userId}`)).status).toBe(404);
    });
  });

  describe("audit trail", () => {
    test("every change is recorded with who, what, before and after", async () => {
      await as(org.owner).send("PATCH", `/stations/${south}`, { timezone: "Europe/Paris" });
      const trail = Audit.parse((await as(org.owner).get("/audit?limit=1")).body);
      expect(trail.entries[0]).toMatchObject({
        action: "station.update",
        actorId: org.owner.userId,
        before: { timezone: "Europe/Amsterdam" },
        after: { timezone: "Europe/Paris" },
      });
    });

    test("it reads newest first, page by page, to the first entry", async () => {
      const actions: string[] = [];
      let before: string | null = null;
      for (let page = 0; page < 50; page++) {
        const query: string = before === null ? "?limit=7" : `?limit=7&before=${before}`;
        const trail = Audit.parse((await as(org.owner).get(`/audit${query}`)).body);
        actions.push(...trail.entries.map((entry) => entry.action));
        before = trail.next;
        if (before === null) break;
      }
      expect(actions.at(-1)).toBe("org.create");
      expect(actions.filter((action) => action === "station.create")).toHaveLength(2);
      expect(actions).toContain("member.update");
      expect(actions).toContain("member.remove");
    });

    test("only an owner reads it, and a bad query is refused", async () => {
      expect((await as(viewer).get("/audit")).status).toBe(403);
      expect((await as(org.owner).get("/audit?limit=0")).status).toBe(400);
      expect((await as(org.owner).get("/audit?before=abc")).status).toBe(400);
      // An id no entry can have is a bad query, not a number the database chokes on.
      expect((await as(org.owner).get("/audit?before=99999999999999999999")).status).toBe(400);
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
