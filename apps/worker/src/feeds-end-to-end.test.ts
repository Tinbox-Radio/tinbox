import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { checkFeed, createFetcher, createSecretBox, type BulletinDeps } from "@tinbox/bulletins/ingest";
import { localPolicy, TEST_SECRET_KEY } from "@tinbox/bulletins/testing";
import { newId } from "@tinbox/db";
import { feed, feedEdition, mediaFile, org, station } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { commandAnalyzer, diskStore, findAnalyzerBinary } from "@tinbox/media";
import { audioFixture, scratchFolder } from "@tinbox/media/testing";
import { desc, eq } from "drizzle-orm";

const MINUTE = 60_000;
const START = new Date("2027-01-11T06:00:00Z");

/** Three seconds of digital silence as a WAV file: audio that plays, with nothing to hear. */
function silentWav(): Uint8Array {
  const rate = 44_100;
  const samples = rate * 3;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(at + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  return bytes;
}

const binary = findAnalyzerBinary();

describe.skipIf(binary === null)("a bulletin from a web address, end to end with the real analyser", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let server: ReturnType<typeof Bun.serve>;
  let deps: BulletinDeps;
  let now = START;
  const orgId = newId("org");
  const stationId = newId("station");
  const feedId = newId("feed");
  /** What the address gives now; a test replaces it as a newsroom replaces its file. */
  let served: { body: Uint8Array; type: string; etag: string };

  const serve = async (fixture: string | Uint8Array, type: string, etag: string): Promise<void> => {
    const body = typeof fixture === "string" ? await Bun.file(audioFixture(fixture)).bytes() : fixture;
    served = { body, type, etag };
  };

  const look = async () => {
    now = new Date(now.getTime() + 5 * MINUTE);
    return checkFeed(deps, orgId, feedId);
  };

  const editions = () =>
    t.db.withOrg(orgId, (tx) =>
      tx
        .select({
          id: feedEdition.id,
          fileName: feedEdition.fileName,
          sha256: mediaFile.sha256,
          durationMs: mediaFile.durationMs,
          faults: mediaFile.faults,
        })
        .from(feedEdition)
        .innerJoin(mediaFile, eq(mediaFile.id, feedEdition.mediaFileId))
        .orderBy(desc(feedEdition.receivedAt)),
    );

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    await mkdir(join(scratch.path, "incoming"), { recursive: true });
    await serve("tone.mp3", "audio/mpeg", '"morning"');
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname !== "/nieuws/laatste.mp3") return new Response("no", { status: 404 });
        if (request.headers.get("if-none-match") === served.etag) return new Response(null, { status: 304 });
        return new Response(served.body, { headers: { "content-type": served.type, etag: served.etag } });
      },
    });
    deps = {
      db: t.db,
      store: diskStore(join(scratch.path, "media")),
      analyzer: commandAnalyzer(binary ?? ""),
      now: () => now,
      secrets: await createSecretBox(TEST_SECRET_KEY),
      fetchSource: createFetcher({ policy: localPolicy() }),
      scratch: join(scratch.path, "incoming"),
    };
    await t.db.withSystem("provisioning", (tx) => tx.insert(org).values({ id: orgId, name: "Pier", slug: "pier" }));
    await t.db.withOrg(orgId, async (tx) => {
      await tx
        .insert(station)
        .values({ id: stationId, orgId, name: "Main", slug: "main", timezone: "Europe/Brussels" });
      await tx.insert(feed).values({
        id: feedId,
        orgId,
        stationId,
        name: "Nieuws",
        nameKey: "nieuws",
        kind: "news",
        expectedMs: 180_000,
        source: { kind: "http", url: `http://feeds.test:${server.port}/nieuws/laatste.mp3`, username: null },
      });
    });
  });

  afterAll(async () => {
    await server.stop(true);
    await t.dispose();
    await scratch.dispose();
  });

  test("the file at the address is fetched, measured, stored under its hash and becomes the bulletin", async () => {
    expect(await look()).toMatchObject({ outcome: "new", error: null });
    const [edition] = await editions();
    // The test tone is coded thinner than a transmitter likes: it airs, and the edition says so.
    expect(edition).toMatchObject({ fileName: "laatste.mp3", faults: ["low_bitrate"] });
    // Two seconds of tone, as the decoder hears it.
    expect(Math.abs((edition?.durationMs ?? 0) - 2000)).toBeLessThan(100);
    expect(await deps.store.size(orgId, edition?.sha256 ?? "")).toBe(served.body.byteLength);
  });

  test("a server that says nothing changed costs no download", async () => {
    expect(await look()).toMatchObject({ outcome: "unchanged", editionId: null });
    expect(await editions()).toHaveLength(1);
  });

  test("a file the decoder cannot play is refused, and so is one with nothing to hear", async () => {
    await serve("tone.wma", "audio/x-ms-wma", '"wma"');
    const unreadable = await look();
    expect(unreadable).toMatchObject({ outcome: "refused", editionId: null });
    expect(unreadable?.error).toContain("no audio");

    await serve(silentWav(), "audio/wav", '"silence"');
    const silent = await look();
    expect(silent).toMatchObject({ outcome: "refused", editionId: null });
    expect(silent?.error).toContain("nothing to hear");
    expect(await editions()).toHaveLength(1);
  });

  test("a web page where the audio should be is not taken for a bulletin", async () => {
    await serve(new TextEncoder().encode("<html>Sign in</html>"), "text/html", '"page"');
    expect(await look()).toMatchObject({ outcome: "failed", editionId: null });
    // The same page sent as if it were audio gets as far as the analyser, which finds none in it.
    await serve(new TextEncoder().encode("<html>Sign in</html>"), "audio/mpeg", '"page-as-audio"');
    expect(await look()).toMatchObject({ outcome: "refused", editionId: null });
  });

  test("the next file replaces it, and the feed's record is clean again", async () => {
    await serve("tone.flac", "audio/flac", '"noon"');
    expect(await look()).toMatchObject({ outcome: "new", error: null });
    expect(await editions()).toHaveLength(2);
    const [row] = await t.db.withOrg(orgId, (tx) => tx.select().from(feed).where(eq(feed.id, feedId)));
    expect(row).toMatchObject({ checkOutcome: "new", failuresInRow: 0, failingSince: null, checkError: null });
  });
});
