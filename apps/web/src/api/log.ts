import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";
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
