import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, DayLog, EnrolReply, Manifest, OutboxAck, TokenReply } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { sha256OfFile } from "@tinbox/media";
import { audioFixture } from "@tinbox/media/testing";
import { addDays, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { CHALLENGE_SECONDS, ENROL_CODE_HOURS, TOKEN_SECONDS } from "./box-auth.ts";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Box = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(["on_air", "standby"]),
  state: z.enum(["pending", "enrolled", "revoked"]),
  codeExpiresAt: z.string().nullable(),
  enrolledAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  agentVersion: z.string().nullable(),
  systemVersion: z.string().nullable(),
  createdAt: z.string(),
});
const Made = z.object({ box: Box, code: z.string() });
const Boxes = z.object({ boxes: z.array(Box) });
const ErrorBody = z.object({ error: z.object({ code: z.string() }) });
const PlayRow = z.object({
  item_id: z.string().nullable(),
  feed_id: z.string().nullable(),
  part: z.string().nullable(),
  ending: z.string().nullable(),
  started_at: z.date(),
  ended_at: z.date(),
  source: z.string(),
  source_ref: z.string(),
});

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const SONGS = 26;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
const CODE = /^[BCDFGHJKLNPRSTVX]{5} [BCDFGHJKLNPRSTVX]{5} [BCDFGHJKLNPRSTVX]{5}$/;
const AGENT = "2027.1.0";
/** The outbox a box numbers its entries in, and the one it draws after a new disk. */
const OUTBOX = "5f1c0a9e37b24d68";
const NEW_DISK = "c0ffee0000000000c0ffee0000000001";

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};
const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  expect(reply.status).toBe(200);
  return schema.parse(reply.body);
};
const sha = (index: number): string => index.toString(16).padStart(64, "0");
/**
 * A GET as it goes over the wire, and the reply's head and body as they came: what a proxy in
 * front of the API sees, which a `Response` in the test does not tell (it hides how it was framed).
 */
async function rawGet(url: URL, headers: Record<string, string>): Promise<{ head: string[]; body: Buffer }> {
  const { connect } = await import("node:net");
  const port = Number(url.port);
  const lines = [`GET ${url.pathname} HTTP/1.1`, `host: ${url.host}`, "connection: close"];
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
  const raw = await new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    const socket = connect(port, "127.0.0.1", () => socket.write(`${lines.join("\r\n")}\r\n\r\n`));
    socket.on("data", (part: Buffer) => parts.push(part));
    socket.on("end", () => resolve(Buffer.concat(parts)));
    socket.on("error", reject);
  });
  const split = raw.indexOf("\r\n\r\n");
  const head = raw
    .subarray(0, split)
    .toString("latin1")
    .split("\r\n")
    .map((line, index) => (index === 0 ? line : line.toLowerCase()));
  let rest = raw.subarray(split + 4);
  if (!head.includes("transfer-encoding: chunked")) return { head, body: rest };
  // Unframed: each chunk is its length in hex, a line end, the bytes and a line end; 0 ends it.
  const body: Buffer[] = [];
  for (;;) {
    const end = rest.indexOf("\r\n");
    const size = Number.parseInt(rest.subarray(0, end).toString("latin1"), 16);
    if (size === 0) break;
    body.push(rest.subarray(end + 2, end + 2 + size));
    rest = rest.subarray(end + 2 + size + 2);
  }
  return { head, body: Buffer.concat(body) };
}

const codeOf = async (response: Response): Promise<string> => ErrorBody.parse(await response.json()).error.code;

