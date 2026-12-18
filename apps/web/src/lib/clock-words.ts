import { HOUR_MS, poolKey, retime } from "@tinbox/scheduler";
import type { HourPart } from "@tinbox/ui";
import type { ItemKind } from "../api/library.ts";
import type { OnAirContent } from "../api/on-air.ts";
import type { NotPlayable } from "../api/library.ts";
import type { BreakType, Clock, ClockElement, DayTemplate, Programme, Rules } from "../api/programme.ts";
import { lengthWords, markOf } from "./on-air-words.ts";
import { dayWords, type Check } from "./schedule-words.ts";
import { say, type Lang } from "./language.ts";
import { counted, NOT_PLAYABLE } from "./words.ts";

/**
 * A station's clocks, its week and its rules in words and numbers.
 *
 * A clock is a recipe, not a plan: its slots have no songs yet. To show where its places fall in
 * the hour, every slot is given the usual length of what it picks from, and the hour is laid out
 * by the generator's own rules (`retime`). What comes out is a sketch: a fixed start is to the
 * second, everything between is about right.
 */

/** What a clock's places point at. Of a break type a clock needs its name and its usual length only. */
export type Names = Pick<Programme, "items" | "feeds" | "categories" | "pools"> & {
  breakTypes: Readonly<Record<string, Pick<BreakType, "name" | "lengthMs" | "archived">>>;
};

// ---------- One place of a clock ----------

const PROBLEMS: Readonly<Record<NotPlayable, { badge: string; said: string }>> = NOT_PLAYABLE;

const MANY: Readonly<Record<ItemKind, { one: string; many: string }>> = {
  song: { one: "song", many: "songs" },
  jingle: { one: "jingle", many: "jingles" },
  spot: { one: "spot", many: "spots" },
  promo: { one: "promo", many: "promos" },
  other: { one: "item", many: "items" },
};

const quoted = (title: string): string => `“${title}”`;

/** What a place sounds like: its item's kind, what most of its pool is, its feed's kind, or ads for a break. */
function contentOf(element: ClockElement, names: Names): OnAirContent | null {
  if (element.kind === "break") return "spot";
  if (element.kind === "bulletin") return names.feeds[element.feedId]?.kind ?? null;
  if (element.kind === "item") return names.items[element.itemId]?.kind ?? null;
  // A slot nothing can be picked for is still a music slot to whoever made the clock.
  return names.pools[poolKey(element.categoryIds)]?.kind ?? "song";
}

/** The names of a slot's categories, as one line: "Hits", "Hits or Gold", "Hits, Gold or Recurrent". */
function categoriesWords(categoryIds: readonly string[], names: Names, lang: Lang = "en"): string {
  // By name: the order the ids come in says nothing.
  const known = categoryIds
    .map(
      (id) =>
        names.categories[id]?.name ??
        say(lang, { en: "a category that is gone", nl: "een categorie die er niet meer is" }),
    )
    .toSorted((a, b) => a.localeCompare(b, "en"));
  const last = known.at(-1);
  if (last === undefined) return say(lang, { en: "no category", nl: "geen categorie" });
  const or = say(lang, { en: "or", nl: "of" });
  return known.length === 1 ? last : `${known.slice(0, -1).join(", ")} ${or} ${last}`;
}

/** What a place plays, as the title of its row. */
function titleOf(element: ClockElement, names: Names): string {
  if (element.kind === "category") return `Pick from ${categoriesWords(element.categoryIds, names)}`;
  if (element.kind === "item") return names.items[element.itemId]?.title ?? "An item that is no longer in the library";
  if (element.kind === "bulletin") return names.feeds[element.feedId]?.name ?? "A feed that is gone";
  return names.breakTypes[element.breakTypeId]?.name ?? "A break that is gone";
}

