import type { Rules } from "../api/programme.ts";
import { minutesWords } from "./clock-words.ts";
import { say, type Lang, type Said } from "./language.ts";

/**
 * The words and rules of the form that changes a station's rotation rules. Nothing here reads
 * or sends anything: the form holds what was typed, and these say what is wrong with it, what
 * it means and what is sent.
 */

/** The rules as they are typed: a number is text until it is sent. */
export interface TypedRules {
  /** Minutes between two songs that share an artist. */
  artist: string;
  /** Minutes between two songs with the same title. */
  title: string;
  /** How much of the rotation's front a pick may come from, in percent. */
  spread: string;
  dayParts: boolean;
}

/** A week: the longest the API keeps two songs apart. */
export const MAX_SEPARATION_MIN = 10_080;
export const MAX_SPREAD_PCT = 50;

export const typedRulesOf = (rules: Rules): TypedRules => ({
  artist: String(rules.artistSeparationMin),
  title: String(rules.titleSeparationMin),
  spread: String(rules.rotationSpreadPct),
  dayParts: rules.enforceDayParts,
});

/** A whole number as it was typed, from 0 to `most`; null for anything else. */
function wholeOf(text: string, most: number): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= most ? value : null;
}

const minutesOf = (text: string): number | null => wholeOf(text, MAX_SEPARATION_MIN);
const percentOf = (text: string): number | null => wholeOf(text, MAX_SPREAD_PCT);

export interface RulesProblems {
  artist?: string;
  title?: string;
  spread?: string;
}

const NOT_MINUTES: Said = {
  en: "Give whole minutes, from 0 to 10,080 (a week). 0 switches the rule off.",
  nl: "Geef hele minuten, van 0 tot 10.080 (een week). 0 zet de regel uit.",
};
const NOT_PERCENT: Said = {
  en: "Give a whole number from 0 to 50. 0 always plays the song that has rested longest.",
  nl: "Geef een heel getal van 0 tot 50. 0 speelt altijd het nummer dat het langst gerust heeft.",
};

/** What keeps the rules from being saved, said at the field it is about. */
export function rulesProblems(typed: TypedRules, lang: Lang = "en"): RulesProblems {
  return {
    ...(minutesOf(typed.artist) === null ? { artist: say(lang, NOT_MINUTES) } : {}),
    ...(minutesOf(typed.title) === null ? { title: say(lang, NOT_MINUTES) } : {}),
    ...(percentOf(typed.spread) === null ? { spread: say(lang, NOT_PERCENT) } : {}),
  };
}

export const hasRulesProblems = (problems: RulesProblems): boolean =>
  problems.artist !== undefined || problems.title !== undefined || problems.spread !== undefined;

/** The rules as the API takes them; null while a number cannot be read. */
export function rulesOf(typed: TypedRules): Rules | null {
  const artist = minutesOf(typed.artist);
  const title = minutesOf(typed.title);
  const spread = percentOf(typed.spread);
  if (artist === null || title === null || spread === null) return null;
  return {
    artistSeparationMin: artist,
    titleSeparationMin: title,
    rotationSpreadPct: spread,
    enforceDayParts: typed.dayParts,
  };
}

/**
 * The rules the page's table shows while the form is open: what the form says wherever that
 * can be read, and what is set where it cannot.
 */
export function shownRules(set: Rules, typed: TypedRules): Rules {
  return {
    artistSeparationMin: minutesOf(typed.artist) ?? set.artistSeparationMin,
    titleSeparationMin: minutesOf(typed.title) ?? set.titleSeparationMin,
    rotationSpreadPct: percentOf(typed.spread) ?? set.rotationSpreadPct,
    enforceDayParts: typed.dayParts,
  };
}

/** Whether saving would change anything. A form that cannot be read differs: it is not what is set. */
export function isRulesChanged(set: Rules, typed: TypedRules): boolean {
  const said = rulesOf(typed);
  return (
    said === null ||
    said.artistSeparationMin !== set.artistSeparationMin ||
    said.titleSeparationMin !== set.titleSeparationMin ||
    said.rotationSpreadPct !== set.rotationSpreadPct ||
    said.enforceDayParts !== set.enforceDayParts
  );
}

/** Under a separation: what the minutes come to, so that 120 reads as two hours. */
export function separationHint(text: string, lang: Lang = "en"): string {
  const minutes = minutesOf(text);
  const off = say(lang, { en: "0 switches the rule off.", nl: "0 zet de regel uit." });
  if (minutes === null) return `${say(lang, { en: "In minutes.", nl: "In minuten." })} ${off}`;
  return minutes === 0 ? say(lang, { en: "Off.", nl: "Uit." }) : `${minutesWords(minutes, lang)}. ${off}`;
}

/** Under the rotation's spread. */
export const spreadHint = (lang: Lang): string =>
  say(lang, {
    en: "In percent, at most 50. 0 always plays the song that has rested longest.",
    nl: "In procent, hoogstens 50. 0 speelt altijd het nummer dat het langst gerust heeft.",
  });
export const SPREAD_HINT = spreadHint("en");

/** What saving the rules does to the hours, said beside the button. */
export const rulesSaving = (lang: Lang): string =>
  say(lang, {
    en: "Hours that are planned already keep their songs; what is generated from now on is picked by the rules as they are saved.",
    nl: "Uren die al gepland zijn, houden hun nummers; wat vanaf nu gegenereerd wordt, wordt gekozen volgens de regels zoals ze bewaard zijn.",
  });
export const RULES_SAVING = rulesSaving("en");
