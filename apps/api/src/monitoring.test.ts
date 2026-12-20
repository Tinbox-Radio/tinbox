import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, TokenReply } from "@tinbox/contract";
import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import type { Mail, Mailer } from "./mailer.ts";
import { createTestApp, newBoxKey, TEST_PUBLIC_URL, type Person, type Reply, type TestApp } from "./testing.ts";
import {
  describeRound,
  NOTICE_ATTEMPTS,
  pruneAlerts,
  runWatchLoop,
  sendDueNotices,
  watchOnce,
  type RoundReport,
} from "./watch.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A box is silent after two minutes, and its alert is over after three steady ones. */
const SILENT = 2 * MINUTE + SECOND;
const AGENT = "2027.1.0";

const Id = z.object({ id: z.string() });
const Alert = z.object({
  id: z.string(),
  code: z.string(),
  severity: z.enum(["warning", "error"]),
  state: z.enum(["open", "recovering", "resolved"]),
  subject: z.object({ kind: z.string(), id: z.string(), name: z.string() }),
  title: z.string(),
  text: z.string(),
  detail: z.unknown(),
  since: z.string().nullable(),
  openedAt: z.string(),
  resolvedAt: z.string().nullable(),
  resolution: z.enum(["recovered", "gone"]).nullable(),
  acknowledgedAt: z.string().nullable(),
  acknowledgedBy: z.object({ userId: z.string(), name: z.string().nullable() }).nullable(),
});
const Overview = z.object({
  now: z.string(),
  level: z.enum(["ok", "warning", "error", "unknown"]),
  watch: z.object({ at: z.string().nullable(), late: z.boolean() }),
  alerts: z.array(Alert),
});
const Listed = z.object({ alerts: z.array(Alert), more: z.boolean() });
const Notice = z.object({
  event: z.enum(["opened", "worse", "resolved"]),
  userId: z.string(),
  name: z.string().nullable(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
  failedAt: z.string().nullable(),
});
const WithNotices = Alert.extend({ notices: z.array(Notice) });
const Told = z.object({ userId: z.string(), name: z.string(), minSeverity: z.enum(["warning", "error"]) });
const Recipients = z.object({
  recipients: z.array(Told),
  told: z.array(Told),
  candidates: z.array(z.object({ userId: z.string(), name: z.string() })),
});
const MadeBox = z.object({ box: Id, code: z.string() });
const ErrorBody = z.object({ error: z.object({ code: z.string() }) });

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};
const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};
const audio = (text: string): Uint8Array => new TextEncoder().encode(`audio ${text}`);
const iso = (at: number): string => new Date(at).toISOString();
const NOTHING: RoundReport = { stations: 2, broken: 0, deaf: false, opened: 0, worse: 0, resolved: 0, notices: 0 };

const names = (list: { name: string }[]): string[] => list.map((person) => person.name).toSorted();

interface TestBox {
  id: string;
  key: ReturnType<typeof newBoxKey>;
}

