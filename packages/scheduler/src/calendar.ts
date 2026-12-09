import { HOUR_MS } from "./model.ts";

/**
 * The station's day on the wall clock, as instants. A day has 24 hours except when the clocks
 * change: then 23 or 25, and an hour of the day may be missing or come twice.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const QUARTER_MS = 900_000;

/** Is this a real date, written YYYY-MM-DD? */
export function isDay(text: string): boolean {
  const match = DAY.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const utcMidnight = (day: string): number => {
  if (!isDay(day)) throw new RangeError(`not a date: ${day}`);
  return Date.parse(`${day}T00:00:00Z`);
};

/** The date `days` after `day` (before it, for a negative number). */
export function addDays(day: string, days: number): string {
  return new Date(utcMidnight(day) + days * 24 * HOUR_MS).toISOString().slice(0, 10);
}

/** 1 for Monday to 7 for Sunday. */
export function weekdayOf(day: string): number {
  return ((new Date(utcMidnight(day)).getUTCDay() + 6) % 7) + 1;
}

export interface WallTime {
  day: string;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The date and time a clock on the station's wall shows at an instant. */
export function wallTime(at: number, timeZone: string): WallTime {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(at))) parts[part.type] = part.value;
  return {
    day: `${parts["year"] ?? ""}-${parts["month"] ?? ""}-${parts["day"] ?? ""}`,
    hour: Number(parts["hour"]),
    minute: Number(parts["minute"]),
  };
}

const MINUTE_MS = 60_000;

/**
 * The instant the hour of the station's wall clock started that `at` lies in. Asked of the wall
 * clock, like everything here: right for a zone off the hour, where an hour starts at a quarter
 * or half past by the world's clock.
 */
export function hourStartAt(at: number, timeZone: string): number {
  return Math.floor(at / MINUTE_MS) * MINUTE_MS - wallTime(at, timeZone).minute * MINUTE_MS;
}

export interface DayHour {
  /** The instant the hour starts. */
  startsAt: number;
  day: string;
  /** 0 to 23 on the station's wall clock. */
  hour: number;
  /** Monday 00:00 is 0, Sunday 23:00 is 167: the index into an item's hours of the week. */
  weekHour: number;
}

/**
 * Every hour that starts on this date in the station's time zone, in order. No arithmetic on
 * offsets: each quarter of an hour around the date is asked what the wall clock shows, which is
 * right for every zone, also one whose day has no midnight.
 */
export function hoursOfDay(day: string, timeZone: string): DayHour[] {
  const midnight = utcMidnight(day);
  const weekday = weekdayOf(day);
  const hours: DayHour[] = [];
  // Time zones run from UTC-12 to UTC+14.
  for (let at = midnight - 14 * HOUR_MS; at <= midnight + 36 * HOUR_MS; at += QUARTER_MS) {
    const wall = wallTime(at, timeZone);
    if (wall.day === day && wall.minute === 0) {
      hours.push({ startsAt: at, day, hour: wall.hour, weekHour: (weekday - 1) * 24 + wall.hour });
    }
  }
  return hours;
}
