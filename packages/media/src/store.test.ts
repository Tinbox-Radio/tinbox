import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { newId } from "@tinbox/db";
import { diskStore, MediaStoreError, sha256OfFile, SYSTEMS, type MediaStore } from "./store.ts";
import { audioFixture, scratchFolder } from "./testing.ts";

const MP3_SHA256 = "ef87fd5879e53f30b8679d8e019940dba1c88991349084068ba91bdb7117b173";
const MP3_BYTES = 24_809;

const failure = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("the disk media store", () => {
  let scratch: Awaited<ReturnType<typeof scratchFolder>>;
  let store: MediaStore;
  const org = newId("org");
  const otherOrg = newId("org");

  const filesOnDisk = async (): Promise<string[]> =>
    (await readdir(scratch.path, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .toSorted();

  beforeAll(async () => {
    scratch = await scratchFolder();
    store = diskStore(join(scratch.path, "media"));
  });

  afterAll(async () => {
    await scratch.dispose();
  });

  test("the hash of a file is the SHA-256 of its bytes", async () => {
    expect(await sha256OfFile(audioFixture("tone.mp3"))).toEqual({ sha256: MP3_SHA256, bytes: MP3_BYTES });
  });

  test("a file that is not stored has no size and cannot be read", async () => {
    expect(await store.size(org, MP3_SHA256)).toBeNull();
    const error = await failure(() => store.read(org, MP3_SHA256));
    expect(error).toBeInstanceOf(MediaStoreError);
    expect(error).toHaveProperty("code", "not_found");
  });

  test("a stored file comes back byte for byte", async () => {
    expect(await store.put(org, MP3_SHA256, audioFixture("tone.mp3"))).toEqual({ bytes: MP3_BYTES, added: true });
    expect(await store.size(org, MP3_SHA256)).toBe(MP3_BYTES);
    const stored = await new Response(await store.read(org, MP3_SHA256)).bytes();
    const original = await Bun.file(audioFixture("tone.mp3")).bytes();
    expect(Buffer.compare(stored, original)).toBe(0);
  });

  test("it can be read from any byte on, as a download that broke off goes on", async () => {
    const original = await Bun.file(audioFixture("tone.mp3")).bytes();
    const rest = await new Response(await store.read(org, MP3_SHA256, 1000)).bytes();
    expect(Buffer.compare(rest, original.subarray(1000))).toBe(0);
    const last = await new Response(await store.read(org, MP3_SHA256, MP3_BYTES - 1)).bytes();
    expect(last.byteLength).toBe(1);
    expect((await new Response(await store.read(org, MP3_SHA256, MP3_BYTES)).bytes()).byteLength).toBe(0);
  });

  test("it is stored under its hash, in a folder of the organisation", async () => {
    expect(await Bun.file(join(scratch.path, "media", org, "ef", MP3_SHA256)).exists()).toBe(true);
  });

  test("storing it again changes nothing", async () => {
    expect(await store.put(org, MP3_SHA256, audioFixture("tone.mp3"))).toEqual({ bytes: MP3_BYTES, added: false });
    expect(await filesOnDisk()).toEqual([MP3_SHA256]);
  });

  test("another organisation's copy is its own file", async () => {
    expect(await store.size(otherOrg, MP3_SHA256)).toBeNull();
    expect(await store.put(otherOrg, MP3_SHA256, audioFixture("tone.mp3"))).toEqual({ bytes: MP3_BYTES, added: true });
    expect(await filesOnDisk()).toEqual([MP3_SHA256, MP3_SHA256]);
  });

  test("a file that does not match its hash is refused and leaves nothing behind", async () => {
    const wrong = "0".repeat(64);
    const error = await failure(() => store.put(org, wrong, audioFixture("tone.mp3")));
    expect(error).toBeInstanceOf(MediaStoreError);
    expect(error).toHaveProperty("code", "hash_mismatch");
    expect(await store.size(org, wrong)).toBeNull();
    // Nor a half-written file beside it.
    expect(await filesOnDisk()).toEqual([MP3_SHA256, MP3_SHA256]);
  });

  test.each([
    ["an id that climbs out of the store", "../../etc", MP3_SHA256],
    ["an id of another kind", newId("station"), MP3_SHA256],
    ["a hash in upper case", null, MP3_SHA256.toUpperCase()],
    ["a hash that is a path", null, "../".repeat(21) + "x"],
    ["a short hash", null, "abc123"],
  ])("%s is refused before the disk is touched", async (_what, orgId, sha256) => {
    for (const run of [
      () => store.size(orgId ?? org, sha256),
      () => store.put(orgId ?? org, sha256, audioFixture("tone.mp3")),
      () => store.read(orgId ?? org, sha256),
    ]) {
      const error = await failure(run);
      expect(error).toBeInstanceOf(MediaStoreError);
      expect(error).toHaveProperty("code", "bad_name");
    }
    expect(await filesOnDisk()).toEqual([MP3_SHA256, MP3_SHA256]);
  });

  test("the systems released for boxes have a folder of their own, beside the organisations'", async () => {
    const other = diskStore(join(scratch.path, "with-systems"));
    expect(await other.put(SYSTEMS, MP3_SHA256, audioFixture("tone.mp3"))).toEqual({ bytes: MP3_BYTES, added: true });
    expect(await other.size(SYSTEMS, MP3_SHA256)).toBe(MP3_BYTES);
    expect(await other.size(org, MP3_SHA256)).toBeNull();
    expect(await readdir(join(scratch.path, "with-systems"))).toEqual([SYSTEMS]);
  });

  test("a source file that is not there is an error, and nothing is stored", async () => {
    const missing = "1".repeat(64);
    expect(await failure(() => store.put(org, missing, join(scratch.path, "nothing.mp3")))).toBeInstanceOf(Error);
    expect(await store.size(org, missing)).toBeNull();
  });
});
