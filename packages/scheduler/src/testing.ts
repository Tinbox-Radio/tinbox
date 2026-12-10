/** Builders for generator tests: a small library, clocks and hours without the noise. */
import {
  HOUR_MS,
  type Clock,
  type ClockElement,
  type GenerateInput,
  type HourRequest,
  type LibraryItem,
  type PlannedHour,
  type Rules,
  type Start,
} from "./model.ts";

export const MINUTE = 60_000;

/** Monday 5 January 2026, 00:00 UTC. */
export const MONDAY = Date.UTC(2026, 0, 5);

export const NO_RULES: Rules = {
  artistSeparationMs: 0,
  titleSeparationMs: 0,
  rotationSpreadPct: 0,
  enforceDayParts: false,
};

export function song(id: string, options: Partial<Omit<LibraryItem, "id">> = {}): LibraryItem {
  return {
    id,
    kind: "song",
    titleKey: `title of ${id}`,
    artistIds: [`artist of ${id}`],
    categoryIds: ["music"],
    durationMs: 3 * MINUTE,
    hours: null,
    ...options,
  };
}

export const follow: Start = { kind: "follow" };
export const fixedAt = (minutes: number): Start => ({ kind: "fixed", offsetMs: minutes * MINUTE });
export const softAt = (minutes: number): Start => ({ kind: "soft", offsetMs: minutes * MINUTE });

export const slot = (categoryIds: string | string[] = "music", start: Start = follow): ClockElement => ({
  kind: "category",
  categoryIds: typeof categoryIds === "string" ? [categoryIds] : categoryIds,
  start,
});
export const fixedItem = (itemId: string, start: Start = follow): ClockElement => ({ kind: "item", itemId, start });
export const bulletin = (minutes: number, start: Start = follow): ClockElement => ({
  kind: "bulletin",
  feedId: "news",
  durationMs: minutes * MINUTE,
  start,
});
export const adBreak = (minutes: number, start: Start = follow): ClockElement => ({
  kind: "break",
  breakTypeId: "ads",
  durationMs: minutes * MINUTE,
  start,
});

export const clockOf = (...elements: ClockElement[]): Clock => ({ id: "clock", elements });

/** The n-th hour of the test week, from Monday 00:00. */
export function hourAt(n: number, clock: Clock | null, options: Partial<HourRequest> = {}): HourRequest {
  return {
    startsAt: MONDAY + n * HOUR_MS,
    weekHour: n % 168,
    clock,
    endsWith: "cut",
    pins: null,
    added: null,
    ...options,
  };
}

export function inputOf(
  items: LibraryItem[],
  hours: HourRequest[],
  options: Partial<Omit<GenerateInput, "library" | "hours">> & {
    categories?: { id: string; parentId: string | null }[];
  } = {},
): GenerateInput {
  const { categories, ...rest } = options;
  const known = new Set(items.flatMap((item) => item.categoryIds));
  return {
    library: { items, categories: categories ?? [...known].map((id) => ({ id, parentId: null })) },
    rules: NO_RULES,
    hours,
    lastPlayed: new Map(),
    around: [],
    seed: 1981,
    carryInMs: 0,
    ...rest,
  };
}

/** The item ids of the entries that are expected to play, in order. */
export const aired = (hour: PlannedHour | undefined): (string | null)[] =>
  (hour?.entries ?? []).filter((entry) => !entry.reserve).map((entry) => entry.itemId ?? entry.kind);

export const reserves = (hour: PlannedHour | undefined): (string | null)[] =>
  (hour?.entries ?? []).filter((entry) => entry.reserve).map((entry) => entry.itemId ?? entry.kind);

export const offsets = (hour: PlannedHour | undefined): (number | null)[] =>
  (hour?.entries ?? []).map((entry) => (entry.offsetMs === null ? null : entry.offsetMs / MINUTE));
