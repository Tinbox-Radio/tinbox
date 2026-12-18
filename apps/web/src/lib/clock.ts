/**
 * Dates and times as a station reads them: on its own clock, whatever clock the browser is on.
 * Everything here takes the moment as an argument; nothing reads the clock.
 */

import { LOCALES, say, type Lang } from "./language.ts";

/** A time zone this browser knows, or UTC for one it does not (its list can be older than the API's). */
export function knownZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone }).format(0);
    return timeZone;
  } catch {
    return "UTC";
  }
}

function partsOf(at: Date, timeZone: string, seconds: boolean, lang: Lang): Record<string, string> {
  const format = new Intl.DateTimeFormat(LOCALES[lang], {
    timeZone: knownZone(timeZone),
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
  });
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(at)) parts[part.type] = part.value;
  return parts;
}

const read = (parts: Record<string, string>, name: string): string => parts[name] ?? "";

/** The station's wall clock: `day` as "Tue 8 Dec" and `time` as "14:23:07". */
export function wallClock(at: Date, timeZone: string, lang: Lang = "en"): { day: string; time: string } {
  const parts = partsOf(at, timeZone, true, lang);
  return {
    day: `${read(parts, "weekday")} ${read(parts, "day")} ${read(parts, "month")}`,
    time: `${read(parts, "hour")}:${read(parts, "minute")}:${read(parts, "second")}`,
  };
}

/** Hours and minutes on the station's clock: "14:23". */
export function clockTime(at: Date, timeZone: string): string {
  const parts = partsOf(at, timeZone, false, "en");
  return `${read(parts, "hour")}:${read(parts, "minute")}`;
}

/**
 * When something happened, as short as it can be said without doubt: "14:23" for today on the
 * station's clock, "7 Dec 07:45" for another day of this year, "7 Dec 2025 07:45" before that
 * (in Dutch "7 dec. 07:45").
 */
export function whenWords(at: Date, timeZone: string, now: Date, lang: Lang = "en"): string {
  const then = partsOf(at, timeZone, false, lang);
  const today = partsOf(now, timeZone, false, lang);
  const time = `${read(then, "hour")}:${read(then, "minute")}`;
  const sameYear = read(then, "year") === read(today, "year");
  if (sameYear && read(then, "month") === read(today, "month") && read(then, "day") === read(today, "day")) {
    return time;
  }
  const date = `${read(then, "day")} ${read(then, "month")}`;
  return sameYear ? `${date} ${time}` : `${date} ${read(then, "year")} ${time}`;
}

const MINUTE_MS = 60_000;
const HOUR_MIN = 60;
const DAY_MIN = 24 * HOUR_MIN;

/**
 * How long something lasted, in the two largest parts that matter: "under a minute", "12 min",
 * "3 h 05 min", "2 days 4 h" ("minder dan een minuut", "3 u 05 min", "2 dagen 4 u"). A time
 * that runs backwards (two clocks) reads as no time at all.
 */
export function lastedWords(fromMs: number, toMs: number, lang: Lang = "en"): string {
  const minutes = Math.floor(Math.max(0, toMs - fromMs) / MINUTE_MS);
  const h = say(lang, { en: "h", nl: "u" });
  if (minutes < 1) return say(lang, { en: "under a minute", nl: "minder dan een minuut" });
  if (minutes < HOUR_MIN) return `${minutes} min`;
  if (minutes < DAY_MIN) {
    return `${Math.floor(minutes / HOUR_MIN)} ${h} ${String(minutes % HOUR_MIN).padStart(2, "0")} min`;
  }
  const days = Math.floor(minutes / DAY_MIN);
  const hours = Math.floor((minutes % DAY_MIN) / HOUR_MIN);
  const dayWord = days === 1 ? say(lang, { en: "day", nl: "dag" }) : say(lang, { en: "days", nl: "dagen" });
  return `${days} ${dayWord} ${hours} ${h}`;
}
