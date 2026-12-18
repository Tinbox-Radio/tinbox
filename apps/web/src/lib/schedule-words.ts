import { addDays, HOUR_MS, isDay, wallTime } from "@tinbox/scheduler";
import type { HourPart } from "@tinbox/ui";
import type { OnAirContent } from "../api/on-air.ts";
import type { Rule, Schedule, ScheduleEntry, ScheduleHour } from "../api/schedule.ts";
import { knownZone, wallClock, whenWords } from "./clock.ts";
import { LOCALES, say, type Lang, type Said } from "./language.ts";
import { contentWords, hourWords, lengthWords, markOf } from "./on-air-words.ts";
import { counted, notPlayableWords, type LevelWords } from "./words.ts";

/**
 * What the Schedule screen says about a day and its hours. The API plans; nothing here decides
 * what plays. Everything takes the moment as an argument.
 */

// ---------- Days ----------

/** The station's date at this moment, as the schedule names days: "2026-12-08". */
export const todayAt = (now: Date, timeZone: string): string => wallTime(now.getTime(), knownZone(timeZone)).day;

/** The day an address asks for when it names a real date, else today. */
export const dayAsked = (asked: string | undefined, today: string): string =>
  asked !== undefined && isDay(asked) ? asked : today;

/** The date so many days on (or back); the same day when the calendar ends there. */
export function dayFrom(day: string, days: number): string {
  const moved = addDays(day, days);
  return isDay(moved) ? moved : day;
}

function dayParts(day: string, long: boolean, lang: Lang): Record<string, string> {
  const format = new Intl.DateTimeFormat(LOCALES[lang], {
    timeZone: "UTC",
    weekday: long ? "long" : "short",
    day: "numeric",
    month: long ? "long" : "short",
    year: "numeric",
  });
  const parts: Record<string, string> = {};
  // Noon, so that no clock anywhere reads another date.
  for (const part of format.formatToParts(new Date(`${day}T12:00:00Z`))) parts[part.type] = part.value;
  return parts;
}

/** A day as a heading: "Tue 8 Dec 2026". */
export function dayWords(day: string, lang: Lang = "en"): string {
  const parts = dayParts(day, false, lang);
  return `${parts["weekday"] ?? ""} ${parts["day"] ?? ""} ${parts["month"] ?? ""} ${parts["year"] ?? ""}`;
}

/** A day in full, beside an hour: "Tuesday 8 December". */
export function longDayWords(day: string, lang: Lang = "en"): string {
  const parts = dayParts(day, true, lang);
  return `${parts["weekday"] ?? ""} ${parts["day"] ?? ""} ${parts["month"] ?? ""}`;
}

/** How a day stands to today, in a word; null for any other day. */
export function nearWords(day: string, today: string, lang: Lang = "en"): string | null {
  if (day === today) return say(lang, { en: "Today", nl: "Vandaag" });
  if (day === dayFrom(today, 1)) return say(lang, { en: "Tomorrow", nl: "Morgen" });
  return day === dayFrom(today, -1) ? say(lang, { en: "Yesterday", nl: "Gisteren" }) : null;
}

// ---------- Hours ----------

export interface KeyedHour {
  /** What the address calls it: its number on the station's clock, "2b" for the second 02:00 of the night the clocks go back. */
  key: string;
  hour: ScheduleHour;
}

/** The hours of a day, each with the name its address uses. */
export function keyedHours(hours: readonly ScheduleHour[]): KeyedHour[] {
  const seen = new Set<number>();
  return hours.map((hour) => {
    const again = seen.has(hour.hour);
    seen.add(hour.hour);
    return { key: again ? `${hour.hour}b` : String(hour.hour), hour };
  });
}

const startOf = (hour: Pick<ScheduleHour, "startsAt">): number => Date.parse(hour.startsAt);

export type HourStanding = "over" | "on_air" | "ahead";

/** Has the hour been, is it running, or is it still to come? */
export function hourStanding(hour: Pick<ScheduleHour, "startsAt">, nowMs: number): HourStanding {
  const startsAt = startOf(hour);
  if (nowMs < startsAt) return "ahead";
  return nowMs < startsAt + HOUR_MS ? "on_air" : "over";
}

/**
 * The hour to open: the one the address asks for; without one, the hour that runs now, else the
 * next one to come, else the day's first.
 */
