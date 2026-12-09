import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:tls";
import { createListener, ListenError, type ListenLimits } from "./listen.ts";
import { localStreams } from "./testing.ts";

const LIMITS: ListenLimits = {
  enoughBytes: 8 * 1024,
  listenMs: 400,
  minBytes: 1024,
  totalMs: 2000,
  maxHeadBytes: 2048,
  maxPlaylistBytes: 4096,
  maxHops: 3,
};
const SOUND = new Uint8Array(12_000).map((_, index) => index % 251);

/** A certificate for `name` that only this test signs for; made here so no key lives in the repository. */
async function certificateFor(name: string, folder: string): Promise<{ key: string; cert: string }> {
  const key = join(folder, `${name}.key`);
  const cert = join(folder, `${name}.crt`);
  const made = Bun.spawn(
    [
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "2",
      "-subj",
      `/CN=${name}`,
      "-addext",
      `subjectAltName=DNS:${name}`,
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  if ((await made.exited) !== 0)
    throw new Error(`openssl made no certificate: ${await new Response(made.stderr).text()}`);
  return { key: await readFile(key, "utf8"), cert: await readFile(cert, "utf8") };
}

/** Why listening failed, or "listened" when it did not. */
async function reason(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
    return "listened";
  } catch (error) {
    if (error instanceof ListenError) return error.reason;
    throw error;
  }
}

describe("listening to a stream over https", () => {
  let folder: string;
  let server: Server;
  let port: number;
  let authority: string;
  /** The name each connection asked for (SNI). */
  const asked: (string | false | null | undefined)[] = [];

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "tinbox-tls-"));
    const { key, cert } = await certificateFor("stream.test", folder);
    authority = cert;
    server = createServer({ key, cert }, (socket) => {
      asked.push(socket.servername);
      socket.on("error", () => {});
      socket.once("data", () => {
        socket.write("ICY 200 OK\r\ncontent-type: audio/mpeg\r\n\r\n");
        socket.write(SOUND);
      });
    });
    server.on("tlsClientError", () => {});
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address: AddressInfo | string | null = server.address();
    if (address === null || typeof address === "string") throw new Error("the test server has no port");
    port = address.port;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(folder, { recursive: true, force: true });
  });

  test("a certificate that is trusted for the name in the address", async () => {
    const listen = createListener({ policy: localStreams(), limits: LIMITS, trust: authority });
    const capture = await listen(`https://stream.test:${port}/live`);
    expect(capture.bytes.byteLength).toBeGreaterThanOrEqual(LIMITS.enoughBytes);
    expect([...capture.bytes.subarray(0, 300)]).toEqual([...SOUND.subarray(0, 300)]);
    // Connected to by number, asked for by name.
    expect(asked.at(-1)).toBe("stream.test");
  });

  test("a certificate nobody vouches for is refused", async () => {
    const listen = createListener({ policy: localStreams(), limits: LIMITS });
    expect(await reason(listen(`https://stream.test:${port}/live`))).toBe("unreachable");
  });

  test("a certificate for another name is refused", async () => {
    const listen = createListener({ policy: localStreams(["other.test"]), limits: LIMITS, trust: authority });
    expect(await reason(listen(`https://other.test:${port}/live`))).toBe("unreachable");
  });
});
