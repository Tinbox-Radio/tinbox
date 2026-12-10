import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, TokenReply } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { HOUR_MS, addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { QUALITY_DAYS, qualityReport } from "./services/air-quality.ts";
import { createTestApp, giveAudio, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Made = z.object({ box: Id, code: z.string() });
const Schedule = z.object({
  hours: z.array(
    z.object({
      startsAt: z.string(),
      entries: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(["item", "bulletin", "break"]),
          itemId: z.string().nullable(),
          reserve: z.boolean(),
          offsetMs: z.number().nullable(),
          durationMs: z.number(),
        }),
      ),
    }),
  ),
});
type Planned = z.output<typeof Schedule>["hours"][number]["entries"][number];

const Counts = z.strictObject({
  coveredMs: z.number(),
  gaps: z.number(),
  gapMs: z.number(),
  emergencies: z.number(),
  emergencyMs: z.number(),
  bulletins: z.number(),
  stale: z.number(),
  fallbacks: z.number(),
  missing: z.number(),
  starts: z.number(),
  late: z.number(),
  notStarted: z.number(),
  broken: z.number(),
});
const Span = z.strictObject({ from: z.string(), to: z.string() });
const Content = z.enum(["song", "jingle", "spot", "promo", "news", "weather", "other"]).nullable();
const Named = {
  kind: z.enum(["item", "bulletin", "break"]),
  content: Content,
  title: z.string().nullable(),
  itemId: z.string().nullable(),
};
const Quality = z.strictObject({
  from: z.string(),
  days: z.number(),
  to: z.string(),
  timeZone: z.string(),
  now: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  log: Span.nullable(),
  covered: Span.nullable(),
  totals: Counts,
  byDay: z.array(Counts.extend({ day: z.string(), startsAt: z.string(), endsAt: z.string() })),
  gaps: z.array(Span),
  emergencies: z.array(Span.extend({ clips: z.number() })),
  bulletins: z.array(
    z.strictObject({
      at: z.string(),
      what: z.enum(["stale", "fallback", "missing"]),
      feedId: z.string().nullable(),
      feed: z.string().nullable(),
      content: Content,
      instead: z.strictObject({ itemId: z.string().nullable(), title: z.string().nullable() }).nullable(),
    }),
  ),
  starts: z.array(
    z.strictObject({
      ...Named,
      start: z.enum(["fixed", "soft"]),
      plannedAt: z.string(),
      startedAt: z.string().nullable(),
      lateMs: z.number().nullable(),
    }),
  ),
  broken: z.array(z.strictObject({ ...Named, at: z.string(), playedMs: z.number() })),
  more: z.boolean(),
});

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SONGS = 26;
/** A song on air: from where it starts to where the next one takes over. */
const SONG = 3 * MINUTE - 2000 - 400;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
const AGENT = "2027.1.0";
const NOTHING = {
  coveredMs: 0,
  gaps: 0,
  gapMs: 0,
  emergencies: 0,
  emergencyMs: 0,
  bulletins: 0,
  stale: 0,
  fallbacks: 0,
  missing: 0,
  starts: 0,
  late: 0,
  notStarted: 0,
  broken: 0,
};

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};
const iso = (at: number): string => new Date(at).toISOString();

/** An entry the scene counts on. */
const need = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("the scene lacks an entry it counts on");
  return value;
};

/** A clip as a box tells it once it has left the air, without its number in the outbox. */
interface Told {
  kind: "as_run";
  at: string;
  entryId: string | null;
  part: string;
  itemId: string;
  editionId: string | null;
  playedMs: number;
  ending: string;
}

/** Where a clip left the air. */
const endOf = (told: Told | undefined): number => (told === undefined ? 0 : Date.parse(told.at) + told.playedMs);

/**
 * A night at a station as its box logged it: an hour that went as planned, the box off the air
 * from ten to midnight until half past ten minutes into the next day, the emergency list until
 * the plan had something again, an hour with old news, a file that broke and an ident that came
 * late, and the first seconds of the hour after, with a jingle where the news should be.
 */