export function chosenHour(hours: readonly KeyedHour[], asked: string | undefined, nowMs: number): KeyedHour | null {
  return (
    hours.find(({ key }) => key === asked) ??
    hours.find(({ hour }) => hourStanding(hour, nowMs) === "on_air") ??
    hours.find(({ hour }) => hourStanding(hour, nowMs) === "ahead") ??
    hours[0] ??
    null
  );
}

/** An hour as a span on the station's clock: "14:00–15:00". */
export const hourSpanWords = (hour: Pick<ScheduleHour, "startsAt">, timeZone: string): string =>
  hourWords({ startsAt: hour.startsAt, endsAt: new Date(startOf(hour) + HOUR_MS).toISOString() }, timeZone);

/**
 * An hour's name as the address carries it: a number where it is one, so that the address reads
 * `hour=14` and not a quoted text.
 */
export const hourInAddress = (key: string): number | string => (/^\d+$/.test(key) ? Number(key) : key);

// ---------- What an hour holds ----------

/** The names of what the hours point at, as the API sent them along. */
export type Names = Pick<Schedule, "items" | "clocks" | "feeds" | "breakTypes" | "categories" | "problems">;

type Problem = Schedule["problems"][string];

/** Why the entry's item cannot play; null for one that can, and for what is not an item. */
const problemOf = (entry: ScheduleEntry, names: Names): Problem | null =>
  entry.kind === "item" && entry.itemId !== null ? (names.problems[entry.itemId] ?? null) : null;

/** The name of the hour's clock; null for an hour without one, or one whose clock is gone. */
export const clockWords = (hour: Pick<ScheduleHour, "clockId">, names: Names): string | null =>
  hour.clockId === null ? null : (names.clocks[hour.clockId]?.name ?? null);

/** What an entry sounds like: its item's kind, its feed's, or ads for a break. */
function contentOf(entry: ScheduleEntry, names: Names): OnAirContent | null {
  if (entry.kind === "break") return "spot";
  if (entry.kind === "bulletin") return entry.feedId === null ? null : (names.feeds[entry.feedId]?.kind ?? null);
  return entry.itemId === null ? null : (names.items[entry.itemId]?.kind ?? null);
}

/** What an entry points at is called; null when that is gone. */
function nameOf(entry: ScheduleEntry, names: Names): string | null {
  if (entry.kind === "break") {
    return entry.breakTypeId === null ? null : (names.breakTypes[entry.breakTypeId]?.name ?? null);
  }
  if (entry.kind === "bulletin") return entry.feedId === null ? null : (names.feeds[entry.feedId]?.name ?? null);
  return entry.itemId === null ? null : (names.items[entry.itemId]?.title ?? null);
}

/** An entry whose name is gone: what stands in its row, and what a sentence calls it. */
const GONE: Readonly<Record<ScheduleEntry["kind"], { title: Said; said: Said }>> = {
  item: {
    title: { en: "An item that is no longer in the library", nl: "Een item dat niet meer in de bibliotheek staat" },
    said: { en: "an item", nl: "een item" },
  },
  bulletin: {
    title: { en: "A feed that is gone", nl: "Een rubriek die weg is" },
    said: { en: "a bulletin", nl: "een bulletin" },
  },
  break: {
    title: { en: "An ad break that is gone", nl: "Een reclameblok dat weg is" },
    said: { en: "an ad break", nl: "een reclameblok" },
  },
};

/** What an entry is called, also when what it points at is gone. */
const titleOf = (entry: ScheduleEntry, names: Names, lang: Lang): string =>
  nameOf(entry, names) ?? say(lang, GONE[entry.kind].title);

/** The category to show: the one the slot asked for among the item's own, else its first by name, else what it is. */
function categoryOf(entry: ScheduleEntry, names: Names, content: OnAirContent | null, lang: Lang): string | null {
  if (entry.kind === "item" && entry.itemId !== null) {
    const own = names.items[entry.itemId]?.categoryIds ?? [];
    const id = (entry.categoryIds ?? []).find((slot) => own.includes(slot)) ?? own[0];
    const name = id === undefined ? undefined : names.categories[id]?.name;
    if (name !== undefined) return name;
  }
  return contentWords(content, lang);
}

