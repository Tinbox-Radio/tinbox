import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { checkDueStreams } from "@tinbox/monitoring/probe";
import type { ScriptedSound } from "@tinbox/monitoring/testing";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";
import { sendDueNotices, watchOnce } from "./watch.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const Stream = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  checkEveryS: z.number(),
  archived: z.boolean(),
  state: z.enum(["unknown", "ok", "silent", "down"]),
  checkedAt: z.string().nullable(),
  trouble: z.string().nullable(),
  badSince: z.string().nullable(),
  levelDbfs: z.number().nullable(),
  format: z
    .object({
      contentType: z.string().nullable(),
      codec: z.string().nullable(),
      bitrateKbps: z.number().nullable(),
      sampleRate: z.number().nullable(),
      channels: z.number().nullable(),
    })
    .nullable(),
  hearsSilence: z.boolean().nullable(),
  createdAt: z.string(),
});
const Streams = z.object({ streams: z.array(Stream) });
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
const Issues = z.object({ error: z.object({ code: z.string(), issues: z.array(z.object({ message: z.string() })) }) });
const Audit = z.object({ entries: z.array(z.object({ action: z.string(), entityId: z.string() })) });

/** Captures the pretend analyser tells apart by how they start. */
const SOUND: ScriptedSound = { sound: new TextEncoder().encode("audio: the stream") };
const SILENCE: ScriptedSound = { sound: new TextEncoder().encode("silence") };
const NO_DECODER: ScriptedSound = { sound: new TextEncoder().encode("<html: no decoder"), contentType: "audio/aacp" };
const NOT_FOUND: ScriptedSound = { down: "not_found" };

