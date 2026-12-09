import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FtpSource } from "../source.ts";
import { PUBLIC_ONLY, type Fetched, type FetchLimits, type SourceState } from "./fetch.ts";
import { fetchFtp } from "./ftp.ts";
import { fetchFailure, ftpTestServer, localPolicy, type FtpTestServer } from "./testing.ts";

const LIMITS: FetchLimits = { maxBytes: 10_000, timeoutMs: 5_000 };
const NEWS = new Uint8Array(4_000).map((_, index) => index % 251);
const SEVEN = new Date("2027-01-11T06:55:00Z");

describe("reading a bulletin from an FTP server", () => {
  let server: FtpTestServer;
  let folder: string;
  let scratch: string;

  const source = (more: Partial<FtpSource> = {}): FtpSource => ({
    kind: "ftp",
    host: "feeds.test",
    port: server.port,
    path: "/news/latest.mp3",
    username: "radio",
    secure: false,
    ...more,
  });

  const look = (
    options: { source?: FtpSource; password?: string | null; previous?: SourceState | null; limits?: FetchLimits } = {},
  ): Promise<Fetched> =>
    fetchFtp(
      {
        source: options.source ?? source(),
        password: options.password === undefined ? "zeewind" : options.password,
        previous: options.previous ?? null,
        folder,
      },
      localPolicy(),
      options.limits ?? LIMITS,
    );

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), "tinbox-ftp-"));
  });
  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true });
  });
  beforeEach(async () => {
    server = await ftpTestServer();
    server.files.set("/news/latest.mp3", { bytes: NEWS, modified: SEVEN });
    folder = await mkdtemp(join(scratch, "look-"));
  });
  afterEach(async () => {
    await server.close();
  });

  test("the file arrives whole, with its name, size and date", async () => {
    const fetched = await look();
    if (fetched.kind !== "file") throw new Error("expected a file");
    expect(new Uint8Array(await readFile(fetched.path))).toEqual(NEWS);
    expect(fetched).toMatchObject({
      bytes: 4_000,
      fileName: "latest.mp3",
      modifiedAt: SEVEN,
      state: { size: 4_000, mdtm: "2027-01-11T06:55:00.000Z" },
    });
    expect(server.commands).toContain("USER radio");
    expect(server.commands).toContain("RETR /news/latest.mp3");
    expect(server.commands.join(" ")).not.toContain("zeewind");
  });

  test("a file with the size and date of last time is not fetched again", async () => {
    const first = await look();
    server.commands.length = 0;
    const second = await look({ previous: first.state });
    expect(second).toEqual({ kind: "unchanged", state: first.state });
    expect(server.commands.some((command) => command.startsWith("RETR"))).toBe(false);

    // A new bulletin of the very same size still has another date.
    server.files.set("/news/latest.mp3", { bytes: NEWS.toReversed(), modified: new Date(SEVEN.getTime() + 3_600_000) });
    expect((await look({ previous: first.state })).kind).toBe("file");
  });

  test("a server that cannot say size or date is read every time", async () => {
    server.supports.size = false;
    server.supports.mdtm = false;
    const first = await look();
    expect(first).toMatchObject({ kind: "file", bytes: 4_000, modifiedAt: null, state: {} });
    expect((await look({ previous: first.state })).kind).toBe("file");
  });

  test("an older server without EPSV is read through PASV", async () => {
    server.supports.epsv = false;
    expect(await look()).toMatchObject({ kind: "file", bytes: 4_000 });
    expect(server.commands).toContain("PASV");
  });

  test("a wrong password is told apart from a missing file", async () => {
    expect(await fetchFailure(look({ password: "wrong" }))).toBe("denied");
    expect(await fetchFailure(look({ source: source({ path: "/news/yesterday.mp3" }) }))).toBe("not_found");
  });

  test("a server that sends the client to another address for the file is refused", async () => {
    server.supports.epsv = false;
    server.pasvHost = "10.0.0.5";
    expect(await fetchFailure(look())).toBe("bad_response");
  });

  test("a file caught while it was being written is left for the next look", async () => {
    server.sendOnly = 1_500;
    expect(await fetchFailure(look())).toBe("incomplete");
    // A server that cannot say how large the file should be gives no way to tell: what comes is
    // taken, and the next look brings the whole file as a new bulletin.
    server.supports.size = false;
    expect(await look()).toMatchObject({ kind: "file", bytes: 1_500 });
  });

  test("a file larger than a bulletin can be is not taken, with or without a size up front", async () => {
    const small: FetchLimits = { maxBytes: 3_999, timeoutMs: 5_000 };
    expect(await fetchFailure(look({ limits: small }))).toBe("too_large");
    expect(server.commands.some((command) => command.startsWith("RETR"))).toBe(false);
    server.supports.size = false;
    expect(await fetchFailure(look({ limits: small }))).toBe("too_large");
  });

  test("a server that never answers costs no more than the time allowed", async () => {
    server.silent = true;
    const started = performance.now();
    expect(await fetchFailure(look({ limits: { maxBytes: 10_000, timeoutMs: 300 } }))).toBe("timeout");
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  test("nobody listening is unreachable", async () => {
    const port = server.port;
    await server.close();
    expect(await fetchFailure(look({ source: source({ port }) }))).toBe("unreachable");
  });

  test("a name that leads into a private network is not connected to", async () => {
    const attempt = fetchFtp(
      { source: source({ host: "127.0.0.1" }), password: "zeewind", previous: null, folder },
      PUBLIC_ONLY,
      LIMITS,
    );
    expect(await fetchFailure(attempt)).toBe("not_allowed");
    expect(await fetchFailure(look({ source: source({ host: "elsewhere.test" }) }))).toBe("unreachable");
    expect(server.commands).toEqual([]);
  });
});