export interface Check {
  word: string;
  tone: LevelWords["tone"];
}

const RULE_BADGES: Readonly<Record<Rule, Said>> = {
  title_separation: { en: "Title separation", nl: "Titelafstand" },
  artist_separation: { en: "Artist separation", nl: "Artiestenafstand" },
  day_part: { en: "Outside its hours", nl: "Buiten zijn uren" },
  same_hour: { en: "Twice this hour", nl: "Twee keer dit uur" },
};

const RULES_SAID: Readonly<Record<Rule, Said>> = {
  title_separation: { en: "is too close to the same title", nl: "staat te dicht bij dezelfde titel" },
  artist_separation: { en: "is too close to the same artist", nl: "staat te dicht bij dezelfde artiest" },
  day_part: { en: "plays outside its own hours", nl: "speelt buiten zijn eigen uren" },
  same_hour: { en: "plays a second time in this hour", nl: "speelt een tweede keer in dit uur" },
};

/** A break nobody booked, a bulletin without length: it keeps its place in the hour and takes no time. */
const isEmpty = (entry: ScheduleEntry): boolean => entry.kind !== "item" && entry.durationMs <= 0;

/**
 * The rules a pick of the generator breaks, as far as the hour can still say it. That an item
 * stands twice in its hour is read from the hour as it lies now: once the other one was
 * replaced, the pick breaks nothing. How far the same artist or title is depends on what plays
 * around the hour, so that stays the generator's word.
 */
function brokenOf(entry: ScheduleEntry, hour: Pick<ScheduleHour, "entries">): Rule[] {
  if (entry.origin !== "category") return [];
  const broken = entry.why?.broken ?? [];
  if (!broken.includes("same_hour")) return broken;
  const twice = hour.entries.some(
    (other) => other.id !== entry.id && other.kind === "item" && other.itemId !== null && other.itemId === entry.itemId,
  );
  return twice ? broken : broken.filter((rule) => rule !== "same_hour");
}

/** What to know about an entry at a glance, as badges. */
function checksOf(entry: ScheduleEntry, hour: Pick<ScheduleHour, "entries">, names: Names, lang: Lang): Check[] {
  const plain = (words: Said): Check => ({ word: say(lang, words), tone: "neutral" });
  if (isEmpty(entry)) {
    return [
      plain(
        entry.kind === "break"
          ? { en: "Nothing booked", nl: "Niets geboekt" }
          : { en: "Nothing to play", nl: "Niets te spelen" },
      ),
    ];
  }
  const problem = problemOf(entry, names);
  const checks: Check[] = problem === null ? [] : [{ word: notPlayableWords(problem, lang).badge, tone: "warning" }];
  // Whoever locked an entry holds on to it wherever it stands: also in reserve.
  const held: Check[] = entry.kind === "item" && entry.locked ? [plain({ en: "Locked", nl: "Vastgezet" })] : [];
  if (entry.reserve) return [...checks, plain({ en: "Reserve", nl: "Reserve" }), ...held];
  if (entry.start.kind === "fixed") checks.push(plain({ en: "Fixed start", nl: "Vaste start" }));
  if (entry.start.kind === "soft") checks.push(plain({ en: "Soft start", nl: "Zachte start" }));
  if (entry.origin === "manual") {
    checks.push(plain({ en: "Placed by hand", nl: "Met de hand geplaatst" }));
  } else if (entry.origin === "category") {
    const broken = brokenOf(entry, hour);
    for (const rule of broken) checks.push({ word: say(lang, RULE_BADGES[rule]), tone: "warning" });
    if (broken.length === 0) checks.push({ word: say(lang, { en: "Rules met", nl: "Regels gevolgd" }), tone: "ok" });
    if (entry.why?.fitted === true) checks.push(plain({ en: "Picked to fit", nl: "Gekozen om te passen" }));
  } else if (entry.start.kind === "follow") {
    checks.push(plain({ en: "From clock", nl: "Uit de klok" }));
  }
  return [...checks, ...held];
}

/** Less than this is not worth a word: a length is said to the second. */
const SECOND_MS = 1000;