describe("a station's boxes", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let admin: Person;
  let programmer: Person;
  let viewer: Person;
  let elsewhere: Person;
  let songs: string[];
  let realSong: string;
  let tone: { sha256: string; bytes: number };
  let news: string;
  let today: string;
  /** The first box: on air, enrolled in "a box enrols". */
  let rack: { id: string; code: string };
  let rackKey: ReturnType<typeof newBoxKey>;
  /** The second box: standing by. */
  let spare: { id: string; code: string };
  let spareKey: ReturnType<typeof newBoxKey>;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });
  const boxes = async (person = admin) => ok(Boxes, await at(main, person).get("/boxes")).boxes;
  const boxNamed = async (id: string) => {
    const found = (await boxes()).find((one) => one.id === id);
    if (!found) throw new Error(`no box ${id}`);
    return found;
  };

  const enrol = (code: string, key: { publicKey: string }, agentVersion = AGENT) =>
    api.box("POST", "/enrol", { body: { code, publicKey: key.publicKey, agentVersion } });
  const challenge = async (boxId: string) =>
    Challenge.parse(await (await api.box("POST", "/challenge", { body: { boxId } })).json());
  const answer = (boxId: string, nonce: string, signature: string, agentVersion = AGENT) =>
    api.box("POST", "/token", { body: { boxId, nonce, signature, agentVersion } });
  const signIn = async (boxId: string, key: ReturnType<typeof newBoxKey>): Promise<string> => {
    const { nonce } = await challenge(boxId);
    const reply = await answer(boxId, nonce, key.sign(boxId, nonce));
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  /** Sends entries as a box does: under the outbox they are numbered in. */
  /** A batch that leaves a box whose clock is right, unless `sentAt` says otherwise. */
  const send = (as: string, boxId: string, entries: unknown[], outboxId = OUTBOX, sentAt?: string) =>
    api.box("POST", "/outbox", {
      token: as,
      body: { boxId, outboxId, sentAt: sentAt ?? api.now().toISOString(), entries },
    });
  /** The main station's play log, oldest first. */
  const plays = async () =>
    z.array(PlayRow).parse(
      await api.t.admin(
        `select item_id, feed_id, part::text, ending::text, started_at, ended_at, source, source_ref
             from play where station_id = $1 order by started_at`,
        [main],
      ),
    );
  /** What the cloud keeps of a box's reports, as "<seq> <kind>". */
  const kept = async (boxId: string) =>
    (
      await api.t.admin(
        "select seq::int as seq, kind from box_entry where box_id = $1 order by received_at, outbox_id, seq",
        [boxId],
      )
    ).map((row) => `${String(row["seq"])} ${String(row["kind"])}`);
  const manifest = async (token: string) => {
    const reply = await api.box("GET", "/manifest", { token });
    expect(reply.status).toBe(200);
    return { manifest: Manifest.parse(await reply.json()), etag: reply.headers.get("etag") ?? "" };
  };

  /** Stores a file for an item the way the ingest does; with `from`, the bytes go in the store too. */
  const giveAudio = async (itemId: string, file: { sha256: string; bytes: number }, from?: string) => {
    const id = newId("media");
    if (from !== undefined) await api.store.put(org.orgId, file.sha256, from);
    await api.t.admin(
      `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, duration_ms, faults)
       values ($1, $2, $3, $4, '{}'::jsonb, 1, now(), 200000, '{}')`,
      [id, org.orgId, file.sha256, file.bytes],
    );
    await api.t.admin("update item set media_file_id = $1 where id = $2", [id, itemId]);
  };

  beforeAll(async () => {
    api = await createTestApp();
    today = wallTime(api.now().getTime(), ZONE).day;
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
    admin = await api.newMember(org, "admin@pier.test", [{ stationId: main, role: "admin" }]);
    programmer = await api.newMember(org, "programmer@pier.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@pier.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@pier.test", [{ stationId: second, role: "admin" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const hits = await library("/categories", { name: "Hits" });
    songs = [];
    for (let index = 0; index < SONGS; index++) {
      const id = await library("/items", {
        kind: "song",
        title: `Song ${index}`,
        artists: [`Artist ${index}`],
        categoryIds: [hits],
        cues: { inMs: 400, segueMs: 3 * MINUTE - 2000, outMs: 3 * MINUTE },
      });
      await giveAudio(id, { sha256: sha(index + 1), bytes: 1000 + index });
      songs.push(id);
    }
    // One song whose bytes are really in the store: what a box downloads.
    tone = await sha256OfFile(audioFixture("tone.mp3"));
    realSong = await library("/items", {
      kind: "song",
      title: "Tone",
      artists: ["Artist 99"],
      categoryIds: [hits],
      cues: { outMs: 1500 },
    });
    await giveAudio(realSong, tone, audioFixture("tone.mp3"));

    const programming = async (path: string, body: unknown): Promise<string> =>
      made(await at(main, programmer).send("POST", path, body));
    news = await programming("/feeds", { name: "News", kind: "news", expectedMs: 3 * MINUTE });
    const clock = await programming("/clocks", {
      name: "Day",
      elements: [
        { kind: "item", itemId: songs[0], start: { kind: "fixed", offsetMs: 0 } },
        { kind: "bulletin", feedId: news },
        ...Array.from({ length: 22 }, () => ({ kind: "category", categoryIds: [hits] })),
      ],
    });
    const template = await programming("/day-templates", {
      name: "Every day",
      hours: Array.from({ length: 24 }, () => clock),
    });
    expect(
      (await at(main, programmer).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) })).status,
    ).toBe(200);
    expect((await at(main, programmer).send("PUT", "/rules", NO_RULES)).status).toBe(200);
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("made by people", () => {
    test("a station starts without boxes", async () => {
      expect(await boxes()).toEqual([]);
    });

    test("an admin makes a box and reads its code once", async () => {
      const reply = await at(main, admin).send("POST", "/boxes", { name: "  Rack at the mast " });
      expect(reply.status).toBe(201);
      const { box, code } = Made.parse(reply.body);
      rack = { id: box.id, code };
      expect(code).toMatch(CODE);
      expect(box).toMatchObject({
        name: "Rack at the mast",
        // The station's first box is the one on air.
        role: "on_air",
        state: "pending",
        enrolledAt: null,
        revokedAt: null,
        lastSeenAt: null,
        agentVersion: null,
      });
      expect(box.id).toMatch(/^box_[0-9a-z]{26}$/);
      expect(box.codeExpiresAt).toBe(new Date(api.now().getTime() + ENROL_CODE_HOURS * HOUR).toISOString());
    });

    test("the list shows the box, and never its code", async () => {
      const reply = await at(main, viewer).get("/boxes");
      expect(reply.status).toBe(200);
      expect(Boxes.parse(reply.body).boxes.map((one) => one.id)).toEqual([rack.id]);
      expect(JSON.stringify(reply.body)).not.toContain(rack.code);
      const stored = await api.t.admin("select row_to_json(b)::text as row from box b where id = $1", [rack.id]);
      expect(String(stored[0]?.["row"])).not.toContain(rack.code);
      expect(String(stored[0]?.["row"])).not.toContain(rack.code.replaceAll(" ", ""));
    });

    test("a second box stands by", async () => {
      const { box, code } = Made.parse((await at(main, admin).send("POST", "/boxes", { name: "Spare" })).body);
      spare = { id: box.id, code };
      expect(box).toMatchObject({ role: "standby", state: "pending" });
      expect(code).not.toBe(rack.code);
    });

    test("putting the other box on air makes the first stand by, and back", async () => {
      const swapped = ok(Box, await at(main, admin).send("PATCH", `/boxes/${spare.id}`, { role: "on_air" }));
      expect(swapped.role).toBe("on_air");
      expect((await boxes()).map((one) => [one.name, one.role])).toEqual([
        ["Rack at the mast", "standby"],
        ["Spare", "on_air"],
      ]);
      ok(Box, await at(main, admin).send("PATCH", `/boxes/${rack.id}`, { role: "on_air", name: "Rack" }));
      expect((await boxes()).map((one) => [one.name, one.role])).toEqual([
        ["Rack", "on_air"],
        ["Spare", "standby"],
      ]);
    });

    test("a station can have every box standing by", async () => {
      ok(Box, await at(main, admin).send("PATCH", `/boxes/${rack.id}`, { role: "standby" }));
      expect((await boxes()).map((one) => one.role)).toEqual(["standby", "standby"]);
      ok(Box, await at(main, admin).send("PATCH", `/boxes/${rack.id}`, { role: "on_air" }));
    });

    test("only an admin of the station changes its boxes", async () => {
      for (const person of [programmer, viewer]) {
        expect((await at(main, person).send("POST", "/boxes", { name: "Mine" })).status).toBe(403);
        expect((await at(main, person).send("PATCH", `/boxes/${rack.id}`, { name: "Mine" })).status).toBe(403);
        expect((await at(main, person).send("POST", `/boxes/${rack.id}/code`)).status).toBe(403);
        expect((await at(main, person).send("DELETE", `/boxes/${rack.id}`)).status).toBe(403);
      }
      // An admin of another station does not see this one.
      expect((await at(main, elsewhere).get("/boxes")).status).toBe(404);
      expect((await at(main, elsewhere).send("POST", "/boxes", { name: "Mine" })).status).toBe(404);
      // A box is found only at its own station.
      expect((await at(second, elsewhere).send("PATCH", `/boxes/${rack.id}`, { name: "Mine" })).status).toBe(404);
      expect((await at(second, elsewhere).send("DELETE", `/boxes/${rack.id}`)).status).toBe(404);
      expect((await api.call("GET", `/api/orgs/${org.orgId}/stations/${main}/boxes`)).status).toBe(401);
      expect((await boxes()).map((one) => one.name)).toEqual(["Rack", "Spare"]);
    });

    test("a box needs a name, and nothing unknown is taken", async () => {
      for (const body of [
        {},
        { name: "   " },
        { name: "x".repeat(81) },
        { name: "Rack", role: "main" },
        { name: "A", key: "B" },
      ]) {
        expect((await at(main, admin).send("POST", "/boxes", body)).status).toBe(400);
      }
      for (const body of [{}, { name: "" }, { role: "off" }, { state: "revoked" }]) {
        expect((await at(main, admin).send("PATCH", `/boxes/${rack.id}`, body)).status).toBe(400);
      }
      expect((await at(main, admin).send("PATCH", "/boxes/box_00000000000000000000000000", { name: "A" })).status).toBe(
        404,
      );
      expect((await at(main, admin).send("PATCH", "/boxes/not-an-id", { name: "A" })).status).toBe(404);
    });
  });

  describe("a box enrols", () => {
    test("with a code that is not one, or a key that is not one, it is refused", async () => {
      rackKey = newBoxKey();
      // What cannot be a code, and what could be one but is no box's, get one answer.
      const wrong = await enrol("BBBBB CCCCC DDDDD", rackKey);
      expect(wrong.status).toBe(400);
      expect(await codeOf(wrong)).toBe("code_not_valid");
      expect(await codeOf(await enrol("not a code at all", rackKey))).toBe("code_not_valid");
      const badKey = await enrol(rack.code, { publicKey: "A".repeat(42) });
      expect(badKey.status).toBe(400);
      expect(await codeOf(badKey)).toBe("invalid_request");
      expect((await api.box("POST", "/enrol", { body: { code: rack.code } })).status).toBe(400);
      expect((await boxNamed(rack.id)).state).toBe("pending");
    });

    test("with its code, however it is typed, it becomes the box", async () => {
      api.advance(2 * HOUR);
      const reply = await enrol(` ${rack.code.toLowerCase().replaceAll(" ", "-")} `, rackKey);
      expect(reply.status).toBe(200);
      expect(EnrolReply.parse(await reply.json())).toEqual({ boxId: rack.id, stationId: main, name: "Rack" });
      expect(await boxNamed(rack.id)).toMatchObject({
        state: "enrolled",
        enrolledAt: api.now().toISOString(),
        codeExpiresAt: null,
        agentVersion: AGENT,
      });
    });

    test("a code works once", async () => {
      const again = await enrol(rack.code, newBoxKey());
      expect(again.status).toBe(400);
      expect(await codeOf(again)).toBe("code_not_valid");
    });

    test("a code that ran out does not work; a new one does, and the old one never again", async () => {
      api.advance(ENROL_CODE_HOURS * HOUR);
      spareKey = newBoxKey();
      expect(await codeOf(await enrol(spare.code, spareKey))).toBe("code_not_valid");
      expect((await boxNamed(spare.id)).codeExpiresAt).toBeNull();

      const first = ok(Made, await at(main, admin).send("POST", `/boxes/${spare.id}/code`));
      const newer = ok(Made, await at(main, admin).send("POST", `/boxes/${spare.id}/code`));
      expect(newer.code).not.toBe(first.code);
      expect(await codeOf(await enrol(spare.code, spareKey))).toBe("code_not_valid");
      expect(await codeOf(await enrol(first.code, spareKey))).toBe("code_not_valid");
      const reply = await enrol(newer.code, spareKey);
      expect(reply.status).toBe(200);
      expect(EnrolReply.parse(await reply.json()).boxId).toBe(spare.id);
    });

    test("the audit trail says who made, changed and enrolled the boxes, without a code or a key", async () => {
      const rows = await api.t.admin(
        "select action, actor_kind, actor_id, entity_id, coalesce(after::text, '') as after from audit_log where entity_type = 'box' order by at, id",
      );
      const actions = rows.map(
        (row) => `${String(row["action"])} ${String(row["entity_id"]) === rack.id ? "rack" : "spare"}`,
      );
      expect(actions.slice(0, 2)).toEqual(["box.create rack", "box.create spare"]);
      expect(actions).toContain("box.code spare");
      expect(actions.filter((action) => action.startsWith("box.enrol"))).toEqual(["box.enrol rack", "box.enrol spare"]);
      const enrolled = rows.find((row) => row["action"] === "box.enrol");
      expect(enrolled).toMatchObject({ actor_kind: "box", actor_id: rack.id });
      const everything = rows.map((row) => String(row["after"])).join("\n");
      for (const secret of [rack.code, spare.code, rackKey.publicKey, spareKey.publicKey]) {
        expect(everything).not.toContain(secret);
      }
    });
  });

  describe("a box signs in", () => {
    test("by signing a challenge with its own key", async () => {
      const { nonce, expiresAt } = await challenge(rack.id);
      expect(expiresAt).toBe(
        new Date(Math.floor(api.now().getTime() / 1000) * 1000 + CHALLENGE_SECONDS * SECOND).toISOString(),
      );
      const reply = await answer(rack.id, nonce, rackKey.sign(rack.id, nonce), "2027.1.1");
      expect(reply.status).toBe(200);
      const token = TokenReply.parse(await reply.json());
      expect(token.expiresAt).toBe(
        new Date(Math.floor(api.now().getTime() / 1000) * 1000 + TOKEN_SECONDS * SECOND).toISOString(),
      );
      expect(await boxNamed(rack.id)).toMatchObject({ agentVersion: "2027.1.1", lastSeenAt: api.now().toISOString() });
      expect((await api.box("GET", "/manifest", { token: token.token })).status).toBe(200);
    });

    test("and says which system it started, if it runs from a Tinbox disk", async () => {
      const signInSaying = async (systemVersion?: string) => {
        const { nonce } = await challenge(rack.id);
        const signature = rackKey.sign(rack.id, nonce);
        const body = { boxId: rack.id, nonce, signature, agentVersion: AGENT };
        return api.box("POST", "/token", { body: systemVersion === undefined ? body : { ...body, systemVersion } });
      };
      expect((await signInSaying("20261211.d430157")).status).toBe(200);
      expect(await boxNamed(rack.id)).toMatchObject({ systemVersion: "20261211.d430157" });
      // A name a disk cannot have is refused, and changes nothing.
      expect((await signInSaying("Not a version")).status).toBe(400);
      expect(await boxNamed(rack.id)).toMatchObject({ systemVersion: "20261211.d430157" });
      // A machine that is not a Tinbox disk names none.
      expect((await signInSaying()).status).toBe(200);
      expect(await boxNamed(rack.id)).toMatchObject({ systemVersion: null });
    });

    test("another key, another box's challenge or a late answer get nothing", async () => {
      const { nonce } = await challenge(rack.id);
      const stranger = newBoxKey();
      expect((await answer(rack.id, nonce, stranger.sign(rack.id, nonce))).status).toBe(401);
      // The spare's key does not open the rack.
      expect((await answer(rack.id, nonce, spareKey.sign(rack.id, nonce))).status).toBe(401);
      const forSpare = await challenge(spare.id);
      expect((await answer(rack.id, forSpare.nonce, rackKey.sign(rack.id, forSpare.nonce))).status).toBe(401);
      expect((await answer(rack.id, `${nonce}x`, rackKey.sign(rack.id, `${nonce}x`))).status).toBe(401);
      api.advance(CHALLENGE_SECONDS * SECOND);
      expect((await answer(rack.id, nonce, rackKey.sign(rack.id, nonce))).status).toBe(401);
    });

    test("a box that does not exist or has not enrolled looks like any wrong answer", async () => {
      const ghost = "box_00000000000000000000000000";
      const key = newBoxKey();
      const forGhost = await challenge(ghost);
      const refusedGhost = await answer(ghost, forGhost.nonce, key.sign(ghost, forGhost.nonce));
      const pending = Made.parse((await at(second, elsewhere).send("POST", "/boxes", { name: "Not yet" })).body).box.id;
      const forPending = await challenge(pending);
      const refusedPending = await answer(pending, forPending.nonce, key.sign(pending, forPending.nonce));
      const forRack = await challenge(rack.id);
      const refusedRack = await answer(rack.id, forRack.nonce, key.sign(rack.id, forRack.nonce));
      const bodies = [];
      for (const reply of [refusedGhost, refusedPending, refusedRack]) {
        expect(reply.status).toBe(401);
        bodies.push(await reply.text());
      }
      expect(new Set(bodies).size).toBe(1);
    });

    test("what is not a request is refused as one", async () => {
      expect((await api.box("POST", "/challenge", { body: { boxId: "rack" } })).status).toBe(400);
      expect((await api.box("POST", "/token", { body: { boxId: rack.id } })).status).toBe(400);
      const { nonce } = await challenge(rack.id);
      expect((await answer(rack.id, nonce, "too short")).status).toBe(400);
      const huge = await api.box("POST", "/challenge", { body: { boxId: rack.id, padding: "x".repeat(20_000) } });
      expect(huge.status).toBe(400);
      expect(await codeOf(huge)).toBe("too_large");
    });
  });

  describe("a token", () => {
    test("is needed for everything else", async () => {
      for (const [method, path] of [
        ["GET", "/manifest"],
        ["GET", `/days/${today}`],
        ["GET", `/files/${tone.sha256}`],
        ["POST", "/outbox"],
      ] as const) {
        expect((await api.box(method, path)).status).toBe(401);
        expect((await api.box(method, path, { token: "t1.e30.AAAA" })).status).toBe(401);
        expect((await api.box(method, path, { headers: { authorization: "Basic abc" } })).status).toBe(401);
      }
    });

    test("stops working when it expires", async () => {
      const token = await signIn(rack.id, rackKey);
      api.advance((TOKEN_SECONDS - 5) * SECOND);
      expect((await api.box("GET", "/manifest", { token })).status).toBe(200);
      api.advance(5 * SECOND);
      expect((await api.box("GET", "/manifest", { token })).status).toBe(401);
    });

    test("dies with the key it was made for, when the box enrols again", async () => {
      const old = await signIn(spare.id, spareKey);
      const fresh = ok(Made, await at(main, admin).send("POST", `/boxes/${spare.id}/code`));
      // Until the new code is used, the box works on.
      expect((await api.box("GET", "/manifest", { token: old })).status).toBe(200);
      const oldKey = spareKey;
      spareKey = newBoxKey();
      expect((await enrol(fresh.code, spareKey)).status).toBe(200);
      expect((await api.box("GET", "/manifest", { token: old })).status).toBe(401);
      const { nonce } = await challenge(spare.id);
      expect((await answer(spare.id, nonce, oldKey.sign(spare.id, nonce))).status).toBe(401);
      expect((await api.box("GET", "/manifest", { token: await signIn(spare.id, spareKey) })).status).toBe(200);
    });
  });

  describe("what a box should hold", () => {
    let token: string;
    /** The one day with a schedule: the day after the clock's, which the tests before this moved. */
    let planned: string;

    beforeAll(async () => {
      token = await signIn(rack.id, rackKey);
      planned = addDays(wallTime(api.now().getTime(), ZONE).day, 1);
      const generated = await at(main, programmer).send("POST", "/schedule/generate", { from: planned, days: 1 });
      expect(generated.status).toBe(200);
    });

    test("is one list: the days, the emergency list, the bulletins and every file", async () => {
      const { manifest: held } = await manifest(token);
      expect(held.stationId).toBe(main);
      expect(held.playerVersion).toBeNull();
      const now = wallTime(api.now().getTime(), ZONE).day;
      expect(held.days.map((one) => one.date)).toEqual(Array.from({ length: 7 }, (_, offset) => addDays(now, offset)));
      expect(held.days.every((one) => one.version >= 1)).toBe(true);
      expect(held.editions).toEqual([]);
      // Every song that can play is in the emergency list, the one with real audio too.
      expect(held.filler.map((clip) => clip.itemId).toSorted()).toEqual([...songs, realSong].toSorted());
      expect(held.files).toContainEqual({ sha256: tone.sha256, sizeBytes: tone.bytes });
      expect(held.files).toContainEqual({ sha256: sha(1), sizeBytes: 1000 });
      expect(held.files.length).toBe(SONGS + 1);
      expect(held.files.map((file) => file.sha256)).toEqual(held.files.map((file) => file.sha256).toSorted());
    });

    test("comes with a tag that stays while nothing changes, and then costs no body", async () => {
      const first = await manifest(token);
      expect(first.etag).toMatch(/^"[0-9a-f]{64}"$/);
      api.advance(30 * SECOND);
      expect((await manifest(token)).etag).toBe(first.etag);
      const same = await api.box("GET", "/manifest", { token, headers: { "if-none-match": first.etag } });
      expect(same.status).toBe(304);
      expect(same.headers.get("etag")).toBe(first.etag);
      expect(await same.text()).toBe("");
      expect((await api.box("GET", "/manifest", { token, headers: { "if-none-match": '"other"' } })).status).toBe(200);
    });

    test("a bulletin that comes in is in it at once, with its file", async () => {
      const before = await manifest(token);
      const bytes = new TextEncoder().encode("audio news of nine");
      const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
        cookie: programmer.cookie,
        bytes,
        headers: { "x-file-name": "news.mp3" },
      });
      expect(sent.status).toBe(201);
      const after = await manifest(token);
      expect(after.etag).not.toBe(before.etag);
      expect(after.manifest.editions.map((edition) => edition.feedId)).toEqual([news]);
      const edition = after.manifest.editions[0];
      expect(edition?.clip.itemId).toBe(edition?.editionId ?? "");
      expect(after.manifest.files).toContainEqual({ sha256: edition?.clip.sha256 ?? "", sizeBytes: bytes.byteLength });
      // Its bytes are there to fetch.
      const file = await api.box("GET", `/files/${edition?.clip.sha256}`, { token });
      expect(file.status).toBe(200);
      expect(new TextDecoder().decode(await file.bytes())).toBe("audio news of nine");
    });

    test("asking marks the box as seen", async () => {
      api.advance(MINUTE);
      await manifest(token);
      expect((await boxNamed(rack.id)).lastSeenAt).toBe(api.now().toISOString());
    });

    test("a day's log is the one the manifest lists", async () => {
      const { manifest: held } = await manifest(token);
      const tomorrow = held.days.find((one) => one.date === planned);
      if (!tomorrow) throw new Error("the planned day is not listed");
      const reply = await api.box("GET", `/days/${tomorrow.date}`, { token });
      expect(reply.status).toBe(200);
      const log = DayLog.parse(await reply.json());
      expect(log).toMatchObject({ stationId: main, date: tomorrow.date, version: tomorrow.version });
      // 24 hours of a fixed song, the news and 22 songs.
      expect(log.entries.length).toBe(24 * 24);
      const listed = new Set(held.files.map((file) => file.sha256));
      for (const entry of log.entries) if (entry.kind === "clip") expect(listed.has(entry.clip.sha256)).toBe(true);
    });

    test("a day that is not a day, or that no box was ever given, is not found", async () => {
      for (const day of ["tomorrow", "2027-02-30", addDays(today, 40), addDays(today, -40)]) {
        expect((await api.box("GET", `/days/${day}`, { token })).status).toBe(404);
      }
    });

    test("the spare gets the same days and files", async () => {
      const spareToken = await signIn(spare.id, spareKey);
      const forRack = await manifest(token);
      const forSpare = await manifest(spareToken);
      expect(forSpare.manifest).toEqual(forRack.manifest);
      expect(forSpare.etag).toBe(forRack.etag);
    });
  });

  describe("a file", () => {
    let token: string;
    let original: Uint8Array;

    beforeAll(async () => {
      token = await signIn(rack.id, rackKey);
      original = await Bun.file(audioFixture("tone.mp3")).bytes();
    });

    test("comes whole, named by its hash", async () => {
      const reply = await api.box("GET", `/files/${tone.sha256}`, { token });
      expect(reply.status).toBe(200);
      expect(reply.headers.get("content-length")).toBeNull();
      expect(reply.headers.get("content-type")).toBe("application/octet-stream");
      expect(reply.headers.get("accept-ranges")).toBe("bytes");
      expect(reply.headers.get("etag")).toBe(`"${tone.sha256}"`);
      expect(Buffer.compare(await reply.bytes(), original)).toBe(0);
    });

    test("goes on from where a download broke off", async () => {
      const reply = await api.box("GET", `/files/${tone.sha256}`, { token, headers: { range: "bytes=1000-" } });
      expect(reply.status).toBe(206);
      expect(reply.headers.get("content-range")).toBe(`bytes 1000-${tone.bytes - 1}/${tone.bytes}`);
      expect(reply.headers.get("content-length")).toBeNull();
      expect(Buffer.compare(await reply.bytes(), original.subarray(1000))).toBe(0);
      const last = await api.box("GET", `/files/${tone.sha256}`, {
        token,
        headers: { range: `bytes=${tone.bytes - 1}-` },
      });
      expect(last.status).toBe(206);
      expect((await last.bytes()).byteLength).toBe(1);
    });

    test("is streamed, so a long recording is not cut off by a limit on the size of a reply", async () => {
      // Cloud Run refuses a reply of more than 32 MiB that says its length, and lets a streamed
      // one through. The whole of it and the rest of it are both sent as they are read.
      const server = Bun.serve({ port: 0, fetch: api.app.fetch });
      try {
        for (const range of [undefined, "bytes=1000-"]) {
          const { head, body } = await rawGet(new URL(`/box/v1/files/${tone.sha256}`, server.url), {
            authorization: `Bearer ${token}`,
            ...(range === undefined ? {} : { range }),
          });
          expect(head[0]).toBe(range === undefined ? "HTTP/1.1 200 OK" : "HTTP/1.1 206 Partial Content");
          expect(head).toContain("transfer-encoding: chunked");
          expect(head.filter((line) => line.startsWith("content-length:"))).toEqual([]);
          expect(Buffer.compare(body, Buffer.from(original.subarray(range === undefined ? 0 : 1000)))).toBe(0);
        }
      } finally {
        await server.stop(true);
      }
    });

    test("a range past its end is refused with its length; another kind of range gets the whole file", async () => {
      const past = await api.box("GET", `/files/${tone.sha256}`, { token, headers: { range: `bytes=${tone.bytes}-` } });
      expect(past.status).toBe(416);
      expect(past.headers.get("content-range")).toBe(`bytes */${tone.bytes}`);
      for (const range of ["bytes=0-", "bytes=0-99", "bytes=-500", "bytes=5-10,20-30", "chunks=1-"]) {
        const reply = await api.box("GET", `/files/${tone.sha256}`, { token, headers: { range } });
        expect(reply.status).toBe(200);
        expect((await reply.bytes()).byteLength).toBe(tone.bytes);
      }
    });

    test("another organisation's file is not found, even when the store has it", async () => {
      const other = await api.newOrg("quay");
      const flac = await sha256OfFile(audioFixture("tone.flac"));
      await api.store.put(other.orgId, flac.sha256, audioFixture("tone.flac"));
      await api.t.admin(
        `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, duration_ms, faults)
         values ($1, $2, $3, $4, '{}'::jsonb, 1, now(), 2000, '{}')`,
        [newId("media"), other.orgId, flac.sha256, flac.bytes],
      );
      expect((await api.box("GET", `/files/${flac.sha256}`, { token })).status).toBe(404);
      for (const name of ["f".repeat(64), "F".repeat(64), "abc", `${tone.sha256}0`, "..%2F..%2Fetc%2Fpasswd"]) {
        expect((await api.box("GET", `/files/${name}`, { token })).status).toBe(404);
      }
    });

    test("a file the library names and the store lacks is not found, and someone is told", async () => {
      expect(api.errors).toEqual([]);
      expect((await api.box("GET", `/files/${sha(1)}`, { token })).status).toBe(404);
      expect(api.errors.length).toBe(1);
      expect(String(api.errors[0])).toContain("not in the store");
      api.errors.length = 0;
    });
  });

  describe("what a box reports", () => {
    let token: string;
    let spareToken: string;
    let edition: string;
    const T0 = "2027-01-11T06:00:00.000Z";
    const after = (ms: number): string => new Date(Date.parse(T0) + ms).toISOString();
    /** An instant past everything the other tests of this story report. */
    const later = (seq: number): string => after(4000 * MINUTE + seq * MINUTE);

    const aired = (seq: number, over: Record<string, unknown> = {}) => ({
      kind: "as_run",
      seq,
      at: after(seq * 3 * MINUTE),
      entryId: `sen_${seq}`,
      part: "clip",
      itemId: songs[seq % SONGS],
      editionId: null,
      playedMs: 178_000,
      ending: "complete",
      ...over,
    });

    beforeAll(async () => {
      token = await signIn(rack.id, rackKey);
      spareToken = await signIn(spare.id, spareKey);
      edition = (await manifest(token)).manifest.editions[0]?.editionId ?? "";
    });

    test("is kept, and answered with how far the cloud holds it", async () => {
      const reply = await send(token, rack.id, [
        aired(1),
        aired(2, { part: "bulletin", itemId: edition, editionId: edition }),
        { kind: "reading", seq: 3, at: after(0), source: "engine", metric: "clock_offset_ms", value: 0.4 },
        { kind: "alarm", seq: 4, at: after(1), source: "engine", severity: "warning", message: "Output restarted" },
      ]);
      expect(reply.status).toBe(200);
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 4 });
      expect(await kept(rack.id)).toEqual(["1 as_run", "2 as_run", "3 reading", "4 alarm"]);
      expect((await boxNamed(rack.id)).lastSeenAt).toBe(api.now().toISOString());
    });

    test("what aired on the box on air becomes the station's play log: items of the library and bulletins", async () => {
      const rows = await plays();
      expect(rows.length).toBe(2);
      expect(rows[0]).toMatchObject({
        item_id: songs[1],
        feed_id: null,
        part: "clip",
        ending: "complete",
        source: "box",
        source_ref: `${rack.id}:${OUTBOX}:1`,
      });
      expect(rows[0]?.started_at.toISOString()).toBe(after(3 * MINUTE));
      expect(rows[0]?.ended_at.toISOString()).toBe(after(3 * MINUTE + 178_000));
      // A bulletin is a play of its feed: which file it was that day is the box's own record.
      expect(rows[1]).toMatchObject({
        item_id: null,
        feed_id: news,
        part: "bulletin",
        ending: "complete",
        source_ref: `${rack.id}:${OUTBOX}:2`,
      });
      expect(rows[1]?.started_at.toISOString()).toBe(after(6 * MINUTE));
    });

    test("sending it again changes nothing", async () => {
      const reply = await send(token, rack.id, [
        aired(1),
        aired(2, { part: "bulletin", itemId: edition, editionId: edition }),
      ]);
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 4 });
      expect((await kept(rack.id)).length).toBe(4);
      expect((await plays()).length).toBe(2);
      // Also when the box sends something else under a number the cloud already holds.
      await send(token, rack.id, [aired(1, { itemId: songs[5] })]);
      expect((await plays()).map((row) => row.item_id)).toEqual([songs[1] ?? "", null]);
    });

    test("the emergency list counts as played; what is no item of the library, or never sounded, does not", async () => {
      const reply = await send(token, rack.id, [
        aired(5, { entryId: null, part: "filler", ending: "trimmed", playedMs: 40_000 }),
        aired(6, { itemId: "itm_00000000000000000000000000" }),
        aired(7, { playedMs: 0, ending: "failed" }),
        aired(8, { part: "intro" }),
      ]);
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 8 });
      expect((await plays()).map((row) => row.source_ref)).toEqual(
        [1, 2, 5, 8].map((seq) => `${rack.id}:${OUTBOX}:${seq}`),
      );
      expect((await plays()).map((row) => [row.part, row.ending])).toEqual([
        ["clip", "complete"],
        ["bulletin", "complete"],
        ["filler", "trimmed"],
        ["intro", "complete"],
      ]);
      expect((await kept(rack.id)).length).toBe(8);
    });

    test("an older batch that arrives late is kept, and the answer never goes back", async () => {
      await send(token, rack.id, [aired(20)]);
      const late = await send(token, rack.id, [aired(12), aired(13)]);
      expect(OutboxAck.parse(await late.json())).toEqual({ highestSeq: 20 });
      expect((await plays()).length).toBe(7);
    });

    test("a clip that goes on air is kept as told, and is a play only once it has ended", async () => {
      const before = (await plays()).length;
      const started = {
        kind: "on_air",
        seq: 21,
        at: after(63 * MINUTE),
        entryId: "sen_21",
        part: "clip",
        itemId: songs[21 % SONGS],
        editionId: null,
      };
      const reply = await send(token, rack.id, [started]);
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 21 });
      expect((await kept(rack.id)).at(-1)).toBe("21 on_air");
      expect((await plays()).length).toBe(before);
      // What is only known when a clip has ended is no part of its start.
      for (const over of [{ playedMs: 1000 }, { ending: "complete" }, { itemId: "" }, { part: "song" }]) {
        expect((await send(token, rack.id, [{ ...started, seq: 23, ...over }])).status).toBe(400);
      }
      // Three minutes on it has left the air: the same instant, and now how long it played.
      const ended = aired(22, { at: started.at, entryId: started.entryId, itemId: started.itemId });
      expect(OutboxAck.parse(await (await send(token, rack.id, [ended])).json())).toEqual({ highestSeq: 22 });
      const rows = await plays();
      expect(rows.length).toBe(before + 1);
      expect(rows.at(-1)).toMatchObject({ item_id: started.itemId, source_ref: `${rack.id}:${OUTBOX}:22` });
      expect(rows.at(-1)?.started_at.toISOString()).toBe(started.at);
    });

    test("a box standing by is heard, but its plays are not the station's", async () => {
      const before = (await plays()).length;
      const reply = await send(spareToken, spare.id, [aired(1), aired(2)]);
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 2 });
      expect(await kept(spare.id)).toEqual(["1 as_run", "2 as_run"]);
      expect((await plays()).length).toBe(before);
    });

    test("a box reports only for itself, and only what the contract knows", async () => {
      const forOther = await send(token, spare.id, [aired(30)]);
      expect(forOther.status).toBe(400);
      expect(await codeOf(forOther)).toBe("other_box");
      for (const entries of [
        [],
        [aired(31, { kind: "mystery" })],
        [aired(0)],
        [aired(31, { part: "song" })],
        [aired(31, { extra: true })],
        [aired(31, { at: "yesterday" })],
      ]) {
        expect((await send(token, rack.id, entries)).status).toBe(400);
      }
      for (const outboxId of ["", "short", "NOT-HEX-NOT-HEX-0", "0".repeat(33)]) {
        expect((await send(token, rack.id, [aired(31)], outboxId)).status).toBe(400);
      }
      expect((await kept(rack.id)).length).toBe(13);
    });

    test("a box that starts counting again, on a new disk, loses nothing", async () => {
      const before = (await plays()).length;
      const reply = await send(token, rack.id, [aired(1), aired(2, { ending: "trimmed" })], NEW_DISK);
      // The answer is about the new outbox: the old one's numbers are not its numbers.
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 2 });
      expect((await kept(rack.id)).length).toBe(15);
      expect((await plays()).length).toBe(before + 2);
      // And the old outbox is still answered for itself.
      const old = await send(token, rack.id, [aired(20)]);
      expect(OutboxAck.parse(await old.json())).toEqual({ highestSeq: 22 });
    });

    test("a full batch of a thousand entries is taken in one go", async () => {
      const entries = Array.from({ length: 1000 }, (_, index) => aired(100 + index));
      const reply = await send(token, rack.id, entries);
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 1099 });
      expect((await kept(rack.id)).length).toBe(15 + 1000);
      expect((await send(token, rack.id, [...entries, aired(1100)])).status).toBe(400);
    });

    test("a bulletin is a play of its feed, an old one too; what names no bulletin of the station is none", async () => {
      const before = (await plays()).length;
      const bulletin = { itemId: edition, editionId: edition };
      const reply = await send(
        token,
        rack.id,
        [
          aired(3, { ...bulletin, at: later(3), part: "stale_bulletin", playedMs: 61_000, ending: "trimmed" }),
          // An edition the station does not have.
          aired(4, { at: later(4), part: "bulletin", itemId: "fed_none", editionId: "fed_none" }),
          // The part and the edition do not agree: a bulletin that says it is a clip, a clip that says it is a bulletin.
          aired(5, { ...bulletin, at: later(5), part: "clip" }),
          aired(6, { at: later(6), part: "bulletin" }),
          aired(7, { at: later(7), part: "outro", itemId: songs[3] }),
        ],
        NEW_DISK,
      );
      expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: 7 });
      const rows = (await plays()).slice(before);
      expect(rows.map((row) => [row.item_id, row.feed_id, row.part, row.ending])).toEqual([
        [null, news, "stale_bulletin", "trimmed"],
        [songs[3] ?? "", null, "outro", "complete"],
      ]);
      expect(rows[0]?.ended_at.getTime()).toBe(Date.parse(later(3)) + 61_000);
      // Everything it said is kept as it said it, also what is no play.
      expect((await kept(rack.id)).length).toBe(15 + 1000 + 5);
    });
  });

  describe("a box whose access is taken away", () => {
    test("is refused at once, whatever token it holds", async () => {
      const token = await signIn(spare.id, spareKey);
      expect((await api.box("GET", "/manifest", { token })).status).toBe(200);
      const revoked = ok(Box, await at(main, admin).send("DELETE", `/boxes/${spare.id}`));
      expect(revoked).toMatchObject({ state: "revoked", revokedAt: api.now().toISOString() });
      expect((await api.box("GET", "/manifest", { token })).status).toBe(401);
      expect((await send(token, spare.id, [])).status).toBe(401);
      const { nonce } = await challenge(spare.id);
      expect((await answer(spare.id, nonce, spareKey.sign(spare.id, nonce))).status).toBe(401);
    });

    test("stays in the list with what it reported, and cannot be changed or enrolled again", async () => {
      expect(await kept(spare.id)).toEqual(["1 as_run", "2 as_run"]);
      for (const reply of [
        await at(main, admin).send("PATCH", `/boxes/${spare.id}`, { name: "Back" }),
        await at(main, admin).send("POST", `/boxes/${spare.id}/code`),
      ]) {
        expect(reply.status).toBe(409);
        expect(ErrorBody.parse(reply.body).error.code).toBe("box_revoked");
      }
      // Taking it away twice is the same as once.
      expect(ok(Box, await at(main, admin).send("DELETE", `/boxes/${spare.id}`)).state).toBe("revoked");
      expect((await at(main, admin).send("DELETE", "/boxes/box_00000000000000000000000000")).status).toBe(404);
    });

    test("leaves the station free to put a new box on air", async () => {
      ok(Box, await at(main, admin).send("DELETE", `/boxes/${rack.id}`));
      const { box } = Made.parse((await at(main, admin).send("POST", "/boxes", { name: "New rack" })).body);
      expect(box.role).toBe("on_air");
      expect((await boxes()).map((one) => [one.name, one.state, one.role])).toEqual([
        ["Rack", "revoked", "on_air"],
        ["Spare", "revoked", "standby"],
        ["New rack", "pending", "on_air"],
      ]);
    });
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
