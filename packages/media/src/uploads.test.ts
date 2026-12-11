import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scratchFolder, standInBucket, type StandInBucket } from "./testing.ts";
import { bucketUploads, DirectUploadError, METADATA_TOKEN, metadataToken, type DirectUploads } from "./uploads.ts";

const PAGE = "https://tinbox.example";

/** What a promise was rejected with; a test fails when it was not. */
async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error(`rejected with something that is no error: ${String(error)}`, { cause: error });
  }
  throw new Error("it was not refused");
}

/** A `fetch` that answers every request with what `answer` gives. */
function fetchAnswering(answer: (input: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return Object.assign(
    (input: string | URL | Request, init?: RequestInit) =>
      answer(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, init),
    { preconnect: fetch.preconnect },
  );
}

/** Upload client of a bucket that answers every opening with `status` and `location`. */
const answering = (mountedAt: string, status: number, location: string | null): DirectUploads =>
  bucketUploads({
    bucket: "b",
    mountedAt,
    token: async () => "t",
    fetch: fetchAnswering(async () => new Response(null, { status, headers: location === null ? {} : { location } })),
  });

/** A metadata server that gives the answers in turn, and what it was asked. */
function metadataServer(answers: Response[]) {
  const asked: { url: string; flavour: string | null }[] = [];
  const get = fetchAnswering(async (url, init) => {
    asked.push({ url, flavour: new Headers(init?.headers).get("metadata-flavor") });
    // A moment's wait, so that two who ask at once are both waiting.
    await Bun.sleep(5);
    return answers.shift() ?? new Response(null, { status: 500 });
  });
  return { get, asked };
}

const tokenReply = (value: string, seconds: number): Response =>
  Response.json({ access_token: value, expires_in: seconds });
const AT_SIX = (): Date => new Date("2026-12-11T06:00:00Z");

describe("uploads that go to the bucket directly", () => {
  let folder: { path: string; dispose(): Promise<void> };
  let bucket: StandInBucket;
  let uploads: DirectUploads;

  beforeAll(async () => {
    folder = await scratchFolder();
    bucket = await standInBucket(folder.path);
    uploads = bucketUploads({
      bucket: "stand-in-media",
      mountedAt: folder.path,
      token: async () => bucket.token,
      fetch,
      storage: bucket.url,
    });
  });

  afterAll(async () => {
    await bucket.stop();
    await folder.dispose();
  });

  test("an upload is opened for one object, its length and the page, and the bytes arrive without a token", async () => {
    const object = "uploads/org_1/upl_a";
    const sendTo = await uploads.open(object, 5, PAGE);
    expect(new URL(sendTo).origin).toBe(uploads.origin);
    expect(bucket.opened.at(-1)).toEqual({ object, bytes: 5, origin: PAGE, ifGenerationMatch: "0" });
    expect(await uploads.file(object)).toBeNull();

    const sent = await fetch(sendTo, { method: "PUT", body: "hello", headers: { origin: PAGE } });
    expect(sent.status).toBe(200);
    // The bucket answers the page it was opened for, so a browser lets the page read the answer.
    expect(sent.headers.get("access-control-allow-origin")).toBe(PAGE);
    expect(await uploads.file(object)).toEqual({ path: join(folder.path, object), bytes: 5 });

    await uploads.remove(object);
    expect(await uploads.file(object)).toBeNull();
    await uploads.remove(object);
  });

  test("another page is not answered, and the address takes nothing but its own bytes", async () => {
    const sendTo = await uploads.open("uploads/org_1/upl_b", 3, PAGE);
    const short = await fetch(sendTo, { method: "PUT", body: "hi" });
    expect(short.status).toBe(400);
    const elsewhere = await fetch(sendTo, { method: "PUT", body: "hey", headers: { origin: "https://else.example" } });
    expect(elsewhere.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("an object that is there is never written over", async () => {
    await mkdir(join(folder.path, "uploads/org_1"), { recursive: true });
    await writeFile(join(folder.path, "uploads/org_1/upl_c"), "kept");
    expect(await failure(uploads.open("uploads/org_1/upl_c", 4, PAGE))).toBeInstanceOf(DirectUploadError);
  });

  test("only plain names: nothing that climbs out of the bucket or its mount", async () => {
    for (const name of ["", "../etc/passwd", "uploads//x", "/uploads/x", "uploads/x/", "uploads/a b", "uploads/x.."]) {
      expect(await failure(uploads.open(name, 1, PAGE))).toBeInstanceOf(DirectUploadError);
      expect(await failure(uploads.file(name))).toBeInstanceOf(DirectUploadError);
      expect(await failure(uploads.remove(name))).toBeInstanceOf(DirectUploadError);
    }
  });

  test("a refusal, or an address of another place, opens nothing", async () => {
    expect((await failure(answering(folder.path, 403, null).open("uploads/x", 1, PAGE))).message).toContain(
      "answered 403",
    );
    expect((await failure(answering(folder.path, 200, null).open("uploads/x", 1, PAGE))).message).toContain(
      "answered 200",
    );
    expect(
      (await failure(answering(folder.path, 200, "https://evil.example/upload?upload_id=1").open("uploads/x", 1, PAGE)))
        .message,
    ).toContain("elsewhere");
    expect(
      await answering(folder.path, 200, "https://storage.googleapis.com/upload/storage/v1/b/b/o?upload_id=1").open(
        "uploads/x",
        1,
        PAGE,
      ),
    ).toBe("https://storage.googleapis.com/upload/storage/v1/b/b/o?upload_id=1");
  });
});

describe("the service's token from the metadata server", () => {
  test("is kept until a minute before it runs out, and asked for once by all who wait", async () => {
    let now = new Date("2026-12-11T06:00:00Z");
    const { get, asked } = metadataServer([tokenReply("one", 3600), tokenReply("two", 3600)]);
    const tokenOf = metadataToken(get, () => now);
    expect(await Promise.all([tokenOf(), tokenOf(), tokenOf()])).toEqual(["one", "one", "one"]);
    expect(asked).toEqual([{ url: METADATA_TOKEN, flavour: "Google" }]);
    now = new Date(now.getTime() + 58 * 60_000);
    expect(await tokenOf()).toBe("one");
    now = new Date(now.getTime() + 61_000);
    expect(await tokenOf()).toBe("two");
    expect(asked).toHaveLength(2);
  });

  test("a refusal or an answer without a token is an error, and the next ask tries again", async () => {
    const { get } = metadataServer([
      new Response(null, { status: 404 }),
      Response.json({ token: "x" }),
      tokenReply("three", 3600),
    ]);
    const tokenOf = metadataToken(get, AT_SIX);
    expect((await failure(tokenOf())).message).toContain("answered 404");
    expect((await failure(tokenOf())).message).toContain("no token");
    expect(await tokenOf()).toBe("three");
  });
});
