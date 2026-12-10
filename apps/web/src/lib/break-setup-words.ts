import type { HourPart } from "@tinbox/ui";
import type { Campaign } from "../api/ads.ts";
import type { BreakTune, BreakType, Clock, ClockElement, Programme } from "../api/programme.ts";
import { campaignsAt, isOver, rulesAt } from "./campaign-words.ts";
import { clockParts, clockRows, hoursAWeek, pastTheHour, playsWords, saidOf, type ClockRow } from "./clock-words.ts";
import { lengthWords } from "./on-air-words.ts";
import type { Check } from "./schedule-words.ts";
import { counted, listed, NOT_PLAYABLE } from "./words.ts";

/**
 * How a station's ad breaks are set up, in words and numbers: its break types with what a break
 * may hold, where the breaks lie in each clock, and where the spots of each type come from.
 *
 * Everything is told from the station's programme. How many breaks a day has is counted over the
 * normal week: a clock's breaks, for every hour a weekday's day template plays that clock. A
 * break in reserve is not counted: it plays only when its hour runs short.
 */

type Setup = Pick<Programme, "clocks" | "dayTemplates" | "week" | "breakTypes" | "adSources"> &
  Pick<Programme, "items" | "feeds" | "categories" | "pools">;

const quoted = (name: string): string => `“${name}”`;

// ---------- The breaks of a clock ----------

export interface ClockBreak {
  /** Its place in the clock, counted from 1. */
  place: number;
  breakTypeId: string;
  name: string;
  /** Where it starts in the clock's sketch; null in reserve, and when nothing says how long it usually is. */
  offsetMs: number | null;
  /** A start that is set takes over before its turn comes: it plays only when the hour runs short. */
  reserve: boolean;
  /** What its start goes by, as the clock says it. */
  when: string;
}

/**
 * What a break's start goes by: the minute, the end of what is on air then, or what stands before
 * it. Where that puts it in the hour is the sketch's to say (`offsetMs`).
 */
function whenWords(element: ClockElement, row: ClockRow, before: ClockElement | undefined, names: Setup): string {
  if (row.reserve) return "In reserve: it plays only when the hour runs short";
  if (element.start.kind === "fixed") return `Fixed at ${pastTheHour(element.start.offsetMs)}`;
  if (element.start.kind === "soft") {
    return `Soft at ${pastTheHour(element.start.offsetMs)}: once what is on air then has ended`;
  }
  if (before === undefined) return "At the top of the hour";
  // A slot has no name of its own: its place in the clock says which one is meant.
  return `After ${before.kind === "category" ? `the pick at place ${row.place - 1}` : saidOf(before, names)}`;
}

/** The breaks of a clock, in its order, each with when it starts. */
export function clockBreaks(clock: Pick<Clock, "elements">, names: Setup): ClockBreak[] {
  const rows = clockRows(clock, names);
  return clock.elements.flatMap((element, index): ClockBreak[] => {
    const row = rows[index];
    if (element.kind !== "break" || row === undefined) return [];
    return [
      {
        place: row.place,
        breakTypeId: element.breakTypeId,
        name: names.breakTypes[element.breakTypeId]?.name ?? "A break that is gone",
        offsetMs: row.offsetMs,
        reserve: row.reserve,
        when: whenWords(element, row, clock.elements[index - 1], names),
      },
    ];
  });
}

/** How many breaks of each type an hour of this clock has: the ones that go on air. */
function breaksAnHour(clock: Pick<Clock, "elements">, names: Setup): Map<string, number> {
  const counts = new Map<string, number>();
  for (const one of clockBreaks(clock, names)) {
    if (one.reserve) continue;
    counts.set(one.breakTypeId, (counts.get(one.breakTypeId) ?? 0) + 1);
  }
  return counts;
}

// ---------- Breaks a day ----------

/** The breaks of each type on Monday to Sunday, as the normal week plays the clocks. */
export function breaksAWeek(programme: Setup): Map<string, number[]> {
  const anHour = new Map(programme.clocks.map((clock) => [clock.id, breaksAnHour(clock, programme)]));
  const templates = new Map(programme.dayTemplates.map((template) => [template.id, template]));
  const week = new Map<string, number[]>();
  for (const [weekday, templateId] of programme.week.entries()) {
    const template = templateId === null ? undefined : templates.get(templateId);
    for (const clockId of template?.hours ?? []) {
      const counts = clockId === null ? undefined : anHour.get(clockId);
      for (const [typeId, count] of counts ?? []) {
        const days = week.get(typeId) ?? Array.from({ length: 7 }, () => 0);
        days[weekday] = (days[weekday] ?? 0) + count;
        week.set(typeId, days);
      }
    }
  }
  return week;
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, one) => total + one, 0);

/** Breaks a day over a week: "24" when every day has as many, "12 to 24" when not, "None". */
export function perDayWords(days: readonly number[]): string {
  const least = Math.min(...days);
  const most = Math.max(...days);
  if (days.length === 0 || most === 0) return "None";
  return least === most ? String(most) : `${least} to ${most}`;
}

// ---------- The break types ----------

