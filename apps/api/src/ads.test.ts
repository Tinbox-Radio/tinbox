import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { addDays, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Advertiser = z.object({
  id: z.string(),
  name: z.string(),
  sectorId: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  archived: z.boolean(),
});
const Spot = z.object({
  itemId: z.string(),
  advertiserId: z.string(),
  voice: z.string().nullable(),
  title: z.string(),
  code: z.string().nullable(),
  durationMs: z.number().nullable(),
  hasAudio: z.boolean(),
});
const Rule = z.object({
  id: z.string(),
  stationId: z.string(),
  playsPerDay: z.array(z.number()),
  hours: z.string(),
  breakTypeIds: z.array(z.string()).nullable(),
  position: z.string(),
  spread: z.string(),
  weeks: z.object({ kind: z.string(), length: z.number().optional(), week: z.number().optional() }),
});
const Campaign = z.object({
  id: z.string(),
  advertiserId: z.string(),
  name: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  status: z.enum(["planned", "running", "finished", "cancelled"]),
  cancelledAt: z.string().nullable(),
  separation: z.object({ advertiser: z.boolean(), sector: z.boolean(), voice: z.boolean() }),
  spots: z.array(
    z.object({ itemId: z.string(), share: z.number(), startsOn: z.string().nullable(), endsOn: z.string().nullable() }),
  ),
  rules: z.array(Rule),
});
const Audit = z.object({ entries: z.array(z.object({ action: z.string(), before: z.unknown(), after: z.unknown() })) });

const ZONE = "Europe/Brussels";
const ALL_HOURS = "1".repeat(168);

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

const rule = (stationId: string, more: Record<string, unknown> = {}) => ({
  stationId,
  playsPerDay: [4, 4, 4, 4, 4, 0, 0],
  hours: ALL_HOURS,
  ...more,
});

describe("advertisers, spots and campaigns", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let sales: Person; // ad sales at main
  let programmer: Person; // programmer at main
  let viewer: Person; // viewer at main
  let salesElsewhere: Person; // ad sales at second only
  let today: string;
  let opticians: string;
  let alfa: string;
  let spotA: string;
  let spotB: string;
  let song: string;

  const ads = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/ads${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/ads${path}`, { cookie: person.cookie, body }),
  });

  const day = (offset: number): string => addDays(today, offset);

  /** A campaign of Alfa with one spot; rules and everything else as given. */
  const booking = (more: Record<string, unknown> = {}) => ({
    advertiserId: alfa,
    name: "Spring glasses",
    startsOn: day(10),
    endsOn: day(20),
    spots: [{ itemId: spotA }],
    ...more,
  });

  beforeAll(async () => {
    api = await createTestApp();
    today = wallTime(api.now().getTime(), ZONE).day;
    org = await api.newOrg("shore");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    second = await station("second");
    sales = await api.newMember(org, "sales@shore.test", [{ stationId: main, role: "ad_sales" }]);
    programmer = await api.newMember(org, "programmer@shore.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@shore.test", [{ stationId: main, role: "viewer" }]);
    salesElsewhere = await api.newMember(org, "sales2@shore.test", [{ stationId: second, role: "ad_sales" }]);

    const item = async (body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library/items`, { cookie: org.owner.cookie, body }));
    spotA = await item({ kind: "spot", title: "Alfa spring", code: "CP00000310", cues: { outMs: 20_000 } });
    spotB = await item({ kind: "spot", title: "Alfa summer", code: "CP00000311", cues: { outMs: 30_000 } });
    song = await item({ kind: "song", title: "Zomer", artists: ["De Zon"], cues: { outMs: 180_000 } });
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("sectors", () => {
    test("the sales team keeps the station's own list of sectors", async () => {
      opticians = made(await ads(sales).send("POST", "/sectors", { name: "Opticians" }));
      const bars = made(await ads(sales).send("POST", "/sectors", { name: "Bars" }));
      expect(ok(z.array(z.object({ id: z.string(), name: z.string() })), await ads(sales).get("/sectors"))).toEqual([
        { id: bars, name: "Bars" },
        { id: opticians, name: "Opticians" },
      ]);
      expect(await ads(sales).send("PUT", `/sectors/${bars}`, { name: "Cafés" })).toMatchObject({
        status: 200,
        body: { id: bars, name: "Cafés" },
      });
      expect((await ads(sales).send("DELETE", `/sectors/${bars}`)).status).toBe(204);
      expect((await ads(sales).send("DELETE", `/sectors/${bars}`)).status).toBe(404);
    });

    test("a name is used once, however it is written", async () => {
      expect(await ads(sales).send("POST", "/sectors", { name: " opticians " })).toMatchObject({
        status: 409,
        body: { error: { code: "name_taken" } },
      });
      expect((await ads(sales).send("POST", "/sectors", { name: "  " })).status).toBe(400);
    });
  });

  describe("advertisers", () => {
    test("an advertiser is made with what the station knows about them", async () => {
      const reply = await ads(sales).send("POST", "/advertisers", {
        name: "Optiek Alfa",
        sectorId: opticians,
        email: "info@alfa.example",
        notes: "  Pays per quarter.  ",
        phone: "",
      });
      alfa = made(reply);
      expect(Advertiser.parse(reply.body)).toMatchObject({
        name: "Optiek Alfa",
        sectorId: opticians,
        email: "info@alfa.example",
        notes: "Pays per quarter.",
        archived: false,
      });
      expect(reply.body).toMatchObject({ phone: null });
      expect(ok(Advertiser, await ads(sales).get(`/advertisers/${alfa}`)).name).toBe("Optiek Alfa");
    });

    test("what is wrong with an advertiser is refused", async () => {
      expect(await ads(sales).send("POST", "/advertisers", { name: "optiek  alfa" })).toMatchObject({
        status: 409,
        body: { error: { code: "name_taken" } },
      });
      expect((await ads(sales).send("POST", "/advertisers", { name: "X", email: "not an address" })).status).toBe(400);
      expect((await ads(sales).send("POST", "/advertisers", { name: "X", turnover: 1 })).status).toBe(400);
      const stranger = await ads(sales).send("POST", "/advertisers", {
        name: "X",
        sectorId: "sec_00000000000000000000000000",
      });
      expect(stranger.status).toBe(400);
      expect((await ads(sales).get("/advertisers/adv_00000000000000000000000000")).status).toBe(404);
      expect((await ads(sales).get("/advertisers/not-an-id")).status).toBe(404);
    });

    test("only what is sent changes, and an archived advertiser leaves the list", async () => {
      const cafe = made(await ads(sales).send("POST", "/advertisers", { name: "Café Gamma", phone: "09 123" }));
      const patched = await ads(sales).send("PATCH", `/advertisers/${cafe}`, { contactName: "Gus", archived: true });
      expect(patched).toMatchObject({
        status: 200,
        body: { name: "Café Gamma", phone: "09 123", contactName: "Gus", archived: true },
      });
      const listed = ok(z.array(Advertiser), await ads(sales).get("/advertisers"));
      expect(listed.map((entry) => entry.name)).toEqual(["Optiek Alfa"]);
      const all = ok(z.array(Advertiser), await ads(sales).get("/advertisers?archived=true"));
      expect(all.map((entry) => entry.name)).toEqual(["Café Gamma", "Optiek Alfa"]);
      expect((await ads(sales).send("DELETE", `/advertisers/${cafe}`)).status).toBe(204);
    });

    test("a sector that advertisers are in cannot be removed", async () => {
      expect(await ads(sales).send("DELETE", `/sectors/${opticians}`)).toMatchObject({
        status: 409,
        body: { error: { code: "in_use" } },
      });
    });
  });

  describe("spots", () => {
    test("a spot from the library becomes an advertiser's spot", async () => {
      const reply = await ads(sales).send("PUT", `/spots/${spotA}`, { advertiserId: alfa, voice: "An" });
      expect(ok(Spot, reply)).toEqual({
        itemId: spotA,
        advertiserId: alfa,
        voice: "An",
        title: "Alfa spring",
        code: "CP00000310",
        durationMs: 20_000,
        hasAudio: false,
      });
      expect((await ads(sales).send("PUT", `/spots/${spotB}`, { advertiserId: alfa })).status).toBe(200);
      const listed = ok(z.array(Spot), await ads(sales).get(`/spots?advertiserId=${alfa}`));
      expect(listed.map((entry) => [entry.title, entry.voice])).toEqual([
        ["Alfa spring", "An"],
        ["Alfa summer", null],
      ]);
    });

    test("music is not sold, and an item that is not there is not found", async () => {
      expect(await ads(sales).send("PUT", `/spots/${song}`, { advertiserId: alfa })).toMatchObject({
        status: 409,
        body: { error: { code: "not_a_spot" } },
      });
      const missing = await ads(sales).send("PUT", "/spots/itm_00000000000000000000000000", { advertiserId: alfa });
      expect(missing.status).toBe(404);
      const stranger = await ads(sales).send("PUT", `/spots/${spotB}`, {
        advertiserId: "adv_00000000000000000000000000",
      });
      expect(stranger.status).toBe(400);
    });
  });

  describe("campaigns", () => {
    let spring: string;

    test("a campaign is saved whole: its dates, its spots and what it asks of each station", async () => {
      const reply = await ads(sales).send(
        "POST",
        "/campaigns",
        booking({
          reference: "2026-014",
          spots: [{ itemId: spotA, share: 2 }, { itemId: spotB }],
          rules: [rule(main, { position: "first", weeks: { kind: "cycle", length: 3, week: 2 } })],
        }),
      );
      spring = made(reply);
      const saved = Campaign.parse(reply.body);
      expect(saved).toMatchObject({
        name: "Spring glasses",
        status: "planned",
        cancelledAt: null,
        separation: { advertiser: true, sector: true, voice: false },
        spots: [
          { itemId: spotA, share: 2, startsOn: null, endsOn: null },
          { itemId: spotB, share: 1 },
        ].toSorted((a, b) => (a.itemId < b.itemId ? -1 : 1)),
      });
      expect(saved.rules).toHaveLength(1);
      expect(saved.rules[0]).toMatchObject({
        stationId: main,
        playsPerDay: [4, 4, 4, 4, 4, 0, 0],
        breakTypeIds: null,
        position: "first",
        spread: "even",
        weeks: { kind: "cycle", length: 3, week: 2 },
      });
      // The station has no breaks yet, so every play is reported as having no place.
      expect(reply.body).toMatchObject({ planning: [{ stationId: main, planned: 0 }] });
      expect(ok(Campaign, await ads(sales).get(`/campaigns/${spring}`))).toEqual(saved);
    });

    test("its status follows from its dates and the day", async () => {
      const running = made(
        await ads(sales).send("POST", "/campaigns", booking({ name: "Now", startsOn: day(-3), endsOn: day(3) })),
      );
      const finished = made(
        await ads(sales).send("POST", "/campaigns", booking({ name: "Then", startsOn: day(-9), endsOn: day(-1) })),
      );
      const names = async (query: string): Promise<string[]> =>
        ok(z.array(Campaign), await ads(sales).get(`/campaigns${query}`)).map((entry) => entry.name);
      expect(await names("?status=running")).toEqual(["Now"]);
      expect(await names("?status=finished")).toEqual(["Then"]);
      expect(await names("?status=planned")).toEqual(["Spring glasses"]);
      expect(await names(`?advertiserId=${alfa}`)).toEqual(["Then", "Now", "Spring glasses"]);
      expect((await ads(sales).send("DELETE", `/campaigns/${running}`)).status).toBe(204);
      expect((await ads(sales).send("DELETE", `/campaigns/${finished}`)).status).toBe(204);
    });

    test("saving again replaces the spots and rules; a rule that is sent with its id stays the same rule", async () => {
      const before = ok(Campaign, await ads(sales).get(`/campaigns/${spring}`));
      const ruleId = before.rules[0]?.id ?? "";
      const reply = await ads(sales).send(
        "PUT",
        `/campaigns/${spring}`,
        booking({
          name: "Spring glasses 2026",
          spots: [{ itemId: spotB, startsOn: day(12) }],
          rules: [
            rule(main, { id: ruleId, spread: "every_hour", playsPerDay: undefined }),
            rule(main, { position: "last" }),
          ],
        }),
      );
      const after = ok(Campaign, reply);
      expect(after.name).toBe("Spring glasses 2026");
      expect(after.spots).toEqual([{ itemId: spotB, share: 1, startsOn: day(12), endsOn: null }]);
      expect(after.rules).toHaveLength(2);
      expect(after.rules.find((entry) => entry.id === ruleId)).toMatchObject({
        spread: "every_hour",
        position: "any",
        weeks: { kind: "all" },
        playsPerDay: [0, 0, 0, 0, 0, 0, 0],
      });
      expect(after.rules.find((entry) => entry.id !== ruleId)).toMatchObject({ position: "last", spread: "even" });
    });

    test("what is wrong with a campaign is refused, and nothing of it is stored", async () => {
      const wrong = async (more: Record<string, unknown>): Promise<number> =>
        (await ads(sales).send("POST", "/campaigns", booking({ name: "Wrong", ...more }))).status;
      expect(await wrong({ endsOn: day(9) })).toBe(400);
      expect(await wrong({ startsOn: "2026-02-30" })).toBe(400);
      expect(await wrong({ spots: [{ itemId: spotA }, { itemId: spotA }] })).toBe(400);
      expect(await wrong({ spots: [{ itemId: spotA, share: 0 }] })).toBe(400);
      expect(await wrong({ spots: [{ itemId: spotA, startsOn: day(21) }] })).toBe(400);
      expect(await wrong({ rules: [rule(main, { hours: "1".repeat(167) })] })).toBe(400);
      expect(await wrong({ rules: [rule(main, { playsPerDay: [1, 1, 1] })] })).toBe(400);
      expect(await wrong({ rules: [rule(main, { weeks: { kind: "cycle", length: 2, week: 3 } })] })).toBe(400);
      expect(await wrong({ rules: [rule(main, { breakTypeIds: [] })] })).toBe(400);
      // A spot that is not this advertiser's, a break type and a rule that are not there.
      expect(await wrong({ spots: [{ itemId: song }] })).toBe(400);
      expect(await wrong({ rules: [rule(main, { breakTypeIds: ["brk_00000000000000000000000000"] })] })).toBe(400);
      expect(await wrong({ rules: [rule(main, { id: "crl_00000000000000000000000000" })] })).toBe(400);
      expect(await wrong({ advertiserId: "adv_00000000000000000000000000", spots: [] })).toBe(400);
      const listed = ok(z.array(Campaign), await ads(sales).get("/campaigns"));
      expect(listed.map((entry) => entry.name)).toEqual(["Spring glasses 2026"]);
    });

    test("a cancelled campaign stays, with the day it was cancelled", async () => {
      const reply = await ads(sales).send("PUT", `/campaigns/${spring}`, booking({ cancelled: true }));
      expect(ok(Campaign, reply)).toMatchObject({ status: "cancelled", cancelledAt: api.now().toISOString() });
      const again = await ads(sales).send("PUT", `/campaigns/${spring}`, booking({ cancelled: false }));
      expect(ok(Campaign, again)).toMatchObject({ status: "planned", cancelledAt: null });
    });

    test("a spot in a campaign and an advertiser with campaigns cannot be removed", async () => {
      expect(await ads(sales).send("DELETE", `/spots/${spotA}`)).toMatchObject({
        status: 409,
        body: { error: { code: "in_use" } },
      });
      expect(await ads(sales).send("DELETE", `/advertisers/${alfa}`)).toMatchObject({
        status: 409,
        body: { error: { code: "in_use" } },
      });
      expect((await ads(sales).send("DELETE", `/spots/${spotB}`)).status).toBe(204);
      expect((await ads(sales).send("PUT", `/spots/${spotB}`, { advertiserId: alfa })).status).toBe(200);
    });

    test("a spot that a campaign plays stays its advertiser's; one that no campaign plays goes over", async () => {
      const beta = made(await ads(sales).send("POST", "/advertisers", { name: "Beta" }));
      expect(await ads(sales).send("PUT", `/spots/${spotA}`, { advertiserId: beta })).toMatchObject({
        status: 409,
        body: { error: { code: "in_use" } },
      });
      // Who speaks it is still said anew.
      const spoken = await ads(sales).send("PUT", `/spots/${spotA}`, { advertiserId: alfa, voice: "Bo" });
      expect(ok(Spot, spoken)).toMatchObject({ advertiserId: alfa, voice: "Bo" });
      expect((await ads(sales).send("PUT", `/spots/${spotA}`, { advertiserId: alfa, voice: "An" })).status).toBe(200);
      const over = await ads(sales).send("PUT", `/spots/${spotB}`, { advertiserId: beta });
      expect(ok(Spot, over)).toMatchObject({ advertiserId: beta });
      expect((await ads(sales).send("PUT", `/spots/${spotB}`, { advertiserId: alfa })).status).toBe(200);
      expect((await ads(sales).send("DELETE", `/advertisers/${beta}`)).status).toBe(204);
    });

    test("a campaign that never aired can be removed", async () => {
      const short = made(await ads(sales).send("POST", "/campaigns", booking({ name: "Short" })));
      expect((await ads(sales).send("DELETE", `/campaigns/${short}`)).status).toBe(204);
      expect((await ads(sales).get(`/campaigns/${short}`)).status).toBe(404);
      expect((await ads(sales).send("DELETE", `/campaigns/${short}`)).status).toBe(404);
    });
  });

  describe("who may do what", () => {
    test("the sales team changes; a programmer reads; a viewer does not see the clients", async () => {
      expect((await ads(programmer).get("/advertisers")).status).toBe(200);
      expect((await ads(programmer).get("/campaigns")).status).toBe(200);
      expect((await ads(programmer).send("POST", "/advertisers", { name: "Mine" })).status).toBe(403);
      expect((await ads(programmer).send("POST", "/campaigns", booking())).status).toBe(403);
      expect((await ads(programmer).send("PUT", `/spots/${spotA}`, { advertiserId: alfa })).status).toBe(403);
      for (const path of ["/sectors", "/advertisers", `/advertisers/${alfa}`, "/spots", "/campaigns"]) {
        expect((await ads(viewer).get(path)).status).toBe(403);
      }
      expect((await ads(viewer).send("POST", "/sectors", { name: "Mine" })).status).toBe(403);
      expect((await ads(org.owner).send("POST", "/sectors", { name: "Bakeries" })).status).toBe(201);
    });

    test("what a campaign asks of a station takes the right to plan that station's ads", async () => {
      // The sales team of the second station shares the advertisers, but does not book the main station.
      expect((await ads(salesElsewhere).get("/advertisers")).status).toBe(200);
      const forMain = await ads(salesElsewhere).send("POST", "/campaigns", booking({ rules: [rule(main)] }));
      expect(forMain.status).toBe(403);
      const own = await ads(salesElsewhere).send(
        "POST",
        "/campaigns",
        booking({ name: "Second", rules: [rule(second)] }),
      );
      const campaignId = made(own);
      // Nor does the main station's team change a campaign that runs at the second.
      expect((await ads(sales).send("PUT", `/campaigns/${campaignId}`, booking({ name: "Taken" }))).status).toBe(403);
      expect((await ads(sales).send("DELETE", `/campaigns/${campaignId}`)).status).toBe(403);
      expect((await ads(salesElsewhere).send("DELETE", `/campaigns/${campaignId}`)).status).toBe(204);
    });
  });

  test("every change is in the audit trail", async () => {
    const trail = Audit.parse(
      (await api.call("GET", `/api/orgs/${org.orgId}/audit?limit=100`, { cookie: org.owner.cookie })).body,
    );
    const actions = new Set(trail.entries.map((entry) => entry.action));
    for (const action of [
      "sector.create",
      "sector.update",
      "sector.delete",
      "advertiser.create",
      "advertiser.update",
      "advertiser.delete",
      "spot.update",
      "spot.delete",
      "campaign.create",
      "campaign.update",
      "campaign.delete",
    ]) {
      expect(actions).toContain(action);
    }
    const cancelled = trail.entries.find(
      (entry) => entry.action === "campaign.update" && JSON.stringify(entry.after).includes('"status":"cancelled"'),
    );
    expect(cancelled?.before).toMatchObject({ status: "planned" });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
