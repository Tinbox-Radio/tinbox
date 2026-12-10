import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * A station's ad breaks as the API tells them: every break of a day in the order they play,
 * with the spots that stand in it, and the names of what they point at. Who may not see the
 * clients gets the spots without them: `campaigns`, `advertisers` and `sectors` are empty then.
 */

const When = z.iso.datetime();

/** A spot in a break. */
export const PlacedSpot = z.object({
  id: z.string(),
  hourStartsAt: When,
  breakTypeId: z.string(),
  ordinal: z.number(),
  /** Its place in the break, from 0. */
  position: z.number(),
  itemId: z.string(),
  /** `planner`: a campaign's play. `manual`: a person put it there. `source`: another planner's file. */
  origin: z.enum(["planner", "manual", "source"]),
  campaignId: z.string().nullable(),
  ruleId: z.string().nullable(),
  sourceId: z.string().nullable(),
  /** It stays where it is when the ads are planned again. */
  locked: z.boolean(),
  /** The wishes the play gave up to get a place. A name this page does not know is still one. */
  dropped: z.array(z.string()),
  /** For a play a person moved to another hour: the hour it was planned in. */
  standsFor: When.nullable(),
  /** Its time on air; null when not known. */
  durationMs: z.number().nullable(),
});
export type PlacedSpot = z.infer<typeof PlacedSpot>;

export const AdBreak = z.object({
  hourStartsAt: When,
  /** The station's date the hour belongs to, and its number on the station's clock (0 to 23). */
  day: z.iso.date(),
  hour: z.number(),
  breakTypeId: z.string(),
  /** From 0: which break of its type in the hour. */
  ordinal: z.number(),
  /** The ad source that fills it; null when Tinbox plans it from campaigns. */
  sourceId: z.string().nullable(),
  /** The source's file for the day has not arrived: the length is what the type usually takes. */
  waiting: z.boolean(),
  /** The hour is on air or over: the break stays as it is. */
  started: z.boolean(),
  /** The hour has a schedule. Without one, the break is where the hour's clock puts it. */
  scheduled: z.boolean(),
  /** When the schedule has it go on air; null without a schedule, and for a break that does not play. */
  plannedAt: When.nullable(),
  /** Its time on air with the break type's tunes; 0 for a break without spots, which does not play. */
  lengthMs: z.number(),
  /** The most spots, and the most time of spots, its type allows; null for no limit. */
  maxSpots: z.number().nullable(),
  maxMs: z.number().nullable(),
  spots: z.array(PlacedSpot),
});
export type AdBreak = z.infer<typeof AdBreak>;

const Tune = z.object({ title: z.string(), lengthMs: z.number() });
const Named = z.record(z.string(), z.object({ name: z.string() }));

export const Breaks = z.object({
  breaks: z.array(AdBreak),
  breakTypes: z.record(
    z.string(),
    z.object({
      name: z.string(),
      /** The tunes that open and close a break of this type. */
      opensWith: Tune.nullable(),
      closesWith: Tune.nullable(),
      archived: z.boolean(),
    }),
  ),
  sources: Named,
  /** Every item the breaks name. `advertiserId` is null for who may not see the clients. */
  items: z.record(
    z.string(),
    z.object({ title: z.string(), code: z.string().nullable(), advertiserId: z.string().nullable() }),
  ),
  /** The spots that cannot go on air as they are, with why: a box is not given them. */
  problems: z.record(z.string(), z.enum(["no_audio", "bad_file", "no_length", "unknown_item"])),
  campaigns: z.record(z.string(), z.object({ name: z.string(), advertiserId: z.string() })),
  advertisers: z.record(z.string(), z.object({ name: z.string(), sectorId: z.string().nullable() })),
  sectors: Named,
});
export type Breaks = z.infer<typeof Breaks>;

/** The ad breaks of one of the station's days, in the order they play. */
export const readBreaks = (
  api: Api,
  orgId: string,
  stationId: string,
  day: string,
  options?: CallOptions,
): Promise<Breaks> =>
  api.get(
    `/api/orgs/${orgId}/stations/${stationId}/ads/breaks?${new URLSearchParams({ from: day, days: "1" }).toString()}`,
    Breaks,
    options,
  );
