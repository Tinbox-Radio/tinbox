import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createSecretBox, type BulletinDeps, type DueReport } from "@tinbox/bulletins/ingest";
import { scriptedFetcher, TEST_SECRET_KEY, type ScriptedAnswer } from "@tinbox/bulletins/testing";
import { newId } from "@tinbox/db";
import { feed, feedEdition, org, station } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { diskStore } from "@tinbox/media";
import { contentAnalyzer, scratchFolder } from "@tinbox/media/testing";
import { describeRound, restFor, runFeedLoop } from "./feed-loop.ts";

const MINUTE = 60_000;
const START = new Date("2027-01-11T06:00:00Z");

const audio = (name: string): Uint8Array => new TextEncoder().encode(`audio:${name}`);

describe("the worker's feed loop", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let now = START;
  const orgId = newId("org");
  const stationId = newId("station");

  const deps = async (answers: ScriptedAnswer[]): Promise<BulletinDeps> => ({
    db: t.db,
    store: diskStore(join(scratch.path, "media")),
    analyzer: contentAnalyzer(),
    now: () => now,
    secrets: await createSecretBox(TEST_SECRET_KEY),
    fetchSource: scriptedFetcher(answers),
    scratch: join(scratch.path, "incoming"),
  });

  const newFeed = async (checkEveryMin: number): Promise<string> => {
    const id = newId("feed");
    await t.db.withOrg(orgId, (tx) =>
      tx.insert(feed).values({
        id,
        orgId,
        stationId,
        name: id,
        nameKey: id,
        kind: "news",
        expectedMs: 180_000,
        source: { kind: "http", url: `https://example.test/${id}.mp3`, username: null },
        checkEveryMin,
      }),
    );
    return id;
  };

  const editions = async (): Promise<number> =>
    (await t.db.withOrg(orgId, (tx) => tx.select({ id: feedEdition.id }).from(feedEdition))).length;

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    await mkdir(join(scratch.path, "incoming"), { recursive: true });
    await t.db.withSystem("provisioning", (tx) => tx.insert(org).values({ id: orgId, name: "Pier", slug: "pier" }));
    await t.db.withOrg(orgId, (tx) =>
      tx.insert(station).values({ id: stationId, orgId, name: "Main", slug: "main", timezone: "Europe/Brussels" }),
    );
  });

  afterAll(async () => {
    await t.dispose();
    await scratch.dispose();
  });

  test("looks at what is due, rests, and looks again until it is stopped", async () => {
    await newFeed(5);
    const stop = new AbortController();
    const rounds: DueReport[] = [];
    const rests: number[] = [];
    // Every look finds another file. Each rest lets five minutes pass; the third one stops the loop.
    let looks = 0;
    const answers: ScriptedAnswer[] = [{ bytes: audio("0") }];
    const made = await runFeedLoop(await deps(answers), {
      signal: stop.signal,
      restMs: 30_000,
      onRound: (report) => {
        rounds.push(report);
        looks += 1;
        answers.splice(0, Number.POSITIVE_INFINITY, { bytes: audio(String(looks)) });
      },
      rest: (ms) => {
        rests.push(ms);
        now = new Date(now.getTime() + 5 * MINUTE);
        if (rests.length === 3) stop.abort();
        return Promise.resolve();
      },
    });
    expect(made).toBe(3);
    expect(rests).toEqual([30_000, 30_000, 30_000]);
    expect(rounds.map((round) => [round.looked, round.new])).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(await editions()).toBe(3);
  });

  test("a full round is followed by the next one at once", async () => {
    for (const _ of [1, 2, 3]) {
      // oxlint-disable-next-line no-await-in-loop
      await newFeed(60);
    }
    now = new Date(now.getTime() + 5 * MINUTE);
    const stop = new AbortController();
    const rounds: number[] = [];
    let rests = 0;
    await runFeedLoop(await deps(["unchanged"]), {
      signal: stop.signal,
      restMs: 30_000,
      due: { limit: 2 },
      onRound: (report) => rounds.push(report.looked),
      rest: () => {
        rests += 1;
        stop.abort();
        return Promise.resolve();
      },
    });
    // Four feeds are due, two at a time: two full rounds without a rest, then an empty one.
    expect(rounds).toEqual([2, 2]);
    expect(rests).toBe(1);
  });

  test("a round that breaks is reported and the loop goes on", async () => {
    const stop = new AbortController();
    const errors: unknown[] = [];
    let rests = 0;
    const broken: BulletinDeps = {
      ...(await deps(["unchanged"])),
      now: () => {
        throw new Error("the clock fell off the wall");
      },
    };
    const made = await runFeedLoop(broken, {
      signal: stop.signal,
      restMs: 1000,
      onError: (error) => errors.push(error),
      rest: () => {
        rests += 1;
        if (rests === 2) stop.abort();
        return Promise.resolve();
      },
    });
    expect(made).toBe(0);
    expect(errors).toHaveLength(2);
  });

  test("a rest ends when its time is up or when the loop is stopped, and leaves nothing behind", async () => {
    const stop = new AbortController();
    const started = performance.now();
    await restFor(20, stop.signal);
    expect(performance.now() - started).toBeGreaterThanOrEqual(15);

    const long = restFor(60_000, stop.signal);
    stop.abort();
    await long;
    // Stopped already: no timer is made at all.
    await restFor(60_000, stop.signal);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  test("a round is told in one line", () => {
    const report = { looked: 4, new: 1, unchanged: 2, failed: 1, refused: 0, skipped: 0, errors: 0 };
    expect(describeRound(report)).toBe("feeds: 4 looked at, 1 new, 2 unchanged, 1 failed, 0 refused");
    expect(describeRound({ ...report, skipped: 1, errors: 2 })).toEndWith("1 skipped, 2 broke");
  });
});