/** A place inside a sentence. */
export function saidOf(element: ClockElement, names: Names, lang: Lang = "en"): string {
  if (element.kind === "category") {
    const from = categoriesWords(element.categoryIds, names, lang);
    return say(lang, { en: `the pick from ${from}`, nl: `de keuze uit ${from}` });
  }
  if (element.kind === "item") {
    const title = names.items[element.itemId]?.title;
    return title === undefined
      ? say(lang, { en: "an item that is gone", nl: "een item dat er niet meer is" })
      : quoted(title);
  }
  if (element.kind === "bulletin") {
    const name = names.feeds[element.feedId]?.name;
    return name === undefined ? say(lang, { en: "a bulletin", nl: "een bulletin" }) : quoted(name);
  }
  const name = names.breakTypes[element.breakTypeId]?.name;
  return name === undefined
    ? say(lang, { en: "an ad break", nl: "een reclameblok" })
    : say(lang, { en: `the ad break ${quoted(name)}`, nl: `het reclameblok ${quoted(name)}` });
}

/** The line under the title: who performs it, how much there is to pick from, what kind of thing it is. */
function detailOf(element: ClockElement, names: Names): string | null {
  if (element.kind === "category") {
    const pool = names.pools[poolKey(element.categoryIds)];
    if (pool === undefined || pool.items === 0) return "Nothing to pick from";
    const words = MANY[pool.kind ?? "other"];
    return `${counted(pool.items, words.one, words.many)} to pick from`;
  }
  if (element.kind === "item") {
    const artists = names.items[element.itemId]?.artists ?? [];
    return artists.length === 0 ? null : artists.join(", ");
  }
  if (element.kind === "bulletin") return "The newest bulletin, with its jingles";
  return "Ad break, as long as it usually is";
}

/** Why an item the clock names cannot go on air; null for one that can, and for what is no item. */
function problemOf(element: ClockElement, names: Names): NotPlayable | null {
  if (element.kind !== "item") return null;
  const item = names.items[element.itemId];
  return item === undefined ? "unknown_item" : item.problem;
}

/**
 * How long a place takes in the sketch: the length of what it names, or the usual length of what
 * it picks from. Null when nothing says, and for an item that cannot play: such a place stands
 * aside, as it does when an hour is generated.
 */
function lengthOf(element: ClockElement, names: Names): number | null {
  if (element.kind === "category") return names.pools[poolKey(element.categoryIds)]?.typicalMs ?? null;
  if (element.kind === "item")
    return problemOf(element, names) === null ? (names.items[element.itemId]?.lengthMs ?? null) : null;
  const length =
    element.kind === "bulletin"
      ? names.feeds[element.feedId]?.lengthMs
      : names.breakTypes[element.breakTypeId]?.lengthMs;
  return length === undefined || length <= 0 ? null : length;
}

