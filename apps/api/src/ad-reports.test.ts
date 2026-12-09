import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { play } from "@tinbox/db/schema";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { campaignOn } from "./services/ad-reports.ts";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Counts = z.object({
  planned: z.number(),
  aired: z.number(),
  missed: z.number(),
  unplanned: z.number(),
  pending: z.number(),
  plays: z.number(),
});
const Line = z.object({
  state: z.enum(["aired", "missed", "unplanned", "pending"]),
  day: z.string(),
  hour: z.number(),
  itemId: z.string(),
  advertiserId: z.string().nullable(),
  campaignId: z.string().nullable(),
  breakTypeId: z.string().nullable(),
  plannedHour: z.string().nullable(),
  airedAt: z.string().nullable(),
  airedMs: z.number().nullable(),
});
const Proof = z.object({
  from: z.string(),
  to: z.string(),
  logUntil: z.string().nullable(),
  totals: Counts,
  advertisers: z.array(
    Counts.extend({
      advertiserId: z.string().nullable(),
      name: z.string().nullable(),
      campaigns: z.array(
        Counts.extend({
          campaignId: z.string().nullable(),
          name: z.string().nullable(),
          spots: z.array(Counts.extend({ itemId: z.string(), title: z.string(), code: z.string().nullable() })),
        }),
      ),
    }),
  ),
  lines: z.array(Line).optional(),
});
const FillCounts = z.object({
  breaks: z.number(),
  used: z.number(),
  spots: z.number(),
  spotMs: z.number(),
  freeSpots: z.number().nullable(),
  freeMs: z.number().nullable(),
});
const Fill = z.object({
  from: z.string(),
  days: z.number(),
  totals: FillCounts,
  breakTypes: z.array(
    FillCounts.extend({
      breakTypeId: z.string(),
      name: z.string(),
      maxSpots: z.number().nullable(),
      maxMs: z.number().nullable(),
    }),
  ),
  hours: z.array(FillCounts.extend({ hour: z.number(), breakTypeId: z.string() })),
  byDay: z.array(FillCounts.extend({ day: z.string() })),
});
const Renewals = z.object({
  today: z.string(),
  from: z.string(),
  until: z.string(),
  campaigns: z.array(
    z.object({
      campaignId: z.string(),
      name: z.string(),
      advertiserId: z.string(),
      advertiserName: z.string(),
      startsOn: z.string(),
      endsOn: z.string(),
      daysLeft: z.number(),
      stationIds: z.array(z.string()),
      next: z.object({ campaignId: z.string(), name: z.string(), startsOn: z.string(), endsOn: z.string() }).nullable(),
    }),
  ),
});

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

/** The hours of the day (0 to 23) allowed on every day of the week. */
const mask = (hours: readonly number[]): string =>
  Array.from({ length: 168 }, (_, index) => (hours.includes(index % 24) ? "1" : "0")).join("");

/** The instant a clock on the station's wall shows a time of a day. */
const at = (of: string, time: string): Date => {
  const [hour = 0, minute = 0, second = 0] = time.split(":").map(Number);
  const found = hoursOfDay(of, ZONE).find((entry) => entry.hour === hour);
  if (!found) throw new Error(`no hour ${hour} on ${of}`);
  return new Date(found.startsAt + minute * MINUTE + second * SECOND);
};

const counts = (planned: number, aired: number, missed: number, unplanned: number, pending: number) => ({
  planned,
  aired,
  missed,
  unplanned,
  pending,
  plays: aired + unplanned,
});

const names = (report: z.output<typeof Renewals>) => report.campaigns.map((entry) => entry.name);

describe("the campaign of a play nobody planned", () => {
  const spring = { campaignId: "spring", startsOn: "2027-03-01", endsOn: "2027-03-31" };
  const month = { campaignId: "month", startsOn: "2027-03-15", endsOn: "2027-04-15" };

  test("is the campaign that runs the spot on that day", () => {
    expect(campaignOn([spring], "2027-03-01")).toBe("spring");
    expect(campaignOn([spring], "2027-03-31")).toBe("spring");
    expect(campaignOn([spring], "2027-04-01")).toBeNull();
    expect(campaignOn([], "2027-03-01")).toBeNull();
  });

  test("of two that run it, the one that started last", () => {
    expect(campaignOn([spring, month], "2027-03-20")).toBe("month");
    expect(campaignOn([month, spring], "2027-03-10")).toBe("spring");
  });
});

