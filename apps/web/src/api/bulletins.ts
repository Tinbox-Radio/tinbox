import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * A station's bulletins, as the API tells them: how every feed stands (its newest bulletin, its
 * next airing, the last look at its source), what arrived for one, sending a bulletin in and
 * having a source read now. Where a source is read from is not told here: that is programming.
 */

const When = z.iso.datetime();

/** One arrival of a feed's audio. */
export const Edition = z.object({
  id: z.string(),
  /** When Tinbox had it: what its age counts from. */
  receivedAt: When,
  /** `fetch`: Tinbox read it from the feed's source. `upload`: a person sent it in. */
  origin: z.enum(["fetch", "upload"]),
  fileName: z.string().nullable(),
  /** Who sent it in; their name is null once their account is gone. Null for a bulletin Tinbox fetched. */
  uploadedBy: z.object({ userId: z.string(), name: z.string().nullable() }).nullable(),
  sourceModifiedAt: When.nullable(),
  durationMs: z.number().nullable(),
  bytes: z.number(),
  /** What does not sound right in it, as the library's file fault codes. */
  faults: z.array(z.string()),
});
export type Edition = z.infer<typeof Edition>;

/**
 * How one airing stands. Behind us: `fresh` (a good bulletin was in) or `fallback` (none was).
 * Ahead: `ready`, `waiting` (none yet, the deadline is still to come) or `late`.
 */
export const AiringState = z.enum(["fresh", "fallback", "ready", "waiting", "late"]);
export type AiringState = z.infer<typeof AiringState>;

/** What the slot played, or plays if nothing changes. */
export const AiringPlays = z.enum(["bulletin", "stale_bulletin", "item", "nothing"]);
export type AiringPlays = z.infer<typeof AiringPlays>;

export const Airing = z.object({
  airsAt: When,
  /** By when a good bulletin must be in. */
  deadline: When,
  state: AiringState,
  plays: AiringPlays,
  /** The bulletin that was on air, or that airs if nothing newer arrives. */
  editionId: z.string().nullable(),
});
export type Airing = z.infer<typeof Airing>;

export const FeedAlert = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("late"), airsAt: When, deadline: When, plays: AiringPlays }),
  z.object({
    kind: z.literal("source_failing"),
    since: When.nullable(),
    failures: z.number(),
    error: z.string().nullable(),
  }),
]);
export type FeedAlert = z.infer<typeof FeedAlert>;

/** The last look at a feed's source. */
export const SourceCheck = z.object({
  at: When,
  /** `new`: another bulletin than before. `unchanged`: the same. `failed`: no answer. `refused`: no bulletin. */
  outcome: z.enum(["new", "unchanged", "failed", "refused"]),
  /** Why it failed or was refused, in words for people. */
  error: z.string().nullable(),
  failuresInRow: z.number(),
  failingSince: When.nullable(),
  nextAt: When.nullable(),
});
export type SourceCheck = z.infer<typeof SourceCheck>;

export const Feed = z.object({
  feedId: z.string(),
  name: z.string(),
  kind: z.enum(["news", "weather", "other"]),
  /** `upload`: people send its bulletins in. Otherwise Tinbox reads them from a web address or an FTP server. */
  sourceKind: z.enum(["upload", "http", "ftp"]),
  /** When a bulletin is good to air: whatever arrived last, at most `maxAgeMin` old, or of the day it airs on. */
  freshRule: z.enum(["any", "max_age", "same_day"]),
  maxAgeMin: z.number().nullable(),
  /** How long before it airs a good bulletin must be in. */
  leadMin: z.number(),
  /** What plays without a good bulletin: nothing, an item of the library, or the newest there is. */
  fallback: z.enum(["skip", "item", "stale"]),
  fallbackItemId: z.string().nullable(),
  /** The newest bulletin there is, however old. */
  edition: Edition.nullable(),
  /** Null for a feed people send in to, and one not looked at yet. */
  check: SourceCheck.nullable(),
  /** Its next airing, within a week from now. */
  next: Airing.nullable(),
  /** Its airings on the day asked for. */
  airings: z.array(Airing),
  alerts: z.array(FeedAlert),
});
export type Feed = z.infer<typeof Feed>;

export const Bulletins = z.object({
  /** The station's day the airings are of. */
  from: z.iso.date(),
  days: z.number(),
  /** The API's clock when it answered: what "today" and "next" are told from. */
  now: When,
  feeds: z.array(Feed),
});
export type Bulletins = z.infer<typeof Bulletins>;

/** What sending a bulletin in answers: `added` is false for the very file the feed already has. */
export const Sent = z.object({ added: z.boolean(), edition: Edition });
export type Sent = z.infer<typeof Sent>;

/** What a look at the source found. */
export const Looked = z.object({
  outcome: SourceCheck.shape.outcome,
  error: z.string().nullable(),
  edition: Edition.nullable(),
});
export type Looked = z.infer<typeof Looked>;

/** How many arrivals a feed's history lists. */
export const HISTORY_LENGTH = 20;

const bulletins = (orgId: string, stationId: string): string =>
  `/api/orgs/${encodeURIComponent(orgId)}/stations/${encodeURIComponent(stationId)}/bulletins`;
const feedOf = (orgId: string, stationId: string, feedId: string): string =>
  `${bulletins(orgId, stationId)}/${encodeURIComponent(feedId)}`;

/** How every feed of the station stands, with today's airings. */
export const readBulletins = (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<Bulletins> =>
  api.get(bulletins(orgId, stationId), Bulletins, options);

/** What arrived for a feed, the newest first. */
export const readEditions = (
  api: Api,
  orgId: string,
  stationId: string,
  feedId: string,
  options?: CallOptions,
): Promise<Edition[]> =>
  api.get(`${feedOf(orgId, stationId, feedId)}/editions?limit=${HISTORY_LENGTH}`, z.array(Edition), options);

/** Sends a file in as the feed's newest bulletin. The API measures it, and refuses what holds nothing to hear. */
export const sendBulletin = (
  api: Api,
  orgId: string,
  stationId: string,
  feedId: string,
  file: Blob,
  name: string,
): Promise<Sent> => api.sendFile("PUT", `${feedOf(orgId, stationId, feedId)}/edition`, file, name, Sent);

/** Has the feed's source read now, instead of at its next turn. Not twice within ten seconds. */
export const readSourceNow = (api: Api, orgId: string, stationId: string, feedId: string): Promise<Looked> =>
  api.send("POST", `${feedOf(orgId, stationId, feedId)}/check`, undefined, Looked);
