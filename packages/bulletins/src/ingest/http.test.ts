import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HttpSource } from "../source.ts";
import { isPublicAddress } from "./address.ts";
import { PUBLIC_ONLY, type AddressPolicy, type Fetched, type FetchLimits, type SourceState } from "./fetch.ts";
import { fetchHttp, requestHeaders } from "./http.ts";
import { fetchFailure, localPolicy } from "./testing.ts";

const LIMITS: FetchLimits = { maxBytes: 10_000, timeoutMs: 5_000 };
const NEWS = new Uint8Array(4_000).map((_, index) => index % 251);
const MODIFIED = "Mon, 11 Jan 2027 06:55:00 GMT";

const audio = (headers: Record<string, string> = {}): Response =>
  new Response(NEWS, { headers: { "content-type": "audio/mpeg", ...headers } });

describe("reading a bulletin from a web address", () => {
  let server: ReturnType<typeof Bun.serve>;
  let scratch: string;
  let folder: string;
  /** What the server was asked: path and the headers that matter. */
  const asked: { path: string; host: string | null; ifNoneMatch: string | null; authorization: string | null }[] = [];

  const routes: Record<string, (request: Request) => Response | Promise<Response>> = {
    "/news/latest.mp3": (request) =>
      request.headers.get("if-none-match") === '"v1"'
        ? new Response(null, { status: 304 })
        : audio({ etag: '"v1"', "last-modified": MODIFIED }),
    "/moved": () => new Response(null, { status: 302, headers: { location: "/news/latest.mp3" } }),
    "/share": () => new Response(null, { status: 302, headers: { location: "/cdn/file" } }),
    "/cdn/file": () => audio({ "content-disposition": 'attachment; filename="Weer vandaag.mp3"' }),
    "/named": () => audio({ "content-disposition": "attachment; filename*=UTF-8''nieuws%20caf%C3%A9.mp3" }),
    "/inside": () =>
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }),
    "/elsewhere": () => new Response(null, { status: 307, headers: { location: "http://other.test/a.mp3" } }),
    "/ftp": () => new Response(null, { status: 302, headers: { location: "ftp://feeds.test/a.mp3" } }),
    "/loop": () => new Response(null, { status: 302, headers: { location: "/loop" } }),
    "/nowhere": () => new Response(null, { status: 302 }),
    "/page": () =>
      new Response("<html>Sign in to view this file</html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    "/large": () => new Response(new Uint8Array(10_001), { headers: { "content-type": "audio/mpeg" } }),
    "/stream": () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (let part = 0; part < 6; part += 1) controller.enqueue(new Uint8Array(2_000));
            controller.close();
          },
        }),
        { headers: { "content-type": "audio/mpeg" } },
      ),
    "/empty": () => new Response(new Uint8Array(0), { headers: { "content-type": "audio/mpeg" } }),
    "/secret": () => new Response("no", { status: 401 }),
    "/forbidden": () => new Response("no", { status: 403 }),
    "/gone": () => new Response("no", { status: 410 }),
    "/broken": () => new Response("no", { status: 503 }),
    "/slow": async () => {
      await Bun.sleep(2_000);
      return audio();
    },
  };

  const source = (path: string, more: Partial<HttpSource> = {}): HttpSource => ({
    kind: "http",
    url: `http://feeds.test:${server.port}${path}`,
    username: null,
    ...more,
  });

  const look = (
    path: string,
    options: { previous?: SourceState | null; limits?: FetchLimits; policy?: AddressPolicy } = {},
  ): Promise<Fetched> =>
    fetchHttp(
      { source: source(path), password: null, previous: options.previous ?? null, folder },
      options.policy ?? localPolicy(),
      options.limits ?? LIMITS,
    );

  /** A look at any address, with the policy of real use unless told otherwise. */
  const direct = (url: string, policy: AddressPolicy = PUBLIC_ONLY): Promise<Fetched> =>
    fetchHttp(
      { source: { kind: "http", url, username: null }, password: null, previous: null, folder },
      policy,
      LIMITS,
    );

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), "tinbox-http-"));
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const { pathname } = new URL(request.url);
        asked.push({
          path: pathname,
          host: request.headers.get("host"),
          ifNoneMatch: request.headers.get("if-none-match"),
          authorization: request.headers.get("authorization"),
        });
        return routes[pathname]?.(request) ?? new Response("not here", { status: 404 });
      },
    });
  });
  afterAll(async () => {
    await server.stop(true);
    await rm(scratch, { recursive: true, force: true });
  });
  beforeEach(async () => {
    asked.length = 0;
    folder = await mkdtemp(join(scratch, "look-"));
  });

  test("the file arrives whole, with its name and what the server calls this version", async () => {
    const fetched = await look("/news/latest.mp3");
    if (fetched.kind !== "file") throw new Error("expected a file");
    expect(new Uint8Array(await readFile(fetched.path))).toEqual(NEWS);
    expect(fetched).toMatchObject({
      bytes: 4_000,
      fileName: "latest.mp3",
      modifiedAt: new Date(MODIFIED),
      state: { url: `http://feeds.test:${server.port}/news/latest.mp3`, etag: '"v1"', modified: MODIFIED },
    });
    // The connection went to the address that was checked; the server still saw the name.
    expect(asked).toEqual([
      { path: "/news/latest.mp3", host: `feeds.test:${server.port}`, ifNoneMatch: null, authorization: null },
    ]);
  });

  test("the next look asks only for something newer", async () => {
    const first = await look("/news/latest.mp3");
    const second = await look("/news/latest.mp3", { previous: first.state });
    expect(second).toEqual({ kind: "unchanged", state: first.state });
    expect(asked.at(-1)?.ifNoneMatch).toBe('"v1"');
  });

  test("what another address said last time is not held against this one", async () => {
    const first = await look("/news/latest.mp3");
    const other = await look("/moved", { previous: first.state });
    expect(other.kind).toBe("file");
    expect(asked.map((request) => request.ifNoneMatch)).toEqual([null, null, null]);
  });

  test("a shared link is followed to the file, which keeps the name it is saved under", async () => {
    expect(await look("/share")).toMatchObject({ kind: "file", bytes: 4_000, fileName: "Weer vandaag.mp3" });
    expect(await look("/named")).toMatchObject({ fileName: "nieuws café.mp3" });
  });

  test("a redirect into a private network, or to another kind of address, is not followed", async () => {
    expect(await fetchFailure(look("/inside"))).toBe("not_allowed");
    // A name the policy does not know: nothing is connected to.
    expect(await fetchFailure(look("/elsewhere"))).toBe("unreachable");
    expect(await fetchFailure(look("/ftp"))).toBe("bad_response");
    expect(await fetchFailure(look("/nowhere"))).toBe("bad_response");
  });

  test("a redirect that never ends is given up on", async () => {
    expect(await fetchFailure(look("/loop"))).toBe("bad_response");
    expect(asked.length).toBe(6);
  });

  test("a web page instead of a file is named for what it is", async () => {
    expect(await fetchFailure(look("/page"))).toBe("not_audio");
  });

  test("a file larger than a bulletin can be is stopped, announced or not", async () => {
    expect(await fetchFailure(look("/large"))).toBe("too_large");
    expect(await fetchFailure(look("/stream"))).toBe("too_large");
    expect(await fetchFailure(look("/empty"))).toBe("incomplete");
  });

  test("the server's refusals are told apart", async () => {
    expect(await fetchFailure(look("/secret"))).toBe("denied");
    expect(await fetchFailure(look("/forbidden"))).toBe("denied");
    expect(await fetchFailure(look("/missing"))).toBe("not_found");
    expect(await fetchFailure(look("/gone"))).toBe("not_found");
    expect(await fetchFailure(look("/broken"))).toBe("bad_response");
  });

  test("a server that takes too long costs no more than the time allowed", async () => {
    const started = performance.now();
    expect(await fetchFailure(look("/slow", { limits: { maxBytes: 10_000, timeoutMs: 200 } }))).toBe("timeout");
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  test("this machine and private networks are refused, by address and by name", async () => {
    for (const url of [
      `http://127.0.0.1:${server.port}/news/latest.mp3`,
      `http://localhost:${server.port}/news/latest.mp3`,
      `http://[::1]:${server.port}/news/latest.mp3`,
      "http://169.254.169.254/latest/meta-data",
      "http://192.168.1.101/",
      "http://[::ffff:10.0.0.1]/",
    ]) {
      expect([url, await fetchFailure(direct(url))]).toEqual([url, "not_allowed"]);
    }
    // A name with one address outside and one inside is not trusted at all.
    const mixed: AddressPolicy = { resolve: () => Promise.resolve(["8.8.8.8", "10.0.0.7"]), allow: isPublicAddress };
    expect(await fetchFailure(direct("http://mixed.test/a.mp3", mixed))).toBe("not_allowed");
    expect(asked).toEqual([]);
  });
});

