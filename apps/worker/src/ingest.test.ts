import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { ANALYSIS_VERSION } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { item, org } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { DEFAULT_FAULT_LIMITS } from "@tinbox/library";
import { commandAnalyzer, diskStore, findAnalyzerBinary } from "@tinbox/media";
import { audioFixture, fakeAnalyzer, scratchFolder } from "@tinbox/media/testing";
import { listAudioFiles } from "./folder.ts";
import { describeIngest, ingestFolder, type IngestDeps } from "./ingest.ts";

const DAY_ONE = new Date("2026-12-09T09:00:00Z");
const DAY_TWO = new Date("2026-12-10T09:00:00Z");
const MP3_SHA256 = "ef87fd5879e53f30b8679d8e019940dba1c88991349084068ba91bdb7117b173";

/** What the pretend analyser says about each file of the drive. */
const told = (path: string) => {
  if (path.endsWith(".wma")) return "unreadable" as const;
  if (path.includes("Flipped")) return { correlation: -0.93 };
  return {};
};

describe("ingesting the audio of an imported library", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let root: string;
  const orgId = newId("org");
  const otherOrg = newId("org");

  /** Items by title, the way the Caliope importer leaves them: a path, and maybe cue points. */
  const ids = {
    passie: newId("item"),
    passieAgain: newId("item"),
    flipped: newId("item"),
    jingle: newId("item"),
    oldSpot: newId("item"),
    lost: newId("item"),
    archived: newId("item"),
    theirs: newId("item"),
  };

  const analyzer = fakeAnalyzer(told);
  const deps = (now: Date, extra: Partial<IngestDeps> = {}): IngestDeps => ({
    db: t.db,
    store: diskStore(join(scratch.path, "media")),
    analyzer,
    now: () => now,
    ...extra,
  });

  const items = async (forOrg = orgId) =>
    Object.fromEntries(
      (
        await t.admin(
          `select i.title, m.sha256, m.faults, m.duration_ms, m.loudness_lufs, m.original_name,
                  i.cue_in_ms, i.intro_ms, i.segue_ms, i.cue_out_ms, i.cue_source, i.updated_at
             from item i left join media_file m on m.id = i.media_file_id and m.org_id = i.org_id
            where i.org_id = $1`,
          [forOrg],
        )
      ).map((row) => [row["title"], row]),
    );

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    root = join(scratch.path, "U");

    // The old system's drive. Windows wrote the folder names in whatever case it liked.
    const files: Record<string, string> = {
      "Muziek12/Clouseau - Passie (1995).mp3": "tone.mp3",
      "MUZIEK7/Flipped - Song.flac": "tone.flac",
      "Jingles/Top of hour.ogg": "tone.ogg",
      "Reclame/commercials voor playout/CP00000028.wma": "tone.wma",
      "Muziek12/Nobody - Plans This.mp2": "tone.mp2",
    };
    for (const [path, fixture] of Object.entries(files)) {
      await mkdir(join(root, path, ".."), { recursive: true });
      await copyFile(audioFixture(fixture), join(root, path));
    }
    await Bun.write(join(root, "Muziek12/cover.jpg"), "not audio");

    for (const [id, slug] of [
      [orgId, "radio-beach"],
      [otherOrg, "radio-other"],
    ] as const) {
      await t.db.withOrg(id, (tx) => tx.insert(org).values({ id, name: slug, slug }));
    }
    const song = (
      id: string,
      title: string,
      sourcePath: string | null,
      extra: Partial<typeof item.$inferInsert> = {},
    ) => ({
      id,
      orgId,
      kind: "song" as const,
      title,
      titleKey: title.toLowerCase(),
      sourcePath,
      createdAt: DAY_ONE,
      updatedAt: DAY_ONE,
      ...extra,
    });
    await t.db.withOrg(orgId, (tx) =>
      tx.insert(item).values([
        // Imported with Caliope's cue points: the analysis must leave them alone.
        song(ids.passie, "Passie", "muziek12/Clouseau - Passie (1995).mp3", {
          cueInMs: 40,
          introMs: 900,
          segueMs: 1_500,
          cueOutMs: 1_900,
          cueSource: "import",
        }),
        // The same file planned twice, and without a length in Caliope: no cue points.
        song(ids.passieAgain, "Passie (again)", "Muziek12/CLOUSEAU - Passie (1995).mp3"),
        song(ids.flipped, "Flipped", "Muziek7\\Flipped - Song.flac"),
        song(ids.jingle, "Top of hour", "Jingles/Top of hour.ogg", { kind: "jingle" }),
        song(ids.oldSpot, "Old spot", "Reclame/commercials voor playout/CP00000028.wma", { kind: "spot" }),
        song(ids.lost, "Lost", "Muziek3/Gone - Missing.mp3"),
        song(ids.archived, "Archived", "Muziek12/Nobody - Plans This.mp2", { archivedAt: DAY_ONE }),
      ]),
    );
    // Another organisation has an item with the very same path.
    await t.db.withOrg(otherOrg, (tx) =>
      tx.insert(item).values({
        ...song(ids.theirs, "Theirs", "Muziek12/Clouseau - Passie (1995).mp3"),
        orgId: otherOrg,
      }),
    );
  });

  afterAll(async () => {
    await t.dispose();
    await scratch.dispose();
  });

  test("the first run stores, analyses and links every file an item points at", async () => {
    const report = await ingestFolder(deps(DAY_ONE), orgId, await listAudioFiles(root), { concurrency: 3 });
    expect(report).toEqual({
      files: 5,
      // The MP2 belongs only to an archived item.
      filesWithoutItem: 1,
      filesStored: 4,
      filesAlreadyStored: 0,
      filesAnalysed: 4,
      failures: [],
      filesFailed: 0,
      // Passie twice, Flipped, the jingle and the old spot.
      itemsLinked: 5,
      // Passie itself keeps Caliope's cue points; the WMA has none to give.
      itemsCued: 3,
      // "Lost" names a file that is not on the drive.
      itemsWithoutFile: 1,
      faults: {
        unreadable: 1,
        silent: 0,
        flipped_channel: 1,
        one_side_silent: 0,
        // The golden measurement is a 96 kbit/s MP3, and three files answer with it.
        low_bitrate: 3,
        low_sample_rate: 0,
        odd_sample_rate: 0,
        clipping: 0,
        dropouts: 0,
        dead_air: 0,
      },
    });
    expect(analyzer.calls).toHaveLength(4);
  });

  test("two items that name one file, in different spelling, share one stored file", async () => {
    const all = await items();
    expect(all["Passie"]).toMatchObject({ sha256: MP3_SHA256, original_name: "Clouseau - Passie (1995).mp3" });
    expect(all["Passie (again)"]).toMatchObject({ sha256: MP3_SHA256 });
    const [count] = await t.admin(`select count(*)::int as n from media_file where org_id = $1`, [orgId]);
    expect(count).toEqual({ n: 4 });
  });

  test("the file's numbers are on the media file", async () => {
    const all = await items();
    expect(all["Passie"]).toMatchObject({ faults: ["low_bitrate"], duration_ms: 2_000, loudness_lufs: -8.65 });
    expect(all["Flipped"]).toMatchObject({ faults: ["flipped_channel", "low_bitrate"] });
    expect(all["Old spot"]).toMatchObject({ faults: ["unreadable"], duration_ms: null, loudness_lufs: null });
    const [row] = await t.admin(
      `select analysis_version, analysed_at, analysis->>'kind' as kind, analysis->'format'->>'codec' as codec
         from media_file where org_id = $1 and sha256 = $2`,
      [orgId, MP3_SHA256],
    );
    expect(row).toEqual({ analysis_version: ANALYSIS_VERSION, analysed_at: DAY_ONE, kind: "measured", codec: "mp3" });
  });

  test("imported cue points stay; an item without any gets the analysed ones", async () => {
    const all = await items();
    expect(all["Passie"]).toMatchObject({
      cue_in_ms: 40,
      intro_ms: 900,
      segue_ms: 1_500,
      cue_out_ms: 1_900,
      cue_source: "import",
    });
    expect(all["Passie (again)"]).toMatchObject({
      cue_in_ms: 199,
      intro_ms: null,
      segue_ms: 1_640,
      cue_out_ms: 1_798,
      cue_source: "analysis",
    });
    expect(all["Old spot"]).toMatchObject({ cue_in_ms: null, cue_out_ms: null, cue_source: null });
  });

  test("an item whose file is missing, and an archived one, are left as they were", async () => {
    const all = await items();
    expect(all["Lost"]).toMatchObject({ sha256: null, updated_at: DAY_ONE });
    expect(all["Archived"]).toMatchObject({ sha256: null, updated_at: DAY_ONE });
  });

  test("another organisation's item with the same path is not touched", async () => {
    expect((await items(otherOrg))["Theirs"]).toMatchObject({ sha256: null, cue_source: null, updated_at: DAY_ONE });
    expect(await diskStore(join(scratch.path, "media")).size(otherOrg, MP3_SHA256)).toBeNull();
  });

  test("the run is in the audit trail with its report", async () => {
    const [row] = await t.admin(
      `select actor_kind, actor_id, entity_id, at, after->>'filesStored' as stored
         from audit_log where org_id = $1 and action = 'library.ingest'`,
      [orgId],
    );
    expect(row).toEqual({
      actor_kind: "system",
      actor_id: "worker:ingest",
      entity_id: orgId,
      at: DAY_ONE,
      stored: "4",
    });
  });

  test("a second run only hashes: nothing is analysed, stored or changed", async () => {
    const before = await items();
    const callsBefore = analyzer.calls.length;
    const report = await ingestFolder(deps(DAY_TWO), orgId, await listAudioFiles(root));
    expect(report).toMatchObject({
      files: 5,
      filesStored: 0,
      filesAlreadyStored: 4,
      filesAnalysed: 0,
      filesFailed: 0,
      itemsLinked: 0,
      itemsCued: 0,
      itemsWithoutFile: 1,
    });
    expect(analyzer.calls).toHaveLength(callsBefore);
    // Not even their time of change moved.
    expect(await items()).toEqual(before);
    const analysed = await t.admin(`select distinct analysed_at from media_file where org_id = $1`, [orgId]);
    expect(analysed).toEqual([{ analysed_at: DAY_ONE }]);
  });

  test("an analysis by an older analyser is done again", async () => {
    await t.admin(`update media_file set analysis_version = 0 where org_id = $1 and sha256 = $2`, [orgId, MP3_SHA256]);
    const callsBefore = analyzer.calls.length;
    const report = await ingestFolder(deps(DAY_TWO), orgId, await listAudioFiles(root));
    expect(report).toMatchObject({ filesAnalysed: 1, filesAlreadyStored: 4, itemsLinked: 0, itemsCued: 0 });
    expect(analyzer.calls.slice(callsBefore)).toEqual([join(root, "Muziek12/Clouseau - Passie (1995).mp3")]);
    const [row] = await t.admin(
      `select analysis_version, analysed_at from media_file where org_id = $1 and sha256 = $2`,
      [orgId, MP3_SHA256],
    );
    expect(row).toEqual({ analysis_version: ANALYSIS_VERSION, analysed_at: DAY_TWO });
  });

  test("the lines a station draws decide the faults", async () => {
    const lenient = { limits: { ...DEFAULT_FAULT_LIMITS, minBitrateKbps: { other: 64 } } };
    const callsBefore = analyzer.calls.length;
    const report = await ingestFolder(deps(DAY_TWO, lenient), orgId, await listAudioFiles(root));
    expect(report.faults).toMatchObject({ low_bitrate: 0, flipped_channel: 1, unreadable: 1 });
    expect((await items())["Passie"]).toMatchObject({ faults: [] });
    expect((await items())["Flipped"]).toMatchObject({ faults: ["flipped_channel"] });
    // The stored analysis was judged again; no file was decoded for it.
    expect(report.filesAnalysed).toBe(0);
    expect(analyzer.calls).toHaveLength(callsBefore);

    // Back to the usual lines for the tests that follow.
    await ingestFolder(deps(DAY_TWO), orgId, await listAudioFiles(root));
    expect((await items())["Passie"]).toMatchObject({ faults: ["low_bitrate"] });
  });

  test("a file that fails is reported and does not stop the others; the next run picks it up", async () => {
    const working = fakeAnalyzer(told);
    const broken: IngestDeps["analyzer"] = {
      analyze: (path) =>
        path.includes("Flipped") ? Promise.reject(new Error("the decoder fell over")) : working.analyze(path),
    };
    await t.admin(`update media_file set analysis_version = 0 where org_id = $1`, [orgId]);
    const report = await ingestFolder(deps(DAY_TWO, { analyzer: broken }), orgId, await listAudioFiles(root));
    expect(report.filesFailed).toBe(1);
    expect(report.failures).toEqual([
      { relativePath: "MUZIEK7/Flipped - Song.flac", message: "the decoder fell over" },
    ]);
    expect(report.filesAnalysed).toBe(3);
    expect(describeIngest(report)).toContain("1 files failed:\n  MUZIEK7/Flipped - Song.flac: the decoder fell over");

    const again = await ingestFolder(deps(DAY_TWO), orgId, await listAudioFiles(root));
    expect(again).toMatchObject({ filesFailed: 0, filesAnalysed: 1 });
  });

  test("an analyser that answers for another file is caught", async () => {
    const honest = fakeAnalyzer(told);
    const liar: IngestDeps["analyzer"] = {
      analyze: async (path) => ({ ...(await honest.analyze(path)), file: { sha256: "0".repeat(64), sizeBytes: 1 } }),
    };
    await t.admin(`update media_file set analysis_version = 0 where org_id = $1 and sha256 = $2`, [orgId, MP3_SHA256]);
    const report = await ingestFolder(deps(DAY_TWO, { analyzer: liar }), orgId, await listAudioFiles(root));
    expect(report.failures).toEqual([
      { relativePath: "Muziek12/Clouseau - Passie (1995).mp3", message: "The file changed while it was being read." },
    ]);
    // What was stored for the file is as it was: the old analysis, still waiting to be redone.
    const [row] = await t.admin(`select analysis_version from media_file where org_id = $1 and sha256 = $2`, [
      orgId,
      MP3_SHA256,
    ]);
    expect(row).toEqual({ analysis_version: 0 });
  });

  test("the report reads like a report", async () => {
    const report = await ingestFolder(deps(DAY_TWO), orgId, await listAudioFiles(root));
    expect(describeIngest(report)).toBe(
      [
        "5 audio files found; 1 belong to no item and were left alone.",
        "0 stored now, 4 were stored before; 1 analysed now.",
        "0 items got their file; 0 got cue points from the analysis.",
        "1 items name a file that was not found.",
        "Files with a fault:",
        "  unreadable: 1",
        "  flipped_channel: 1",
        "  low_bitrate: 3",
      ].join("\n"),
    );
  });
});