/** What a fixed start or the end of the hour takes off an entry's end, when it takes a second or more. */
function cutOf(lengthMs: number, airMs: number | undefined, lang: Lang): Check[] {
  if (airMs === undefined || lengthMs - airMs < SECOND_MS) return [];
  const by = lengthWords(lengthMs - airMs);
  return [{ word: say(lang, { en: `Cut by ${by}`, nl: `${by} ingekort` }), tone: "neutral" }];
}

export interface PlanRow {
  id: string;
  /** The instant it is planned to go on air; null for what stands in reserve or has nothing to play. */
  startsAt: number | null;
  content: OnAirContent | null;
  title: string;
  /** Who performs it, as one line; null when nobody is named. */
  artists: string | null;
  category: string | null;
  /** How long it is. */
  lengthMs: number;
  /** How much of it goes on air: less when a fixed start or the end of the hour cuts it. Null for what has no start. */
  airMs: number | null;
  /** It plays only when the hour runs short. */
  reserve: boolean;
  checks: Check[];
}

/** The entries of an hour that have a place in it, with where the next one takes over. */
function placedOf(hour: ScheduleHour): { entry: ScheduleEntry; offsetMs: number; airMs: number }[] {
  const placed = hour.entries.flatMap((entry) =>
    entry.offsetMs === null ? [] : [{ entry, offsetMs: entry.offsetMs }],
  );
  return placed.map(({ entry, offsetMs }, index) => {
    // An hour that ends with a cut hands over on the hour; one that runs over lets its last item play out.
    const until = placed[index + 1]?.offsetMs ?? (hour.endsWith === "cut" ? HOUR_MS : Number.POSITIVE_INFINITY);
    return { entry, offsetMs, airMs: Math.max(0, Math.min(entry.durationMs, until - offsetMs)) };
  });
}

/** An hour's entries as the rows of its table, in the order of the plan. */
export function planRows(hour: ScheduleHour, names: Names, lang: Lang = "en"): PlanRow[] {
  const air = new Map(placedOf(hour).map(({ entry, airMs }) => [entry.id, airMs]));
  return hour.entries.map((entry) => {
    const content = contentOf(entry, names);
    const artists = entry.kind === "item" && entry.itemId !== null ? (names.items[entry.itemId]?.artists ?? []) : [];
    return {
      id: entry.id,
      startsAt: entry.offsetMs === null ? null : startOf(hour) + entry.offsetMs,
      content,
      title: titleOf(entry, names, lang),
      artists: artists.length === 0 ? null : artists.join(", "),
      category: categoryOf(entry, names, content, lang),
      lengthMs: entry.durationMs,
      airMs: air.get(entry.id) ?? null,
      // A break nobody booked is not waiting for its turn: it has nothing to play.
      reserve: entry.reserve && !isEmpty(entry),
      checks: [...checksOf(entry, hour, names, lang), ...cutOf(entry.durationMs, air.get(entry.id), lang)],
    };
  });
}

/** The hour as a strip: every entry that goes on air, where it lies in the hour, and what runs in from the hour before. */
export function hourParts(hour: ScheduleHour, names: Names): HourPart[] {
  const parts: HourPart[] = hour.carryInMs > 0 ? [{ from: 0, to: hour.carryInMs / HOUR_MS, type: null }] : [];
  for (const { entry, offsetMs, airMs } of placedOf(hour)) {
    parts.push({ from: offsetMs / HOUR_MS, to: (offsetMs + airMs) / HOUR_MS, type: markOf(contentOf(entry, names)) });
  }
  return parts;
}

export interface HourStats {
  /** How much of the hour has something planned in it, the run-in from the hour before included. */
  filledMs: number;
  /** How much of it has nothing planned. */
  openMs: number;
  /** How far the last item runs into the next hour. */
  overMs: number;
  music: { ms: number; count: number };
  breaks: { ms: number; count: number };
  bulletins: { ms: number; count: number };
  /** Picks that go on air, and how many of them break no rule. */
  picks: { count: number; met: number };
  /** Entries that play only when the hour runs short. */
  reserve: number;
}

