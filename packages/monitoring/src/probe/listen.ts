import net, { isIP } from "node:net";
import tls from "node:tls";
import { FetchError, pin, PUBLIC_ONLY, type AddressPolicy, type PinnedAddress } from "@tinbox/bulletins/ingest";
import type { StreamDownReason } from "../model.ts";

/**
 * Listening to a stream the way a player does: connect, ask, and take the sound that comes.
 *
 * It speaks to the socket itself and not through an HTTP library, because a SHOUTcast server
 * answers `ICY 200 OK`, which no HTTP library accepts as an answer. An address a customer typed
 * is only ever connected to on the public internet: every hop (the address, where it sends on,
 * what a playlist names) is checked with `pin` and connected to at the address that was checked.
 */

export interface ListenLimits {
  /**
   * Enough sound to judge: listening stops here. A look is a listener to the station's stream
   * server, so it takes little: under three seconds of a 192 kbps stream, which at two looks a
   * minute is about a tenth of what one listener takes in a day.
   */
  enoughBytes: number;
  /** Listening stops this long after the server's answer, whatever came. */
  listenMs: number;
  /** Less than this by then is no sound. */
  minBytes: number;
  /** The whole look, every hop included. */
  totalMs: number;
  /** The server's answer before the sound may be this long. */
  maxHeadBytes: number;
  maxPlaylistBytes: number;
  /** How often an address may send on to another. */
  maxHops: number;
}

export const DEFAULT_LISTEN_LIMITS: ListenLimits = {
  enoughBytes: 64 * 1024,
  listenMs: 5000,
  minBytes: 4 * 1024,
  totalMs: 15_000,
  maxHeadBytes: 16 * 1024,
  maxPlaylistBytes: 64 * 1024,
  maxHops: 5,
};

/** The sound that came, as the server sent it. */
export interface Capture {
  bytes: Uint8Array;
  /** What the server calls it, such as `audio/mpeg`. */
  contentType: string | null;
}

/** The stream could not be listened to. */
export class ListenError extends Error {
  constructor(
    readonly reason: StreamDownReason,
    options?: ErrorOptions,
  ) {
    super(`the stream could not be listened to: ${reason}`, options);
    this.name = "ListenError";
  }
}

/** Listens to the stream at an address; rejects with a `ListenError` when it cannot. */
export type StreamListener = (address: string) => Promise<Capture>;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const PLAYLIST_TYPE = /mpegurl|scpls|pls\+xml/i;
const PLAYLIST_PATH = /\.(?:m3u8?|pls)$/i;
const PLAIN_TYPE = /^(?:text\/plain|application\/octet-stream)\b/i;

/** A playlist of segments (HLS): another way of streaming than this listens to. */
export const HLS = Symbol("hls");

/** Where a playlist leads: its first web address, `HLS`, or null when it names nothing. */
export function playlistTarget(text: string): string | typeof HLS | null {
  if (/^#EXT-X-/m.test(text)) return HLS;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const named = /^file\d+\s*=\s*(.+)$/i.exec(line)?.[1] ?? (/^https?:\/\//i.test(line) ? line : null);
    if (named !== null && URL.canParse(named) && /^https?:$/.test(new URL(named).protocol)) return named;
  }
  return null;
}

interface Head {
  status: number;
  headers: Map<string, string>;
}

/** The server's answer up to the empty line: `HTTP/1.x 200 ...` or `ICY 200 OK`, then its headers. */
export function parseHead(text: string): Head | null {
  const [first = "", ...lines] = text.split(/\r?\n/);
  const status = /^(?:HTTP\/\d(?:\.\d)?|ICY)\s+(\d{3})(?:\s|$)/.exec(first)?.[1];
  if (status === undefined) return null;
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { status: Number(status), headers };
}

/** Takes the pieces out of a body sent in chunks. Holds only the size line it is reading. */
function chunkReader(): (data: Uint8Array) => Uint8Array[] {
  let state: "size" | "data" | "after" | "done" = "size";
  let line = "";
  let need = 0;
  return (data) => {
    const out: Uint8Array[] = [];
    let at = 0;
    while (at < data.byteLength && state !== "done") {
      if (state === "data") {
        const take = Math.min(need, data.byteLength - at);
        out.push(data.subarray(at, at + take));
        at += take;
        need -= take;
        if (need === 0) state = "after";
        continue;
      }
      const byte = data[at] ?? 0;
      at += 1;
      if (byte !== 0x0a) {
        // A size line is a few hex digits; anything longer is not one.
        if (state === "size" && line.length < 64) line += String.fromCodePoint(byte);
        continue;
      }
      if (state === "after") {
        state = "size";
        continue;
      }
      const size = Number.parseInt(line.split(";")[0]?.trim() ?? "", 16);
      line = "";
      if (!Number.isFinite(size) || size <= 0) {
        state = "done";
      } else {
        need = size;
        state = "data";
      }
    }
    return out;
  };
}