const binary = findAnalyzerBinary();

describe.skipIf(binary === null)("end to end with the real analyser", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  const orgId = newId("org");

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    await t.db.withOrg(orgId, (tx) => tx.insert(org).values({ id: orgId, name: "Radio Beach", slug: "radio-beach" }));
    const files = { "Muziek/Song.mp3": "tone.mp3", "Muziek/Lossless.flac": "tone.flac", "Reclame/Old.wma": "tone.wma" };
    for (const [path, fixture] of Object.entries(files)) {
      await mkdir(join(scratch.path, "U", path, ".."), { recursive: true });
      await copyFile(audioFixture(fixture), join(scratch.path, "U", path));
    }
    await t.db.withOrg(orgId, (tx) =>
      tx.insert(item).values(
        Object.keys(files).map((sourcePath) => ({
          id: newId("item"),
          orgId,
          kind: "song" as const,
          title: sourcePath,
          titleKey: sourcePath.toLowerCase(),
          sourcePath,
        })),
      ),
    );
  });

  afterAll(async () => {
    await t.dispose();
    await scratch.dispose();
  });

  test("three real files: decoded, measured, stored and linked", async () => {
    const report = await ingestFolder(
      {
        db: t.db,
        store: diskStore(join(scratch.path, "media")),
        analyzer: commandAnalyzer(binary ?? ""),
        now: () => DAY_ONE,
      },
      orgId,
      await listAudioFiles(join(scratch.path, "U")),
    );
    expect(report).toMatchObject({
      files: 3,
      filesStored: 3,
      filesAnalysed: 3,
      filesFailed: 0,
      itemsLinked: 3,
      itemsCued: 2,
    });
    expect(report.faults).toMatchObject({ unreadable: 1, low_bitrate: 1, flipped_channel: 0 });

    const rows = await t.admin(
      `select i.title, m.faults, m.duration_ms, i.cue_in_ms, i.segue_ms, i.cue_out_ms, i.cue_source,
              m.analysis->'format'->>'codec' as codec
         from item i join media_file m on m.id = i.media_file_id where i.org_id = $1 order by i.title`,
      [orgId],
    );
    expect(rows).toEqual([
      {
        title: "Muziek/Lossless.flac",
        faults: [],
        duration_ms: 2_000,
        cue_in_ms: 200,
        segue_ms: 1_640,
        cue_out_ms: 1_798,
        cue_source: "analysis",
        codec: "flac",
      },
      {
        title: "Muziek/Song.mp3",
        faults: ["low_bitrate"],
        duration_ms: 2_000,
        cue_in_ms: 199,
        segue_ms: 1_640,
        cue_out_ms: 1_798,
        cue_source: "analysis",
        codec: "mp3",
      },
      {
        title: "Reclame/Old.wma",
        faults: ["unreadable"],
        duration_ms: null,
        cue_in_ms: null,
        segue_ms: null,
        cue_out_ms: null,
        cue_source: null,
        codec: null,
      },
    ]);
  });
});