/** A place in the hour, as minutes and seconds past it: "30:00". */
export const pastTheHour = (offsetMs: number): string => {
  const seconds = Math.max(0, Math.round(offsetMs / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

export interface ClockRow {
  /** Its place in the clock, counted from 1. */
  place: number;
  content: OnAirContent | null;
  title: string;
  detail: string | null;
  /** How long it is; for a slot, how long what it picks usually is. Null when nothing says. */
  lengthMs: number | null;
  /** The length is a usual one, not a known one. */
  usual: boolean;
  /** Where it starts in the sketch; null for a place in reserve and for one with nothing to play. */
  offsetMs: number | null;
  /** The start is set to the second by the clock itself. */
  exact: boolean;
  /** How much of it goes on air before a fixed start takes over; null without a start. */
  airMs: number | null;
  /** It plays only when the hour runs short. */
  reserve: boolean;
  /** It has nothing to play as things are. */
  idle: boolean;
  checks: Check[];
}

/** Less than this is not worth a word. */
const SECOND_MS = 1000;

/** The places of a clock as the rows of its table, laid out in the hour. */
export function clockRows(clock: Pick<Clock, "elements">, names: Names): ClockRow[] {
  const lengths = clock.elements.map((element) => lengthOf(element, names));
  // An hour of this clock alone: nothing runs in, and what runs past the hour is told, not cut.
  const { offsets } = retime(
    clock.elements.map((element, index) => ({ start: element.start, durationMs: lengths[index] ?? 0 })),
    0,
    "overrun",
  );
  const starts = offsets.flatMap((offset) => (offset === null ? [] : [offset]));
  return clock.elements.map((element, index): ClockRow => {
    const lengthMs = lengths[index] ?? null;
    const offsetMs = offsets[index] ?? null;
    const idle = lengthMs === null;
    const reserve = !idle && offsetMs === null;
    // The start after this one: only a fixed start lies before the end of what plays.
    const next = offsetMs === null ? undefined : starts.find((start) => start > offsetMs);
    const airMs = offsetMs === null || lengthMs === null ? null : Math.min(lengthMs, (next ?? Infinity) - offsetMs);

    const checks: Check[] = [];
    const problem = problemOf(element, names);
    if (problem !== null) checks.push({ word: PROBLEMS[problem].badge, tone: "warning" });
    else if (element.kind === "category" && idle) checks.push({ word: "Nothing to pick", tone: "warning" });
    else if (idle) checks.push({ word: "No length", tone: "warning" });
    if (element.start.kind === "fixed")
      checks.push({ word: `Fixed at ${pastTheHour(element.start.offsetMs)}`, tone: "neutral" });
    if (element.start.kind === "soft")
      checks.push({ word: `Soft at ${pastTheHour(element.start.offsetMs)}`, tone: "neutral" });
    if (reserve) checks.push({ word: "Reserve", tone: "neutral" });
    // A slot's pick is chosen to fit before a fixed start; what the clock names is cut as it is.
    if (element.kind !== "category" && airMs !== null && lengthMs !== null && lengthMs - airMs >= SECOND_MS) {
      checks.push({ word: `Cut by ${lengthWords(lengthMs - airMs)}`, tone: "neutral" });
    }
    const archived =
      (element.kind === "bulletin" && names.feeds[element.feedId]?.archived === true) ||
      (element.kind === "break" && names.breakTypes[element.breakTypeId]?.archived === true);
    if (archived) checks.push({ word: "Put away", tone: "neutral" });

    return {
      place: index + 1,
      content: contentOf(element, names),
      title: titleOf(element, names),
      detail: detailOf(element, names),
      lengthMs,
      usual: element.kind === "category",
      offsetMs,
      exact: element.start.kind === "fixed" && offsetMs !== null,
      airMs,
      reserve,
      idle,
      checks,
    };
  });
}

/** A length as its row says it: "3:45" for what is known, "~3:45" for a usual one. */
export const rowLengthWords = (row: Pick<ClockRow, "lengthMs" | "usual">): string | null =>
  row.lengthMs === null ? null : `${row.usual ? "~" : ""}${lengthWords(row.lengthMs)}`;

/** The clock as a strip: every place that goes on air, where it lies in the hour. */
export function clockParts(rows: readonly ClockRow[]): HourPart[] {
  return rows.flatMap((row) =>
    row.offsetMs === null || row.airMs === null
      ? []
      : [{ from: row.offsetMs / HOUR_MS, to: (row.offsetMs + row.airMs) / HOUR_MS, type: markOf(row.content) }],
  );
}

// ---------- A clock as a whole ----------

export interface ClockStats {
  /** How much of the hour the places that air take, and what stays open. */
  filledMs: number;
  openMs: number;
  music: { ms: number; count: number };
  breaks: { ms: number; count: number };
  bulletins: { ms: number; count: number };
  /** Places that go on air, and places that wait for an hour that runs short. */
  airing: number;
  reserve: number;
}

/**
 * The figures of a clock's sketch. An hour is an hour: what the last place has left when the
 * hour ends is not counted, whether the next hour then cuts it or waits for it.
 */
export function clockStats(rows: readonly ClockRow[], clock: Pick<Clock, "elements">): ClockStats {
  const stats: ClockStats = {
    filledMs: 0,
    openMs: 0,
    music: { ms: 0, count: 0 },
    breaks: { ms: 0, count: 0 },
    bulletins: { ms: 0, count: 0 },
    airing: 0,
    reserve: rows.filter((row) => row.reserve).length,
  };
  for (const [index, row] of rows.entries()) {
    if (row.offsetMs === null || row.airMs === null) continue;
    stats.airing += 1;
    const inHour = Math.max(0, Math.min(HOUR_MS, row.offsetMs + row.airMs) - Math.min(HOUR_MS, row.offsetMs));
    stats.filledMs += inHour;
    const kind = clock.elements[index]?.kind;
    const group =
      kind === "break"
        ? stats.breaks
        : kind === "bulletin"
          ? stats.bulletins
          : row.content === "song"
            ? stats.music
            : null;
    if (group === null) continue;
    group.ms += inHour;
    group.count += 1;
  }
  stats.filledMs = Math.min(HOUR_MS, stats.filledMs);
  stats.openMs = HOUR_MS - stats.filledMs;
  return stats;
}

/** How the sketch stands to the hour, under the time it fills. */
export const fillsWords = (stats: Pick<ClockStats, "openMs">): string =>
  stats.openMs >= SECOND_MS ? `about ${lengthWords(stats.openMs)} open` : "the whole hour";

/** A hole shorter than this is the difference between a usual song and a real one. */
const WORTH_A_LOOK_MS = 30 * SECOND_MS;

const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * What whoever keeps the clock should know, one sentence each: a place with nothing to play, and
 * time that nothing is listed for. A sketch counts with usual lengths, so only a hole of half a
 * minute or more is said.
 */
export function clockNotes(clock: Pick<Clock, "elements">, rows: readonly ClockRow[], names: Names): string[] {
  if (clock.elements.length === 0) return ["This clock has no places yet, so an hour with it stays empty."];
  const notes: string[] = [];
  for (const [index, element] of clock.elements.entries()) {
    const row = rows[index];
    if (row === undefined || !row.idle) continue;
    const problem = problemOf(element, names);
    if (problem !== null) {
      notes.push(sentence(`${saidOf(element, names)} at place ${row.place} will not play: ${PROBLEMS[problem].said}.`));
    } else if (element.kind === "category") {
      notes.push(
        `Place ${row.place} picks from ${categoriesWords(element.categoryIds, names)}, where nothing can be planned: no item there has audio that plays.`,
      );
    } else {
      notes.push(
        sentence(`${saidOf(element, names)} at place ${row.place} has no length, so it takes no time in the hour.`),
      );
    }
  }
  let plannedTo = 0;
  for (const [index, row] of rows.entries()) {
    if (row.offsetMs === null || row.airMs === null) continue;
    const element = clock.elements[index];
    if (element !== undefined && row.exact && row.offsetMs - plannedTo >= WORTH_A_LOOK_MS) {
      notes.push(
        `About ${lengthWords(row.offsetMs - plannedTo)} is open before ${saidOf(element, names)} at ${pastTheHour(row.offsetMs)}: nothing is listed to play there.`,
      );
    }
    plannedTo = Math.max(plannedTo, row.offsetMs + row.airMs);
  }
  if (HOUR_MS - plannedTo >= WORTH_A_LOOK_MS) {
    notes.push(
      plannedTo === 0
        ? "Nothing in this clock goes on air as things are."
        : `The places end about ${lengthWords(HOUR_MS - plannedTo)} before the hour does, at ${pastTheHour(plannedTo)}.`,
    );
  }
  return notes;
}

/** Which clock shows: the one asked for, else the first that is in use, else the first there is. */
export function chosenClock(clocks: readonly Clock[], asked: string | undefined): Clock | null {
  return clocks.find((clock) => clock.id === asked) ?? clocks.find((clock) => !clock.archived) ?? clocks[0] ?? null;
}

// ---------- The week ----------

export const WEEKDAYS = [
  { name: "Monday", short: "Mon" },
  { name: "Tuesday", short: "Tue" },
  { name: "Wednesday", short: "Wed" },
  { name: "Thursday", short: "Thu" },
  { name: "Friday", short: "Fri" },
  { name: "Saturday", short: "Sat" },
  { name: "Sunday", short: "Sun" },
] as const;

type Week = Pick<Programme, "dayTemplates" | "week">;

/** How many hours of the normal week play this clock. */
export function hoursAWeek(clockId: string, programme: Week): number {
  const templates = new Map(programme.dayTemplates.map((template) => [template.id, template]));
  let hours = 0;
  for (const templateId of programme.week) {
    const template = templateId === null ? undefined : templates.get(templateId);
    hours += template?.hours.filter((id) => id === clockId).length ?? 0;
  }
  return hours;
}

/** Where a clock plays, in a few words. */
export function playsWords(clockId: string, programme: Week, lang: Lang = "en"): string {
  const hours = hoursAWeek(clockId, programme);
  if (hours > 0) {
    return say(lang, {
      en: `${counted(hours, "hour", "hours")} a week`,
      nl: `${counted(hours, "uur", "uren")} per week`,
    });
  }
  const inADay = programme.dayTemplates.some((template) => template.hours.includes(clockId));
  return inADay
    ? say(lang, { en: "Not in the week", nl: "Niet in de week" })
    : say(lang, { en: "In no day", nl: "In geen enkele dag" });
}

export interface Run {
  /** The hours it covers, from the first up to and not including the last: 6 and 9 for 06:00 to 09:00. */
  from: number;
  to: number;
  clockId: string | null;
}

/** A day's hours as stretches of one clock: the same clock in hours that follow each other is one run. */
export function runsOf(hours: readonly (string | null)[]): Run[] {
  const runs: Run[] = [];
  for (const [hour, clockId] of hours.entries()) {
    const last = runs.at(-1);
    if (last !== undefined && last.clockId === clockId) last.to = hour + 1;
    else runs.push({ from: hour, to: hour + 1, clockId });
  }
  return runs;
}

const two = (hour: number): string => String(hour).padStart(2, "0");

/** The hours of a run: "06 to 09", "14" for a single hour. */
export const runWords = (run: Pick<Run, "from" | "to">): string =>
  run.to - run.from === 1 ? two(run.from) : `${two(run.from)} to ${two(run.to)}`;

export interface WeekDay {
  name: string;
  short: string;
  /** The day template of this weekday; null when none is set or the one set is gone. */
  template: DayTemplate | null;
  runs: Run[];
}

/** Monday to Sunday, each with its day template and that day's runs. */
export function weekDays(programme: Week): WeekDay[] {
  const templates = new Map(programme.dayTemplates.map((template) => [template.id, template]));
  return WEEKDAYS.map((weekday, index) => {
    const templateId = programme.week[index] ?? null;
    const template = templateId === null ? null : (templates.get(templateId) ?? null);
    return { ...weekday, template, runs: template === null ? [] : runsOf(template.hours) };
  });
}

export interface WeekCell {
  /** 0 is Monday. */
  weekday: number;
  /** What plays; null for a weekday without a day template. */
  run: Run | null;
  /** How many hours high the cell is. */
  hours: number;
}

/** The week as a timetable: for each hour of the day, the runs that start in it, by weekday (0 is Monday). */
export function weekTable(days: readonly WeekDay[]): { hour: number; cells: WeekCell[] }[] {
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    cells: days.flatMap((day, weekday): WeekCell[] => {
      // A weekday without a template is one empty cell over the whole day.
      if (day.template === null) return hour === 0 ? [{ weekday, run: null, hours: 24 }] : [];
      const run = day.runs.find((one) => one.from === hour);
      return run === undefined ? [] : [{ weekday, run, hours: run.to - run.from }];
    }),
  }));
}

