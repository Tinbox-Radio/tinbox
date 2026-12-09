/**
 * The key a name is matched on: "Beyoncé", "BEYONCE" and " beyonce " are one artist. Lower case,
 * accents removed, runs of white space collapsed. The app computes it; the database stores it
 * next to the name and keeps it unique.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

/** Hours of a week as 168 characters, `1` for allowed: Monday 00:00 first, Sunday 23:00 last. */
export const WEEK_HOURS = 168;
const WEEK_MASK = /^[01]{168}$/;

export function isWeekMask(value: string): boolean {
  return WEEK_MASK.test(value);
}

/**
 * Is the hour allowed? `weekday` counts from Monday = 0, `hour` from 0 to 23, both in the
 * station's own time zone.
 */
export function weekMaskAllows(mask: string, weekday: number, hour: number): boolean {
  if (!Number.isInteger(weekday) || !Number.isInteger(hour)) return false;
  if (weekday < 0 || weekday > 6 || hour < 0 || hour > 23) return false;
  return mask.charAt(weekday * 24 + hour) === "1";
}
