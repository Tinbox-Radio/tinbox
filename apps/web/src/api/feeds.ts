import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * A station's feeds as things to set up: what a feed is called, how long its bulletins usually
 * take, where they come from and when one is good to air. This is programming: the API answers
 * with where a source is read from only for who may change it (`programming.edit`), and the web
 * app asks only for them. A source's password is sent and never comes back: a feed says whether
 * one is kept (`hasPassword`).
 */

export const FeedKind = z.enum(["news", "weather", "other"]);
export type FeedKind = z.infer<typeof FeedKind>;

export const FreshRule = z.enum(["any", "max_age", "same_day"]);
export type FreshRule = z.infer<typeof FreshRule>;

export const Fallback = z.enum(["skip", "item", "stale"]);
export type Fallback = z.infer<typeof Fallback>;

/** How a feed gets its audio: people send it in, or Tinbox reads a web address or a file on an FTP server. */
export const FeedSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("upload") }),
  z.object({
    kind: z.literal("http"),
    url: z.string(),
    /** For an address behind a name and password; null for one that is open. */
    username: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("ftp"),
    host: z.string(),
    port: z.number(),
    /** The file on the server. */
    path: z.string(),
    username: z.string(),
    /** Asks the server for encryption and refuses to go on without it. */
    secure: z.boolean(),
  }),
]);
export type FeedSource = z.infer<typeof FeedSource>;

export const FeedSettings = z.object({
  id: z.string(),
  name: z.string(),
  kind: FeedKind,
  /** What a bulletin usually takes, without the tunes around it. */
  expectedMs: z.number(),
  /** The tunes a bulletin opens and closes with. */
  introItemId: z.string().nullable(),
  outroItemId: z.string().nullable(),
  source: FeedSource,
  /** Whether a password is kept for the source. The password itself never leaves the API. */
  hasPassword: z.boolean(),
  /** How often a source is read. */
  checkEveryMin: z.number(),
  freshRule: FreshRule,
  maxAgeMin: z.number().nullable(),
  /** How long before it airs a good bulletin must be in. */
  leadMin: z.number(),
  fallback: Fallback,
  fallbackItemId: z.string().nullable(),
  archived: z.boolean(),
});
export type FeedSettings = z.infer<typeof FeedSettings>;

/** A new feed as it is sent: whole. A password only when one was typed. */
export interface FeedBody {
  name: string;
  kind: FeedKind;
  expectedMs: number;
  introItemId: string | null;
  outroItemId: string | null;
  source: FeedSource;
  password?: string;
  checkEveryMin: number;
  freshRule: FreshRule;
  maxAgeMin: number | null;
  leadMin: number;
  fallback: Fallback;
  fallbackItemId: string | null;
}

/** A change to a feed: what it leaves out stays. A password of null forgets the one that is kept. */
export type FeedChange = Partial<Omit<FeedBody, "password">> & { password?: string | null; archived?: boolean };

const feedsOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${encodeURIComponent(orgId)}/stations/${encodeURIComponent(stationId)}/feeds`;

/** Every feed of the station, also the ones put away, with where each is read from. For who may change them. */
export const readFeeds = (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<FeedSettings[]> =>
  api.get(feedsOf(orgId, stationId), z.array(FeedSettings), options);

export const makeFeed = (api: Api, orgId: string, stationId: string, body: FeedBody): Promise<FeedSettings> =>
  api.send("POST", feedsOf(orgId, stationId), body, FeedSettings);

/** Changes a feed. `archived` puts it away or brings it back. */
export const changeFeed = (
  api: Api,
  orgId: string,
  stationId: string,
  feedId: string,
  change: FeedChange,
): Promise<FeedSettings> =>
  api.send("PATCH", `${feedsOf(orgId, stationId)}/${encodeURIComponent(feedId)}`, change, FeedSettings);