/** A list of weekdays as people say it: "Monday to Friday", "Saturday and Sunday", "Monday, Wednesday and Friday". */
export function weekdaysWords(weekdays: readonly number[]): string {
  const sorted = [...new Set(weekdays)].filter((day) => day >= 0 && day < 7).toSorted((a, b) => a - b);
  const names = sorted.map((day) => WEEKDAYS[day]?.name ?? "");
  const first = names[0];
  const last = names.at(-1);
  if (first === undefined || last === undefined) return "";
  if (sorted.length === 7) return "Every day";
  if (sorted.length === 1) return first;
  const inARow = sorted.every((day, index) => index === 0 || day === (sorted[index - 1] ?? 0) + 1);
  if (inARow && sorted.length > 2) return `${first} to ${last}`;
  return `${names.slice(0, -1).join(", ")} and ${last}`;
}

/** When a day template plays: its weekdays, its special days, or that nothing uses it. */
export function templateUseWords(templateId: string, programme: Pick<Programme, "week" | "specialDays">): string {
  const weekdays = programme.week.flatMap((id, index) => (id === templateId ? [index] : []));
  const special = programme.specialDays.filter((day) => day.templateId === templateId).length;
  const words = [
    ...(weekdays.length > 0 ? [weekdaysWords(weekdays)] : []),
    ...(special > 0 ? [counted(special, "special day", "special days")] : []),
  ];
  return words.length === 0 ? "Not in use" : words.join(", and ");
}

