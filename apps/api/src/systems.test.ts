import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Challenge, Manifest, TokenReply } from "@tinbox/contract";
import { SYSTEMS, sha256OfFile } from "@tinbox/media";
import { scratchFolder } from "@tinbox/media/testing";
import { wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import {
  BY_ITSELF,
  installMoment,
  nextHourAt,
  ReleaseError,
  releaseSystem,
  withdrawSystem,
} from "./services/systems.ts";
import { createTestApp, newBoxKey, type Person, type TestApp } from "./testing.ts";

const ZONE = "Europe/Brussels";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RUNS = "20261201.aaaaaaa";

const NewSystem = z.object({ version: z.string(), installAt: z.string(), asked: z.boolean() }).nullable();
const SystemUpdate = z
  .object({
    step: z.string(),
    version: z.string().nullable(),
    bytesHere: z.number().nullable(),
    bytes: z.number().nullable(),
    at: z.string(),
  })
  .nullable();
const Box = z.object({
  id: z.string(),
  systemVersion: z.string().nullable(),
  newSystem: NewSystem,
  systemUpdate: SystemUpdate,
});
const Made = z.object({ box: Box, code: z.string() });
const Boxes = z.object({ boxes: z.array(Box) });
const ErrorBody = z.object({ error: z.object({ code: z.string() }) });

describe("when a box takes a new system", () => {
  test("by itself, at four in the station's night once a week has gone by", () => {
    // Released on a Tuesday afternoon: the box takes it the Wednesday after next... at 04:00.
    const released = new Date("2026-12-08T15:20:00Z");
    expect(installMoment(released, null, ZONE).toISOString()).toBe("2026-12-16T03:00:00.000Z");
    expect(BY_ITSELF).toEqual({ afterDays: 7, atHour: 4 });
    // In summer time the same hour is an hour earlier by the world's clock.
    expect(installMoment(new Date("2026-06-02T09:00:00Z"), null, ZONE).toISOString()).toBe("2026-06-10T02:00:00.000Z");
  });

  test("or when a person asked for it, if they asked after it was released", () => {
    const released = new Date("2026-12-08T15:20:00Z");
    const asked = new Date("2026-12-09T10:00:00Z");
    expect(installMoment(released, asked, ZONE)).toEqual(asked);
    // An ask from before this release was for the one before.
    expect(installMoment(released, new Date("2026-12-01T10:00:00Z"), ZONE).toISOString()).toBe(
      "2026-12-16T03:00:00.000Z",
    );
  });

  test("the night hour is found also on a day the clocks change", () => {
    // 29 March 2026: Brussels skips 02:00 to 03:00; 04:00 is still there, at 02:00 UTC.
    expect(new Date(nextHourAt(Date.parse("2026-03-28T23:30:00Z"), 4, ZONE)).toISOString()).toBe(
      "2026-03-29T02:00:00.000Z",
    );
    // An hour a day does not have is the next one it has: 02:00 that morning is 03:00.
    expect(new Date(nextHourAt(Date.parse("2026-03-28T23:30:00Z"), 2, ZONE)).toISOString()).toBe(
      "2026-03-29T01:00:00.000Z",
    );
    // Past the hour today, it is tomorrow's.
    expect(new Date(nextHourAt(Date.parse("2026-12-10T05:00:00Z"), 4, ZONE)).toISOString()).toBe(
      "2026-12-11T03:00:00.000Z",
    );
  });
});

describe("the systems released for boxes", () => {
  let api: TestApp;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let orgId: string;
  let owner: Person;
  let station: string;
  let rack: { id: string; key: ReturnType<typeof newBoxKey> };
  let plain: { id: string; key: ReturnType<typeof newBoxKey> };

  const path = (rest: string) => `/api/orgs/${orgId}/stations/${station}${rest}`;
  const boxes = async () => Boxes.parse((await api.call("GET", path("/boxes"), { cookie: owner.cookie })).body).boxes;
  const boxOf = async (id: string) => {
    const found = (await boxes()).find((one) => one.id === id);
    if (found === undefined) throw new Error(`no box ${id}`);
    return found;
  };
  /** A box made, enrolled and signed in; one that runs from a Tinbox disk names its system. */
  const newBox = async (name: string, systemVersion?: string) => {
    const reply = await api.call("POST", path("/boxes"), { cookie: owner.cookie, body: { name, role: "standby" } });
    expect(reply.status).toBe(201);
    const made = Made.parse(reply.body);
    const key = newBoxKey();
    const enrol = await api.box("POST", "/enrol", {
      body: { code: made.code, publicKey: key.publicKey, agentVersion: "2027.1.0" },
    });
    expect(enrol.status).toBe(200);
    await signIn(made.box.id, key, systemVersion);
    return { id: made.box.id, key };
  };
  const signIn = async (boxId: string, key: ReturnType<typeof newBoxKey>, systemVersion?: string) => {
    const { nonce } = Challenge.parse(await (await api.box("POST", "/challenge", { body: { boxId } })).json());
    const body = { boxId, nonce, signature: key.sign(boxId, nonce), agentVersion: "2027.1.0" };
    const reply = await api.box("POST", "/token", {
      body: systemVersion === undefined ? body : { ...body, systemVersion },
    });
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  const manifestOf = async (box: { id: string; key: ReturnType<typeof newBoxKey> }, systemVersion?: string) => {
    const token = await signIn(box.id, box.key, systemVersion);
    const reply = await api.box("GET", "/manifest", { token });
    expect(reply.status).toBe(200);
    return { manifest: Manifest.parse(await reply.json()), token };
  };
  /** A pretend bundle: what matters here is its bytes and their hash. */
  const bundle = async (name: string, bytes: string) => {
    const file = join(scratch.path, name);
    await writeFile(file, bytes);
    return file;
  };

  beforeAll(async () => {
    api = await createTestApp();
    scratch = await scratchFolder();
    const org = await api.newOrg("systems");
    orgId = org.orgId;
    owner = org.owner;
    const reply = await api.call("POST", `/api/orgs/${orgId}/stations`, {
      cookie: owner.cookie,
      body: { name: "main", slug: "main", timezone: ZONE },
    });
    station = z.object({ id: z.string() }).parse(reply.body).id;
    rack = await newBox("Rack", RUNS);
    plain = await newBox("Plain machine");
  });
  afterAll(async () => {
    await api.dispose();
    await scratch.dispose();
  });

  test("before any is released, no box is offered one", async () => {
    expect((await manifestOf(rack, RUNS)).manifest.system).toBeNull();
    expect((await boxOf(rack.id)).newSystem).toBeNull();
  });

  test("a released system is offered to a box that runs from a Tinbox disk, for its station's night a week on", async () => {
    const file = await bundle("one.raucb", "a system, signed");
    const released = api.now();
    const { release, added } = await releaseSystem(
      { db: api.t.db, store: api.store },
      { path: file, version: "20261211.bbbbbbb" },
      released,
    );
    expect(added).toBe(true);
    expect(release).toEqual({ version: "20261211.bbbbbbb", ...(await sha256OfFile(file)), releasedAt: released });
    expect(await api.store.size(SYSTEMS, release.sha256)).toBe(release.bytes);

    const at = installMoment(released, null, ZONE).toISOString();
    expect(wallTime(Date.parse(at), ZONE).hour).toBe(4);
    expect(Date.parse(at) - released.getTime()).toBeGreaterThanOrEqual(7 * DAY);
    expect((await manifestOf(rack, RUNS)).manifest.system).toEqual({
      version: "20261211.bbbbbbb",
      file: { sha256: release.sha256, sizeBytes: release.bytes },
      installAt: at,
    });
    expect((await boxOf(rack.id)).newSystem).toEqual({ version: "20261211.bbbbbbb", installAt: at, asked: false });
    // A machine that is no Tinbox disk takes no system, and one that runs it already needs none.
    expect((await manifestOf(plain)).manifest.system).toBeNull();
    expect((await boxOf(plain.id)).newSystem).toBeNull();
    expect((await manifestOf(rack, "20261211.bbbbbbb")).manifest.system).toBeNull();
    expect((await boxOf(rack.id)).newSystem).toBeNull();
    await signIn(rack.id, rack.key, RUNS);
  });

  test("the box fetches the bundle like any file, also from where it broke off", async () => {
    const { manifest, token } = await manifestOf(rack, RUNS);
    if (manifest.system === null) throw new Error("no system offered");
    const whole = await api.box("GET", `/files/${manifest.system.file.sha256}`, { token });
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe("a system, signed");
    const rest = await api.box("GET", `/files/${manifest.system.file.sha256}`, {
      token,
      headers: { range: "bytes=10-" },
    });
    expect(rest.status).toBe(206);
    expect(await rest.text()).toBe("signed");
    // Nothing else of the systems' folder is anyone's to fetch.
    expect((await api.box("GET", `/files/${"e".repeat(64)}`, { token })).status).toBe(404);
  });

  test("releasing the same bundle again changes nothing; another under its version is refused", async () => {
    const again = await releaseSystem(
      { db: api.t.db, store: api.store },
      { path: join(scratch.path, "one.raucb"), version: "20261211.bbbbbbb" },
      new Date(api.now().getTime() + HOUR),
    );
    expect(again.added).toBe(false);
    const other = await bundle("other.raucb", "another system");
    const refused = await releaseSystem(
      { db: api.t.db, store: api.store },
      { path: other, version: "20261211.bbbbbbb" },
      api.now(),
    ).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ReleaseError);
    expect(refused).toHaveProperty("code", "version_taken");
  });

  test("a person can have the box take it now, which an admin of another station cannot", async () => {
    const viewer = await api.newMember({ orgId, owner }, "viewer@systems.test", [
      { stationId: station, role: "viewer" },
    ]);
    const refused = await api.call("POST", path(`/boxes/${rack.id}/system`), { cookie: viewer.cookie });
    expect(refused.status).toBe(403);

    api.advance(HOUR);
    const asked = api.now().toISOString();
    const reply = await api.call("POST", path(`/boxes/${rack.id}/system`), { cookie: owner.cookie });
    expect(reply.status).toBe(200);
    expect(Box.parse(reply.body).newSystem).toEqual({
      version: "20261211.bbbbbbb",
      installAt: asked,
      asked: true,
    });
    expect((await manifestOf(rack, RUNS)).manifest.system?.installAt).toBe(asked);
    // Asking again keeps the first moment.
    api.advance(HOUR);
    await api.call("POST", path(`/boxes/${rack.id}/system`), { cookie: owner.cookie });
    expect((await boxOf(rack.id)).newSystem?.installAt).toBe(asked);
    // Nothing to take is said so.
    const none = await api.call("POST", path(`/boxes/${plain.id}/system`), { cookie: owner.cookie });
    expect(none.status).toBe(409);
    expect(ErrorBody.parse(none.body).error.code).toBe("no_new_system");
  });

  test("a system released after the ask waits for its own moment; one withdrawn gives way to the one before", async () => {
    api.advance(HOUR);
    const later = api.now();
    await releaseSystem(
      { db: api.t.db, store: api.store },
      { path: await bundle("two.raucb", "the next system"), version: "20261212.ccccccc" },
      later,
    );
    expect((await manifestOf(rack, RUNS)).manifest.system).toMatchObject({
      version: "20261212.ccccccc",
      installAt: installMoment(later, null, ZONE).toISOString(),
    });
    expect((await boxOf(rack.id)).newSystem?.asked).toBe(false);

    await withdrawSystem(api.t.db, "20261212.ccccccc", api.now());
    expect((await manifestOf(rack, RUNS)).manifest.system?.version).toBe("20261211.bbbbbbb");
    const twice = await withdrawSystem(api.t.db, "20261212.ccccccc", api.now()).catch((error: unknown) => error);
    expect(twice).toHaveProperty("code", "unknown_version");
    expect(api.errors).toEqual([]);
  });

  test("where the box is with a new system is shown as it says it, about the system it concerns", async () => {
    let seq = 0;
    const token = await signIn(rack.id, rack.key, RUNS);
    const says = async (values: Record<string, number>) => {
      const entries = Object.entries(values).map(([metric, value]) => {
        seq += 1;
        return { kind: "reading", seq, at: api.now().toISOString(), source: "box", metric, value };
      });
      const reply = await api.box("POST", "/outbox", {
        token,
        body: { boxId: rack.id, outboxId: "0123456789abcdef", sentAt: api.now().toISOString(), entries },
      });
      expect(reply.status).toBe(200);
    };
    expect((await boxOf(rack.id)).systemUpdate).toBeNull();

    await says({ system_step: 1, system_bytes_here: 6, system_bytes: 16 });
    expect((await boxOf(rack.id)).systemUpdate).toEqual({
      step: "fetching",
      version: "20261211.bbbbbbb",
      bytesHere: 6,
      bytes: 16,
      at: api.now().toISOString(),
    });
    api.advance(60_000);
    await says({ system_step: 3 });
    expect((await boxOf(rack.id)).systemUpdate?.step).toBe("installing");
    // Started from it: the system is the one the box runs now.
    api.advance(60_000);
    await signIn(rack.id, rack.key, "20261211.bbbbbbb");
    await says({ system_step: 4 });
    expect((await boxOf(rack.id)).systemUpdate).toMatchObject({ step: "on_trial", version: "20261211.bbbbbbb" });
    await says({ system_step: 6 });
    expect((await boxOf(rack.id)).systemUpdate?.step).toBe("given_up");
    // Nothing under way, or a step this cloud does not know: nothing shown.
    await says({ system_step: 0 });
    expect((await boxOf(rack.id)).systemUpdate).toBeNull();
    await says({ system_step: 9 });
    expect((await boxOf(rack.id)).systemUpdate).toBeNull();
    await signIn(rack.id, rack.key, RUNS);
  });
});
