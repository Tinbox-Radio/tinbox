import { HOUR_MS, poolKey, retime } from "@tinbox/scheduler";
import type { HourPart } from "@tinbox/ui";
import type { ItemKind } from "../api/library.ts";
import type { OnAirContent } from "../api/on-air.ts";
import type { NotPlayable } from "../api/library.ts";
import type { BreakType, Clock, ClockElement, DayTemplate, Programme, Rules } from "../api/programme.ts";
import { lengthWords, markOf } from "./on-air-words.ts";
import { dayWords, type Check } from "./schedule-words.ts";
import { listed, say, type Lang, type Said } from "./language.ts";
import { counted, notPlayableWords } from "./words.ts";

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

const MANY: Readonly<Record<ItemKind, { one: Said; many: Said }>> = {
  song: { one: { en: "song", nl: "nummer" }, many: { en: "songs", nl: "nummers" } },
  jingle: { one: { en: "jingle", nl: "jingle" }, many: { en: "jingles", nl: "jingles" } },
  spot: { one: { en: "spot", nl: "spot" }, many: { en: "spots", nl: "spots" } },
  promo: { one: { en: "promo", nl: "promo" }, many: { en: "promos", nl: "promo's" } },
  other: { one: { en: "item", nl: "item" }, many: { en: "items", nl: "items" } },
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
function titleOf(element: ClockElement, names: Names, lang: Lang): string {
  if (element.kind === "category") {
    const from = categoriesWords(element.categoryIds, names, lang);
    return say(lang, { en: `Pick from ${from}`, nl: `Kies uit ${from}` });
  }
  if (element.kind === "item")
    return (
      names.items[element.itemId]?.title ??
      say(lang, {
        en: "An item that is no longer in the library",
        nl: "Een item dat niet meer in de bibliotheek staat",
      })
    );
  if (element.kind === "bulletin")
    return (
      names.feeds[element.feedId]?.name ??
      say(lang, { en: "A feed that is gone", nl: "Een rubriek die er niet meer is" })
    );
  return (
    names.breakTypes[element.breakTypeId]?.name ??
    say(lang, { en: "A break type that is gone", nl: "Een bloktype dat er niet meer is" })
  );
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
function detailOf(element: ClockElement, names: Names, lang: Lang): string | null {
  if (element.kind === "category") {
    const pool = names.pools[poolKey(element.categoryIds)];
    if (pool === undefined || pool.items === 0)
      return say(lang, { en: "Nothing to pick from", nl: "Niets om uit te kiezen" });
    const words = MANY[pool.kind ?? "other"];
    const count = counted(pool.items, say(lang, words.one), say(lang, words.many));
    return say(lang, { en: `${count} to pick from`, nl: `${count} om uit te kiezen` });
  }
  if (element.kind === "item") {
    const artists = names.items[element.itemId]?.artists ?? [];
    return artists.length === 0 ? null : artists.join(", ");
  }
  if (element.kind === "bulletin")
    return say(lang, { en: "The newest bulletin, with its jingles", nl: "Het nieuwste bulletin, met zijn jingles" });
  return say(lang, { en: "Ad break, as long as it usually is", nl: "Reclameblok, zo lang als het meestal is" });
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
export function clockRows(clock: Pick<Clock, "elements">, names: Names, lang: Lang = "en"): ClockRow[] {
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
    const at = element.start.kind === "follow" ? "" : pastTheHour(element.start.offsetMs);
    if (problem !== null) checks.push({ word: notPlayableWords(problem, lang).badge, tone: "warning" });
    else if (element.kind === "category" && idle)
      checks.push({ word: say(lang, { en: "Nothing to pick", nl: "Niets te kiezen" }), tone: "warning" });
    else if (idle) checks.push({ word: say(lang, { en: "No length", nl: "Geen duur" }), tone: "warning" });
    if (element.start.kind === "fixed")
      checks.push({ word: say(lang, { en: `Fixed at ${at}`, nl: `Vast op ${at}` }), tone: "neutral" });
    if (element.start.kind === "soft")
      checks.push({ word: say(lang, { en: `Soft at ${at}`, nl: `Zacht op ${at}` }), tone: "neutral" });
    if (reserve) checks.push({ word: say(lang, { en: "Reserve", nl: "Reserve" }), tone: "neutral" });
    // A slot's pick is chosen to fit before a fixed start; what the clock names is cut as it is.
    if (element.kind !== "category" && airMs !== null && lengthMs !== null && lengthMs - airMs >= SECOND_MS) {
      const cut = lengthWords(lengthMs - airMs);
      checks.push({ word: say(lang, { en: `Cut by ${cut}`, nl: `${cut} ingekort` }), tone: "neutral" });
    }
    const archived =
      (element.kind === "bulletin" && names.feeds[element.feedId]?.archived === true) ||
      (element.kind === "break" && names.breakTypes[element.breakTypeId]?.archived === true);
    if (archived) checks.push({ word: say(lang, { en: "Archived", nl: "Gearchiveerd" }), tone: "neutral" });

    return {
      place: index + 1,
      content: contentOf(element, names),
      title: titleOf(element, names, lang),
      detail: detailOf(element, names, lang),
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
export const fillsWords = (stats: Pick<ClockStats, "openMs">, lang: Lang = "en"): string =>
  stats.openMs >= SECOND_MS
    ? say(lang, { en: `about ${lengthWords(stats.openMs)} open`, nl: `ongeveer ${lengthWords(stats.openMs)} open` })
    : say(lang, { en: "the whole hour", nl: "het hele uur" });

/** A hole shorter than this is the difference between a usual song and a real one. */
const WORTH_A_LOOK_MS = 30 * SECOND_MS;

const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * What whoever keeps the clock should know, one sentence each: a place with nothing to play, and
 * time that nothing is listed for. A sketch counts with usual lengths, so only a hole of half a
 * minute or more is said.
 */
export function clockNotes(
  clock: Pick<Clock, "elements">,
  rows: readonly ClockRow[],
  names: Names,
  lang: Lang = "en",
): string[] {
  if (clock.elements.length === 0)
    return [
      say(lang, {
        en: "This clock has no places yet, so an hour with it stays empty.",
        nl: "Deze klok heeft nog geen plaatsen, dus een uur met deze klok blijft leeg.",
      }),
    ];
  const notes: string[] = [];
  for (const [index, element] of clock.elements.entries()) {
    const row = rows[index];
    if (row === undefined || !row.idle) continue;
    const problem = problemOf(element, names);
    const said = saidOf(element, names, lang);
    if (problem !== null) {
      const why = notPlayableWords(problem, lang).said;
      notes.push(
        sentence(
          say(lang, {
            en: `${said} at place ${row.place} will not play: ${why}.`,
            nl: `${said} op plaats ${row.place} speelt niet: ${why}.`,
          }),
        ),
      );
    } else if (element.kind === "category") {
      const from = categoriesWords(element.categoryIds, names, lang);
      notes.push(
        say(lang, {
          en: `Place ${row.place} picks from ${from}, where nothing can be planned: no item there has audio that plays.`,
          nl: `Plaats ${row.place} kiest uit ${from}, waar niets gepland kan worden: geen item daar heeft audio die speelt.`,
        }),
      );
    } else {
      notes.push(
        sentence(
          say(lang, {
            en: `${said} at place ${row.place} has no length, so it takes no time in the hour.`,
            nl: `${said} op plaats ${row.place} heeft geen duur, dus het neemt geen tijd in het uur.`,
          }),
        ),
      );
    }
  }
  let plannedTo = 0;
  for (const [index, row] of rows.entries()) {
    if (row.offsetMs === null || row.airMs === null) continue;
    const element = clock.elements[index];
    if (element !== undefined && row.exact && row.offsetMs - plannedTo >= WORTH_A_LOOK_MS) {
      const [open, said, at] = [
        lengthWords(row.offsetMs - plannedTo),
        saidOf(element, names, lang),
        pastTheHour(row.offsetMs),
      ];
      notes.push(
        say(lang, {
          en: `About ${open} is open before ${said} at ${at}: nothing is listed to play there.`,
          nl: `Ongeveer ${open} is open vóór ${said} op ${at}: daar staat niets om te spelen.`,
        }),
      );
    }
    plannedTo = Math.max(plannedTo, row.offsetMs + row.airMs);
  }
  if (HOUR_MS - plannedTo >= WORTH_A_LOOK_MS) {
    const [left, at] = [lengthWords(HOUR_MS - plannedTo), pastTheHour(plannedTo)];
    notes.push(
      plannedTo === 0
        ? say(lang, {
            en: "Nothing in this clock goes on air as things are.",
            nl: "Niets in deze klok gaat op antenne zoals het nu staat.",
          })
        : say(lang, {
            en: `The places end about ${left} before the hour does, at ${at}.`,
            nl: `De plaatsen eindigen ongeveer ${left} vóór het uur, op ${at}.`,
          }),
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

const WEEKDAYS_NL = [
  { name: "maandag", short: "ma" },
  { name: "dinsdag", short: "di" },
  { name: "woensdag", short: "wo" },
  { name: "donderdag", short: "do" },
  { name: "vrijdag", short: "vr" },
  { name: "zaterdag", short: "za" },
  { name: "zondag", short: "zo" },
] as const;

/** The weekdays in the reader's language, Monday first. Dutch writes them small, as Belgians do. */
export const weekdaysOf = (lang: Lang): readonly { name: string; short: string }[] =>
  lang === "nl" ? WEEKDAYS_NL : WEEKDAYS;

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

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
export const runWords = (run: Pick<Run, "from" | "to">, lang: Lang = "en"): string =>
  run.to - run.from === 1 ? two(run.from) : `${two(run.from)} ${say(lang, { en: "to", nl: "tot" })} ${two(run.to)}`;

export interface WeekDay {
  name: string;
  short: string;
  /** The day template of this weekday; null when none is set or the one set is gone. */
  template: DayTemplate | null;
  runs: Run[];
}

/** Monday to Sunday, each with its day template and that day's runs. */
export function weekDays(programme: Week, lang: Lang = "en"): WeekDay[] {
  const templates = new Map(programme.dayTemplates.map((template) => [template.id, template]));
  return weekdaysOf(lang).map((weekday, index) => {
    const templateId = programme.week[index] ?? null;
    const template = templateId === null ? null : (templates.get(templateId) ?? null);
    return {
      name: capital(weekday.name),
      short: capital(weekday.short),
      template,
      runs: template === null ? [] : runsOf(template.hours),
    };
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
export function weekdaysWords(weekdays: readonly number[], lang: Lang = "en"): string {
  const sorted = [...new Set(weekdays)].filter((day) => day >= 0 && day < 7).toSorted((a, b) => a - b);
  const names = sorted.map((day) => weekdaysOf(lang)[day]?.name ?? "");
  const first = names[0];
  const last = names.at(-1);
  if (first === undefined || last === undefined) return "";
  if (sorted.length === 7) return say(lang, { en: "Every day", nl: "Elke dag" });
  if (sorted.length === 1) return capital(first);
  const inARow = sorted.every((day, index) => index === 0 || day === (sorted[index - 1] ?? 0) + 1);
  if (inARow && sorted.length > 2) return capital(say(lang, { en: `${first} to ${last}`, nl: `${first} tot ${last}` }));
  return capital(listed(lang, names));
}

/** When a day template plays: its weekdays, its special days, or that nothing uses it. */
export function templateUseWords(
  templateId: string,
  programme: Pick<Programme, "week" | "specialDays">,
  lang: Lang = "en",
): string {
  const weekdays = programme.week.flatMap((id, index) => (id === templateId ? [index] : []));
  const special = programme.specialDays.filter((day) => day.templateId === templateId).length;
  const words = [
    ...(weekdays.length > 0 ? [weekdaysWords(weekdays, lang)] : []),
    ...(special > 0
      ? [
          say(lang, {
            en: counted(special, "special day", "special days"),
            nl: counted(special, "speciale dag", "speciale dagen"),
          }),
        ]
      : []),
  ];
  return words.length === 0
    ? say(lang, { en: "Not in use", nl: "Niet in gebruik" })
    : words.join(say(lang, { en: ", and ", nl: ", en " }));
}

/** A day template's hours in one line: "Night 00 to 06 · Daytime 06 to 24". */
export function templateWords(
  template: Pick<DayTemplate, "hours">,
  clocks: readonly Pick<Clock, "id" | "name">[],
  lang: Lang = "en",
): string {
  const names = new Map(clocks.map((clock) => [clock.id, clock.name]));
  const none = say(lang, { en: "No clock", nl: "Geen klok" });
  const gone = say(lang, { en: "A clock that is gone", nl: "Een klok die er niet meer is" });
  return runsOf(template.hours)
    .map((run) => `${run.clockId === null ? none : (names.get(run.clockId) ?? gone)} ${runWords(run, lang)}`)
    .join(" · ");
}

/** The special days to come, each with its day in words and the template it plays. */
export function specialDayRows(
  programme: Pick<Programme, "specialDays" | "dayTemplates">,
  lang: Lang = "en",
): { day: string; words: string; template: string }[] {
  const names = new Map(programme.dayTemplates.map((template) => [template.id, template.name]));
  return programme.specialDays.map((special) => ({
    day: special.day,
    words: dayWords(special.day, lang),
    template:
      names.get(special.templateId) ?? say(lang, { en: "A day that is gone", nl: "Een dag die er niet meer is" }),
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
export function minutesWords(minutes: number, lang: Lang = "en"): string {
  if (minutes >= 60 && minutes % 60 === 0)
    return lang === "nl" ? counted(minutes / 60, "uur", "uur") : counted(minutes / 60, "hour", "hours");
  return lang === "nl" ? counted(minutes, "minuut", "minuten") : counted(minutes, "minute", "minutes");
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
export function ruleRows(rules: Rules, lang: Lang = "en"): RuleRow[] {
  const artist = rules.artistSeparationMin;
  const title = rules.titleSeparationMin;
  const spread = rules.rotationSpreadPct;
  const s = (said: Said): string => say(lang, said);
  const off = s({ en: "Off", nl: "Uit" });
  const artistApart = minutesWords(artist, lang);
  const titleApart = minutesWords(title, lang);
  return [
    {
      name: s({ en: "Same artist", nl: "Zelfde artiest" }),
      value: artist > 0 ? s({ en: `${artistApart} apart`, nl: `${artistApart} ertussen` }) : off,
      on: artist > 0,
      means:
        artist > 0
          ? s({
              en: `Two songs that share an artist start at least ${artistApart} apart.`,
              nl: `Twee nummers met dezelfde artiest starten minstens ${artistApart} na elkaar.`,
            })
          : s({
              en: "Songs of the same artist may follow each other.",
              nl: "Nummers van dezelfde artiest mogen elkaar volgen.",
            }),
    },
    {
      name: s({ en: "Same title", nl: "Zelfde titel" }),
      value: title > 0 ? s({ en: `${titleApart} apart`, nl: `${titleApart} ertussen` }) : off,
      on: title > 0,
      means:
        title > 0
          ? s({
              en: `Two songs with the same title, such as a cover and its original, start at least ${titleApart} apart.`,
              nl: `Twee nummers met dezelfde titel, zoals een cover en het origineel, starten minstens ${titleApart} na elkaar.`,
            })
          : s({
              en: "Two versions of the same song may follow each other.",
              nl: "Twee versies van hetzelfde nummer mogen elkaar volgen.",
            }),
    },
    {
      name: s({ en: "Day parts", nl: "Dagdelen" }),
      value: rules.enforceDayParts
        ? s({ en: "Kept", nl: "Nageleefd" })
        : s({ en: "Not looked at", nl: "Niet bekeken" }),
      on: rules.enforceDayParts,
      means: rules.enforceDayParts
        ? s({
            en: "A song with a day part plays only in the hours that day part allows.",
            nl: "Een nummer met een dagdeel speelt alleen in de uren die dat dagdeel toelaat.",
          })
        : s({
            en: "A song plays at any hour, whatever its day part says.",
            nl: "Een nummer speelt op elk uur, wat zijn dagdeel ook zegt.",
          }),
    },
    {
      name: s({ en: "Rotation", nl: "Rotatie" }),
      value:
        spread > 0
          ? s({ en: `Among the first ${spread} %`, nl: `Bij de eerste ${spread} %` })
          : s({ en: "Longest rested first", nl: "Langst gerust eerst" }),
      on: true,
      means:
        spread > 0
          ? s({
              en: `A slot plays one of the ${spread} % of its songs that have rested longest, picked by chance, so a round does not come back the same way.`,
              nl: `Een keuzeplaats speelt een van de ${spread} % van zijn nummers die het langst gerust hebben, bij toeval gekozen, zodat een ronde niet in dezelfde volgorde terugkomt.`,
            })
          : s({
              en: "A slot plays the song of its categories that has rested longest, so every song comes round before any repeats.",
              nl: "Een keuzeplaats speelt het nummer van zijn categorieën dat het langst gerust heeft, zodat elk nummer aan de beurt komt voor er een herhaalt.",
            }),
    },
  ];
}

const ALWAYS_SAID: readonly Said[] = [
  {
    en: "A song does not play twice in one hour while another can be picked.",
    nl: "Een nummer speelt niet twee keer in één uur zolang een ander gekozen kan worden.",
  },
  {
    en: "The last song before a fixed start is picked to fit the time that is left.",
    nl: "Het laatste nummer vóór een vaste start wordt gekozen om in de resterende tijd te passen.",
  },
  {
    en: "When no song meets every rule, the one that breaks the mildest rule plays, and the Schedule says which: the same title first, then the same artist, then a day part, and a second play in the hour last.",
    nl: "Als geen nummer aan elke regel voldoet, speelt het nummer dat de mildste regel breekt, en de planning zegt welke: eerst dezelfde titel, dan dezelfde artiest, dan een dagdeel, en als laatste een tweede uitzending in het uur.",
  },
  {
    en: "Only what goes on air counts as a play: a song in reserve keeps its turn.",
    nl: "Alleen wat op antenne gaat, telt als uitzending: een nummer in reserve houdt zijn beurt.",
  },
];

/** What the generator always does, whatever is set: said on the Rules page so nobody looks for a switch. */
export const alwaysWords = (lang: Lang): string[] => ALWAYS_SAID.map((said) => say(lang, said));

export const ALWAYS = alwaysWords("en");
