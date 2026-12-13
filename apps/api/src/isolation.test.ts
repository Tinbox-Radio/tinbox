import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { createTestApp, giveAudio, type Person, type TestApp } from "./testing.ts";

/**
 * The isolation test: a member of one organisation calls every organisation route with another
 * organisation's ids. Any answer other than "not found" fails the build. Routes are read from the
 * app itself, so a new route is covered the day it is added; a new kind of id in a path needs an
 * example below, or this file fails and says so.
 */
describe("organisations are kept apart", () => {
  let api: TestApp;
  let intruder: Person;
  let victim: { orgId: string; owner: Person };
  const examples: Record<string, string> = {};

  beforeAll(async () => {
    api = await createTestApp();
    intruder = (await api.newOrg("intruder")).owner;
    victim = await api.newOrg("victim");
    const station = await api.call("POST", `/api/orgs/${victim.orgId}/stations`, {
      cookie: victim.owner.cookie,
      body: { name: "Main", slug: "main", timezone: "UTC" },
    });
    const invited = await api.call("POST", `/api/orgs/${victim.orgId}/invitations`, {
      cookie: victim.owner.cookie,
      body: { email: "pending@victim.test", role: "member", stationRoles: [] },
    });
    const Id = z.object({ id: z.string() });
    const library = async (path: string, body: unknown): Promise<string> => {
      const made = await api.call("POST", `/api/orgs/${victim.orgId}/library${path}`, {
        cookie: victim.owner.cookie,
        body,
      });
      return Id.parse(made.body).id;
    };
    // One real id of the victim for every kind of path parameter.
    Object.assign(examples, {
      orgId: victim.orgId,
      stationId: Id.parse(station.body).id,
      userId: victim.owner.userId,
      invitationId: Id.parse(invited.body).id,
      categoryId: await library("/categories", { name: "Hits" }),
      dayPartId: await library("/day-parts", { name: "Always", hours: "1".repeat(168) }),
      attributeId: await library("/attributes", { name: "Language", values: ["Dutch"] }),
      itemId: await library("/items", {
        kind: "song",
        title: "Binnen",
        artists: ["Marco Borsato"],
        cues: { outMs: 200_000 },
      }),
    });
    examples["fileId"] = await giveAudio(api, victim.orgId, String(examples["itemId"]), 200_000);
    const [artist] = await api.t.admin("select id from artist where org_id = $1", [victim.orgId]);
    examples["artistId"] = String(artist?.["id"]);

    // The victim's station has programming and a schedule of its own.
    const atStation = async (method: string, path: string, body: unknown): Promise<unknown> => {
      const reply = await api.call(method, `/api/orgs/${victim.orgId}/stations/${examples["stationId"]}${path}`, {
        cookie: victim.owner.cookie,
        body,
      });
      if (reply.status >= 300) throw new Error(`${method} ${path} answered ${reply.status}`);
      return reply.body;
    };
    const day = "2040-05-14";
    const clockId = Id.parse(
      await atStation("POST", "/clocks", {
        name: "Day",
        elements: [{ kind: "item", itemId: examples["itemId"] }],
      }),
    ).id;
    const templateId = Id.parse(
      await atStation("POST", "/day-templates", {
        name: "Every day",
        hours: Array.from({ length: 24 }, () => clockId),
      }),
    ).id;
    await atStation("PUT", `/special-days/${day}`, { templateId });
    await atStation("POST", "/schedule/generate", { from: day, allowMissingAudio: true });
    const [entry] = await api.t.admin("select id, hour_id from schedule_entry where org_id = $1 order by id limit 1", [
      victim.orgId,
    ]);
    Object.assign(examples, {
      clockId,
      templateId,
      day,
      feedId: Id.parse(await atStation("POST", "/feeds", { name: "News", kind: "news", expectedMs: 180_000 })).id,
      breakTypeId: Id.parse(await atStation("POST", "/break-types", { name: "Mid-hour", expectedMs: 60_000 })).id,
      hourId: String(entry?.["hour_id"]),
      entryId: String(entry?.["id"]),
    });

    // And advertisers, a campaign, an ad source and a spot placed by hand.
    const ads = async (method: string, path: string, body: unknown): Promise<string> => {
      const reply = await api.call(method, `/api/orgs/${victim.orgId}/ads${path}`, {
        cookie: victim.owner.cookie,
        body,
      });
      if (reply.status >= 300) throw new Error(`${method} ${path} answered ${reply.status}`);
      return Id.parse(reply.body).id;
    };
    const spotItem = await library("/items", { kind: "spot", title: "Bakery", code: "CP1", cues: { outMs: 20_000 } });
    const sectorId = await ads("POST", "/sectors", { name: "Bakeries" });
    const advertiserId = await ads("POST", "/advertisers", { name: "Bakery Jansen", sectorId });
    await api.call("PUT", `/api/orgs/${victim.orgId}/ads/spots/${spotItem}`, {
      cookie: victim.owner.cookie,
      body: { advertiserId },
    });
    const withBreak = Id.parse(
      await atStation("POST", "/clocks", {
        name: "With a break",
        elements: [{ kind: "break", breakTypeId: examples["breakTypeId"] }],
      }),
    ).id;
    const breakDay = "2040-05-15";
    const breakTemplate = Id.parse(
      await atStation("POST", "/day-templates", {
        name: "Breaks",
        hours: Array.from({ length: 24 }, () => withBreak),
      }),
    ).id;
    await atStation("PUT", `/special-days/${breakDay}`, { templateId: breakTemplate });
    Object.assign(examples, {
      sectorId,
      advertiserId,
      campaignId: await ads("POST", "/campaigns", {
        advertiserId,
        name: "Spring",
        startsOn: breakDay,
        endsOn: breakDay,
        spots: [{ itemId: spotItem }],
      }),
      placementId: Id.parse(
        await atStation("POST", "/ads/placements", {
          hourStartsAt: `${breakDay}T10:00:00Z`,
          breakTypeId: examples["breakTypeId"],
          ordinal: 0,
          itemId: spotItem,
        }),
      ).id,
      sourceId: Id.parse(await atStation("POST", "/ads/sources", { name: "Other planner", format: "onair_spots" })).id,
    });
    examples["boxId"] = z.object({ box: Id }).parse(await atStation("POST", "/boxes", { name: "Rack" })).box.id;
    examples["streamId"] = Id.parse(
      await atStation("POST", "/streams", { name: "Main stream", url: "https://streams.example.org/live" }),
    ).id;
    examples["deviceId"] = Id.parse(
      await atStation("POST", "/devices", {
        name: "UPS",
        driver: "ups-rfc1628",
        host: "192.168.1.104",
        community: "example",
      }),
    ).id;
    // An alert as the watch writes one.
    examples["alertId"] = "alr_000000000000000000000000a1";
    await api.t.admin(
      `insert into alert (id, org_id, station_id, code, subject_kind, subject_id, subject_name, severity, detail, opened_at)
       values ($1, $2, $3, 'box_silent', 'box', $4, 'Rack', 'error', '{"code":"box_silent","role":"on_air","lastSeenAt":null}', now())`,
      [examples["alertId"], victim.orgId, examples["stationId"], examples["boxId"]],
    );
  });

  afterAll(async () => {
    await api.dispose();
  });

  const orgRoutes = (): { method: string; path: string }[] => {
    const seen = new Set<string>();
    const routes: { method: string; path: string }[] = [];
    for (const route of api.app.routes) {
      if (route.method === "ALL" || !route.path.startsWith("/api/orgs/:orgId")) continue;
      const key = `${route.method} ${route.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({ method: route.method, path: route.path });
    }
    return routes;
  };

  const fill = (path: string): string =>
    path.replaceAll(/:(\w+)/g, (_, name: string) => {
      const example = examples[name];
      if (!example) throw new Error(`isolation.test.ts has no example for the path parameter :${name}`);
      return example;
    });

  test("there are organisation routes to check", () => {
    expect(orgRoutes().length).toBeGreaterThanOrEqual(10);
  });

  test("every organisation route answers 'not found' to a member of another organisation", async () => {
    const answers: Record<string, number> = {};
    for (const route of orgRoutes()) {
      const reply = await api.call(route.method, fill(route.path), {
        cookie: intruder.cookie,
        body: route.method === "GET" ? undefined : {},
      });
      answers[`${route.method} ${route.path}`] = reply.status;
      expect(reply.body).toEqual({ error: { code: "not_found", message: "Not found." } });
    }
    expect(Object.values(answers).filter((status) => status !== 404)).toEqual([]);
  });

  test("the same routes work for the victim's own owner, so the test above is not vacuous", async () => {
    const reply = await api.call("GET", `/api/orgs/${victim.orgId}/members`, { cookie: victim.owner.cookie });
    expect(reply.status).toBe(200);
  });

  test("an organisation that does not exist looks the same as someone else's", async () => {
    for (const orgId of ["org_00000000000000000000000000", "not-an-id", victim.owner.userId]) {
      const reply = await api.call("GET", `/api/orgs/${orgId}`, { cookie: intruder.cookie });
      expect(reply).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
    }
  });

  test("nothing of the victim changed", async () => {
    const [counts] = await api.t.admin(
      `select (select count(*)::int from station where org_id = $1) as stations,
              (select count(*)::int from member where org_id = $1) as members,
              (select count(*)::int from invitation where org_id = $1 and revoked_at is null and accepted_at is null) as open_invitations,
              (select count(*)::int from item where org_id = $1 and title = 'Binnen' and archived_at is null) as items,
              (select count(*)::int from category where org_id = $1 and name = 'Hits') as categories,
              (select count(*)::int from artist where org_id = $1 and name = 'Marco Borsato') as artists,
              (select count(*)::int from day_part where org_id = $1) as day_parts,
              (select count(*)::int from attribute_value where org_id = $1) as attribute_values,
              (select count(*)::int from alert where org_id = $1 and acknowledged_at is null) as unseen_alerts,
              (select count(*)::int from alert_recipient where org_id = $1) as alert_recipients`,
      [victim.orgId],
    );
    expect(counts).toEqual({
      stations: 1,
      members: 1,
      open_invitations: 1,
      items: 1,
      categories: 1,
      artists: 1,
      day_parts: 1,
      attribute_values: 1,
      unseen_alerts: 1,
      alert_recipients: 0,
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
