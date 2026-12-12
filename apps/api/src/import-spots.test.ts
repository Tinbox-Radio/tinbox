import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type SpotsExport, type SpotsReport, spotsExportOf } from "@tinbox/importer-caliope";
import { spotsFixture, type SpotsFixtureDays } from "@tinbox/importer-caliope/spots-fixture";
import { addDays, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { importOnAirSpots, type ImportSpotsOptions } from "./services/import-spots.ts";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Placement = z.object({
  id: z.string(),
  itemId: z.string(),
  position: z.number(),
  origin: z.string(),
  campaignId: z.string().nullable(),
  dropped: z.array(z.string()),
});
const Break = z.object({
  day: z.string(),
  hour: z.number(),
  breakTypeId: z.string(),
  ordinal: z.number(),
  lengthMs: z.number(),
  maxSpots: z.number().nullable(),
  maxMs: z.number().nullable(),
  spots: z.array(Placement),
});
const Breaks = z.object({
  breaks: z.array(Break),
  items: z.record(z.string(), z.object({ code: z.string().nullable() })),
});
const Campaigns = z.array(
  z.object({
    name: z.string(),
    status: z.string(),
    startsOn: z.string(),
    endsOn: z.string(),
    separation: z.object({ advertiser: z.boolean(), sector: z.boolean(), voice: z.boolean() }),
  }),
);
const BreakTypes = z.array(z.object({ id: z.string(), maxSpots: z.number().nullable(), maxMs: z.number().nullable() }));
const Schedule = z.object({
  hours: z.array(
    z.object({
      hour: z.number(),
      revision: z.number(),
      entries: z.array(
        z.object({ kind: z.string(), offsetMs: z.number().nullable(), durationMs: z.number(), reserve: z.boolean() }),
      ),
    }),
  ),
});

type BreaksOf = z.output<typeof Breaks>;

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SPRING_HOURS = [10, 13, 15, 18];

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

const isWeekend = (day: string): boolean => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

/** Every spot in the breaks as (day, hour, break type, place, code), in the order of the view. */
const plays = (view: BreaksOf) =>
  view.breaks.flatMap((held) =>
    held.spots.map((spot) => ({
      day: held.day,
      hour: held.hour,
      breakTypeId: held.breakTypeId,
      position: spot.position,
      code: view.items[spot.itemId]?.code ?? null,
    })),
  );

const tallies = (report: SpotsReport) => ({
  sectors: report.sectors,
  advertisers: report.advertisers,
  spots: report.spots,
  campaigns: report.campaigns,
  breakLimits: report.breakLimits,
});

describe("OnAir Spots' campaigns in a station's breaks", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let stationId: string;
  let today: string;
  let top: string;
  let mid: string;
  let days: SpotsFixtureDays;
  let source: SpotsExport;

  const day = (offset: number): string => addDays(today, offset);

  const station = {
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${stationId}${path}`, { cookie: org.owner.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${stationId}${path}`, { cookie: org.owner.cookie, body }),
  };

  const run = (from: SpotsExport = source, more: Partial<ImportSpotsOptions> = {}) =>
    importOnAirSpots(api.t.db, org.orgId, { id: stationId, timezone: ZONE }, from, {
      now: api.now(),
      // The station's clocks were made in Tinbox: Spots' blocks are told which break type they are.
      breakTypeNames: new Map([
        [3, "After the news"],
        [14, "Mid-hour"],
        [42, "Mid-hour"],
      ]),
      ...more,
    });

  const breaksOf = async (from: string, count = 1): Promise<BreaksOf> =>
    ok(Breaks, await station.get(`/ads/breaks?from=${from}&days=${count}`));

  const campaigns = async () =>
    ok(Campaigns, await api.call("GET", `/api/orgs/${org.orgId}/ads/campaigns`, { cookie: org.owner.cookie }));

  const breakTypes = async () => ok(BreakTypes, await station.get("/break-types"));

  /** An hour of the stored schedule: its revision and how long each of its three breaks is. */
  const hourOf = async (of: string, hour: number) => {
    const found = ok(Schedule, await station.get(`/schedule?from=${of}`)).hours.find((entry) => entry.hour === hour);
    if (!found) throw new Error(`no hour ${hour} on ${of}`);
    return {
      revision: found.revision,
      breaks: found.entries.filter((entry) => entry.kind === "break").map((entry) => entry.durationMs),
    };
  };

  beforeAll(async () => {
    api = await createTestApp();
    today = wallTime(api.now().getTime(), ZONE).day;
    org = await api.newOrg("zeezicht");
    stationId = made(
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "Main", slug: "main", timezone: ZONE },
      }),
    );

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const hits = await library("/categories", { name: "Hits" });
    for (let index = 0; index < 24; index++) {
      await library("/items", {
        kind: "song",
        title: `Song ${index}`,
        artists: [`Artist ${index}`],
        categoryIds: [hits],
        cues: { outMs: 3 * MINUTE },
      });
    }
    const signal = await library("/items", { kind: "jingle", title: "Time signal", cues: { outMs: 10 * SECOND } });
    // The spots are in the library under the codes Spots gave them; the fifth commercial is not.
    for (const [code, seconds] of [
      ["CP00000001", 30],
      ["CP00000002", 20],
      ["CP00000003", 25],
      ["CP00000004", 15],
    ] as const) {
      await library("/items", { kind: "spot", title: `Spot ${code}`, code, cues: { outMs: seconds * SECOND } });
    }

    const create = async (path: string, body: unknown): Promise<string> => made(await station.send("POST", path, body));
    top = await create("/break-types", { name: "After the news", expectedMs: 45 * SECOND });
    mid = await create("/break-types", { name: "Mid-hour", expectedMs: MINUTE, maxSpots: 2 });
    const songs = (count: number) => Array.from({ length: count }, () => ({ kind: "category", categoryIds: [hits] }));
    const clock = await create("/clocks", {
      name: "Day",
      elements: [
        { kind: "item", itemId: signal, start: { kind: "fixed", offsetMs: 0 } },
        { kind: "break", breakTypeId: top },
        ...songs(5),
        { kind: "break", breakTypeId: mid },
        ...songs(6),
        { kind: "break", breakTypeId: mid },
        ...songs(12),
      ],
    });
    const template = await create("/day-templates", {
      name: "Every day",
      hours: Array.from({ length: 24 }, () => clock),
    });
    expect((await station.send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) })).status).toBe(200);
    const rules = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
    expect((await station.send("PUT", "/rules", rules)).status).toBe(200);

    // The spring campaign runs ten days from tomorrow and changes its spot on the fifth; the sale
    // runs a week from the day after: five weekdays and a weekend, whatever today is.
    days = {
      spring: { startsOn: day(1), endsOn: day(10), replacedOn: day(5) },
      sale: { startsOn: day(2), endsOn: day(8) },
    };
    source = spotsExportOf(spotsFixture(days));
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("a dry run plans the days and leaves the station as it was", async () => {
    const report = await run(source, { dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.campaigns.created).toBe(6);
    // Four plays a day for ten days, and six on each of five weekdays.
    expect(report.planning).toMatchObject({ to: day(10), placed: 70, unplacedPlays: 0 });
    expect(await campaigns()).toEqual([]);
    expect(plays(await breaksOf(day(1), 10))).toEqual([]);
    expect(await breakTypes()).toEqual([
      { id: top, maxSpots: null, maxMs: null },
      { id: mid, maxSpots: 2, maxMs: null },
    ]);
  });

  test("the import brings the campaigns in and plans their plays in the same go", async () => {
    const report = await run();
    expect(tallies(report)).toEqual({
      sectors: { created: 3, updated: 0, unchanged: 0 },
      advertisers: { created: 4, updated: 0, unchanged: 0, archived: 0 },
      spots: { created: 4, updated: 0, unchanged: 0, missing: 1 },
      campaigns: { created: 6, updated: 0, unchanged: 0, cancelled: 0 },
      breakLimits: 2,
    });
    expect(report.planning).toMatchObject({ to: day(10), placed: 70, unplacedPlays: 0 });

    const found = await campaigns();
    expect(Object.fromEntries(found.map((entry) => [entry.name, entry.status]))).toEqual({
      "Vers brood": "finished",
      "Nieuwe collectie": "cancelled",
      "Lente 2027": "planned",
      Koopjes: "planned",
      "Nooit gepland": "cancelled",
      "Nog niet goedgekeurd": "cancelled",
    });
    expect(found.find((entry) => entry.name === "Lente 2027")).toMatchObject({
      startsOn: day(1),
      endsOn: day(10),
      separation: { advertiser: true, sector: true, voice: false },
    });
    // Spots' own wish to keep voices apart comes along.
    expect(found.find((entry) => entry.name === "Koopjes")?.separation.voice).toBe(true);
  });

  test("a break type takes the limits of the ad blocks it stands for", async () => {
    expect(await breakTypes()).toEqual([
      { id: top, maxSpots: 3, maxMs: 2 * MINUTE },
      { id: mid, maxSpots: 10, maxMs: 5 * MINUTE },
    ]);
  });

  test("named hours play after the news in each of those hours, with the new spot from its day", async () => {
    const before = plays(await breaksOf(day(1), 4)).filter((play) => play.breakTypeId === top);
    expect(before).toEqual(
      [1, 2, 3, 4].flatMap((offset) =>
        SPRING_HOURS.map((hour) => ({ day: day(offset), hour, breakTypeId: top, position: 0, code: "CP00000001" })),
      ),
    );
    const after = plays(await breaksOf(day(5), 6)).filter((play) => play.breakTypeId === top);
    expect(after).toEqual(
      [5, 6, 7, 8, 9, 10].flatMap((offset) =>
        SPRING_HOURS.map((hour) => ({ day: day(offset), hour, breakTypeId: top, position: 0, code: "CP00000003" })),
      ),
    );
    expect(plays(await breaksOf(today)).length + plays(await breaksOf(day(11))).length).toBe(0);
  });

  test("spread plays take six different hours of a weekday, first in a break, and none at the weekend", async () => {
    const sale = plays(await breaksOf(day(1), 10)).filter((play) => play.code === "CP00000002");
    expect(sale).toHaveLength(30);
    for (let offset = 1; offset <= 10; offset++) {
      const ofDay = sale.filter((play) => play.day === day(offset));
      const expected = offset < 2 || offset > 8 || isWeekend(day(offset)) ? 0 : 6;
      expect(ofDay).toHaveLength(expected);
      expect(new Set(ofDay.map((play) => play.hour)).size).toBe(expected);
    }
    // In the blocks at :14 and :42, inside the hours of Spots' clock.
    expect(sale.every((play) => play.breakTypeId === mid && play.position === 0)).toBe(true);
    expect(sale.every((play) => play.hour >= 7 && play.hour <= 19)).toBe(true);
  });

  test("a generated hour has each break as long as its imported spots", async () => {
    const generated = await station.send("POST", "/schedule/generate", {
      from: day(1),
      days: 1,
      allowMissingAudio: true,
    });
    expect(generated.status).toBe(200);
    expect(await hourOf(day(1), 10)).toEqual({ revision: 1, breaks: [30 * SECOND, 0, 0] });
    expect(await hourOf(day(1), 11)).toEqual({ revision: 1, breaks: [0, 0, 0] });
  });

  test("a second run of the same export changes nothing", async () => {
    const before = await breaksOf(day(1), 10);
    const report = await run();
    expect(tallies(report)).toEqual({
      sectors: { created: 0, updated: 0, unchanged: 3 },
      advertisers: { created: 0, updated: 0, unchanged: 4, archived: 0 },
      spots: { created: 0, updated: 0, unchanged: 4, missing: 1 },
      campaigns: { created: 0, updated: 0, unchanged: 6, cancelled: 0 },
      breakLimits: 0,
    });
    expect(report.planning).toBeNull();
    expect(await breaksOf(day(1), 10)).toEqual(before);
    expect((await hourOf(day(1), 10)).revision).toBe(1);
  });

  test("a campaign that starts later in Spots loses its first day, also in an hour with a schedule", async () => {
    const later = spotsExportOf(spotsFixture({ ...days, spring: { ...days.spring, startsOn: day(2) } }));
    const report = await run(later);
    expect(report.campaigns).toEqual({ created: 0, updated: 1, unchanged: 5, cancelled: 0 });
    // The days it had and the days it has now are planned again.
    expect(report.planning).toEqual({ from: day(1), to: day(10), placed: 66, unplacedPlays: 0 });
    expect(plays(await breaksOf(day(1)))).toEqual([]);
    expect(await hourOf(day(1), 10)).toEqual({ revision: 2, breaks: [0, 0, 0] });
    // An hour whose breaks stayed as they were is not touched.
    expect((await hourOf(day(1), 11)).revision).toBe(1);
    source = later;
  });

  test("a campaign that left Spots is cancelled and its plays leave the breaks", async () => {
    const sale = source.campaigns.find((entry) => entry.name === "Koopjes");
    if (!sale) throw new Error("the fixture has no sale");
    const without: SpotsExport = {
      ...source,
      campaigns: source.campaigns.filter((entry) => entry.id !== sale.id),
      rules: source.rules.filter((rule) => rule.campaignId !== sale.id),
    };
    const report = await run(without);
    expect(report.campaigns).toEqual({ created: 0, updated: 0, unchanged: 5, cancelled: 1 });
    expect(report.planning).toEqual({ from: day(2), to: day(8), placed: 28, unplacedPlays: 0 });
    const left = plays(await breaksOf(day(1), 10));
    expect(left).toHaveLength(36);
    expect(left.every((play) => play.breakTypeId === top)).toBe(true);
    expect((await campaigns()).find((entry) => entry.name === "Koopjes")?.status).toBe("cancelled");
  });

  test("the tunes Spots plays around every block become the break types' jingles, also in stored hours", async () => {
    const generated = await station.send("POST", "/schedule/generate", {
      from: day(2),
      days: 1,
      allowMissingAudio: true,
    });
    expect(generated.status).toBe(200);
    expect(await hourOf(day(2), 10)).toEqual({ revision: 1, breaks: [30 * SECOND, 0, 0] });

    // The library gets the two tunes, under the names of their files.
    for (const code of ["Tune In", "TUNE OUT"]) {
      const reply = await api.call("POST", `/api/orgs/${org.orgId}/library/items`, {
        cookie: org.owner.cookie,
        body: { kind: "jingle", title: code, code, cues: { outMs: 5 * SECOND } },
      });
      expect(reply.status).toBe(201);
    }
    const report = await run();
    expect(report.breakJingles).toBe(2);
    // This export has the sale again: it is no longer cancelled.
    expect(report.campaigns).toEqual({ created: 0, updated: 1, unchanged: 5, cancelled: 0 });
    // The break is its opening tune, its spot and its closing tune; one without spots still does not play.
    // Whether the sale, back on, lands in a mid-hour break at ten depends on the day the test runs:
    // each break of the stored hour is held to what the breaks say of it.
    const at10 = await hourOf(day(2), 10);
    const planned = (await breaksOf(day(2))).breaks
      .filter((entry) => entry.hour === 10)
      .toSorted((a, b) => a.ordinal - b.ordinal);
    expect(planned).toHaveLength(3);
    expect(at10.breaks).toEqual(planned.map((entry) => (entry.spots.length > 0 ? entry.lengthMs : 0)));
    expect(at10.breaks[0]).toBe(40 * SECOND);
    expect(at10.revision).toBeGreaterThan(1);
    const held = (await breaksOf(day(3))).breaks.find((entry) => entry.hour === 10 && entry.breakTypeId === top);
    expect(held?.lengthMs).toBe(40 * SECOND);

    const again = await run();
    expect(again.breakJingles).toBe(0);
    expect(again.planning).toBeNull();
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
