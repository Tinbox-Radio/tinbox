/**
 * The real box agent against the real API: the program `tinbox-agent` (box/crates/agent) is run
 * as a box runs it, with the API listening on a port of this machine. It proves that the two
 * sides of the contract meet: the Rust agent enrols, signs in and fetches what this API gives,
 * what the real engine (`tinbox-engine`) then plays comes back as plays, the numbers the agent
 * measures on this machine show as the box's health, and what it reads over SNMP from a made-up
 * device on this machine shows as that device's readings.
 *
 * Needs both built (`cargo build --release -p tinbox-agent -p tinbox-engine`, or `TINBOX_AGENT_BIN`
 * and `TINBOX_ENGINE_BIN`). Without the agent these tests are skipped, and without the engine the
 * one that needs it, except where `TINBOX_REQUIRE_AGENT=1` says they must be there (CI).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ANSWERS_METRIC, BoxMetric, DayLog, FeedEdition, Clip } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { sha256OfFile } from "@tinbox/media";
import { audioFixture, scratchFolder } from "@tinbox/media/testing";
import { wallTime } from "@tinbox/scheduler";
import { createSocket } from "node:dgram";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const WORKSPACE = join(import.meta.dir, "..", "..", "..");

/** Where a program of the box is: the variable that names it, or the workspace's own build (release first). */
function findBinary(
  program: string,
  variable: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const named = env[variable];
  if (named) return existsSync(named) ? named : null;
  const builds = ["release", "debug"].map((profile) => join(WORKSPACE, "target", profile, program));
  return builds.find((build) => existsSync(build)) ?? null;
}

const binary = findBinary("tinbox-agent", "TINBOX_AGENT_BIN");
const engineBinary = findBinary("tinbox-engine", "TINBOX_ENGINE_BIN");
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
const Vitals = z.object({
  boxes: z.array(
    z.object({
      id: z.string(),
      health: z
        .object({
          at: z.string(),
          diskFreeBytes: z.number().nullable(),
          diskTotalBytes: z.number().nullable(),
          memoryAvailableBytes: z.number().nullable(),
          memoryTotalBytes: z.number().nullable(),
          temperatureC: z.number().nullable(),
          load1m: z.number().nullable(),
          upSince: z.string().nullable(),
          usbSoundCards: z.number().nullable(),
        })
        .nullable(),
      clock: z.object({ offsetMs: z.number(), checkedAt: z.string() }).nullable(),
    }),
  ),
});

const DeviceSeen = z.object({
  id: z.string(),
  state: z.enum(["answers", "silent", "unknown"]),
  toldAt: z.string().nullable(),
  readings: z.array(
    z.object({ metric: z.string(), value: z.number().nullable(), text: z.string().nullable(), level: z.string() }),
  ),
});
const DevicesSeen = z.object({ devices: z.array(DeviceSeen) });

/** One value as SNMP writes it (BER): its tag, what is in it, all of it, and what comes after it. */
interface Ber {
  tag: number;
  body: Uint8Array;
  whole: Uint8Array;
  rest: Uint8Array;
}

const ber = (bytes: Uint8Array): Ber => {
  const first = bytes[1] ?? 0;
  let length = first;
  let start = 2;
  if (first >= 0x80) {
    // The long form: the length itself in the next few bytes.
    const count = first - 0x80;
    length = 0;
    for (let at = 0; at < count; at += 1) length = length * 256 + (bytes[2 + at] ?? 0);
    start = 2 + count;
  }
  const end = start + length;
  return {
    tag: bytes[0] ?? 0,
    body: bytes.subarray(start, end),
    whole: bytes.subarray(0, end),
    rest: bytes.subarray(end),
  };
};

const tlv = (tag: number, body: readonly number[]): number[] =>
  body.length < 128
    ? [tag, body.length, ...body]
    : [tag, 0x82, Math.floor(body.length / 256), body.length % 256, ...body];

/** A whole number that is not negative, as an INTEGER (0x02) or a Gauge32 (0x42). */
const whole = (tag: number, value: number): number[] => {
  const bytes: number[] = [];
  for (let left = value; left > 0 || bytes.length === 0; left = Math.floor(left / 256)) bytes.unshift(left % 256);
  // A first bit that is set would read as a minus sign.
  if ((bytes[0] ?? 0) >= 0x80) bytes.unshift(0);
  return tlv(tag, bytes);
};

