import http from "node:http";
import https from "node:https";
import { join } from "node:path";
import { directUrl, type HttpSource } from "../source.ts";
import {
  cleanFileName,
  FetchError,
  pin,
  type AddressPolicy,
  type Fetched,
  type FetchLimits,
  type FetchRequest,
  type PinnedAddress,
  type SourceState,
} from "./fetch.ts";

/**
 * Reads a web address. Every hop of a redirect is checked like the first address, and each
 * connection goes to the address that was checked. The server is asked only for a newer version
 * than the one seen last time when it gave that one a tag or a date.
 */

const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

type Lookup = (
  host: string,
  options: unknown,
  done: (error: Error | null, addresses: { address: string; family: number }[]) => void,
) => void;

/** One request to one address. The name stays in the Host header and, for https, in the certificate check. */
function ask(
  url: URL,
  pinned: PinnedAddress,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  const lookup: Lookup = (_host, _options, done) => done(null, [pinned]);
  const options: https.RequestOptions = { method: "GET", headers, signal, lookup, agent: false };
  return new Promise((resolve, reject) => {
    const request =
      url.protocol === "https:" ? https.request(url, options, resolve) : http.request(url, options, resolve);
    request.once("error", reject);
    request.end();
  });
}

const header = (response: http.IncomingMessage, name: string): string | null => {
  const value = response.headers[name];
  return typeof value === "string" && value !== "" ? value : null;
};

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The file's name as the server gives it for saving, else the last part of the address. */
function nameOf(response: http.IncomingMessage, url: URL): string | null {
  const disposition = header(response, "content-disposition") ?? "";
  const encoded = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposition);
  if (encoded) return cleanFileName(decode(encoded.trim()));
  const quoted = plain?.[1] ?? plain?.[2];
  if (quoted) return cleanFileName(quoted.trim());
  return cleanFileName(decode(url.pathname));
}

async function download(response: http.IncomingMessage, path: string, limits: FetchLimits): Promise<number> {
  const announced = Number(header(response, "content-length") ?? Number.NaN);
  if (announced > limits.maxBytes) throw new FetchError("too_large", "The file is larger than a bulletin can be.");
  const sink = Bun.file(path).writer();
  let bytes = 0;
  try {
    for await (const chunk of response) {
      if (!(chunk instanceof Uint8Array)) throw new FetchError("bad_response", "The server sent no file.");
      bytes += chunk.byteLength;
      if (bytes > limits.maxBytes) throw new FetchError("too_large", "The file is larger than a bulletin can be.");
      // Wait for the disk, so a large file is never held in memory.
      // oxlint-disable-next-line no-await-in-loop
      await sink.write(chunk);
      // oxlint-disable-next-line no-await-in-loop
      await sink.flush();
    }
  } finally {
    await sink.end();
  }
  if (bytes === 0 || (Number.isFinite(announced) && bytes !== announced)) {
    throw new FetchError("incomplete", "The transfer stopped before the file was whole.");
  }
  return bytes;
}

/**
 * The headers of one hop. The server is asked for the file as it is, and only for a newer one
 * than last time when it named that one. The password goes to the address it was given for,
 * over https, and nowhere a redirect leads.
 */
export function requestHeaders(
  source: HttpSource,
  password: string | null,
  url: URL,
  first: URL,
  previous: SourceState | null,
): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "audio/*, application/octet-stream;q=0.9, */*;q=0.5",
    "accept-encoding": "identity",
    "user-agent": "tinbox-feed-reader",
  };
  if (previous?.etag) headers["if-none-match"] = previous.etag;
  if (previous?.modified) headers["if-modified-since"] = previous.modified;
  if (source.username !== null && url.origin === first.origin && url.protocol === "https:") {
    const pair = `${source.username}:${password ?? ""}`;
    headers["authorization"] = `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
  }
  return headers;
}

const TLS_CODES = /CERT|SSL|TLS|SELF_SIGNED|ALTNAME|UNABLE_TO_VERIFY/i;

/** What went wrong, in the fetcher's own words: never the raw error, which may quote the address. */
function failure(cause: unknown, timedOut: boolean): FetchError {
  if (cause instanceof FetchError) return cause;
  if (timedOut) return new FetchError("timeout", "The server took too long to answer.", { cause });
  const code = cause instanceof Error && "code" in cause ? String(cause.code) : "";
  if (TLS_CODES.test(code)) {
    return new FetchError("unreachable", "The connection is not safe: the server's certificate was refused.", {
      cause,
    });
  }
  if (code === "ECONNRESET" || code === "EPIPE" || code === "ERR_STREAM_PREMATURE_CLOSE") {
    return new FetchError("incomplete", "The transfer stopped before the file was whole.", { cause });
  }
  return new FetchError("unreachable", "The server could not be reached.", { cause });
}

export async function fetchHttp(
  request: FetchRequest & { source: HttpSource },
  policy: AddressPolicy,
  limits: FetchLimits,
): Promise<Fetched> {
  const start = directUrl(request.source.url);
  const previous = request.previous?.url === start ? request.previous : null;
  const first = new URL(start);
  const abort = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, limits.timeoutMs);

  try {
    let url = first;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new FetchError("bad_response", "The address leads to something that is not a web address.");
      }
      // Each hop is checked before anything is sent to it.
      // oxlint-disable-next-line no-await-in-loop
      const pinned = await pin(url.hostname, policy);
      const headers = requestHeaders(request.source, request.password, url, first, previous);

      // oxlint-disable-next-line no-await-in-loop
      const response = await ask(url, pinned, headers, abort.signal);
      const status = response.statusCode ?? 0;

      if (REDIRECTS.has(status)) {
        response.resume();
        const location = header(response, "location");
        if (location === null || !URL.canParse(location, url.href)) {
          throw new FetchError("bad_response", "The server sent Tinbox on to nowhere.");
        }
        url = new URL(location, url);
        url.username = "";
        url.password = "";
        continue;
      }
      if (status === 304 && previous !== null) {
        response.resume();
        return { kind: "unchanged", state: previous };
      }
      if (status !== 200) {
        response.resume();
        if (status === 401 || status === 403)
          throw new FetchError("denied", "The server refused the name or password.");
        if (status === 404 || status === 410) throw new FetchError("not_found", "There is no file at this address.");
        throw new FetchError("bad_response", `The server answered with an error (${status}).`);
      }
      if ((header(response, "content-type") ?? "").toLowerCase().startsWith("text/html")) {
        response.destroy();
        throw new FetchError("not_audio", "The address gives a web page, not an audio file.");
      }

      const path = join(request.folder, "download");
      let bytes: number;
      try {
        // oxlint-disable-next-line no-await-in-loop
        bytes = await download(response, path, limits);
      } catch (error) {
        response.destroy();
        throw error;
      }
      const etag = header(response, "etag");
      const modified = header(response, "last-modified");
      const state: SourceState = { url: start, ...(etag && { etag }), ...(modified && { modified }) };
      const modifiedAt = modified === null ? Number.NaN : Date.parse(modified);
      return {
        kind: "file",
        path,
        bytes,
        fileName: nameOf(response, url),
        modifiedAt: Number.isNaN(modifiedAt) ? null : new Date(modifiedAt),
        state,
      };
    }
    throw new FetchError("bad_response", "The address sends Tinbox on and on without ever giving a file.");
  } catch (cause) {
    throw failure(cause, timedOut);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}
