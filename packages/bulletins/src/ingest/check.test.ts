import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newId } from "@tinbox/db";
import { feed, feedEdition, mediaFile, org, station } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { diskStore, type MediaStore } from "@tinbox/media";
import { contentAnalyzer, scratchFolder } from "@tinbox/media/testing";
import { asc, eq } from "drizzle-orm";
import type { FeedSource } from "../source.ts";
import { checkDueFeeds, checkFeed, secretContext, type BulletinDeps } from "./check.ts";
import { takeEdition } from "./edition.ts";
import { createSecretBox, type SecretBox } from "./secret.ts";
import { scriptedFetcher, TEST_SECRET_KEY, type ScriptedAnswer } from "./testing.ts";

const MINUTE = 60_000;
const START = new Date("2027-01-11T06:00:00Z");

/** A file that stands for a bulletin: the pretend analyser hears audio in anything but a page or silence. */
const audio = (name: string): Uint8Array => new TextEncoder().encode(`audio:${name}`);
const PAGE = new TextEncoder().encode("<html>Sign in to see this file</html>");
const SILENCE = new TextEncoder().encode("silence");

const FTP: FeedSource = {
  kind: "ftp",
  host: "ftp.example.test",
  port: 21,
  path: "/news.mp3",
  username: "radio",
  secure: false,
};
const HTTP: FeedSource = { kind: "http", url: "https://example.test/weather.mp3", username: null };

