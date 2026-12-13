import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, LiveAsk, TokenReply } from "@tinbox/contract";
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

/** What a listener reads the sound with. */
const readerOf = (reply: Response) => {
  const body = reply.body;
  if (body === null) throw new Error("the sound has no body");
  return body.getReader();
};

/** The next bytes a listener gets, `bytes` of them. */
const take = async (reader: ReturnType<typeof readerOf>, bytes: number): Promise<Uint8Array> => {
  const got: number[] = [];
  while (got.length < bytes) {
    const { done, value } = await reader.read();
    if (done) break;
    got.push(...value);
  }
  return new Uint8Array(got);
};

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
  const send = async (sound: Uint8Array, token = rack.token, type = "audio/mpeg"): Promise<Response> =>
    await api.app.request("/box/v1/live", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": type },
      body: sound,
    });
  const sent = async (sound: Uint8Array): Promise<boolean> => {
    const reply = await send(sound);
    expect(reply.status).toBe(200);
    return LiveAsk.parse(await reply.json()).send;
  };
  const status = async (person: Person = viewer, station = main) => {
    const reply = await api.call("GET", `/api/orgs/${orgId}/stations/${station}/live`, { cookie: person.cookie });
    expect(reply.status).toBe(200);
    return Live.parse(reply.body);
  };
  /** A listener's request for the sound, as the browser's player makes it. */
  const listen = async (person: Person | null = viewer, station = main): Promise<Response> =>
    await api.app.request(`/api/orgs/${orgId}/stations/${station}/live/sound`, {
      headers: person === null ? {} : { cookie: person.cookie, origin: TEST_PUBLIC_URL },
    });
  /** A listener who comes and goes at once: the box is asked to send for a while. */
  const comeAndGo = async (): Promise<void> => {
    const reply = await listen();
    await reply.body?.cancel();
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
    expect((await listen(owner, bare)).status).toBe(404);
  });

  test("while nobody listens the box is not asked for its sound, and a part it sends anyway is not kept", async () => {
    expect(await asked()).toBe(false);
    expect(await sent(part(1))).toBe(false);
    expect(await status()).toEqual({ box: { id: rack.id, name: "Rack", heard: true }, sending: false });
    const [row] = await api.t.admin("select count(*)::int as parts from live_part");
    expect(row?.["parts"]).toBe(0);
  });

  test("a listener asks the box to send; a box that sends nothing is said to be silent", async () => {
    const listening = listen();
    // The box hears it at its next question.
    let heard = false;
    for (let look = 0; look < 50 && !heard; look += 1) {
      heard = await asked();
      if (!heard) await Bun.sleep(5);
    }
    expect(heard).toBe(true);
    const reply = await listening;
    expect(reply.status).toBe(409);
    expect(await reply.json()).toEqual({ error: { code: "box_silent", message: "The box on air sends no sound." } });
    nobodyListens();
    expect(await asked()).toBe(false);
  });

  test("a listener who comes while the box sends hears the newest parts and then each that follows", async () => {
    const listening = listen();
    let heard = false;
    for (let look = 0; look < 50 && !heard; look += 1) {
      heard = await asked();
      if (!heard) await Bun.sleep(5);
    }
    expect(heard).toBe(true);
    for (const n of [11, 12, 13, 14]) expect(await sent(part(n))).toBe(true);
    const reply = await listening;
    expect(reply.status).toBe(200);
    expect(reply.headers.get("content-type")).toBe("audio/mpeg");
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(await status()).toMatchObject({ sending: true });
    const reader = readerOf(reply);
    // At most three parts it has in hand, from where it started.
    const lead = await take(reader, 3 * 4000);
    const first = lead[0] ?? 0;
    expect(first).toBeGreaterThanOrEqual(11);
    expect(first).toBeLessThanOrEqual(12);
    const leadParts = [...new Set(lead)];
    expect(leadParts.at(-1)).toBeLessThanOrEqual(14);

    // What the box sends next comes after, in order, once each.
    await sent(part(21, 3000));
    await sent(part(22, 3000));
    const rest = await take(reader, (14 - (leadParts.at(-1) ?? 14)) * 4000 + 6000);
    expect(rest.slice(-6000)).toEqual(new Uint8Array([...part(21, 3000), ...part(22, 3000)]));
    await reader.cancel();
  });

  test("a stream ends when the box goes quiet", async () => {
    expect(await sent(part(31))).toBe(true);
    const reply = await listen();
    expect(reply.status).toBe(200);
    const reader = readerOf(reply);
    // Everything it is given, then the end, without the box sending again.
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  });

  test("only the last minute is kept", async () => {
    await sent(part(41));
    api.advance(LIVE.keepMs + 1000);
    await comeAndGo();
    // The listener above came and asked the box; what it sends now pushes out what is older.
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

  test("a part is MP3, holds sound and is not too large", async () => {
    await comeAndGo();
    expect((await send(part(51), rack.token, "application/json")).status).toBe(400);
    expect((await send(new Uint8Array(0))).status).toBe(400);
    expect((await send(part(52, LIVE.partMostBytes + 1))).status).toBe(400);
    expect((await send(part(53), "not-a-token")).status).toBe(401);
    expect((await api.box("GET", "/live")).status).toBe(401);
  });

  test("the sound is the box on air's: a box that stands by is not listened to", async () => {
    const bench = await newBox(main, "Bench");
    nobodyListens();
    const listening = listen();
    let rackAsked = false;
    for (let look = 0; look < 50 && !rackAsked; look += 1) {
      rackAsked = await asked();
      if (!rackAsked) await Bun.sleep(5);
    }
    expect(rackAsked).toBe(true);
    expect(await asked(bench.token)).toBe(false);
    await sent(part(61));
    const reply = await listening;
    expect(reply.status).toBe(200);
    await reply.body?.cancel();
  });

  test("anyone who sees the station may listen; nobody else", async () => {
    const path = `/api/orgs/${orgId}/stations/${main}/live`;
    expect((await api.call("GET", path, { cookie: owner.cookie })).status).toBe(200);
    expect((await api.call("GET", path, { cookie: stranger.cookie })).status).toBe(404);
    expect((await api.call("GET", path)).status).toBe(401);
    expect((await listen(stranger)).status).toBe(404);
    expect((await listen(null)).status).toBe(401);
    expect((await listen(viewer, bare)).status).toBe(404);
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