const PLACES: Readonly<Record<string, string>> = { first: "First", second: "Second", last: "Last" };

/** What a campaign's rule may ask for in a break of this type: any place, and the places it names. */
export const placesWords = (type: Pick<BreakType, "positions">): string[] => [
  ...new Set(["Any", ...type.positions.map((position) => PLACES[position] ?? "Another place")]),
];

export interface TuneWords {
  title: string;
  length: string;
  /** Why it will not play, as a badge; null when it will. */
  problem: string | null;
}

const tuneWords = (tune: BreakTune | null): TuneWords | null =>
  tune === null
    ? null
    : {
        title: tune.title,
        length: lengthWords(tune.lengthMs),
        problem: tune.problem === null ? null : NOT_PLAYABLE[tune.problem].badge,
      };

/** Tinbox plans campaigns into a break type that no other planner fills and that is not put away. */
const plannedHere = (type: Pick<BreakType, "adSourceId" | "archived">): boolean =>
  type.adSourceId === null && !type.archived;

/**
 * The campaigns that may play in a break type at this station: the ones still to play with a
 * rule here that names the type, or that takes any break where Tinbox plans this type.
 */
export function campaignsIn(
  typeId: string,
  type: Pick<BreakType, "adSourceId" | "archived">,
  campaigns: readonly Campaign[],
  stationId: string,
): number {
  const planned = plannedHere(type);
  return campaignsAt(campaigns, stationId).filter(
    (campaign) =>
      !isOver(campaign) &&
      rulesAt(campaign, stationId).some((rule) =>
        rule.breakTypeIds === null ? planned : rule.breakTypeIds.includes(typeId),
      ),
  ).length;
}

/** The clocks that count: the ones not put away, and the ones the week still plays. */
const inUse = (programme: Setup): Clock[] =>
  programme.clocks.filter((clock) => !clock.archived || hoursAWeek(clock.id, programme) > 0);

export interface TypeRow {
  id: string;
  name: string;
  archived: boolean;
  /** Who fills it, when that is not Tinbox: "Filled by Network ads". */
  detail: string | null;
  /** The most spots and the most time of its spots; null without a limit. */
  mostSpots: string | null;
  mostTime: string | null;
  /** How long a break usually is: what an hour is planned with until its spots are known. */
  usual: string;
  opens: TuneWords | null;
  closes: TuneWords | null;
  places: string[];
  perDay: string;
  aWeek: number;
  /** How many campaigns may play in it; null for who does not see what is booked. */
  campaigns: number | null;
  checks: Check[];
}

const sourceName = (programme: Pick<Programme, "adSources">, sourceId: string): string =>
  programme.adSources[sourceId]?.name ?? "a source that is gone";

/** The station's break types as the rows of their table: the ones in use by name, then the ones put away. */
export function typeRows(programme: Setup, campaigns: readonly Campaign[] | null, stationId: string): TypeRow[] {
  const week = breaksAWeek(programme);
  const named = new Set(
    inUse(programme).flatMap((clock) => clockBreaks(clock, programme).map((one) => one.breakTypeId)),
  );
  return Object.entries(programme.breakTypes)
    .map(([id, type]): TypeRow => {
      const days = week.get(id) ?? [];
      const checks: Check[] = [];
      if (type.archived) checks.push({ word: "Put away", tone: "neutral" });
      else if (!named.has(id)) checks.push({ word: "In no clock", tone: "warning" });
      return {
        id,
        name: type.name,
        archived: type.archived,
        detail: type.adSourceId === null ? null : `Filled by ${sourceName(programme, type.adSourceId)}`,
        mostSpots: type.maxSpots === null ? null : String(type.maxSpots),
        mostTime: type.maxMs === null ? null : lengthWords(type.maxMs),
        usual: lengthWords(type.lengthMs),
        opens: tuneWords(type.opensWith),
        closes: tuneWords(type.closesWith),
        places: placesWords(type),
        perDay: perDayWords(days),
        aWeek: sum(days),
        campaigns: campaigns === null ? null : campaignsIn(id, type, campaigns, stationId),
        checks,
      };
    })
    .toSorted((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, "en"));
}

// ---------- The clocks ----------

export interface ClockSetup {
  id: string;
  name: string;
  archived: boolean;
  /** Where it plays: "132 hours a week". */
  plays: string;
  /** "2 breaks an hour", without the ones in reserve. */
  words: string;
  breaks: ClockBreak[];
  /** The clock's hour as a strip. */
  parts: HourPart[];
}

/** The clocks in use that have a break, each with where its breaks lie; and the names of the ones without. */
export function clockSetups(programme: Setup): { withBreaks: ClockSetup[]; without: string[] } {
  const withBreaks: ClockSetup[] = [];
  const without: string[] = [];
  for (const clock of inUse(programme)) {
    const breaks = clockBreaks(clock, programme);
    if (breaks.length === 0) {
      without.push(clock.name);
      continue;
    }
    const airing = breaks.filter((one) => !one.reserve).length;
    withBreaks.push({
      id: clock.id,
      name: clock.name,
      archived: clock.archived,
      plays: playsWords(clock.id, programme),
      words: `${counted(airing, "break", "breaks")} an hour`,
      breaks,
      parts: clockParts(clockRows(clock, programme)),
    });
  }
  return { withBreaks, without };
}

