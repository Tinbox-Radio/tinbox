import type { HourPart } from "@tinbox/ui";
import type { Campaign } from "../api/ads.ts";
import type { BreakTune, BreakType, Clock, ClockElement, Programme } from "../api/programme.ts";
import { campaignsAt, isOver, rulesAt } from "./campaign-words.ts";
import { clockParts, clockRows, hoursAWeek, pastTheHour, playsWords, saidOf, type ClockRow } from "./clock-words.ts";
import { lengthWords } from "./on-air-words.ts";
import type { Check } from "./schedule-words.ts";
import { listed, say, type Lang } from "./language.ts";
import { counted, notPlayableWords } from "./words.ts";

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
function whenWords(
  element: ClockElement,
  row: ClockRow,
  before: ClockElement | undefined,
  names: Setup,
  lang: Lang,
): string {
  if (row.reserve) {
    return say(lang, {
      en: "In reserve: it plays only when the hour runs short",
      nl: "In reserve: het speelt alleen als het uur te kort is",
    });
  }
  if (element.start.kind === "fixed") {
    const at = pastTheHour(element.start.offsetMs);
    return say(lang, { en: `Fixed at ${at}`, nl: `Vast om ${at}` });
  }
  if (element.start.kind === "soft") {
    const at = pastTheHour(element.start.offsetMs);
    return say(lang, {
      en: `Soft at ${at}: once what is on air then has ended`,
      nl: `Zacht om ${at}: zodra wat dan op antenne is, gedaan is`,
    });
  }
  if (before === undefined) return say(lang, { en: "At the top of the hour", nl: "Bij het begin van het uur" });
  // A slot has no name of its own: its place in the clock says which one is meant.
  const what =
    before.kind === "category"
      ? say(lang, { en: `the pick at place ${row.place - 1}`, nl: `de keuze op plaats ${row.place - 1}` })
      : saidOf(before, names, lang);
  return say(lang, { en: `After ${what}`, nl: `Na ${what}` });
}

