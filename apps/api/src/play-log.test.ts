import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AirEnding, AirPart, Challenge, TokenReply } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { PLAY_ENDINGS, PLAY_PARTS } from "@tinbox/db/schema";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { MAX_DAY_PLAYS } from "./services/play-log.ts";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Made = z.object({ box: Id, code: z.string() });
const Play = z.strictObject({
  id: z.string(),
  startedAt: z.string(),
  playedMs: z.number().nullable(),
  kind: z.enum(["item", "bulletin"]),
  content: z.enum(["song", "jingle", "spot", "promo", "news", "weather", "other"]).nullable(),
  itemId: z.string().nullable(),
  title: z.string().nullable(),
  artists: z.array(z.string()),
  part: z.enum(PLAY_PARTS).nullable(),
  ending: z.enum(PLAY_ENDINGS).nullable(),
  source: z.string(),
});
const Log = z.strictObject({
  day: z.string(),
  timeZone: z.string(),
  now: z.string(),
  hours: z.array(z.strictObject({ startsAt: z.string(), hour: z.number() })),
  endsAt: z.string(),
  first: z.string().nullable(),
  newest: z.string().nullable(),
  plays: z.array(Play),
  more: z.boolean(),
});

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const AGENT = "2027.1.0";
const OUTBOX = "0a1b2c3d4e5f6071";

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};

/** What the reply says of a play, without what differs from run to run. */
const said = (play: z.output<typeof Play>) => {
  const { id: _id, ...rest } = play;
  return rest;
};

/**
 * A morning at a station as its box reported it, a song that Caliope played years of before,
 * and the people who may and may not read what aired.
 */
