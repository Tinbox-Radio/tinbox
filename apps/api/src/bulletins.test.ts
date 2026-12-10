import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const SIGNAL_MS = 5 * SECOND;
const PASSWORD = "zeewind-7";
const WEATHER_URL = "https://media.example.org/weer/latest.mp3";

const Id = z.object({ id: z.string() });
const Feed = z.object({
  id: z.string(),
  name: z.string(),
  source: z.record(z.string(), z.unknown()),
  hasPassword: z.boolean(),
  checkEveryMin: z.number(),
  freshRule: z.string(),
  maxAgeMin: z.number().nullable(),
  leadMin: z.number(),
  fallback: z.string(),
  fallbackItemId: z.string().nullable(),
});
const Edition = z.object({
  id: z.string(),
  receivedAt: z.string(),
  origin: z.enum(["fetch", "upload"]),
  fileName: z.string().nullable(),
  uploadedBy: z.object({ userId: z.string(), name: z.string().nullable() }).nullable(),
  sourceModifiedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  bytes: z.number(),
  faults: z.array(z.string()),
});
const Sent = z.object({ added: z.boolean(), edition: Edition });
const Airing = z.object({
  airsAt: z.string(),
  deadline: z.string(),
  state: z.string(),
  plays: z.string(),
  editionId: z.string().nullable(),
});
const FeedStatus = z.object({
  feedId: z.string(),
  name: z.string(),
  sourceKind: z.string(),
  edition: Edition.nullable(),
  check: z
    .object({
      at: z.string(),
      outcome: z.string(),
      error: z.string().nullable(),
      failuresInRow: z.number(),
      failingSince: z.string().nullable(),
      nextAt: z.string().nullable(),
    })
    .nullable(),
  next: Airing.nullable(),
  airings: z.array(Airing),
  alerts: z.array(z.record(z.string(), z.unknown())),
});
const Status = z.object({ from: z.string(), days: z.number(), now: z.string(), feeds: z.array(FeedStatus) });
const Checked = z.object({ outcome: z.string(), error: z.string().nullable(), edition: Edition.nullable() });

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

/** A file the pretend analyser takes for audio; another text is another file. */
const audio = (text: string): Uint8Array => new TextEncoder().encode(`audio ${text}`);
const iso = (at: number): string => new Date(at).toISOString();
const everyHour = <T>(value: T): T[] => Array.from({ length: 24 }, () => value);

