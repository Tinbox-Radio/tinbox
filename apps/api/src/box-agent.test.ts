/**
 * The real box agent against the real API: the program `tinbox-agent` (box/crates/agent) is run
 * as a box runs it, with the API listening on a port of this machine. It proves that the two
 * sides of the contract meet: the Rust agent enrols, signs in and fetches what this API gives.
 *
 * Needs the agent built (`cargo build --release -p tinbox-agent`, or `TINBOX_AGENT_BIN`). Without
 * it these tests are skipped, except where `TINBOX_REQUIRE_AGENT=1` says it must be there (CI).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DayLog, FeedEdition, Clip } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { sha256OfFile } from "@tinbox/media";
import { audioFixture, scratchFolder } from "@tinbox/media/testing";
import { wallTime } from "@tinbox/scheduler";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const WORKSPACE = join(import.meta.dir, "..", "..", "..");

/** Where the agent is: `TINBOX_AGENT_BIN`, or the workspace's own build (release first). */
function findAgentBinary(env: Record<string, string | undefined> = process.env): string | null {
  const named = env["TINBOX_AGENT_BIN"];
  if (named) return existsSync(named) ? named : null;
  const builds = ["release", "debug"].map((profile) => join(WORKSPACE, "target", profile, "tinbox-agent"));
  return builds.find((build) => existsSync(build)) ?? null;
}

const binary = findAgentBinary();
const required = process.env["TINBOX_REQUIRE_AGENT"] === "1";

const ZONE = "Europe/Brussels";
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
const Id = z.object({ id: z.string() });
const Made = z.object({ box: Id, code: z.string() });
const Boxes = z.object({
  boxes: z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      lastSeenAt: z.string().nullable(),
      agentVersion: z.string().nullable(),
    }),
  ),
});
const Overview = z.object({
  days: z.array(z.object({ date: z.string(), version: z.number() })),
  emergency: z.object({ clips: z.number() }),
  editions: z.array(z.object({ editionId: z.string() })),
  files: z.object({ count: z.number(), bytes: z.number() }),
});
const Day = z.object({ log: DayLog });

/** The same value with every instant as a number: the agent writes `...:00Z`, the cloud `...:00.000Z`. */
const instantsAsNumbers = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_key, inner: unknown) =>
    typeof inner === "string" && /^\d{4}-\d{2}-\d{2}T/.test(inner) ? new Date(inner).getTime() : inner,
  );

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};

/** Runs the agent as a box does and waits for it to end. */
const agent = async (...words: string[]): Promise<{ code: number; out: string[]; err: string }> => {
  if (binary === null) throw new Error("no agent");
  // An empty environment: the agent takes nothing from it.
  const child = Bun.spawn([binary, ...words], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: {} });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out: out.split("\n").filter((line) => line !== ""), err };
};

test.skipIf(!required)("the agent is built where it must be", () => {
  expect(binary).not.toBeNull();
});