const ok = <T extends z.ZodType>(schema: T, reply: Reply, status = 200): z.output<T> => {
  if (reply.status !== status) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

describe("a station's public streams", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let admin: Person;
  let viewer: Person;
  let elsewhere: Person;
  let live: string;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });
  /** What every stream sounds like from now on. */
  const sounds = (...script: ScriptedSound[]): void =>
    void api.streams.sounds.splice(0, Number.POSITIVE_INFINITY, ...script);
  const streamOf = async (id: string, station = main) => {
    const found = ok(Streams, await at(station, viewer).get("/streams")).streams.find((stream) => stream.id === id);
    if (!found) throw new Error(`no stream ${id}`);
    return found;
  };
  /** The worker's turn: every stream that is due is listened to. */
  const listen = () => checkDueStreams(api.listening);
  const watch = () => watchOnce(api.watch, { feeds: "never" });
  const overview = async () => ok(Overview, await at(main, viewer).get("/monitoring"));
  const mailed = (from: number): string[] =>
    api.mails
      .slice(from)
      .map((mail) => `${mail.to}: ${mail.subject}`)
      .toSorted();

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("pier");
    const station = async (name: string, slug: string): Promise<string> =>
      ok(
        z.object({ id: z.string() }),
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name, slug, timezone: "Europe/Brussels" },
        }),
        201,
      ).id;
    main = await station("Radio Pier", "main");
    second = await station("Pier Gold", "second");
    admin = await api.newMember(org, "admin@pier.test", [{ stationId: main, role: "admin" }]);
    viewer = await api.newMember(org, "viewer@pier.test", [
      { stationId: main, role: "viewer" },
      { stationId: second, role: "programmer" },
    ]);
    elsewhere = await api.newMember(org, "elsewhere@pier.test", [{ stationId: second, role: "admin" }]);
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("adding and changing", () => {
    test("an admin of the station adds a stream; it is listened to every half minute unless told otherwise", async () => {
      const made = ok(
        Stream,
        await at(main, admin).send("POST", "/streams", {
          name: " Radio Pier 192 ",
          url: "http://Stream.Pier.Example:8000/live",
        }),
        201,
      );
      live = made.id;
      expect(made).toMatchObject({
        name: "Radio Pier 192",
        // The address as a player would ask for it.
        url: "http://stream.pier.example:8000/live",
        checkEveryS: 30,
        archived: false,
        state: "unknown",
        checkedAt: null,
        trouble: null,
        format: null,
        hearsSilence: null,
      });
      expect(ok(Streams, await at(main, viewer).get("/streams")).streams).toEqual([made]);
      expect(ok(Streams, await at(second, viewer).get("/streams")).streams).toEqual([]);
    });

    test("only an admin of that station may add, change or listen now", async () => {
      const body = { name: "Mine", url: "https://streams.example.org/mine" };
      // The viewer sees the station; the other station's admin does not.
      expect((await at(main, viewer).send("POST", "/streams", body)).status).toBe(403);
      expect((await at(main, viewer).send("PATCH", `/streams/${live}`, { name: "Mine" })).status).toBe(403);
      expect((await at(main, viewer).send("POST", `/streams/${live}/check`)).status).toBe(403);
      expect((await at(main, elsewhere).send("POST", "/streams", body)).status).toBe(404);
      expect((await at(main, elsewhere).get("/streams")).status).toBe(404);
      // A stream belongs to its station.
      expect((await at(second, elsewhere).send("PATCH", `/streams/${live}`, { name: "Mine" })).status).toBe(404);
      expect((await at(second, elsewhere).send("POST", `/streams/${live}/check`)).status).toBe(404);
      expect(
        (await at(main, admin).send("PATCH", "/streams/str_00000000000000000000000000", { name: "x" })).status,
      ).toBe(404);
      expect((await at(main, admin).send("PATCH", "/streams/nonsense", { name: "x" })).status).toBe(404);
    });

    test("only an address a listener could open is taken", async () => {
      const refused = async (url: unknown): Promise<string> => {
        const reply = await at(main, admin).send("POST", "/streams", { name: "Refused", url });
        return ok(Issues, reply, 400).error.issues[0]?.message ?? "";
      };
      const web = "Must be a web address that starts with http:// or https://.";
      expect(await refused("stream.pier.example/live")).toBe(web);
      expect(await refused("ftp://stream.pier.example/live")).toBe(web);
      expect(await refused("file:///etc/passwd")).toBe(web);
      expect(await refused("")).toBe(web);
      expect(await refused("https://radio:secret@stream.pier.example/live")).toBe(
        "Leave the name and password out: a public stream has none.",
      );
      expect(await refused("http://stream.pier.example:0/live")).toBe("Port 0 is not a port a stream can be on.");
      // Tinbox's own network is not somewhere to listen: by number it is refused here already.
      for (const inside of [
        "http://127.0.0.1:8000/live",
        "http://10.0.0.5/live",
        "http://169.254.169.254/",
        "http://[::1]/live",
      ]) {
        // oxlint-disable-next-line no-await-in-loop
        expect(await refused(inside)).toBe("This address is not on the public internet.");
      }
      expect((await at(main, admin).send("POST", "/streams", { name: "", url: "https://a.example/live" })).status).toBe(
        400,
      );
      expect(
        (
          await at(main, admin).send("POST", "/streams", {
            name: "Fast",
            url: "https://a.example/live",
            checkEveryS: 5,
          })
        ).status,
      ).toBe(400);
      expect((await at(main, admin).send("PATCH", `/streams/${live}`, {})).status).toBe(400);
      expect(ok(Streams, await at(main, viewer).get("/streams")).streams.length).toBe(1);
    });

    test("two streams of a station do not share a name, however it is written", async () => {
      const clash = await at(main, admin).send("POST", "/streams", {
        name: "RADIO  pier 192",
        url: "https://a.example/live",
      });
      expect(clash).toMatchObject({ status: 409, body: { error: { code: "name_taken" } } });
      // Another station may use it.
      const other = ok(
        Stream,
        await at(second, elsewhere).send("POST", "/streams", { name: "Radio Pier 192", url: "https://a.example/gold" }),
        201,
      );
      const low = ok(
        Stream,
        await at(main, admin).send("POST", "/streams", {
          name: "Radio Pier 64",
          url: "https://a.example/low",
          checkEveryS: 60,
        }),
        201,
      );
      const renamed = await at(main, admin).send("PATCH", `/streams/${low.id}`, { name: "Radio Pier 192" });
      expect(renamed).toMatchObject({ status: 409, body: { error: { code: "name_taken" } } });
      // Archived, it gives its name back, and is no longer listed.
      const gone = ok(Stream, await at(main, admin).send("PATCH", `/streams/${low.id}`, { archived: true }));
      expect(gone.archived).toBe(true);
      expect(ok(Streams, await at(main, viewer).get("/streams")).streams.map((stream) => stream.id)).toEqual([live]);
      expect((await at(second, elsewhere).send("PATCH", `/streams/${other.id}`, { archived: true })).status).toBe(200);
    });

    test("a station listens to ten streams at most", async () => {
      for (let n = 2; n <= 10; n += 1) {
        // oxlint-disable-next-line no-await-in-loop
        const made = await at(main, admin).send("POST", "/streams", {
          name: `Extra ${n}`,
          url: `https://a.example/${n}`,
        });
        expect(made.status).toBe(201);
      }
      const eleventh = await at(main, admin).send("POST", "/streams", {
        name: "Extra 11",
        url: "https://a.example/11",
      });
      expect(eleventh).toMatchObject({ status: 409, body: { error: { code: "too_many" } } });
      const extras = ok(Streams, await at(main, viewer).get("/streams")).streams.filter((stream) => stream.id !== live);
      for (const extra of extras) {
        // oxlint-disable-next-line no-await-in-loop
        expect((await at(main, admin).send("PATCH", `/streams/${extra.id}`, { archived: true })).status).toBe(200);
      }
      // An archived stream comes back when there is room for it.
      const [first] = extras;
      const back = ok(Stream, await at(main, admin).send("PATCH", `/streams/${first?.id}`, { archived: false }));
      expect(back).toMatchObject({ archived: false, state: "unknown" });
      expect((await at(main, admin).send("PATCH", `/streams/${back.id}`, { archived: true })).status).toBe(200);
    });

    test("every change is in the audit trail", async () => {
      const audit = ok(
        Audit,
        await api.call("GET", `/api/orgs/${org.orgId}/audit?limit=200`, { cookie: org.owner.cookie }),
      );
      const about = audit.entries.filter((entry) => entry.entityId === live).map((entry) => entry.action);
      expect(about).toEqual(["stream.create"]);
      const actions = new Set(audit.entries.map((entry) => entry.action));
      expect(actions.has("stream.archive")).toBe(true);
      expect(actions.has("stream.update")).toBe(true);
    });
  });

  describe("listening now", () => {
    test("what was heard is shown at once: sound, its level and how the stream is coded", async () => {
      sounds(SOUND);
      const heard = ok(Stream, await at(main, admin).send("POST", `/streams/${live}/check`));
      expect(heard).toMatchObject({
        state: "ok",
        checkedAt: api.now().toISOString(),
        trouble: null,
        badSince: null,
        levelDbfs: -12.19,
        format: { contentType: "audio/mpeg", codec: "mp3", bitrateKbps: 98, sampleRate: 44100, channels: 2 },
        hearsSilence: true,
      });
      expect(api.streams.asked).toEqual(["http://stream.pier.example:8000/live"]);
      expect(await streamOf(live)).toEqual(heard);
    });

    test("not again within ten seconds: it is someone else's server", async () => {
      api.advance(9 * SECOND);
      const again = await at(main, admin).send("POST", `/streams/${live}/check`);
      expect(again).toMatchObject({ status: 409, body: { error: { code: "too_soon" } } });
      expect(api.streams.asked.length).toBe(1);
      api.advance(SECOND);
    });

    test("a silent stream, one that is down, and one Tinbox has no decoder for", async () => {
      sounds(SILENCE, NOT_FOUND, NO_DECODER);
      const silentAt = api.now().toISOString();
      expect(ok(Stream, await at(main, admin).send("POST", `/streams/${live}/check`))).toMatchObject({
        state: "silent",
        levelDbfs: null,
        badSince: silentAt,
        trouble: null,
      });
      api.advance(10 * SECOND);
      expect(ok(Stream, await at(main, admin).send("POST", `/streams/${live}/check`))).toMatchObject({
        state: "down",
        badSince: silentAt,
        trouble:
          "The stream's server says there is no stream at this address. That is what a server says while no encoder is sending to it.",
        // What was heard last stays on show.
        format: { codec: "mp3" },
      });
      api.advance(10 * SECOND);
      expect(ok(Stream, await at(main, admin).send("POST", `/streams/${live}/check`))).toMatchObject({
        state: "ok",
        badSince: null,
        levelDbfs: null,
        format: { contentType: "audio/aacp", codec: null },
        hearsSilence: false,
      });
    });

    test("a stream nobody has listened to for two minutes is not known to be anything", async () => {
      api.advance(2 * MINUTE);
      expect((await streamOf(live)).state).toBe("ok");
      api.advance(SECOND);
      expect(await streamOf(live)).toMatchObject({ state: "unknown", badSince: null });
    });

    test("an archived stream is not listened to", async () => {
      const made = ok(
        Stream,
        await at(main, admin).send("POST", "/streams", { name: "Old", url: "https://a.example/old" }),
        201,
      );
      expect((await at(main, admin).send("PATCH", `/streams/${made.id}`, { archived: true })).status).toBe(200);
      const asked = api.streams.asked.length;
      const reply = await at(main, admin).send("POST", `/streams/${made.id}/check`);
      expect(reply).toMatchObject({ status: 409, body: { error: { code: "archived" } } });
      expect(api.streams.asked.length).toBe(asked);
    });
  });

  describe("the alert", () => {
    test("pulling the stream raises an alert, and a mail, within two minutes", async () => {
      sounds(SOUND);
      expect(await listen()).toMatchObject({ looked: 1, ok: 1 });
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });

      // The encoder is pulled right after a look: the worst moment.
      api.advance(SECOND);
      const pulledAt = api.now().getTime();
      sounds(NOT_FOUND);
      const before = api.mails.length;
      let opened = 0;
      // The worker listens when a stream is due; the watch looks every 15 seconds.
      while (opened === 0 && api.now().getTime() - pulledAt < 5 * MINUTE) {
        api.advance(15 * SECOND);
        // oxlint-disable-next-line no-await-in-loop
        await listen();
        // oxlint-disable-next-line no-await-in-loop
        opened = (await watch()).opened;
        // oxlint-disable-next-line no-await-in-loop
        await sendDueNotices(api.watch);
      }
      expect(opened).toBe(1);
      expect(api.now().getTime() - pulledAt).toBeLessThanOrEqual(2 * MINUTE);
      // One failed look is a hiccup; the second, half a minute later, is an alert.
      expect(api.now().getTime() - pulledAt).toBe(60 * SECOND);

      const state = await overview();
      expect(state).toMatchObject({
        level: "error",
        alerts: [
          {
            code: "stream_off",
            severity: "error",
            state: "open",
            subject: { kind: "stream", id: live, name: "Radio Pier 192" },
            title: 'The stream "Radio Pier 192" cannot be heard',
            // Since the first look that failed.
            since: new Date(pulledAt + 30 * SECOND).toISOString(),
          },
        ],
      });
      expect(state.alerts[0]?.text).toEndWith("Whoever tries to listen to it gets nothing.");
      const subject = '[Radio Pier] Error: The stream "Radio Pier 192" cannot be heard';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);
    });

    test("it stays one alert while the stream is down or silent, and is over a minute after sound is back", async () => {
      const [{ id } = { id: "" }] = (await overview()).alerts;
      const before = api.mails.length;
      // The encoder is back, but sends silence.
      sounds(SILENCE);
      api.advance(30 * SECOND);
      await listen();
      expect(await watch()).toMatchObject({ opened: 0, worse: 0, resolved: 0, notices: 0 });
      expect(await overview()).toMatchObject({
        alerts: [{ id, state: "open", title: 'The stream "Radio Pier 192" is silent' }],
      });
      expect((await overview()).alerts[0]?.text).toBe(
        "The stream plays, but without sound: there is no signal at all. Whoever listens to it hears nothing.",
      );

      sounds(SOUND);
      api.advance(30 * SECOND);
      await listen();
      expect(await watch()).toMatchObject({ resolved: 0 });
      expect(await overview()).toMatchObject({ level: "error", alerts: [{ id, state: "recovering" }] });
      api.advance(30 * SECOND);
      await listen();
      expect(await watch()).toMatchObject({ resolved: 0 });
      api.advance(30 * SECOND);
      await listen();
      expect(await watch()).toMatchObject({ resolved: 1, notices: 2 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      await sendDueNotices(api.watch);
      const subject = '[Radio Pier] Over: The stream "Radio Pier 192" can be heard again';
      expect(mailed(before)).toEqual([`admin@pier.test: ${subject}`, `owner@pier.test: ${subject}`]);
    });

    test("when nobody is listening, nothing is called off and nothing is called over", async () => {
      sounds(NOT_FOUND);
      api.advance(30 * SECOND);
      await listen();
      api.advance(30 * SECOND);
      await listen();
      expect(await watch()).toMatchObject({ opened: 1, notices: 2 });
      // The worker stops. Two minutes on, what it last wrote says nothing about now.
      api.advance(2 * MINUTE + SECOND);
      expect((await streamOf(live)).state).toBe("unknown");
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect((await overview()).alerts.map((alert) => alert.state)).toEqual(["open"]);
    });

    test("a new address starts from nothing known; archiving the stream ends its alert without a mail", async () => {
      await sendDueNotices(api.watch);
      const before = api.mails.length;
      const moved = ok(
        Stream,
        await at(main, admin).send("PATCH", `/streams/${live}`, {
          url: "https://cdn.pier.example/live",
          checkEveryS: 60,
        }),
      );
      expect(moved).toMatchObject({
        url: "https://cdn.pier.example/live",
        checkEveryS: 60,
        state: "unknown",
        checkedAt: null,
        format: null,
      });
      // The alert waits for what the new address sounds like.
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect((await overview()).alerts.length).toBe(1);
      // A change that leaves the address alone keeps what was heard.
      sounds(SOUND);
      expect(await listen()).toMatchObject({ looked: 1, ok: 1 });
      expect(api.streams.asked.at(-1)).toBe("https://cdn.pier.example/live");
      const renamed = ok(Stream, await at(main, admin).send("PATCH", `/streams/${live}`, { name: "Radio Pier" }));
      expect(renamed).toMatchObject({ name: "Radio Pier", state: "ok" });

      sounds(NOT_FOUND);
      expect((await at(main, admin).send("PATCH", `/streams/${live}`, { archived: true })).status).toBe(200);
      expect(await listen()).toMatchObject({ looked: 0 });
      expect(await watch()).toMatchObject({ resolved: 1, notices: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      expect(await sendDueNotices(api.watch)).toEqual({ sent: 0, waiting: 0, failed: 0 });
      expect(api.mails.length).toBe(before);
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