describe("a station's bulletins", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let programmer: Person;
  let editor: Person;
  let viewer: Person;
  let elsewhere: Person;
  let noNews: string;
  let news: string;
  let weather: string;
  let weatherMade: Reply;
  /** The day the tests play on, and the instant its hour 10 starts. */
  let day: string;
  let ten: number;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });

  /** Sends a file in as a feed's bulletin. */
  const sendIn = (person: Person, feedId: string, bytes: Uint8Array, name?: string, station = main) =>
    api.call("PUT", `/api/orgs/${org.orgId}/stations/${station}/bulletins/${feedId}/edition`, {
      cookie: person.cookie,
      bytes,
      headers: name === undefined ? undefined : { "x-file-name": name },
    });

  const archive = (feedId: string, archived: boolean) =>
    at(main, programmer).send("PATCH", `/feeds/${feedId}`, { archived });

  const checkNow = (person: Person, feedId: string) => at(main, person).send("POST", `/bulletins/${feedId}/check`);

  /** How the station's feeds stand, by name. */
  const statusOf = async (person: Person, query = `?from=${day}`) => {
    const reply = await at(main, person).get(`/bulletins${query}`);
    if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
    const status = Status.parse(reply.body);
    const feed = (name: string) => {
      const found = status.feeds.find((entry) => entry.name === name);
      if (!found) throw new Error(`no feed ${name}`);
      return found;
    };
    return { status, feed };
  };

  const feedOf = async (person: Person, feedId: string) => {
    const listed = z.array(Feed).parse((await at(main, person).get("/feeds")).body);
    const found = listed.find((feed) => feed.id === feedId);
    if (!found) throw new Error(`no feed ${feedId}`);
    return found;
  };

  const moveTo = (instant: number): void => api.advance(instant - api.now().getTime());
  const count = async (sql: string, params: unknown[] = []): Promise<unknown> => {
    const [row] = await api.t.admin(sql, params);
    return row?.["n"];
  };

  beforeAll(async () => {
    api = await createTestApp();
    // Tomorrow at 10:10 in the station's time, so every test knows what the clock shows.
    day = addDays(wallTime(api.now().getTime(), ZONE).day, 1);
    ten = hoursOfDay(day, ZONE).find((hour) => hour.hour === 10)?.startsAt ?? Number.NaN;
    moveTo(ten + 10 * MINUTE);

    org = await api.newOrg("pier");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    second = await station("second");
    programmer = await api.newMember(org, "programmer@pier.test", [{ stationId: main, role: "programmer" }]);
    editor = await api.newMember(org, "editor@pier.test", [{ stationId: main, role: "bulletin_editor" }]);
    viewer = await api.newMember(org, "viewer@pier.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@pier.test", [{ stationId: second, role: "programmer" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const timeSignal = await library("/items", { kind: "jingle", title: "Time signal", cues: { outMs: SIGNAL_MS } });
    noNews = await library("/items", { kind: "jingle", title: "The news follows later" });

    // The news is sent in by people, and is good for an hour. The weather is read from a web
    // address behind a name and password, and is good for the day.
    news = made(
      await at(main, programmer).send("POST", "/feeds", {
        name: "Nieuws",
        kind: "news",
        expectedMs: 3 * MINUTE,
        freshRule: "max_age",
        maxAgeMin: 60,
        leadMin: 15,
        fallback: "item",
        fallbackItemId: noNews,
      }),
    );
    weatherMade = await at(main, programmer).send("POST", "/feeds", {
      name: "Weer",
      kind: "weather",
      expectedMs: 45 * SECOND,
      source: { kind: "http", url: WEATHER_URL, username: "radio" },
      password: PASSWORD,
      checkEveryMin: 10,
      freshRule: "same_day",
      leadMin: 5,
      fallback: "stale",
    });
    weather = made(weatherMade);

    const clock = made(
      await at(main, programmer).send("POST", "/clocks", {
        name: "Every hour",
        elements: [
          { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
          { kind: "bulletin", feedId: news },
          { kind: "bulletin", feedId: weather, start: { kind: "fixed", offsetMs: 30 * MINUTE } },
        ],
      }),
    );
    const template = made(
      await at(main, programmer).send("POST", "/day-templates", { name: "Every day", hours: everyHour(clock) }),
    );
    const week = await at(main, programmer).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("how a feed gets its bulletin", () => {
    test("a feed keeps its source and its rules, and never gives its password back", async () => {
      expect(Feed.parse(weatherMade.body)).toMatchObject({
        source: { kind: "http", url: WEATHER_URL, username: "radio" },
        hasPassword: true,
        checkEveryMin: 10,
        freshRule: "same_day",
        maxAgeMin: null,
        leadMin: 5,
        fallback: "stale",
        fallbackItemId: null,
      });
      expect(await feedOf(programmer, news)).toMatchObject({
        source: { kind: "upload" },
        hasPassword: false,
        freshRule: "max_age",
        maxAgeMin: 60,
        leadMin: 15,
        fallback: "item",
        fallbackItemId: noNews,
      });
      expect(JSON.stringify(weatherMade.body)).not.toContain(PASSWORD);
      expect(JSON.stringify((await at(main, programmer).get("/feeds")).body)).not.toContain(PASSWORD);

      // The database holds it sealed, and the audit trail does not hold it at all.
      const [row] = await api.t.admin("select source_secret, source::text as source from feed where id = $1", [
        weather,
      ]);
      expect(String(row?.["source_secret"])).toStartWith("v1.");
      expect(JSON.stringify(row)).not.toContain(PASSWORD);
      expect(await count("select count(*)::int as n from audit_log where after::text like $1", [`%${PASSWORD}%`])).toBe(
        0,
      );
    });

    test("only who sets the programming up sees where a source is read from", async () => {
      expect((await feedOf(programmer, weather)).source).toEqual({ kind: "http", url: WEATHER_URL, username: "radio" });
      expect((await feedOf(viewer, weather)).source).toEqual({ kind: "http" });
      expect((await feedOf(editor, weather)).source).toEqual({ kind: "http" });
      expect(JSON.stringify((await at(main, viewer).get("/bulletins")).body)).not.toContain("example.org");
    });

    test("a source and rules that cannot be right are refused", async () => {
      const base = { name: "Wrong", kind: "other", expectedMs: MINUTE };
      const wrong = [
        { freshRule: "max_age" },
        { freshRule: "any", maxAgeMin: 30 },
        { freshRule: "max_age", maxAgeMin: 0 },
        { fallback: "item" },
        { fallback: "skip", fallbackItemId: noNews },
        { fallback: "item", fallbackItemId: "itm_00000000000000000000000000" },
        { leadMin: -1 },
        { checkEveryMin: 0 },
        { password: "secret" },
        { source: { kind: "smb", host: "nas" } },
        { source: { kind: "http", url: "ftp://example.org/news.mp3" } },
        { source: { kind: "http", url: "https://name:word@example.org/news.mp3" } },
        { source: { kind: "http", url: "http://example.org/news.mp3", username: "radio" }, password: "secret" },
        { source: { kind: "http", url: "https://example.org/news.mp3" }, password: "secret" },
        { source: { kind: "ftp", host: "ftp server", path: "/news.mp3" } },
        { source: { kind: "ftp", host: "ftp.example.org", path: "/news.mp3\r\nDELE /news.mp3" } },
        { source: { kind: "ftp", host: "ftp.example.org", path: "/news.mp3", port: 70000 } },
        { source: { kind: "upload", url: "https://example.org/news.mp3" } },
      ];
      const answers = [];
      for (const body of wrong) {
        answers.push((await at(main, programmer).send("POST", "/feeds", { ...base, ...body })).status);
      }
      expect(answers).toEqual(wrong.map(() => 400));
      expect(await count("select count(*)::int as n from feed where name = 'Wrong'")).toBe(0);
    });

    test("a change keeps what it does not name, and is checked against what stays", async () => {
      const change = (body: unknown) => at(main, programmer).send("PATCH", `/feeds/${news}`, body);
      // Leaving a rule takes its value along.
      expect(await change({ freshRule: "same_day", fallback: "stale" })).toMatchObject({
        status: 200,
        body: { freshRule: "same_day", maxAgeMin: null, fallback: "stale", fallbackItemId: null, leadMin: 15 },
      });
      // Coming back to it needs the value again.
      expect(await change({ freshRule: "max_age" })).toMatchObject({
        status: 400,
        body: { error: { issues: [{ path: "maxAgeMin" }] } },
      });
      expect((await change({ fallback: "item" })).status).toBe(400);
      expect((await change({ password: "secret" })).status).toBe(400);
      expect(
        await change({ freshRule: "max_age", maxAgeMin: 60, fallback: "item", fallbackItemId: noNews }),
      ).toMatchObject({
        status: 200,
        body: { freshRule: "max_age", maxAgeMin: 60, fallback: "item", fallbackItemId: noNews },
      });
      expect((await at(main, viewer).send("PATCH", `/feeds/${news}`, { leadMin: 1 })).status).toBe(403);
      expect((await at(main, editor).send("PATCH", `/feeds/${news}`, { leadMin: 1 })).status).toBe(403);
    });

    test("a password stays with the server and account it was given for", async () => {
      const source = { kind: "ftp", host: "ftp.example.org", path: "/out/news.mp3", username: "pier" };
      const id = made(
        await at(main, programmer).send("POST", "/feeds", {
          name: "Agency",
          kind: "other",
          expectedMs: MINUTE,
          source,
          password: PASSWORD,
        }),
      );
      const change = async (body: unknown): Promise<unknown> => {
        const reply = await at(main, programmer).send("PATCH", `/feeds/${id}`, body);
        if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
        return reply.body;
      };
      expect(await change({ leadMin: 20 })).toMatchObject({
        source: { ...source, port: 21, secure: false },
        hasPassword: true,
      });
      // Another file on the same server: the password still fits.
      expect(await change({ source: { ...source, path: "/out/late.mp3" } })).toMatchObject({ hasPassword: true });
      // Another server would be sent the password of the first: it is dropped instead.
      expect(await change({ source: { ...source, host: "ftp.example.net" } })).toMatchObject({ hasPassword: false });
      expect(await change({ password: PASSWORD })).toMatchObject({ hasPassword: true });
      expect(await change({ source: { ...source, host: "ftp.example.net", username: "other" } })).toMatchObject({
        hasPassword: false,
      });
      expect(await change({ source: { ...source }, password: PASSWORD })).toMatchObject({ hasPassword: true });
      expect(await change({ password: null })).toMatchObject({ hasPassword: false });
      expect(await change({ source: { kind: "upload" } })).toMatchObject({
        source: { kind: "upload" },
        hasPassword: false,
      });
      expect((await at(main, programmer).send("DELETE", `/feeds/${id}`)).status).toBe(204);
    });
  });

  describe("before anything arrived", () => {
    test("every feed says when it airs next and what plays without a bulletin", async () => {
      const { status, feed } = await statusOf(viewer);
      expect(status).toMatchObject({ from: day, days: 1, now: iso(ten + 10 * MINUTE) });
      expect(status.feeds.map((entry) => entry.name)).toEqual(["Nieuws", "Weer"]);

      // The news is on the hour, right after the time signal, and must be in a quarter before.
      expect(feed("Nieuws")).toMatchObject({
        feedId: news,
        sourceKind: "upload",
        edition: null,
        check: null,
        next: {
          airsAt: iso(ten + HOUR),
          deadline: iso(ten + 45 * MINUTE),
          state: "waiting",
          plays: "item",
          editionId: null,
        },
        alerts: [],
      });
      // The weather is at half past; without one, nothing plays.
      expect(feed("Weer")).toMatchObject({
        feedId: weather,
        sourceKind: "http",
        edition: null,
        check: null,
        next: {
          airsAt: iso(ten + 30 * MINUTE),
          deadline: iso(ten + 25 * MINUTE),
          state: "waiting",
          plays: "nothing",
        },
        alerts: [],
      });
    });

    test("the day lists its airings from the hour on air on: an hour that ended without a schedule aired nothing", async () => {
      const { feed } = await statusOf(viewer);
      // Ten past ten, and no hour of today was ever planned. What the clocks would have played
      // before ten never played; the hour on air and the hours to come are read from their clocks.
      const hours = hoursOfDay(day, ZONE).filter((hour) => hour.startsAt >= ten);
      expect(hours.length).toBeLessThan(hoursOfDay(day, ZONE).length);
      const airings = feed("Nieuws").airings;
      expect(airings.map((airing) => airing.airsAt)).toEqual(hours.map((hour) => iso(hour.startsAt)));
      expect(airings[0]).toMatchObject({ airsAt: iso(ten), state: "fallback", plays: "item" });
      expect(airings.slice(1).every((airing) => airing.state === "waiting")).toBe(true);
      expect(feed("Weer").airings.map((airing) => airing.airsAt)).toEqual(
        hours.map((hour) => iso(hour.startsAt + 30 * MINUTE)),
      );
    });

    test("a week of days can be asked for, and no more", async () => {
      const { status, feed } = await statusOf(viewer, `?from=${day}&days=2`);
      expect(status.days).toBe(2);
      expect(feed("Nieuws").airings).toHaveLength(
        hoursOfDay(day, ZONE).filter((hour) => hour.startsAt >= ten).length + hoursOfDay(addDays(day, 1), ZONE).length,
      );
      expect((await at(main, viewer).get("/bulletins?days=8")).status).toBe(400);
      expect((await at(main, viewer).get("/bulletins?from=tomorrow")).status).toBe(400);
      // Without a day it is today, in the station's time.
      expect((await statusOf(viewer, "")).status.from).toBe(day);
    });
  });

  describe("sending a bulletin in", () => {
    let first: string;

    test("past its deadline without a bulletin, a feed is late", async () => {
      moveTo(ten + 50 * MINUTE);
      const { feed } = await statusOf(viewer);
      expect(feed("Nieuws")).toMatchObject({
        next: { airsAt: iso(ten + HOUR), state: "late", plays: "item", editionId: null },
        alerts: [{ kind: "late", airsAt: iso(ten + HOUR), deadline: iso(ten + 45 * MINUTE), plays: "item" }],
      });
      // The weather of half past ten played nothing; the next one has time still.
      expect(feed("Weer")).toMatchObject({ next: { airsAt: iso(ten + 90 * MINUTE), state: "waiting" }, alerts: [] });
    });

    test("a bulletin editor sends the news in, and it is ready to air", async () => {
      const reply = await sendIn(editor, news, audio("news of eleven"), "nieuws%2011u.mp3");
      expect(reply.status).toBe(201);
      const sent = Sent.parse(reply.body);
      expect(sent).toMatchObject({
        added: true,
        edition: {
          receivedAt: iso(ten + 50 * MINUTE),
          origin: "upload",
          fileName: "nieuws 11u.mp3",
          // Who sent it in is told by name, as an alert tells who has seen it.
          uploadedBy: { userId: editor.userId, name: "editor" },
          sourceModifiedAt: null,
          bytes: audio("news of eleven").byteLength,
        },
      });
      expect(sent.edition.durationMs).toBeGreaterThan(0);
      first = sent.edition.id;

      const { feed } = await statusOf(viewer);
      expect(feed("Nieuws")).toMatchObject({
        edition: { id: first },
        next: { airsAt: iso(ten + HOUR), state: "ready", plays: "bulletin", editionId: first },
        alerts: [],
      });
      const [audit] = await api.t.admin(
        "select action, actor_id, entity_id, station_id from audit_log where entity_type = 'feed_edition'",
      );
      expect(audit).toEqual({
        action: "feed_edition.upload",
        actor_id: editor.userId,
        entity_id: first,
        station_id: main,
      });
    });

    test("the same file again is not news", async () => {
      const analysed = api.analysed.length;
      const reply = await sendIn(programmer, news, audio("news of eleven"), "again.mp3");
      expect(reply.status).toBe(200);
      expect(Sent.parse(reply.body)).toMatchObject({
        added: false,
        edition: { id: first, uploadedBy: { userId: editor.userId } },
      });
      // It was not measured again either: the file is known by its hash.
      expect(api.analysed).toHaveLength(analysed);
      expect(await count("select count(*)::int as n from feed_edition where feed_id = $1", [news])).toBe(1);
    });

    test("a file without audio, or with nothing to hear, is refused and not kept", async () => {
      const page = await sendIn(
        editor,
        news,
        new TextEncoder().encode("<html><body>Sign in to download</body></html>"),
      );
      expect(page).toMatchObject({ status: 400, body: { error: { code: "not_a_bulletin" } } });
      const silent = await sendIn(editor, news, new TextEncoder().encode("silence, three minutes of it"));
      expect(silent).toMatchObject({ status: 400, body: { error: { code: "not_a_bulletin" } } });
      const empty = await sendIn(editor, news, new Uint8Array());
      expect(empty).toMatchObject({ status: 400, body: { error: { code: "invalid_request" } } });
      const huge = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
        cookie: editor.cookie,
        bytes: audio("small after all"),
        headers: { "content-length": String(101 * 1024 * 1024) },
      });
      expect(huge).toMatchObject({ status: 400, body: { error: { code: "invalid_request" } } });
      expect(await count("select count(*)::int as n from feed_edition where feed_id = $1", [news])).toBe(1);
      expect(await count("select count(*)::int as n from media_file where org_id = $1", [org.orgId])).toBe(1);
    });

    test("a file's name is kept plain: no folders, no control characters", async () => {
      moveTo(ten + 52 * MINUTE);
      const reply = await sendIn(editor, news, audio("a corrected news of eleven"), "..%2F..%2Fetc%2Fnieuws%0A.mp3");
      expect(reply.status).toBe(201);
      expect(Sent.parse(reply.body).edition.fileName).toBe("nieuws.mp3");
      const unnamed = await sendIn(editor, news, audio("and a third"));
      expect(Sent.parse(unnamed.body).edition.fileName).toBeNull();
    });

    test("only who may edit bulletins sends one in, and only at their own station", async () => {
      expect((await sendIn(viewer, news, audio("from a viewer"))).status).toBe(403);
      // A station where the member has no role is not there for them, and neither is another station's feed.
      expect((await sendIn(elsewhere, news, audio("from elsewhere"))).status).toBe(404);
      expect((await sendIn(elsewhere, news, audio("from elsewhere"), undefined, second)).status).toBe(404);
      expect((await sendIn(editor, "fed_00000000000000000000000000", audio("to nowhere"))).status).toBe(404);
      expect((await sendIn(editor, "nonsense", audio("to nowhere"))).status).toBe(404);
      expect(await count("select count(*)::int as n from feed_edition where feed_id = $1", [news])).toBe(3);
    });

    test("what arrived is listed, the newest first", async () => {
      const reply = await at(main, viewer).get(`/bulletins/${news}/editions`);
      expect(reply.status).toBe(200);
      const editions = z.array(Edition).parse(reply.body);
      expect(editions.map((edition) => edition.fileName)).toEqual([null, "nieuws.mp3", "nieuws 11u.mp3"]);
      expect(editions.at(-1)?.id).toBe(first);
      const one = z.array(Edition).parse((await at(main, viewer).get(`/bulletins/${news}/editions?limit=1`)).body);
      expect(one).toHaveLength(1);
      expect((await at(main, viewer).get(`/bulletins/${news}/editions?limit=0`)).status).toBe(400);
      expect((await at(second, elsewhere).get(`/bulletins/${news}/editions`)).status).toBe(404);
    });

    test("once it aired, the airing shows what was on, and the next one waits for a newer bulletin", async () => {
      const { feed: before } = await statusOf(viewer);
      const onAir = before("Nieuws").edition?.id ?? null;
      expect(onAir).not.toBeNull();
      moveTo(ten + 65 * MINUTE);
      const { feed } = await statusOf(viewer);
      const eleven = feed("Nieuws").airings.find((airing) => airing.airsAt === iso(ten + HOUR));
      expect(eleven).toMatchObject({ state: "fresh", plays: "bulletin", editionId: onAir });
      // Twelve o'clock's news may be an hour old at most: what came in before eleven is too old by then.
      expect(feed("Nieuws")).toMatchObject({
        edition: { id: onAir },
        next: { airsAt: iso(ten + 2 * HOUR), state: "waiting", plays: "item", editionId: onAir },
        alerts: [],
      });
    });
  });

  describe("reading a source", () => {
    let fetched: string;

    test("a source read now brings its file in as the newest bulletin", async () => {
      api.sources.answers.push({
        bytes: audio("weather of the morning"),
        fileName: "latest.mp3",
        modifiedAt: new Date(ten),
      });
      const reply = await checkNow(editor, weather);
      expect(reply.status).toBe(200);
      const checked = Checked.parse(reply.body);
      expect(checked).toMatchObject({
        outcome: "new",
        error: null,
        edition: {
          origin: "fetch",
          fileName: "latest.mp3",
          uploadedBy: null,
          receivedAt: iso(ten + 65 * MINUTE),
          sourceModifiedAt: iso(ten),
        },
      });
      fetched = checked.edition?.id ?? "";
      // The source was asked with the feed's address and its password.
      expect(api.sources.requests.at(-1)).toMatchObject({
        source: { kind: "http", url: WEATHER_URL, username: "radio" },
        password: PASSWORD,
        previous: null,
      });

      const { feed } = await statusOf(viewer);
      expect(feed("Weer")).toMatchObject({
        edition: { id: fetched },
        check: {
          at: iso(ten + 65 * MINUTE),
          outcome: "new",
          error: null,
          failuresInRow: 0,
          failingSince: null,
          nextAt: iso(ten + 75 * MINUTE),
        },
        next: { airsAt: iso(ten + 90 * MINUTE), state: "ready", plays: "bulletin", editionId: fetched },
        alerts: [],
      });
    });

    test("a source is not read twice in a few seconds", async () => {
      const looks = api.sources.requests.length;
      expect(await checkNow(editor, weather)).toMatchObject({ status: 409, body: { error: { code: "too_soon" } } });
      expect(api.sources.requests).toHaveLength(looks);
    });

    test("a source that still has the same file brings nothing new", async () => {
      api.advance(MINUTE);
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, "unchanged");
      expect(Checked.parse((await checkNow(programmer, weather)).body)).toEqual({
        outcome: "unchanged",
        error: null,
        edition: null,
      });
      // The same bytes under another answer of the server are still the same file.
      api.advance(MINUTE);
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, { bytes: audio("weather of the morning") });
      expect(Checked.parse((await checkNow(programmer, weather)).body)).toMatchObject({
        outcome: "unchanged",
        edition: null,
      });
      expect(await count("select count(*)::int as n from feed_edition where feed_id = $1", [weather])).toBe(1);
    });

    test("a source that gives a web page is refused, and says why", async () => {
      api.advance(MINUTE);
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, {
        bytes: new TextEncoder().encode("<html>Sign in</html>"),
      });
      const checked = Checked.parse((await checkNow(programmer, weather)).body);
      expect(checked).toMatchObject({ outcome: "refused", edition: null });
      expect(checked.error).toContain("no audio");
      expect((await statusOf(viewer)).feed("Weer")).toMatchObject({
        edition: { id: fetched },
        check: { outcome: "refused", failuresInRow: 1, failingSince: iso(ten + 68 * MINUTE) },
        alerts: [],
      });
    });

    test("a source that keeps failing raises an alert, and one good look clears it", async () => {
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, {
        fail: "denied",
        message: "The server refused the name or password.",
      });
      for (const _ of [1, 2]) {
        api.advance(MINUTE);
        // One look after the other, as the minutes pass.
        // oxlint-disable-next-line no-await-in-loop
        expect(Checked.parse((await checkNow(programmer, weather)).body)).toMatchObject({
          outcome: "failed",
          error: "The server refused the name or password.",
        });
      }
      const failing = (await statusOf(viewer)).feed("Weer");
      expect(failing).toMatchObject({
        check: { outcome: "failed", failuresInRow: 3, failingSince: iso(ten + 68 * MINUTE) },
        alerts: [
          {
            kind: "source_failing",
            failures: 3,
            since: iso(ten + 68 * MINUTE),
            error: "The server refused the name or password.",
          },
        ],
      });
      // What it has still airs: the weather of this morning is good for the day.
      expect(failing.next).toMatchObject({ state: "ready", editionId: fetched });

      api.advance(MINUTE);
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, { bytes: audio("weather of noon") });
      expect(Checked.parse((await checkNow(programmer, weather)).body)).toMatchObject({ outcome: "new" });
      expect((await statusOf(viewer)).feed("Weer")).toMatchObject({
        check: { outcome: "new", failuresInRow: 0, failingSince: null },
        alerts: [],
      });
    });

    test("only who may edit bulletins has a source read, and only one that Tinbox reads", async () => {
      api.advance(MINUTE);
      const looks = api.sources.requests.length;
      expect((await checkNow(viewer, weather)).status).toBe(403);
      expect((await checkNow(elsewhere, weather)).status).toBe(404);
      expect(await checkNow(editor, news)).toMatchObject({ status: 409, body: { error: { code: "no_source" } } });
      expect((await checkNow(editor, "fed_00000000000000000000000000")).status).toBe(404);
      expect(api.sources.requests).toHaveLength(looks);
    });

    test("an archived feed takes no bulletins and is not read", async () => {
      expect((await archive(weather, true)).status).toBe(200);
      expect((await archive(news, true)).status).toBe(200);
      expect(await checkNow(editor, weather)).toMatchObject({ status: 409, body: { error: { code: "archived" } } });
      expect(await sendIn(editor, news, audio("for the archive"))).toMatchObject({
        status: 409,
        body: { error: { code: "archived" } },
      });
      expect((await statusOf(viewer)).status.feeds).toEqual([]);
      expect((await archive(weather, false)).status).toBe(200);
      expect((await archive(news, false)).status).toBe(200);
      expect((await statusOf(viewer)).status.feeds).toHaveLength(2);
    });

    test("changing where a source is read from starts its record anew", async () => {
      const moved = await at(main, programmer).send("PATCH", `/feeds/${weather}`, {
        source: { kind: "http", url: "https://media.example.org/weer/vandaag.mp3", username: "radio" },
      });
      expect(moved).toMatchObject({ status: 200, body: { hasPassword: true } });
      const { feed } = await statusOf(viewer);
      // Nothing is known of the new address yet; what arrived from the old one is still there.
      expect(feed("Weer").check).toBeNull();
      expect(feed("Weer").edition).not.toBeNull();
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, "unchanged");
      expect((await checkNow(editor, weather)).status).toBe(200);
      expect(api.sources.requests.at(-1)).toMatchObject({
        source: { url: "https://media.example.org/weer/vandaag.mp3" },
        password: PASSWORD,
        previous: null,
      });
    });
  });

  describe("an hour that has a schedule", () => {
    test("airs its bulletins where the schedule puts them, to the second", async () => {
      const next = addDays(day, 1);
      const generated = await at(main, programmer).send("POST", "/schedule/generate", {
        from: next,
        allowMissingAudio: true,
      });
      expect(generated.status).toBe(200);
      const hours = hoursOfDay(next, ZONE);
      const { feed } = await statusOf(viewer, `?from=${next}`);
      // The time signal comes first, so the news starts five seconds past the hour.
      expect(feed("Nieuws").airings.map((airing) => airing.airsAt)).toEqual(
        hours.map((hour) => iso(hour.startsAt + SIGNAL_MS)),
      );
      expect(feed("Nieuws").airings[0]).toMatchObject({
        deadline: iso((hours[0]?.startsAt ?? 0) + SIGNAL_MS - 15 * MINUTE),
      });
      expect(feed("Weer").airings.map((airing) => airing.airsAt)).toEqual(
        hours.map((hour) => iso(hour.startsAt + 30 * MINUTE)),
      );
      // The day before has no schedule and is still read from its clock.
      const today = (await statusOf(viewer)).feed("Nieuws").airings;
      expect(today.at(-1)?.airsAt).toBe(iso(hoursOfDay(day, ZONE).at(-1)?.startsAt ?? 0));
    });
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
