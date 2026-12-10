import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { addDays, HOUR_MS, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Entry = z.object({
  id: z.string(),
  position: z.number(),
  element: z.number().nullable(),
  kind: z.enum(["item", "bulletin", "break"]),
  origin: z.string(),
  itemId: z.string().nullable(),
  feedId: z.string().nullable(),
  breakTypeId: z.string().nullable(),
  start: z.object({ kind: z.string(), offsetMs: z.number().optional() }),
  offsetMs: z.number().nullable(),
  durationMs: z.number(),
  reserve: z.boolean(),
  locked: z.boolean(),
  why: z
    .object({
      pool: z.number(),
      rank: z.number(),
      lastPlayedAt: z.iso.datetime().nullable(),
      broken: z.array(z.string()),
      passedOver: z.array(z.object({ itemId: z.string(), rule: z.string() })),
      passedOverMore: z.number(),
      nextInLine: z.array(z.string()),
      fitted: z.literal(true).optional(),
    })
    .nullable(),
});
const Hour = z.object({
  id: z.string(),
  startsAt: z.string(),
  day: z.string(),
  hour: z.number(),
  clockId: z.string().nullable(),
  revision: z.number(),
  endsWith: z.enum(["cut", "overrun"]),
  carryInMs: z.number(),
  carryOutMs: z.number(),
  warnings: z.array(z.looseObject({ kind: z.string() })),
  entries: z.array(Entry),
});
const Named = z.record(z.string(), z.object({ name: z.string() }));
const Schedule = z.object({
  hours: z.array(Hour),
  items: z.record(
    z.string(),
    z.object({ title: z.string(), kind: z.string(), artists: z.array(z.string()), categoryIds: z.array(z.string()) }),
  ),
  clocks: Named,
  feeds: z.record(z.string(), z.object({ name: z.string(), kind: z.string() })),
  breakTypes: Named,
  categories: Named,
  problems: z.record(z.string(), z.string()),
});
const Generated = z.object({
  generated: z.number(),
  kept: z.number(),
  entries: z.number(),
  hoursWithWarnings: z.number(),
});

type HourOf = z.output<typeof Hour>;

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SONG_MS = 3 * MINUTE;
const SIGNAL_MS = 10 * SECOND;
const NEWS_MS = 3 * MINUTE;
/** What a break of the station's type usually takes; only an ad source's missing file plans with it. */
const BREAK_MS = MINUTE;
/** More songs than an hour takes, so no hour has to play one twice. */
const SONGS = 24;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

const all = (clockId: string | null): (string | null)[] => Array.from({ length: 24 }, () => clockId);

/** What goes on air in an hour from its slots, in order. */
const airedSongs = (hour: HourOf): string[] =>
  hour.entries.flatMap((entry) =>
    entry.origin === "category" && !entry.reserve && entry.itemId !== null ? [entry.itemId] : [],
  );

/** The one hour a change answers with. */
const hourIn = (reply: Reply, status = 200): HourOf => {
  if (reply.status !== status) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  const [hour] = Schedule.parse(reply.body).hours;
  if (!hour) throw new Error("no hour in the reply");
  return hour;
};

/** The last Sunday of a month: when the clocks change in Europe. */
function lastSunday(year: number, month: number): string {
  const end = new Date(Date.UTC(year, month, 0));
  end.setUTCDate(end.getUTCDate() - end.getUTCDay());
  return end.toISOString().slice(0, 10);
}

/** The first of these days, this year or next, that is at least a month away. */
function nextClockChange(month: number, today: string): string {
  const year = Number(today.slice(0, 4));
  const first = lastSunday(year, month);
  return first > addDays(today, 30) ? first : lastSunday(year + 1, month);
}

describe("a station's schedule", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let programmer: Person;
  let viewer: Person;
  let elsewhere: Person;
  let hits: string;
  let songs: string[];
  let noAudio: string;
  let broken: string;
  let longMix: string;
  let timeSignal: string;
  let news: string;
  let adBreak: string;
  let dayClock: string;
  let flowClock: string;
  let today: string;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });

  const day = (offset: number): string => addDays(today, offset);

  const generateDays = async (body: Record<string, unknown>) =>
    ok(Generated, await at(main, programmer).send("POST", "/schedule/generate", body));

  const scheduleOf = async (from: string, days = 1) =>
    ok(Schedule, await at(main, programmer).get(`/schedule?from=${from}&days=${days}`));

  const patch = (id: string, body: unknown) => at(main, programmer).send("PATCH", `/schedule/entries/${id}`, body);
  const add = (hourId: string, body: unknown) =>
    at(main, programmer).send("POST", `/schedule/hours/${hourId}/entries`, body);
  const takeOut = (id: string) => at(main, programmer).send("DELETE", `/schedule/entries/${id}`);
  const generateAgain = (hourId: string) =>
    at(main, programmer).send("POST", `/schedule/hours/${hourId}/regenerate`, {});

  const hourOf = async (from: string, hour: number): Promise<HourOf> => {
    const found = (await scheduleOf(from)).hours.find((entry) => entry.hour === hour);
    if (!found) throw new Error(`no hour ${hour} on ${from}`);
    return found;
  };

  /** Stores a file for an item the way the ingest does, without the audio. */
  const giveAudio = async (itemId: string, index: number, faults: string[] = []) => {
    const id = newId("media");
    await api.t.admin(
      `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, faults)
       values ($1, $2, $3, 1000, '{}'::jsonb, 1, now(), $4)`,
      [id, org.orgId, index.toString(16).padStart(64, "0"), faults],
    );
    await api.t.admin("update item set media_file_id = $1 where id = $2", [id, itemId]);
  };

  beforeAll(async () => {
    api = await createTestApp();
    today = wallTime(api.now().getTime(), ZONE).day;
    org = await api.newOrg("tide");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    second = await station("second");
    programmer = await api.newMember(org, "programmer@tide.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@tide.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@tide.test", [{ stationId: second, role: "programmer" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const song = (title: string, artist: string, outMs = SONG_MS, categoryIds = [hits]) =>
      library("/items", { kind: "song", title, artists: [artist], categoryIds, cues: { outMs } });
    hits = await library("/categories", { name: "Hits" });
    songs = [];
    for (let index = 0; index < SONGS; index++) {
      const id = await song(`Song ${index}`, `Artist ${index}`);
      await giveAudio(id, index);
      songs.push(id);
    }
    noAudio = await song("Not copied yet", "Artist 30");
    broken = await song("Broken file", "Artist 31");
    await giveAudio(broken, 31, ["unreadable"]);
    longMix = await song("Long mix", "Artist 32", 20 * MINUTE, []);
    timeSignal = await library("/items", { kind: "jingle", title: "Time signal", cues: { outMs: SIGNAL_MS } });
    await giveAudio(timeSignal, 33);

    const programming = async (path: string, body: unknown): Promise<string> =>
      made(await at(main, programmer).send("POST", path, body));
    news = await programming("/feeds", { name: "News", kind: "news", expectedMs: NEWS_MS });
    adBreak = await programming("/break-types", { name: "After the news", expectedMs: BREAK_MS });
    const slot = { kind: "category", categoryIds: [hits] };
    dayClock = await programming("/clocks", {
      name: "Day",
      elements: [
        { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
        { kind: "bulletin", feedId: news },
        { kind: "break", breakTypeId: adBreak },
        ...Array.from({ length: 22 }, () => slot),
      ],
    });
    flowClock = await programming("/clocks", { name: "Flow", elements: Array.from({ length: 25 }, () => slot) });
    const weekday = await programming("/day-templates", { name: "Every day", hours: all(dayClock) });
    const week = await at(main, programmer).send("PUT", "/week", { days: Array.from({ length: 7 }, () => weekday) });
    expect(week.status).toBe(200);
    expect((await at(main, programmer).send("PUT", "/rules", NO_RULES)).status).toBe(200);
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("generating", () => {
    test("a day gets every hour from the clock its template names", async () => {
      expect(await generateDays({ from: day(2) })).toEqual({
        generated: 24,
        kept: 0,
        entries: 24 * 25,
        hoursWithWarnings: 0,
      });
      const { hours, items } = await scheduleOf(day(2));
      expect(hours.map((hour) => hour.hour)).toEqual(Array.from({ length: 24 }, (_, index) => index));
      const [first] = hours;
      if (!first) throw new Error("no hours");
      expect(first).toMatchObject({ day: day(2), clockId: dayClock, revision: 1, endsWith: "cut", carryOutMs: 0 });
      expect(new Date(first.startsAt).getTime()).toBe(hoursOfDay(day(2), ZONE)[0]?.startsAt ?? Number.NaN);

      // The time signal on the hour, the news, then nineteen songs to the end of the hour and
      // three more in reserve. Nothing is booked in the break, so it does not play: it keeps its
      // place in the hour and takes no time.
      expect(first.entries.slice(0, 3)).toMatchObject([
        { kind: "item", origin: "fixed", itemId: timeSignal, offsetMs: 0, start: { kind: "fixed", offsetMs: 0 } },
        { kind: "bulletin", feedId: news, offsetMs: SIGNAL_MS, durationMs: NEWS_MS },
        { kind: "break", breakTypeId: adBreak, offsetMs: null, durationMs: 0, reserve: true },
      ]);
      const picks = first.entries.slice(3);
      expect(picks.map((entry) => entry.offsetMs)).toEqual([
        ...Array.from({ length: 19 }, (_, index) => SIGNAL_MS + NEWS_MS + index * SONG_MS),
        null,
        null,
        null,
      ]);
      expect(picks.every((entry) => entry.origin === "category" && entry.reserve === (entry.offsetMs === null))).toBe(
        true,
      );

      // Every pick says why, and every item an hour names comes with its title and artists:
      // also the ones that would have played otherwise.
      expect(picks[0]?.why).toEqual({
        pool: SONGS,
        rank: 0,
        lastPlayedAt: null,
        broken: [],
        passedOver: [],
        passedOverMore: 0,
        nextInLine: picks.slice(1, 4).map((entry) => entry.itemId ?? ""),
      });
      const others = picks.flatMap((entry) => entry.why?.nextInLine ?? []);
      expect(others.every((id) => items[id] !== undefined)).toBe(true);
      const firstSong = picks[0]?.itemId ?? "";
      expect(songs).toContain(firstSong);
      const index = songs.indexOf(firstSong);
      expect(items[firstSong]).toEqual({
        title: `Song ${index}`,
        kind: "song",
        artists: [`Artist ${index}`],
        categoryIds: [hits],
      });
      expect(items[timeSignal]).toMatchObject({ title: "Time signal", kind: "jingle" });
    });

    test("what the hours point at comes with its name: the clock, the feed, the break and the categories", async () => {
      const named = await scheduleOf(day(2));
      expect(named.clocks).toEqual({ [dayClock]: { name: "Day" } });
      expect(named.feeds).toEqual({ [news]: { name: "News", kind: "news" } });
      expect(named.breakTypes).toEqual({ [adBreak]: { name: "After the news" } });
      expect(named.categories).toEqual({ [hits]: { name: "Hits" } });
      // Everything planned on this day can play.
      expect(named.problems).toEqual({});
      // A day without a schedule names nothing.
      expect(await scheduleOf(day(25))).toEqual({
        hours: [],
        items: {},
        clocks: {},
        feeds: {},
        breakTypes: {},
        categories: {},
        problems: {},
      });
    });

    test("an item without stored audio or with a file that cannot play is never picked", async () => {
      const { hours } = await scheduleOf(day(2));
      const picked = new Set(hours.flatMap((hour) => hour.entries.map((entry) => entry.itemId)));
      expect(picked.has(noAudio)).toBe(false);
      expect(picked.has(broken)).toBe(false);
      expect(songs.every((id) => picked.has(id))).toBe(true);
    });

    test("the rotation runs on from hour to hour and from one day to the next", async () => {
      expect(await generateDays({ from: day(3) })).toMatchObject({ generated: 24, kept: 0 });
      const { hours } = await scheduleOf(day(2), 2);
      expect(hours).toHaveLength(48);
      const aired = hours.flatMap(airedSongs);
      expect(aired).toHaveLength(48 * 19);
      // With no rules in the way, the song that rested longest plays: the songs take turns.
      expect(new Set(aired.slice(0, SONGS)).size).toBe(SONGS);
      expect(aired.every((id, index) => index < SONGS || id === aired[index - SONGS])).toBe(true);
      // A pick says when it played before this, as the wire says a moment: the start of its turn before.
      const turns = hours.flatMap((hour) =>
        hour.entries.flatMap((entry) =>
          entry.origin === "category" && entry.offsetMs !== null
            ? [{ at: new Date(Date.parse(hour.startsAt) + entry.offsetMs).toISOString(), why: entry.why }]
            : [],
        ),
      );
      expect(turns).toHaveLength(48 * 19);
      expect(turns.slice(0, SONGS).every((turn) => turn.why?.lastPlayedAt === null)).toBe(true);
      expect(turns.slice(SONGS).map((turn) => turn.why?.lastPlayedAt)).toEqual(
        turns.slice(0, -SONGS).map((turn) => turn.at),
      );
      expect(turns.every((turn) => turn.why?.rank === 0 && turn.why.pool === SONGS)).toBe(true);
    });

    test("generating again leaves the hours that have a schedule", async () => {
      const before = await scheduleOf(day(2), 3);
      expect(await generateDays({ from: day(2), days: 3 })).toMatchObject({ generated: 24, kept: 48 });
      const after = await scheduleOf(day(2), 3);
      expect(after.hours.slice(0, 48)).toEqual(before.hours);
      expect(after.hours).toHaveLength(72);
    });

    test("audio that is not stored yet can be planned when asked", async () => {
      expect(await generateDays({ from: day(5), allowMissingAudio: true })).toMatchObject({ generated: 24 });
      const { hours, items, problems } = await scheduleOf(day(5));
      const picked = new Set(hours.flatMap((hour) => hour.entries.map((entry) => entry.itemId)));
      expect(picked.has(noAudio)).toBe(true);
      expect(picked.has(broken)).toBe(false);
      expect(items[noAudio]).toMatchObject({ title: "Not copied yet" });
      // The plan has it, and says that no box will be given it as it is.
      expect(problems).toEqual({ [noAudio]: "no_audio" });
    });

    test("rules that cannot be kept are reported, and the mildest break is taken", async () => {
      // Each artist has one song and nineteen songs fill an hour, so a song is back after 72
      // minutes: two hours between songs of one artist cannot hold after the first round.
      const rules = await at(main, programmer).send("PUT", "/rules", { ...NO_RULES, artistSeparationMin: 120 });
      expect(rules.status).toBe(200);
      expect(await generateDays({ from: day(11) })).toMatchObject({ generated: 24, hoursWithWarnings: 23 });
      expect((await hourOf(day(11), 0)).warnings).toEqual([]);
      const hour = await hourOf(day(11), 10);
      expect(hour.warnings.some((warning) => warning.kind === "rule_broken")).toBe(true);
      expect(hour.entries.some((entry) => entry.why?.broken.includes("artist_separation") === true)).toBe(true);
      // Within the hour the same artist still never plays twice in a row.
      const aired = airedSongs(hour);
      expect(aired.every((id, index) => id !== aired[index - 1])).toBe(true);
      expect((await at(main, programmer).send("PUT", "/rules", NO_RULES)).status).toBe(200);
    });

    test("an hour without a clock is stored empty and says so", async () => {
      const silent = made(
        await at(main, programmer).send("POST", "/day-templates", { name: "Off air", hours: all(null) }),
      );
      const special = await at(main, programmer).send("PUT", `/special-days/${day(9)}`, { templateId: silent });
      expect(special.status).toBe(200);
      expect(await generateDays({ from: day(9) })).toEqual({
        generated: 24,
        kept: 0,
        entries: 0,
        hoursWithWarnings: 24,
      });
      const hour = await hourOf(day(9), 12);
      expect(hour).toMatchObject({ clockId: null, entries: [], warnings: [{ kind: "no_clock" }] });
    });

    test("an item the clock names that cannot play gets no place, and the warning comes with its title", async () => {
      const slot = { kind: "category", categoryIds: [hits] };
      const named = made(
        await at(main, programmer).send("POST", "/clocks", {
          name: "Names a song without audio",
          elements: [{ kind: "item", itemId: noAudio }, ...Array.from({ length: 22 }, () => slot)],
        }),
      );
      const template = made(
        await at(main, programmer).send("POST", "/day-templates", { name: "One song missing", hours: all(named) }),
      );
      const special = await at(main, programmer).send("PUT", `/special-days/${day(26)}`, { templateId: template });
      expect(special.status).toBe(200);
      expect(await generateDays({ from: day(26) })).toMatchObject({ generated: 24, hoursWithWarnings: 24 });
      const { hours, items, clocks } = await scheduleOf(day(26));
      expect(hours[0]?.warnings).toEqual([{ kind: "item_unavailable", element: 0, itemId: noAudio }]);
      expect(hours[0]?.entries.some((entry) => entry.itemId === noAudio)).toBe(false);
      expect(items[noAudio]).toMatchObject({ title: "Not copied yet", artists: ["Artist 30"] });
      expect(clocks).toEqual({ [named]: { name: "Names a song without audio" } });
    });

    test("a day the clocks change has 23 or 25 hours", async () => {
      const spring = nextClockChange(3, today);
      const autumn = nextClockChange(10, today);
      expect(await generateDays({ from: spring })).toMatchObject({ generated: 23 });
      expect(await generateDays({ from: autumn })).toMatchObject({ generated: 25 });
      const short = (await scheduleOf(spring)).hours.map((hour) => hour.hour);
      const long = (await scheduleOf(autumn)).hours.map((hour) => hour.hour);
      expect(short.slice(0, 4)).toEqual([0, 1, 3, 4]);
      expect(long.slice(0, 5)).toEqual([0, 1, 2, 2, 3]);
    });

    test("a request must name a day and at most two weeks", async () => {
      for (const body of [
        {},
        { from: "tomorrow" },
        { from: day(2), days: 15 },
        { from: day(2), days: 0 },
        { from: day(2), force: true },
      ]) {
        expect((await at(main, programmer).send("POST", "/schedule/generate", body)).status).toBe(400);
      }
      expect((await at(main, programmer).get("/schedule")).status).toBe(400);
      expect((await at(main, programmer).get(`/schedule?from=${day(2)}&days=15`)).status).toBe(400);
    });
  });

  describe("changing an hour", () => {
    test("a locked entry stays when its hour is generated again", async () => {
      const before = await hourOf(day(2), 10);
      const pick = before.entries[5];
      if (!pick) throw new Error("no pick");
      const locked = ok(
        Schedule,
        await at(main, programmer).send("PATCH", `/schedule/entries/${pick.id}`, { locked: true }),
      );
      expect(locked.hours[0]?.entries[5]).toMatchObject({ id: pick.id, itemId: pick.itemId, locked: true });

      expect(await generateDays({ from: day(2), replace: true })).toMatchObject({ generated: 24, kept: 0 });
      const after = await hourOf(day(2), 10);
      expect(after).toMatchObject({ id: before.id, revision: before.revision + 1 });
      expect(after.entries[5]).toMatchObject({
        id: pick.id,
        itemId: pick.itemId,
        origin: "category",
        locked: true,
        why: pick.why,
      });
      expect(after.entries.filter((entry) => entry.locked)).toHaveLength(1);
    });

    test("one hour is generated again without touching the others", async () => {
      const before = await scheduleOf(day(3));
      const target = before.hours[8];
      if (!target) throw new Error("no hour");
      const reply = await at(main, programmer).send("POST", `/schedule/hours/${target.id}/regenerate`, {});
      const [again] = ok(Schedule, reply).hours;
      expect(again).toMatchObject({ id: target.id, revision: target.revision + 1, hour: 8 });
      expect(again?.entries).toHaveLength(25);
      const after = await scheduleOf(day(3));
      expect(after.hours.filter((hour) => hour.id !== target.id)).toEqual(
        before.hours.filter((hour) => hour.id !== target.id),
      );
      const one = ok(Schedule, await at(main, programmer).get(`/schedule/hours/${target.id}`));
      expect(one.hours).toEqual(after.hours.filter((hour) => hour.id === target.id));
    });

    test("another item in an entry moves everything after it", async () => {
      const before = await hourOf(day(2), 12);
      const first = before.entries[3];
      if (!first) throw new Error("no pick");
      const reply = await at(main, programmer).send("PATCH", `/schedule/entries/${first.id}`, { itemId: longMix });
      const { hours, items } = ok(Schedule, reply);
      const [after] = hours;
      if (!after) throw new Error("no hour");
      expect(after.revision).toBe(before.revision + 1);
      expect(after.entries[3]).toMatchObject({
        id: first.id,
        itemId: longMix,
        durationMs: 20 * MINUTE,
        origin: "manual",
        locked: true,
        why: null,
        offsetMs: first.offsetMs,
      });
      expect(items[longMix]).toMatchObject({ title: "Long mix" });
      // Twenty minutes instead of three: thirteen songs still start before the hour ends.
      const start = (first.offsetMs ?? 0) + 20 * MINUTE;
      expect(after.entries.slice(4).map((entry) => entry.offsetMs)).toEqual([
        ...Array.from({ length: 13 }, (_, index) => start + index * SONG_MS),
        ...Array.from({ length: 8 }, () => null),
      ]);
      expect(after.entries.slice(4).map((entry) => entry.itemId)).toEqual(
        before.entries.slice(4).map((entry) => entry.itemId),
      );
    });

    test("an hour that runs over pushes the hours after it", async () => {
      const flowing = made(
        await at(main, programmer).send("POST", "/day-templates", { name: "Flow", hours: all(flowClock) }),
      );
      for (const offset of [13, 14]) {
        const special = await at(main, programmer).send("PUT", `/special-days/${day(offset)}`, { templateId: flowing });
        expect(special.status).toBe(200);
      }
      expect(await generateDays({ from: day(13) })).toMatchObject({ generated: 24, hoursWithWarnings: 0 });
      const before = await hourOf(day(13), 3);
      expect(before).toMatchObject({ endsWith: "overrun", carryInMs: 0, carryOutMs: 0 });
      expect(airedSongs(before)).toHaveLength(20);

      // The last song of hour 3 becomes a twenty-minute mix: it ends seventeen minutes into hour 4,
      // which then ends two minutes late, and so does every hour after it.
      const last = before.entries[19];
      if (!last) throw new Error("no entry");
      const reply = await at(main, programmer).send("PATCH", `/schedule/entries/${last.id}`, { itemId: longMix });
      expect(ok(Schedule, reply).hours[0]).toMatchObject({ carryOutMs: 17 * MINUTE });
      const { hours } = await scheduleOf(day(13));
      expect(hours[4]).toMatchObject({ carryInMs: 17 * MINUTE, carryOutMs: 2 * MINUTE, revision: 2 });
      expect(hours[4]?.entries[0]?.offsetMs).toBe(17 * MINUTE);
      expect(hours[4] ? airedSongs(hours[4]) : []).toHaveLength(15);
      expect(hours[23]).toMatchObject({ carryInMs: 2 * MINUTE, carryOutMs: 2 * MINUTE, revision: 2 });
      expect(hours[2]).toMatchObject({ carryOutMs: 0, revision: 1 });

      // Generated again, the mix is still there and the generator plans around it.
      expect(await generateDays({ from: day(13), replace: true })).toMatchObject({ generated: 24 });
      const again = await scheduleOf(day(13));
      expect(again.hours[3]?.entries[19]).toMatchObject({
        id: last.id,
        itemId: longMix,
        origin: "manual",
        locked: true,
      });
      expect(again.hours[4]).toMatchObject({ carryInMs: 17 * MINUTE });
      expect(again.hours[4]?.entries[0]?.offsetMs).toBe(17 * MINUTE);
    });

    test("only an item's place changes, and only for an item that exists", async () => {
      const hour = await hourOf(day(3), 5);
      const [signal, bulletin, , pick] = hour.entries;
      if (!signal || !bulletin || !pick) throw new Error("no entries");
      expect((await patch(bulletin.id, { itemId: longMix })).status).toBe(400);
      expect((await patch(bulletin.id, { locked: true })).status).toBe(400);
      expect((await patch(pick.id, { itemId: "itm_00000000000000000000000000" })).status).toBe(400);
      expect((await patch(pick.id, {})).status).toBe(400);
      expect((await patch(pick.id, { itemId: hits })).status).toBe(400);
      expect((await patch("sen_00000000000000000000000000", { locked: true })).status).toBe(404);
      expect((await patch("nonsense", { locked: true })).status).toBe(404);
      expect(await hourOf(day(3), 5)).toEqual(hour);
      // Unlocking and locking changes nothing else.
      const unlocked = ok(Schedule, await patch(pick.id, { locked: false }));
      expect(unlocked.hours[0]?.entries[3]).toEqual(pick);
    });

    test("an item is added to an hour after one of its entries, and what follows it moves on", async () => {
      const before = await hourOf(day(3), 14);
      const third = before.entries[5];
      const fourth = before.entries[6];
      if (!third || !fourth) throw new Error("no entries");
      const after = hourIn(await add(before.id, { itemId: timeSignal, after: third.id }), 201);
      expect(after.revision).toBe(before.revision + 1);
      expect(after.entries.map((entry) => entry.position)).toEqual(Array.from({ length: 26 }, (_, index) => index));
      // It fills no place of the clock, follows what stands before it and is a person's own.
      expect(after.entries[6]).toMatchObject({
        element: null,
        kind: "item",
        origin: "manual",
        itemId: timeSignal,
        start: { kind: "follow" },
        offsetMs: (third.offsetMs ?? 0) + SONG_MS,
        durationMs: SIGNAL_MS,
        reserve: false,
        locked: true,
        why: null,
      });
      expect(after.entries.filter((entry) => entry.element !== null)).toEqual(
        before.entries.map((entry, index) =>
          index < 6
            ? entry
            : { ...entry, position: index + 1, offsetMs: entry.offsetMs === null ? null : entry.offsetMs + SIGNAL_MS },
        ),
      );

      // First in the hour it stands before the time signal, which starts on the hour: it has no
      // time to play and stands in reserve. An item without stored audio may be added, and is named.
      const first = await add(before.id, { itemId: noAudio, after: null });
      expect(hourIn(first, 201).entries.slice(0, 2)).toMatchObject([
        { position: 0, element: null, itemId: noAudio, reserve: true, offsetMs: null, locked: true },
        { position: 1, itemId: timeSignal, offsetMs: 0 },
      ]);
      expect(Schedule.parse(first.body).problems).toEqual({ [noAudio]: "no_audio" });
      expect(hourIn(first, 201).entries.slice(2)).toEqual(
        after.entries.slice(1).map((entry) => ({ ...entry, position: entry.position + 1 })),
      );
    });

    test("what cannot be added to an hour is refused, and the hour stays as it was", async () => {
      const hour = await hourOf(day(3), 15);
      const other = await hourOf(day(3), 16);
      const pick = hour.entries[4];
      const elsewhereInTheDay = other.entries[4];
      if (!pick || !elsewhereInTheDay) throw new Error("no entries");
      const itemIssue = { status: 400, body: { error: { code: "invalid_request", issues: [{ path: "itemId" }] } } };
      expect(await add(hour.id, { itemId: "itm_00000000000000000000000000", after: pick.id })).toMatchObject(itemIssue);
      expect(await add(hour.id, { itemId: broken, after: pick.id })).toMatchObject(itemIssue);
      expect(await add(hour.id, { itemId: hits, after: pick.id })).toMatchObject(itemIssue);
      // The place it comes after is an entry of this hour.
      const placeIssue = { status: 400, body: { error: { code: "invalid_request", issues: [{ path: "after" }] } } };
      expect(await add(hour.id, { itemId: timeSignal, after: elsewhereInTheDay.id })).toMatchObject(placeIssue);
      expect(await add(hour.id, { itemId: timeSignal, after: "sen_00000000000000000000000000" })).toMatchObject(
        placeIssue,
      );
      expect((await add(hour.id, { itemId: timeSignal })).status).toBe(400);
      expect((await add(hour.id, { itemId: timeSignal, after: pick.id, locked: false })).status).toBe(400);
      expect((await add("shr_00000000000000000000000000", { itemId: timeSignal, after: null })).status).toBe(404);
      expect((await add("nonsense", { itemId: timeSignal, after: null })).status).toBe(404);
      expect(await hourOf(day(3), 15)).toEqual(hour);
    });

    test("an entry moves to another place in its hour: the order changes, the entry stays what it was", async () => {
      const before = await hourOf(day(3), 15);
      const [signal, bulletin, emptyBreak, one, two, three] = before.entries;
      if (!signal || !bulletin || !emptyBreak || !one || !two || !three) throw new Error("no entries");
      const moved = hourIn(await patch(one.id, { after: three.id }));
      expect(moved.revision).toBe(before.revision + 1);
      expect(moved.entries.map((entry) => entry.position)).toEqual(Array.from({ length: 25 }, (_, index) => index));
      expect(moved.entries.slice(3, 6).map((entry) => entry.id)).toEqual([two.id, three.id, one.id]);
      // Every song takes three minutes, so the three share the same times in another order.
      expect(moved.entries.slice(3, 6)).toEqual([
        { ...two, position: 3, offsetMs: one.offsetMs },
        { ...three, position: 4, offsetMs: two.offsetMs },
        { ...one, position: 5, offsetMs: three.offsetMs },
      ]);
      expect(moved.entries.slice(6)).toEqual(before.entries.slice(6));

      // Where it stands already: nothing is done, and no box fetches the hour again.
      expect(hourIn(await patch(one.id, { after: three.id }))).toEqual(moved);
      // Back to where it was, with another item in the same call.
      const back = hourIn(await patch(one.id, { after: bulletin.id, itemId: longMix }));
      expect(back.entries.slice(1, 4).map((entry) => entry.id)).toEqual([bulletin.id, one.id, emptyBreak.id]);
      expect(back.entries[2]).toMatchObject({ itemId: longMix, origin: "manual", locked: true, element: one.element });

      // An entry does not come after itself, nor after an entry of another hour.
      const placeIssue = { status: 400, body: { error: { code: "invalid_request", issues: [{ path: "after" }] } } };
      const elsewhereInTheDay = (await hourOf(day(3), 16)).entries[4];
      expect(await patch(two.id, { after: two.id })).toMatchObject(placeIssue);
      expect(await patch(two.id, { after: elsewhereInTheDay?.id })).toMatchObject(placeIssue);
      // What starts at a time the clock sets stays where it is, and a bulletin is not a person's to move.
      expect(await patch(signal.id, { after: two.id })).toMatchObject({
        status: 409,
        body: { error: { code: "fixed_start" } },
      });
      expect((await patch(bulletin.id, { after: two.id })).status).toBe(400);
      expect(await hourOf(day(3), 15)).toEqual(back);
    });

    test("an item is taken out of an hour, and what stood after it moves up", async () => {
      const before = await hourOf(day(3), 16);
      const [signal, bulletin, adBreakEntry, , pick] = before.entries;
      if (!signal || !bulletin || !adBreakEntry || !pick) throw new Error("no entries");
      const after = hourIn(await takeOut(pick.id));
      expect(after.revision).toBe(before.revision + 1);
      expect(after.entries.map((entry) => entry.id)).toEqual(
        before.entries.filter((entry) => entry.id !== pick.id).map((entry) => entry.id),
      );
      expect(after.entries.map((entry) => entry.position)).toEqual(Array.from({ length: 24 }, (_, index) => index));
      // Every song after it starts three minutes earlier, so the first of the three in reserve
      // now plays: nineteen songs go on air, as before.
      expect(before.entries.slice(22).map((entry) => entry.offsetMs)).toEqual([null, null, null]);
      expect(after.entries.slice(4).map((entry) => entry.offsetMs)).toEqual([
        ...before.entries.slice(4, 22).map((entry) => entry.offsetMs),
        null,
        null,
      ]);
      expect(airedSongs(after)).toHaveLength(19);
      expect((await takeOut(pick.id)).status).toBe(404);

      // What the clock gives a time, and what other pages fill, stays.
      expect(await takeOut(signal.id)).toMatchObject({ status: 409, body: { error: { code: "fixed_start" } } });
      expect(await takeOut(bulletin.id)).toMatchObject({ status: 409, body: { error: { code: "not_an_item" } } });
      expect(await takeOut(adBreakEntry.id)).toMatchObject({ status: 409, body: { error: { code: "not_an_item" } } });
      expect((await takeOut("sen_00000000000000000000000000")).status).toBe(404);
      expect(await hourOf(day(3), 16)).toEqual(after);
    });

    test("generated again, an hour goes by its clock and keeps what is locked, also what a person added", async () => {
      const before = await hourOf(day(3), 17);
      const at4 = before.entries[4];
      const at6 = before.entries[6];
      const at8 = before.entries[8];
      const at10 = before.entries[10];
      const at12 = before.entries[12];
      if (!at4 || !at6 || !at8 || !at10 || !at12) throw new Error("no entries");
      // One added and held, one added and let go, one taken out, one moved and held.
      const held = hourIn(await add(before.id, { itemId: timeSignal, after: at4.id }), 201).entries[5];
      const loose = hourIn(await add(before.id, { itemId: timeSignal, after: at6.id }), 201).entries[8];
      if (!held || !loose) throw new Error("nothing added");
      expect(loose).toMatchObject({ element: null, itemId: timeSignal });
      expect(hourIn(await patch(loose.id, { locked: false })).entries[8]).toMatchObject({
        id: loose.id,
        locked: false,
      });
      expect((await takeOut(at8.id)).status).toBe(200);
      const moved = hourIn(await patch(at10.id, { after: at12.id, locked: true }));
      const was = (...places: number[]): string[] => places.map((place) => before.entries[place]?.id ?? "nothing");
      expect(moved.entries.map((entry) => entry.id)).toEqual([
        ...was(0, 1, 2, 3, 4),
        held.id,
        ...was(5, 6),
        loose.id,
        ...was(7, 9, 11, 12, 10),
        ...before.entries.slice(13).map((entry) => entry.id),
      ]);

      const after = hourIn(await generateAgain(before.id));
      // Every place of the clock has its entry again, in the clock's order, and the one that was
      // added and held stands after the entry it stood after.
      expect(after.entries.map((entry) => entry.element)).toEqual([
        0,
        1,
        2,
        3,
        4,
        null,
        ...Array.from({ length: 20 }, (_, index) => index + 5),
      ]);
      expect(after.entries[5]).toMatchObject({
        id: held.id,
        itemId: timeSignal,
        origin: "manual",
        locked: true,
        why: null,
        offsetMs: (after.entries[4]?.offsetMs ?? 0) + SONG_MS,
      });
      expect(after.entries.some((entry) => entry.id === loose.id)).toBe(false);
      // What was taken out is picked anew; what was moved and held is back in its place, with its song.
      expect(after.entries[9]).toMatchObject({ element: 8, kind: "item", origin: "category", locked: false });
      expect(after.entries[9]?.id).not.toBe(at8.id);
      expect(after.entries[11]).toMatchObject({ id: at10.id, element: 10, itemId: at10.itemId, locked: true });
      expect(after.entries.filter((entry) => entry.locked).map((entry) => entry.id)).toEqual([held.id, at10.id]);
    });

    test("an hour without a clock takes what a person adds, and keeps it when it is generated again", async () => {
      const empty = await hourOf(day(9), 13);
      expect(empty.entries).toEqual([]);
      const songId = songs[0] ?? "no song";
      const first = hourIn(await add(empty.id, { itemId: songId, after: null }), 201);
      const [song] = first.entries;
      if (!song) throw new Error("nothing added");
      expect(first.entries).toMatchObject([{ position: 0, element: null, itemId: songId, offsetMs: 0, locked: true }]);
      const both = hourIn(await add(empty.id, { itemId: timeSignal, after: song.id }), 201);
      expect(both.entries.map((entry) => [entry.itemId, entry.offsetMs])).toEqual([
        [songId, 0],
        [timeSignal, SONG_MS],
      ]);
      const again = hourIn(await generateAgain(empty.id));
      expect(again).toMatchObject({ clockId: null, revision: both.revision + 1 });
      expect(again.warnings).toContainEqual({ kind: "no_clock" });
      expect(again.entries).toEqual(both.entries);
    });

    test("an hour takes two hundred entries and no more", async () => {
      const hour = await hourOf(day(9), 14);
      // Filled the short way: one row short of what an hour takes.
      await api.t.admin(
        `insert into schedule_entry (id, org_id, hour_id, position, element, kind, origin, item_id, start_kind,
                                     offset_ms, duration_ms, reserve, locked)
         select 'sen_' || lpad(n::text, 26, '0'), $1, $2, n, null, 'item', 'manual', $3, 'follow', null, $4, true, true
           from generate_series(0, 198) as n`,
        [org.orgId, hour.id, timeSignal, SIGNAL_MS],
      );
      const last = hourIn(await add(hour.id, { itemId: timeSignal, after: null }), 201);
      expect(last.entries).toHaveLength(200);
      expect(last.entries.map((entry) => entry.position)).toEqual(Array.from({ length: 200 }, (_, index) => index));
      // Laid out with the rest: two hundred signals of ten seconds fill thirty-three minutes.
      expect(last.entries.at(-1)).toMatchObject({ offsetMs: 199 * SIGNAL_MS, reserve: false });
      const full = await add(hour.id, { itemId: timeSignal, after: null });
      expect(full).toMatchObject({ status: 409, body: { error: { code: "hour_full" } } });
      // Taking one out makes room again.
      const [first] = last.entries;
      expect((await takeOut(first?.id ?? "")).status).toBe(200);
      expect((await add(hour.id, { itemId: timeSignal, after: null })).status).toBe(201);
    });
  });

  describe("who may", () => {
    test("a viewer reads the schedule and changes nothing", async () => {
      const read = await at(main, viewer).get(`/schedule?from=${day(2)}`);
      expect(ok(Schedule, read).hours).toHaveLength(24);
      const hour = await hourOf(day(2), 1);
      const entry = hour.entries[4];
      expect((await at(main, viewer).send("POST", "/schedule/generate", { from: day(20) })).status).toBe(403);
      expect((await at(main, viewer).send("POST", `/schedule/hours/${hour.id}/regenerate`, {})).status).toBe(403);
      expect((await at(main, viewer).send("PATCH", `/schedule/entries/${entry?.id}`, { locked: true })).status).toBe(
        403,
      );
      const more = { itemId: timeSignal, after: null };
      expect((await at(main, viewer).send("POST", `/schedule/hours/${hour.id}/entries`, more)).status).toBe(403);
      expect((await at(main, viewer).send("DELETE", `/schedule/entries/${entry?.id}`)).status).toBe(403);
      expect((await at(main, viewer).get(`/schedule/hours/${hour.id}`)).status).toBe(200);
      expect((await scheduleOf(day(20))).hours).toEqual([]);
    });

    test("a station's schedule is its own", async () => {
      const hour = await hourOf(day(2), 1);
      const entry = hour.entries[4];
      expect((await at(main, elsewhere).get(`/schedule?from=${day(2)}`)).status).toBe(404);
      expect((await at(main, elsewhere).send("POST", "/schedule/generate", { from: day(2) })).status).toBe(404);
      expect(ok(Schedule, await at(second, elsewhere).get(`/schedule?from=${day(2)}`)).hours).toEqual([]);
      expect((await at(second, elsewhere).get(`/schedule/hours/${hour.id}`)).status).toBe(404);
      expect((await at(second, elsewhere).send("POST", `/schedule/hours/${hour.id}/regenerate`, {})).status).toBe(404);
      expect(
        (await at(second, elsewhere).send("PATCH", `/schedule/entries/${entry?.id}`, { locked: true })).status,
      ).toBe(404);
      const more = { itemId: timeSignal, after: null };
      expect((await at(second, elsewhere).send("POST", `/schedule/hours/${hour.id}/entries`, more)).status).toBe(404);
      expect((await at(second, elsewhere).send("DELETE", `/schedule/entries/${entry?.id}`)).status).toBe(404);
      // A station with no week set gets hours without a clock, not another station's.
      const reply = await at(second, elsewhere).send("POST", "/schedule/generate", { from: day(2) });
      expect(ok(Generated, reply)).toMatchObject({ generated: 24, entries: 0, hoursWithWarnings: 24 });
      expect((await scheduleOf(day(2))).hours[0]?.entries).toHaveLength(25);
    });

    test("every change is in the audit trail", async () => {
      const rows = await api.t.admin("select distinct action from audit_log where action like 'schedule%'");
      expect(new Set(rows.map((row) => row["action"]))).toEqual(
        new Set([
          "schedule.generate",
          "schedule_entry.create",
          "schedule_entry.delete",
          "schedule_entry.update",
          "schedule_hour.regenerate",
        ]),
      );
    });
  });

  describe("hours on air and over", () => {
    test("today gets the hour on air and the hours to come, not the hours that are over", async () => {
      const now = api.now().getTime();
      const hours = hoursOfDay(today, ZONE);
      const over = hours.filter((hour) => hour.startsAt + HOUR_MS <= now).length;
      expect(await generateDays({ from: today })).toMatchObject({ generated: hours.length - over, kept: over });
      const { hours: stored } = await scheduleOf(today);
      expect(stored).toHaveLength(hours.length - over);
      expect(new Date(stored[0]?.startsAt ?? 0).getTime()).toBeLessThanOrEqual(now);
    });

    test("an hour that has started stays as it is", async () => {
      const [onAir] = (await scheduleOf(today)).hours;
      const pick = onAir?.entries[5];
      if (!onAir || !pick) throw new Error("nothing on air");
      const regenerate = await at(main, programmer).send("POST", `/schedule/hours/${onAir.id}/regenerate`, {});
      expect(regenerate).toMatchObject({ status: 409, body: { error: { code: "hour_started" } } });
      const swap = await patch(pick.id, { itemId: longMix });
      expect(swap).toMatchObject({ status: 409, body: { error: { code: "hour_started" } } });
      const startedAlready = { status: 409, body: { error: { code: "hour_started" } } };
      expect(await add(onAir.id, { itemId: timeSignal, after: pick.id })).toMatchObject(startedAlready);
      expect(await patch(pick.id, { after: null })).toMatchObject(startedAlready);
      expect(await takeOut(pick.id)).toMatchObject(startedAlready);

      const stored = (await scheduleOf(today)).hours.length;
      expect(await generateDays({ from: today, replace: true })).toMatchObject({
        generated: stored - 1,
        kept: hoursOfDay(today, ZONE).length - (stored - 1),
      });
      const [still] = (await scheduleOf(today)).hours;
      expect(still).toEqual(onAir);
    });

    test("a feed that takes another length moves the hours to come, not the hour on air", async () => {
      const [onAir] = (await scheduleOf(today)).hours;
      const before = await hourOf(day(2), 9);
      const [, bulletin, , pick] = before.entries;
      if (!onAir || !bulletin || !pick) throw new Error("no entries");
      expect(bulletin).toMatchObject({ kind: "bulletin", durationMs: NEWS_MS });
      expect(pick.offsetMs).not.toBeNull();

      // A bulletin that usually takes a minute more, and opens with a tune.
      const longer = await at(main, programmer).send("PATCH", `/feeds/${news}`, {
        expectedMs: NEWS_MS + MINUTE,
        introItemId: timeSignal,
      });
      expect(longer.status).toBe(200);
      const after = await hourOf(day(2), 9);
      expect(after.entries[1]).toMatchObject({
        offsetMs: bulletin.offsetMs,
        durationMs: SIGNAL_MS + NEWS_MS + MINUTE,
      });
      expect(after.entries[3]?.offsetMs).toBe((pick.offsetMs ?? 0) + SIGNAL_MS + MINUTE);
      expect(after.revision).toBe(before.revision + 1);
      expect((await scheduleOf(today)).hours[0]).toEqual(onAir);

      // A change that leaves the length alone leaves the hours alone.
      expect((await at(main, programmer).send("PATCH", `/feeds/${news}`, { leadMin: 10 })).status).toBe(200);
      expect(await hourOf(day(2), 9)).toEqual(after);

      // As it was.
      const back = await at(main, programmer).send("PATCH", `/feeds/${news}`, {
        expectedMs: NEWS_MS,
        introItemId: null,
        leadMin: 15,
      });
      expect(back.status).toBe(200);
      const again = await hourOf(day(2), 9);
      expect(again.entries.map((entry) => [entry.offsetMs, entry.durationMs])).toEqual(
        before.entries.map((entry) => [entry.offsetMs, entry.durationMs]),
      );
    });

    test("time passing closes hours that were open", async () => {
      const hour = await hourOf(day(2), 1);
      api.advance(3 * 24 * HOUR_MS);
      const regenerate = await at(main, programmer).send("POST", `/schedule/hours/${hour.id}/regenerate`, {});
      expect(regenerate.status).toBe(409);
      expect(await generateDays({ from: day(2), replace: true })).toMatchObject({ generated: 0, kept: 24 });
    });
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
