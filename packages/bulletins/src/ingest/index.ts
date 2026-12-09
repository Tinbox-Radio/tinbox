import type { FtpSource, HttpSource } from "../source.ts";
import {
  DEFAULT_FETCH_LIMITS,
  PUBLIC_ONLY,
  type AddressPolicy,
  type FetchLimits,
  type FetchRequest,
  type SourceFetcher,
} from "./fetch.ts";
import { fetchFtp } from "./ftp.ts";
import { fetchHttp } from "./http.ts";

export { isPublicAddress } from "./address.ts";
export {
  checkDueFeeds,
  checkFeed,
  secretContext,
  type BulletinDeps,
  type CheckResult,
  type DueOptions,
  type DueReport,
} from "./check.ts";
export {
  REFUSALS,
  selectEditions,
  takeEdition,
  type EditionInfo,
  type IncomingEdition,
  type Refusal,
  type TakeEditionOptions,
  type TakeEditionResult,
} from "./edition.ts";
export {
  cleanFileName,
  DEFAULT_FETCH_LIMITS,
  FETCH_ERRORS,
  FetchError,
  MAX_EDITION_BYTES,
  pin,
  PUBLIC_ONLY,
  SourceState,
  type AddressPolicy,
  type Fetched,
  type FetchErrorCode,
  type FetchLimits,
  type FetchRequest,
  type PinnedAddress,
  type SourceFetcher,
} from "./fetch.ts";
export { createSecretBox, SecretError, type SecretBox } from "./secret.ts";

const isHttp = (request: FetchRequest): request is FetchRequest & { source: HttpSource } =>
  request.source.kind === "http";
const isFtp = (request: FetchRequest): request is FetchRequest & { source: FtpSource } => request.source.kind === "ftp";

/**
 * The fetcher for real sources: web addresses and FTP servers on the public internet. It expects
 * to reach them directly; behind an outgoing proxy the proxy decides where a name leads.
 */
export function createFetcher(options: { policy?: AddressPolicy; limits?: FetchLimits } = {}): SourceFetcher {
  const policy = options.policy ?? PUBLIC_ONLY;
  const limits = options.limits ?? DEFAULT_FETCH_LIMITS;
  return (request) => {
    if (isHttp(request)) return fetchHttp(request, policy, limits);
    if (isFtp(request)) return fetchFtp(request, policy, limits);
    return Promise.reject(new TypeError("unknown kind of source"));
  };
}
