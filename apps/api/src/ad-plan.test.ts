import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Placement = z.object({
  id: z.string(),
  hourStartsAt: z.string(),
  breakTypeId: z.string(),
  ordinal: z.number(),
  position: z.number(),
  itemId: z.string(),
  origin: z.enum(["planner", "manual", "source"]),
  campaignId: z.string().nullable(),
  ruleId: z.string().nullable(),
  sourceId: z.string().nullable(),
  locked: z.boolean(),
  dropped: z.array(z.string()),
  standsFor: z.string().nullable(),
  durationMs: z.number().nullable(),
});
const Break = z.object({
  hourStartsAt: z.string(),
  day: z.string(),
  hour: z.number(),
  breakTypeId: z.string(),
  ordinal: z.number(),
  sourceId: z.string().nullable(),
  waiting: z.boolean(),
  started: z.boolean(),
  scheduled: z.boolean(),
  lengthMs: z.number(),
  maxSpots: z.number().nullable(),
  maxMs: z.number().nullable(),
  spots: z.array(Placement),
});
const Breaks = z.object({
  breaks: z.array(Break),
  items: z.record(
    z.string(),
    z.object({ title: z.string(), code: z.string().nullable(), advertiserId: z.string().nullable() }),
  ),
  campaigns: z.record(z.string(), z.object({ name: z.string(), advertiserId: z.string() })),
  advertisers: z.record(z.string(), z.object({ name: z.string() })),
});
const Tune = z.object({ title: z.string(), lengthMs: z.number() });
/** The same reply with what its breaks are of. */
const NamedBreaks = z.object({
  breaks: z.array(Break.extend({ plannedAt: z.string().nullable() })),
  breakTypes: z.record(
    z.string(),
    z.object({ name: z.string(), opensWith: Tune.nullable(), closesWith: Tune.nullable(), archived: z.boolean() }),
  ),
  sources: z.record(z.string(), z.object({ name: z.string() })),
  problems: z.record(z.string(), z.string()),
  advertisers: z.record(z.string(), z.object({ name: z.string(), sectorId: z.string().nullable() })),
  sectors: z.record(z.string(), z.object({ name: z.string() })),
});
const Unplaced = z.object({
  campaignId: z.string(),
  ruleId: z.string(),
  reason: z.enum(["no_spot", "no_break", "full"]),
  day: z.string(),
  count: z.number(),
});
const Planning = z.object({
  stationId: z.string(),
  planned: z.number(),
  unplaced: z.array(Unplaced),
  unplacedPlays: z.number(),
});
const Saved = z.object({ id: z.string(), status: z.string(), planning: z.array(Planning) });
const Plan = z.object({
  from: z.string(),
  days: z.number(),
  placed: z.number(),
  added: z.number(),
  removed: z.number(),
  hoursChanged: z.number(),
  unplacedPlays: z.number(),
  unplaced: z.array(Unplaced),
});
const Entry = z.object({
  kind: z.enum(["item", "bulletin", "break"]),
  breakTypeId: z.string().nullable(),
  offsetMs: z.number().nullable(),
  durationMs: z.number(),
  reserve: z.boolean(),
});
const Hour = z.object({
  id: z.string(),
  day: z.string(),
  hour: z.number(),
  revision: z.number(),
  entries: z.array(Entry),
});
const Schedule = z.object({ hours: z.array(Hour) });
const SourceDay = z.object({
  day: z.string(),
  sha256: z.string(),
  fileName: z.string().nullable(),
  breaks: z.number(),
  spots: z.number(),
  problems: z.array(z.looseObject({ kind: z.string() })),
  hoursChanged: z.number(),
});

type BreakOf = z.output<typeof Break>;
type HourOf = z.output<typeof Hour>;

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SIGNAL_MS = 10 * SECOND;
const NEWS_MS = 3 * MINUTE;
const OPEN_MS = 5 * SECOND;
const TOP_USUAL_MS = 45 * SECOND;
const MID_USUAL_MS = MINUTE;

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

/** The entries that go on air follow each other without a gap, from the top of the hour. */
const laidOutWithoutGaps = (hour: HourOf): boolean => {
  let at = 0;
  for (const entry of hour.entries) {
    if (entry.reserve) continue;
    if (entry.offsetMs !== at) return false;
    at += entry.durationMs;
  }
  return true;
};

/** How long each break of an hour is in the schedule, in the order of the clock: top, mid, mid. */
const breakLengths = (hour: HourOf): number[] =>
  hour.entries.filter((entry) => entry.kind === "break").map((entry) => entry.durationMs);

/** A line of OnAir Spots' daily file: fixed columns, 100 characters. */
const fileLine = (day: string, time: string, code: string, title: string, advertiser: string): string =>
  `${day.replaceAll("-", "")}${time} ${code.padEnd(20)} ${title.padEnd(40)} ${advertiser.padEnd(25)}`;

/** The file as the program writes it: a blank line between breaks, CRLF line ends. */
const fileOf = (breaks: readonly (readonly string[])[]): Uint8Array =>
  new TextEncoder().encode(breaks.map((lines) => `${lines.join("\r\n")}\r\n`).join("\r\n"));

/** The instant an hour of a day starts at the station, as the API writes it. */
const hourAt = (of: string, hour: number): string => {
  const found = hoursOfDay(of, ZONE).find((entry) => entry.hour === hour);
  if (!found) throw new Error(`no hour ${hour} on ${of}`);
  return new Date(found.startsAt).toISOString();
};