describe("looking at a feed's source", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let store: MediaStore;
  let secrets: SecretBox;
  let now = START;
  const a = { org: newId("org"), station: newId("station") };
  const b = { org: newId("org"), station: newId("station") };

  const analyzer = contentAnalyzer();
  const deps = (answers: ScriptedAnswer[]): BulletinDeps & { fetchSource: ReturnType<typeof scriptedFetcher> } => ({
    db: t.db,
    store,
    analyzer,
    now: () => now,
    secrets,
    fetchSource: scriptedFetcher(answers),
    scratch: join(scratch.path, "incoming"),
  });

  const newFeed = async (side: typeof a, values: Partial<typeof feed.$inferInsert> = {}): Promise<string> => {
    const id = newId("feed");
    await t.db.withOrg(side.org, (tx) =>
      tx.insert(feed).values({
        id,
        orgId: side.org,
        stationId: side.station,
        name: id,
        nameKey: id,
        kind: "news",
        expectedMs: 180_000,
        source: FTP,
        ...values,
      }),
    );
    return id;
  };

  const feedRow = async (side: typeof a, id: string) => {
    const [row] = await t.db.withOrg(side.org, (tx) => tx.select().from(feed).where(eq(feed.id, id)));
    if (!row) throw new Error("no such feed");
    return row;
  };

  const editions = (side: typeof a, id: string) =>
    t.db.withOrg(side.org, (tx) =>
      tx
        .select({ origin: feedEdition.origin, fileName: feedEdition.fileName, receivedAt: feedEdition.receivedAt })
        .from(feedEdition)
        .where(eq(feedEdition.feedId, id))
        .orderBy(asc(feedEdition.receivedAt)),
    );

  const upload = async (side: typeof a, feedId: string, bytes: Uint8Array, fileName: string) => {
    const path = join(scratch.path, `upload-${crypto.randomUUID()}`);
    await writeFile(path, bytes);
    return takeEdition(deps([]), side.org, feedId, {
      path,
      fileName,
      origin: "upload",
      uploadedBy: newId("user"),
      sourceModifiedAt: null,
    });
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    store = diskStore(join(scratch.path, "media"));
    secrets = await createSecretBox(TEST_SECRET_KEY);
    await Bun.write(join(scratch.path, "incoming", ".keep"), "");
    for (const [side, slug] of [
      [a, "radio-a"],
      [b, "radio-b"],
    ] as const) {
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

  beforeEach(() => {
    now = START;
    analyzer.calls.length = 0;
  });

  test("a file the source did not have before becomes an edition; the same file again does not", async () => {
    const id = await newFeed(a);
    const d = deps([{ bytes: audio("six"), fileName: "news.mp3", modifiedAt: new Date("2027-01-11T05:58:00Z") }]);

    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "new", error: null });
    expect(await feedRow(a, id)).toMatchObject({
      checkedAt: START,
      checkOutcome: "new",
      checkError: null,
      failuresInRow: 0,
      failingSince: null,
      nextCheckAt: new Date(START.getTime() + 5 * MINUTE),
      sourceState: { etag: "look-1" },
    });

    now = new Date(START.getTime() + 5 * MINUTE);
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "unchanged", editionId: null });

    now = new Date(START.getTime() + 60 * MINUTE);
    d.fetchSource.answers[0] = { bytes: audio("seven") };
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "new" });

    expect(await editions(a, id)).toEqual([
      { origin: "fetch", fileName: "news.mp3", receivedAt: START },
      { origin: "fetch", fileName: "bulletin.mp3", receivedAt: now },
    ]);
    // Each file was measured once and is in the store under its hash.
    expect(analyzer.calls.length).toBe(2);
    const [stored] = await t.db.withOrg(a.org, (tx) => tx.select().from(mediaFile).limit(1));
    expect(await store.size(a.org, stored?.sha256 ?? "")).toBe(stored?.bytes ?? -1);
    // Nothing is left of the files on their way in.
    expect(await readdir(join(scratch.path, "incoming"))).toEqual([".keep"]);
  });

  test("a source that says nothing changed is believed, and is asked with what it said last time", async () => {
    const id = await newFeed(a, { source: HTTP });
    const d = deps([{ bytes: audio("weather") }, "unchanged"]);
    await checkFeed(d, a.org, id);
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "unchanged" });
    expect(d.fetchSource.requests.map((request) => request.previous)).toEqual([null, { etag: "look-1" }]);
    expect(d.fetchSource.requests[0]?.source).toEqual(HTTP);
    expect(await editions(a, id)).toHaveLength(1);
  });

  test("the password is opened for the look and for this feed only", async () => {
    const id = await newFeed(a);
    const other = await newFeed(a);
    const sealed = await secrets.seal("zee wind", secretContext(a.org, id));
    await t.db.withOrg(a.org, (tx) => tx.update(feed).set({ sourceSecret: sealed }).where(eq(feed.id, id)));
    // The same sealed text copied onto another feed does not open there.
    await t.db.withOrg(a.org, (tx) => tx.update(feed).set({ sourceSecret: sealed }).where(eq(feed.id, other)));

    const d = deps([{ bytes: audio("with password") }]);
    await checkFeed(d, a.org, id);
    expect(d.fetchSource.requests.map((request) => request.password)).toEqual(["zee wind"]);

    expect(await checkFeed(d, a.org, other)).toMatchObject({
      outcome: "failed",
      error: "The stored password can no longer be read. Enter it again.",
    });
    expect(d.fetchSource.requests).toHaveLength(1);
  });

  test("failures are counted in a row, from the first one, until a look works again", async () => {
    const id = await newFeed(a);
    const d = deps([
      { fail: "unreachable", message: "The server could not be reached." },
      { fail: "denied", message: "The server refused the name or password." },
      { bytes: audio("back again") },
    ]);

    expect(await checkFeed(d, a.org, id)).toEqual({
      feedId: id,
      outcome: "failed",
      error: "The server could not be reached.",
      editionId: null,
    });
    now = new Date(START.getTime() + 5 * MINUTE);
    await checkFeed(d, a.org, id);
    expect(await feedRow(a, id)).toMatchObject({
      checkOutcome: "failed",
      checkError: "The server refused the name or password.",
      failuresInRow: 2,
      failingSince: START,
      checkedAt: now,
    });

    now = new Date(START.getTime() + 10 * MINUTE);
    await checkFeed(d, a.org, id);
    expect(await feedRow(a, id)).toMatchObject({
      checkOutcome: "new",
      checkError: null,
      failuresInRow: 0,
      failingSince: null,
    });
  });

  test("a web page or silence is refused, not stored, and not measured again while it stays", async () => {
    const id = await newFeed(a, { source: HTTP });
    const d = deps([
      { bytes: PAGE },
      { bytes: PAGE },
      "unchanged",
      { bytes: SILENCE },
      { bytes: audio("real at last") },
    ]);

    expect(await checkFeed(d, a.org, id)).toMatchObject({
      outcome: "refused",
      error: "The file holds no audio that Tinbox can play.",
    });
    expect(analyzer.calls.length).toBe(1);
    // The same page again, and then the server's "nothing changed": still the refused file.
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "refused" });
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "refused" });
    expect(analyzer.calls.length).toBe(1);
    expect(await feedRow(a, id)).toMatchObject({ failuresInRow: 3, failingSince: START });

    expect(await checkFeed(d, a.org, id)).toMatchObject({
      outcome: "refused",
      error: "There is nothing to hear in the file.",
    });
    expect(await editions(a, id)).toEqual([]);
    const files = await t.db.withOrg(a.org, (tx) => tx.select({ id: mediaFile.id }).from(mediaFile));
    const before = files.length;

    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "new" });
    expect(await feedRow(a, id)).toMatchObject({ failuresInRow: 0, checkError: null, sourceState: { etag: "look-5" } });
    const after = await t.db.withOrg(a.org, (tx) => tx.select({ id: mediaFile.id }).from(mediaFile));
    expect(after.length).toBe(before + 1);
  });

  test("what a person sent in stays on air until the source has something new", async () => {
    const id = await newFeed(a);
    const d = deps([{ bytes: audio("from the source"), fileName: "source.mp3" }]);
    await checkFeed(d, a.org, id);

    now = new Date(START.getTime() + 10 * MINUTE);
    expect(await upload(a, id, audio("special bulletin"), "special.mp3")).toMatchObject({
      kind: "added",
      edition: { origin: "upload", fileName: "special.mp3", receivedAt: now },
    });
    // The same recording sent twice is one edition.
    now = new Date(START.getTime() + 11 * MINUTE);
    expect(await upload(a, id, audio("special bulletin"), "again.mp3")).toMatchObject({
      kind: "same",
      edition: { fileName: "special.mp3" },
    });

    // The source still has its old file: that is no news, and the upload stays the newest.
    now = new Date(START.getTime() + 15 * MINUTE);
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "unchanged" });
    expect((await editions(a, id)).map((edition) => edition.fileName)).toEqual(["source.mp3", "special.mp3"]);

    now = new Date(START.getTime() + 60 * MINUTE);
    d.fetchSource.answers[0] = { bytes: audio("next hour"), fileName: "source.mp3" };
    expect(await checkFeed(d, a.org, id)).toMatchObject({ outcome: "new" });
    expect((await editions(a, id)).map((edition) => edition.fileName)).toEqual([
      "source.mp3",
      "special.mp3",
      "source.mp3",
    ]);

    // An upload of what the source had an hour ago is a change again.
    now = new Date(START.getTime() + 61 * MINUTE);
    expect(await upload(a, id, audio("from the source"), "old.mp3")).toMatchObject({ kind: "added" });
  });

  test("an upload without audio is refused with the reason", async () => {
    const id = await newFeed(a, { source: { kind: "upload" } });
    expect(await upload(a, id, PAGE, "page.html")).toMatchObject({ kind: "refused", reason: "unreadable" });
    expect(await upload(a, id, SILENCE, "silence.wav")).toMatchObject({
      kind: "refused",
      reason: "silent",
      message: "There is nothing to hear in the file.",
    });
    expect(await upload(a, newId("feed"), audio("nowhere"), "a.mp3")).toEqual({ kind: "no_feed" });
    // Another organisation's feed is no feed.
    expect(await upload(b, id, audio("nowhere"), "a.mp3")).toEqual({ kind: "no_feed" });
  });

  test("a feed without a source to read, an archived one and another organisation's are left alone", async () => {
    const uploads = await newFeed(a, { source: { kind: "upload" } });
    const archived = await newFeed(a, { archivedAt: START });
    const theirs = await newFeed(b);
    const d = deps([{ bytes: audio("never asked") }]);

    expect(await checkFeed(d, a.org, uploads)).toMatchObject({ outcome: "skipped" });
    expect(await checkFeed(d, a.org, archived)).toMatchObject({ outcome: "skipped" });
    expect(await checkFeed(d, a.org, theirs)).toBeNull();
    expect(d.fetchSource.requests).toEqual([]);
    expect(await feedRow(a, uploads)).toMatchObject({ checkedAt: null, checkOutcome: null });
  });

  test("a look at a source that was changed meanwhile is not written onto the new one", async () => {
    const id = await newFeed(a);
    const d = deps([{ fail: "not_found" }]);
    const fetchSource = d.fetchSource;
    const changing: BulletinDeps = {
      ...d,
      fetchSource: async (request) => {
        await t.db.withOrg(a.org, (tx) => tx.update(feed).set({ source: HTTP }).where(eq(feed.id, id)));
        return fetchSource(request);
      },
    };
    expect(await checkFeed(changing, a.org, id)).toMatchObject({ outcome: "skipped" });
    expect(await feedRow(a, id)).toMatchObject({ checkedAt: null, failuresInRow: 0, source: HTTP });
  });

  test("every feed whose time has come is looked at once, in every organisation", async () => {
    // Start from a clean slate: every feed made so far is pushed far ahead.
    for (const side of [a, b]) {
      await t.db.withOrg(side.org, (tx) => tx.update(feed).set({ nextCheckAt: new Date("2028-01-01T00:00:00Z") }));
    }
    const never = await newFeed(a);
    const due = await newFeed(b, { nextCheckAt: new Date(START.getTime() - MINUTE), checkEveryMin: 10 });
    const later = await newFeed(a, { nextCheckAt: new Date(START.getTime() + MINUTE) });
    await newFeed(a, { source: { kind: "upload" } });
    await newFeed(b, { archivedAt: START });

    const d = deps([{ bytes: audio("round one") }]);
    expect(await checkDueFeeds(d)).toEqual({
      looked: 2,
      new: 2,
      unchanged: 0,
      failed: 0,
      refused: 0,
      skipped: 0,
      errors: 0,
    });
    expect((await feedRow(a, never)).nextCheckAt).toEqual(new Date(START.getTime() + 5 * MINUTE));
    expect((await feedRow(b, due)).nextCheckAt).toEqual(new Date(START.getTime() + 10 * MINUTE));

    // Nothing is due right after.
    expect((await checkDueFeeds(d)).looked).toBe(0);

    now = new Date(START.getTime() + 5 * MINUTE);
    // The one never looked at before comes round again; the one that was not due yet has its first look.
    expect(await checkDueFeeds(d)).toMatchObject({ looked: 2, new: 1, unchanged: 1 });
    expect((await feedRow(a, later)).checkOutcome).toBe("new");

    now = new Date(START.getTime() + 10 * MINUTE);
    expect(await checkDueFeeds(d, { limit: 1 })).toMatchObject({ looked: 1 });
    expect(await checkDueFeeds(d, { limit: 1 })).toMatchObject({ looked: 1 });
    expect(await checkDueFeeds(d, { limit: 1 })).toMatchObject({ looked: 1 });
    expect(await checkDueFeeds(d, { limit: 1 })).toMatchObject({ looked: 0 });
  });

  test("a look that breaks is reported and does not stop the others", async () => {
    for (const side of [a, b]) {
      await t.db.withOrg(side.org, (tx) => tx.update(feed).set({ nextCheckAt: new Date("2028-01-01T00:00:00Z") }));
    }
    const broken = await newFeed(a, { source: HTTP });
    const fine = await newFeed(a);
    const d = deps([{ bytes: audio("still works") }]);
    const fetchSource = d.fetchSource;
    const failed: [string, string][] = [];
    const report = await checkDueFeeds(
      {
        ...d,
        fetchSource: (request) =>
          request.source.kind === "http" ? Promise.reject(new Error("a bug, not the source")) : fetchSource(request),
      },
      { onError: (error, feedId) => failed.push([feedId, error instanceof Error ? error.message : ""]) },
    );
    expect(report).toMatchObject({ looked: 2, new: 1, errors: 1 });
    expect(failed).toEqual([[broken, "a bug, not the source"]]);
    expect((await feedRow(a, fine)).checkOutcome).toBe("new");
    // The broken one was claimed, so it waits for its next turn instead of being hammered.
    expect((await feedRow(a, broken)).nextCheckAt).toEqual(new Date(START.getTime() + 5 * MINUTE));
    expect(await readdir(join(scratch.path, "incoming"))).toEqual([".keep"]);
  });
});
