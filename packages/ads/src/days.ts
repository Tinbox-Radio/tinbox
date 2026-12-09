import { weekdayOf } from "@tinbox/scheduler";

/** Arithmetic on dates written YYYY-MM-DD. A date here has no time zone: it is the station's own. */

const DAY_MS = 86_400_000;

const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** How many days `to` is after `from`; negative when it is before. */
export function daysBetween(from: string, to: string): number {
  return Math.round((at(to) - at(from)) / DAY_MS);
}

/** The Monday of the day's week, as days since 1970-01-01. */
const mondayOf = (day: string): number => Math.round(at(day) / DAY_MS) - (weekdayOf(day) - 1);

/** How many weeks (Monday to Sunday) the week of `to` is after the week of `from`. */
export function weeksBetween(from: string, to: string): number {
  return Math.round((mondayOf(to) - mondayOf(from)) / 7);
}

/** The ISO 8601 week number, 1 to 53: week 1 is the week with the year's first Thursday. */
export function isoWeek(day: string): number {
  const thursday = new Date((mondayOf(day) + 3) * DAY_MS);
  const firstDay = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.getTime() - firstDay) / (7 * DAY_MS)) + 1;
}