type Hop = { kind: "sound"; capture: Capture } | { kind: "next"; url: URL };

const bare = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

/** One connection to one checked address: ask, read the answer, and take what follows. */
function ask(
  url: URL,
  pinned: PinnedAddress,
  limits: ListenLimits,
  msLeft: number,
  trust: string | undefined,
): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === "https:";
    const port = url.port === "" ? (secure ? 443 : 80) : Number(url.port);
    const name = bare(url.hostname);
    const socket = secure
      ? tls.connect({
          host: pinned.address,
          port,
          // The certificate is checked against the name in the address, not the number connected to.
          ...(isIP(name) === 0 && { servername: name }),
          ...(trust !== undefined && { ca: trust }),
        })
      : net.connect({ host: pinned.address, port });

    let settled = false;
    let head: Head | null = null;
    let headBytes: Uint8Array[] = [];
    let headSize = 0;
    let mode: "sound" | "playlist" = "sound";
    const body: Uint8Array[] = [];
    let bodySize = 0;
    /** How long the server says the body is; a stream has no length. */
    let announced = Number.POSITIVE_INFINITY;
    let dechunk: ((data: Uint8Array) => Uint8Array[]) | null = null;
    let listening: ReturnType<typeof setTimeout> | null = null;

    const settle = (outcome: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(total);
      if (listening !== null) clearTimeout(listening);
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
      socket.off("error", onError);
      // Whatever still comes is not wanted; an error on the way out is nobody's news.
      socket.on("error", () => {});
      socket.destroy();
      outcome();
    };
    const fail = (reason: StreamDownReason, cause?: unknown): void =>
      settle(() => reject(new ListenError(reason, cause === undefined ? undefined : { cause })));
    const contentType = (): string | null => head?.headers.get("content-type") ?? null;

    /** The sound so far is all there will be. */
    const finishSound = (): void =>
      settle(() => resolve({ kind: "sound", capture: { bytes: Buffer.concat(body), contentType: contentType() } }));

    const finishPlaylist = (): void => {
      const target = playlistTarget(new TextDecoder().decode(Buffer.concat(body)));
      if (target === null || target === HLS) {
        fail("not_a_stream");
        return;
      }
      settle(() => resolve({ kind: "next", url: new URL(target) }));
    };

    const takeBody = (data: Uint8Array): void => {
      for (const piece of dechunk === null ? [data] : dechunk(data)) {
        body.push(piece);
        bodySize += piece.byteLength;
      }
      if (mode === "sound" && bodySize >= Math.min(limits.enoughBytes, announced)) finishSound();
      else if (mode === "playlist" && bodySize > limits.maxPlaylistBytes) fail("not_a_stream");
      else if (mode === "playlist" && bodySize >= announced) finishPlaylist();
    };

    /** The answer is in: what it says decides what the rest is. */
    const onHead = (found: Head, rest: Uint8Array): void => {
      head = found;
      const { status, headers } = found;
      if (REDIRECTS.has(status)) {
        const location = headers.get("location");
        if (location === undefined || !URL.canParse(location, url.href)) {
          fail("bad_response");
          return;
        }
        settle(() => resolve({ kind: "next", url: new URL(location, url) }));
        return;
      }
      if (status === 404 || status === 410) {
        fail("not_found");
        return;
      }
      if (status !== 200) {
        fail("refused");
        return;
      }
      const type = headers.get("content-type") ?? "";
      if (/^text\/html\b/i.test(type)) {
        fail("not_a_stream");
        return;
      }
      const plain = type === "" || PLAIN_TYPE.test(type);
      mode = PLAYLIST_TYPE.test(type) || (plain && PLAYLIST_PATH.test(url.pathname)) ? "playlist" : "sound";
      if (/chunked/i.test(headers.get("transfer-encoding") ?? "")) {
        dechunk = chunkReader();
      } else {
        const length = Number(headers.get("content-length") ?? Number.NaN);
        if (Number.isSafeInteger(length) && length >= 0) announced = length;
      }
      if (mode === "sound") listening = setTimeout(finishSound, limits.listenMs);
      if (rest.byteLength > 0) takeBody(rest);
    };

    function onData(data: Uint8Array): void {
      if (head !== null) {
        takeBody(data);
        return;
      }
      headBytes.push(data);
      headSize += data.byteLength;
      const all = Buffer.concat(headBytes);
      const crlf = all.indexOf("\r\n\r\n");
      const lf = all.indexOf("\n\n");
      const end = crlf === -1 ? lf : lf === -1 ? crlf : Math.min(crlf, lf);
      if (end === -1) {
        if (headSize > limits.maxHeadBytes) fail("bad_response");
        return;
      }
      const after = end + (end === crlf ? 4 : 2);
      const found = parseHead(all.subarray(0, end).toString("latin1"));
      headBytes = [];
      if (found === null) {
        fail("bad_response");
        return;
      }
      onHead(found, all.subarray(after));
    }

    function onEnd(): void {
      if (head === null) fail("bad_response");
      else if (mode === "playlist") finishPlaylist();
      else finishSound();
    }

    function onError(error: unknown): void {
      // A connection that drops while sound is coming in has still said what it had to say.
      if (head !== null && mode === "sound") {
        finishSound();
        return;
      }
      const code = error instanceof Error && "code" in error ? String(error.code) : "";
      // Cut off after connecting, or in the middle of an answer: the server is there and makes no sense.
      fail(head !== null || code === "ECONNRESET" ? "bad_response" : "unreachable", error);
    }

    const total = setTimeout(
      () => {
        if (head !== null && mode === "sound") finishSound();
        else fail("timeout");
      },
      Math.max(1, msLeft),
    );

    socket.on("data", onData);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
    socket.once("error", onError);
    socket.once(secure ? "secureConnect" : "connect", () => {
      const path = `${url.pathname}${url.search}`;
      // HTTP/1.0, as players have always asked: every stream server answers it, the oldest included.
      socket.write(
        `GET ${path === "" ? "/" : path} HTTP/1.0\r\n` +
          `Host: ${url.host}\r\n` +
          "User-Agent: tinbox-stream-listener\r\n" +
          "Accept: */*\r\n" +
          "Connection: close\r\n\r\n",
      );
    });
  });
}