describe("a transfer that breaks off", () => {
  let server: Server;
  let port = 0;
  let scratch: string;

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), "tinbox-http-"));
    // Promises 4,000 bytes, sends 1,500 and hangs up.
    server = createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => {
        socket.write(
          "HTTP/1.1 200 OK\r\ncontent-type: audio/mpeg\r\ncontent-length: 4000\r\nconnection: close\r\n\r\n",
        );
        socket.end(new Uint8Array(1_500));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (typeof address === "object" && address !== null) port = address.port;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(scratch, { recursive: true, force: true });
  });

  test("is not taken for the whole file", async () => {
    const attempt = fetchHttp(
      {
        source: { kind: "http", url: `http://feeds.test:${port}/a.mp3`, username: null },
        password: null,
        previous: null,
        folder: scratch,
      },
      localPolicy(),
      LIMITS,
    );
    expect(attempt).rejects.toMatchObject({ code: "incomplete" });
  });

  test("and a port where nobody listens is unreachable", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const address = closed.address();
    const free = typeof address === "object" && address !== null ? address.port : 0;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const attempt = fetchHttp(
      {
        source: { kind: "http", url: `http://feeds.test:${free}/a.mp3`, username: null },
        password: null,
        previous: null,
        folder: scratch,
      },
      localPolicy(),
      LIMITS,
    );
    expect(attempt).rejects.toMatchObject({ code: "unreachable" });
  });
});

