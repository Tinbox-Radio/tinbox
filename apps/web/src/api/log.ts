import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";
import { ItemKind } from "./library.ts";
import { OnAirContent } from "./on-air.ts";

/**
 * A station's play log as the API tells it, a day at a time: what went on air and when, as the
 * box on air reported it or as an importer brought it. It is the record, not the plan.
 */

const When = z.iso.datetime();

/** Which part of the plan a clip was, as its box said. One the page does not know yet is still a play. */
const Part = z.string();

export const LogPlay = z.object({
  id: z.string(),
  startedAt: When,
  /** How long it was on air, to where the next clip took over; null when nobody said when it ended. */
  playedMs: z.number().nullable(),
  /** A library item, or a feed's bulletin. */
  kind: z.enum(["item", "bulletin"]),
  /** What it sounds like: the item's kind or the feed's; null when what played is not known any more. */
  content: OnAirContent.nullable(),
  itemId: z.string().nullable(),
  /** The item's title as the library has it now, or the feed's name; null when it is not known any more. */
  title: z.string().nullable(),
  artists: z.array(z.string()),
  /** `filler` is the emergency list, `fallback` what played in a bulletin's place; null for an imported play. */
  part: Part.nullable(),
  /** How it left the air: `complete`, `trimmed` or `failed`; null for an imported play. */
  ending: z.string().nullable(),
  /** Who reported it: `box`, or the system an importer read. */
  source: z.string(),
});
export type LogPlay = z.infer<typeof LogPlay>;

export const PlayLog = z.object({
  day: z.string(),
  timeZone: z.string(),
  now: When,
  /** The hours that start on this date on the station's clock: 24, or 23 or 25 when the clocks change. */
  hours: z.array(z.object({ startsAt: When, hour: z.number() })),
  endsAt: When,
  /** The station's oldest and newest play of all; null when nothing was ever reported. */
  first: When.nullable(),
  newest: When.nullable(),
  /** The plays that started on this day, oldest first. */
  plays: z.array(LogPlay),
  /** The day holds more plays than one answer gives. */
  more: z.boolean(),
});
export type PlayLog = z.infer<typeof PlayLog>;

export const readLog = (
  api: Api,
  orgId: string,
  stationId: string,
  day: string,
  options?: CallOptions,
): Promise<PlayLog> =>
  api.get(`/api/orgs/${orgId}/stations/${stationId}/log?day=${encodeURIComponent(day)}`, PlayLog, options);

// ---------- How the station sounded ----------

/** A stretch of time. */
const Span = z.object({ from: When, to: When });

/** What a number of days, or one day, come to. */
export const QualityCounts = z.object({
  /** How much of the time the box's log reaches over. */
  coveredMs: z.number(),
  /** Stretches of five seconds or more without a play, and how long they were together. */
  gaps: z.number(),
  gapMs: z.number(),
  /** Stretches of the emergency list, and how long it was on air. */
  emergencies: z.number(),
  emergencyMs: z.number(),
  /**
   * The bulletins that aired fresh. `stale` ones aired older than their feed allows, `fallbacks`
   * are clips that played in a bulletin's place, and `missing` ones had nothing on air.
   */
  bulletins: z.number(),
  stale: z.number(),
  fallbacks: z.number(),
  missing: z.number(),
  /** The fixed and soft starts that were judged; of them `late` and `notStarted`. */
  starts: z.number(),
  late: z.number(),
  notStarted: z.number(),
  /** Clips whose file broke on air. */
  broken: z.number(),
});
export type QualityCounts = z.infer<typeof QualityCounts>;

/** What something of the plan or the log is, by the names people know it by. */
const Named = {
  kind: z.enum(["item", "bulletin", "break"]),
  content: OnAirContent.nullable(),
  /** The item's title, the feed's name or the break type's; null when it is not known any more. */
  title: z.string().nullable(),
  itemId: z.string().nullable(),
};