/** A day template's hours in one line: "Night 00 to 06 · Daytime 06 to 24". */
export function templateWords(
  template: Pick<DayTemplate, "hours">,
  clocks: readonly Pick<Clock, "id" | "name">[],
): string {
  const names = new Map(clocks.map((clock) => [clock.id, clock.name]));
  return runsOf(template.hours)
    .map(
      (run) =>
        `${run.clockId === null ? "No clock" : (names.get(run.clockId) ?? "A clock that is gone")} ${runWords(run)}`,
    )
    .join(" · ");
}

/** The special days to come, each with its day in words and the template it plays. */
export function specialDayRows(
  programme: Pick<Programme, "specialDays" | "dayTemplates">,
): { day: string; words: string; template: string }[] {
  const names = new Map(programme.dayTemplates.map((template) => [template.id, template.name]));
  return programme.specialDays.map((special) => ({
    day: special.day,
    words: dayWords(special.day),
    template: names.get(special.templateId) ?? "A day that is gone",
  }));
}

/** Hours of the normal week that no clock is set for: nothing is planned in them. */
export function hoursWithoutClock(programme: Week): number {
  return weekDays(programme).reduce(
    (sum, day) => sum + (day.template === null ? 24 : day.template.hours.filter((id) => id === null).length),
    0,
  );
}