describe("how a station sounded", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let bare: string;
  let viewer: Person;
  let elsewhere: Person;
  let stranger: Person;
  /** The first day of the story, and the one after it. */
  let day: string;
  let nextDay: string;
  /** Eleven in the evening of the first day: the hours of the story start here. */
  let H: number;
  let songs: string[];
  let oldie: string;
  let timeSignal: string;
  let ident: string;
  let newsIntro: string;
  let noNews: string;
  let news: string;
  let edition: string;
  /** The entries of the four hours of the story, as the schedule has them. */
  let plans: Planned[][];
  /** When the box's log stops before midnight, and when it goes on after it. */
  let off: number;
  let back: number;
  let rack: { id: string; token: string };
  const seqs = new Map<string, number>();

  const read = async (query = "", person: Person = viewer, station: string = main) => {
    const reply = await api.call("GET", `/api/orgs/${org.orgId}/stations/${station}/log/quality${query}`, {
      cookie: person.cookie,
    });
    expect(reply.status).toBe(200);
    return Quality.parse(reply.body);
  };
  const tell = async (box: { id: string; token: string }, entries: readonly Told[]): Promise<void> => {
    const numbered = entries.map((told) => {
      const seq = (seqs.get(box.id) ?? 0) + 1;
      seqs.set(box.id, seq);
      return { ...told, seq };
    });
    const reply = await api.box("POST", "/outbox", {
      token: box.token,
      body: { boxId: box.id, outboxId: "0a1b2c3d4e5f6071", sentAt: api.now().toISOString(), entries: numbered },
    });
    expect(reply.status).toBe(200);
  };
  const clip = (
    at: number,
    entry: Planned | null,
    itemId: string,
    playedMs: number,
    over: Partial<Told> = {},
  ): Told => ({
    kind: "as_run",
    at: iso(at),
    entryId: entry?.id ?? null,
    part: "clip",
    itemId,
    editionId: null,
    playedMs,
    ending: "complete",
    ...over,
  });
  /** A bulletin slot as it sounds: the intro, then the bulletin (or the old one). */
  const bulletin = (at: number, entry: Planned, part: "bulletin" | "stale_bulletin"): Told[] => [
    clip(at, entry, newsIntro, 5 * SECOND, { part: "intro" }),
    clip(at + 5 * SECOND, entry, edition, 3 * MINUTE, { part, editionId: edition }),
  ];
  /**
   * What a box logs of an hour it plays as planned: every entry at its place, cut where the
   * next one starts on a time of its own or the hour ends.
   */
  const asPlanned = (startsAt: number, plan: readonly Planned[]): Told[] => {
    const live = plan.filter((entry) => !entry.reserve && entry.offsetMs !== null);
    return live.flatMap((entry, index): Told[] => {
      const offset = entry.offsetMs ?? 0;
      const room = (live[index + 1]?.offsetMs ?? HOUR_MS) - offset;
      if (entry.kind === "bulletin") return bulletin(startsAt + offset, entry, "bulletin");
      const playedMs = Math.min(entry.durationMs, room);
      return [
        clip(startsAt + offset, entry, entry.itemId ?? "", playedMs, {
          ending: playedMs < entry.durationMs ? "trimmed" : "complete",
        }),
      ];
    });
  };

  beforeAll(async () => {
    api = await createTestApp();
    // The story starts tomorrow night: every hour of it is planned before it starts.
    day = addDays(wallTime(api.now().getTime(), ZONE).day, 1);
    nextDay = addDays(day, 1);
    H = hoursOfDay(day, ZONE).at(-1)?.startsAt ?? 0;
    org = await api.newOrg("tide");
    stranger = (await api.newOrg("reef")).owner;
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    bare = await station("bare");
    viewer = await api.newMember(org, "viewer@tide.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@tide.test", [{ stationId: bare, role: "admin" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const withAudio = async (body: unknown): Promise<string> => {
      const id = await library("/items", body);
      await giveAudio(api, org.orgId, id, 200 * SECOND);
      return id;
    };
    const hits = await library("/categories", { name: "Hits" });
    const oldies = await library("/categories", { name: "Oldies" });
    songs = [];
    for (let index = 0; index < SONGS; index++) {
      songs.push(
        await withAudio({
          kind: "song",
          title: `Song ${String(index)}`,
          artists: [`Artist ${String(index)}`],
          categoryIds: [hits],
          cues: { inMs: 400, segueMs: 3 * MINUTE - 2000, outMs: 3 * MINUTE },
        }),
      );
    }
    // In no clock: it plays only from the emergency list.
    oldie = await withAudio({ kind: "song", title: "Oldie", artists: ["Artist 40"], categoryIds: [oldies] });
    const jingle = (title: string): Promise<string> =>
      withAudio({ kind: "jingle", title, cues: { outMs: 5 * SECOND } });
    timeSignal = await jingle("Time signal");
    ident = await jingle("Station ident");
    newsIntro = await jingle("News intro");
    noNews = await jingle("No news tonight");

    const atMain = (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: org.owner.cookie, body });
    news = made(
      await atMain("POST", "/feeds", {
        name: "News",
        kind: "news",
        expectedMs: 3 * MINUTE,
        introItemId: newsIntro,
        fallback: "item",
        fallbackItemId: noNews,
      }),
    );
    const slot = { kind: "category", categoryIds: [hits] };
    const clock = made(
      await atMain("POST", "/clocks", {
        name: "Night",
        elements: [
          { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
          { kind: "bulletin", feedId: news },
          ...Array.from({ length: 10 }, () => slot),
          { kind: "item", itemId: ident, start: { kind: "fixed", offsetMs: 30 * MINUTE } },
          ...Array.from({ length: 12 }, () => slot),
        ],
      }),
    );
    const template = made(
      await atMain("POST", "/day-templates", { name: "Every day", hours: Array.from({ length: 24 }, () => clock) }),
    );
    expect((await atMain("PUT", "/week", { days: Array.from({ length: 7 }, () => template) })).status).toBe(200);
    expect((await atMain("PUT", "/rules", NO_RULES)).status).toBe(200);
    expect((await atMain("POST", "/schedule/generate", { from: day, days: 2 })).status).toBe(200);
    const planned = await atMain("GET", `/schedule?from=${day}&days=2`);
    expect(planned.status).toBe(200);
    const { hours } = Schedule.parse(planned.body);
    plans = [0, 1, 2, 3].map(
      (index) => hours.find((hour) => Date.parse(hour.startsAt) === H + index * HOUR_MS)?.entries ?? [],
    );
    const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
      cookie: org.owner.cookie,
      bytes: new TextEncoder().encode("audio news of the night"),
    });
    expect(sent.status).toBe(201);
    edition = z.object({ edition: Id }).parse(sent.body).edition.id;

    // The night is over: five past two (or three, when the clocks went forward) the next morning.
    api.advance(H + 3 * HOUR_MS + 5 * MINUTE - api.now().getTime());

    /** Makes a box at the main station, with a machine behind it, and signs in as it. */
    const newBox = async (name: string) => {
      const reply = await atMain("POST", "/boxes", { name });
      expect(reply.status).toBe(201);
      const { box, code } = Made.parse(reply.body);
      const key = newBoxKey();
      const enrolled = await api.box("POST", "/enrol", {
        body: { code, publicKey: key.publicKey, agentVersion: AGENT },
      });
      expect(enrolled.status).toBe(200);
      const { nonce } = Challenge.parse(
        await (await api.box("POST", "/challenge", { body: { boxId: box.id } })).json(),
      );
      const token = await api.box("POST", "/token", {
        body: { boxId: box.id, nonce, signature: key.sign(box.id, nonce), agentVersion: AGENT },
      });
      expect(token.status).toBe(200);
      return { id: box.id, token: TokenReply.parse(await token.json()).token };
    };
    rack = await newBox("Rack");
    const spare = await newBox("Spare");

    const [first = [], second = [], third = [], fourth = []] = plans;
    // The hour before midnight goes as planned until the power goes: the song on air then is never logged.
    const evening = asPlanned(H, first).filter((told) => Date.parse(told.at) < H + 47 * MINUTE);
    off = endOf(evening.at(-1));
    // Half past ten minutes into the next day the box is back: the emergency list, until the plan has a song to start.
    back = H + HOUR_MS + 10 * MINUTE + 30 * SECOND;
    const night = asPlanned(H + HOUR_MS, second).filter((told) => Date.parse(told.at) >= back);
    const rejoined = Date.parse(night[0]?.at ?? "");
    const filler = clip(back, null, oldie, rejoined - back, { part: "filler", ending: "trimmed" });

    // The hour after: old news, a song whose file breaks after forty seconds, an ident twenty seconds late.
    const H2 = H + 2 * HOUR_MS;
    const late: Told[] = [];
    let clock2 = H2;
    const add = (entry: Planned | undefined, playedMs: number, over: Partial<Told> = {}): void => {
      if (entry === undefined) return;
      late.push(clip(clock2, entry, entry.itemId ?? "", playedMs, over));
      clock2 += playedMs;
    };
    add(third[0], 5 * SECOND);
    late.push(...bulletin(clock2, need(third[1]), "stale_bulletin"));
    clock2 += 3 * MINUTE + 5 * SECOND;
    add(third[2], SONG);
    add(third[3], 40 * SECOND, { ending: "failed" });
    for (const entry of third.slice(4, 11)) add(entry, SONG);
    add(third[11], H2 + 30 * MINUTE + 20 * SECOND - clock2, { ending: "trimmed" });
    add(third[12], 5 * SECOND);
    for (const entry of third.slice(13)) {
      const left = H2 + HOUR_MS - clock2;
      if (left > 0) add(entry, Math.min(SONG, left), { ending: left < SONG ? "trimmed" : "complete" });
    }

    // The hour after that has only begun: the time signal, and a jingle where the news should be.
    const H3 = H + 3 * HOUR_MS;
    const begun = [
      clip(H3, fourth[0] ?? null, timeSignal, 5 * SECOND),
      clip(H3 + 5 * SECOND, fourth[1] ?? null, noNews, 10 * SECOND, { part: "fallback" }),
    ];
    await tell(rack, [...evening, filler, ...night, ...late, ...begun]);

    // A box that stands by says what it would have played while the other was off: not the station's history.
    await tell(spare, [clip(off + MINUTE, null, oldie, 3 * MINUTE, { part: "filler" })]);
    // And what an importer brought for the same minutes says nothing of how Tinbox played.
    await api.t.admin(
      `insert into play (id, org_id, station_id, item_id, started_at, ended_at, source, source_ref)
       values ($1, $2, $3, $4, $5, $6, 'caliope', $1)`,
      [newId("play"), org.orgId, main, oldie, iso(off + 5 * MINUTE), iso(off + 8 * MINUTE)],
    );
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("the scene is the night these tests tell of", () => {
    const kinds = [
      "item" as const,
      "bulletin" as const,
      ...Array.from({ length: 10 }, () => "item" as const),
      // The ident, and the twelve songs after it.
      ...Array.from({ length: 13 }, () => "item" as const),
    ];
    for (const plan of plans) {
      expect(plan.map((one) => one.kind)).toEqual(kinds);
      // The last song would start after the hour has ended: it stands in reserve.
      expect(plan.flatMap((one, index) => (one.reserve ? [index] : []))).toEqual([24]);
      expect(plan[0]?.itemId).toBe(timeSignal);
      expect(plan[12]).toMatchObject({ itemId: ident, offsetMs: 30 * MINUTE });
      expect(plan[2]?.durationMs).toBe(SONG);
    }
    expect(off).toBe(H + 30 * MINUTE + 5 * SECOND + 6 * SONG);
    expect(back).toBeGreaterThan(H + HOUR_MS);
  });

  test("two days: the gap across midnight, the emergency list, the bulletins, the starts and the file that broke", async () => {
    const told = await read(`?from=${day}&days=2`);
    const [, , third = [], fourth = []] = plans;
    const midnight = H + HOUR_MS;
    const H2 = H + 2 * HOUR_MS;
    const H3 = H + 3 * HOUR_MS;
    const rejoined = midnight + 5 * SECOND + 3 * MINUTE + 5 * SECOND + 3 * SONG;
    const logEnd = H3 + 15 * SECOND;
    expect(told).toMatchObject({
      from: day,
      days: 2,
      to: nextDay,
      timeZone: ZONE,
      now: iso(H3 + 5 * MINUTE),
      startsAt: iso(hoursOfDay(day, ZONE)[0]?.startsAt ?? 0),
      endsAt: iso((hoursOfDay(nextDay, ZONE).at(-1)?.startsAt ?? 0) + HOUR_MS),
      // The log starts with the box's first play: the hours of the day before that are not judged.
      log: { from: iso(H), to: iso(logEnd) },
      covered: { from: iso(H), to: iso(logEnd) },
      more: false,
    });
    expect(told.byDay.map((one) => [one.day, one.startsAt, one.endsAt])).toEqual([
      [day, told.startsAt, iso(midnight)],
      [nextDay, iso(midnight), told.endsAt],
    ]);
    const { day: _first, startsAt: _from, endsAt: _to, ...evening } = need(told.byDay[0]);
    expect(evening).toEqual({
      ...NOTHING,
      coveredMs: HOUR_MS,
      // The gap counts on the day it began, with the minutes of it before midnight.
      gaps: 1,
      gapMs: midnight - off,
      bulletins: 1,
      // The time signal and the ident of the hour, both on the frame.
      starts: 2,
    });
    const { day: _second, startsAt: _from2, endsAt: _to2, ...morning } = need(told.byDay[1]);
    expect(morning).toEqual({
      ...NOTHING,
      coveredMs: 2 * HOUR_MS + 15 * SECOND,
      gapMs: back - midnight,
      emergencies: 1,
      emergencyMs: rejoined - back,
      stale: 1,
      fallbacks: 1,
      missing: 1,
      // Two hours are judged, the third has only begun.
      starts: 4,
      late: 1,
      notStarted: 1,
      broken: 1,
    });
    expect(told.totals).toEqual({
      ...NOTHING,
      coveredMs: 3 * HOUR_MS + 15 * SECOND,
      gaps: 1,
      gapMs: back - off,
      emergencies: 1,
      emergencyMs: rejoined - back,
      bulletins: 1,
      stale: 1,
      fallbacks: 1,
      missing: 1,
      starts: 6,
      late: 1,
      notStarted: 1,
      broken: 1,
    });

    expect(told.gaps).toEqual([{ from: iso(off), to: iso(back) }]);
    expect(told.emergencies).toEqual([{ from: iso(back), to: iso(rejoined), clips: 1 }]);
    const ofNews = { feedId: news, feed: "News", content: "news" as const };
    expect(told.bulletins).toEqual([
      { at: iso(midnight + 5 * SECOND), what: "missing", ...ofNews, instead: null },
      { at: iso(H2 + 10 * SECOND), what: "stale", ...ofNews, instead: null },
      { at: iso(H3 + 5 * SECOND), what: "fallback", ...ofNews, instead: { itemId: noNews, title: "No news tonight" } },
    ]);
    const jingle = { kind: "item" as const, content: "jingle" as const, start: "fixed" as const };
    expect(told.starts).toEqual([
      // The box was off at midnight, and the first song it played of the plan came twelve minutes in.
      { ...jingle, title: "Time signal", itemId: timeSignal, plannedAt: iso(midnight), startedAt: null, lateMs: null },
      {
        ...jingle,
        title: "Station ident",
        itemId: ident,
        plannedAt: iso(H2 + 30 * MINUTE),
        startedAt: iso(H2 + 30 * MINUTE + 20 * SECOND),
        lateMs: 20 * SECOND,
      },
    ]);
    const brokenSong = third[3]?.itemId ?? "";
    expect(told.broken).toEqual([
      {
        kind: "item",
        content: "song",
        title: `Song ${String(songs.indexOf(brokenSong))}`,
        itemId: brokenSong,
        at: iso(H2 + 5 * SECOND + 3 * MINUTE + 5 * SECOND + SONG),
        playedMs: 40 * SECOND,
      },
    ]);
    // The hour that has only begun is in the plan the report reads: its fallback is named by its feed.
    expect(fourth[1]?.kind).toBe("bulletin");
  });

  test("a day alone has the gap that runs in from the day before, for the time that lies in it", async () => {
    const told = await read(`?from=${nextDay}&days=1`);
    expect(told.gaps).toEqual([{ from: iso(off), to: iso(back) }]);
    expect(told.byDay).toHaveLength(1);
    expect(told.totals).toMatchObject({ gaps: 1, gapMs: back - (H + HOUR_MS), starts: 4, bulletins: 0, stale: 1 });
    expect(told.covered).toEqual({ from: iso(H + HOUR_MS), to: iso(H + 3 * HOUR_MS + 15 * SECOND) });
    // The evening before, alone: its gap runs on to where the box came back.
    const before = await read(`?from=${day}&days=1`);
    expect(before.gaps).toEqual([{ from: iso(off), to: iso(back) }]);
    expect(before.totals).toMatchObject({ gaps: 1, gapMs: H + HOUR_MS - off, starts: 2, bulletins: 1, stale: 0 });
    expect(before.bulletins).toEqual([]);
  });

  test("without dates the report is of the week that ends today, and days before the box's first play are empty", async () => {
    const told = await read();
    expect(told).toMatchObject({ from: addDays(nextDay, -6), days: 7, to: nextDay });
    expect(told.byDay.map((one) => one.day)).toEqual(
      Array.from({ length: 7 }, (_, index) => addDays(nextDay, index - 6)),
    );
    for (const one of told.byDay.slice(0, 5)) expect(one).toMatchObject(NOTHING);
    expect(told.totals).toEqual((await read(`?from=${day}&days=2`)).totals);
    // Days the log has not reached are not judged either.
    const ahead = await read(`?from=${addDays(nextDay, 1)}&days=${String(QUALITY_DAYS)}`);
    expect(ahead).toMatchObject({ covered: null, totals: NOTHING, gaps: [], starts: [], bulletins: [] });
    expect(ahead.log).not.toBeNull();
  });

  test("a report that would look at too many plays stops where it stopped looking, and says so", async () => {
    const station = { id: main, timezone: ZONE };
    const told = await api.t.db.withOrg(org.orgId, (tx) =>
      qualityReport(tx, org.orgId, station, day, 2, api.now(), 12),
    );
    // Twelve plays in, the thirteenth is where it stops: before the hour's end, so nothing of the plan is judged.
    const thirteenth = H + 5 * SECOND + 3 * MINUTE + 5 * SECOND + 9 * SONG;
    expect(told.more).toBe(true);
    expect(told.covered).toEqual({ from: iso(H), to: iso(thirteenth) });
    expect(told.totals).toMatchObject({ gaps: 0, starts: 0, missing: 0, bulletins: 1 });
  });

  test("a station without a box has nothing to judge", async () => {
    const told = await read(`?from=${day}&days=2`, elsewhere, bare);
    expect(told).toMatchObject({
      log: null,
      covered: null,
      totals: NOTHING,
      gaps: [],
      emergencies: [],
      bulletins: [],
      starts: [],
      broken: [],
      more: false,
    });
    expect(told.byDay).toHaveLength(2);
  });

  test("it is the station's own, for who may see the station", async () => {
    const path = `/api/orgs/${org.orgId}/stations/${main}/log/quality`;
    expect((await api.call("GET", path, { cookie: elsewhere.cookie })).status).toBe(404);
    expect((await api.call("GET", path, { cookie: stranger.cookie })).status).toBe(404);
    expect((await api.call("GET", path)).status).toBe(401);
    expect((await api.call("GET", path, { cookie: org.owner.cookie })).status).toBe(200);
  });

  test("what is no date or no number of days is refused", async () => {
    const queries = [
      "?from=2026-02-30",
      "?from=yesterday",
      "?days=0",
      `?days=${String(QUALITY_DAYS + 1)}`,
      "?days=1.5",
      "?days=week",
      `?from=${day}&to=${nextDay}`,
    ];
    for (const query of queries) {
      const reply = await api.call("GET", `/api/orgs/${org.orgId}/stations/${main}/log/quality${query}`, {
        cookie: viewer.cookie,
      });
      expect([query, reply.status]).toEqual([query, 400]);
    }
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
