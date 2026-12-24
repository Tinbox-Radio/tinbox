import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, OutboxAck, TokenReply, type BoxMetric } from "@tinbox/contract";
import { z } from "zod";
import { KEEP_ENTRIES_DAYS, KEEP_READINGS_DAYS, pruneBoxEntries } from "./services/boxes.ts";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";
import { sendDueNotices, watchOnce } from "./watch.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const GIB = 1024 ** 3;
const AGENT = "2027.1.0";

const Health = z.object({
  at: z.string(),
  diskFreeBytes: z.number().nullable(),
  diskTotalBytes: z.number().nullable(),
  memoryAvailableBytes: z.number().nullable(),
  memoryTotalBytes: z.number().nullable(),
  temperatureC: z.number().nullable(),
  load1m: z.number().nullable(),
  upSince: z.string().nullable(),
  usbSoundCards: z.number().nullable(),
  audioFilesWanted: z.number().nullable(),
  audioFilesMissing: z.number().nullable(),
  audioDaysFit: z.number().nullable(),
});
const Box = z.object({
  id: z.string(),
  name: z.string(),
  state: z.string(),
  lastSeenAt: z.string().nullable(),
  health: Health.nullable(),
  clock: z.object({ offsetMs: z.number(), checkedAt: z.string() }).nullable(),
});
const Made = z.object({ box: Box, code: z.string() });
const Boxes = z.object({ boxes: z.array(Box) });
const Overview = z.object({
  level: z.string(),
  alerts: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      severity: z.string(),
      state: z.string(),
      subject: z.object({ kind: z.string(), id: z.string(), name: z.string() }),
      title: z.string(),
      text: z.string(),
      since: z.string().nullable(),
    }),
  ),
});

/** Numbers by the name of what they measure; the names a box uses are those of `BoxMetric`. */
type Values = Readonly<Record<string, number>>;

/**
 * A box that is well: a quarter of a terabyte half full, memory to spare, cool, up for a week,
 * its sound card in, all its audio here.
 */
const WELL: Record<BoxMetric, number> = {
  disk_free_bytes: 120 * GIB,
  disk_total_bytes: 238 * GIB,
  memory_available_bytes: 6 * GIB,
  memory_total_bytes: 8 * GIB,
  temperature_c: 52.5,
  load_1m: 0.4,
  uptime_s: 7 * 86_400,
  usb_sound_cards: 1,
  audio_files_wanted: 840,
  audio_files_missing: 0,
  audio_days_fit: 7,
  system_step: 0,
  system_bytes_here: 0,
  system_bytes: 0,
};

/** The time of day at the station, as an alert words it. */
const clock = (moment: number): string =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(moment);

/** The mail both people of the station get. */
const toBoth = (subject: string): string[] => [`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`];