describe("ads in a station's breaks", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let sales: Person; // ad sales at both stations
  let programmer: Person; // programmer at main
  let viewer: Person; // viewer at main
  let today: string;
  let hits: string;
  let song: string;
  let promo: string;
  let spot20: string;
  let spot30: string;
  let spot15: string;
  let spot40: string;
  let alfa: string;
  let beta: string;
  let gamma: string;
  let top: string;
  let mid: string;
  let secondTop: string;
  let secondMid: string;
  let alfaCampaign: string;
  let gammaCampaign: string;
  let betaCampaign: string;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });
  const ads = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/ads${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/ads${path}`, { cookie: person.cookie, body }),
  });

  const day = (offset: number): string => addDays(today, offset);

  const breaksOf = async (station: string, from: string, person: Person = sales) =>
    ok(Breaks, await at(station, person).get(`/ads/breaks?from=${from}`));

  /** One break of a day: the nth of its type in the hour. */
  const breakOf = async (station: string, of: string, hour: number, type: string, ordinal = 0): Promise<BreakOf> => {
    const found = (await breaksOf(station, of)).breaks.find(
      (entry) => entry.hour === hour && entry.breakTypeId === type && entry.ordinal === ordinal,
    );
    if (!found) throw new Error(`no such break at ${hour} on ${of}`);
    return found;
  };

  const hourOf = async (station: string, of: string, hour: number): Promise<HourOf> => {
    const schedule = ok(Schedule, await at(station, org.owner).get(`/schedule?from=${of}`));
    const found = schedule.hours.find((entry) => entry.hour === hour);
    if (!found) throw new Error(`no hour ${hour} on ${of}`);
    return found;
  };

  const plan = async (station: string, body: Record<string, unknown>) =>
    ok(Plan, await at(station, sales).send("POST", "/ads/plan", body));

  /** A campaign with one spot that plays once in each of the hours, in breaks of one type. */
  const hourly = (
    name: string,
    advertiserId: string,
    itemId: string,
    station: string,
    hours: number[],
    breakTypeIds: string[] | null,
    days: [number, number],
    more: Record<string, unknown> = {},
  ) => ({
    advertiserId,
    name,
    startsOn: day(days[0]),
    endsOn: day(days[1]),
    spots: [{ itemId }],
    rules: [{ stationId: station, spread: "every_hour", hours: mask(hours), breakTypeIds }],
    ...more,
  });

  const songs = (count: number) => Array.from({ length: count }, () => ({ kind: "category", categoryIds: [hits] }));

  /** The revision of every stored hour of a day at the second station. */
  const revisions = async (of: string): Promise<number[]> =>
    ok(Schedule, await at(second, org.owner).get(`/schedule?from=${of}`)).hours.map((hour) => hour.revision);

  /** Gives a station break types, a clock with three breaks an hour, and the same day all week. */
  const programme = async (station: string, signal: string, open: string): Promise<{ top: string; mid: string }> => {
    const create = async (path: string, body: unknown): Promise<string> =>
      made(await at(station, org.owner).send("POST", path, body));
    const news = await create("/feeds", { name: "News", kind: "news", expectedMs: NEWS_MS });
    const types = {
      top: await create("/break-types", {
        name: "After the news",
        expectedMs: TOP_USUAL_MS,
        maxSpots: 2,
        maxMs: MINUTE,
        openItemId: open,
      }),
      mid: await create("/break-types", { name: "In the hour", expectedMs: MID_USUAL_MS, maxSpots: 3 }),
    };
    const clock = await create("/clocks", {
      name: "Day",
      elements: [
        { kind: "item", itemId: signal, start: { kind: "fixed", offsetMs: 0 } },
        { kind: "bulletin", feedId: news },
        { kind: "break", breakTypeId: types.top },
        ...songs(5),
        { kind: "break", breakTypeId: types.mid },
        ...songs(6),
        { kind: "break", breakTypeId: types.mid },
        ...songs(12),
      ],
    });
    const template = await create("/day-templates", {
      name: "Every day",
      hours: Array.from({ length: 24 }, () => clock),
    });
    const week = await at(station, org.owner).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);
    const rules = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
    expect((await at(station, org.owner).send("PUT", "/rules", rules)).status).toBe(200);
    return types;
  };

  beforeAll(async () => {
    api = await createTestApp();
    today = wallTime(api.now().getTime(), ZONE).day;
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
    sales = await api.newMember(org, "sales@dune.test", [
      { stationId: main, role: "ad_sales" },
      { stationId: second, role: "ad_sales" },
    ]);
    programmer = await api.newMember(org, "programmer@dune.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@dune.test", [{ stationId: main, role: "viewer" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    hits = await library("/categories", { name: "Hits" });
    for (let index = 0; index < 24; index++) {
      song = await library("/items", {
        kind: "song",
        title: `Song ${index}`,
        artists: [`Artist ${index}`],
        categoryIds: [hits],
        cues: { outMs: 3 * MINUTE },
      });
    }
    const signal = await library("/items", { kind: "jingle", title: "Time signal", cues: { outMs: SIGNAL_MS } });
    const open = await library("/items", { kind: "jingle", title: "Ads open", cues: { outMs: OPEN_MS } });
    const spot = (title: string, code: string, seconds: number) =>
      library("/items", { kind: "spot", title, code, cues: { outMs: seconds * SECOND } });
    spot20 = await spot("Alfa spring", "CP00000001", 20);
    spot30 = await spot("Beta sale", "CP00000002", 30);
    spot15 = await spot("Gamma terrace", "CP00000003", 15);
    spot40 = await spot("Alfa long", "CP00000004", 40);
    promo = await library("/items", { kind: "promo", title: "Listen on the beach", cues: { outMs: 10 * SECOND } });

    const opticians = made(await ads(sales).send("POST", "/sectors", { name: "Opticians" }));
    const advertiser = async (name: string, sectorId: string | null): Promise<string> =>
      made(await ads(sales).send("POST", "/advertisers", { name, sectorId }));
    alfa = await advertiser("Optiek Alfa", opticians);
    beta = await advertiser("Optiek Beta", opticians);
    gamma = await advertiser("Café Gamma", null);
    for (const [itemId, advertiserId] of [
      [spot20, alfa],
      [spot40, alfa],
      [spot30, beta],
      [spot15, gamma],
    ]) {
      expect((await ads(sales).send("PUT", `/spots/${itemId}`, { advertiserId })).status).toBe(200);
    }
    ({ top, mid } = await programme(main, signal, open));
    ({ top: secondTop, mid: secondMid } = await programme(second, signal, open));
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("campaigns", () => {
    test("a campaign's plays are planned as soon as it is saved", async () => {
      const reply = await ads(sales).send(
        "POST",
        "/campaigns",
        hourly("Spring", alfa, spot20, main, [8, 9, 10], [top], [2, 4]),
      );
      alfaCampaign = made(reply);
      expect(Saved.parse(reply.body).planning).toEqual([
        { stationId: main, planned: 9, unplaced: [], unplacedPlays: 0 },
      ]);

      const view = await breaksOf(main, day(2));
      expect(view.breaks).toHaveLength(24 * 3);
      const at8 = view.breaks.find((entry) => entry.hour === 8 && entry.breakTypeId === top);
      expect(at8).toMatchObject({
        hourStartsAt: hourAt(day(2), 8),
        day: day(2),
        ordinal: 0,
        sourceId: null,
        waiting: false,
        started: false,
        scheduled: false,
        // The opening jingle and the spot.
        lengthMs: OPEN_MS + 20 * SECOND,
        maxSpots: 2,
        maxMs: MINUTE,
        spots: [
          {
            itemId: spot20,
            origin: "planner",
            campaignId: alfaCampaign,
            position: 0,
            locked: false,
            dropped: [],
            durationMs: 20 * SECOND,
          },
        ],
      });
      expect(view.breaks.filter((entry) => entry.spots.length > 0).map((entry) => entry.hour)).toEqual([8, 9, 10]);
      // A break without spots does not play.
      expect(view.breaks.find((entry) => entry.hour === 7 && entry.breakTypeId === top)?.lengthMs).toBe(0);
      expect(view.items[spot20]).toEqual({ title: "Alfa spring", code: "CP00000001", advertiserId: alfa });
      expect(view.campaigns[alfaCampaign]).toEqual({ name: "Spring", advertiserId: alfa });
      expect(view.advertisers[alfa]).toEqual({ name: "Optiek Alfa" });
      // Nothing is planned outside the campaign's days.
      expect((await breaksOf(main, day(5))).breaks.every((entry) => entry.spots.length === 0)).toBe(true);
    });

    test("an hour is generated with each break as long as its spots", async () => {
      const generated = await at(main, org.owner).send("POST", "/schedule/generate", {
        from: day(2),
        days: 2,
        allowMissingAudio: true,
      });
      expect(generated.status).toBe(200);
      const at8 = await hourOf(main, day(2), 8);
      expect(at8.entries.slice(0, 4)).toMatchObject([
        { kind: "item", offsetMs: 0, durationMs: SIGNAL_MS },
        { kind: "bulletin", offsetMs: SIGNAL_MS, durationMs: NEWS_MS },
        { kind: "break", breakTypeId: top, offsetMs: SIGNAL_MS + NEWS_MS, durationMs: OPEN_MS + 20 * SECOND },
        { kind: "item", offsetMs: SIGNAL_MS + NEWS_MS + OPEN_MS + 20 * SECOND },
      ]);
      expect(breakLengths(at8)).toEqual([OPEN_MS + 20 * SECOND, 0, 0]);
      expect(laidOutWithoutGaps(at8)).toBe(true);
      // An empty break keeps its place in the hour and takes no time: the music follows the news.
      const at7 = await hourOf(main, day(2), 7);
      expect(at7.entries[2]).toMatchObject({ kind: "break", offsetMs: null, durationMs: 0, reserve: true });
      expect(at7.entries[3]).toMatchObject({ kind: "item", offsetMs: SIGNAL_MS + NEWS_MS });
      expect((await breakOf(main, day(2), 8, top)).scheduled).toBe(true);
    });

    test("a campaign saved later changes the hours that have a schedule", async () => {
      const reply = await ads(sales).send(
        "POST",
        "/campaigns",
        hourly("Terrace", gamma, spot15, main, [9], [mid], [2, 2]),
      );
      gammaCampaign = made(reply);
      expect(Saved.parse(reply.body).planning).toMatchObject([{ planned: 1, unplacedPlays: 0 }]);
      const at9 = await hourOf(main, day(2), 9);
      expect(at9.revision).toBe(2);
      // One of the hour's two breaks of that type holds the spot; that type has no jingle.
      expect(breakLengths(at9).toSorted((a, b) => a - b)).toEqual([0, 15 * SECOND, OPEN_MS + 20 * SECOND]);
      expect(laidOutWithoutGaps(at9)).toBe(true);
      expect((await hourOf(main, day(2), 8)).revision).toBe(1);
    });

    test("planning again with nothing changed changes nothing", async () => {
      expect(await plan(main, { from: day(2), days: 3 })).toEqual({
        from: day(2),
        days: 3,
        placed: 10,
        added: 0,
        removed: 0,
        hoursChanged: 0,
        unplacedPlays: 0,
        unplaced: [],
      });
      expect((await hourOf(main, day(2), 9)).revision).toBe(2);
    });

    test("a wish that cannot be kept gives way and says so; a break's limits never do", async () => {
      // A second optician in the hour's only break after the news: the sectors meet.
      const competitor = await ads(sales).send(
        "POST",
        "/campaigns",
        hourly("Sale", beta, spot30, main, [8], [top], [2, 2]),
      );
      betaCampaign = made(competitor);
      expect(Saved.parse(competitor.body).planning).toMatchObject([{ planned: 1, unplacedPlays: 0 }]);
      const shared = await breakOf(main, day(2), 8, top);
      expect(shared.spots).toHaveLength(2);
      expect(shared.spots.find((held) => held.itemId === spot30)?.dropped).toEqual(["sector_separation"]);
      expect(shared.lengthMs).toBe(OPEN_MS + 50 * SECOND);

      // A third spot is one more than the break type allows: it is reported, not squeezed in.
      const third = await ads(sales).send("POST", "/campaigns", hourly("Long", alfa, spot40, main, [8], [top], [2, 2]));
      const [planning] = Saved.parse(third.body).planning;
      expect(planning).toMatchObject({
        planned: 0,
        unplacedPlays: 1,
        unplaced: [{ reason: "full", day: day(2), count: 1 }],
      });
      expect((await breakOf(main, day(2), 8, top)).spots).toHaveLength(2);
      // A dry run says the same and stores nothing.
      const dry = await plan(main, { from: day(2), dryRun: true });
      expect(dry).toMatchObject({ added: 0, removed: 0, hoursChanged: 0, unplacedPlays: 1 });
      expect(dry.unplaced[0]).toMatchObject({ reason: "full", campaignId: made(third) });
      expect((await ads(sales).send("DELETE", `/campaigns/${made(third)}`)).status).toBe(204);
    });

    test("cancelling a campaign takes its spots out of the breaks and out of the schedule", async () => {
      const before = await hourOf(main, day(2), 8);
      expect(breakLengths(before)[0]).toBe(OPEN_MS + 50 * SECOND);
      const cancelled = await ads(sales).send(
        "PUT",
        `/campaigns/${betaCampaign}`,
        hourly("Sale", beta, spot30, main, [8], [top], [2, 2], { cancelled: true, rules: [] }),
      );
      expect(Saved.parse(cancelled.body).status).toBe("cancelled");
      const after = await hourOf(main, day(2), 8);
      expect(after.revision).toBe(before.revision + 1);
      expect(breakLengths(after)[0]).toBe(OPEN_MS + 20 * SECOND);
      expect(laidOutWithoutGaps(after)).toBe(true);
      expect((await breakOf(main, day(2), 8, top)).spots.map((held) => held.itemId)).toEqual([spot20]);
    });

    test("a break type that changes is planned with at once", async () => {
      // One spot at most in the break after the news, where two campaigns want to be at 8 again.
      const again = await ads(sales).send(
        "PUT",
        `/campaigns/${betaCampaign}`,
        hourly("Sale", beta, spot30, main, [8], [top], [3, 3]),
      );
      expect(Saved.parse(again.body).planning).toMatchObject([{ planned: 1 }]);
      expect((await breakOf(main, day(3), 8, top)).spots).toHaveLength(2);
      const narrowed = await at(main, org.owner).send("PATCH", `/break-types/${top}`, { maxSpots: 1 });
      expect(narrowed.status).toBe(200);
      expect((await breakOf(main, day(3), 8, top)).spots).toHaveLength(1);
      expect(breakLengths(await hourOf(main, day(3), 8))[0]).toBeLessThan(OPEN_MS + 50 * SECOND);
      expect((await at(main, org.owner).send("PATCH", `/break-types/${top}`, { maxSpots: 2 })).status).toBe(200);
      expect((await breakOf(main, day(3), 8, top)).spots).toHaveLength(2);
      expect((await ads(sales).send("DELETE", `/campaigns/${betaCampaign}`)).status).toBe(204);
      expect((await breakOf(main, day(3), 8, top)).spots.map((held) => held.itemId)).toEqual([spot20]);
    });
  });

  describe("spots a person places", () => {
    let byHand: string;

    test("a promo put in a break by hand is locked there, and the schedule follows", async () => {
      const reply = await at(main, sales).send("POST", "/ads/placements", {
        hourStartsAt: hourAt(day(2), 12),
        breakTypeId: mid,
        ordinal: 1,
        itemId: promo,
      });
      byHand = made(reply);
      expect(Placement.parse(reply.body)).toMatchObject({
        origin: "manual",
        locked: true,
        position: 0,
        campaignId: null,
        ordinal: 1,
        durationMs: 10 * SECOND,
      });
      expect(breakLengths(await hourOf(main, day(2), 12))).toEqual([0, 0, 10 * SECOND]);
      expect(await plan(main, { from: day(2) })).toMatchObject({ added: 0, removed: 0, hoursChanged: 0 });
      expect((await breakOf(main, day(2), 12, mid, 1)).spots.map((held) => held.id)).toEqual([byHand]);
    });

    test("what cannot be placed is refused with the reason", async () => {
      const place = async (more: Record<string, unknown>) =>
        at(main, sales).send("POST", "/ads/placements", {
          hourStartsAt: hourAt(day(2), 12),
          breakTypeId: mid,
          ordinal: 0,
          itemId: promo,
          ...more,
        });
      const refused = async (more: Record<string, unknown>): Promise<unknown> => {
        const reply = await place(more);
        expect(reply.status).toBe(409);
        return z.object({ error: z.object({ code: z.string() }) }).parse(reply.body).error.code;
      };
      expect(await refused({ ordinal: 2 })).toBe("no_such_break");
      expect(await refused({ hourStartsAt: hourAt(day(2), 12).replace(":00:00", ":30:00") })).toBe("no_such_break");
      expect(await refused({ itemId: song })).toBe("not_a_spot");
      expect(await refused({ itemId: spot15, campaignId: alfaCampaign })).toBe("not_in_campaign");
      expect(await refused({ itemId: spot20, campaignId: alfaCampaign, hourStartsAt: hourAt(day(6), 12) })).toBe(
        "not_in_campaign",
      );
      expect((await place({ hourStartsAt: "tomorrow" })).status).toBe(400);
      // A play for a campaign stands only where the planner knows the campaign: with a rule at
      // this station, and on a day it plays the spot.
      const nowhere = made(
        await ads(sales).send("POST", "/campaigns", {
          advertiserId: beta,
          name: "No station yet",
          startsOn: day(1),
          endsOn: day(4),
          spots: [{ itemId: spot30 }],
          rules: [],
        }),
      );
      expect(await refused({ itemId: spot30, campaignId: nowhere })).toBe("not_in_campaign");
      const later = made(
        await ads(sales).send(
          "POST",
          "/campaigns",
          hourly("Later spot", beta, spot30, main, [20], [mid], [1, 4], {
            spots: [{ itemId: spot30, startsOn: day(3), endsOn: day(4) }],
          }),
        ),
      );
      expect(await refused({ itemId: spot30, campaignId: later })).toBe("not_in_campaign");
      const inTime = await place({ itemId: spot30, campaignId: later, hourStartsAt: hourAt(day(3), 12) });
      expect(Placement.parse(inTime.body)).toMatchObject({ campaignId: later, origin: "manual", ruleId: null });
      for (const id of [later, nowhere]) {
        expect((await ads(sales).send("DELETE", `/campaigns/${id}`)).status).toBe(204);
      }
      expect((await breakOf(main, day(3), 12, mid)).spots).toEqual([]);
      // The break type takes three spots.
      const extra = [made(await place({})), made(await place({})), made(await place({}))];
      expect(await refused({})).toBe("break_full");
      for (const id of extra) {
        expect((await at(main, sales).send("DELETE", `/ads/placements/${id}`)).status).toBe(204);
      }
      expect(breakLengths(await hourOf(main, day(2), 12))).toEqual([0, 0, 10 * SECOND]);
    });

    test("a spot put at a place takes it: what stood there and after it moves one place on", async () => {
      const here = { hourStartsAt: hourAt(day(2), 12), breakTypeId: mid, ordinal: 0, itemId: promo };
      const put = async (position?: number) =>
        made(
          await at(main, sales).send("POST", "/ads/placements", position === undefined ? here : { ...here, position }),
        );
      const order = async () => (await breakOf(main, day(2), 12, mid, 0)).spots.map((held) => held.id);
      const move = async (id: string, position: number) => {
        const reply = await at(main, sales).send("PATCH", `/ads/placements/${id}`, { position });
        return ok(z.object({ placement: Placement }), reply).placement.position;
      };
      // Without a place it goes last; with one it stands there, also where a person put another.
      const one = await put();
      const two = await put(0);
      expect(await order()).toEqual([two, one]);
      const three = await put(0);
      expect(await order()).toEqual([three, two, one]);
      // Moved within its break, the others keep their order around it.
      expect(await move(one, 0)).toBe(0);
      expect(await order()).toEqual([one, three, two]);
      expect(await move(one, 1)).toBe(1);
      expect(await order()).toEqual([three, one, two]);
      expect(await move(three, 2)).toBe(2);
      expect(await order()).toEqual([one, two, three]);
      // A place past the end is the last one.
      expect(await move(one, 9)).toBe(2);
      expect(await order()).toEqual([two, three, one]);
      // Planning again leaves them where they were put.
      expect(await plan(main, { from: day(2) })).toMatchObject({ added: 0, removed: 0, hoursChanged: 0 });
      expect(await order()).toEqual([two, three, one]);
      for (const id of [one, two, three]) {
        expect((await at(main, sales).send("DELETE", `/ads/placements/${id}`)).status).toBe(204);
      }
      expect(breakLengths(await hourOf(main, day(2), 12))).toEqual([0, 0, 10 * SECOND]);
    });

    test("a campaign's play that is moved is locked, and its own hour is not planned again", async () => {
      const [planned] = (await breakOf(main, day(2), 9, top)).spots;
      if (!planned) throw new Error("no play at 9");
      const reply = await at(main, sales).send("PATCH", `/ads/placements/${planned.id}`, {
        hourStartsAt: hourAt(day(2), 11),
      });
      expect(ok(z.object({ placement: Placement }), reply).placement).toMatchObject({
        id: planned.id,
        hourStartsAt: hourAt(day(2), 11),
        locked: true,
        standsFor: hourAt(day(2), 9),
        origin: "planner",
      });
      expect((await breakOf(main, day(2), 9, top)).spots).toEqual([]);
      expect((await breakOf(main, day(2), 11, top)).spots.map((held) => held.id)).toEqual([planned.id]);
      expect(breakLengths(await hourOf(main, day(2), 11))[0]).toBe(OPEN_MS + 20 * SECOND);
      expect(breakLengths(await hourOf(main, day(2), 9))[0]).toBe(0);
      expect(await plan(main, { from: day(2) })).toMatchObject({ added: 0, removed: 0, hoursChanged: 0 });

      // Unlocked, the planner takes over again: the play goes back to the hour its rule names.
      const unlocked = await at(main, sales).send("PATCH", `/ads/placements/${planned.id}`, { locked: false });
      expect(ok(z.object({ placement: Placement.nullable() }), unlocked).placement).toBeNull();
      expect((await breakOf(main, day(2), 9, top)).spots.map((held) => held.itemId)).toEqual([spot20]);
      expect((await breakOf(main, day(2), 11, top)).spots).toEqual([]);
    });

    test("a spot placed by hand can be taken out; a campaign's play is changed in the campaign", async () => {
      const [planned] = (await breakOf(main, day(2), 10, top)).spots;
      expect(await at(main, sales).send("DELETE", `/ads/placements/${planned?.id}`)).toMatchObject({
        status: 409,
        body: { error: { code: "planned_by_campaign" } },
      });
      expect((await at(main, sales).send("DELETE", `/ads/placements/${byHand}`)).status).toBe(204);
      expect((await at(main, sales).send("DELETE", `/ads/placements/${byHand}`)).status).toBe(404);
      expect((await at(main, sales).send("PATCH", `/ads/placements/${byHand}`, { locked: true })).status).toBe(404);
      expect((await at(main, sales).send("PATCH", `/ads/placements/${planned?.id}`, {})).status).toBe(400);
      expect(breakLengths(await hourOf(main, day(2), 12))).toEqual([0, 0, 0]);
    });
  });

  describe("an ad source", () => {
    let source: string;
    let file: Uint8Array;

    const upload = (of: string, bytes: Uint8Array, person: Person = sales) =>
      api.call("PUT", `/api/orgs/${org.orgId}/stations/${second}/ads/sources/${source}/days/${of}`, {
        cookie: person.cookie,
        bytes,
        headers: { "x-file-name": `${of.replaceAll("-", "")}.asc` },
      });

    test("a source takes over break types: one source per break type", async () => {
      const mapping = [
        { key: "03", breakTypeId: secondTop },
        { key: "14", breakTypeId: secondMid, ordinal: 0 },
        { key: "42", breakTypeId: secondMid, ordinal: 1 },
      ];
      const reply = await at(second, org.owner).send("POST", "/ads/sources", {
        name: "OnAir Spots",
        format: "onair_spots",
        breaks: mapping,
      });
      source = made(reply);
      expect(reply.body).toMatchObject({ name: "OnAir Spots", format: "onair_spots" });
      const types = z
        .array(z.object({ id: z.string(), adSourceId: z.string().nullable(), positions: z.array(z.string()) }))
        .parse((await at(second, org.owner).get("/break-types")).body);
      expect(types.map((type) => type.adSourceId)).toEqual([source, source]);
      expect(types[0]?.positions).toEqual(["first", "second", "last"]);

      const another = await at(second, org.owner).send("POST", "/ads/sources", {
        name: "Network",
        format: "onair_spots",
        breaks: [{ key: "a", breakTypeId: secondTop }],
      });
      expect(another).toMatchObject({ status: 409, body: { error: { code: "fed_by_another" } } });
      const wrong = async (body: Record<string, unknown>): Promise<number> =>
        (await at(second, org.owner).send("POST", "/ads/sources", { name: "Wrong", format: "onair_spots", ...body }))
          .status;
      // A break type of another station, the same name twice, two names for one break, an unknown format.
      expect(await wrong({ breaks: [{ key: "a", breakTypeId: top }] })).toBe(400);
      expect(await wrong({ breaks: [mapping[0], { ...mapping[1], key: "03" }] })).toBe(400);
      expect(await wrong({ breaks: [mapping[1], { ...mapping[1], key: "15" }] })).toBe(400);
      expect(await wrong({ format: "other" })).toBe(400);
      expect(await wrong({ name: "onair spots" })).toBe(409);
      expect(ok(z.array(Id), await at(second, sales).get("/ads/sources"))).toHaveLength(1);
    });

    test("until the day's file arrives, its breaks are planned with what they usually take", async () => {
      const generated = await at(second, org.owner).send("POST", "/schedule/generate", {
        from: day(3),
        allowMissingAudio: true,
      });
      expect(generated.status).toBe(200);
      const at8 = await hourOf(second, day(3), 8);
      expect(breakLengths(at8)).toEqual([OPEN_MS + TOP_USUAL_MS, MID_USUAL_MS, MID_USUAL_MS]);
      expect(laidOutWithoutGaps(at8)).toBe(true);
      expect(await breakOf(second, day(3), 8, secondTop)).toMatchObject({
        sourceId: source,
        waiting: true,
        lengthMs: OPEN_MS + TOP_USUAL_MS,
        spots: [],
      });
    });

    test("the file of the day fills the breaks, and says what will not play", async () => {
      file = fileOf([
        [
          fileLine(day(3), "0803", "pingel 01", "PINGLE BEFORE", "").trimEnd(),
          fileLine(day(3), "0803", "CP00000001", "Alfa spring", "Optiek Alfa"),
          fileLine(day(3), "0803", "cp00000002", "Beta sale", "Optiek Beta"),
        ],
        [fileLine(day(3), "0814", "CP00000003", "Gamma terrace", "Café Gamma").replace("é", "e")],
        [
          fileLine(day(3), "0942", "CP00000004", "Alfa long", "Optiek Alfa"),
          fileLine(day(3), "0942", "CP99999999", "Not in the library", "Someone"),
        ],
        [fileLine(day(3), "1055", "CP00000001", "Alfa spring", "Optiek Alfa")],
      ]);
      const received = ok(SourceDay, await upload(day(3), file));
      expect(received).toMatchObject({
        day: day(3),
        fileName: `${day(3).replaceAll("-", "")}.asc`,
        breaks: 4,
        spots: 6,
        hoursChanged: 2,
      });
      expect(received.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(received.problems).toEqual([
        {
          kind: "unknown_spot",
          hour: 9,
          minute: 42,
          code: "CP99999999",
          title: "Not in the library",
          advertiser: "Someone",
        },
        { kind: "unmapped_break", hour: 10, minute: 55, key: "55", spots: 1 },
      ]);

      // Every break of the day is as long as its spots now, also the ones the file has nothing for.
      expect(breakLengths(await hourOf(second, day(3), 8))).toEqual([OPEN_MS + 50 * SECOND, 15 * SECOND, 0]);
      expect(breakLengths(await hourOf(second, day(3), 9))).toEqual([0, 0, 40 * SECOND]);
      expect(breakLengths(await hourOf(second, day(3), 7))).toEqual([0, 0, 0]);
      expect(laidOutWithoutGaps(await hourOf(second, day(3), 8))).toBe(true);
      expect(new Set(await revisions(day(3)))).toEqual(new Set([2]));
      const filled = await breakOf(second, day(3), 8, secondTop);
      expect(filled).toMatchObject({ waiting: false, sourceId: source });
      expect(filled.spots).toMatchObject([
        { itemId: spot20, origin: "source", sourceId: source, position: 0, campaignId: null, locked: false },
        { itemId: spot30, origin: "source", position: 1 },
      ]);
      // The day after is still waited for.
      expect((await breakOf(second, day(4), 8, secondTop)).waiting).toBe(true);
      const days = await at(second, sales).get(`/ads/sources/${source}/days?from=${day(0)}`);
      expect(ok(z.array(z.object({ day: z.string() })), days)).toEqual([{ day: day(3) }]);
      // Who may not see the clients reads the day too, without whose the unknown spot is.
      const looker = await api.newMember(org, "looker@dune.test", [{ stationId: second, role: "viewer" }]);
      const looked = await at(second, looker).get(`/ads/sources/${source}/days?from=${day(0)}`);
      expect(ok(z.array(z.object({ problems: z.unknown() })), looked)[0]?.problems).toEqual([
        { kind: "unknown_spot", hour: 9, minute: 42, code: "CP99999999", title: "Not in the library" },
        { kind: "unmapped_break", hour: 10, minute: 55, key: "55", spots: 1 },
      ]);
      expect(ok(z.array(z.object({ problems: z.unknown() })), days)[0]?.problems).toEqual(received.problems);
    });

    test("the same file again changes nothing", async () => {
      const before = await revisions(day(3));
      expect(ok(SourceDay, await upload(day(3), file)).hoursChanged).toBe(0);
      expect(await revisions(day(3))).toEqual(before);
    });

    test("a corrected file replaces what the source placed", async () => {
      const corrected = fileOf([[fileLine(day(3), "0803", "CP00000002", "Beta sale", "Optiek Beta")]]);
      expect(ok(SourceDay, await upload(day(3), corrected))).toMatchObject({ breaks: 1, spots: 1, hoursChanged: 2 });
      expect((await breakOf(second, day(3), 8, secondTop)).spots.map((held) => held.itemId)).toEqual([spot30]);
      expect(breakLengths(await hourOf(second, day(3), 8))).toEqual([OPEN_MS + 30 * SECOND, 0, 0]);
      expect(breakLengths(await hourOf(second, day(3), 9))).toEqual([0, 0, 0]);
    });

    test("a file for another day is refused; an empty file is a day without ads", async () => {
      expect((await upload(day(4), file)).status).toBe(400);
      expect((await breakOf(second, day(4), 8, secondTop)).waiting).toBe(true);
      expect(ok(SourceDay, await upload(day(4), new Uint8Array())).breaks).toBe(0);
      expect(await breakOf(second, day(4), 8, secondTop)).toMatchObject({ waiting: false, lengthMs: 0 });
      expect((await upload("2026-02-30", file)).status).toBe(404);
      expect((await upload(day(3), new Uint8Array(1024 * 1024 + 1))).status).toBe(400);
    });

    test("a source's spots are changed in that planner, not by hand", async () => {
      const [held] = (await breakOf(second, day(3), 8, secondTop)).spots;
      const moved = await at(second, sales).send("PATCH", `/ads/placements/${held?.id}`, {
        hourStartsAt: hourAt(day(3), 11),
      });
      expect(moved).toMatchObject({ status: 409, body: { error: { code: "from_source" } } });
      expect(await at(second, sales).send("DELETE", `/ads/placements/${held?.id}`)).toMatchObject({
        status: 409,
        body: { error: { code: "from_source" } },
      });
      const byHand = await at(second, sales).send("POST", "/ads/placements", {
        hourStartsAt: hourAt(day(3), 11),
        breakTypeId: secondTop,
        ordinal: 0,
        itemId: promo,
      });
      expect(byHand).toMatchObject({ status: 409, body: { error: { code: "fed_by_source" } } });
    });

    test("campaigns are not planned into break types a source fills, until the source lets go of them", async () => {
      const reply = await ads(sales).send(
        "POST",
        "/campaigns",
        hourly("Second station", gamma, spot15, second, [8], null, [3, 3]),
      );
      const campaignId = made(reply);
      expect(Saved.parse(reply.body).planning).toMatchObject([
        { stationId: second, planned: 0, unplacedPlays: 1, unplaced: [{ reason: "no_break" }] },
      ]);

      // The source keeps the break after the news and gives the others back.
      const kept = await at(second, org.owner).send("PUT", `/ads/sources/${source}`, {
        name: "OnAir Spots",
        format: "onair_spots",
        breaks: [{ key: "03", breakTypeId: secondTop }],
      });
      expect(kept.status).toBe(200);
      const view = (await breaksOf(second, day(3))).breaks.filter((entry) => entry.hour === 8);
      expect(view.map((entry) => [entry.sourceId, entry.waiting])).toEqual([
        [source, true],
        [null, false],
        [null, false],
      ]);
      const planned = view.flatMap((entry) => entry.spots);
      expect(planned).toMatchObject([{ itemId: spot15, origin: "planner", campaignId }]);
      // The source's own break waits for its file again: what it placed went with the old mapping.
      const at8 = await hourOf(second, day(3), 8);
      expect(breakLengths(at8).toSorted((a, b) => a - b)).toEqual([0, 15 * SECOND, OPEN_MS + TOP_USUAL_MS]);
      expect(laidOutWithoutGaps(at8)).toBe(true);

      expect((await at(second, org.owner).send("DELETE", `/ads/sources/${source}`)).status).toBe(204);
      expect((await at(second, org.owner).get(`/ads/sources/${source}`)).status).toBe(404);
      expect((await breaksOf(second, day(3))).breaks.every((entry) => entry.sourceId === null)).toBe(true);
      // The play may now take any of the hour's three breaks; the one after the news opens with its jingle.
      const freed = breakLengths(await hourOf(second, day(3), 8)).toSorted((a, b) => a - b);
      expect([
        [0, 0, 15 * SECOND],
        [0, 0, OPEN_MS + 15 * SECOND],
      ]).toContainEqual(freed);
    });
  });

  describe("who may do what", () => {
    test("anyone who sees the station sees its breaks, but not who the clients are", async () => {
      const view = await breaksOf(main, day(2), viewer);
      expect(view.breaks.some((entry) => entry.spots.length > 0)).toBe(true);
      expect(view.items[spot20]).toEqual({ title: "Alfa spring", code: "CP00000001", advertiserId: null });
      expect(view.campaigns).toEqual({});
      expect(view.advertisers).toEqual({});
      expect(Object.keys((await breaksOf(main, day(2), programmer)).campaigns)).toContain(alfaCampaign);
    });

    test("the breaks say what they are of: their type and its tune, a client's sector, the time the schedule gives them", async () => {
      const read = async (person: Person) => ok(NamedBreaks, await at(main, person).get(`/ads/breaks?from=${day(2)}`));
      const view = await read(sales);
      expect(view.breakTypes[top]).toEqual({
        name: "After the news",
        opensWith: { title: "Ads open", lengthMs: OPEN_MS },
        closesWith: null,
        archived: false,
      });
      expect(view.breakTypes[mid]).toEqual({ name: "In the hour", opensWith: null, closesWith: null, archived: false });
      expect(view.sources).toEqual({});
      expect(view.advertisers[alfa]?.name).toBe("Optiek Alfa");
      expect(view.sectors[view.advertisers[alfa]?.sectorId ?? ""]).toEqual({ name: "Opticians" });

      // A break that plays has the time of its entry in the hour's schedule; one that does not has none.
      const playing = view.breaks.find((entry) => entry.scheduled && entry.spots.length > 0);
      if (playing === undefined) throw new Error("no scheduled break has a spot");
      const nth = view.breaks.filter((entry) => entry.hourStartsAt === playing.hourStartsAt).indexOf(playing);
      const planned = (await hourOf(main, playing.day, playing.hour)).entries.filter((entry) => entry.kind === "break");
      const offsetMs = planned[nth]?.offsetMs;
      if (offsetMs === null || offsetMs === undefined) throw new Error("the break has no time in the schedule");
      expect(playing.plannedAt).toBe(new Date(Date.parse(playing.hourStartsAt) + offsetMs).toISOString());
      for (const entry of view.breaks) {
        if (!entry.scheduled || entry.lengthMs === 0) expect(entry.plannedAt).toBeNull();
      }

      // No audio was brought in for any spot here: the reply says of each placed one that it
      // will not play, by the judgement a day's log is made with, and of nothing else.
      const placed = new Set(view.breaks.flatMap((entry) => entry.spots.map((spot) => spot.itemId)));
      expect(placed.size).toBeGreaterThan(0);
      expect(Object.keys(view.problems).toSorted()).toEqual([...placed].toSorted());
      expect(new Set(Object.values(view.problems))).toEqual(new Set(["no_audio"]));

      // Who does not see the clients sees the breaks' types all the same, and no sector.
      const plain = await read(viewer);
      expect(plain.breakTypes).toEqual(view.breakTypes);
      expect(plain.problems).toEqual(view.problems);
      expect(plain.advertisers).toEqual({});
      expect(plain.sectors).toEqual({});
    });

    test("the sales team plans; the programmer sets up where the ads come from", async () => {
      const place = { hourStartsAt: hourAt(day(2), 13), breakTypeId: mid, ordinal: 0, itemId: promo };
      for (const person of [viewer, programmer]) {
        expect((await at(main, person).send("POST", "/ads/plan", { from: day(2) })).status).toBe(403);
        expect((await at(main, person).send("POST", "/ads/placements", place)).status).toBe(403);
      }
      const body = { name: "Network", format: "onair_spots" };
      expect((await at(main, sales).send("POST", "/ads/sources", body)).status).toBe(403);
      expect((await at(main, viewer).send("POST", "/ads/sources", body)).status).toBe(403);
      const source = made(await at(main, programmer).send("POST", "/ads/sources", body));
      const upload = (person: Person) =>
        api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/ads/sources/${source}/days/${day(2)}`, {
          cookie: person.cookie,
          bytes: new Uint8Array(),
        });
      expect((await upload(programmer)).status).toBe(403);
      expect((await upload(sales)).status).toBe(200);
      expect((await at(main, programmer).send("DELETE", `/ads/sources/${source}`)).status).toBe(204);
      // A member without a role at the station does not see it at all.
      const outsider = await api.newMember(org, "outsider@dune.test", [{ stationId: second, role: "viewer" }]);
      expect((await at(main, outsider).get(`/ads/breaks?from=${day(2)}`)).status).toBe(404);
    });
  });

  describe("hours that have started", () => {
    test("what is on air or over stays as it is, whatever changes", async () => {
      // Half past nine on the campaign's first day: the plays at 8 and 9 are history.
      const halfPastNine = new Date(hourAt(day(2), 9)).getTime() + 30 * MINUTE;
      api.advance(halfPastNine - api.now().getTime());
      const [aired] = (await breakOf(main, day(2), 8, top)).spots;
      expect((await breakOf(main, day(2), 9, top)).started).toBe(true);
      expect((await breakOf(main, day(2), 10, top)).started).toBe(false);

      const moved = await at(main, sales).send("PATCH", `/ads/placements/${aired?.id}`, {
        hourStartsAt: hourAt(day(2), 13),
      });
      expect(moved).toMatchObject({ status: 409, body: { error: { code: "hour_started" } } });
      const late = await at(main, sales).send("POST", "/ads/placements", {
        hourStartsAt: hourAt(day(2), 9),
        breakTypeId: mid,
        ordinal: 0,
        itemId: promo,
      });
      expect(late).toMatchObject({ status: 409, body: { error: { code: "hour_started" } } });
      expect(await ads(sales).send("DELETE", `/campaigns/${alfaCampaign}`)).toMatchObject({
        status: 409,
        body: { error: { code: "has_aired" } },
      });

      // Cancelled at half past nine: the play at 10 goes, the ones that aired stay for the reports.
      const before = await hourOf(main, day(2), 9);
      const cancelled = await ads(sales).send(
        "PUT",
        `/campaigns/${alfaCampaign}`,
        hourly("Spring", alfa, spot20, main, [8, 9, 10], [top], [2, 4], { cancelled: true }),
      );
      expect(Saved.parse(cancelled.body).status).toBe("cancelled");
      expect((await breakOf(main, day(2), 8, top)).spots.map((held) => held.id)).toEqual([aired?.id ?? ""]);
      expect((await breakOf(main, day(2), 9, top)).spots).toHaveLength(1);
      expect((await breakOf(main, day(2), 10, top)).spots).toEqual([]);
      expect((await breakOf(main, day(3), 8, top)).spots).toEqual([]);
      expect(await hourOf(main, day(2), 9)).toEqual(before);
      expect(breakLengths(await hourOf(main, day(2), 10))[0]).toBe(0);
      expect(gammaCampaign).not.toBe("");
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
