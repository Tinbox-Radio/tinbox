import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, LIVE_PLAYED_AT_HEADER, LiveAsk, TokenReply } from "@tinbox/contract";
import { z } from "zod";
import { LIVE, pruneLiveParts } from "./services/live.ts";
import { createTestApp, newBoxKey, TEST_PUBLIC_URL, type Person, type Reply, type TestApp } from "./testing.ts";

const AGENT = "2027.1.0";
const Id = z.object({ id: z.string() });
const Made = z.object({ box: Id, code: z.string() });
const Live = z.strictObject({
  box: z.strictObject({ id: z.string(), name: z.string(), heard: z.boolean() }).nullable(),
  sending: z.boolean(),
});

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};

/** A part of an MP3 stream, as a box sends it: its bytes tell the parts apart. */
const part = (n: number, size = 4000): Uint8Array => new Uint8Array(size).fill(n);

describe("listening to a station live", () => {
  let api: TestApp;
  let orgId: string;
  let owner: Person;
  let viewer: Person;
  let stranger: Person;
  let main: string;
  let bare: string;
  let rack: { id: string; token: string };

  const signIn = async (boxId: string, key: ReturnType<typeof newBoxKey>): Promise<string> => {
    const { nonce } = Challenge.parse(await (await api.box("POST", "/challenge", { body: { boxId } })).json());
    const reply = await api.box("POST", "/token", {
      body: { boxId, nonce, signature: key.sign(boxId, nonce), agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  const newBox = async (station: string, name: string) => {
    const reply = await api.call("POST", `/api/orgs/${orgId}/stations/${station}/boxes`, {
      cookie: owner.cookie,
      body: { name },
    });
    expect(reply.status).toBe(201);
    const { box, code } = Made.parse(reply.body);
    const key = newBoxKey();
    const enrolled = await api.box("POST", "/enrol", { body: { code, publicKey: key.publicKey, agentVersion: AGENT } });
    expect(enrolled.status).toBe(200);
    return { id: box.id, token: await signIn(box.id, key) };
  };

  /** What the box asks every few seconds. */
  const asked = async (token = rack.token): Promise<boolean> => {
    const reply = await api.box("GET", "/live", { token });
    expect(reply.status).toBe(200);
    return LiveAsk.parse(await reply.json()).send;
  };
  /** A part the box sends; the answer says whether to go on. */
  const send = async (
    sound: Uint8Array,
    token = rack.token,
    type = "audio/mpeg",
    playedAt: string | null = null,
  ): Promise<Response> =>
    await api.app.request("/box/v1/live", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": type,
        ...(playedAt === null ? {} : { [LIVE_PLAYED_AT_HEADER]: playedAt }),
      },
      body: sound,
    });
  const sent = async (sound: Uint8Array, playedAt: string | null = null): Promise<boolean> => {
    const reply = await send(sound, rack.token, "audio/mpeg", playedAt);
    expect(reply.status).toBe(200);
    return LiveAsk.parse(await reply.json()).send;
  };
  const status = async (person: Person = viewer, station = main) => {
    const reply = await api.call("GET", `/api/orgs/${orgId}/stations/${station}/live`, { cookie: person.cookie });
    expect(reply.status).toBe(200);
    return Live.parse(reply.body);
  };
  /** One ask of a listener, as the browser's player makes it every second. */
  const ask = async (after: string | null = null, person: Person | null = viewer, station = main): Promise<Response> =>
    await api.app.request(
      `/api/orgs/${orgId}/stations/${station}/live/parts${after === null ? "" : `?after=${after}`}`,
      { headers: person === null ? {} : { cookie: person.cookie, origin: TEST_PUBLIC_URL } },
    );
  /** What a listener got at one ask, and where it asks from next. */
  const heard = async (after: string | null = null): Promise<{ sound: Uint8Array; last: string }> => {
    const reply = await ask(after);
    expect([200, 204]).toContain(reply.status);
    expect(reply.headers.get("cache-control")).toBe("no-store");
    return { sound: new Uint8Array(await reply.arrayBuffer()), last: reply.headers.get("x-live-last") ?? "" };
  };
  /** Until nobody listens: the listener's last move of `listen_until` lies behind. */
  const nobodyListens = () => api.advance(LIVE.listenForMs + 1000);

  beforeAll(async () => {
    api = await createTestApp();
    const org = await api.newOrg("dune");
    orgId = org.orgId;
    owner = org.owner;
    stranger = (await api.newOrg("cove")).owner;
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${orgId}/stations`, {
          cookie: owner.cookie,
          body: { name: slug, slug, timezone: "Europe/Brussels" },
        }),
      );
    main = await station("main");
    bare = await station("bare");
    viewer = await api.newMember(org, "viewer@dune.test", [{ stationId: main, role: "viewer" }]);
    rack = await newBox(main, "Rack");
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("a station without a box has nothing to listen to", async () => {
    expect(await status(owner, bare)).toEqual({ box: null, sending: false });
    expect((await ask(null, owner, bare)).status).toBe(404);
  });

  test("while nobody listens the box is not asked for its sound, and a part it sends anyway is not kept", async () => {
    expect(await asked()).toBe(false);
    expect(await sent(part(1))).toBe(false);
    expect(await status()).toEqual({ box: { id: rack.id, name: "Rack", heard: true }, sending: false });
    const [row] = await api.t.admin("select count(*)::int as parts from live_part");
    expect(row?.["parts"]).toBe(0);
  });

  test("a listener's ask has the box send; until it does there is nothing to give, and nothing waits", async () => {
    const first = await ask();
    expect(first.status).toBe(204);
    expect(first.headers.get("x-live-last")).toBe("");
    expect(await asked()).toBe(true);
    nobodyListens();
    expect(await asked()).toBe(false);
  });

  test("a listener starts at the newest parts and then gets each that follows, once, in order", async () => {
    await ask();
    for (const n of [11, 12, 13, 14]) expect(await sent(part(n))).toBe(true);
    expect(await status()).toMatchObject({ sending: true });
    const lead = await ask();
    expect(lead.status).toBe(200);
    expect(lead.headers.get("content-type")).toBe("audio/mpeg");
    const start = await heard();
    // The newest two it has in hand.
    expect(start.sound).toEqual(new Uint8Array([...part(13), ...part(14)]));

    // Nothing new: nothing given, and it asks from the same place.
    const none = await heard(start.last);
    expect(none.sound.length).toBe(0);
    expect(none.last).toBe(start.last);

    await sent(part(21, 3000));
    await sent(part(22, 3000));
    const next = await heard(start.last);
    expect(next.sound).toEqual(new Uint8Array([...part(21, 3000), ...part(22, 3000)]));
    expect(Number(next.last)).toBeGreaterThan(Number(start.last));
    expect((await heard(next.last)).sound.length).toBe(0);
  });

  test("a listener far behind starts again at the newest", async () => {
    const from = (await heard()).last;
    for (let n = 0; n < LIVE.mostParts + 2; n += 1) await sent(part(100 + n, 100));
    const caught = await heard(from);
    expect(caught.sound).toEqual(new Uint8Array([...part(120, 100), ...part(121, 100)]));
  });

  test("an answer says when the end of its sound played at the box: when its last part came in", async () => {
    const from = (await heard()).last;
    await sent(part(31));
    api.advance(1000);
    await sent(part(32));
    const playedUntil = api.now().toISOString();
    api.advance(300);
    const reply = await ask(from);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("x-live-at")).toBe(playedUntil);
    const last = reply.headers.get("x-live-last") ?? "";
    const none = await ask(last);
    expect(none.status).toBe(204);
    expect(none.headers.get("x-live-at")).toBeNull();
    // A box that does not say when its sound played: nothing is made up.
    expect(reply.headers.get("x-live-from")).toBeNull();
  });

  test("a box that says when each part played has the start of an answer's sound said by its clock", async () => {
    const from = (await heard()).last;
    await sent(part(41), "2027-01-11T08:00:00.250Z");
    await sent(part(42), "2027-01-11T08:00:00.750+00:00");
    const reply = await ask(from);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("x-live-from")).toBe("2027-01-11T08:00:00.250Z");
    expect(await send(part(43), rack.token, "audio/mpeg", "a while ago")).toMatchObject({ status: 400 });
  });

  test("asking says the box should go on, without a write at every ask", async () => {
    nobodyListens();
    await ask();
    const until = async () =>
      String((await api.t.admin(`select listen_until from box where id = '${rack.id}'`))[0]?.["listen_until"]);
    const set = await until();
    api.advance(1000);
    await ask();
    expect(await until()).toBe(set);
    api.advance(LIVE.listenForMs - LIVE.listenAgainWithinMs + 1000);
    await ask();
    expect(await until()).not.toBe(set);
    expect(await asked()).toBe(true);
  });

  test("only the last minute is kept", async () => {
    await sent(part(41));
    api.advance(LIVE.keepMs + 1000);
    await ask();
    // The listener above asked the box; what it sends now pushes out what is older.
    expect(await sent(part(42))).toBe(true);
    const parts = await api.t.admin("select received_at from live_part");
    for (const row of parts) {
      expect(new Date(String(row["received_at"])).getTime()).toBeGreaterThanOrEqual(api.now().getTime() - LIVE.keepMs);
    }
    api.advance(LIVE.keepMs + 1000);
    await pruneLiveParts(api.t.db, api.now());
    const [left] = await api.t.admin("select count(*)::int as parts from live_part");
    expect(left?.["parts"]).toBe(0);
  });

  test("a part is MP3, holds sound and is not too large; where to ask from is a number", async () => {
    await ask();
    expect((await send(part(51), rack.token, "application/json")).status).toBe(400);
    expect((await send(new Uint8Array(0))).status).toBe(400);
    expect((await send(part(52, LIVE.partMostBytes + 1))).status).toBe(400);
    expect((await send(part(53), "not-a-token")).status).toBe(401);
    expect((await api.box("GET", "/live")).status).toBe(401);
    expect((await ask("x")).status).toBe(400);
    expect((await ask("-1")).status).toBe(400);
  });

  test("the sound is the box on air's: a box that stands by is not listened to", async () => {
    const bench = await newBox(main, "Bench");
    nobodyListens();
    await ask();
    expect(await asked()).toBe(true);
    expect(await asked(bench.token)).toBe(false);
  });

  test("anyone who sees the station may listen; nobody else", async () => {
    const path = `/api/orgs/${orgId}/stations/${main}/live`;
    expect((await api.call("GET", path, { cookie: owner.cookie })).status).toBe(200);
    expect((await api.call("GET", path, { cookie: stranger.cookie })).status).toBe(404);
    expect((await api.call("GET", path)).status).toBe(401);
    expect((await ask(null, stranger)).status).toBe(404);
    expect((await ask(null, null)).status).toBe(401);
    expect((await ask(null, viewer, bare)).status).toBe(404);
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
