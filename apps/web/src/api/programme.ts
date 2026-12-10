import { z } from "zod";
import { Anything, type Api, type CallOptions } from "./client.ts";
import { ItemKind, NotPlayable } from "./library.ts";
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

/** The tune that opens or closes the breaks of a type. */
export const BreakTune = z.object({
  itemId: z.string(),
  title: z.string(),
  /** Its time on air, as a break is planned with; 0 while nothing says how long it is. */
  lengthMs: z.number(),
  /** Why it cannot go on air as it is: the break then plays without it. Null when it can. */
  problem: NotPlayable.nullable(),
});
export type BreakTune = z.infer<typeof BreakTune>;

/** A kind of ad break the station has named, as its breaks are planned. */
export const BreakType = z.object({
  name: z.string(),
  /** What its spots usually take together, as the station set it: without the tunes. */
  expectedMs: z.number(),
  /** What a break is planned with before its spots are known, its tunes included. */
  lengthMs: z.number(),
  /** The most spots a break holds, and the longest its spots may take together; null without a limit. */
  maxSpots: z.number().nullable(),
  maxMs: z.number().nullable(),
  /** The places in a break a campaign may ask for. A place this page does not know yet is still a place. */
  positions: z.array(z.string()),
  opensWith: BreakTune.nullable(),
  closesWith: BreakTune.nullable(),
  /** The ad source whose file of the day fills it; null when Tinbox plans it from campaigns. */
  adSourceId: z.string().nullable(),
  archived: z.boolean(),
});
export type BreakType = z.infer<typeof BreakType>;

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
  /** The station's break types, by id, also the ones no clock names and the ones put away. */
  breakTypes: z.record(z.string(), BreakType),
  /** The other planners whose file of the day fills some break types, by id. A format this page does not know yet is still one. */
  adSources: z.record(z.string(), z.object({ name: z.string(), format: z.string() })),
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

/** What a slot picks from: how many items, how long one usually is, what most of them are. */
export const Pool = z.object({ items: z.number(), typicalMs: z.number().nullable(), kind: ItemKind.nullable() });
export type Pool = z.infer<typeof Pool>;

/** The pool of a set of categories no clock names yet, counted as the programme counts the others. */
export const readPool = (
  api: Api,
  orgId: string,
  stationId: string,
  categoryIds: readonly string[],
  options?: CallOptions,
): Promise<Pool> =>
  api.get(
    `/api/orgs/${orgId}/stations/${stationId}/programme/pool?categories=${categoryIds.map(encodeURIComponent).join(",")}`,
    Pool,
    options,
  );

/** A clock as it is saved: whole, since saving one replaces its places. */
export interface ClockBody {
  name: string;
  elements: ClockElement[];
  archived: boolean;
}

export const makeClock = (api: Api, orgId: string, stationId: string, body: ClockBody): Promise<Clock> =>
  api.send("POST", `/api/orgs/${orgId}/stations/${stationId}/clocks`, body, Clock);

export const saveClock = (
  api: Api,
  orgId: string,
  stationId: string,
  clockId: string,
  body: ClockBody,
): Promise<Clock> =>
  api.send("PUT", `/api/orgs/${orgId}/stations/${stationId}/clocks/${encodeURIComponent(clockId)}`, body, Clock);

/** A break type as the API answers when one is made or changed: its own values, without what the programme adds. */
export const SavedBreakType = z.object({
  id: z.string(),
  name: z.string(),
  expectedMs: z.number(),
  maxSpots: z.number().nullable(),
  maxMs: z.number().nullable(),
  openItemId: z.string().nullable(),
  closeItemId: z.string().nullable(),
  positions: z.array(z.string()),
  adSourceId: z.string().nullable(),
  archived: z.boolean(),
});
export type SavedBreakType = z.infer<typeof SavedBreakType>;

/** A new break type as it is sent: whole. */
export interface BreakTypeBody {
  name: string;
  /** What its spots usually take together. */
  expectedMs: number;
  maxSpots: number | null;
  maxMs: number | null;
  openItemId: string | null;
  closeItemId: string | null;
  positions: string[];
}

const breakTypesOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${orgId}/stations/${stationId}/break-types`;

export const makeBreakType = (
  api: Api,
  orgId: string,
  stationId: string,
  body: BreakTypeBody,
): Promise<SavedBreakType> => api.send("POST", breakTypesOf(orgId, stationId), body, SavedBreakType);

/** Changes a break type: what the change leaves out stays. `archived` puts it away or brings it back. */
export const changeBreakType = (
  api: Api,
  orgId: string,
  stationId: string,
  breakTypeId: string,
  change: Partial<BreakTypeBody> & { archived?: boolean },
): Promise<SavedBreakType> =>
  api.send("PATCH", `${breakTypesOf(orgId, stationId)}/${encodeURIComponent(breakTypeId)}`, change, SavedBreakType);

/** A day template as it is saved: whole, with the clock of each of its 24 hours. */
export interface DayBody {
  name: string;
  hours: (string | null)[];
}

const daysOf = (orgId: string, stationId: string): string => `/api/orgs/${orgId}/stations/${stationId}/day-templates`;

export const makeDay = (api: Api, orgId: string, stationId: string, body: DayBody): Promise<DayTemplate> =>
  api.send("POST", daysOf(orgId, stationId), body, DayTemplate);

export const saveDay = (
  api: Api,
  orgId: string,
  stationId: string,
  templateId: string,
  body: DayBody,
): Promise<DayTemplate> =>
  api.send("PUT", `${daysOf(orgId, stationId)}/${encodeURIComponent(templateId)}`, body, DayTemplate);

/** Removes a day template nothing plays. One the week or a special day to come names is refused (`in_use`). */
export const removeDay = (api: Api, orgId: string, stationId: string, templateId: string): Promise<unknown> =>
  api.send("DELETE", `${daysOf(orgId, stationId)}/${encodeURIComponent(templateId)}`, undefined, Anything);

const Week = z.object({ days: z.array(z.string().nullable()).length(7) });

/** Says anew which day template plays on Monday to Sunday; null for a weekday without one. */
export const saveWeek = async (
  api: Api,
  orgId: string,
  stationId: string,
  days: readonly (string | null)[],
): Promise<(string | null)[]> =>
  (await api.send("PUT", `/api/orgs/${orgId}/stations/${stationId}/week`, { days }, Week)).days;

/** Says anew what the station's rotation goes by. The rules are saved whole. */
export const saveRules = (api: Api, orgId: string, stationId: string, rules: Rules): Promise<Rules> =>
  api.send("PUT", `/api/orgs/${orgId}/stations/${stationId}/rules`, rules, Rules);

export const SpecialDay = z.object({ day: z.iso.date(), templateId: z.string() });
export type SpecialDay = z.infer<typeof SpecialDay>;

const specialOf = (orgId: string, stationId: string, day: string): string =>
  `/api/orgs/${orgId}/stations/${stationId}/special-days/${encodeURIComponent(day)}`;

/** Makes a date a special day, or says anew which day template it plays. */
export const saveSpecialDay = (api: Api, orgId: string, stationId: string, special: SpecialDay): Promise<SpecialDay> =>
  api.send("PUT", specialOf(orgId, stationId, special.day), { templateId: special.templateId }, SpecialDay);

/** The date plays its weekday's day again. */
export const removeSpecialDay = (api: Api, orgId: string, stationId: string, day: string): Promise<unknown> =>
  api.send("DELETE", specialOf(orgId, stationId, day), undefined, Anything);
