import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * The reports of a station's ads as the API tells them: how full its breaks are, and proof of
 * play, the planned spots of a period set against what the box said went on air.
 */

const Day = z.iso.date();

/** What a group of breaks holds, and what is still free in it. */
const FillCounts = z.object({
  /** Breaks the clocks have in the period, and how many of them hold a spot. */
  breaks: z.number(),
  used: z.number(),
  spots: z.number(),
  /** The spots' time on air, without the tunes around a break. */
  spotMs: z.number(),
  /** Places and time still free under the break types' limits; null where a break has no limit. */
  freeSpots: z.number().nullable(),
  freeMs: z.number().nullable(),
});
export type FillCounts = z.infer<typeof FillCounts>;

export const Fill = z.object({
  from: Day,
  days: z.number(),
  totals: FillCounts,
  /** The break types that have a break in the period, by name. */
  breakTypes: z.array(
    FillCounts.extend({
      breakTypeId: z.string(),
      name: z.string(),
      maxSpots: z.number().nullable(),
      maxMs: z.number().nullable(),
    }),
  ),
  /** By hour of the day (0 to 23) and break type. */
  hours: z.array(FillCounts.extend({ hour: z.number(), breakTypeId: z.string() })),
  byDay: z.array(FillCounts.extend({ day: Day })),
});
export type Fill = z.infer<typeof Fill>;

/** How full the station's breaks are from one of its days on: 92 days at most. Names no client. */
export const readFill = (
  api: Api,
  orgId: string,
  stationId: string,
  from: string,
  days: number,
  options?: CallOptions,
): Promise<Fill> =>
  api.get(
    `/api/orgs/${orgId}/stations/${stationId}/ads/reports/fill?${new URLSearchParams({ from, days: String(days) }).toString()}`,
    Fill,
    options,
  );

/** How the planned spots of a period stand against the play log. */
const ProofCounts = z.object({
  /** Every planned spot of the period: aired, missed and still to come together. */
  planned: z.number(),
  aired: z.number(),
  /** Planned, and the play log, which reaches past its hour, does not have it. */
  missed: z.number(),
  /** On air without a planned spot. */
  unplanned: z.number(),
  /** Planned in an hour the play log does not reach yet. */
  pending: z.number(),
  /** Everything that went on air: aired and unplanned together. */
  plays: z.number(),
});
export type ProofCounts = z.infer<typeof ProofCounts>;

export const Proof = z.object({
  from: Day,
  to: Day,
  /** The start of the newest play the station's log has; null for a station without plays. */
  logUntil: z.iso.datetime().nullable(),
  totals: ProofCounts,
  /** By name; plays of spots that are nobody's come last, without a name. */
  advertisers: z.array(
    ProofCounts.extend({
      advertiserId: z.string().nullable(),
      name: z.string().nullable(),
      campaigns: z.array(
        ProofCounts.extend({
          /** Null for plays outside any campaign. */
          campaignId: z.string().nullable(),
          name: z.string().nullable(),
          spots: z.array(ProofCounts.extend({ itemId: z.string(), title: z.string(), code: z.string().nullable() })),
        }),
      ),
    }),
  ),
});
export type Proof = z.infer<typeof Proof>;

export interface ProofAsked {
  /** First and last day of the period: a year at most. */
  from: string;
  to: string;
  /** Only this client's spots. */
  advertiserId?: string | undefined;
}

const proofQuery = (asked: ProofAsked, more: Record<string, string> = {}): string =>
  new URLSearchParams({
    from: asked.from,
    to: asked.to,
    ...(asked.advertiserId === undefined ? {} : { advertiserId: asked.advertiserId }),
    ...more,
  }).toString();

const proofPath = (orgId: string, stationId: string): string =>
  `/api/orgs/${orgId}/stations/${stationId}/ads/reports/proof`;

/** Proof of play for a period, per client, campaign and spot. Needs the right to see clients. */
export const readProof = (
  api: Api,
  orgId: string,
  stationId: string,
  asked: ProofAsked,
  options?: CallOptions,
): Promise<Proof> => api.get(`${proofPath(orgId, stationId)}?${proofQuery(asked)}`, Proof, options);

/**
 * Where the same report is a file for a spreadsheet, every planned spot and every play a line,
 * in the station's own time. The browser fetches it itself, as a download, with the session it
 * has: nothing of it passes through the page.
 */
export const proofFileAddress = (orgId: string, stationId: string, asked: ProofAsked): string =>
  `${proofPath(orgId, stationId)}?${proofQuery(asked, { format: "csv" })}`;
