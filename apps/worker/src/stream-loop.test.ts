import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { org, station, stream } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { contentAnalyzer, scratchFolder } from "@tinbox/media/testing";
import type { StreamDeps, StreamsReport } from "@tinbox/monitoring/probe";
import { scriptedListener, type ScriptedSound } from "@tinbox/monitoring/testing";
import { eq } from "drizzle-orm";
import { describeStreams, runStreamLoop } from "./stream-loop.ts";

const SECOND = 1000;
const START = new Date("2027-01-11T06:00:00Z");
const SOUND: ScriptedSound = { sound: new TextEncoder().encode("audio: the stream") };
const SILENCE: ScriptedSound = { sound: new TextEncoder().encode("silence") };

describe("the worker's stream loop", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let now = START;
  const orgId = newId("org");
  const stationId = newId("station");

  const deps = (answers: ScriptedSound[]): StreamDeps & { listen: ReturnType<typeof scriptedListener> } => ({
    db: t.db,
    now: () => now,
    listen: scriptedListener(answers),
    analyzer: contentAnalyzer(),
    scratch: scratch.path,
  });
  const newStream = async (checkEveryS: number): Promise<string> => {
    const id = newId("stream");
    await t.db.withOrg(orgId, (tx) =>
      tx.insert(stream).values({
        id,
        orgId,
        stationId,
        name: id,
        nameKey: id,
        url: `https://streams.example.test/${id}`,
        checkEveryS,
      }),
    );
    return id;
  };
  const rowOf = async (id: string) => {
    const [row] = await t.db.withOrg(orgId, (tx) => tx.select().from(stream).where(eq(stream.id, id)));
    if (!row) throw new Error("no such stream");
    return row;
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    await t.db.withOrg(orgId, async (tx) => {
      await tx.insert(org).values({ id: orgId, name: "Pier", slug: "pier" });
      await tx.insert(station).values({ id: stationId, orgId, name: "Main", slug: "main", timezone: "UTC" });
    });
  });
  afterAll(async () => {
    await t.dispose();
    await scratch.dispose();
  });

  test("each stream is listened to at its own rhythm, round after round, until the loop is stopped", async () => {
    now = START;
    const often = await newStream(30);
    const seldom = await newStream(120);
    const given = deps([SOUND]);
    const stop = new AbortController();
    const rests: number[] = [];
    const rounds = await runStreamLoop(given, {
      signal: stop.signal,
      restMs: 5 * SECOND,
      rest: (ms) => {
        rests.push(ms);
        // Two minutes and a half of rests of five seconds.
        if (rests.length === 30) stop.abort();
        now = new Date(now.getTime() + ms);
        return Promise.resolve();
      },
    });
    expect(rounds).toBe(30);
    expect(rests.every((ms) => ms === 5 * SECOND)).toBe(true);
    const asked = (id: string): number => given.listen.asked.filter((address) => address.endsWith(id)).length;
    // At 0, 30, 60, 90 and 120 seconds; and at 0 and 120.
    expect(asked(often)).toBe(5);
    expect(asked(seldom)).toBe(2);
    expect(await rowOf(often)).toMatchObject({ checkOutcome: "ok", badInRow: 0 });
  });

  test("a round is worth a line only when a stream is down or silent, or a look broke", async () => {
    await t.admin("delete from stream");
    now = START;
    const id = await newStream(30);
    const given = deps([SOUND, SILENCE, { down: "timeout" }, SOUND]);
    const stop = new AbortController();
    const lines: string[] = [];
    let rests = 0;
    await runStreamLoop(given, {
      signal: stop.signal,
      restMs: 30 * SECOND,
      onRound: (report) => void lines.push(describeStreams(report)),
      rest: (ms) => {
        rests += 1;
        if (rests === 4) stop.abort();
        now = new Date(now.getTime() + ms);
        return Promise.resolve();
      },
    });
    expect(lines).toEqual([
      "streams: 1 listened to, 0 playing, 1 silent, 0 down",
      "streams: 1 listened to, 0 playing, 0 silent, 1 down",
    ]);
    expect(await rowOf(id)).toMatchObject({ checkOutcome: "ok", badInRow: 0, badSince: null });
  });

  test("a round that breaks is reported and the loop goes on", async () => {
    await t.admin("delete from stream");
    now = START;
    await newStream(30);
    const given = deps([SOUND]);
    const stop = new AbortController();
    const errors: unknown[] = [];
    let rests = 0;
    let broke = false;
    const db: typeof t.db = {
      ...t.db,
      withSystem(reason, fn) {
        if (!broke) {
          broke = true;
          return Promise.reject(new Error("the database is away"));
        }
        return t.db.withSystem(reason, fn);
      },
    };
    const rounds = await runStreamLoop(
      { ...given, db },
      {
        signal: stop.signal,
        restMs: SECOND,
        onError: (error) => void errors.push(error),
        rest: () => {
          rests += 1;
          if (rests === 2) stop.abort();
          return Promise.resolve();
        },
      },
    );
    expect(rounds).toBe(1);
    expect(errors.length).toBe(1);
    expect(given.listen.asked.length).toBe(1);
  });

  test("a full round is followed by the next at once", async () => {
    await t.admin("delete from stream");
    now = START;
    for (let n = 0; n < 5; n += 1) {
      // oxlint-disable-next-line no-await-in-loop
      await newStream(30);
    }
    const given = deps([SOUND]);
    const stop = new AbortController();
    const looked: number[] = [];
    await runStreamLoop(given, {
      signal: stop.signal,
      restMs: SECOND,
      due: { limit: 2, onError: () => {} },
      rest: () => {
        looked.push(given.listen.asked.length);
        stop.abort();
        return Promise.resolve();
      },
    });
    // Two, two and one before the first rest.
    expect(looked).toEqual([5]);
  });

  test("the line for the log", () => {
    const report: StreamsReport = { looked: 7, ok: 3, silent: 1, down: 1, skipped: 1, errors: 1 };
    expect(describeStreams(report)).toBe("streams: 7 listened to, 3 playing, 1 silent, 1 down, 1 skipped, 1 broke");
  });
});
