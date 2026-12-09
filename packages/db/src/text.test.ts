import { describe, expect, test } from "bun:test";
import { isWeekMask, nameKey, weekMaskAllows, WEEK_HOURS } from "./text.ts";

describe("nameKey", () => {
  test("case, accents and spacing do not make a different name", () => {
    expect(nameKey("Beyoncé")).toBe("beyonce");
    expect(nameKey("  BEYONCE ")).toBe("beyonce");
    expect(nameKey("Sigur Rós\t Band")).toBe("sigur ros band");
    expect(nameKey("Françoise  Hardy")).toBe(nameKey("FRANCOISE HARDY"));
  });

  test("different names stay different", () => {
    expect(nameKey("The Waves")).not.toBe(nameKey("Waves"));
    expect(nameKey("AC/DC")).toBe("ac/dc");
  });

  test("a name of only white space has an empty key", () => {
    expect(nameKey(" \t ")).toBe("");
  });
});

/** Weekdays from 12:00 to 18:00. */
const hoursOfDay = (day: number): string =>
  Array.from({ length: 24 }, (_, hour) => (day < 5 && hour >= 12 && hour < 18 ? "1" : "0")).join("");

describe("week masks", () => {
  const weekdayAfternoons = [0, 1, 2, 3, 4, 5, 6].map(hoursOfDay).join("");

  test("a mask has one character per hour of the week", () => {
    expect(weekdayAfternoons).toHaveLength(WEEK_HOURS);
    expect(isWeekMask(weekdayAfternoons)).toBe(true);
    expect(isWeekMask(weekdayAfternoons.slice(1))).toBe(false);
    expect(isWeekMask(`${weekdayAfternoons.slice(1)}2`)).toBe(false);
  });

  test("Monday is day 0 and hours count from midnight", () => {
    expect(weekMaskAllows(weekdayAfternoons, 0, 12)).toBe(true);
    expect(weekMaskAllows(weekdayAfternoons, 0, 11)).toBe(false);
    expect(weekMaskAllows(weekdayAfternoons, 4, 17)).toBe(true);
    expect(weekMaskAllows(weekdayAfternoons, 4, 18)).toBe(false);
    expect(weekMaskAllows(weekdayAfternoons, 5, 12)).toBe(false);
  });

  test("an hour outside the week is never allowed", () => {
    const always = "1".repeat(WEEK_HOURS);
    expect(weekMaskAllows(always, 7, 0)).toBe(false);
    expect(weekMaskAllows(always, 0, 24)).toBe(false);
    expect(weekMaskAllows(always, -1, 0)).toBe(false);
    expect(weekMaskAllows(always, 0.5, 0)).toBe(false);
  });
});
