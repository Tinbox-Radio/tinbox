import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { PUBLIC_ONLY } from "@tinbox/bulletins/ingest";
import { createListener, HLS, ListenError, parseHead, playlistTarget, type ListenLimits } from "./listen.ts";
import { localStreams, plays, says, saysNothing, sends, streamTestServer, type StreamTestServer } from "./testing.ts";

const LIMITS: ListenLimits = {
  enoughBytes: 16 * 1024,
  listenMs: 400,
  minBytes: 1024,
  totalMs: 2000,
  maxHeadBytes: 2048,
  maxPlaylistBytes: 4096,
  maxHops: 3,
};
/** A sound every byte of which says where in it it is, so a capture can be checked. */
const SOUND = new Uint8Array(10_000).map((_, index) => index % 251);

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

describe("listening to a stream", () => {
  let server: StreamTestServer;
  let other: StreamTestServer;
  const listen = createListener({ policy: localStreams(["stream.test", "cdn.test"]), limits: LIMITS });
  const at = (path: string): string => `http://stream.test:${server.port}${path}`;

  beforeAll(async () => {
    server = await streamTestServer();
    other = await streamTestServer();
  });
  afterAll(async () => {
    await server.close();
    await other.close();
  });
  beforeEach(() => {
    server.paths.clear();
    other.paths.clear();
    server.requests.length = 0;
    other.requests.length = 0;
  });

  test("an Icecast stream: enough sound is taken and the listener leaves", async () => {
    server.paths.set("/live", plays(SOUND));
    const capture = await listen(at("/live"));
    expect(capture.contentType).toBe("audio/mpeg");
    expect(capture.bytes.byteLength).toBeGreaterThanOrEqual(LIMITS.enoughBytes);
    // Never much more than was asked for: one piece at most.
    expect(capture.bytes.byteLength).toBeLessThan(LIMITS.enoughBytes + 64 * 1024);
    // The sound as it was sent, from its start.
    expect([...capture.bytes.subarray(0, 600)]).toEqual([...SOUND.subarray(0, 600)]);
    expect(server.requests).toEqual([
      {
        line: "GET /live HTTP/1.0",
        headers: {
          host: `stream.test:${server.port}`,
          "user-agent": "tinbox-stream-listener",
          accept: "*/*",
          connection: "close",
        },
      },
    ]);
  });

  test("a SHOUTcast server that answers 'ICY 200 OK' is a stream like any other", async () => {
    server.paths.set(
      "/",
      plays(SOUND, { first: "ICY 200 OK", headers: { "icy-name": "Radio Pier", "icy-br": "192" } }),
    );
    const capture = await listen(at("/"));
    expect(capture.contentType).toBe("audio/mpeg");
    expect([...capture.bytes.subarray(0, 300)]).toEqual([...SOUND.subarray(0, 300)]);
    // An address without a path asks for "/", with its query when it has one.
    expect(await reason(listen(`http://stream.test:${server.port}?sid=1`))).toBe("not_found");
    expect(server.requests.map((request) => request.line)).toEqual(["GET / HTTP/1.0", "GET /?sid=1 HTTP/1.0"]);
  });

  test("a slow stream is listened to for the listening time and no longer", async () => {
    server.paths.set("/slow", plays(SOUND, { pieceBytes: 300, everyMs: 20 }));
    const started = performance.now();
    const capture = await listen(at("/slow"));
    const took = performance.now() - started;
    expect(took).toBeGreaterThanOrEqual(LIMITS.listenMs - 50);
    expect(took).toBeLessThan(LIMITS.totalMs);
    expect(capture.bytes.byteLength).toBeGreaterThanOrEqual(LIMITS.minBytes);
    expect(capture.bytes.byteLength).toBeLessThan(LIMITS.enoughBytes);
  });

  test("a stream sent in chunks comes out whole", async () => {
    server.paths.set("/chunked", (socket) => {
      socket.write("HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nTransfer-Encoding: chunked\r\n\r\n");
      // Pieces cut at odd places, the size line of one in two parts.
      const send = (from: number, to: number): void => {
        const size = `${(to - from).toString(16)};x=1\r\n`;
        socket.write(size.slice(0, 2));
        socket.write(size.slice(2));
        socket.write(SOUND.subarray(from, to));
        socket.write("\r\n");
      };
      send(0, 1);
      send(1, 4097);
      send(4097, 10_000);
      socket.end("0\r\n\r\n");
    });
    const capture = await listen(at("/chunked"));
    expect(capture.bytes.byteLength).toBe(SOUND.byteLength);
    expect(Buffer.compare(capture.bytes, SOUND)).toBe(0);
  });

  test("a file with a length is taken as far as it goes", async () => {
    server.paths.set(
      "/jingle.mp3",
      says(200, { "content-type": "audio/mpeg", "content-length": "5000" }, SOUND.subarray(0, 5000)),
    );
    expect((await listen(at("/jingle.mp3"))).bytes.byteLength).toBe(5000);
  });

  test("an address that sends on is followed, each hop checked like the first", async () => {
    server.paths.set("/listen", says(302, { location: `http://cdn.test:${other.port}/live?token=1` }));
    server.paths.set("/relative", says(307, { location: "/live" }));
    server.paths.set("/live", plays(SOUND));
    other.paths.set("/live?token=1", plays(SOUND, { headers: { "content-type": "audio/aacp" } }));
    expect((await listen(at("/listen"))).contentType).toBe("audio/aacp");
    expect(other.requests[0]?.headers["host"]).toBe(`cdn.test:${other.port}`);
    expect((await listen(at("/relative"))).contentType).toBe("audio/mpeg");

    // Into Tinbox's own network, to a name nobody knows, to something that is no web address.
    server.paths.set("/inside", says(302, { location: "http://169.254.169.254/latest/meta-data" }));
    server.paths.set("/local", says(302, { location: `http://127.0.0.2:${other.port}/live` }));
    server.paths.set("/unknown", says(302, { location: "http://nobody.test/live" }));
    server.paths.set("/file", says(302, { location: "file:///etc/passwd" }));
    server.paths.set("/nowhere", says(302));
    server.paths.set("/loop", says(302, { location: "/loop" }));
    expect(await reason(listen(at("/inside")))).toBe("not_allowed");
    expect(await reason(listen(at("/local")))).toBe("not_allowed");
    expect(await reason(listen(at("/unknown")))).toBe("unreachable");
    expect(await reason(listen(at("/file")))).toBe("not_a_stream");
    expect(await reason(listen(at("/nowhere")))).toBe("bad_response");
    expect(await reason(listen(at("/loop")))).toBe("bad_response");
    expect(server.requests.filter((request) => request.line.startsWith("GET /loop")).length).toBe(LIMITS.maxHops + 1);
    expect(other.requests.length).toBe(1);
  });

  test("a playlist leads to the stream it names", async () => {
    const stream = `http://cdn.test:${other.port}/live`;
    other.paths.set("/live", plays(SOUND, { first: "ICY 200 OK" }));
    server.paths.set(
      "/listen.m3u",
      says(200, { "content-type": "audio/x-mpegurl" }, `#EXTM3U\n#EXTINF:-1,Pier\n${stream}\n`),
    );
    server.paths.set(
      "/listen.pls",
      says(200, { "content-type": "audio/x-scpls" }, `[playlist]\nNumberOfEntries=1\nFile1=${stream}\nTitle1=Pier\n`),
    );
    // Named by its ending only, with a length and a connection the server keeps open.
    server.paths.set("/plain.m3u", (socket) => {
      const body = `${stream}\r\n`;
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: ${body.length}\r\n\r\n${body}`);
    });
    for (const path of ["/listen.m3u", "/listen.pls", "/plain.m3u"]) {
      // oxlint-disable-next-line no-await-in-loop
      expect((await listen(at(path))).bytes.byteLength).toBeGreaterThanOrEqual(LIMITS.enoughBytes);
    }
    expect(other.requests.length).toBe(3);

    server.paths.set("/inside.m3u", says(200, { "content-type": "audio/x-mpegurl" }, "http://10.0.0.5:8000/live\n"));
    server.paths.set("/empty.m3u", says(200, { "content-type": "audio/x-mpegurl" }, "#EXTM3U\n"));
    server.paths.set(
      "/hls.m3u8",
      says(200, { "content-type": "application/vnd.apple.mpegurl" }, "#EXTM3U\n#EXT-X-VERSION:3\n"),
    );
    server.paths.set(
      "/huge.m3u",
      says(200, { "content-type": "audio/x-mpegurl" }, "#".repeat(LIMITS.maxPlaylistBytes + 1)),
    );
    expect(await reason(listen(at("/inside.m3u")))).toBe("not_allowed");
    expect(await reason(listen(at("/empty.m3u")))).toBe("not_a_stream");
    expect(await reason(listen(at("/hls.m3u8")))).toBe("not_a_stream");
    expect(await reason(listen(at("/huge.m3u")))).toBe("not_a_stream");
  });

  test("a server without the stream says so in its own way", async () => {
    server.paths.set("/icy404", sends("ICY 404 Resource Not Found\r\nicy-notice1: no source\r\n\r\n"));
    server.paths.set("/gone", says(410));
    server.paths.set("/busy", says(503));
    server.paths.set("/private", says(401));
    server.paths.set("/page", says(200, { "content-type": "text/html; charset=utf-8" }, "<html>Offline</html>"));
    expect(await reason(listen(at("/unmounted")))).toBe("not_found");
    expect(await reason(listen(at("/icy404")))).toBe("not_found");
    expect(await reason(listen(at("/gone")))).toBe("not_found");
    expect(await reason(listen(at("/busy")))).toBe("refused");
    expect(await reason(listen(at("/private")))).toBe("refused");
    expect(await reason(listen(at("/page")))).toBe("not_a_stream");
  });

  test("an answer and then no sound, or too little, is no stream", async () => {
    server.paths.set("/dry", sends("HTTP/1.0 200 OK\r\ncontent-type: audio/mpeg\r\n\r\n"));
    server.paths.set("/drip", (socket) => {
      socket.write("ICY 200 OK\r\ncontent-type: audio/mpeg\r\n\r\n");
      socket.write(SOUND.subarray(0, LIMITS.minBytes - 1));
    });
    expect(await reason(listen(at("/dry")))).toBe("no_sound");
    const started = performance.now();
    expect(await reason(listen(at("/drip")))).toBe("no_sound");
    expect(performance.now() - started).toBeGreaterThanOrEqual(LIMITS.listenMs - 50);
  });

  test("a server that makes no sense, says nothing, or is not there", async () => {
    server.paths.set("/gibberish", sends("EHLO stream.test\r\n\r\n"));
    server.paths.set("/hangup", sends(""));
    server.paths.set(
      "/endless",
      (socket) => void socket.write(`HTTP/1.0 200 OK\r\nx: ${"y".repeat(LIMITS.maxHeadBytes)}`),
    );
    server.paths.set("/mute", saysNothing);
    expect(await reason(listen(at("/gibberish")))).toBe("bad_response");
    expect(await reason(listen(at("/hangup")))).toBe("bad_response");
    expect(await reason(listen(at("/endless")))).toBe("bad_response");
    const started = performance.now();
    expect(await reason(listen(at("/mute")))).toBe("timeout");
    expect(performance.now() - started).toBeGreaterThanOrEqual(LIMITS.totalMs - 50);

    const closed = await streamTestServer();
    await closed.close();
    expect(await reason(listen(`http://stream.test:${closed.port}/live`))).toBe("unreachable");
  });

  test("only web addresses on the public internet are listened to", async () => {
    server.paths.set("/live", plays(SOUND));
    const real = createListener({ policy: PUBLIC_ONLY, limits: LIMITS });
    // The test server is on this machine: the real policy refuses it, by number and by name.
    expect(await reason(real(`http://127.0.0.1:${server.port}/live`))).toBe("not_allowed");
    expect(await reason(real(`http://localhost:${server.port}/live`))).toBe("not_allowed");
    expect(await reason(real(`http://[::1]:${server.port}/live`))).toBe("not_allowed");
    expect(await reason(real("http://169.254.169.254/latest/meta-data"))).toBe("not_allowed");
    expect(await reason(real("http://[::ffff:10.0.0.1]/live"))).toBe("not_allowed");
    expect(await reason(listen("ftp://stream.test/live"))).toBe("not_a_stream");
    expect(await reason(listen("not an address"))).toBe("not_a_stream");
    expect(await reason(listen("http://stream.test:0/live"))).toBe("not_a_stream");
    expect(server.requests).toEqual([]);
  });

  test("a name and password in an address the stream sends on to are not sent", async () => {
    server.paths.set("/listen", says(302, { location: `http://user:secret@cdn.test:${other.port}/live` }));
    other.paths.set("/live", plays(SOUND));
    await listen(at("/listen"));
    expect(other.requests[0]?.headers["authorization"]).toBeUndefined();
  });
});

describe("a server's answer", () => {
  test("HTTP and ICY first lines, headers in any case, the first of a repeated one", () => {
    const head = parseHead("ICY 200 OK\r\nicy-name:Radio Pier\r\nContent-Type: audio/mpeg\r\ncontent-type: text/html");
    expect(head?.status).toBe(200);
    expect(head?.headers.get("content-type")).toBe("audio/mpeg");
    expect(head?.headers.get("icy-name")).toBe("Radio Pier");
    expect(parseHead("HTTP/1.1 302 Found\nLocation: /live")?.headers.get("location")).toBe("/live");
    expect(parseHead("HTTP/2 404")?.status).toBe(404);
  });

  test("anything else is not an answer", () => {
    for (const text of ["", "200 OK", "HTTP/1.0 20 OK", "ICY 2000 OK", "SSH-2.0-OpenSSH_9.6", "<html>"]) {
      expect(parseHead(text)).toBeNull();
    }
  });
});

describe("where a playlist leads", () => {
  test("the first web address of an m3u or a pls", () => {
    expect(playlistTarget("#EXTM3U\r\n#EXTINF:-1,Pier\r\nhttp://a.test/live\r\nhttp://b.test/live\r\n")).toBe(
      "http://a.test/live",
    );
    expect(playlistTarget("[playlist]\nnumberofentries=2\nFile1 = https://a.test/live?x=1\nFile2=http://b.test/")).toBe(
      "https://a.test/live?x=1",
    );
  });

  test("a playlist of segments is HLS; files on a disk and other schemes lead nowhere", () => {
    expect(playlistTarget("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000\nhttp://a.test/128/index.m3u8")).toBe(HLS);
    expect(playlistTarget("#EXTM3U\nC:\\Music\\song.mp3\nfile:///etc/passwd\nFile1=ftp://a.test/live\n")).toBeNull();
    expect(playlistTarget("")).toBeNull();
  });
});