describe("what a web address is sent", () => {
  const first = new URL("https://feeds.example.test/private/weer.mp3");
  const withName: HttpSource = { kind: "http", url: first.href, username: "radio" };
  const basic = `Basic ${Buffer.from("radio:zee wind").toString("base64")}`;

  test("the password goes to the address it was given for, over https only", () => {
    expect(requestHeaders(withName, "zee wind", first, first, null)["authorization"]).toBe(basic);
    const samePlace = new URL("https://feeds.example.test/other/path.mp3");
    expect(requestHeaders(withName, "zee wind", samePlace, first, null)["authorization"]).toBe(basic);
  });

  test("it does not follow a redirect to another server, another port or plain http", () => {
    for (const hop of [
      "https://cdn.example.test/private/weer.mp3",
      "https://feeds.example.test:8443/private/weer.mp3",
      "http://feeds.example.test/private/weer.mp3",
    ]) {
      expect(requestHeaders(withName, "zee wind", new URL(hop), first, null)["authorization"]).toBeUndefined();
    }
  });

  test("a source without a name sends none, and asks for the file as it is", () => {
    const open: HttpSource = { kind: "http", url: first.href, username: null };
    expect(requestHeaders(open, "left over", first, first, { etag: '"v2"', modified: "yesterday" })).toEqual({
      accept: "audio/*, application/octet-stream;q=0.9, */*;q=0.5",
      "accept-encoding": "identity",
      "user-agent": "tinbox-feed-reader",
      "if-none-match": '"v2"',
      "if-modified-since": "yesterday",
    });
  });
});