describe("ads reports", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let stationId: string;
  let sales: Person;
  let viewer: Person;
  let outsider: Person; // a member with no role at the station
  let today: string;
  let song: string;
  let spotA: string;
  let spotB: string;
  let spotC: string;
  let tune: string;
  let zeezicht: string;
  let duin: string;
  let top: string;
  let mid: string;
  let spring: string;
  let sale: string;
  let summer: string;
  let plays = 0;

  const day = (offset: number): string => addDays(today, offset);

  const station = (person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${stationId}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${stationId}${path}`, { cookie: person.cookie, body }),
  });
  const ads = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/ads${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/ads${path}`, { cookie: person.cookie, body }),
  });

  const get = (query: string) => station(sales).get(`/ads/reports/proof?${query}`);
  const proof = async (query: string) => ok(Proof, await get(query));

  /** What the box will report once it plays: an item on air at a time on the station's wall. */
  const heard = async (itemId: string, of: string, time: string, seconds: number | null = null): Promise<void> => {
    const startedAt = at(of, time);
    await api.t.db.withOrg(org.orgId, (tx) =>
      tx.insert(play).values({
        id: newId("play"),
        orgId: org.orgId,
        stationId,
        itemId,
        startedAt,
        endedAt: seconds === null ? null : new Date(startedAt.getTime() + seconds * SECOND),
        source: "box",
        sourceRef: String(++plays),
      }),
    );
  };

  /** A campaign with one spot that plays once in each of the hours, in breaks of one type. */
  const hourly = (
    name: string,
    advertiserId: string,
    itemId: string,
    hours: number[],
    breakTypeId: string,
    days: [number, number],
  ) => ({
    advertiserId,
    name,
    startsOn: day(days[0]),
    endsOn: day(days[1]),
    spots: [{ itemId }],
    rules: [{ stationId, spread: "every_hour", hours: mask(hours), breakTypeIds: [breakTypeId] }],
  });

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
    const elsewhere = made(
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "Second", slug: "second", timezone: ZONE },
      }),
    );
    sales = await api.newMember(org, "sales@zeezicht.test", [{ stationId, role: "ad_sales" }]);
    viewer = await api.newMember(org, "viewer@zeezicht.test", [{ stationId, role: "viewer" }]);
    outsider = await api.newMember(org, "outsider@zeezicht.test", [{ stationId: elsewhere, role: "ad_sales" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const hits = await library("/categories", { name: "Hits" });
    for (let index = 0; index < 24; index++) {
      song = await library("/items", {
        kind: "song",
        title: `Song ${index}`,
        artists: [`Artist ${index}`],
        categoryIds: [hits],
        cues: { outMs: 3 * MINUTE },
      });
    }
    const spot = (title: string, code: string, seconds: number) =>
      library("/items", { kind: "spot", title, code, cues: { outMs: seconds * SECOND } });
    spotA = await spot("Zeezicht spring", "CP00000001", 30);
    spotB = await spot("De Duin sale", "CP00000002", 20);
    // A spot in the library that is nobody's.
    spotC = await spot("Old spot", "CP00000003", 15);
    // The tune that opens a break: the old system had it in the library as a commercial.
    tune = await spot("Ads open", "tune in", 5);

    zeezicht = made(await ads(sales).send("POST", "/advertisers", { name: "Optiek Zeezicht", sectorId: null }));
    duin = made(await ads(sales).send("POST", "/advertisers", { name: "Fietsen De Duin", sectorId: null }));
    for (const [itemId, advertiserId] of [
      [spotA, zeezicht],
      [spotB, duin],
    ]) {
      expect((await ads(sales).send("PUT", `/spots/${itemId}`, { advertiserId })).status).toBe(200);
    }

    const create = async (path: string, body: unknown): Promise<string> =>
      made(await station(org.owner).send("POST", path, body));
    top = await create("/break-types", {
      name: "After the news",
      expectedMs: 45 * SECOND,
      maxSpots: 2,
      maxMs: MINUTE,
      openItemId: tune,
    });
    mid = await create("/break-types", { name: "Mid-hour", expectedMs: MINUTE });
    const songs = (count: number) => Array.from({ length: count }, () => ({ kind: "category", categoryIds: [hits] }));
    const clock = await create("/clocks", {
      name: "Day",
      elements: [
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
    const week = await station(org.owner).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);

    // Spring plays after the news at 10, 13, 15 and 18 h for three days from tomorrow; the sale
    // plays in the hour at 10 and 11 h, tomorrow only.
    spring = made(
      await ads(sales).send("POST", "/campaigns", hourly("Spring", zeezicht, spotA, [10, 13, 15, 18], top, [1, 3])),
    );
    sale = made(await ads(sales).send("POST", "/campaigns", hourly("Sale", duin, spotB, [10, 11], mid, [1, 1])));
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("proof of play", () => {
    test("before anything played, every planned spot is pending", async () => {
      const report = await proof(`from=${day(1)}&to=${day(3)}`);
      expect(report).toMatchObject({ from: day(1), to: day(3), logUntil: null, totals: counts(14, 0, 0, 0, 14) });
      expect(report.lines).toBeUndefined();
    });

    test("planned spots are set against the play log, per advertiser, campaign and spot", async () => {
      // The break's opening tune is on air before its spot: part of the break, not an ad.
      await heard(tune, day(1), "10:03:05", 5);
      await heard(spotA, day(1), "10:03:10", 30);
      await heard(spotB, day(1), "10:14:30", 20);
      // The sale's spot did not play at 11 h; it played at 12:20, where nothing was planned.
      await heard(spotB, day(1), "12:20:00", 20);
      await heard(spotA, day(1), "13:04:00", 30);
      // Nothing at 15 h. A spot that is nobody's, and a song, which is no ad.
      await heard(spotC, day(1), "16:30:00", 15);
      await heard(song, day(1), "17:00:00", 180);

      const report = await proof(`from=${day(1)}&to=${day(1)}`);
      expect(report.logUntil).toBe(at(day(1), "17:00:00").toISOString());
      // Spring's spot at 18 h is still to come as far as the log knows.
      expect(report.totals).toEqual(counts(6, 3, 2, 2, 1));
      expect(report.advertisers).toEqual([
        {
          advertiserId: duin,
          name: "Fietsen De Duin",
          ...counts(2, 1, 1, 1, 0),
          campaigns: [
            {
              campaignId: sale,
              name: "Sale",
              ...counts(2, 1, 1, 1, 0),
              spots: [{ itemId: spotB, title: "De Duin sale", code: "CP00000002", ...counts(2, 1, 1, 1, 0) }],
            },
          ],
        },
        {
          advertiserId: zeezicht,
          name: "Optiek Zeezicht",
          ...counts(4, 2, 1, 0, 1),
          campaigns: [
            {
              campaignId: spring,
              name: "Spring",
              ...counts(4, 2, 1, 0, 1),
              spots: [{ itemId: spotA, title: "Zeezicht spring", code: "CP00000001", ...counts(4, 2, 1, 0, 1) }],
            },
          ],
        },
        {
          advertiserId: null,
          name: null,
          ...counts(0, 0, 0, 1, 0),
          campaigns: [
            {
              campaignId: null,
              name: null,
              ...counts(0, 0, 0, 1, 0),
              spots: [{ itemId: spotC, title: "Old spot", code: "CP00000003", ...counts(0, 0, 0, 1, 0) }],
            },
          ],
        },
      ]);
    });

    test("the lines of one advertiser say which spot aired when", async () => {
      const report = await proof(`from=${day(1)}&to=${day(1)}&advertiserId=${zeezicht}&lines=true`);
      expect(report.totals).toEqual(counts(4, 2, 1, 0, 1));
      expect(report.advertisers.map((entry) => entry.name)).toEqual(["Optiek Zeezicht"]);
      expect(report.lines).toEqual([
        {
          state: "aired",
          day: day(1),
          hour: 10,
          itemId: spotA,
          advertiserId: zeezicht,
          campaignId: spring,
          breakTypeId: top,
          plannedHour: at(day(1), "10:00:00").toISOString(),
          airedAt: at(day(1), "10:03:10").toISOString(),
          airedMs: 30 * SECOND,
        },
        expect.objectContaining({ state: "aired", hour: 13, airedAt: at(day(1), "13:04:00").toISOString() }),
        expect.objectContaining({ state: "missed", hour: 15, airedAt: null, airedMs: null }),
        expect.objectContaining({ state: "pending", hour: 18, airedAt: null }),
      ]);
    });

    test("a play nobody planned belongs to the campaign that runs its spot that day", async () => {
      const report = await proof(`from=${day(1)}&to=${day(1)}&campaignId=${sale}&lines=true`);
      expect(report.lines?.map((line) => [line.state, line.hour, line.campaignId, line.plannedHour !== null])).toEqual([
        ["aired", 10, sale, true],
        ["missed", 11, sale, true],
        ["unplanned", 12, sale, false],
      ]);
    });

    test("once the log reaches past an hour, a spot without a play was missed", async () => {
      // Just after midnight: outside the first day, inside the second.
      await heard(spotA, day(2), "00:03:00", 30);
      const first = await proof(`from=${day(1)}&to=${day(1)}`);
      expect(first.totals).toEqual(counts(6, 3, 3, 2, 0));
      const second = await proof(`from=${day(2)}&to=${day(2)}&lines=true`);
      expect(second.totals).toEqual(counts(4, 0, 0, 1, 4));
      expect(second.lines?.[0]).toMatchObject({ state: "unplanned", day: day(2), hour: 0, campaignId: spring });
      expect((await proof(`from=${day(1)}&to=${day(3)}`)).totals).toEqual(counts(14, 3, 3, 3, 8));
    });

    test("a play just after its hour still proves the spot planned in it", async () => {
      // The hour of 10 h on the second day ran late: the spot started at 11:04.
      await heard(spotA, day(2), "11:04:00", 30);
      const report = await proof(`from=${day(2)}&to=${day(2)}&lines=true`);
      expect(report.lines?.find((line) => line.hour === 10)).toMatchObject({
        state: "aired",
        airedAt: at(day(2), "11:04:00").toISOString(),
      });
      expect(report.totals).toEqual(counts(4, 1, 0, 1, 3));
    });

    test("as a file for a spreadsheet: names instead of ids, the station's own time", async () => {
      const reply = await api.app.request(
        `/api/orgs/${org.orgId}/stations/${stationId}/ads/reports/proof?from=${day(1)}&to=${day(1)}&advertiserId=${zeezicht}&format=csv`,
        { headers: { cookie: sales.cookie } },
      );
      expect(reply.status).toBe(200);
      expect(reply.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(reply.headers.get("content-disposition")).toBe(
        `attachment; filename="proof-of-play-${day(1)}-${day(1)}.csv"`,
      );
      const text = await reply.text();
      expect(text.split("\r\n")).toEqual([
        '﻿"Day","Hour","State","Advertiser","Campaign","Spot","Code","On air at","Seconds on air"',
        `"${day(1)}",10,"aired","Optiek Zeezicht","Spring","Zeezicht spring","CP00000001","${day(1)} 10:03:10",30`,
        `"${day(1)}",13,"aired","Optiek Zeezicht","Spring","Zeezicht spring","CP00000001","${day(1)} 13:04:00",30`,
        `"${day(1)}",15,"missed","Optiek Zeezicht","Spring","Zeezicht spring","CP00000001",,`,
        `"${day(1)}",18,"missed","Optiek Zeezicht","Spring","Zeezicht spring","CP00000001",,`,
        "",
      ]);
    });

    test("a period must run forward and cover a year at most", async () => {
      expect((await get(`from=${day(2)}&to=${day(1)}`)).status).toBe(400);
      expect((await get(`from=${day(0)}&to=${day(366)}`)).status).toBe(400);
      expect((await get(`from=${day(0)}&to=${day(365)}`)).status).toBe(200);
      expect((await get(`from=${day(0)}`)).status).toBe(400);
      expect((await get(`from=${day(0)}&to=${day(1)}&advertiserId=nobody`)).status).toBe(400);
      expect((await get(`from=${day(0)}&to=${day(1)}&more=1`)).status).toBe(400);
    });

    test("it names the clients: only those who may see them read it", async () => {
      const path = `/ads/reports/proof?from=${day(1)}&to=${day(1)}`;
      expect((await station(viewer).get(path)).status).toBe(403);
      expect((await station(outsider).get(path)).status).toBe(404);
      expect((await station(org.owner).get(path)).status).toBe(200);
    });
  });

  describe("how full the breaks are", () => {
    test("spots and seconds against the break types' limits", async () => {
      const report = ok(Fill, await station(viewer).get(`/ads/reports/fill?from=${day(1)}&days=1`));
      expect(report.totals).toEqual({
        breaks: 72,
        used: 6,
        spots: 6,
        spotMs: 160 * SECOND,
        // The breaks in the hour have no limit: nobody can say how much is free.
        freeSpots: null,
        freeMs: null,
      });
      expect(report.breakTypes).toEqual([
        {
          breakTypeId: top,
          name: "After the news",
          maxSpots: 2,
          maxMs: MINUTE,
          breaks: 24,
          used: 4,
          spots: 4,
          spotMs: 120 * SECOND,
          freeSpots: 44,
          freeMs: 22 * MINUTE,
        },
        {
          breakTypeId: mid,
          name: "Mid-hour",
          maxSpots: null,
          maxMs: null,
          breaks: 48,
          used: 2,
          spots: 2,
          spotMs: 40 * SECOND,
          freeSpots: null,
          freeMs: null,
        },
      ]);
      expect(report.byDay).toEqual([{ day: day(1), ...report.totals }]);
    });

    test("by hour of the day and break type, over the days asked for", async () => {
      const report = ok(Fill, await station(sales).get(`/ads/reports/fill?from=${day(1)}&days=3`));
      expect(report.hours).toHaveLength(48);
      expect(report.hours.find((entry) => entry.hour === 10 && entry.breakTypeId === top)).toEqual({
        hour: 10,
        breakTypeId: top,
        breaks: 3,
        used: 3,
        spots: 3,
        spotMs: 90 * SECOND,
        freeSpots: 3,
        freeMs: 90 * SECOND,
      });
      expect(report.hours.find((entry) => entry.hour === 11 && entry.breakTypeId === mid)).toMatchObject({
        breaks: 6,
        used: 1,
        spots: 1,
      });
      expect(report.byDay.map((entry) => [entry.day, entry.spots])).toEqual([
        [day(1), 6],
        [day(2), 4],
        [day(3), 4],
      ]);
      // A week when no number of days is given; a quarter at most.
      expect(ok(Fill, await station(sales).get(`/ads/reports/fill?from=${day(1)}`)).days).toBe(7);
      expect((await station(sales).get(`/ads/reports/fill?from=${day(1)}&days=93`)).status).toBe(400);
      expect((await station(outsider).get(`/ads/reports/fill?from=${day(1)}`)).status).toBe(404);
    });
  });

  describe("campaigns to renew", () => {
    test("the campaigns that end soon, soonest first, with what the client has after", async () => {
      summer = made(
        await ads(sales).send("POST", "/campaigns", hourly("Summer", zeezicht, spotA, [10], top, [20, 40])),
      );
      // A cancelled campaign is nobody to call about.
      const calledOff = { ...hourly("Called off", duin, spotB, [10], mid, [2, 2]), cancelled: true };
      expect((await ads(sales).send("POST", "/campaigns", calledOff)).status).toBe(201);

      const report = ok(Renewals, await ads(sales).get("/reports/renewals"));
      expect(report).toMatchObject({ today, from: today, until: day(30) });
      expect(report.campaigns).toEqual([
        {
          campaignId: sale,
          name: "Sale",
          advertiserId: duin,
          advertiserName: "Fietsen De Duin",
          startsOn: day(1),
          endsOn: day(1),
          daysLeft: 1,
          stationIds: [stationId],
          next: null,
        },
        {
          campaignId: spring,
          name: "Spring",
          advertiserId: zeezicht,
          advertiserName: "Optiek Zeezicht",
          startsOn: day(1),
          endsOn: day(3),
          daysLeft: 3,
          stationIds: [stationId],
          next: { campaignId: summer, name: "Summer", startsOn: day(20), endsOn: day(40) },
        },
      ]);
    });

    test("a longer look ahead, and a look back at what just ended", async () => {
      expect(names(ok(Renewals, await ads(sales).get("/reports/renewals?days=2")))).toEqual(["Sale"]);
      expect(names(ok(Renewals, await ads(sales).get("/reports/renewals?days=60")))).toEqual([
        "Sale",
        "Spring",
        "Summer",
      ]);
      // Two days on, the sale is over: it shows only when the list looks back.
      api.advance(2 * 24 * 60 * MINUTE);
      expect(names(ok(Renewals, await ads(sales).get("/reports/renewals")))).toEqual(["Spring"]);
      const back = ok(Renewals, await ads(sales).get("/reports/renewals?endedDays=7"));
      expect(back.campaigns.map((entry) => [entry.name, entry.daysLeft])).toEqual([
        ["Sale", -1],
        ["Spring", 1],
      ]);
      expect((await ads(sales).get("/reports/renewals?days=367")).status).toBe(400);
    });

    test("only those who may see the clients read it", async () => {
      expect((await ads(viewer).get("/reports/renewals")).status).toBe(403);
      expect((await ads(outsider).get("/reports/renewals")).status).toBe(200);
    });
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