/** The breaks of a clock, in its order, each with when it starts. */
export function clockBreaks(clock: Pick<Clock, "elements">, names: Setup, lang: Lang = "en"): ClockBreak[] {
  const rows = clockRows(clock, names);
  return clock.elements.flatMap((element, index): ClockBreak[] => {
    const row = rows[index];
    if (element.kind !== "break" || row === undefined) return [];
    return [
      {
        place: row.place,
        breakTypeId: element.breakTypeId,
        name:
          names.breakTypes[element.breakTypeId]?.name ??
          say(lang, { en: "An ad break that is gone", nl: "Een reclameblok dat er niet meer is" }),
        offsetMs: row.offsetMs,
        reserve: row.reserve,
        when: whenWords(element, row, clock.elements[index - 1], names, lang),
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
export function perDayWords(days: readonly number[], lang: Lang): string {
  const least = Math.min(...days);
  const most = Math.max(...days);
  if (days.length === 0 || most === 0) return say(lang, { en: "None", nl: "Geen" });
  return least === most ? String(most) : say(lang, { en: `${least} to ${most}`, nl: `${least} tot ${most}` });
}

// ---------- The break types ----------

const PLACES: Readonly<Record<string, { en: string; nl: string }>> = {
  first: { en: "First", nl: "Eerste" },
  second: { en: "Second", nl: "Tweede" },
  last: { en: "Last", nl: "Laatste" },
};

/** What a campaign's airing plan may ask for in a break of this type: any place, and the places it names. */
export const placesWords = (type: Pick<BreakType, "positions">, lang: Lang): string[] => [
  ...new Set([
    say(lang, { en: "Any", nl: "Om het even" }),
    ...type.positions.map((position) =>
      say(lang, PLACES[position] ?? { en: "Another place", nl: "Een andere plaats" }),
    ),
  ]),
];

export interface TuneWords {
  title: string;
  length: string;
  /** Why it will not play, as a badge; null when it will. */
  problem: string | null;
}

const tuneWords = (tune: BreakTune | null, lang: Lang): TuneWords | null =>
  tune === null
    ? null
    : {
        title: tune.title,
        length: lengthWords(tune.lengthMs),
        problem: tune.problem === null ? null : notPlayableWords(tune.problem, lang).badge,
      };

/** Tinbox plans campaigns into a break type that no other planner fills and that is not archived. */
const plannedHere = (type: Pick<BreakType, "adSourceId" | "archived">): boolean =>
  type.adSourceId === null && !type.archived;

/**
 * The campaigns that may play in a break type at this station: the ones still to play with a
 * airing plan here that names the type, or that takes any ad break where Tinbox plans this type.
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

/** The clocks that count: the ones not archived, and the ones the week still plays. */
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

const sourceName = (programme: Pick<Programme, "adSources">, sourceId: string, lang: Lang): string =>
  programme.adSources[sourceId]?.name ?? say(lang, { en: "a source that is gone", nl: "een bron die er niet meer is" });

/** The station's break types as the rows of their table: the ones in use by name, then the archived ones. */
export function typeRows(
  programme: Setup,
  campaigns: readonly Campaign[] | null,
  stationId: string,
  lang: Lang,
): TypeRow[] {
  const week = breaksAWeek(programme);
  const named = new Set(
    inUse(programme).flatMap((clock) => clockBreaks(clock, programme).map((one) => one.breakTypeId)),
  );
  return Object.entries(programme.breakTypes)
    .map(([id, type]): TypeRow => {
      const days = week.get(id) ?? [];
      const checks: Check[] = [];
      if (type.archived) checks.push({ word: say(lang, { en: "Archived", nl: "Gearchiveerd" }), tone: "neutral" });
      else if (!named.has(id))
        checks.push({ word: say(lang, { en: "In no clock", nl: "In geen klok" }), tone: "warning" });
      const source = type.adSourceId === null ? null : sourceName(programme, type.adSourceId, lang);
      return {
        id,
        name: type.name,
        archived: type.archived,
        detail: source === null ? null : say(lang, { en: `Filled by ${source}`, nl: `Gevuld door ${source}` }),
        mostSpots: type.maxSpots === null ? null : String(type.maxSpots),
        mostTime: type.maxMs === null ? null : lengthWords(type.maxMs),
        usual: lengthWords(type.lengthMs),
        opens: tuneWords(type.opensWith, lang),
        closes: tuneWords(type.closesWith, lang),
        places: placesWords(type, lang),
        perDay: perDayWords(days, lang),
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
  /** "2 ad breaks an hour", without the ones in reserve. */
  words: string;
  breaks: ClockBreak[];
  /** The clock's hour as a strip. */
  parts: HourPart[];
}

/** The clocks in use that have a break, each with where its breaks lie; and the names of the ones without. */
export function clockSetups(programme: Setup, lang: Lang): { withBreaks: ClockSetup[]; without: string[] } {
  const withBreaks: ClockSetup[] = [];
  const without: string[] = [];
  for (const clock of inUse(programme)) {
    const breaks = clockBreaks(clock, programme, lang);
    if (breaks.length === 0) {
      without.push(clock.name);
      continue;
    }
    const airing = breaks.filter((one) => !one.reserve).length;
    withBreaks.push({
      id: clock.id,
      name: clock.name,
      archived: clock.archived,
      plays: playsWords(clock.id, programme, lang),
      words: say(lang, {
        en: `${counted(airing, "ad break", "ad breaks")} an hour`,
        nl: `${counted(airing, "reclameblok", "reclameblokken")} per uur`,
      }),
      breaks,
      parts: clockParts(clockRows(clock, programme)),
    });
  }
  return { withBreaks, without };
}

/** The clocks without a break, in a sentence; null when every clock in use has one. */
export function withoutWords(names: readonly string[], lang: Lang): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) {
    const name = names[0] ?? "";
    return say(lang, {
      en: `The clock ${name} has no ad break: its hours play without ads.`,
      nl: `De klok ${name} heeft geen reclameblok: haar uren spelen zonder reclame.`,
    });
  }
  const all = listed(lang, names);
  return say(lang, {
    en: `${names.length} clocks have no ad break, so their hours play without ads: ${all}.`,
    nl: `${names.length} klokken hebben geen reclameblok, dus hun uren spelen zonder reclame: ${all}.`,
  });
}

// ---------- Where spots come from ----------

const FORMATS: Readonly<Record<string, { en: string; nl: string }>> = {
  onair_spots: {
    en: "Another planner: its file of the day, as OnAir Spots writes it",
    nl: "Een andere planner: zijn bestand van de dag, zoals OnAir Spots het schrijft",
  },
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

const fillsWords = (types: readonly string[], lang: Lang): string =>
  types.length === 0
    ? say(lang, { en: "Fills no break type", nl: "Vult geen bloktype" })
    : say(lang, { en: `Fills ${listed(lang, types)}`, nl: `Vult ${listed(lang, types)}` });

/** Who fills the ad breaks: Tinbox's planner first, then the station's ad sources by name. */
export function sourceRows(programme: Pick<Programme, "breakTypes" | "adSources">, lang: Lang): SourceRow[] {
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
        how: say(
          lang,
          FORMATS[source.format] ?? {
            en: "Another planner: its file of the day",
            nl: "Een andere planner: zijn bestand van de dag",
          },
        ),
        types: filled,
        fills: fillsWords(filled, lang),
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
  return [
    {
      id: null,
      name: say(lang, { en: "Tinbox planner", nl: "Tinbox-planner" }),
      how: say(lang, {
        en: "Places the campaigns by their airing plans",
        nl: "Plaatst de campagnes volgens hun uitzendplannen",
      }),
      types: own,
      fills: fillsWords(own, lang),
    },
    ...others,
  ];
}

// ---------- The figures and what to look at ----------

export interface SetupStats {
  /** The break types in use, and the archived ones. */
  types: number;
  putAway: number;
  /** Breaks a day over the normal week, and how many that is in a week. */
  perDay: string;
  aWeek: number;
  /** How many of the clocks in use have a break. */
  clocksWith: number;
  clocks: number;
}

export function setupStats(programme: Setup, lang: Lang): SetupStats {
  const types = Object.values(programme.breakTypes);
  const days = Array.from({ length: 7 }, () => 0);
  for (const counts of breaksAWeek(programme).values()) {
    for (const [weekday, count] of counts.entries()) days[weekday] = (days[weekday] ?? 0) + count;
  }
  const { withBreaks, without } = clockSetups(programme, lang);
  return {
    types: types.filter((type) => !type.archived).length,
    putAway: types.filter((type) => type.archived).length,
    perDay: perDayWords(days, lang),
    aWeek: sum(days),
    clocksWith: withBreaks.length,
    clocks: withBreaks.length + without.length,
  };
}

/**
 * What whoever sets the breaks up should know, one sentence each: a break type nothing plays in,
 * one that is archived while a clock still has it, a tune that will not play, and campaigns
 * that ask for an ad break Tinbox does not plan.
 */
export function setupNotes(
  programme: Setup,
  campaigns: readonly Campaign[] | null,
  stationId: string,
  lang: Lang,
): string[] {
  const notes: string[] = [];
  const week = breaksAWeek(programme);
  const named = new Set(
    inUse(programme).flatMap((clock) => clockBreaks(clock, programme).map((one) => one.breakTypeId)),
  );
  const types = Object.entries(programme.breakTypes).toSorted(([, a], [, b]) => a.name.localeCompare(b.name, "en"));
  for (const [id, type] of types) {
    const aWeek = sum(week.get(id) ?? []);
    const q = quoted(type.name);
    if (type.archived) {
      if (aWeek > 0) {
        notes.push(
          say(lang, {
            en: `The break type ${q} is archived, but the week still has ${counted(aWeek, "ad break", "ad breaks")} of it: no campaign is planned there.`,
            nl: `Het bloktype ${q} is gearchiveerd, maar de week heeft er nog ${counted(aWeek, "reclameblok", "reclameblokken")} van: daar wordt geen campagne ingepland.`,
          }),
        );
      }
    } else if (!named.has(id)) {
      notes.push(
        say(lang, {
          en: `No clock has the break type ${q}, so nothing plays in it.`,
          nl: `Geen klok heeft het bloktype ${q}, dus er speelt niets in.`,
        }),
      );
    } else if (aWeek === 0) {
      notes.push(
        say(lang, {
          en: `The break type ${q} is only in clocks that no day of the week plays.`,
          nl: `Het bloktype ${q} zit alleen in klokken die geen enkele dag van de week speelt.`,
        }),
      );
    }
    if (!type.archived) {
      for (const [tune, opens] of [
        [type.opensWith, true],
        [type.closesWith, false],
      ] as const) {
        if (tune === null || tune.problem === null) continue;
        const why = notPlayableWords(tune.problem, lang).said;
        const t = quoted(tune.title);
        notes.push(
          opens
            ? say(lang, {
                en: `${t} opens the break type ${q} but will not play: ${why}.`,
                nl: `${t} opent het bloktype ${q} maar speelt niet: ${why}.`,
              })
            : say(lang, {
                en: `${t} closes the break type ${q} but will not play: ${why}.`,
                nl: `${t} sluit het bloktype ${q} af maar speelt niet: ${why}.`,
              }),
        );
      }
    }
    if (campaigns === null || plannedHere(type)) continue;
    const asking = campaignsIn(id, type, campaigns, stationId);
    if (asking === 0) continue;
    const source = type.adSourceId === null ? null : sourceName(programme, type.adSourceId, lang);
    const why =
      source === null
        ? say(lang, { en: "which is archived", nl: "dat gearchiveerd is" })
        : say(lang, { en: `which ${source} fills`, nl: `dat ${source} vult` });
    notes.push(
      say(lang, {
        en: `${counted(asking, "campaign asks", "campaigns ask")} for the break type ${q}, ${why}: Tinbox plans nothing there.`,
        nl: `${counted(asking, "campagne vraagt", "campagnes vragen")} om het bloktype ${q}, ${why}: Tinbox plant daar niets.`,
      }),
    );
  }
  return notes;
}
