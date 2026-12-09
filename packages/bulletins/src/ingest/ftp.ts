import { createWriteStream } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Client, FTPError } from "basic-ftp";
import type { FtpSource } from "../source.ts";
import {
  cleanFileName,
  FetchError,
  pin,
  type AddressPolicy,
  type Fetched,
  type FetchLimits,
  type FetchRequest,
  type SourceState,
} from "./fetch.ts";

/**
 * Reads one file from an FTP server. The connection goes to the address that was checked; the
 * data connection goes to that same address, whatever the server names (basic-ftp refuses a
 * server that sends the client elsewhere). The file is only taken when its size and date differ
 * from last time, and only kept when it is as large after the transfer as the server said before:
 * a file caught while it was being replaced is left for the next look.
 */

/** No answer for this long on a connection ends it, well before the whole look runs out of time. */
const IDLE_MS = 30_000;

/** "I do not know that command": the server has no SIZE or MDTM, which is allowed. */
const NOT_SUPPORTED = new Set([500, 501, 502, 504]);

async function ifSupported<T>(question: () => Promise<T>): Promise<T | null> {
  try {
    return await question();
  } catch (error) {
    if (error instanceof FTPError && NOT_SUPPORTED.has(error.code)) return null;
    throw error;
  }
}

/** Writes to a file and stops the transfer at the limit. */
function limitedFile(path: string, maxBytes: number): Writable & { bytes(): number } {
  const file = createWriteStream(path);
  let bytes = 0;
  const sink = new Writable({
    write(chunk: Uint8Array, _encoding, done) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        done(new FetchError("too_large", "The file is larger than a bulletin can be."));
        return;
      }
      file.write(chunk, done);
    },
    final(done) {
      file.end(done);
    },
    destroy(error, done) {
      file.destroy();
      done(error);
    },
  });
  return Object.assign(sink, { bytes: () => bytes });
}

function failure(cause: unknown, timedOut: boolean): FetchError {
  if (cause instanceof FetchError) return cause;
  if (timedOut) return new FetchError("timeout", "The server took too long to answer.", { cause });
  if (cause instanceof FTPError) {
    if (cause.code === 530 || cause.code === 331 || cause.code === 332) {
      return new FetchError("denied", "The server refused the name or password.", { cause });
    }
    if (cause.code === 550 || cause.code === 450) {
      return new FetchError("not_found", "The server has no such file, or does not let this account read it.", {
        cause,
      });
    }
    if (cause.code === 421)
      return new FetchError("unreachable", "The server is not taking connections now.", { cause });
    if (cause.code === 425 || cause.code === 426) {
      return new FetchError("incomplete", "The transfer stopped before the file was whole.", { cause });
    }
    return new FetchError("bad_response", `The server answered with an error (${cause.code}).`, { cause });
  }
  const text = cause instanceof Error ? cause.message : "";
  if (/timeout/i.test(text)) return new FetchError("timeout", "The server took too long to answer.", { cause });
  if (/PASV returned another host|EPSV|PASV/.test(text)) {
    return new FetchError("bad_response", "The server sent Tinbox to another address for the file.", { cause });
  }
  if (/TLS|SSL|certificate/i.test(text)) {
    return new FetchError("unreachable", "The connection is not safe: the server's certificate was refused.", {
      cause,
    });
  }
  return new FetchError("unreachable", "The server could not be reached.", { cause });
}

export async function fetchFtp(
  request: FetchRequest & { source: FtpSource },
  policy: AddressPolicy,
  limits: FetchLimits,
): Promise<Fetched> {
  const { source } = request;
  const client = new Client(Math.min(IDLE_MS, limits.timeoutMs));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    client.close();
  }, limits.timeoutMs);

  try {
    const pinned = await pin(source.host, policy);
    await client.access({
      host: pinned.address,
      port: source.port,
      user: source.username,
      password: request.password ?? (source.username === "anonymous" ? "anonymous@" : ""),
      secure: source.secure,
      // The certificate is checked against the name the customer typed, not the address.
      ...(isIP(source.host) === 0 && { secureOptions: { servername: source.host } }),
    });

    const size = await ifSupported(() => client.size(source.path));
    const changed = await ifSupported(() => client.lastMod(source.path));
    const mdtm = changed === null || Number.isNaN(changed.getTime()) ? null : changed.toISOString();
    const state: SourceState = { ...(size !== null && { size }), ...(mdtm !== null && { mdtm }) };
    const before = request.previous;
    if (size !== null && mdtm !== null && before?.size === size && before.mdtm === mdtm) {
      return { kind: "unchanged", state: before };
    }
    if (size !== null && size > limits.maxBytes) {
      throw new FetchError("too_large", "The file is larger than a bulletin can be.");
    }

    const path = join(request.folder, "download");
    const sink = limitedFile(path, limits.maxBytes);
    await client.downloadTo(sink, source.path);
    const bytes = sink.bytes();
    const after = await ifSupported(() => client.size(source.path));
    if (bytes === 0 || (size !== null && bytes !== size) || (after !== null && after !== bytes)) {
      throw new FetchError("incomplete", "The file was still being written on the server.");
    }
    return {
      kind: "file",
      path,
      bytes,
      fileName: cleanFileName(source.path),
      modifiedAt: mdtm === null ? null : new Date(mdtm),
      state,
    };
  } catch (cause) {
    throw failure(cause, timedOut);
  } finally {
    clearTimeout(timer);
    client.close();
  }
}
