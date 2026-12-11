import { z } from "zod";
import { Anything, type Api, type CallOptions } from "./client.ts";

/**
 * A station's ad sources: other planners, such as OnAir Spots, whose file of the day fills some
 * of its break types. Anyone who sees the station reads them and the days that came in; who
 * holds `programming.edit` there sets one up, who holds `ads.plan` sends a day's file in.
 */

export const AdSourceFormat = z.enum(["onair_spots"]);
export type AdSourceFormat = z.infer<typeof AdSourceFormat>;

/** Which break of the station one of the source's own break names stands for. */
export const SourceBreak = z.object({
  /** The source's name for the break: OnAir Spots names a break by its minute, as two digits. */
  key: z.string(),
  breakTypeId: z.string(),
  /** Which break of that type in the hour, from 0. */
  ordinal: z.number(),
});
export type SourceBreak = z.infer<typeof SourceBreak>;

export const AdSource = z.object({
  id: z.string(),
  name: z.string(),
  format: AdSourceFormat,
  breaks: z.array(SourceBreak),
});
export type AdSource = z.infer<typeof AdSource>;

/**
 * What a day's file held that will not play as it stands. A kind this app does not know is
 * still something to look at (`other`). Whose an unknown spot is comes only to who may see the
 * clients.
 */
const At = { hour: z.number(), minute: z.number() };
export const SourceProblem = z.union([
  z.object({ kind: z.literal("bad_line"), line: z.number(), text: z.string() }),
  z.object({ kind: z.literal("other_day"), line: z.number(), day: z.string() }),
  z.object({ kind: z.literal("unmapped_break"), key: z.string(), spots: z.number(), ...At }),
  z.object({
    kind: z.literal("no_break_in_clock"),
    breakTypeId: z.string(),
    ordinal: z.number(),
    spots: z.number(),
    ...At,
  }),
  z.object({ kind: z.literal("break_twice"), breakTypeId: z.string(), ordinal: z.number(), spots: z.number(), ...At }),
  z.object({
    kind: z.literal("unknown_spot"),
    code: z.string(),
    title: z.string(),
    advertiser: z.string().optional(),
    ...At,
  }),
  z.object({
    kind: z.literal("over_limit"),
    breakTypeId: z.string(),
    limit: z.enum(["spots", "length"]),
    allowed: z.number(),
    planned: z.number(),
    ...At,
  }),
  z.object({ kind: z.string() }).transform(() => ({ kind: "other" as const })),
]);
export type SourceProblem = z.infer<typeof SourceProblem>;

/** A day whose file came in. A day that is not listed is still waited for. */
export const SourceDay = z.object({
  day: z.string(),
  receivedAt: z.iso.datetime(),
  sha256: z.string(),
  fileName: z.string().nullable(),
  /** Breaks with spots in the file, and its spots. */
  breaks: z.number(),
  spots: z.number(),
  problems: z.array(SourceProblem),
});
export type SourceDay = z.infer<typeof SourceDay>;

/** What came of a file sent in: the day as it now stands, and how many hours it changed. */
export const Received = SourceDay.extend({ hoursChanged: z.number() });
export type Received = z.infer<typeof Received>;

/** A source as it is sent: always whole. */
export interface AdSourceBody {
  name: string;
  format: AdSourceFormat;
  breaks: SourceBreak[];
}

const sourcesOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${encodeURIComponent(orgId)}/stations/${encodeURIComponent(stationId)}/ads/sources`;

export const readAdSources = (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<AdSource[]> =>
  api.get(sourcesOf(orgId, stationId), z.array(AdSource), options);

/** The days from `from` on, `days` of them, whose file came in. */
export const readSourceDays = (
  api: Api,
  orgId: string,
  stationId: string,
  sourceId: string,
  from: string,
  days: number,
  options?: CallOptions,
): Promise<SourceDay[]> =>
  api.get(
    `${sourcesOf(orgId, stationId)}/${encodeURIComponent(sourceId)}/days?from=${from}&days=${days}`,
    z.array(SourceDay),
    options,
  );

export const makeAdSource = (api: Api, orgId: string, stationId: string, body: AdSourceBody): Promise<AdSource> =>
  api.send("POST", sourcesOf(orgId, stationId), body, AdSource);

/** Puts `body` in the source's place. Other break names plan the source's days to come again from their files. */
export const saveAdSource = (
  api: Api,
  orgId: string,
  stationId: string,
  sourceId: string,
  body: AdSourceBody,
): Promise<AdSource> =>
  api.send("PUT", `${sourcesOf(orgId, stationId)}/${encodeURIComponent(sourceId)}`, body, AdSource);

/** Removes a source none of whose spots aired; its break types go back to Tinbox's planner. */
export const removeAdSource = async (api: Api, orgId: string, stationId: string, sourceId: string): Promise<void> => {
  await api.send("DELETE", `${sourcesOf(orgId, stationId)}/${encodeURIComponent(sourceId)}`, undefined, Anything);
};

/** Sends a day's file in as it is: it replaces what the source placed in the hours of that day that have not started. */
export const sendSourceDay = (
  api: Api,
  orgId: string,
  stationId: string,
  sourceId: string,
  day: string,
  file: Blob,
  name: string,
): Promise<Received> =>
  api.sendFile(
    "PUT",
    `${sourcesOf(orgId, stationId)}/${encodeURIComponent(sourceId)}/days/${encodeURIComponent(day)}`,
    file,
    name,
    Received,
  );