/** An object id as it is written in numbers: 1.3.6.1.2.1.33.1.2.4.0. */
const oidText = (body: Uint8Array): string => {
  const arcs: number[] = [];
  let arc = 0;
  for (const [at, byte] of body.entries()) {
    if (at === 0) {
      arcs.push(Math.floor(byte / 40), byte % 40);
      continue;
    }
    arc = arc * 128 + (byte % 128);
    if (byte < 128) {
      arcs.push(arc);
      arc = 0;
    }
  }
  return arcs.join(".");
};

/**
 * A made-up device that speaks SNMP version 2c on a UDP socket of this machine: it answers a GET
 * with the numbers it has, says "no such instance" for a number it does not have, and says
 * nothing to a question with another community, as a real one does. Just enough of RFC 3416 for
 * a GET. Whoever starts it closes it.
 */
async function madeUpDevice(
  address: string,
  community: string,
  numbers: Record<string, number[]>,
): Promise<{ port: number; asked: () => number; close: () => Promise<void> }> {
  const socket = createSocket("udp4");
  let asked = 0;
  socket.on("message", (datagram, from) => {
    const message = ber(datagram);
    const version = ber(message.body);
    const said = ber(version.rest);
    const pdu = ber(said.rest);
    // 0xa0 is a GET; version 1 in the message is SNMP version 2c.
    if (pdu.tag !== 0xa0 || version.body[0] !== 1 || new TextDecoder().decode(said.body) !== community) return;
    asked += 1;
    const id = ber(pdu.body);
    const names = ber(ber(ber(id.rest).rest).rest);
    const answers: number[] = [];
    for (let rest = names.body; rest.length > 0;) {
      const bind = ber(rest);
      rest = bind.rest;
      const name = ber(bind.body);
      // 0x81 with nothing in it: no such instance.
      answers.push(...tlv(0x30, [...name.whole, ...(numbers[oidText(name.body)] ?? [0x81, 0x00])]));
    }
    // 0xa2 is a response: the question's id, no error (twice 0), and the answers.
    const response = tlv(0xa2, [...id.whole, 2, 1, 0, 2, 1, 0, ...tlv(0x30, answers)]);
    socket.send(Uint8Array.from(tlv(0x30, [...version.whole, ...said.whole, ...response])), from.port, from.address);
  });
  await new Promise<void>((resolve) => {
    socket.bind(0, address, resolve);
  });
  return {
    port: socket.address().port,
    asked: () => asked,
    close: () =>
      new Promise<void>((resolve) => {
        socket.close(() => {
          resolve();
        });
      }),
  };
}

/**
 * An address of this machine on a network: a device is never at the box's own (loopback)
 * address, and the API refuses one there, so the made-up device listens here.
 */
const ownAddress = (): string | null =>
  Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find((one) => one.family === "IPv4" && !one.internal)?.address ?? null;

/** The same value with every instant as a number: the agent writes `...:00Z`, the cloud `...:00.000Z`. */
const instantsAsNumbers = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_key, inner: unknown) =>
    typeof inner === "string" && /^\d{4}-\d{2}-\d{2}T/.test(inner) ? new Date(inner).getTime() : inner,
  );

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};

/** Runs a program of the box as a box does and waits for it to end. */
const program = async (path: string | null, words: string[]): Promise<{ code: number; out: string[]; err: string }> => {
  if (path === null) throw new Error("not built");
  // An empty environment: the box's programs take nothing from it.
  const child = Bun.spawn([path, ...words], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: {} });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out: out.split("\n").filter((line) => line !== ""), err };
};
const agent = (...words: string[]) => program(binary, words);
const engine = (...words: string[]) => program(engineBinary, words);