/** The figures of an hour, counted from its entries as they are laid out now. */
export function hourStats(hour: ScheduleHour, names: Names): HourStats {
  const stats: HourStats = {
    filledMs: Math.min(HOUR_MS, Math.max(0, hour.carryInMs)),
    openMs: 0,
    overMs: Math.max(0, hour.carryOutMs),
    music: { ms: 0, count: 0 },
    breaks: { ms: 0, count: 0 },
    bulletins: { ms: 0, count: 0 },
    picks: { count: 0, met: 0 },
    reserve: hour.entries.filter((entry) => entry.reserve && !isEmpty(entry)).length,
  };
  for (const { entry, offsetMs, airMs } of placedOf(hour)) {
    // Only what lies inside the hour fills it; what runs over is the next hour's.
    stats.filledMs += Math.max(0, Math.min(HOUR_MS, offsetMs + airMs) - Math.min(HOUR_MS, offsetMs));
    const group =
      entry.kind === "break"
        ? stats.breaks
        : entry.kind === "bulletin"
          ? stats.bulletins
          : contentOf(entry, names) === "song"
            ? stats.music
            : null;
    if (group !== null) {
      group.ms += airMs;
      group.count += 1;
    }
    if (entry.origin === "category") {
      stats.picks.count += 1;
      if (brokenOf(entry, hour).length === 0) stats.picks.met += 1;
    }
  }
  stats.filledMs = Math.min(HOUR_MS, stats.filledMs);
  stats.openMs = HOUR_MS - stats.filledMs;
  return stats;
}

/** The words after "Filled": how the plan stands to the hour. */
export function filledWords(stats: Pick<HourStats, "openMs" | "overMs">, lang: Lang): string {
  if (stats.openMs > 0)
    return say(lang, { en: `${lengthWords(stats.openMs)} open`, nl: `${lengthWords(stats.openMs)} open` });
  return stats.overMs > 0
    ? say(lang, { en: `runs ${lengthWords(stats.overMs)} over`, nl: `loopt ${lengthWords(stats.overMs)} uit` })
    : say(lang, { en: "the whole hour", nl: "het hele uur" });
}

// ---------- What is wrong with an hour ----------

const quoted = (title: string): string => `“${title}”`;

/** An entry inside a sentence: its name in quotes, or what it is when the name is gone. */
function saidOf(entry: ScheduleEntry, names: Names, lang: Lang): string {
  const name = nameOf(entry, names);
  return name === null ? say(lang, GONE[entry.kind].said) : quoted(name);
}

/** A sentence starts with a capital, also when it starts with what an entry is. */
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * What a programmer should know about an hour before it plays, one sentence each. Told from the
 * entries as they lie now, so that it stays true after an hour was changed by hand; only what
 * left no entry behind (no clock, an empty slot, an item that cannot play) is the generator's word.
 */