// ---------- The rules ----------

/** A separation as people say it: "90 minutes", "2 hours". */
export function minutesWords(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) return counted(minutes / 60, "hour", "hours");
  return counted(minutes, "minute", "minutes");
}

export interface RuleRow {
  name: string;
  /** What is set, in a word or two. */
  value: string;
  /** Whether the rule is in force. */
  on: boolean;
  /** What that means for what plays. */
  means: string;
}

/** The rules of a station's rotation, each with what is set and what it does. */
export function ruleRows(rules: Rules): RuleRow[] {
  const artist = rules.artistSeparationMin;
  const title = rules.titleSeparationMin;
  const spread = rules.rotationSpreadPct;
  return [
    {
      name: "Same artist",
      value: artist > 0 ? `${minutesWords(artist)} apart` : "Off",
      on: artist > 0,
      means:
        artist > 0
          ? `Two songs that share an artist start at least ${minutesWords(artist)} apart.`
          : "Songs of the same artist may follow each other.",
    },
    {
      name: "Same title",
      value: title > 0 ? `${minutesWords(title)} apart` : "Off",
      on: title > 0,
      means:
        title > 0
          ? `Two songs with the same title, such as a cover and its original, start at least ${minutesWords(title)} apart.`
          : "Two versions of the same song may follow each other.",
    },
    {
      name: "Day parts",
      value: rules.enforceDayParts ? "Kept" : "Not looked at",
      on: rules.enforceDayParts,
      means: rules.enforceDayParts
        ? "A song with a day part plays only in the hours that day part allows."
        : "A song plays at any hour, whatever its day part says.",
    },
    {
      name: "Rotation",
      value: spread > 0 ? `Among the first ${spread} %` : "Longest rested first",
      on: true,
      means:
        spread > 0
          ? `A slot plays one of the ${spread} % of its songs that have rested longest, picked by chance, so a round does not come back in the same order.`
          : "A slot plays the song of its categories that has rested longest, so every song comes round before any repeats.",
    },
  ];
}

/** What the generator always does, whatever is set: said on the Rules page so nobody looks for a switch. */
export const ALWAYS = [
  "A song does not play twice in one hour while another can be picked.",
  "The last song before a fixed start is picked to fit the time that is left.",
  "When no song meets every rule, the one that breaks the mildest rule plays, and the Schedule says which: the same title first, then the same artist, then a day part, and a second play in the hour last.",
  "Only what goes on air counts as a play: a song in reserve keeps its turn.",
] as const;