const ok = <T extends z.ZodType>(schema: T, reply: Reply, status = 200): z.output<T> => {
  if (reply.status !== status) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

describe("how a box itself is doing", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let admin: Person;
  let viewer: Person;
  /** On air. */
  let mast: BoxHandle;
  /** Standing by. */
  let bench: BoxHandle;

  interface BoxHandle {
    id: string;
    key: ReturnType<typeof newBoxKey>;
    outbox: string;
    seq: number;
  }

  const at = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: person.cookie, body }),
  });
  const seen = async (box: BoxHandle) => {
    const found = ok(Boxes, await at(viewer).get("/boxes")).boxes.find((one) => one.id === box.id);
    if (!found) throw new Error(`no box ${box.id}`);
    return found;
  };

  /** A token of now: a test that moves the clock by hours signs in again, as a box does. */
  const signIn = async (box: BoxHandle): Promise<string> => {
    const asked = await api.box("POST", "/challenge", { body: { boxId: box.id } });
    const { nonce } = Challenge.parse(await asked.json());
    const reply = await api.box("POST", "/token", {
      body: { boxId: box.id, nonce, signature: box.key.sign(box.id, nonce), agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  const enrolled = async (name: string, role: "on_air" | "standby", outbox: string): Promise<BoxHandle> => {
    const made = ok(Made, await at(admin).send("POST", "/boxes", { name, role }), 201);
    const key = newBoxKey();
    const reply = await api.box("POST", "/enrol", {
      body: { code: made.code, publicKey: key.publicKey, agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return { id: made.box.id, key, outbox, seq: 0 };
  };

  /**
   * What a box sends: readings of itself, measured `agoMs` before now, in a batch that leaves
   * now by a clock that is `clockMs` ahead of the cloud's.
   */
  const tells = async (
    box: BoxHandle,
    values: Values,
    options: { agoMs?: number; clockMs?: number; source?: string } = {},
  ): Promise<void> => {
    const measuredAt = new Date(api.now().getTime() - (options.agoMs ?? 0)).toISOString();
    const entries = Object.entries(values).map(([metric, value]) => {
      box.seq += 1;
      return { kind: "reading", seq: box.seq, at: measuredAt, source: options.source ?? "box", metric, value };
    });
    const reply = await api.box("POST", "/outbox", {
      token: await signIn(box),
      body: {
        boxId: box.id,
        outboxId: box.outbox,
        sentAt: new Date(api.now().getTime() + (options.clockMs ?? 0)).toISOString(),
        entries,
      },
    });
    expect(reply.status).toBe(200);
    expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: box.seq });
  };
  /** Both boxes say they are well, now: also what keeps them heard from. */
  const allWell = async (): Promise<void> => {
    await tells(mast, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
    await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
  };

  const watch = () => watchOnce(api.watch, { feeds: "never" });
  const overview = async () => ok(Overview, await at(viewer).get("/monitoring"));
  const mailed = (from: number): string[] =>
    api.mails
      .slice(from)
      .map((mail) => `${mail.to}: ${mail.subject}`)
      .toSorted();
  const kinds = async (): Promise<Record<string, number>> =>
    Object.fromEntries(
      (await api.t.admin("select kind, count(*)::int as n from box_entry group by kind order by kind")).map((row) => [
        String(row["kind"]),
        Number(row["n"]),
      ]),
    );
  const held = async (box: BoxHandle): Promise<string[]> =>
    (await api.t.admin("select source, metric from reading_now where box_id = $1 order by metric", [box.id])).map(
      (row) => `${String(row["source"])}:${String(row["metric"])}`,
    );

  /** When the box last told of a sound card, as its row keeps it. */
  const seenAt = async (box: BoxHandle): Promise<unknown> =>
    (await api.t.admin("select sound_card_seen_at from box where id = $1", [box.id]))[0]?.["sound_card_seen_at"];

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("pier");
    main = ok(
      z.object({ id: z.string() }),
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "Radio Pier", slug: "main", timezone: "Europe/Brussels" },
      }),
      201,
    ).id;
    admin = await api.newMember(org, "admin@pier.test", [{ stationId: main, role: "admin" }]);
    viewer = await api.newMember(org, "viewer@pier.test", [{ stationId: main, role: "viewer" }]);
    mast = await enrolled("Mast", "on_air", "5f1c0a9e37b24d68");
    bench = await enrolled("Bench", "standby", "c0ffee0000000000");
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("what a box tells", () => {
    test("a box that has told nothing has no health, and nothing is said about it", async () => {
      expect(await seen(mast)).toMatchObject({ state: "enrolled", health: null, clock: null });
      expect(await watch()).toMatchObject({ opened: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
    });

    test("is how it stands: the newest of everything it measures, and since when it runs", async () => {
      const now = api.now().getTime();
      await tells(mast, { ...WELL, uptime_s: 3 * 3600 + 20 }, { agoMs: 2 * SECOND });
      expect(await seen(mast)).toMatchObject({
        lastSeenAt: api.now().toISOString(),
        health: {
          at: new Date(now - 2 * SECOND).toISOString(),
          diskFreeBytes: 120 * GIB,
          diskTotalBytes: 238 * GIB,
          memoryAvailableBytes: 6 * GIB,
          memoryTotalBytes: 8 * GIB,
          temperatureC: 52.5,
          load1m: 0.4,
          // To the minute.
          upSince: new Date(Math.floor((now - 2 * SECOND - (3 * 3600 + 20) * SECOND) / MINUTE) * MINUTE).toISOString(),
          usbSoundCards: 1,
          audioFilesWanted: 840,
          audioFilesMissing: 0,
          audioDaysFit: 7,
        },
        clock: { offsetMs: 0, checkedAt: api.now().toISOString() },
      });
      expect((await seen(bench)).health).toBeNull();
      expect(await held(mast)).toEqual(
        Object.keys(WELL)
          .map((metric) => `box:${metric}`)
          .toSorted(),
      );
    });

    test("only what changed is told again, and the rest stands", async () => {
      api.advance(MINUTE);
      await tells(mast, { temperature_c: 58, load_1m: 1.9 });
      expect((await seen(mast)).health).toMatchObject({
        at: api.now().toISOString(),
        temperatureC: 58,
        load1m: 1.9,
        diskFreeBytes: 120 * GIB,
      });
    });

    test("a reading measured before the one held changes nothing, however late it arrives", async () => {
      await tells(mast, { temperature_c: 97 }, { agoMs: 30 * SECOND });
      expect((await seen(mast)).health).toMatchObject({ temperatureC: 58 });
      // Sent again as it was: the same.
      mast.seq -= 1;
      await tells(mast, { temperature_c: 97 }, { agoMs: 30 * SECOND });
      expect((await seen(mast)).health).toMatchObject({ temperatureC: 58 });
    });

    test("of two readings of one thing in a batch, the later one counts", async () => {
      api.advance(MINUTE);
      const token = await signIn(mast);
      const reading = (seq: number, agoMs: number, value: number) => ({
        kind: "reading",
        seq,
        at: new Date(api.now().getTime() - agoMs).toISOString(),
        source: "box",
        metric: "load_1m",
        value,
      });
      const reply = await api.box("POST", "/outbox", {
        token,
        body: {
          boxId: mast.id,
          outboxId: mast.outbox,
          sentAt: api.now().toISOString(),
          entries: [
            reading(mast.seq + 1, 2000, 3.5),
            reading(mast.seq + 2, 8000, 0.2),
            reading(mast.seq + 3, 5000, 0.7),
          ],
        },
      });
      mast.seq += 3;
      expect(reply.status).toBe(200);
      expect((await seen(mast)).health).toMatchObject({ load1m: 3.5 });
    });

    test("a reading Tinbox has no name for is kept as it came, and is no part of how the box stands", async () => {
      const before = await kinds();
      await tells(mast, { fan_rpm: 1200 });
      await tells(mast, { temperature_c: 20 }, { source: "dev_encoder" });
      expect((await kinds())["reading"]).toBe((before["reading"] ?? 0) + 2);
      expect(await held(mast)).toEqual(
        Object.keys(WELL)
          .map((metric) => `box:${metric}`)
          .toSorted(),
      );
      expect((await seen(mast)).health).toMatchObject({ temperatureC: 58 });
    });

    test("a batch says how far the box's clock is off, to the millisecond it arrived", async () => {
      await tells(bench, { load_1m: 0.1 }, { clockMs: -42_250 });
      expect((await seen(bench)).clock).toEqual({ offsetMs: -42_250, checkedAt: api.now().toISOString() });
      await tells(bench, { load_1m: 0.1 }, { clockMs: 300 });
      expect((await seen(bench)).clock).toEqual({ offsetMs: 300, checkedAt: api.now().toISOString() });
    });

    test("a batch without its own time is not one", async () => {
      const reply = await api.box("POST", "/outbox", {
        token: await signIn(mast),
        body: {
          boxId: mast.id,
          outboxId: mast.outbox,
          entries: [
            { kind: "reading", seq: 999, at: api.now().toISOString(), source: "box", metric: "load_1m", value: 1 },
          ],
        },
      });
      expect(reply.status).toBe(400);
    });
  });

  describe("what the watch makes of it", () => {
    test("boxes that are well raise nothing", async () => {
      await allWell();
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
    });

    test("a disk that is nearly full on the box on air is an error, and people are told what it means", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      await tells(mast, { disk_free_bytes: 0.9e9 });
      expect(await watch()).toMatchObject({ opened: 1, notices: 2 });
      const state = await overview();
      expect(state).toMatchObject({
        level: "error",
        alerts: [
          {
            code: "box_disk_low",
            severity: "error",
            state: "open",
            subject: { kind: "box", id: mast.id, name: "Mast" },
            title: 'The disk of box "Mast" is nearly full',
            since: null,
          },
        ],
      });
      expect(state.alerts[0]?.text).toStartWith("900 MB of 256 GB is free.");
      expect(await sendDueNotices(api.watch)).toEqual({ sent: 2, waiting: 0, failed: 0 });
      expect(mailed(before)).toEqual(toBoth('[Radio Pier] Error: The disk of box "Mast" is nearly full'));
    });

    test("it stays one alert while the disk fills further, and nobody is told twice", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      await tells(mast, { disk_free_bytes: 0.8e9 });
      expect(await watch()).toMatchObject({ opened: 0, worse: 0, resolved: 0, notices: 0 });
      const state = await overview();
      expect(state.alerts.length).toBe(1);
      expect(state.alerts[0]?.text).toStartWith("800 MB of 256 GB is free.");
      expect(api.mails.length).toBe(before);
    });

    test("room again is believed after ten minutes of it", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      expect(await watch()).toMatchObject({ resolved: 0 });
      expect((await overview()).alerts[0]).toMatchObject({ code: "box_disk_low", state: "recovering" });
      api.advance(9 * MINUTE + 59 * SECOND);
      await allWell();
      expect(await watch()).toMatchObject({ resolved: 0 });
      api.advance(SECOND);
      await allWell();
      expect(await watch()).toMatchObject({ resolved: 1, notices: 2 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(toBoth('[Radio Pier] Over: The disk of box "Mast" has room again'));
    });

    test("a standby box that runs hot and short of memory is two warnings, never an error", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      await tells(bench, { temperature_c: 99.4, memory_available_bytes: 0.2 * GIB });
      expect(await watch()).toMatchObject({ opened: 2 });
      const state = await overview();
      expect(state.level).toBe("warning");
      expect(state.alerts.map((alert) => `${alert.code} ${alert.severity} ${alert.subject.name}`).toSorted()).toEqual([
        "box_hot warning Bench",
        "box_memory_low warning Bench",
      ]);
      const hot = state.alerts.find((alert) => alert.code === "box_hot");
      expect(hot?.text).toStartWith("Its hottest sensor reads 99 °C.");
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        [
          ...toBoth('[Radio Pier] Warning: Box "Bench" is running hot'),
          ...toBoth('[Radio Pier] Warning: Box "Bench" is running out of memory'),
        ].toSorted(),
      );
    });

    test("a box that goes quiet keeps its alerts as they are: old readings say nothing either way", async () => {
      // Twenty minutes without a word from the bench; the mast keeps telling.
      for (let minute = 0; minute < 20; minute++) {
        api.advance(MINUTE);
        // oxlint-disable-next-line no-await-in-loop
        await tells(mast, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
        // oxlint-disable-next-line no-await-in-loop
        await watch();
      }
      const state = await overview();
      expect(state.alerts.map((alert) => `${alert.code} ${alert.state}`).toSorted()).toEqual([
        "box_hot open",
        "box_memory_low open",
        // The standby box is not heard from: that is its own alert.
        "box_silent open",
      ]);
      await sendDueNotices(api.watch);
    });

    test("a backlog that arrives after an outage opens nothing: it tells of then, not of now", async () => {
      api.advance(MINUTE);
      await tells(mast, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
      // The bench is back and first sends what it measured while its line was down: newer than
      // anything Tinbox holds of it, and from seventeen minutes ago.
      await tells(bench, { ...WELL, disk_free_bytes: GIB }, { agoMs: 17 * MINUTE });
      expect(await watch()).toMatchObject({ opened: 0 });
      const waiting = await overview();
      expect(waiting.alerts.map((alert) => alert.code).toSorted()).toEqual(["box_hot", "box_memory_low", "box_silent"]);
      expect((await seen(bench)).health).toMatchObject({ diskFreeBytes: GIB });

      // Then what it measures now.
      await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
      await watch();
      api.advance(10 * MINUTE);
      await allWell();
      const before = api.mails.length;
      expect(await watch()).toMatchObject({ resolved: 3 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        [
          ...toBoth('[Radio Pier] Over: Box "Bench" has cooled down'),
          ...toBoth('[Radio Pier] Over: Box "Bench" has memory to spare again'),
          ...toBoth('[Radio Pier] Over: Tinbox hears from the standby box "Bench" again'),
        ].toSorted(),
      );
    });

    test("a restart is told once, with when, and is over when the box has run for a quarter of an hour", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      // The mast lost power; it is back and has been up for ninety seconds.
      const started = Math.floor((api.now().getTime() - 90 * SECOND) / MINUTE) * MINUTE;
      await tells(mast, { ...WELL, uptime_s: 90 });
      expect(await watch()).toMatchObject({ opened: 1 });
      expect((await overview()).alerts).toMatchObject([
        {
          code: "box_restarted",
          severity: "warning",
          subject: { name: "Mast" },
          title: 'Box "Mast" restarted',
          since: new Date(started).toISOString(),
        },
      ]);
      // Minute by minute the same restart, never a second alert, for as long as the quarter of an
      // hour since that minute has not passed.
      for (let minute = 1; api.now().getTime() + MINUTE < started + 15 * MINUTE; minute++) {
        api.advance(MINUTE);
        // oxlint-disable-next-line no-await-in-loop
        await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
        // oxlint-disable-next-line no-await-in-loop
        await tells(mast, { ...WELL, uptime_s: 90 + minute * 60 });
        // oxlint-disable-next-line no-await-in-loop
        expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      }
      api.advance(started + 15 * MINUTE - api.now().getTime());
      await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
      await tells(mast, { ...WELL, uptime_s: (api.now().getTime() - started) / 1000 });
      expect(await watch()).toMatchObject({ resolved: 1 });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        [
          ...toBoth('[Radio Pier] Warning: Box "Mast" restarted'),
          ...toBoth('[Radio Pier] Over: Box "Mast" has kept running since it restarted'),
        ].toSorted(),
      );
    });

    test("a clock that runs behind is a warning, an error past a minute, and right again after ten good minutes", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      await tells(mast, { load_1m: 0.3 }, { clockMs: -7400 });
      expect(await watch()).toMatchObject({ opened: 1 });
      const behind = (await overview()).alerts[0];
      expect(behind).toMatchObject({
        code: "box_clock_off",
        severity: "warning",
        title: 'The clock of box "Mast" is off',
      });
      expect(behind?.text).toStartWith("It runs 7 seconds behind.");
      await sendDueNotices(api.watch);

      api.advance(MINUTE);
      await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
      // A reading stamped by a clock an hour behind tells of an hour ago: it says nothing of now.
      await tells(mast, { temperature_c: 99 }, { agoMs: 60 * MINUTE, clockMs: -60 * MINUTE });
      expect(await watch()).toMatchObject({ opened: 0, worse: 1 });
      const hour = await overview();
      expect(hour.alerts.map((alert) => [alert.code, alert.severity])).toEqual([["box_clock_off", "error"]]);
      expect(hour.alerts[0]?.text).toStartWith("It runs 60 minutes behind.");

      api.advance(MINUTE);
      await allWell();
      await watch();
      api.advance(10 * MINUTE);
      await allWell();
      expect(await watch()).toMatchObject({ resolved: 1 });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        [
          ...toBoth('[Radio Pier] Warning: The clock of box "Mast" is off'),
          ...toBoth('[Radio Pier] Error: The clock of box "Mast" is off'),
          ...toBoth('[Radio Pier] Over: The clock of box "Mast" is right again'),
        ].toSorted(),
      );
    });

    test("a sound card pulled from the box on air is an error, with when the box last told of one", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      const had = api.now().getTime();
      expect(await seenAt(mast)).toEqual(new Date(had));
      api.advance(MINUTE);
      await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
      // Only what changed is told ahead of its turn.
      await tells(mast, { usb_sound_cards: 0 }, { agoMs: 5 * SECOND });
      expect((await seen(mast)).health).toMatchObject({ usbSoundCards: 0, temperatureC: 52.5 });
      expect(await seenAt(mast)).toEqual(new Date(had));
      expect(await watch()).toMatchObject({ opened: 1, notices: 2 });
      const state = await overview();
      expect(state).toMatchObject({
        level: "error",
        alerts: [
          {
            code: "box_sound_card_gone",
            severity: "error",
            state: "open",
            subject: { kind: "box", id: mast.id, name: "Mast" },
            title: 'The box on air "Mast" has no sound card any more',
            since: new Date(had).toISOString(),
          },
        ],
      });
      expect(state.alerts[0]?.text).toStartWith(
        `It last told of one at ${clock(had)}. A box plays out of a sound card`,
      );
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(toBoth('[Radio Pier] Error: The box on air "Mast" has no sound card any more'));
    });

    test("it stays one alert while the card is away, and one put back is believed after ten minutes of it", async () => {
      const before = api.mails.length;
      for (let minute = 0; minute < 6; minute++) {
        api.advance(MINUTE);
        // oxlint-disable-next-line no-await-in-loop
        await tells(bench, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
        // oxlint-disable-next-line no-await-in-loop
        await tells(mast, { ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000, usb_sound_cards: 0 });
        // oxlint-disable-next-line no-await-in-loop
        expect(await watch()).toMatchObject({ opened: 0, worse: 0, resolved: 0, notices: 0 });
      }
      api.advance(MINUTE);
      await allWell();
      expect(await watch()).toMatchObject({ resolved: 0 });
      expect((await overview()).alerts[0]).toMatchObject({ code: "box_sound_card_gone", state: "recovering" });
      expect(await seenAt(mast)).toEqual(api.now());
      api.advance(10 * MINUTE);
      await allWell();
      expect(await watch()).toMatchObject({ resolved: 1, notices: 2 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(toBoth('[Radio Pier] Over: The box on air "Mast" has a sound card again'));
    });

    test("a box that never told of a card has lost none, until it has had one", async () => {
      const before = api.mails.length;
      api.advance(MINUTE);
      await allWell();
      // A machine set up beside the system it will replace, with nothing to play out of yet.
      const shadow = await enrolled("Shadow", "standby", "0123456789abcdef");
      const numbers = () => ({ ...WELL, uptime_s: WELL.uptime_s + api.now().getTime() / 1000 });
      await tells(shadow, { ...numbers(), usb_sound_cards: 0 });
      expect((await seen(shadow)).health).toMatchObject({ usbSoundCards: 0 });
      expect(await seenAt(shadow)).toBeNull();
      expect(await watch()).toMatchObject({ opened: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });

      // Its card arrives, and a backlog from before tells of none: that is of then.
      api.advance(MINUTE);
      await allWell();
      await tells(shadow, numbers());
      const had = api.now().getTime();
      await tells(shadow, { usb_sound_cards: 0 }, { agoMs: 30 * SECOND });
      expect(await watch()).toMatchObject({ opened: 0 });

      // Someone takes the card for another machine: now there is one to miss. A standby box, so a warning.
      api.advance(MINUTE);
      await allWell();
      await tells(shadow, { ...numbers(), usb_sound_cards: 0 });
      expect(await watch()).toMatchObject({ opened: 1 });
      expect((await overview()).alerts).toMatchObject([
        {
          code: "box_sound_card_gone",
          severity: "warning",
          subject: { name: "Shadow" },
          title: 'The standby box "Shadow" has no sound card any more',
          since: new Date(had).toISOString(),
        },
      ]);

      // Another machine enrols as this box: what the old one had is nothing it can have lost.
      const again = ok(Made, await at(admin).send("POST", `/boxes/${shadow.id}/code`));
      shadow.key = newBoxKey();
      const reply = await api.box("POST", "/enrol", {
        body: { code: again.code, publicKey: shadow.key.publicKey, agentVersion: AGENT },
      });
      expect(reply.status).toBe(200);
      expect(await seenAt(shadow)).toBeNull();
      api.advance(MINUTE);
      await allWell();
      await tells(shadow, { ...numbers(), usb_sound_cards: 0 });
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect((await overview()).alerts[0]).toMatchObject({ code: "box_sound_card_gone", state: "recovering" });
      expect((await at(admin).send("DELETE", `/boxes/${shadow.id}`)).status).toBe(200);
      expect(await watch()).toMatchObject({ resolved: 1, notices: 0 });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        toBoth('[Radio Pier] Warning: The standby box "Shadow" has no sound card any more'),
      );
    });

    test("a count stamped by a clock that runs ahead is never kept as later than it arrived", async () => {
      api.advance(MINUTE);
      await allWell();
      const before = await seenAt(mast);
      api.advance(MINUTE);
      await tells(mast, { usb_sound_cards: 1 }, { agoMs: -3 * MINUTE });
      expect(before).toEqual(new Date(api.now().getTime() - MINUTE));
      expect(await seenAt(mast)).toEqual(api.now());
      // And one that tells of before what is held turns nothing back.
      await tells(mast, { usb_sound_cards: 2 }, { agoMs: 20 * MINUTE });
      expect(await seenAt(mast)).toEqual(api.now());
      expect(await watch()).toMatchObject({ opened: 0 });
    });

    test("a box whose access is taken away takes its alerts with it, and nobody is told", async () => {
      api.advance(MINUTE);
      await allWell();
      await tells(bench, { temperature_c: 90 });
      expect(await watch()).toMatchObject({ opened: 1 });
      await sendDueNotices(api.watch);
      const before = api.mails.length;
      expect((await at(admin).send("DELETE", `/boxes/${bench.id}`)).status).toBe(200);
      expect(await watch()).toMatchObject({ resolved: 1, notices: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      expect(api.mails.length).toBe(before);
      // What it last measured stays on record.
      expect((await seen(bench)).health).toMatchObject({ temperatureC: 90 });
    });
  });

  describe("what is kept, and for how long", () => {
    test("readings go after five weeks, what aired after thirteen months; how a box stands is not touched", async () => {
      api.advance(MINUTE);
      const token = await signIn(mast);
      const reply = await api.box("POST", "/outbox", {
        token,
        body: {
          boxId: mast.id,
          outboxId: mast.outbox,
          sentAt: api.now().toISOString(),
          entries: [
            {
              kind: "as_run",
              seq: mast.seq + 1,
              at: api.now().toISOString(),
              entryId: null,
              part: "filler",
              itemId: "itm_gone",
              editionId: null,
              playedMs: 1000,
              ending: "complete",
            },
            {
              kind: "alarm",
              seq: mast.seq + 2,
              at: api.now().toISOString(),
              source: "engine",
              severity: "warning",
              message: "Output restarted",
            },
            {
              kind: "on_air",
              seq: mast.seq + 3,
              at: api.now().toISOString(),
              entryId: null,
              part: "filler",
              itemId: "itm_gone",
              editionId: null,
            },
          ],
        },
      });
      mast.seq += 3;
      expect(reply.status).toBe(200);
      await tells(mast, { load_1m: 0.5 });
      const before = await kinds();
      expect(before["reading"]).toBeGreaterThan(100);
      expect(before).toMatchObject({ as_run: 1, alarm: 1, on_air: 1 });
      const standing = await held(mast);

      expect(await pruneBoxEntries(api.watch.db, api.now())).toBe(0);
      // Five weeks on, to the millisecond: every reading but the one that came last has had its time.
      api.advance(KEEP_READINGS_DAYS * DAY);
      expect(await pruneBoxEntries(api.watch.db, api.now())).toBe((before["reading"] ?? 0) - 1);
      expect(await kinds()).toEqual({ alarm: 1, as_run: 1, on_air: 1, reading: 1 });
      api.advance(1);
      // What went on air is kept as long as a reading: once it has ended, what aired says it all.
      expect(await pruneBoxEntries(api.watch.db, api.now())).toBe(2);
      expect(await kinds()).toEqual({ alarm: 1, as_run: 1 });
      expect(await held(mast)).toEqual(standing);

      api.advance((KEEP_ENTRIES_DAYS - KEEP_READINGS_DAYS) * DAY);
      expect(await pruneBoxEntries(api.watch.db, api.now())).toBe(2);
      expect(await kinds()).toEqual({});
      expect(await held(mast)).toEqual(standing);
      // Of how the box stood, the numbers stay; how old they are is theirs to say.
      expect((await seen(mast)).health).toMatchObject({ load1m: 0.5 });
    });

    test("a box that reports again after everything of its outbox went is answered as before", async () => {
      await tells(mast, { load_1m: 0.5 });
      expect(await kinds()).toEqual({ reading: 1 });
    });
  });

  test("a small disk that is full of the days ahead is well, and one that holds only today is not", async () => {
    api.advance(MINUTE);
    const full = { ...WELL, disk_total_bytes: 12e9, disk_free_bytes: 2.1e9 };
    await tells(mast, { ...full, audio_days_fit: 3 });
    await watch();
    expect((await seen(mast)).health).toMatchObject({ audioDaysFit: 3 });
    expect((await overview()).alerts.map((alert) => alert.code)).not.toContain("box_disk_low");

    api.advance(MINUTE);
    await tells(mast, { ...full, audio_days_fit: 1 });
    await watch();
    expect((await overview()).alerts.find((alert) => alert.code === "box_disk_low")).toMatchObject({
      severity: "warning",
      title: 'The disk of box "Mast" is too small',
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
