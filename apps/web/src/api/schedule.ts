import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";
import { NotPlayable } from "./library.ts";

/**
 * What a station is planned to play, hour by hour, as the API tells it: every hour with its
 * entries in order, and the names of what they point at (items, clocks, feeds, breaks, categories).
 */

const When = z.iso.datetime();

/** A rule a pick can break when every candidate broke at least as much, mildest first. */
export const Rule = z.enum(["title_separation", "artist_separation", "day_part", "same_hour"]);
export type Rule = z.infer<typeof Rule>;

/** When an entry starts: after the one before it, at a moment to the second, or once the item on air then has ended. */
export const Start = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("follow") }),
  z.object({ kind: z.literal("fixed"), offsetMs: z.number() }),
  z.object({ kind: z.literal("soft"), offsetMs: z.number() }),
]);
export type Start = z.infer<typeof Start>;

/**
 * Why this item: what the generator recorded when it picked it for a slot. It tells how the
 * pick came about then, not how the hour lies now.
 */
export const Why = z.object({
  /** How many items the slot could draw from. */
  pool: z.number(),
  /** Its place in the rotation: 0 had rested longest. */
  rank: z.number(),
  /** Its turn before this one, planned or played; null when it had none. */
  lastPlayedAt: When.nullable(),
  /** The rules it breaks because everything in line broke at least these. Normally none. */
  broken: z.array(Rule),
  /** What had rested longer and was passed over, each with the rule that stopped it. */
  passedOver: z.array(z.object({ itemId: z.string(), rule: Rule })),
  /** How many more were passed over than are listed. */
  passedOverMore: z.number(),
  /** What would have played otherwise: the next in line that broke no rule. */
  nextInLine: z.array(z.string()),
  /** Not the rotation's own pick, but one a little further down whose length fits the time before the next start. */
  fitted: z.boolean().optional(),
});
export type Why = z.infer<typeof Why>;

export const ScheduleEntry = z.object({
  id: z.string(),
  position: z.number(),
  /** Which element of the hour's clock it fills; null for an entry a person added to the hour. */
  element: z.number().nullable(),
  kind: z.enum(["item", "bulletin", "break"]),
  /** `category`: picked for a slot. `fixed`: the clock names it. `manual`: a person put it there. */
  origin: z.enum(["category", "fixed", "manual"]),
  itemId: z.string().nullable(),
  feedId: z.string().nullable(),
  breakTypeId: z.string().nullable(),
  /** The categories its slot draws from, for a pick. */
  categoryIds: z.array(z.string()).nullable(),
  start: Start,
  /** Where it starts in the hour; null for an entry in reserve. */
  offsetMs: z.number().nullable(),
  durationMs: z.number(),
  /** It plays only when the hour runs short. */
  reserve: z.boolean(),
  /** It stays when the hour is generated again. */
  locked: z.boolean(),
  /** Why this item, for a pick of the generator; null for what nobody picked from a rotation. */
  why: Why.nullable(),
});
export type ScheduleEntry = z.infer<typeof ScheduleEntry>;

/** What the generator could not do as the clock asked. */
export const ScheduleWarning = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no_clock") }),
  z.object({ kind: z.literal("empty_pool"), element: z.number() }),
  z.object({ kind: z.literal("item_unavailable"), element: z.number(), itemId: z.string() }),
  z.object({ kind: z.literal("rule_broken"), element: z.number(), rules: z.array(Rule) }),
  z.object({ kind: z.literal("short"), before: z.union([z.number(), z.literal("hour_end")]), shortMs: z.number() }),
  z.object({ kind: z.literal("early"), element: z.number(), earlyMs: z.number() }),
]);
export type ScheduleWarning = z.infer<typeof ScheduleWarning>;

export const ScheduleHour = z.object({
  id: z.string(),
  startsAt: When,
  /** The station's date the hour belongs to, and its number on the station's clock (0 to 23). */
  day: z.iso.date(),
  hour: z.number(),
  clockId: z.string().nullable(),
  /** How often it was laid out: 1 as generated, more after a change. */
  revision: z.number(),
  /** `cut`: the next hour starts on time. `overrun`: the item on air plays out first. */
  endsWith: z.enum(["cut", "overrun"]),
  carryInMs: z.number(),
  carryOutMs: z.number(),
  warnings: z.array(ScheduleWarning),
  generatedAt: When,
  entries: z.array(ScheduleEntry),
});
export type ScheduleHour = z.infer<typeof ScheduleHour>;