export function hourNotes(hour: ScheduleHour, names: Names, timeZone: string, lang: Lang = "en"): string[] {
  const notes: string[] = [];
  const at = (offsetMs: number): string => wallClock(new Date(startOf(hour) + offsetMs), timeZone).time;
  for (const warning of hour.warnings) {
    if (warning.kind === "no_clock") {
      notes.push(
        say(lang, {
          en: "No clock is set for this hour, so nothing is planned in it.",
          nl: "Voor dit uur is geen klok ingesteld, dus er is niets in gepland.",
        }),
      );
    } else if (warning.kind === "empty_pool") {
      const nr = warning.element + 1;
      notes.push(
        say(lang, {
          en: `Place ${nr} of the clock found nothing to play: no item in its categories can be planned.`,
          nl: `Plaats ${nr} van de klok vond niets om te spelen: geen item in haar categorieën kan gepland worden.`,
        }),
      );
    } else if (warning.kind === "item_unavailable") {
      const title = names.items[warning.itemId]?.title;
      const nr = warning.element + 1;
      notes.push(
        title === undefined
          ? say(lang, {
              en: `Place ${nr} of the clock names an item that is no longer in the library.`,
              nl: `Plaats ${nr} van de klok noemt een item dat niet meer in de bibliotheek staat.`,
            })
          : say(lang, {
              en: `${quoted(title)} has no place in this hour: it cannot be planned as it is (no audio, no length, or archived).`,
              nl: `${quoted(title)} heeft geen plaats in dit uur: het kan zo niet gepland worden (geen audio, geen duur, of gearchiveerd).`,
            }),
      );
    }
  }

  const note = (words: string): void => {
    notes.push(sentence(words));
  };
  const placed = placedOf(hour);
  let plannedTo = Math.max(0, hour.carryInMs);
  for (const [index, { entry, offsetMs, airMs }] of placed.entries()) {
    const title = saidOf(entry, names, lang);
    const time = at(offsetMs);
    const problem = problemOf(entry, names);
    if (problem !== null) {
      const why = notPlayableWords(problem, lang).said;
      note(
        say(lang, {
          en: `${title} at ${time} will not play: ${why}. The box goes on with what follows.`,
          nl: `${title} om ${time} speelt niet: ${why}. De box gaat verder met wat volgt.`,
        }),
      );
    }
    if (entry.start.kind === "fixed" && offsetMs > plannedTo) {
      const open = lengthWords(offsetMs - plannedTo);
      note(
        say(lang, {
          en: `${open} is open before ${title} at ${time}.`,
          nl: `${open} staat open voor ${title} om ${time}.`,
        }),
      );
    }
    if (entry.start.kind === "soft" && offsetMs < entry.start.offsetMs) {
      const early = lengthWords(entry.start.offsetMs - offsetMs);
      note(
        say(lang, {
          en: `${title} starts ${early} before its time, at ${time}: everything before it has played by then.`,
          nl: `${title} begint ${early} voor zijn tijd, om ${time}: alles ervoor is dan gespeeld.`,
        }),
      );
    }
    const broken = brokenOf(entry, hour);
    if (broken.length > 0) {
      const said = broken.map((rule) => say(lang, RULES_SAID[rule])).join(say(lang, { en: " and ", nl: " en " }));
      note(
        say(lang, {
          en: `${title} at ${time} ${said}. Nothing else in its categories did better.`,
          nl: `${title} om ${time} ${said}. Niets anders in zijn categorieën deed het beter.`,
        }),
      );
    }
    // Cut short is how an hour keeps time; losing most of itself is worth a look.
    if (airMs * 2 < entry.durationMs) {
      const next = placed[index + 1];
      const by =
        next === undefined
          ? say(lang, { en: "the next hour cuts it", nl: "het volgende uur breekt het af" })
          : say(lang, {
              en: `${saidOf(next.entry, names, lang)} cuts it at ${at(next.offsetMs)}`,
              nl: `${saidOf(next.entry, names, lang)} breekt het af om ${at(next.offsetMs)}`,
            });
      const plays = lengthWords(airMs);
      const all = lengthWords(entry.durationMs);
      note(
        say(lang, {
          en: `${title} at ${time} plays only ${plays} of its ${all}: ${by}.`,
          nl: `${title} om ${time} speelt maar ${plays} van zijn ${all}: ${by}.`,
        }),
      );
    }
    plannedTo = Math.max(plannedTo, offsetMs + airMs);
  }
  if (hour.clockId !== null && plannedTo < HOUR_MS) {
    const short = lengthWords(HOUR_MS - plannedTo);
    notes.push(
      placed.length === 0
        ? say(lang, {
            en: "Nothing in this hour goes on air as it is planned.",
            nl: "Niets in dit uur gaat op antenne zoals het gepland is.",
          })
        : say(lang, {
            en: `The plan ends ${short} before the hour does, at ${at(plannedTo)}.`,
            nl: `De planning eindigt ${short} voor het uur, om ${at(plannedTo)}.`,
          }),
    );
  }
  return notes;
}

// ---------- A day at a glance ----------

/** A day in a line: how many hours are planned, how many need a look, and when it was last planned. */
export function daySummary(
  hours: readonly ScheduleHour[],
  notes: (hour: ScheduleHour) => number,
  timeZone: string,
  now: Date,
  lang: Lang,
): string[] {
  if (hours.length === 0) return [];
  const flagged = hours.filter((hour) => notes(hour) > 0).length;
  const newest = Math.max(...hours.map((hour) => Date.parse(hour.generatedAt)));
  const when = whenWords(new Date(newest), timeZone, now, lang);
  return [
    say(lang, { en: counted(hours.length, "hour", "hours"), nl: counted(hours.length, "uur", "uren") }),
    flagged === 0
      ? say(lang, { en: "nothing to look at", nl: "niets na te kijken" })
      : say(lang, {
          en: `${counted(flagged, "hour", "hours")} to look at`,
          nl: `${counted(flagged, "uur", "uren")} na te kijken`,
        }),
    say(lang, { en: `planned ${when}`, nl: `gepland ${when}` }),
  ];
}