/**
 * The listener for real streams: Icecast and SHOUTcast servers on the public internet, over
 * http or https, also behind an address that sends on or a playlist (`.m3u`, `.pls`) that names
 * the stream.
 */
export function createListener(
  options: {
    policy?: AddressPolicy;
    limits?: ListenLimits;
    /** The certificate authority to trust instead of the system's, as PEM: for tests, which have no public certificate. */
    trust?: string;
  } = {},
): StreamListener {
  const policy = options.policy ?? PUBLIC_ONLY;
  const limits = options.limits ?? DEFAULT_LISTEN_LIMITS;
  return async (address) => {
    if (!URL.canParse(address)) throw new ListenError("not_a_stream");
    const deadline = performance.now() + limits.totalMs;
    let url = new URL(address);
    for (let hop = 0; hop <= limits.maxHops; hop += 1) {
      if ((url.protocol !== "http:" && url.protocol !== "https:") || url.port === "0") {
        throw new ListenError("not_a_stream");
      }
      let pinned: PinnedAddress;
      try {
        // Each hop is checked before anything is sent to it.
        // oxlint-disable-next-line no-await-in-loop
        pinned = await pin(url.hostname, policy);
      } catch (error) {
        if (!(error instanceof FetchError)) throw error;
        throw new ListenError(error.code === "not_allowed" ? "not_allowed" : "unreachable", { cause: error });
      }
      const left = deadline - performance.now();
      if (left <= 0) throw new ListenError("timeout");
      // oxlint-disable-next-line no-await-in-loop
      const found = await ask(url, pinned, limits, left, options.trust);
      if (found.kind === "sound") {
        if (found.capture.bytes.byteLength < limits.minBytes) throw new ListenError("no_sound");
        return found.capture;
      }
      url = found.url;
      url.username = "";
      url.password = "";
    }
    // Sent on and on without ever giving a stream.
    throw new ListenError("bad_response");
  };
}
