import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";
import { ItemKind } from "./library.ts";
import { Start } from "./schedule.ts";

/**
 * What a station sounds like, as the API tells it on one page: its clocks with what they name,
 * the day templates, the week, the special days to come and the rules of the rotation.
 */

/** One place in a clock: a slot for categories, a named item, a feed's bulletin or a break. */
export const ClockElement = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("category"), categoryIds: z.array(z.string()), start: Start }),
  z.object({ kind: z.literal("item"), itemId: z.string(), start: Start }),
  z.object({ kind: z.literal("bulletin"), feedId: z.string(), start: Start }),
  z.object({ kind: z.literal("break"), breakTypeId: z.string(), start: Start }),
]);
export type ClockElement = z.infer<typeof ClockElement>;

export const Clock = z.object({
  id: z.string(),
  name: z.string(),
  /** Put away: it stays for the hours that were planned with it, and no new hour should use it. */
  archived: z.boolean(),
  elements: z.array(ClockElement),
  updatedAt: z.iso.datetime(),
});
export type Clock = z.infer<typeof Clock>;

export const DayTemplate = z.object({
  id: z.string(),
  name: z.string(),
  /** The clock of each hour from 00:00 to 23:00; null for an hour without one. */
  hours: z.array(z.string().nullable()).length(24),
});
export type DayTemplate = z.infer<typeof DayTemplate>;

export const Rules = z.object({
  /** Minutes between two songs that share an artist; 0 is off. */
  artistSeparationMin: z.number(),
  /** Minutes between two songs with the same title; 0 is off. */
  titleSeparationMin: z.number(),
  /** How much of the rotation's front a pick may come from, in percent; 0 is always the longest rested. */
  rotationSpreadPct: z.number(),
  enforceDayParts: z.boolean(),
});
export type Rules = z.infer<typeof Rules>;

export const NotPlayable = z.enum(["no_audio", "bad_file", "no_length", "unknown_item"]);
export type NotPlayable = z.infer<typeof NotPlayable>;

export const Programme = z.object({
  clocks: z.array(Clock),
  dayTemplates: z.array(DayTemplate),
  /** The day template of Monday to Sunday; null for a weekday without one. */
  week: z.array(z.string().nullable()).length(7),
  /** The days from today on that play another template than their weekday's. */
  specialDays: z.array(z.object({ day: z.iso.date(), templateId: z.string() })),
  rules: Rules,
  /** The items the clocks name, by id. */
  items: z.record(
    z.string(),
    z.object({
      title: z.string(),
      kind: ItemKind,
      artists: z.array(z.string()),
      /** Its time on air; null when nothing says how long it is. */
      lengthMs: z.number().nullable(),
      /** Why it cannot go on air as it is; null when it can. */
      problem: NotPlayable.nullable(),
    }),
  ),
  /** The station's feeds; `lengthMs` is what a bulletin is planned with, its jingles included. */
  feeds: z.record(
    z.string(),
    z.object({
      name: z.string(),
      kind: z.enum(["news", "weather", "other"]),
      lengthMs: z.number(),
      archived: z.boolean(),
    }),
  ),
  /** The station's break types; `lengthMs` is what a break is planned with before its spots are known. */
  breakTypes: z.record(z.string(), z.object({ name: z.string(), lengthMs: z.number(), archived: z.boolean() })),
  categories: z.record(z.string(), z.object({ name: z.string() })),
  /** What each slot draws from, by the key of its categories: how many items, how long one usually is, what most are. */
  pools: z.record(
    z.string(),
    z.object({ items: z.number(), typicalMs: z.number().nullable(), kind: ItemKind.nullable() }),
  ),
});
export type Programme = z.infer<typeof Programme>;

export const readProgramme = (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<Programme> =>
  api.get(`/api/orgs/${orgId}/stations/${stationId}/programme`, Programme, options);