test.skipIf(!required)("the agent and the engine are built where they must be", () => {
  expect(binary).not.toBeNull();
  expect(engineBinary).not.toBeNull();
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

  /** One pass that also reports what the engine wrote down. */
  const syncAndReport = () =>
    agent(
      "sync",
      "--data",
      folder("data"),
      "--state",
      folder("state"),
      "--media",
      folder("media"),
      "--journal",
      folder("journal"),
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
    const refused = await agent("enrol", "--url", url, "--data", folder("data"), "--code", "BBBBB CCCCC DDDDD");
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("the cloud does not take this code");
    expect(existsSync(join(folder("data"), "identity.json"))).toBe(false);
  });

  test("with the code from the web app the machine becomes the box", async () => {
    // Typed the way people type: lower case, and not always a space where the web app shows one.
    const typed = box.code.toLowerCase().replace(" ", "");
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

  test.skipIf(engineBinary === null)(
    "what the engine plays comes back as plays",
    async () => {
      // The agent is there first: its outbox is new and reports what airs from now on.
      const before = await syncAndReport();
      expect(before.err).toBe("");
      expect(before.code).toBe(0);
      const opened = before.out.find((line) => line.startsWith("reports: "));
      expect(opened).toMatch(/^reports: a new outbox, [0-9a-f]{16}; what airs from now on is reported$/);
      const outbox = /outbox, ([0-9a-f]{16});/.exec(opened ?? "")?.[1] ?? "";
      expect(before.out.at(-1)).toBe("the cloud has everything this box had to report");
      expect((await stat(join(folder("data"), "outbox.db"))).isFile()).toBe(true);

      // The engine plays what the agent fetched, to nobody, for four seconds, and writes down every
      // clip that goes on air and every clip that leaves it.
      const played = await engine(
        "run",
        "--state",
        folder("state"),
        "--media",
        folder("media"),
        "--output",
        "null",
        "--journal",
        folder("journal"),
        "--seconds",
        "4",
      );
      expect(played.err).toBe("");
      expect(played.code).toBe(0);
      expect(played.out.filter((line) => line.includes("failed") || line.startsWith("journal:"))).toEqual([]);
      const leftTheAir = played.out.filter((line) => / (ended|was cut|broke) .* after \d+ ms$/.test(line));
      expect(leftTheAir.length).toBeGreaterThan(0);
      // Every clip that went on air left it: the one on air when the engine stopped was cut there,
      // which is the last thing the engine said before it said it stopped.
      const wentOnAir = played.out.filter((line) => line.includes(" started "));
      expect(wentOnAir.length).toBe(leftTheAir.length);
      expect(played.out.at(-2)).toMatch(/ was cut .* after \d+ ms$/);
      expect(played.out.at(-1)).toMatch(/^stopped: /);
      expect((await readdir(folder("journal"))).toSorted()).toEqual(["0000000001.jsonl"]);

      const after = await syncAndReport();
      expect(after.err).toBe("");
      expect(after.code).toBe(0);
      expect(after.out).toContain(`reports: outbox ${outbox}; entries waiting for the cloud: 0`);
      expect(after.out.at(-1)).toBe("the cloud has everything this box had to report");

      // The cloud holds every line, numbered from one, as the contract spells an entry.
      const clip = {
        seq: z.number(),
        at: z.string(),
        entryId: z.string().nullable(),
        part: z.string(),
        itemId: z.string(),
        editionId: z.string().nullable(),
      };
      const OnAir = z.strictObject({ kind: z.literal("on_air"), ...clip });
      const AsRun = z.strictObject({ kind: z.literal("as_run"), ...clip, playedMs: z.number(), ending: z.string() });
      const Told = z.discriminatedUnion("kind", [OnAir, AsRun]);
      const kept = await api.t.admin(
        "select seq::int as seq, outbox_id, body::text as body from box_entry where box_id = $1 order by seq",
        [box.id],
      );
      expect(kept.map((row) => row["seq"])).toEqual(
        Array.from({ length: wentOnAir.length + leftTheAir.length }, (_, index) => index + 1),
      );
      expect(new Set(kept.map((row) => row["outbox_id"]))).toEqual(new Set([outbox]));
      const told = kept.map((row) => Told.parse(JSON.parse(z.string().parse(row["body"]))));
      const entries = told.filter((entry) => entry.kind === "as_run");
      const starts = told.filter((entry) => entry.kind === "on_air");
      expect(entries.length).toBe(leftTheAir.length);
      const started = api.now().getTime();
      for (const entry of entries) {
        expect(Math.abs(new Date(entry.at).getTime() - started)).toBeLessThan(120_000);
        // The clip the engine's stop cut may have only just begun.
        expect(entry.playedMs).toBeGreaterThanOrEqual(0);
        expect(entry.playedMs).toBeLessThanOrEqual(2000);
        // It was told when it went on air: the same clip at the same instant, in an entry before.
        const { kind: _kind, seq, playedMs: _playedMs, ending: _ending, ...same } = entry;
        const start = starts.find((candidate) => candidate.at === entry.at);
        expect(start).toMatchObject(same);
        expect(start?.seq).toBeLessThan(seq);
      }
      // The newest thing the cloud knows is that the clip on air when the engine stopped was cut:
      // nothing is left on air, and every clip that went on air is a play.
      expect(told.at(-1)).toMatchObject({ kind: "as_run", ending: "trimmed" });
      expect(starts.length).toBe(entries.length);

      // And every one of them is a play at this station, from when it went on air to when the
      // next clip took over: a song of its item, a bulletin of its feed.
      const songs = entries.filter((entry) => entry.editionId === null);
      expect(songs.length).toBeGreaterThan(0);
      const plays = await api.t.admin(
        `select item_id, feed_id, part::text as part, ending::text as ending, source_ref, started_at, ended_at
           from play where org_id = $1 and station_id = $2 and source = 'box' order by started_at`,
        [org.orgId, station],
      );
      const library = await api.t.admin("select id from item where org_id = $1", [org.orgId]);
      const items = new Set(library.map((row) => row["id"]));
      const arrived = await api.t.admin("select id, feed_id from feed_edition where org_id = $1", [org.orgId]);
      const feedOf = new Map(arrived.map((row) => [row["id"], row["feed_id"]]));
      expect(
        plays.map((row) => ({
          itemId: row["item_id"],
          feedId: row["feed_id"],
          part: row["part"],
          ending: row["ending"],
          ref: row["source_ref"],
          startedAt: z.date().parse(row["started_at"]).getTime(),
          endedAt: z.date().parse(row["ended_at"]).getTime(),
        })),
      ).toEqual(
        entries.map((entry) => ({
          itemId: entry.editionId === null ? entry.itemId : null,
          feedId: entry.editionId === null ? null : feedOf.get(entry.editionId),
          part: entry.part,
          ending: entry.ending,
          ref: `${box.id}:${outbox}:${String(entry.seq)}`,
          startedAt: new Date(entry.at).getTime(),
          endedAt: new Date(entry.at).getTime() + entry.playedMs,
        })),
      );
      for (const entry of songs) expect(items.has(entry.itemId)).toBe(true);

      // Nothing is said twice: another pass sends nothing.
      const again = await syncAndReport();
      expect(again.code).toBe(0);
      const [count] = await api.t.admin("select count(*)::int as n from box_entry where box_id = $1", [box.id]);
      expect(count?.["n"]).toBe(told.length);
      // The engine plays in real time, so this test takes as long as it plays.
    },
    30_000,
  );

  test("a box that runs tells the cloud how the machine is doing", async () => {
    if (binary === null) throw new Error("not built");
    const words = ["run", "--data", folder("data"), "--state", folder("state"), "--media", folder("media")];
    const child = Bun.spawn([binary, ...words, "--reserve-mb", "0"], {
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      env: {},
    });
    // It measures at its first step; the numbers are here within a moment.
    let told: z.infer<typeof Vitals>["boxes"][number] | undefined;
    for (let tries = 0; tries < 150 && (told === undefined || told.health === null); tries += 1) {
      await Bun.sleep(100);
      told = Vitals.parse((await atStation("GET", "/boxes")).body).boxes.find((one) => one.id === box.id);
    }
    // Stopped the way the box's service manager stops it.
    child.kill("SIGTERM");
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out.trimEnd().split("\n").at(-1)).toBe("stopped");

    // This machine's own numbers: a disk with room on it, memory, a load, and a start in the past.
    const health = told?.health;
    if (health === null || health === undefined) throw new Error(`no numbers came: ${out}`);
    const now = Date.now();
    expect(Math.abs(new Date(health.at).getTime() - now)).toBeLessThan(120_000);
    expect(health.diskTotalBytes).toBeGreaterThan(0);
    expect(health.diskFreeBytes).toBeGreaterThanOrEqual(0);
    expect(health.diskFreeBytes).toBeLessThanOrEqual(health.diskTotalBytes ?? 0);
    expect(health.memoryTotalBytes).toBeGreaterThan(0);
    expect(health.memoryAvailableBytes).toBeLessThanOrEqual(health.memoryTotalBytes ?? 0);
    expect(health.load1m).toBeGreaterThanOrEqual(0);
    expect(new Date(health.upSince ?? "").getTime()).toBeLessThanOrEqual(now);
    // A machine without a sensor says nothing about heat; one with a sensor says something a machine can be.
    if (health.temperatureC !== null) {
      expect(health.temperatureC).toBeGreaterThan(0);
      expect(health.temperatureC).toBeLessThan(150);
    }
    // How many sound cards on USB this machine has is its own business: the agent says a count.
    expect(health.usbSoundCards).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(health.usbSoundCards)).toBe(true);
    // The box and the cloud are this one machine, so their clocks agree (the test's clock stands
    // still from when it started).
    expect(Math.abs(told?.clock?.offsetMs ?? Number.NaN)).toBeLessThan(120_000);

    // The numbers are kept as the contract spells a reading, by the names the contract knows.
    const kept = await api.t.admin(
      `select body->>'metric' as metric from box_entry
       where box_id = $1 and kind = 'reading' and body->>'source' = 'box' order by seq`,
      [box.id],
    );
    const metrics = kept.map((row) => BoxMetric.parse(row["metric"]));
    expect(metrics.length).toBeGreaterThanOrEqual(6);
    expect(new Set(metrics).size).toBe(metrics.length);
  }, 30_000);

  const address = ownAddress();

  test.skipIf(address === null && !required)(
    "a box that runs reads the station's devices and the cloud shows what it read",
    async () => {
      if (binary === null) throw new Error("not built");
      if (address === null) throw new Error("this machine has no address on a network for the made-up device");
      const COMMUNITY = "ups-Read-4f1c";
      // A UPS on battery with one alarm, and no thermometer in its battery.
      const ups = await madeUpDevice(address, COMMUNITY, {
        "1.3.6.1.2.1.33.1.4.1.0": whole(0x02, 5),
        "1.3.6.1.2.1.33.1.2.1.0": whole(0x02, 2),
        "1.3.6.1.2.1.33.1.2.2.0": whole(0x02, 310),
        "1.3.6.1.2.1.33.1.2.3.0": whole(0x02, 42),
        "1.3.6.1.2.1.33.1.2.4.0": whole(0x02, 87),
        "1.3.6.1.2.1.33.1.4.4.1.5.1": whole(0x02, 35),
        "1.3.6.1.2.1.33.1.6.1.0": whole(0x42, 1),
      });
      try {
        const added = await atStation("POST", "/devices", {
          name: "UPS",
          driver: "ups-rfc1628",
          host: address,
          port: ups.port,
          community: COMMUNITY,
          pollEveryS: 5,
        });
        expect(added.status).toBe(201);
        const device = DeviceSeen.parse(added.body);
        expect(device.state).toBe("unknown");

        const words = ["run", "--data", folder("data"), "--state", folder("state"), "--media", folder("media")];
        const child = Bun.spawn([binary, ...words, "--reserve-mb", "0"], {
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: {},
        });
        // The box reads the device as soon as the manifest lists it, and reports within a few seconds.
        let seen: z.infer<typeof DeviceSeen> | undefined;
        try {
          for (let tries = 0; tries < 200 && seen?.state !== "answers"; tries += 1) {
            await Bun.sleep(100);
            seen = DevicesSeen.parse((await atStation("GET", "/devices")).body).devices.find(
              (one) => one.id === device.id,
            );
          }
        } finally {
          // Stopped the way the box's service manager stops it.
          child.kill("SIGTERM");
        }
        const [out, err, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        expect(err).toBe("");
        expect(code).toBe(0);
        const lines = out.trimEnd().split("\n");
        expect(lines).toContain("devices: reading 1");
        expect(lines.at(-1)).toBe("stopped");
        // The community went to the box in the manifest and from there to the device, and nowhere else.
        expect(out).not.toContain(COMMUNITY);
        expect(ups.asked()).toBeGreaterThan(0);

        if (seen === undefined) throw new Error(`the device never showed: ${out}`);
        const readings = seen.readings;
        const reading = (metric: string) => readings.find((one) => one.metric === metric);
        expect(seen.state).toBe("answers");
        expect(Math.abs(new Date(seen.toldAt ?? "").getTime() - Date.now())).toBeLessThan(120_000);
        // What the numbers mean is the driver's, in the cloud: the box only sent numbers.
        expect(reading("output_source")).toMatchObject({ value: 5, text: "battery", level: "warning" });
        expect(reading("battery_status")).toMatchObject({ value: 2, text: "normal", level: "ok" });
        expect(reading("on_battery_s")).toMatchObject({ value: 310 });
        expect(reading("battery_remaining_min")).toMatchObject({ value: 42, level: "ok" });
        expect(reading("battery_charge_pct")).toMatchObject({ value: 87 });
        expect(reading("output_load_pct")).toMatchObject({ value: 35, level: "ok" });
        expect(reading("alarms")).toMatchObject({ value: 1, level: "warning" });
        // The number the device does not have is not made up.
        expect(reading("battery_temperature_c")).toMatchObject({ value: null, text: null, level: "unknown" });

        // Kept as the contract spells a reading, with the device as its source.
        const kept = await api.t.admin(
          `select body->>'metric' as metric from box_entry
           where box_id = $1 and kind = 'reading' and body->>'source' = $2 order by seq`,
          [box.id, device.id],
        );
        const metrics = kept.map((row) => row["metric"]);
        expect(metrics).toContain(ANSWERS_METRIC);
        expect(metrics).not.toContain("battery_temperature_c");
        expect(new Set(metrics).size).toBe(8);
      } finally {
        await ups.close();
      }
    },
    40_000,
  );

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
