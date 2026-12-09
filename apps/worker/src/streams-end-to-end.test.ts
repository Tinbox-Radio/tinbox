import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { org, station, stream } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { commandAnalyzer, findAnalyzerBinary } from "@tinbox/media";
import { audioFixture, scratchFolder } from "@tinbox/media/testing";
import { streamFinding, type WatchedStream } from "@tinbox/monitoring";
import { checkStream, createListener, type StreamDeps } from "@tinbox/monitoring/probe";
import { localStreams, plays, streamTestServer, type StreamTestServer } from "@tinbox/monitoring/testing";
import { eq } from "drizzle-orm";

const SECOND = 1000;
const START = new Date("2027-01-11T06:00:00Z");

const binary = findAnalyzerBinary();

/**
 * The same sound over and over, joined in the middle of a frame: what a listener gets who tunes
 * in to a stream that has been playing for hours.
 */
async function joinedMidway(fixture: string): Promise<Uint8Array> {
  const file = await Bun.file(audioFixture(fixture)).bytes();
  return Buffer.concat([file.subarray(7001), file, file, file, file]);
}

describe.skipIf(binary === null)("a public stream, end to end with the real listener and the real analyser", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let server: StreamTestServer;
  let deps: StreamDeps;
  let now = START;
  const orgId = newId("org");
  const stationId = newId("station");
  const streamId = newId("stream");

  /** One look, half a minute after the last, and what the watch would make of it. */
  const look = async () => {
    now = new Date(now.getTime() + 30 * SECOND);
    const result = await checkStream(deps, orgId, streamId);
    const [row] = await t.db.withOrg(orgId, (tx) => tx.select().from(stream).where(eq(stream.id, streamId)));
    if (!row || !result) throw new Error("the stream is gone");
    const watched: WatchedStream = {
      id: row.id,
      name: row.name,
      archivedAt: null,
      checkEveryS: row.checkEveryS,
      checkedAt: row.checkedAt?.getTime() ?? null,
      outcome: row.checkOutcome,
      reason: row.checkReason === "not_found" || row.checkReason === "unreachable" ? row.checkReason : null,
      levelDbfs: row.levelDbfs,
      badInRow: row.badInRow,
      badSince: row.badSince?.getTime() ?? null,
    };
    return { outcome: result.outcome, row, finding: streamFinding(watched, now.getTime()) };
  };

  beforeAll(async () => {
    if (binary === null) return;
    t = await createTestDatabase();
    scratch = await scratchFolder();
    server = await streamTestServer();
    deps = {
      db: t.db,
      now: () => now,
      listen: createListener({
        policy: localStreams(),
        limits: {
          enoughBytes: 64 * 1024,
          listenMs: 2000,
          minBytes: 4 * 1024,
          totalMs: 5000,
          maxHeadBytes: 16 * 1024,
          maxPlaylistBytes: 64 * 1024,
          maxHops: 5,
        },
      }),
      analyzer: commandAnalyzer(binary),
      scratch: scratch.path,
    };
    await t.db.withOrg(orgId, async (tx) => {
      await tx.insert(org).values({ id: orgId, name: "Pier", slug: "pier" });
      await tx.insert(station).values({ id: stationId, orgId, name: "Main", slug: "main", timezone: "UTC" });
      await tx.insert(stream).values({
        id: streamId,
        orgId,
        stationId,
        name: "Radio Pier 96",
        nameKey: "radio pier 96",
        url: `http://stream.test:${server.port}/live`,
      });
    });
  });
  afterAll(async () => {
    if (binary === null) return;
    await server.close();
    await t.dispose();
    await scratch.dispose();
  });

  test("a SHOUTcast stream with sound on it plays, and its level and coding are known", async () => {
    server.paths.set("/live", plays(await joinedMidway("tone.mp3"), { first: "ICY 200 OK", pieceBytes: 16 * 1024 }));
    const { outcome, row, finding } = await look();
    expect(outcome).toBe("ok");
    expect(row.heard).toMatchObject({ contentType: "audio/mpeg", codec: "mp3", sampleRate: 44100, channels: 2 });
    expect(row.levelDbfs).toBeGreaterThan(-30);
    expect(row.levelDbfs).toBeLessThan(0);
    expect(finding?.level).toBe("ok");
  });

  test("the playout behind the encoder stops: silent at one look is a hiccup, at two it is an error", async () => {
    server.paths.set("/live", plays(await joinedMidway("silence.mp3"), { first: "ICY 200 OK", pieceBytes: 16 * 1024 }));
    const first = await look();
    expect(first.outcome).toBe("silent");
    expect(first.finding?.level).toBe("unknown");
    const second = await look();
    expect(second.row).toMatchObject({
      checkOutcome: "silent",
      levelDbfs: null,
      badInRow: 2,
      badSince: first.row.checkedAt,
    });
    expect(second.finding).toMatchObject({
      level: "error",
      since: first.row.checkedAt?.getTime(),
      detail: { code: "stream_off", state: "silent", reason: null, levelDbfs: null },
    });
  });

  test("the encoder is pulled: the server has no such stream, then is not there at all", async () => {
    server.paths.delete("/live");
    const pulled = await look();
    expect(pulled.outcome).toBe("down");
    expect(pulled.row).toMatchObject({ checkReason: "not_found", badInRow: 3 });
    expect(pulled.finding).toMatchObject({ level: "error", detail: { state: "down", reason: "not_found" } });

    const port = server.port;
    await server.close();
    const away = await look();
    expect(away.row).toMatchObject({ checkOutcome: "down", checkReason: "unreachable", badInRow: 4 });

    // Back on another port: the address is the stream's, the look goes on where it left off.
    server = await streamTestServer();
    expect(server.port).not.toBe(port);
    await t.db.withOrg(orgId, (tx) =>
      tx
        .update(stream)
        .set({ url: `http://stream.test:${server.port}/live` })
        .where(eq(stream.id, streamId)),
    );
    server.paths.set("/live", plays(await joinedMidway("tone.mp3"), { pieceBytes: 16 * 1024 }));
    const back = await look();
    expect(back.outcome).toBe("ok");
    expect(back.row).toMatchObject({ badInRow: 0, badSince: null });
    expect(back.finding?.level).toBe("ok");
  });
});
