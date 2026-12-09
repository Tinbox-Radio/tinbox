import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { scratchFolder } from "@tinbox/media/testing";
import { listAudioFiles } from "./folder.ts";

describe("listing the audio files of a folder", () => {
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;

  beforeAll(async () => {
    scratch = await scratchFolder();
    const files = [
      "Muziek1/Clouseau - Passie (1995).mp3",
      "Muziek1/cover.jpg",
      "Muziek1/Thumbs.db",
      "MUZIEK7/diep/dieper/Song.MP3",
      "Jingles/top of hour.wav",
      "Reclame/commercials voor playout/CP00000028.wma",
      "Reclame/ASCI/20261209.log",
      "notes.txt",
    ];
    for (const file of files) {
      await mkdir(join(scratch.path, file, ".."), { recursive: true });
      await Bun.write(join(scratch.path, file), "x");
    }
    // A folder whose name looks like a file is still a folder.
    await mkdir(join(scratch.path, "Muziek1/folder.mp3"));
  });

  afterAll(async () => {
    await scratch.dispose();
  });

  test("audio files at any depth, in order, by their path below the root", async () => {
    const files = await listAudioFiles(scratch.path);
    expect(files.map((file) => file.relativePath)).toEqual([
      "Jingles/top of hour.wav",
      "MUZIEK7/diep/dieper/Song.MP3",
      "Muziek1/Clouseau - Passie (1995).mp3",
      "Reclame/commercials voor playout/CP00000028.wma",
    ]);
    expect(files[0]?.path).toBe(join(scratch.path, "Jingles/top of hour.wav"));
  });

  test("an empty folder has none", async () => {
    await mkdir(join(scratch.path, "empty"));
    expect(await listAudioFiles(join(scratch.path, "empty"))).toEqual([]);
  });
});