/** The clocks without a break, in a sentence; null when every clock in use has one. */
export function withoutWords(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return names.length === 1
    ? `The clock ${names[0] ?? ""} has no break: its hours play without ads.`
    : `${names.length} clocks have no break, so their hours play without ads: ${listed(names)}.`;
}

// ---------- Where spots come from ----------

const FORMATS: Readonly<Record<string, string>> = {
  onair_spots: "Another planner: its file of the day, as OnAir Spots writes it",
};

export interface SourceRow {
  /** The ad source's id; null for Tinbox's own planner. */
  id: string | null;
  name: string;
  how: string;
  /** The break types it fills, by name. */
  types: string[];
  fills: string;
}

const fillsWords = (types: readonly string[]): string =>
  types.length === 0 ? "Fills no break type" : `Fills ${listed(types)}`;

/** Who fills the breaks: Tinbox's planner first, then the station's ad sources by name. */
export function sourceRows(programme: Pick<Programme, "breakTypes" | "adSources">): SourceRow[] {
  const types = Object.values(programme.breakTypes).filter((type) => !type.archived);
  const namesOf = (sourceId: string | null): string[] =>
    types
      .filter((type) => type.adSourceId === sourceId)
      .map((type) => type.name)
      .toSorted((a, b) => a.localeCompare(b, "en"));
  const own = namesOf(null);
  const others = Object.entries(programme.adSources)
    .map(([id, source]): SourceRow => {
      const filled = namesOf(id);
      return {
        id,
        name: source.name,
        how: FORMATS[source.format] ?? "Another planner: its file of the day",
        types: filled,
        fills: fillsWords(filled),
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
  return [
    {
      id: null,
      name: "Tinbox planner",
      how: "Places the campaigns by their rules",
      types: own,
      fills: fillsWords(own),
    },
    ...others,
  ];
}

// ---------- The figures and what to look at ----------

export interface SetupStats {
  /** The break types in use, and the ones put away. */
  types: number;
  putAway: number;
  /** Breaks a day over the normal week, and how many that is in a week. */
  perDay: string;
  aWeek: number;
  /** How many of the clocks in use have a break. */
  clocksWith: number;
  clocks: number;
}

export function setupStats(programme: Setup): SetupStats {
  const types = Object.values(programme.breakTypes);
  const days = Array.from({ length: 7 }, () => 0);
  for (const counts of breaksAWeek(programme).values()) {
    for (const [weekday, count] of counts.entries()) days[weekday] = (days[weekday] ?? 0) + count;
  }
  const { withBreaks, without } = clockSetups(programme);
  return {
    types: types.filter((type) => !type.archived).length,
    putAway: types.filter((type) => type.archived).length,
    perDay: perDayWords(days),
    aWeek: sum(days),
    clocksWith: withBreaks.length,
    clocks: withBreaks.length + without.length,
  };
}

/**
 * What whoever sets the breaks up should know, one sentence each: a break type nothing plays in,
 * one that is put away while a clock still has it, a tune that will not play, and campaigns
 * that ask for a break Tinbox does not plan.
 */
export function setupNotes(programme: Setup, campaigns: readonly Campaign[] | null, stationId: string): string[] {
  const notes: string[] = [];
  const week = breaksAWeek(programme);
  const named = new Set(
    inUse(programme).flatMap((clock) => clockBreaks(clock, programme).map((one) => one.breakTypeId)),
  );
  const types = Object.entries(programme.breakTypes).toSorted(([, a], [, b]) => a.name.localeCompare(b.name, "en"));
  for (const [id, type] of types) {
    const aWeek = sum(week.get(id) ?? []);
    const name = `the break ${quoted(type.name)}`;
    if (type.archived) {
      if (aWeek > 0) {
        notes.push(
          `The break ${quoted(type.name)} is put away, but the week still has ${counted(aWeek, "break", "breaks")} of it: no campaign is planned there.`,
        );
      }
    } else if (!named.has(id)) {
      notes.push(`No clock has ${name}, so nothing plays in it.`);
    } else if (aWeek === 0) {
      notes.push(`The break ${quoted(type.name)} is only in clocks that no day of the week plays.`);
    }
    if (!type.archived) {
      for (const [tune, does] of [
        [type.opensWith, "opens"],
        [type.closesWith, "closes"],
      ] as const) {
        if (tune === null || tune.problem === null) continue;
        notes.push(`${quoted(tune.title)} ${does} ${name} but will not play: ${NOT_PLAYABLE[tune.problem].said}.`);
      }
    }
    if (campaigns === null || plannedHere(type)) continue;
    const asking = campaignsIn(id, type, campaigns, stationId);
    if (asking === 0) continue;
    const why =
      type.adSourceId === null ? "which is put away" : `which ${sourceName(programme, type.adSourceId)} fills`;
    notes.push(`${counted(asking, "campaign asks", "campaigns ask")} for ${name}, ${why}: Tinbox plans nothing there.`);
  }
  return notes;
}
