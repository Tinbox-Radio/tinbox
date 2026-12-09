import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { newId } from "@tinbox/db";
import { org, station, stream } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import type { Analyzer } from "@tinbox/media";
import { contentAnalyzer, scratchFolder } from "@tinbox/media/testing";
import { eq } from "drizzle-orm";
import { checkDueStreams, checkStream, type StreamDeps } from "./check.ts";
import { lookAtStream } from "./look.ts";
import { scriptedListener, type ScriptedSound } from "./testing.ts";

const SECOND = 1000;
const START = new Date("2027-01-11T06:00:00Z");

/** Captures the pretend analyser tells apart by how they start: sound, silence, something it cannot read. */
const sound = (name = "x"): ScriptedSound => ({ sound: new TextEncoder().encode(`audio:${name}`) });
const SILENCE: ScriptedSound = { sound: new TextEncoder().encode("silence") };
const AAC: ScriptedSound = {
  sound: new TextEncoder().encode("<html: stands for a codec with no decoder"),
  contentType: "audio/aacp",
};
const FORMAT = { contentType: "audio/mpeg", codec: "mp3", bitrateKbps: 98, sampleRate: 44100, channels: 2 };

describe("listening to streams and writing down what was heard", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let now = START;
  const a = { org: newId("org"), station: newId("station") };
  const b = { org: newId("org"), station: newId("station") };

  const deps = (
    answers: ScriptedSound[],
    analyzer: Analyzer = contentAnalyzer(),
  ): StreamDeps & { listen: ReturnType<typeof scriptedListener> } => ({
    db: t.db,
    now: () => now,
    listen: scriptedListener(answers),
    analyzer,
    scratch: scratch.path,
  });

  const newStream = async (side: typeof a, values: Partial<typeof stream.$inferInsert> = {}): Promise<string> => {
    const id = newId("stream");
    await t.db.withOrg(side.org, (tx) =>
      tx.insert(stream).values({
        id,
        orgId: side.org,
        stationId: side.station,
        name: id,
        nameKey: id,
        url: `https://streams.example.test/${id}`,
        ...values,
      }),
    );
    return id;
  };
  const rowOf = async (side: typeof a, id: string) => {
    const [row] = await t.db.withOrg(side.org, (tx) => tx.select().from(stream).where(eq(stream.id, id)));
    if (!row) throw new Error("no such stream");
    return row;
  };
  const later = (seconds: number): Date => new Date(START.getTime() + seconds * SECOND);

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    for (const [side, slug] of [
      [a, "a"],
      [b, "b"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop
      await t.db.withOrg(side.org, async (tx) => {
        await tx.insert(org).values({ id: side.org, name: slug, slug });
        await tx.insert(station).values({ id: side.station, orgId: side.org, name: "Main", slug, timezone: "UTC" });
      });
    }
  });
  afterAll(async () => {
    await t.dispose();
    await scratch.dispose();
  });

  test("a look measures what it heard and leaves nothing behind on the disk", async () => {
    const given = deps([sound(), SILENCE, AAC, { down: "not_found" }]);
    expect(await lookAtStream(given, "https://a.test/live")).toEqual({
      outcome: "ok",
      judged: true,
      levelDbfs: -12.19,
      format: FORMAT,
    });
    expect(await lookAtStream(given, "https://a.test/live")).toEqual({
      outcome: "silent",
      levelDbfs: null,
      format: FORMAT,
    });
    expect(await lookAtStream(given, "https://a.test/live")).toEqual({
      outcome: "ok",
      judged: false,
      levelDbfs: null,
      format: { contentType: "audio/aacp", codec: null, bitrateKbps: null, sampleRate: null, channels: null },
    });
    expect(await lookAtStream(given, "https://a.test/live")).toEqual({ outcome: "down", reason: "not_found" });
    expect(await readdir(scratch.path)).toEqual([]);
  });

  test("an analyser that breaks is not the stream's fault, and still leaves nothing behind", async () => {
    const broken: Analyzer = { analyze: () => Promise.reject(new Error("the analyser is away")) };
    expect(lookAtStream(deps([sound()], broken), "https://a.test/live")).rejects.toThrow("the analyser is away");
    expect(await readdir(scratch.path)).toEqual([]);
  });

  test("a stream that plays, falls silent, goes down and comes back", async () => {
    now = START;
    const id = await newStream(a);
    const given = deps([sound(), SILENCE, { down: "not_found" }, { down: "timeout" }, sound()]);

    expect(await checkStream(given, a.org, id)).toEqual({ streamId: id, outcome: "ok" });
    expect(await rowOf(a, id)).toMatchObject({
      checkedAt: START,
      checkOutcome: "ok",
      checkReason: null,
      levelDbfs: -12.19,
      heard: FORMAT,
      badInRow: 0,
      badSince: null,
      nextCheckAt: later(30),
    });

    now = later(30);
    expect(await checkStream(given, a.org, id)).toEqual({ streamId: id, outcome: "silent" });
    expect(await rowOf(a, id)).toMatchObject({
      checkOutcome: "silent",
      levelDbfs: null,
      badInRow: 1,
      badSince: later(30),
    });

    // Down after silent is the same run of trouble; what was heard last stays on show.
    now = later(60);
    expect(await checkStream(given, a.org, id)).toEqual({ streamId: id, outcome: "down" });
    expect(await rowOf(a, id)).toMatchObject({
      checkOutcome: "down",
      checkReason: "not_found",
      heard: FORMAT,
      badInRow: 2,
      badSince: later(30),
    });
    now = later(90);
    await checkStream(given, a.org, id);
    expect(await rowOf(a, id)).toMatchObject({ checkReason: "timeout", badInRow: 3, badSince: later(30) });

    now = later(120);
    expect(await checkStream(given, a.org, id)).toEqual({ streamId: id, outcome: "ok" });
    expect(await rowOf(a, id)).toMatchObject({
      checkedAt: later(120),
      checkOutcome: "ok",
      checkReason: null,
      badInRow: 0,
      badSince: null,
      nextCheckAt: later(150),
    });
    expect(given.listen.asked).toEqual(Array.from({ length: 5 }, () => `https://streams.example.test/${id}`));
  });

  test("an archived stream is not listened to, another organisation's is not there", async () => {
    const id = await newStream(a, { archivedAt: START });
    const given = deps([sound()]);
    expect(await checkStream(given, a.org, id)).toEqual({ streamId: id, outcome: "skipped" });
    expect(await checkStream(given, b.org, id)).toBeNull();
    expect(given.listen.asked).toEqual([]);
    expect((await rowOf(a, id)).checkedAt).toBeNull();
  });

  test("an address changed while it was listened to is not written down as heard", async () => {
    const id = await newStream(a);
    const given = deps([sound()]);
    const listen = Object.assign(
      async (address: string) => {
        await t.db.withOrg(a.org, (tx) =>
          tx.update(stream).set({ url: "https://streams.example.test/moved" }).where(eq(stream.id, id)),
        );
        return given.listen(address);
      },
      { asked: given.listen.asked },
    );
    expect(await checkStream({ ...given, listen }, a.org, id)).toEqual({ streamId: id, outcome: "skipped" });
    expect(await rowOf(a, id)).toMatchObject({ checkedAt: null, checkOutcome: null });
  });

  test("every stream whose turn has come is listened to once, across organisations", async () => {
    await t.admin("delete from stream");
    now = START;
    const never = await newStream(a);
    const due = await newStream(b, { nextCheckAt: later(-1), checkEveryS: 60 });
    const notYet = await newStream(a, { nextCheckAt: later(1) });
    await newStream(b, { archivedAt: START });
    const given = deps([sound()]);

    // Two machines at the same moment: each stream is taken by one of them.
    const [one, other] = await Promise.all([checkDueStreams(given), checkDueStreams(given)]);
    expect(one.looked + other.looked).toBe(2);
    expect(one.ok + other.ok).toBe(2);
    expect(given.listen.asked.toSorted()).toEqual(
      [never, due].map((id) => `https://streams.example.test/${id}`).toSorted(),
    );
    expect((await rowOf(a, never)).nextCheckAt).toEqual(later(30));
    expect((await rowOf(b, due)).nextCheckAt).toEqual(later(60));
    expect((await rowOf(a, notYet)).checkedAt).toBeNull();

    expect(await checkDueStreams(given)).toEqual({ looked: 0, ok: 0, silent: 0, down: 0, skipped: 0, errors: 0 });
    now = later(30);
    expect(await checkDueStreams(given)).toMatchObject({ looked: 2, ok: 2 });
    expect((await rowOf(a, notYet)).checkedAt).toEqual(later(30));
  });

  test("a look that breaks is counted and made again at the stream's next turn", async () => {
    await t.admin("delete from stream");
    now = START;
    const ids = [await newStream(a), await newStream(a, { nextCheckAt: later(-5) })];
    const said: string[] = [];
    let calls = 0;
    const flaky: Analyzer = {
      analyze(path) {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error("the analyser is away")) : contentAnalyzer().analyze(path);
      },
    };
    const given = deps([sound()], flaky);
    const report = await checkDueStreams(given, {
      concurrency: 1,
      onError: (_error, streamId) => void said.push(streamId),
    });
    expect(report).toEqual({ looked: 2, ok: 1, silent: 0, down: 0, skipped: 0, errors: 1 });
    // Whichever of the two was listened to first is the one that broke.
    const [broke = ""] = said;
    expect(said.length).toBe(1);
    expect(ids).toContain(broke);
    expect(await rowOf(a, broke)).toMatchObject({ checkedAt: null, nextCheckAt: later(30) });
    now = later(30);
    expect(await checkDueStreams(given)).toMatchObject({ looked: 2, ok: 2, errors: 0 });
  });

  test("a round takes on no more than its limit: the ones that waited longest", async () => {
    await t.admin("delete from stream");
    now = START;
    const ids = [
      await newStream(a, { nextCheckAt: later(-10) }),
      await newStream(a, { nextCheckAt: later(-30) }),
      await newStream(a, { nextCheckAt: later(-20) }),
    ];
    const given = deps([sound()]);
    expect(await checkDueStreams(given, { limit: 2, concurrency: 1 })).toMatchObject({ looked: 2 });
    expect(given.listen.asked.toSorted()).toEqual(
      [ids[1], ids[2]].map((id) => `https://streams.example.test/${id}`).toSorted(),
    );
  });
});