describe("a station's alerts", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let admin: Person;
  let programmer: Person;
  let editor: Person;
  let viewer: Person;
  let technician: Person;
  let elsewhere: Person;
  let news: string;
  let weather: string;
  let rack: TestBox;
  /** The instant hour 10 of the day the tests play on starts, on the station's clock. */
  let ten: number;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });
  const moveTo = (instant: number): void => {
    const ahead = instant - api.now().getTime();
    if (ahead < 0) throw new Error("the test's clock only goes forward");
    api.advance(ahead);
  };

  /** A box of a station, enrolled the way a real one is. */
  const newBox = async (name: string, station = main, by = admin): Promise<TestBox> => {
    const reply = await at(station, by).send("POST", "/boxes", { name });
    if (reply.status !== 201) throw new Error(`making a box answered ${reply.status}`);
    const { box, code } = MadeBox.parse(reply.body);
    const key = newBoxKey();
    const enrolled = await api.box("POST", "/enrol", { body: { code, publicKey: key.publicKey, agentVersion: AGENT } });
    if (enrolled.status !== 200) throw new Error(`enrolling answered ${enrolled.status}`);
    return { id: box.id, key };
  };
  /** The box signs in: the cloud has heard from it at this moment. */
  const heard = async (box: TestBox): Promise<void> => {
    const asked = await api.box("POST", "/challenge", { body: { boxId: box.id } });
    const { nonce } = Challenge.parse(await asked.json());
    const reply = await api.box("POST", "/token", {
      body: { boxId: box.id, nonce, signature: box.key.sign(box.id, nonce), agentVersion: AGENT },
    });
    if (reply.status !== 200) throw new Error(`signing in answered ${reply.status}`);
    TokenReply.parse(await reply.json());
  };

  const watch = (feeds = false) => watchOnce(api.watch, { feeds: feeds ? "always" : "never" });
  const send = () => sendDueNotices(api.watch);
  const overview = async (station = main, person = viewer) =>
    ok(Overview, await at(station, person).get("/monitoring"));
  const alertOf = async (code: string, subjectId: string) => {
    const found = (await overview()).alerts.find((alert) => alert.code === code && alert.subject.id === subjectId);
    if (!found) throw new Error(`no open alert ${code} about ${subjectId}`);
    return found;
  };
  /** The boxes the station has an alert about that is not over, by name. */
  const openBoxes = async (): Promise<string[]> =>
    (await overview()).alerts
      .filter((alert) => alert.code === "box_silent")
      .map((alert) => alert.subject.name)
      .toSorted();
  const withNotices = async (alertId: string) =>
    ok(WithNotices, await at(main, viewer).get(`/monitoring/alerts/${alertId}`));
  /** The notices mailed since `from`, as "address: subject", in order of address. */
  const mailed = (from: number): string[] =>
    api.mails
      .slice(from)
      .map((mail) => `${mail.to}: ${mail.subject}`)
      .toSorted();
  const textOf = (from: number, to: string): string => api.mails.slice(from).find((mail) => mail.to === to)?.text ?? "";
  /** The box comes back and stays: heard from now, and again until its alert has settled. */
  const steady = async (box: TestBox): Promise<void> => {
    await heard(box);
    await watch();
    api.advance(90 * SECOND);
    await heard(box);
    await watch();
    api.advance(90 * SECOND);
    await heard(box);
  };
  const count = async (sql: string, params: unknown[] = []): Promise<unknown> => {
    const [row] = await api.t.admin(sql, params);
    return row?.["n"];
  };
  const recipientsNow = async () => ok(Recipients, await at(main, admin).get("/monitoring/recipients"));
  const choose = (recipients: { userId: string; minSeverity: "warning" | "error" }[], by = admin) =>
    at(main, by).send("PUT", "/monitoring/recipients", { recipients });

  /** A mail service that is down for the first `down` mails. */
  const mailService = (down: number): { deps: typeof api.watch; tried: Mail[]; said: string[] } => {
    const tried: Mail[] = [];
    const said: string[] = [];
    const mailer: Mailer = {
      send(mail) {
        tried.push(mail);
        if (tried.length <= down) return Promise.reject(new Error("the mail service is down"));
        return api.watch.mailer.send(mail);
      },
    };
    return { deps: { ...api.watch, mailer, onError: (_error, what) => void said.push(what) }, tried, said };
  };

  beforeAll(async () => {
    api = await createTestApp();
    // Tomorrow at 10:10 in the station's time, so every test knows what the clock shows.
    const day = addDays(wallTime(api.now().getTime(), ZONE).day, 1);
    ten = hoursOfDay(day, ZONE).find((hour) => hour.hour === 10)?.startsAt ?? Number.NaN;
    moveTo(ten + 10 * MINUTE);

    org = await api.newOrg("pier");
    const station = async (name: string, slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name, slug, timezone: ZONE },
        }),
      );
    main = await station("Radio Pier", "main");
    second = await station("Pier Gold", "second");
    admin = await api.newMember(org, "admin@pier.test", [{ stationId: main, role: "admin" }]);
    programmer = await api.newMember(org, "programmer@pier.test", [{ stationId: main, role: "programmer" }]);
    editor = await api.newMember(org, "editor@pier.test", [{ stationId: main, role: "bulletin_editor" }]);
    viewer = await api.newMember(org, "viewer@pier.test", [{ stationId: main, role: "viewer" }]);
    technician = await api.newMember(org, "technician@pier.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@pier.test", [{ stationId: second, role: "admin" }]);

    const timeSignal = made(
      await api.call("POST", `/api/orgs/${org.orgId}/library/items`, {
        cookie: org.owner.cookie,
        body: { kind: "jingle", title: "Time signal", cues: { outMs: 5 * SECOND } },
      }),
    );
    // The news is sent in by people and is good for an hour: it airs at the top of every hour
    // (after the time signal) and is due a quarter of an hour before. The weather is read from
    // a web address, is good for the day and airs at half past.
    news = made(
      await at(main, programmer).send("POST", "/feeds", {
        name: "Nieuws",
        kind: "news",
        expectedMs: 3 * MINUTE,
        freshRule: "max_age",
        maxAgeMin: 60,
        leadMin: 15,
        fallback: "stale",
      }),
    );
    weather = made(
      await at(main, programmer).send("POST", "/feeds", {
        name: "Weer",
        kind: "weather",
        expectedMs: 45 * SECOND,
        source: { kind: "http", url: "https://media.example.org/weer/latest.mp3" },
        checkEveryMin: 10,
        freshRule: "same_day",
        leadMin: 5,
        fallback: "skip",
      }),
    );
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
      await at(main, programmer).send("POST", "/day-templates", {
        name: "Every day",
        hours: Array.from({ length: 24 }, () => clock),
      }),
    );
    const week = await at(main, programmer).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);
    // Today's weather is in.
    api.sources.answers.push({ bytes: audio("weather of the morning") });
    const looked = await at(main, editor).send("POST", `/bulletins/${weather}/check`);
    expect(looked).toMatchObject({ status: 200, body: { outcome: "new" } });
    api.sources.answers.splice(0, Number.POSITIVE_INFINITY, "unchanged");
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("is the box heard from", () => {
    test("a station nobody has looked at does not claim to be well", async () => {
      expect(await overview()).toEqual({
        now: api.now().toISOString(),
        level: "unknown",
        watch: { at: null, late: true },
        alerts: [],
      });
    });

    test("a station where all is well has nothing to say", async () => {
      expect(await watch(true)).toEqual(NOTHING);
      const now = api.now().toISOString();
      expect(await overview()).toEqual({ now, level: "ok", watch: { at: now, late: false }, alerts: [] });
      expect(ok(Listed, await at(main, viewer).get("/monitoring/alerts"))).toEqual({ alerts: [], more: false });
    });

    test("a box that is only a code is not watched; one that is heard from raises nothing", async () => {
      const pending = await at(main, admin).send("POST", "/boxes", { name: "Not yet" });
      expect(pending.status).toBe(201);
      api.advance(5 * MINUTE);
      expect(await watch()).toEqual(NOTHING);
      const { box } = MadeBox.parse(pending.body);
      expect((await at(main, admin).send("DELETE", `/boxes/${box.id}`)).status).toBe(200);

      rack = await newBox("Rack");
      await heard(rack);
      api.advance(2 * MINUTE);
      expect(await watch()).toEqual(NOTHING);
    });

    test("silence from the box on air is an error, told once to the owners and the station's admins", async () => {
      const lastHeard = api.now().getTime() - 2 * MINUTE;
      api.advance(SECOND);
      const before = api.mails.length;
      expect(await watch()).toEqual({ ...NOTHING, opened: 1, notices: 2 });

      const now = api.now().toISOString();
      const view = await overview();
      expect(view).toMatchObject({ now, level: "error" });
      expect(view.alerts).toEqual([
        {
          id: expect.stringMatching(/^alr_/),
          code: "box_silent",
          severity: "error",
          state: "open",
          subject: { kind: "box", id: rack.id, name: "Rack" },
          title: 'Tinbox does not hear from the box on air "Rack"',
          text: expect.stringContaining("plays on from its own disk"),
          detail: { code: "box_silent", role: "on_air", lastSeenAt: lastHeard },
          since: iso(lastHeard),
          openedAt: now,
          resolvedAt: null,
          resolution: null,
          acknowledgedAt: null,
          acknowledgedBy: null,
        },
      ]);

      // Writing the alert down sends nothing; sending is a step of its own.
      expect(api.mails.length).toBe(before);
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const subject = '[Radio Pier] Error: Tinbox does not hear from the box on air "Rack"';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);
      // Each notice names itself, so a mail service sends it once even if it is handed over twice.
      const keys = api.mails.slice(before).map((mail) => mail.key ?? "");
      expect(keys.every((key) => key.startsWith("notice-"))).toBe(true);
      expect(new Set(keys).size).toBe(2);
      const clock = wallTime(lastHeard, ZONE);
      const text = textOf(before, "admin@pier.test");
      expect(text).toContain(`It was last heard from at ${clock.hour}:${String(clock.minute).padStart(2, "0")}.`);
      expect(text).toEndWith(`(${ZONE})\n${TEST_PUBLIC_URL}`);

      // Nothing changed: nothing more is written or sent.
      api.advance(30 * SECOND);
      expect(await watch()).toEqual(NOTHING);
      expect(await send()).toEqual({ sent: 0, waiting: 0, failed: 0 });
      expect(api.mails.length).toBe(before + 2);
    });

    test("a box that comes and goes is one alert, over only after three steady minutes", async () => {
      const before = api.mails.length;
      const { id, openedAt } = await alertOf("box_silent", rack.id);

      await heard(rack);
      expect(await watch()).toEqual(NOTHING);
      expect(await alertOf("box_silent", rack.id)).toMatchObject({ id, state: "recovering", severity: "error" });
      expect((await overview()).level).toBe("error");

      // Gone again before it settled: the same alert, with what is known now, and no new mail.
      const lastHeard = api.now().getTime();
      api.advance(SILENT);
      expect(await watch()).toEqual(NOTHING);
      expect(await alertOf("box_silent", rack.id)).toMatchObject({
        id,
        state: "open",
        since: iso(lastHeard),
        openedAt,
      });

      await heard(rack);
      await watch();
      api.advance(90 * SECOND);
      await heard(rack);
      expect(await watch()).toEqual(NOTHING);
      expect((await alertOf("box_silent", rack.id)).state).toBe("recovering");
      api.advance(90 * SECOND);
      await heard(rack);
      expect(await watch()).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      expect(api.mails.length).toBe(before);

      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const subject = '[Radio Pier] Over: Tinbox hears from the box on air "Rack" again';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);
      expect(textOf(before, "owner@pier.test")).toContain(
        'It began at 10:17: Tinbox does not hear from the box on air "Rack".',
      );

      // What is over stays on record, with who was told what.
      const over = ok(Listed, await at(main, viewer).get("/monitoring/alerts?state=resolved"));
      expect(over.alerts).toMatchObject([
        {
          id,
          state: "resolved",
          resolution: "recovered",
          resolvedAt: api.now().toISOString(),
          // The title stays what was wrong; the state says it is over.
          title: 'Tinbox does not hear from the box on air "Rack"',
        },
      ]);
      const { notices } = await withNotices(id);
      expect(notices.map((notice) => notice.event)).toEqual(["opened", "opened", "resolved", "resolved"]);
      expect(notices.every((notice) => notice.sentAt !== null && notice.failedAt === null)).toBe(true);
      expect(new Set(notices.map((notice) => notice.userId))).toEqual(new Set([org.owner.userId, admin.userId]));
      expect(notices.map((notice) => notice.name ?? "").toSorted()).toEqual(["admin", "admin", "owner", "owner"]);
    });

    test("a silent standby box is a warning; put on air while silent, it becomes an error and people hear that too", async () => {
      const before = api.mails.length;
      const spare = await newBox("Spare");
      api.advance(SILENT);
      await heard(rack);
      expect(await watch()).toEqual({ ...NOTHING, opened: 1, notices: 2 });
      expect(await overview()).toMatchObject({
        level: "warning",
        alerts: [{ severity: "warning", title: 'Tinbox does not hear from the standby box "Spare"' }],
      });
      // It never asked for anything since it enrolled.
      expect((await alertOf("box_silent", spare.id)).text).toStartWith("It has not been heard from since it enrolled.");
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const warning = '[Radio Pier] Warning: Tinbox does not hear from the standby box "Spare"';
      expect(mailed(before)).toEqual([`admin@pier.test: ${warning}`, `owner@pier.test: ${warning}`]);

      const { id } = await alertOf("box_silent", spare.id);
      expect((await at(main, admin).send("PATCH", `/boxes/${spare.id}`, { role: "on_air" })).status).toBe(200);
      api.advance(MINUTE);
      await heard(rack);
      const mark = api.mails.length;
      expect(await watch()).toEqual({ ...NOTHING, worse: 1, notices: 2 });
      expect(await alertOf("box_silent", spare.id)).toMatchObject({ id, severity: "error", state: "open" });
      expect((await overview()).level).toBe("error");
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const error = '[Radio Pier] Error: Tinbox does not hear from the box on air "Spare"';
      expect(mailed(mark)).toEqual([`admin@pier.test: ${error}`, `owner@pier.test: ${error}`]);
      expect(textOf(mark, "admin@pier.test")).toContain("This was a warning and is now an error (");

      // Taking the box's access away ends the alert, and nobody is told that something was removed.
      expect((await at(main, admin).send("DELETE", `/boxes/${spare.id}`)).status).toBe(200);
      expect((await at(main, admin).send("PATCH", `/boxes/${rack.id}`, { role: "on_air" })).status).toBe(200);
      await heard(rack);
      expect(await watch()).toEqual({ ...NOTHING, resolved: 1 });
      expect(await send()).toEqual({ sent: 0, waiting: 0, failed: 0 });
      const gone = await withNotices(id);
      expect(gone).toMatchObject({ state: "resolved", resolution: "gone", severity: "error" });
      expect(gone.notices.map((notice) => notice.event)).toEqual(["opened", "opened", "worse", "worse"]);
    });
  });

  describe("who hears about it", () => {
    test("until someone chooses: the organisation's owners and the station's admins, about everything", async () => {
      const listed = await recipientsNow();
      expect(listed.recipients).toEqual([]);
      expect(names(listed.told)).toEqual(["admin", "owner"]);
      expect(listed.told.every((person) => person.minSeverity === "warning")).toBe(true);
      // Everyone who can see the station can be chosen; nobody else, and no addresses are shown.
      expect(names(listed.candidates)).toEqual(["admin", "editor", "owner", "programmer", "technician", "viewer"]);
      expect(JSON.stringify(listed)).not.toContain("@");
    });

    test("only an admin of the station sees or sets its recipients", async () => {
      for (const person of [viewer, programmer, editor]) {
        expect((await at(main, person).get("/monitoring/recipients")).status).toBe(403);
        expect((await choose([], person)).status).toBe(403);
      }
      expect((await at(main, elsewhere).get("/monitoring/recipients")).status).toBe(404);
      expect((await choose([], elsewhere)).status).toBe(404);
      expect((await at(main, org.owner).get("/monitoring/recipients")).status).toBe(200);
    });

    test("the chosen people replace the defaults, each from the severity they asked for", async () => {
      const chosen = ok(
        Recipients,
        await choose([
          { userId: technician.userId, minSeverity: "error" },
          { userId: editor.userId, minSeverity: "warning" },
        ]),
      );
      const both: z.infer<typeof Told>[] = [
        { userId: editor.userId, name: "editor", minSeverity: "warning" },
        { userId: technician.userId, name: "technician", minSeverity: "error" },
      ];
      const expected = both.toSorted((a, b) => (a.userId < b.userId ? -1 : 1));
      expect(chosen.recipients).toEqual(expected);
      expect(chosen.told).toEqual(expected);
      expect(
        await count(
          "select count(*)::int as n from audit_log where org_id = $1 and action = 'alert_recipients.update'",
          [org.orgId],
        ),
      ).toBe(1);

      // A warning reaches who asked for warnings; an error reaches both.
      const before = api.mails.length;
      const bench = await newBox("Bench");
      api.advance(SILENT);
      expect(await watch()).toEqual({ ...NOTHING, opened: 2, notices: 3 });
      expect(await send()).toEqual({ sent: 3, waiting: 0, failed: 0 });
      expect(mailed(before)).toEqual([
        'editor@pier.test: [Radio Pier] Error: Tinbox does not hear from the box on air "Rack"',
        'editor@pier.test: [Radio Pier] Warning: Tinbox does not hear from the standby box "Bench"',
        'technician@pier.test: [Radio Pier] Error: Tinbox does not hear from the box on air "Rack"',
      ]);

      // Over: whoever was told it began is told it ended.
      expect((await at(main, admin).send("DELETE", `/boxes/${bench.id}`)).status).toBe(200);
      const mark = api.mails.length;
      await steady(rack);
      expect(await watch()).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const over = '[Radio Pier] Over: Tinbox hears from the box on air "Rack" again';
      expect(mailed(mark)).toEqual([`editor@pier.test: ${over}`, `technician@pier.test: ${over}`]);
    });

    test("only someone who can see the station can be chosen", async () => {
      const before = await recipientsNow();
      for (const userId of [elsewhere.userId, "usr_00000000000000000000000000"]) {
        const reply = await choose([{ userId, minSeverity: "error" }]);
        expect(reply.status).toBe(400);
        expect(ErrorBody.parse(reply.body).error.code).toBe("not_at_station");
      }
      for (const body of [{}, { recipients: [{ userId: "someone", minSeverity: "error" }] }, { recipients: "all" }]) {
        const reply = await at(main, admin).send("PUT", "/monitoring/recipients", body);
        expect(reply.status).toBe(400);
        expect(ErrorBody.parse(reply.body).error.code).toBe("invalid_request");
      }
      expect(await recipientsNow()).toEqual(before);
    });

    test("someone who leaves the organisation stops hearing, and an empty list goes back to the defaults", async () => {
      const left = await api.call("DELETE", `/api/orgs/${org.orgId}/members/${technician.userId}`, {
        cookie: org.owner.cookie,
      });
      expect(left.status).toBeLessThan(300);
      const after = await recipientsNow();
      expect(names(after.recipients)).toEqual(["editor"]);
      expect(names(after.candidates)).not.toContain("technician");

      const cleared = ok(Recipients, await choose([]));
      expect(cleared.recipients).toEqual([]);
      expect(names(cleared.told)).toEqual(["admin", "owner"]);
    });
  });

  describe("does every feed have its bulletin", () => {
    test("a bulletin that is not in by its deadline is a warning, until a fresh one is in", async () => {
      // 12:44: the news of 13:00 is due at 12:45.
      moveTo(ten + 2 * HOUR + 44 * MINUTE);
      await heard(rack);
      expect(await watch(true)).toEqual(NOTHING);

      moveTo(ten + 2 * HOUR + 46 * MINUTE);
      await heard(rack);
      const before = api.mails.length;
      expect(await watch(true)).toEqual({ ...NOTHING, opened: 1, notices: 2 });
      // No hour is scheduled, so the clock says when it airs: with the hour's fixed start.
      const airsAt = ten + 3 * HOUR;
      const late = await alertOf("bulletin_late", news);
      expect(late).toMatchObject({
        severity: "warning",
        state: "open",
        subject: { kind: "feed", id: news, name: "Nieuws" },
        title: 'No fresh bulletin for "Nieuws"',
        // The feed falls back on its last bulletin, and has never had one.
        text: "The bulletin that airs at 13:00 was due by 12:45 and is not in. Unless one arrives, the slot is skipped.",
        detail: { code: "bulletin_late", airsAt, deadline: airsAt - 15 * MINUTE, plays: "nothing" },
        since: iso(airsAt - 15 * MINUTE),
      });
      expect((await overview()).level).toBe("warning");
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const subject = '[Radio Pier] Warning: No fresh bulletin for "Nieuws"';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);

      // A round that does not look at the feeds leaves their alerts alone.
      await heard(rack);
      expect(await watch(false)).toEqual(NOTHING);
      expect((await alertOf("bulletin_late", news)).id).toBe(late.id);

      // 13:10: it aired without a bulletin, and the next deadline is still ahead. Nothing came
      // in, so nothing is called over; 13:46: late again, the same alert with the next airing.
      moveTo(ten + 3 * HOUR + 10 * MINUTE);
      await heard(rack);
      expect(await watch(true)).toEqual(NOTHING);
      expect(await alertOf("bulletin_late", news)).toMatchObject({ id: late.id, state: "open", detail: { airsAt } });
      moveTo(ten + 3 * HOUR + 46 * MINUTE);
      await heard(rack);
      expect(await watch(true)).toEqual(NOTHING);
      expect(await alertOf("bulletin_late", news)).toMatchObject({
        id: late.id,
        openedAt: late.openedAt,
        text: expect.stringContaining("airs at 14:00 was due by 13:45"),
      });

      // The newsroom sends it in: over.
      const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
        cookie: editor.cookie,
        bytes: audio("news of two"),
      });
      expect(sent.status).toBe(201);
      const mark = api.mails.length;
      expect(await watch(true)).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
      const over = '[Radio Pier] Over: A fresh bulletin for "Nieuws" is in';
      expect(mailed(mark)).toEqual([`admin@pier.test: ${over}`, `owner@pier.test: ${over}`]);
      expect(await send()).toEqual({ sent: 0, waiting: 0, failed: 0 });
    });

    test("a source that fails three times in a row is a warning, until it can be read again", async () => {
      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, {
        fail: "unreachable",
        message: "The server could not be reached.",
      });
      const look = async (): Promise<void> => {
        api.advance(11 * SECOND);
        expect((await at(main, editor).send("POST", `/bulletins/${weather}/check`)).status).toBe(200);
        await heard(rack);
      };
      await look();
      await look();
      expect(await watch(true)).toEqual(NOTHING);

      const firstFailed = api.now().getTime() - 11 * SECOND;
      await look();
      expect(await watch(true)).toEqual({ ...NOTHING, opened: 1, notices: 2 });
      const failing = await alertOf("source_failing", weather);
      expect(failing).toMatchObject({
        severity: "warning",
        subject: { kind: "feed", id: weather, name: "Weer" },
        title: 'Tinbox cannot read the source of "Weer"',
        text:
          "The last 3 looks at where this feed's bulletin comes from failed. " +
          "The last one said: The server could not be reached.",
        since: iso(firstFailed),
      });
      // Where the source is read from is the programmers' business; an alert never says.
      expect(JSON.stringify(failing)).not.toContain("example.org");

      await look();
      expect(await watch(true)).toEqual(NOTHING);
      expect((await alertOf("source_failing", weather)).text).toStartWith("The last 4 looks");

      api.sources.answers.splice(0, Number.POSITIVE_INFINITY, "unchanged");
      await look();
      expect(await watch(true)).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      expect((await overview()).alerts).toEqual([]);
      const before = api.mails.length;
      expect(await send()).toEqual({ sent: 4, waiting: 0, failed: 0 });
      expect(mailed(before).filter((line) => line.startsWith("owner"))).toEqual([
        'owner@pier.test: [Radio Pier] Over: Tinbox reads the source of "Weer" again',
        'owner@pier.test: [Radio Pier] Warning: Tinbox cannot read the source of "Weer"',
      ]);
    });

    test("an archived feed is not watched", async () => {
      // 14:46: the news of 15:00 is late; the one that came in at 13:46 is too old for it.
      moveTo(ten + 4 * HOUR + 46 * MINUTE);
      await heard(rack);
      expect(await watch(true)).toEqual({ ...NOTHING, opened: 1, notices: 2 });
      expect((await alertOf("bulletin_late", news)).text).toEndWith(
        "Unless one arrives, the slot plays the last bulletin there is, however old.",
      );
      expect((await at(main, programmer).send("PATCH", `/feeds/${news}`, { archived: true })).status).toBe(200);
      expect(await watch(true)).toEqual({ ...NOTHING, resolved: 1 });
      expect((await overview()).alerts).toEqual([]);
      expect((await at(main, programmer).send("PATCH", `/feeds/${news}`, { archived: false })).status).toBe(200);
      // Back in the programme, and still without its bulletin: that is a new alert.
      expect(await watch(true)).toEqual({ ...NOTHING, opened: 1, notices: 2 });
      await send();
    });
  });

  describe("looking at alerts", () => {
    test("the list is the newest first, in pages, and can be asked for what is open or what is over", async () => {
      const all = ok(Listed, await at(main, viewer).get("/monitoring/alerts?limit=200"));
      expect(all.more).toBe(false);
      expect(all.alerts.length).toBeGreaterThanOrEqual(7);
      const ids = all.alerts.map((alert) => alert.id);
      expect(ids).toEqual(ids.toSorted().toReversed());

      const first = ok(Listed, await at(main, viewer).get("/monitoring/alerts?limit=3"));
      expect(first).toMatchObject({ more: true });
      expect(first.alerts.map((alert) => alert.id)).toEqual(ids.slice(0, 3));
      const next = ok(Listed, await at(main, viewer).get(`/monitoring/alerts?limit=200&before=${ids[2]}`));
      expect(next.alerts.map((alert) => alert.id)).toEqual(ids.slice(3));
      expect(next.more).toBe(false);

      const open = ok(Listed, await at(main, viewer).get("/monitoring/alerts?state=open"));
      expect(open.alerts.map((alert) => alert.code)).toEqual(["bulletin_late"]);
      const over = ok(Listed, await at(main, viewer).get("/monitoring/alerts?state=resolved&limit=200"));
      expect(over.alerts.length).toBe(all.alerts.length - 1);
      expect(over.alerts.every((alert) => alert.state === "resolved" && alert.resolvedAt !== null)).toBe(true);

      for (const query of ["limit=0", "limit=201", "state=closed", "before=nonsense", `before=${rack.id}`]) {
        expect((await at(main, viewer).get(`/monitoring/alerts?${query}`)).status).toBe(400);
      }
    });

    test("an alert belongs to its station", async () => {
      const { id } = await alertOf("bulletin_late", news);
      expect((await at(main, viewer).get(`/monitoring/alerts/${id}`)).status).toBe(200);
      expect((await at(second, org.owner).get(`/monitoring/alerts/${id}`)).status).toBe(404);
      expect((await at(second, org.owner).send("POST", `/monitoring/alerts/${id}/acknowledge`)).status).toBe(404);
      expect((await at(main, viewer).get("/monitoring/alerts/alr_00000000000000000000000000")).status).toBe(404);
      expect((await at(main, viewer).get("/monitoring/alerts/not-an-id")).status).toBe(404);
      expect((await at(main, elsewhere).get("/monitoring")).status).toBe(404);
      expect(await overview(second, elsewhere)).toMatchObject({ level: "ok", alerts: [] });
    });

    test("saying 'I have seen it' is kept with who said it first, and changes nothing else", async () => {
      const { id } = await alertOf("bulletin_late", news);
      expect((await at(main, viewer).send("POST", `/monitoring/alerts/${id}/acknowledge`)).status).toBe(403);

      const seenAt = api.now().toISOString();
      const seen = ok(Alert, await at(main, editor).send("POST", `/monitoring/alerts/${id}/acknowledge`));
      // With the name, so that a screen can say who is on it.
      const byEditor = { userId: editor.userId, name: "editor" };
      expect(seen).toMatchObject({ id, state: "open", acknowledgedAt: seenAt, acknowledgedBy: byEditor });
      api.advance(MINUTE);
      const again = ok(Alert, await at(main, admin).send("POST", `/monitoring/alerts/${id}/acknowledge`));
      expect(again).toMatchObject({ acknowledgedAt: seenAt, acknowledgedBy: byEditor });
      // The same in the overview, the list and the alert by itself.
      expect((await overview(main, viewer)).alerts.find((one) => one.id === id)?.acknowledgedBy).toEqual(byEditor);
      const listed = ok(Listed, await at(main, viewer).get("/monitoring/alerts?state=open"));
      expect(listed.alerts.find((one) => one.id === id)?.acknowledgedBy).toEqual(byEditor);
      const alone = ok(Alert, await at(main, viewer).get(`/monitoring/alerts/${id}`));
      expect(alone.acknowledgedBy).toEqual(byEditor);
      expect(
        await count("select count(*)::int as n from audit_log where action = 'alert.acknowledge' and entity_id = $1", [
          id,
        ]),
      ).toBe(1);

      // It is still open, still watched, and still ends by itself.
      await heard(rack);
      expect(await watch(true)).toEqual(NOTHING);
      expect(await alertOf("bulletin_late", news)).toMatchObject({ id, state: "open", acknowledgedBy: byEditor });
      const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
        cookie: editor.cookie,
        bytes: audio("news of three"),
      });
      expect(sent.status).toBe(201);
      expect(await watch(true)).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      await send();
      // An alert that is over is not acknowledged any more.
      const late = ok(Alert, await at(main, admin).send("POST", `/monitoring/alerts/${id}/acknowledge`));
      expect(late).toMatchObject({ state: "resolved", acknowledgedBy: byEditor });
    });

    test("an alert this version has no words for still shows, and the watch leaves it alone", async () => {
      await api.t.admin(
        `insert into alert (id, org_id, station_id, code, subject_kind, subject_id, subject_name, severity, detail, opened_at)
         values ('alr_0000000000000000000000tx30', $1, $2, 'tx_power_low', 'device', 'dev_1', 'TX300', 'error', '{"watts": 12}', $3)`,
        [org.orgId, main, api.now()],
      );
      await heard(rack);
      expect(await watch(true)).toEqual(NOTHING);
      expect(await overview()).toMatchObject({
        level: "error",
        alerts: [{ code: "tx_power_low", title: 'Something is wrong with "TX300"', detail: { watts: 12 } }],
      });
      await api.t.admin("delete from alert where id = 'alr_0000000000000000000000tx30'");
    });
  });

  describe("sending notices", () => {
    test("a notice that cannot be sent is tried again, later each time, and given up after five tries", async () => {
      api.advance(SILENT);
      expect(await watch()).toEqual({ ...NOTHING, opened: 1, notices: 2 });
      const { id } = await alertOf("box_silent", rack.id);
      const before = api.mails.length;
      const down = mailService(Number.POSITIVE_INFINITY);

      expect(await sendDueNotices(down.deps)).toEqual({ sent: 0, waiting: 2, failed: 0 });
      // Not at once again: after one minute, then two, four and eight.
      expect(await sendDueNotices(down.deps)).toEqual({ sent: 0, waiting: 0, failed: 0 });
      for (const [index, minutes] of [1, 2, 4].entries()) {
        api.advance(minutes * MINUTE - SECOND);
        expect(await sendDueNotices(down.deps)).toEqual({ sent: 0, waiting: 0, failed: 0 });
        api.advance(SECOND);
        expect(await sendDueNotices(down.deps)).toEqual({ sent: 0, waiting: 2, failed: 0 });
        expect(down.tried.length).toBe(2 * (index + 2));
      }
      api.advance(8 * MINUTE);
      expect(await sendDueNotices(down.deps)).toEqual({ sent: 0, waiting: 0, failed: 2 });
      expect(down.tried.length).toBe(2 * NOTICE_ATTEMPTS);
      api.advance(HOUR);
      expect(await sendDueNotices(down.deps)).toEqual({ sent: 0, waiting: 0, failed: 0 });
      expect(await send()).toEqual({ sent: 0, waiting: 0, failed: 0 });
      expect(api.mails.length).toBe(before);

      const { notices } = await withNotices(id);
      expect(notices.map((notice) => [notice.event, notice.sentAt, notice.failedAt !== null])).toEqual([
        ["opened", null, true],
        ["opened", null, true],
      ]);
      // What broke is reported by the notice's id: never with an address.
      expect(down.said.length).toBe(2 * NOTICE_ATTEMPTS);
      expect(down.said.every((what) => /^sending notice ntc_[0-9a-z]{26}$/.test(what))).toBe(true);
    });

    test("a mail service that comes back gets each notice once", async () => {
      await steady(rack);
      expect(await watch()).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      const before = api.mails.length;
      const flaky = mailService(2);
      expect(await sendDueNotices(flaky.deps)).toEqual({ sent: 0, waiting: 2, failed: 0 });
      api.advance(MINUTE);
      expect(await sendDueNotices(flaky.deps)).toEqual({ sent: 2, waiting: 0, failed: 0 });
      api.advance(HOUR);
      expect(await sendDueNotices(flaky.deps)).toEqual({ sent: 0, waiting: 0, failed: 0 });
      const subject = '[Radio Pier] Over: Tinbox hears from the box on air "Rack" again';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);
    });

    test("someone who left the organisation in the meantime is not written to", async () => {
      const guest = await api.newMember(org, "guest@pier.test", [{ stationId: main, role: "viewer" }]);
      expect((await choose([{ userId: guest.userId, minSeverity: "warning" }])).status).toBe(200);
      api.advance(SILENT);
      expect(await watch()).toEqual({ ...NOTHING, opened: 1, notices: 1 });
      const left = await api.call("DELETE", `/api/orgs/${org.orgId}/members/${guest.userId}`, {
        cookie: org.owner.cookie,
      });
      expect(left.status).toBeLessThan(300);
      const before = api.mails.length;
      expect(await send()).toEqual({ sent: 0, waiting: 0, failed: 1 });
      expect(api.mails.length).toBe(before);
      const { notices } = await withNotices((await alertOf("box_silent", rack.id)).id);
      expect(notices).toMatchObject([{ event: "opened", userId: guest.userId, name: null, sentAt: null }]);
      expect((await recipientsNow()).recipients).toEqual([]);

      await steady(rack);
      expect(await watch()).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      expect(await send()).toEqual({ sent: 2, waiting: 0, failed: 0 });
    });
  });

  describe("the watch itself", () => {
    test("it runs round after round, looks at the feeds only every so often, and survives a round that breaks", async () => {
      // 18:44:50: the news of 19:00 is due ten seconds from now.
      moveTo(ten + 8 * HOUR + 44 * MINUTE + 50 * SECOND);
      await heard(rack);
      const before = api.mails.length;
      const stop = new AbortController();
      const late: unknown[] = [];
      const said: string[] = [];
      let broke = false;
      const db: typeof api.watch.db = {
        ...api.watch.db,
        withSystem(reason, fn) {
          if (late.length === 1 && !broke) {
            broke = true;
            return Promise.reject(new Error("the database is away"));
          }
          return api.watch.db.withSystem(reason, fn);
        },
      };
      const rounds = await runWatchLoop(
        { ...api.watch, db, onError: (_error, what) => void said.push(what) },
        {
          signal: stop.signal,
          restMs: 20 * SECOND,
          feedsEveryMs: MINUTE,
          rest: async (ms) => {
            late.push(
              await count("select count(*)::int as n from alert where code = 'bulletin_late' and resolved_at is null"),
            );
            if (late.length === 4) stop.abort();
            api.advance(ms);
            await heard(rack);
          },
        },
      );
      // Round 1 looks at the feeds (not late yet); round 2 breaks; round 3 does not look at
      // them; round 4 is a minute after the first and does.
      expect(late).toEqual([0, 0, 0, 1]);
      expect(rounds).toBe(3);
      expect(said).toEqual(["a round of the watch"]);
      // The round that found it also sent the mail.
      const subject = '[Radio Pier] Warning: No fresh bulletin for "Nieuws"';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);
    });

    test("silence from every box at once is taken for the cloud's own trouble, not theirs", async () => {
      const north = await newBox("North");
      const south = await newBox("South");
      await heard(rack);
      expect(await watch()).toEqual(NOTHING);

      // Not one of the three boxes is heard from for two minutes. Three lines do not fail in the
      // same two minutes: it is Tinbox that cannot be reached, and nobody is mailed about a box.
      api.advance(SILENT);
      const before = api.mails.length;
      const stop = new AbortController();
      const lines: string[] = [];
      let rests = 0;
      const rounds = await runWatchLoop(api.watch, {
        signal: stop.signal,
        restMs: 15 * SECOND,
        feedsEveryMs: HOUR,
        onRound: (round, mail) => void lines.push(describeRound(round, mail)),
        rest: (ms) => {
          rests += 1;
          if (rests === 3) stop.abort();
          api.advance(ms);
          return Promise.resolve();
        },
      });
      expect(rounds).toBe(3);
      // Said once when it begins, not in every round.
      expect(lines).toEqual([
        "watch: 2 stations, 0 opened, 0 worse, 0 over, 0 notices sent, " +
          "no box of any station is heard from: taken for the cloud's own trouble, no box called silent",
      ]);
      expect(await watch()).toEqual({ ...NOTHING, deaf: true });
      expect(await openBoxes()).toEqual([]);
      expect(api.mails.length).toBe(before);

      // One box is heard from again: the cloud can hear, so the other two really are silent.
      await heard(rack);
      expect(await watch()).toEqual({ ...NOTHING, opened: 2, notices: 4 });
      expect(await openBoxes()).toEqual(["North", "South"]);
      expect(await send()).toEqual({ sent: 4, waiting: 0, failed: 0 });

      // They come back, and then everything falls silent again: nothing is called over on the
      // strength of a cloud that hears nobody, and the box on air is not called silent.
      await heard(north);
      await heard(south);
      expect(await watch()).toEqual(NOTHING);
      expect((await alertOf("box_silent", north.id)).state).toBe("recovering");
      api.advance(SILENT);
      expect(await watch()).toEqual({ ...NOTHING, deaf: true });
      expect(await openBoxes()).toEqual(["North", "South"]);

      // With fewer than three boxes in all there is no telling, and each is judged on its own.
      expect((await at(main, admin).send("DELETE", `/boxes/${north.id}`)).status).toBe(200);
      expect((await at(main, admin).send("DELETE", `/boxes/${south.id}`)).status).toBe(200);
      expect(await watch()).toEqual({ ...NOTHING, opened: 1, resolved: 2, notices: 2 });
      expect(await openBoxes()).toEqual(["Rack"]);
      await steady(rack);
      expect(await watch()).toEqual({ ...NOTHING, resolved: 1, notices: 2 });
      expect(await send()).toEqual({ sent: 4, waiting: 0, failed: 0 });
    });

    test("an archived station is not watched, and what was open there is closed", async () => {
      const lone = await newBox("Lone", second, elsewhere);
      api.advance(SILENT);
      await heard(rack);
      // Two watchers at the same moment: one of them opens the alert, the other finds it open.
      const [one, other] = await Promise.all([watch(), watch()]);
      expect([one.opened + other.opened, one.notices + other.notices, one.broken + other.broken]).toEqual([1, 2, 0]);
      expect(one.deaf || other.deaf).toBe(false);
      expect(await overview(second, elsewhere)).toMatchObject({
        level: "error",
        alerts: [{ subject: { id: lone.id } }],
      });
      const before = api.mails.length;
      await send();
      const subject = '[Pier Gold] Error: Tinbox does not hear from the box on air "Lone"';
      expect(mailed(before)).toEqual([`elsewhere@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);

      const archived = await api.call("PATCH", `/api/orgs/${org.orgId}/stations/${second}`, {
        cookie: org.owner.cookie,
        body: { archived: true },
      });
      expect(archived.status).toBe(200);
      await heard(rack);
      expect(await watch()).toEqual({ ...NOTHING, stations: 1 });
      expect(
        await api.t.admin("select resolution, resolved_at = $2 as now from alert where station_id = $1", [
          second,
          api.now(),
        ]),
      ).toEqual([{ resolution: "gone", now: true }]);
      expect(await send()).toEqual({ sent: 0, waiting: 0, failed: 0 });
    });

    test("alerts that have been over for more than thirteen months are cleared out, with their notices", async () => {
      const total = Number(await count("select count(*)::int as n from alert"));
      const [old] = await api.t.admin(
        "select id from alert where resolved_at is not null and station_id = $1 order by id limit 1",
        [main],
      );
      const oldId = String(old?.["id"]);
      expect(Number(await count("select count(*)::int as n from alert_notice where alert_id = $1", [oldId]))).toBe(4);
      await api.t.admin("update alert set resolved_at = $2 where id = $1", [
        oldId,
        new Date(api.now().getTime() - 400 * DAY - SECOND),
      ]);
      const [kept] = await api.t.admin(
        "select id from alert where resolved_at is not null and id <> $1 order by id limit 1",
        [oldId],
      );
      await api.t.admin("update alert set resolved_at = $2 where id = $1", [
        String(kept?.["id"]),
        new Date(api.now().getTime() - 400 * DAY + SECOND),
      ]);

      expect(await pruneAlerts(api.watch)).toBe(1);
      expect(await count("select count(*)::int as n from alert")).toBe(total - 1);
      expect(await count("select count(*)::int as n from alert_notice where alert_id = $1", [oldId])).toBe(0);
      expect(await pruneAlerts(api.watch)).toBe(0);
      // What is open is never cleared out, however old.
      await api.t.admin("update alert set opened_at = $1 where resolved_at is null", [
        new Date(api.now().getTime() - 800 * DAY),
      ]);
      expect(await pruneAlerts(api.watch)).toBe(0);
    });
  });

  test("when the watch stops, a station's health is no longer known", async () => {
    await heard(rack);
    await watch(true);
    const watchedAt = api.now().toISOString();
    api.advance(2 * MINUTE);
    expect((await overview()).watch).toEqual({ at: watchedAt, late: false });
    api.advance(SECOND);
    // What was open stays on show; the light just cannot be trusted to be complete.
    expect(await overview()).toMatchObject({ level: "warning", watch: { at: watchedAt, late: true } });
    expect(await overview(second, org.owner)).toMatchObject({ level: "unknown", alerts: [] });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
