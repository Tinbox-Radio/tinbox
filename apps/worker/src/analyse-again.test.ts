import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ANALYSIS_VERSION, Waveform } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { item, mediaFile, org } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { diskStore, sha256OfFile } from "@tinbox/media";
import { audioFixture, fakeAnalyzer, scratchFolder } from "@tinbox/media/testing";
import { analyseAgain, describeAgain, runAnalyseAgainLoop, type AgainDeps } from "./analyse-again.ts";

const NOW = new Date("2026-12-13T09:00:00Z");

describe("files an older analyser measured are measured again", () => {
  let t: TestDatabase;
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  const orgs = [newId("org"), newId("org")] as const;
  const analyzer = fakeAnalyzer();
  const ids = { song: newId("media"), theirs: newId("media"), lost: newId("media"), today: newId("media") };
  const song = newId("item");
  let sha = "";

  const deps = (): AgainDeps => ({
    db: t.db,
    store: diskStore(join(scratch.path, "media")),
    analyzer,
    now: () => NOW,
    scratch: join(scratch.path, "again"),
  });

  const row = async (id: string) => {
    const [found] = await t.admin(
      "select analysis_version, analysis, waveform, faults, duration_ms from media_file where id = $1",
      [id],
    );
    return found;
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    scratch = await scratchFolder();
    await mkdir(join(scratch.path, "again"), { recursive: true });
    const mp3 = audioFixture("tone.mp3");
    sha = (await sha256OfFile(mp3)).sha256;
    const store = deps().store;
    for (const orgId of orgs) {
      await t.db.withSystem("provisioning", (tx) =>
        tx.insert(org).values({ id: orgId, name: orgId, slug: orgId.replace("_", "-") }),
      );
      await store.put(orgId, sha, mp3);
    }
    // As version 1 left them: an analysis without a waveform.
    const old = (id: string, orgId: string, sha256: string) =>
      t.db.withOrg(orgId, (tx) =>
        tx.insert(mediaFile).values({
          id,
          orgId,
          sha256,
          bytes: 24_809,
          analysis: { kind: "measured", durationMs: 1999 },
          analysisVersion: 1,
          analysedAt: new Date("2026-12-01T00:00:00Z"),
          durationMs: 1999,
          faults: ["clipping"],
        }),
      );
    await old(ids.song, orgs[0], sha);
    await old(ids.theirs, orgs[1], sha);
    await old(ids.lost, orgs[0], "0".repeat(64));
    await t.db.withOrg(orgs[0], async (tx) => {
      await tx.insert(mediaFile).values({
        id: ids.today,
        orgId: orgs[0],
        sha256: "1".repeat(64),
        bytes: 10,
        analysis: { kind: "measured" },
        analysisVersion: ANALYSIS_VERSION,
        analysedAt: NOW,
      });
      // A person set these: measuring the file again leaves them.
      await tx.insert(item).values({
        id: song,
        orgId: orgs[0],
        kind: "song",
        title: "Tide Song",
        titleKey: "tide song",
        mediaFileId: ids.song,
        cueInMs: 250,
        segueMs: 1500,
        cueSource: "manual",
      });
    });
  });

  afterAll(async () => {
    await scratch.dispose();
    await t.dispose();
  });

  test("a round measures every organisation's older files and keeps the item's cue points", async () => {
    const passOver = new Set<string>();
    const errors: string[] = [];
    const round = await analyseAgain(deps(), { passOver, onError: (_error, id) => errors.push(id) });
    // The lost file is still left: how far a run has got counts what failed too.
    expect(round).toEqual({ analysed: 2, failed: 1, more: false, left: 1 });
    expect(errors).toEqual([ids.lost]);
    expect([...passOver]).toEqual([ids.lost]);
    expect(describeAgain(round)).toBe("analyses: 2 measured again, 1 failed, 1 left");

    for (const id of [ids.song, ids.theirs]) {
      const saved = await row(id);
      expect(saved?.["analysis_version"]).toBe(ANALYSIS_VERSION);
      expect(saved?.["duration_ms"]).toBe(2000);
      // Today's limits judge it: the golden tone is coded at 98 kbps, and it never clipped.
      expect(saved?.["faults"]).toEqual(["low_bitrate"]);
      const waveform = Waveform.parse(saved?.["waveform"]);
      expect(waveform.pointMs).toBe(20);
      expect(atob(waveform.peak).length).toBe(100);
      // The waveform has its own column.
      expect(saved?.["analysis"]).not.toHaveProperty("waveform");
    }
    const [cues] = await t.admin("select cue_in_ms, segue_ms, cue_source from item where id = $1", [song]);
    expect(cues).toEqual({ cue_in_ms: 250, segue_ms: 1500, cue_source: "manual" });
    // A store in a folder is read where the file lies: nothing is copied first.
    const stored = orgs.map((orgId) => join(scratch.path, "media", orgId, sha.slice(0, 2), sha));
    expect(analyzer.calls.toSorted()).toEqual(stored.toSorted());
    // The analyser was not asked about today's file, nor again about the lost one.
    const asked = analyzer.calls.length;
    expect(await analyseAgain(deps(), { passOver })).toEqual({ analysed: 0, failed: 0, more: false, left: 1 });
    expect(analyzer.calls.length).toBe(asked);
  });

  test("a store that is not a folder is copied to the scratch folder first, and the copy removed", async () => {
    const folder = diskStore(join(scratch.path, "media"));
    const { localPath: _unused, ...elsewhere } = folder;
    await t.admin("update media_file set analysis_version = 1 where id = $1", [ids.song]);
    const before = analyzer.calls.length;
    const round = await analyseAgain({ ...deps(), store: elsewhere }, { passOver: new Set([ids.lost]) });
    expect(round).toEqual({ analysed: 1, failed: 0, more: false, left: 1 });
    expect(analyzer.calls.slice(before)).toEqual([join(scratch.path, "again", `${sha}.again`)]);
    expect(await readdir(join(scratch.path, "again"))).toEqual([]);
  });

  test("the loop rests once nothing is left and stops when told", async () => {
    const stop = new AbortController();
    const rested: number[] = [];
    const rounds = await runAnalyseAgainLoop(deps(), {
      signal: stop.signal,
      restMs: 3_600_000,
      rest: async (ms) => {
        rested.push(ms);
        stop.abort();
      },
    });
    expect(rounds).toBe(1);
    expect(rested).toEqual([3_600_000]);
  });
});