export const QualityBulletin = z.object({
  /** When it aired, or when the plan had it for one that is missing. */
  at: When,
  what: z.enum(["stale", "fallback", "missing"]),
  feedId: z.string().nullable(),
  feed: z.string().nullable(),
  content: OnAirContent.nullable(),
  /** The clip that played in the bulletin's place, for a fallback. */
  instead: z.object({ itemId: z.string().nullable(), title: z.string().nullable() }).nullable(),
});
export type QualityBulletin = z.infer<typeof QualityBulletin>;

export const QualityStart = z.object({
  ...Named,
  start: z.enum(["fixed", "soft"]),
  plannedAt: When,
  /** When it went on air, late; null when it did not, and nothing took its time. */
  startedAt: When.nullable(),
  lateMs: z.number().nullable(),
});
export type QualityStart = z.infer<typeof QualityStart>;

export const QualityBroken = z.object({ ...Named, at: When, playedMs: z.number() });
export type QualityBroken = z.infer<typeof QualityBroken>;

/**
 * How a station sounded over a number of days, as the API tells it from what the station's own
 * box logged: the counts in all and day by day, and the newest of what lies behind each count.
 */
export const AirQuality = z.object({
  from: z.string(),
  days: z.number(),
  /** The last day looked at. */
  to: z.string(),
  timeZone: z.string(),
  now: When,
  /** The first instant of the first day, and the first after the last. */
  startsAt: When,
  endsAt: When,
  /** What the box's log reaches over: its first play and the end of its newest; null when no box ever logged. */
  log: Span.nullable(),
  /** What of the days that is, which is all that is judged; null when nothing. */
  covered: Span.nullable(),
  totals: QualityCounts,
  byDay: z.array(QualityCounts.extend({ day: z.string(), startsAt: When, endsAt: When })),
  /** Stretches with nothing in the log; one may begin before the days and end after them. */
  gaps: z.array(Span),
  emergencies: z.array(Span.extend({ clips: z.number() })),
  bulletins: z.array(QualityBulletin),
  starts: z.array(QualityStart),
  broken: z.array(QualityBroken),
  /** The days hold more plays than one report looks at: it ends where it stopped looking. */
  more: z.boolean(),
});
export type AirQuality = z.infer<typeof AirQuality>;

export const readQuality = (
  api: Api,
  orgId: string,
  stationId: string,
  from: string,
  days: number,
  options?: CallOptions,
): Promise<AirQuality> =>
  api.get(
    `/api/orgs/${orgId}/stations/${stationId}/log/quality?from=${encodeURIComponent(from)}&days=${days}`,
    AirQuality,
    options,
  );

// ---------- Looking something up ----------

/** What is looked up in a station's log, as the API takes it: words or one item, and the days when asked. */
export interface LogSearchAsked {
  /** Words from a title, an artist's name, a code or a feed's name. */
  q?: string;
  itemId?: string;
  /** Days on the station's clock, both counted in. */
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}

export const FoundPlays = z.object({
  q: z.string().nullable(),
  /** The words that were looked for, as names are matched on them. */
  words: z.array(z.string()),
  /** The one item that was asked for by its id; null without one, and when the library does not have it. */
  item: z
    .object({
      id: z.string(),
      kind: ItemKind,
      title: z.string(),
      artists: z.array(z.string()),
      archived: z.boolean(),
    })
    .nullable(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  timeZone: z.string(),
  now: When,
  /** How often it aired in all, and when for the first and the last time; null when it never did. */
  total: z.number(),
  first: When.nullable(),
  newest: When.nullable(),
  /** The plays of this page, the newest first. */
  plays: z.array(LogPlay),
});
export type FoundPlays = z.infer<typeof FoundPlays>;

export function searchLog(
  api: Api,
  orgId: string,
  stationId: string,
  asked: LogSearchAsked,
  options?: CallOptions,
): Promise<FoundPlays> {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(asked)) {
    if (value !== undefined && value !== "") query.set(name, String(value));
  }
  return api.get(`/api/orgs/${orgId}/stations/${stationId}/log/search?${query.toString()}`, FoundPlays, options);
}