const Named = z.record(z.string(), z.object({ name: z.string() }));

export const Schedule = z.object({
  hours: z.array(ScheduleHour),
  /** Every item the hours name, by id: also the ones a pick's record names. */
  items: z.record(
    z.string(),
    z.object({
      title: z.string(),
      kind: z.enum(["song", "jingle", "spot", "promo", "other"]),
      artists: z.array(z.string()),
      /** Its own categories, in the order of their names. */
      categoryIds: z.array(z.string()),
    }),
  ),
  clocks: Named,
  feeds: z.record(z.string(), z.object({ name: z.string(), kind: z.enum(["news", "weather", "other"]) })),
  breakTypes: Named,
  categories: Named,
  /** The planned items that cannot go on air as they are, with why: a box is not given them. */
  problems: z.record(z.string(), NotPlayable),
});
export type Schedule = z.infer<typeof Schedule>;

export const Generated = z.object({
  /** Hours that got a schedule, hours left as they were, and how many of the new ones carry a warning. */
  generated: z.number(),
  kept: z.number(),
  entries: z.number(),
  hoursWithWarnings: z.number(),
});
export type Generated = z.infer<typeof Generated>;

const scheduleOf = (orgId: string, stationId: string): string => `/api/orgs/${orgId}/stations/${stationId}/schedule`;

/** The hours of one of the station's days that have a schedule, in order. */
export const readScheduleDay = (
  api: Api,
  orgId: string,
  stationId: string,
  day: string,
  options?: CallOptions,
): Promise<Schedule> =>
  api.get(
    `${scheduleOf(orgId, stationId)}?${new URLSearchParams({ from: day, days: "1" }).toString()}`,
    Schedule,
    options,
  );

/** Plans the hours of a day that have no schedule yet. Hours that have one stay as they are. */
export const generateDay = (api: Api, orgId: string, stationId: string, day: string): Promise<Generated> =>
  api.send("POST", `${scheduleOf(orgId, stationId)}/generate`, { from: day, days: 1 }, Generated);

/**
 * What is changed about one entry: another item in its place, whether it stays when its hour is
 * generated again, or another place in its hour (`after`: the entry it comes after, null to
 * stand first).
 */
export interface EntryChange {
  itemId?: string;
  locked?: boolean;
  after?: string | null;
}

/**
 * Changes one entry of an hour that has not started. Another item is locked in its place
 * unless `locked` says otherwise, and the hour is laid out again around what changed. Answers
 * the hour as it is afterwards.
 */
export const changeEntry = (
  api: Api,
  orgId: string,
  stationId: string,
  entryId: string,
  change: EntryChange,
): Promise<Schedule> =>
  api.send("PATCH", `${scheduleOf(orgId, stationId)}/entries/${encodeURIComponent(entryId)}`, change, Schedule);

/** An item added to an hour: after one of its entries, or first (null). */
export interface EntryAdd {
  itemId: string;
  after: string | null;
}

/**
 * Adds an item to an hour that has not started. It follows the entry it comes after, is locked
 * like everything a person puts in an hour, and the hour is laid out again around it. Answers
 * the hour as it is afterwards.
 */
export const addEntry = (
  api: Api,
  orgId: string,
  stationId: string,
  hourId: string,
  add: EntryAdd,
): Promise<Schedule> =>
  api.send("POST", `${scheduleOf(orgId, stationId)}/hours/${encodeURIComponent(hourId)}/entries`, add, Schedule);

/** Takes an item out of an hour that has not started. Answers the hour as it is afterwards. */
export const takeOutEntry = (api: Api, orgId: string, stationId: string, entryId: string): Promise<Schedule> =>
  api.send("DELETE", `${scheduleOf(orgId, stationId)}/entries/${encodeURIComponent(entryId)}`, undefined, Schedule);

/** Plans one hour again, keeping what is locked in it. Answers the hour as it is afterwards. */
export const regenerateHour = (api: Api, orgId: string, stationId: string, hourId: string): Promise<Schedule> =>
  api.send("POST", `${scheduleOf(orgId, stationId)}/hours/${encodeURIComponent(hourId)}/regenerate`, {}, Schedule);
