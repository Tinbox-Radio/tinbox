import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Opened = z.object({ sendTo: z.string(), upload: z.string() });
const NotOpened = z.object({ sendTo: z.null(), upload: z.null() });
const Given = z.object({
  changed: z.boolean(),
  item: z.object({ id: z.string(), audio: z.object({ bytes: z.number() }).nullable() }),
});
const Refusal = z.object({ error: z.object({ code: z.string() }) });
const Audit = z.object({ entries: z.array(z.object({ action: z.string(), after: z.unknown() })) });

const PAGE = "https://tinbox.test";

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

/** What the page does with the address: one PUT of the bytes, without a cookie or a token. */
const send = (sendTo: string, content: string) =>
  fetch(sendTo, { method: "PUT", body: content, headers: { origin: PAGE } });

const codeOf = (reply: Reply): string => Refusal.parse(reply.body).error.code;

describe("an item's audio uploaded to the bucket directly", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let programmer: Person;
  let viewer: Person;
  let song: string;
  let other: string;

  const library = (person: Person, method: string, path: string, body?: unknown) =>
    api.call(method, `/api/orgs/${org.orgId}/library${path}`, { cookie: person.cookie, body });
  const open = (itemId: string, bytes: number, as: Person = programmer) =>
    library(as, "POST", `/items/${itemId}/audio/upload`, { bytes });
  const uploaded = (itemId: string, upload: string, name: string | null = "song.mp3", cues = "") =>
    library(programmer, "POST", `/items/${itemId}/audio/uploaded${cues}`, { upload, name });
  const uploadsLeft = async (): Promise<string[]> => {
    try {
      return await readdir(join(api.mediaRoot, "uploads", org.orgId));
    } catch {
      return [];
    }
  };

  beforeAll(async () => {
    api = await createTestApp({ publicUrl: PAGE, directUploads: true });
    org = await api.newOrg("quay");
    main = made(
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "main", slug: "main", timezone: "Europe/Brussels" },
      }),
    );
    programmer = await api.newMember(org, "programmer@quay.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@quay.test", [{ stationId: main, role: "viewer" }]);
    song = made(await library(org.owner, "POST", "/items", { kind: "song", title: "Harbour lights" }));
    other = made(await library(org.owner, "POST", "/items", { kind: "song", title: "Low tide" }));
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("is opened for the page's own address, the bytes go to the bucket and the item plays them", async () => {
    const content = "a recording longer than one request may be";
    const { sendTo, upload } = ok(Opened, await open(song, content.length));
    const opened = api.bucket?.opened.at(-1);
    expect(opened?.bytes).toBe(content.length);
    expect(opened?.origin).toBe(PAGE);
    expect(opened?.ifGenerationMatch).toBe("0");
    expect(opened?.object).toMatch(new RegExp(`^uploads/${org.orgId}/[\\w-]+$`));

    // Named before it has all arrived: nothing is taken, and the ticket still holds after.
    expect(codeOf(await uploaded(song, upload))).toBe("not_sent");
    expect((await send(sendTo, content)).status).toBe(200);
    const given = ok(Given, await uploaded(song, upload, "Harbour lights (long).mp3", "?cues=measure"));
    expect(given).toMatchObject({ changed: true, item: { id: song, audio: { bytes: content.length } } });
    // The upload is gone once it is in the store, so a ticket opens nothing a second time.
    expect(await uploadsLeft()).toEqual([]);
    expect(codeOf(await uploaded(song, upload))).toBe("not_sent");

    const trail = ok(
      Audit,
      await api.call("GET", `/api/orgs/${org.orgId}/audit?entityType=item`, { cookie: org.owner.cookie }),
    );
    expect(trail.entries[0]).toMatchObject({ action: "item.audio", after: { fileName: "Harbour lights (long).mp3" } });
  });

  test("a ticket opens for its own item of its own organisation and nowhere else", async () => {
    const { sendTo, upload } = ok(Opened, await open(song, 5));
    expect((await send(sendTo, "hello")).status).toBe(200);
    expect(codeOf(await uploaded(other, upload))).toBe("not_an_upload");
    expect(codeOf(await uploaded(song, `${upload}x`))).toBe("not_an_upload");
    expect(codeOf(await uploaded(song, "v1.abc.def"))).toBe("not_an_upload");
    const elsewhere = await api.newOrg("elsewhere");
    const theirs = made(
      await api.call("POST", `/api/orgs/${elsewhere.orgId}/library/items`, {
        cookie: elsewhere.owner.cookie,
        body: { kind: "song", title: "Far away" },
      }),
    );
    const stolen = await api.call("POST", `/api/orgs/${elsewhere.orgId}/library/items/${theirs}/audio/uploaded`, {
      cookie: elsewhere.owner.cookie,
      body: { upload, name: null },
    });
    expect(codeOf(stolen)).toBe("not_an_upload");
    // Still the right one for its own item.
    expect(ok(Given, await uploaded(song, upload)).changed).toBe(true);
  });

  test("a ticket holds for a week, as the bucket's address does", async () => {
    const { sendTo, upload } = ok(Opened, await open(other, 5));
    expect((await send(sendTo, "tides")).status).toBe(200);
    api.advance(7 * 24 * 60 * 60 * 1000);
    expect(codeOf(await uploaded(other, upload))).toBe("not_an_upload");
  });

  test("a file that is no audio is refused and its upload taken away all the same", async () => {
    const content = "<html>not a recording</html>";
    const { sendTo, upload } = ok(Opened, await open(other, content.length));
    expect((await send(sendTo, content)).status).toBe(200);
    const object = api.bucket?.opened.at(-1)?.object ?? "";
    expect(await Bun.file(join(api.mediaRoot, object)).exists()).toBe(true);
    expect(codeOf(await uploaded(other, upload))).toBe("not_audio");
    expect(await Bun.file(join(api.mediaRoot, object)).exists()).toBe(false);
  });

  test("only who edits the library opens one, for an item there is, of a length an item's audio may have", async () => {
    expect((await open(song, 10, viewer)).status).toBe(403);
    expect((await open("itm_01JZZZZZZZZZZZZZZZZZZZZZZZ", 10)).status).toBe(404);
    expect((await open(song, 0)).status).toBe(400);
    expect((await open(song, 1024 * 1024 * 1024 + 1)).status).toBe(400);
    expect((await library(viewer, "POST", `/items/${song}/audio/uploaded`, { upload: "x", name: null })).status).toBe(
      403,
    );
  });

  test("the page may send to the bucket, and to nowhere else", async () => {
    const reply = await api.app.request("/health");
    const policy = reply.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`connect-src 'self' ${new URL(api.bucket?.url ?? "").origin};`);
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});

describe("where uploads do not go to a bucket", () => {
  let api: TestApp;

  beforeAll(async () => {
    api = await createTestApp();
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("the answer says to send the file to the API, and nothing is opened", async () => {
    const org = await api.newOrg("quay");
    const library = (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body });
    const song = made(await library("POST", "/items", { kind: "song", title: "Harbour lights" }));
    expect(ok(NotOpened, await library("POST", `/items/${song}/audio/upload`, { bytes: 10 }))).toEqual({
      sendTo: null,
      upload: null,
    });
    expect((await library("POST", `/items/${song}/audio/uploaded`, { upload: "x", name: null })).status).toBe(404);
    const policy = (await api.app.request("/health")).headers.get("content-security-policy") ?? "";
    expect(policy).toContain("connect-src 'self';");
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