describe("a station's play log", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let bare: string;
  let viewer: Person;
  let elsewhere: Person;
  let stranger: Person;
  let today: string;
  /** The day looked at: the station's yesterday, so that all of it is over. */
  let day: string;
  /** Nine in the morning of that day, at the station. */
  let nine: number;
  let boats: string;
  let kites: string;
  let intro: string;
  let spot: string;
  let seq = 0;

  const at = (ms: number): string => new Date(nine + ms).toISOString();
  const read = async (query = "", person: Person = viewer, station: string = main) => {
    const reply = await api.call("GET", `/api/orgs/${org.orgId}/stations/${station}/log${query}`, {
      cookie: person.cookie,
    });
    expect(reply.status).toBe(200);
    return Log.parse(reply.body);
  };

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("shore");
    stranger = (await api.newOrg("cliff")).owner;
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    bare = await station("bare");
    viewer = await api.newMember(org, "viewer@shore.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@shore.test", [{ stationId: bare, role: "admin" }]);
    today = wallTime(api.now().getTime(), ZONE).day;
    // The day before it when the clocks changed yesterday: this story counts on a day of 24 hours.
    const yesterday = addDays(today, -1);
    day = hoursOfDay(yesterday, ZONE).length === 24 ? yesterday : addDays(yesterday, -1);
    nine = hoursOfDay(day, ZONE).find((hour) => hour.hour === 9)?.startsAt ?? 0;

    const item = async (body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library/items`, { cookie: org.owner.cookie, body }));
    boats = await item({ kind: "song", title: "Paper Boats", artists: ["Juno Hale", "The Low Tides"] });
    kites = await item({ kind: "song", title: "Glass Kites", artists: ["Mara Quist"] });
    intro = await item({ kind: "jingle", title: "News intro" });
    spot = await item({ kind: "spot", title: "Bakery spring", code: "CP1" });
    const atMain = (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: org.owner.cookie, body });
    const news = made(await atMain("POST", "/feeds", { name: "News", kind: "news", expectedMs: 3 * MINUTE }));
    const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
      cookie: org.owner.cookie,
      bytes: new TextEncoder().encode("audio news of nine"),
    });
    expect(sent.status).toBe(201);
    const edition = z.object({ edition: Id }).parse(sent.body).edition.id;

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
    const tell = async (box: { id: string; token: string }, entries: readonly object[]): Promise<void> => {
      const numbered = entries.map((told) => {
        seq += 1;
        return { ...told, seq };
      });
      const reply = await api.box("POST", "/outbox", {
        token: box.token,
        body: { boxId: box.id, outboxId: OUTBOX, sentAt: api.now().toISOString(), entries: numbered },
      });
      expect(reply.status).toBe(200);
    };
    const aired = (ms: number, itemId: string, playedMs: number, over: Record<string, unknown> = {}) => ({
      kind: "as_run",
      at: at(ms),
      entryId: "sen_planned",
      part: "clip",
      itemId,
      editionId: null,
      playedMs,
      ending: "complete",
      ...over,
    });

    const rack = await newBox("Rack");
    const spare = await newBox("Spare");
    await tell(rack, [
      aired(-5 * SECOND, intro, 5 * SECOND, { part: "intro" }),
      aired(0, edition, 185 * SECOND, { part: "bulletin", editionId: edition }),
      aired(185 * SECOND, spot, 20 * SECOND),
      aired(205 * SECOND, boats, 200 * SECOND),
      // The next start cut it, and then the box had nothing planned: a song of the emergency list.
      aired(405 * SECOND, kites, 95 * SECOND, { ending: "trimmed" }),
      aired(500 * SECOND, boats, 1200, { entryId: null, part: "filler", ending: "failed" }),
      // The last song of the day runs into the next one, where another starts at ten past midnight.
      aired(15 * HOUR - 30 * SECOND, kites, 40 * SECOND),
      aired(15 * HOUR + 10 * SECOND, boats, 200 * SECOND),
    ]);
    // A box that stands by says what it would have played: that is not the station's history.
    await tell(spare, [aired(HOUR, kites, 180 * SECOND)]);

    // What an importer brought from the years before: no part, no ending, and one without an end.
    const brought = (id: string, stationId: string, itemId: string, startedAt: string, endedAt: string | null) =>
      api.t.admin(
        `insert into play (id, org_id, station_id, item_id, started_at, ended_at, source, source_ref)
         values ($1, $2, $3, $4, $5, $6, 'caliope', $1)`,
        [id, org.orgId, stationId, itemId, startedAt, endedAt],
      );
    await brought(newId("play"), main, kites, at(-2 * HOUR), null);
    await brought(newId("play"), main, boats, at(-2 * HOUR - 4 * MINUTE), at(-2 * HOUR - 30 * SECOND));
    await brought(newId("play"), main, boats, new Date(nine - 900 * 24 * HOUR).toISOString(), null);
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("a day is what went on air on it, in order, by its name", async () => {
    const log = await read(`?day=${day}`);
    const song = { kind: "item", source: "box", part: "clip", ending: "complete" } as const;
    expect(log.plays.map(said)).toEqual([
      {
        startedAt: at(-2 * HOUR - 4 * MINUTE),
        playedMs: 210 * SECOND,
        kind: "item",
        content: "song",
        itemId: boats,
        title: "Paper Boats",
        artists: ["Juno Hale", "The Low Tides"],
        part: null,
        ending: null,
        source: "caliope",
      },
      {
        startedAt: at(-2 * HOUR),
        playedMs: null,
        kind: "item",
        content: "song",
        itemId: kites,
        title: "Glass Kites",
        artists: ["Mara Quist"],
        part: null,
        ending: null,
        source: "caliope",
      },
      {
        ...song,
        startedAt: at(-5 * SECOND),
        playedMs: 5 * SECOND,
        content: "jingle",
        itemId: intro,
        title: "News intro",
        artists: [],
        part: "intro",
      },
      {
        startedAt: at(0),
        playedMs: 185 * SECOND,
        kind: "bulletin",
        content: "news",
        itemId: null,
        title: "News",
        artists: [],
        part: "bulletin",
        ending: "complete",
        source: "box",
      },
      {
        ...song,
        startedAt: at(185 * SECOND),
        playedMs: 20 * SECOND,
        content: "spot",
        itemId: spot,
        title: "Bakery spring",
        artists: [],
      },
      {
        ...song,
        startedAt: at(205 * SECOND),
        playedMs: 200 * SECOND,
        content: "song",
        itemId: boats,
        title: "Paper Boats",
        artists: ["Juno Hale", "The Low Tides"],
      },
      {
        ...song,
        startedAt: at(405 * SECOND),
        playedMs: 95 * SECOND,
        content: "song",
        itemId: kites,
        title: "Glass Kites",
        artists: ["Mara Quist"],
        ending: "trimmed",
      },
      {
        ...song,
        startedAt: at(500 * SECOND),
        playedMs: 1200,
        content: "song",
        itemId: boats,
        title: "Paper Boats",
        artists: ["Juno Hale", "The Low Tides"],
        part: "filler",
        ending: "failed",
      },
      {
        ...song,
        startedAt: at(15 * HOUR - 30 * SECOND),
        playedMs: 40 * SECOND,
        content: "song",
        itemId: kites,
        title: "Glass Kites",
        artists: ["Mara Quist"],
      },
    ]);
    expect(log.more).toBe(false);
  });

  test("a day runs by the station's clock, and says how far the whole log reaches", async () => {
    const log = await read(`?day=${day}`);
    expect(log).toMatchObject({ day, timeZone: ZONE, now: api.now().toISOString() });
    expect(log.hours.map((hour) => hour.hour)).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    expect(log.hours[9]?.startsAt).toBe(at(0));
    expect(log.endsAt).toBe(at(15 * HOUR));
    expect(log.first).toBe(new Date(nine - 900 * 24 * HOUR).toISOString());
    expect(log.newest).toBe(at(15 * HOUR + 10 * SECOND));
    // A play belongs to the day it started on: the one of ten past midnight is the next day's.
    const next = await read(`?day=${addDays(day, 1)}`);
    expect(next.plays.map((play) => [play.startedAt, play.title])).toEqual([
      [at(15 * HOUR + 10 * SECOND), "Paper Boats"],
    ]);
    expect(next.hours[0]?.startsAt).toBe(log.endsAt);
    // The day before the first play has nothing, and still says where the log starts.
    const before = await read(`?day=${addDays(day, -1)}`);
    expect(before.plays).toEqual([]);
    expect(before.first).toBe(log.first);
  });

  test("without a day it is the station's today", async () => {
    const log = await read();
    expect(log.day).toBe(today);
    expect(log).toEqual(await read(`?day=${today}`));
  });

  test("a day on which the clocks change has 23 or 25 hours", async () => {
    const spring = await read("?day=2027-03-28");
    expect(spring.hours.map((hour) => hour.hour)).toEqual([0, 1, ...Array.from({ length: 21 }, (_, n) => n + 3)]);
    const autumn = await read("?day=2026-10-25");
    expect(autumn.hours.length).toBe(25);
    expect(autumn.hours.slice(0, 5).map((hour) => hour.hour)).toEqual([0, 1, 2, 2, 3]);
    expect(Date.parse(autumn.endsAt) - Date.parse(autumn.hours[0]?.startsAt ?? "")).toBe(25 * HOUR);
  });

  test("an item goes by the name it has now, also when it is put away", async () => {
    const changed = await api.call("PATCH", `/api/orgs/${org.orgId}/library/items/${spot}`, {
      cookie: org.owner.cookie,
      body: { title: "Bakery summer", archived: true },
    });
    expect(changed.status).toBe(200);
    const log = await read(`?day=${day}`);
    expect(log.plays.find((play) => play.itemId === spot)).toMatchObject({ title: "Bakery summer", content: "spot" });
  });

  test("a day with more plays than one answer holds says so", async () => {
    const far = "2025-06-10";
    const start = hoursOfDay(far, ZONE)[0]?.startsAt ?? 0;
    await api.t.admin(
      `insert into play (id, org_id, station_id, item_id, started_at, source, source_ref)
       select 'ply_many_' || n, $1, $2, $3, $4::timestamptz + n * interval '10 seconds', 'caliope', 'many-' || n
         from generate_series(0, $5::int) n`,
      [org.orgId, main, kites, new Date(start).toISOString(), MAX_DAY_PLAYS],
    );
    const log = await read(`?day=${far}`);
    expect(log.plays.length).toBe(MAX_DAY_PLAYS);
    expect(log.more).toBe(true);
    expect(log.plays[0]?.startedAt).toBe(new Date(start).toISOString());
    expect(log.plays.at(-1)?.startedAt).toBe(new Date(start + (MAX_DAY_PLAYS - 1) * 10 * SECOND).toISOString());
  });

  test("it is the station's own, for who may see the station", async () => {
    // Another station of the organisation has aired nothing.
    const other = await read(`?day=${day}`, elsewhere, bare);
    expect(other).toMatchObject({ plays: [], first: null, newest: null, more: false });
    const path = `/api/orgs/${org.orgId}/stations/${main}/log?day=${day}`;
    expect((await api.call("GET", path, { cookie: elsewhere.cookie })).status).toBe(404);
    expect((await api.call("GET", path, { cookie: stranger.cookie })).status).toBe(404);
    expect((await api.call("GET", path)).status).toBe(401);
    expect((await api.call("GET", path, { cookie: org.owner.cookie })).status).toBe(200);
  });

  test("what is no date is refused", async () => {
    for (const query of ["?day=2026-02-30", "?day=yesterday", "?day=", "?from=2026-12-01", `?day=${day}&hour=9`]) {
      const reply = await api.call("GET", `/api/orgs/${org.orgId}/stations/${main}/log${query}`, {
        cookie: viewer.cookie,
      });
      expect(reply.status).toBe(400);
    }
  });

  test("the parts and endings a play may have are the contract's", () => {
    expect([...PLAY_PARTS]).toEqual(AirPart.options);
    expect([...PLAY_ENDINGS]).toEqual(AirEnding.options);
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