describe.skipIf(binary === null)("the box agent with the API", () => {
  let api: TestApp;
  let server: ReturnType<typeof Bun.serve>;
  let url: string;
  let org: { orgId: string; owner: Person };
  let station: string;
  let feed: string;
  let box: { id: string; code: string };
  let scratch: { path: string; dispose(): Promise<void> };

  const atStation = (method: string, path: string, body?: unknown) =>
    api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: org.owner.cookie, body });
  const overview = async () => Overview.parse((await atStation("GET", "/playout")).body);
  const folder = (name: string): string => join(scratch.path, name);

  const sync = () =>
    agent(
      "sync",
      "--data",
      folder("data"),
      "--state",
      folder("state"),
      "--media",
      folder("media"),
      "--reserve-mb",
      "0",
    );

  /** Every file in the box's media folder, by its name. */
  const held = async (): Promise<Map<string, number>> => {
    const files = new Map<string, number>();
    for (const fan of await readdir(folder("media"))) {
      if (fan.startsWith(".")) continue;
      for (const name of await readdir(join(folder("media"), fan))) {
        files.set(name, (await stat(join(folder("media"), fan, name))).size);
      }
    }
    return files;
  };

  beforeAll(async () => {
    api = await createTestApp();
    scratch = await scratchFolder();
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => api.app.fetch(request) });
    url = `http://127.0.0.1:${String(server.port)}`;
    org = await api.newOrg("pier");
    station = made(
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "Main", slug: "main", timezone: ZONE },
      }),
    );

    // Three songs with real audio behind them, as the ingest leaves them.
    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    const hits = await library("/categories", { name: "Hits" });
    for (const [index, name] of ["tone.mp3", "tone.flac", "tone.ogg"].entries()) {
      const item = await library("/items", {
        kind: "song",
        title: `Song ${String(index)}`,
        artists: [`Artist ${String(index)}`],
        categoryIds: [hits],
        cues: { inMs: 200, segueMs: 1700, outMs: 1800 },
      });
      const file = await sha256OfFile(audioFixture(name));
      await api.store.put(org.orgId, file.sha256, audioFixture(name));
      const media = newId("media");
      await api.t.admin(
        `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, duration_ms, faults)
         values ($1, $2, $3, $4, '{}'::jsonb, 1, now(), 2000, '{}')`,
        [media, org.orgId, file.sha256, file.bytes],
      );
      await api.t.admin("update item set media_file_id = $1 where id = $2", [media, item]);
    }

    feed = made(await atStation("POST", "/feeds", { name: "News", kind: "news", expectedMs: 2000 }));
    const clock = made(
      await atStation("POST", "/clocks", {
        name: "Day",
        elements: [
          { kind: "bulletin", feedId: feed },
          ...Array.from({ length: 30 }, () => ({ kind: "category", categoryIds: [hits] })),
        ],
      }),
    );
    const template = made(
      await atStation("POST", "/day-templates", { name: "Every day", hours: Array.from({ length: 24 }, () => clock) }),
    );
    expect((await atStation("PUT", "/week", { days: Array.from({ length: 7 }, () => template) })).status).toBe(200);
    expect((await atStation("PUT", "/rules", NO_RULES)).status).toBe(200);
    const today = wallTime(api.now().getTime(), ZONE).day;
    expect((await atStation("POST", "/schedule/generate", { from: today, days: 2 })).status).toBe(200);

    const reply = await atStation("POST", "/boxes", { name: "Rack at the mast" });
    expect(reply.status).toBe(201);
    const { box: one, code } = Made.parse(reply.body);
    box = { id: one.id, code };
  });

  afterAll(async () => {
    await server.stop(true);
    await api.dispose();
    await scratch.dispose();
  });

  test("it says which version it is", async () => {
    const said = await agent("version");
    expect(said.code).toBe(0);
    expect(said.out).toEqual([expect.stringMatching(/^tinbox-agent \d+\.\d+\.\d+ \(\/box\/v1\)$/)]);
  });

  test("a machine that has not enrolled does nothing", async () => {
    const run = await sync();
    expect(run.code).toBe(1);
    expect(run.err).toContain("this box has not enrolled");
    expect(existsSync(folder("media"))).toBe(false);
  });

  test("a code that is not the box's leaves the machine as it was", async () => {
    const refused = await agent("enrol", "--url", url, "--data", folder("data"), "--code", "AAAA-BBBB-CCCC");
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("the cloud does not take this code");
    expect(existsSync(join(folder("data"), "identity.json"))).toBe(false);
  });

  test("with the code from the web app the machine becomes the box", async () => {
    // Typed the way people type: lower case, spaces for dashes.
    const typed = box.code.toLowerCase().replaceAll("-", " ");
    const enrolled = await agent("enrol", "--url", `${url}/`, "--data", folder("data"), "--code", typed);
    expect(enrolled.err).toBe("");
    expect(enrolled.code).toBe(0);
    expect(enrolled.out).toEqual([
      `this machine is now Rack at the mast (${box.id}), a box of station ${station}; who it is, is kept in ${join(folder("data"), "identity.json")}`,
    ]);
    // Who it is, is for the agent's user alone, and the code is not kept.
    const identity = join(folder("data"), "identity.json");
    expect((await stat(identity)).mode & 0o777).toBe(0o600);
    const kept = await readFile(identity, "utf8");
    expect(kept).not.toContain(box.code);
    expect(z.object({ cloud: z.string(), boxId: z.string() }).parse(JSON.parse(kept))).toEqual({
      cloud: url,
      boxId: box.id,
    });
    const listed = Boxes.parse((await atStation("GET", "/boxes")).body).boxes;
    expect(listed).toEqual([expect.objectContaining({ id: box.id, state: "enrolled" })]);
    expect(listed[0]?.agentVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("a machine that is a box is not enrolled again by accident", async () => {
    const again = await agent("enrol", "--url", url, "--data", folder("data"), "--code", box.code);
    expect(again.code).toBe(1);
    expect(again.err).toContain(`this box is enrolled already, as Rack at the mast (${box.id})`);
  });

  test("it fetches everything the station plays and gives it to the engine", async () => {
    const run = await sync();
    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    const stock = await overview();
    expect(stock.files.count).toBe(3);
    expect(run.out[0]).toContain(`Rack at the mast (${box.id}), a box of station ${station}, with the cloud at ${url}`);
    expect(run.out[1]).toBe(`new manifest: ${String(stock.days.length)} days, 3 files, 3 to fetch`);
    expect(run.out.filter((line) => line.startsWith("fetched ")).length).toBe(3);
    expect(run.out.at(-1)).toBe("the box holds everything the cloud wants");

    // Every file is the bytes its name says, and they are the files the cloud lists.
    const files = await held();
    expect(files.size).toBe(stock.files.count);
    expect([...files.values()].reduce((sum, bytes) => sum + bytes, 0)).toBe(stock.files.bytes);
    for (const name of files.keys()) {
      expect((await sha256OfFile(join(folder("media"), name.slice(0, 2), name))).sha256).toBe(name);
    }
    expect(await readdir(join(folder("media"), ".part"))).toEqual([]);

    // The engine's folder holds each listed day at the listed version: the log the cloud made,
    // as the contract spells it.
    expect((await readdir(join(folder("state"), "days"))).toSorted()).toEqual(
      stock.days.map((day) => `${day.date}.json`),
    );
    for (const day of stock.days) {
      const onDisk = DayLog.parse(
        JSON.parse(await readFile(join(folder("state"), "days", `${day.date}.json`), "utf8")),
      );
      expect(onDisk.version).toBe(day.version);
      const { log } = Day.parse((await atStation("GET", `/playout/days/${day.date}`)).body);
      expect(instantsAsNumbers(onDisk)).toEqual(instantsAsNumbers(log));
    }
    const filler = z.array(Clip).parse(JSON.parse(await readFile(join(folder("state"), "filler.json"), "utf8")));
    expect(filler.length).toBe(stock.emergency.clips);
    expect(filler.length).toBe(3);
    // No bulletin yet, so no file of bulletins: to the engine that is the same as none.
    expect(existsSync(join(folder("state"), "editions.json"))).toBe(false);

    const listed = Boxes.parse((await atStation("GET", "/boxes")).body).boxes;
    expect(listed[0]?.lastSeenAt).not.toBeNull();
  });

  test("a box in step fetches nothing", async () => {
    const run = await sync();
    expect(run.code).toBe(0);
    expect(run.out.slice(1)).toEqual([
      expect.stringMatching(/^new manifest: \d+ days, 3 files, 0 to fetch$/),
      "the box holds everything the cloud wants",
    ]);
  });

  test("a bulletin that comes in is fetched and given to the engine", async () => {
    const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${station}/bulletins/${feed}/edition`, {
      cookie: org.owner.cookie,
      bytes: new Uint8Array(await readFile(audioFixture("tone.aiff"))),
      headers: { "x-file-name": "news.aiff" },
    });
    expect(sent.status).toBe(201);
    const stock = await overview();
    expect(stock.editions.length).toBe(1);

    const run = await sync();
    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(run.out).toContain("bulletins are live: 1");
    expect(run.out.filter((line) => line.startsWith("fetched ")).length).toBe(1);
    const editions = z
      .array(FeedEdition)
      .parse(JSON.parse(await readFile(join(folder("state"), "editions.json"), "utf8")));
    expect(editions.map((edition) => edition.editionId)).toEqual(stock.editions.map((edition) => edition.editionId));
    const news = await sha256OfFile(audioFixture("tone.aiff"));
    expect(editions[0]?.clip.sha256).toBe(news.sha256);
    expect((await held()).get(news.sha256)).toBe(news.bytes);
  });

  test("a box whose access is taken away is told so and keeps what it has", async () => {
    expect((await atStation("DELETE", `/boxes/${box.id}`)).status).toBe(200);
    const before = await held();
    const run = await sync();
    expect(run.code).toBe(1);
    expect(run.out.at(-1)).toBe("the cloud does not know this box (any more); playing on with what is here");
    expect(run.err).toContain("the box is not in step with the cloud");
    expect(await held()).toEqual(before);
    expect((await readdir(join(folder("state"), "days"))).length).toBeGreaterThan(0);
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
