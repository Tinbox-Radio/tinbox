import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import type { FtpSource, HttpSource } from "../source.ts";
import { isPublicAddress } from "./address.ts";

/**
 * Reading a feed's source: what every way of fetching shares. A fetcher writes the source's file
 * into a folder of the caller's, or says that the source still has the file it had last time.
 */

/**
 * Why a source could not be read. `not_allowed`: its address is not on the public internet.
 * `unreachable`: no answer. `timeout`: too slow. `denied`: the name or password was refused.
 * `not_found`: no such file. `too_large`: larger than a bulletin can be. `incomplete`: the
 * transfer stopped early or the file was still being written. `not_audio`: a web page, not a
 * file. `bad_response`: anything else the server said.
 */
export const FETCH_ERRORS = [
  "not_allowed",
  "unreachable",
  "timeout",
  "denied",
  "not_found",
  "too_large",
  "incomplete",
  "not_audio",
  "bad_response",
] as const;
export type FetchErrorCode = (typeof FETCH_ERRORS)[number];

/** The source could not be read. Its message is written for the people who set the feed up. */
export class FetchError extends Error {
  constructor(
    readonly code: FetchErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "FetchError";
  }
}

/**
 * What a source said about its file, kept between looks so the next one can ask "anything new?"
 * instead of taking the whole file again.
 */
export const SourceState = z.object({
  /** HTTP: the address the next two belong to, the version's tag and its date. */
  url: z.string().optional(),
  etag: z.string().optional(),
  modified: z.string().optional(),
  /** FTP: the file's size and date. */
  size: z.number().optional(),
  mdtm: z.string().optional(),
  /** The file that was refused last, so the same bytes are not measured again. */
  refused: z.object({ sha256: z.string(), message: z.string() }).optional(),
});
export type SourceState = z.infer<typeof SourceState>;

export interface FetchRequest {
  source: HttpSource | FtpSource;
  password: string | null;
  /** What the source said last time; null when it was never read, or was changed since. */
  previous: SourceState | null;
  /** An empty folder of the caller's. The file is written into it; the caller removes it. */
  folder: string;
}

export type Fetched =
  | { kind: "unchanged"; state: SourceState }
  | {
      kind: "file";
      path: string;
      bytes: number;
      /** The file's name at the source, for people. */
      fileName: string | null;
      /** When the source says the file was last changed, if it says. */
      modifiedAt: Date | null;
      state: SourceState;
    };

export type SourceFetcher = (request: FetchRequest) => Promise<Fetched>;

/** The largest file a bulletin can be, fetched or uploaded: about nine minutes of CD-quality WAV. */
export const MAX_EDITION_BYTES = 100 * 1024 * 1024;

export interface FetchLimits {
  maxBytes: number;
  /** For the whole look at the source, from the first connection to the last byte. */
  timeoutMs: number;
}

export const DEFAULT_FETCH_LIMITS: FetchLimits = { maxBytes: MAX_EDITION_BYTES, timeoutMs: 120_000 };

/** Which addresses Tinbox connects to, and how a name becomes addresses. Tests pass their own. */
export interface AddressPolicy {
  /** Every address the name stands for. */
  resolve(host: string): Promise<string[]>;
  allow(address: string): boolean;
}

/** The policy outside tests: the system's resolver, and only addresses on the public internet. */
export const PUBLIC_ONLY: AddressPolicy = {
  async resolve(host) {
    const found = await lookup(host, { all: true, verbatim: true });
    return found.map((entry) => entry.address);
  },
  allow: isPublicAddress,
};

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

/**
 * The one address to connect to for a host. Every address the name stands for must be allowed,
 * and the connection is then made to the address checked here, not to the name: a name that
 * answers "public" when checked and "private" when connected to gets nowhere.
 */
export async function pin(host: string, policy: AddressPolicy): Promise<PinnedAddress> {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  let addresses: string[];
  if (isIP(bare) !== 0) {
    addresses = [bare];
  } else {
    try {
      addresses = await policy.resolve(bare);
    } catch (cause) {
      throw new FetchError("unreachable", "The server's name is not known.", { cause });
    }
  }
  if (addresses.length === 0) throw new FetchError("unreachable", "The server's name is not known.");
  if (!addresses.every((address) => policy.allow(address))) {
    throw new FetchError("not_allowed", "This address is not on the public internet, so Tinbox does not read it.");
  }
  // IPv4 first: not every network that runs Tinbox routes IPv6.
  const address = addresses.find((candidate) => isIP(candidate) === 4) ?? addresses[0];
  if (address === undefined) throw new FetchError("unreachable", "The server's name is not known.");
  return { address, family: isIP(address) === 6 ? 6 : 4 };
}

// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** A file name from outside, made safe to show and to keep: its last part, without control characters. */
export function cleanFileName(name: string | null | undefined): string | null {
  if (!name) return null;
  const last = name.split(/[/\\]/).at(-1) ?? "";
  const clean = last.replaceAll(CONTROL, "").trim().slice(0, 200);
  return clean === "" || clean === "." || clean === ".." ? null : clean;
}
