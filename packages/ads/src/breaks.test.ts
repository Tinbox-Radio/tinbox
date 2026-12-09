import { describe, expect, test } from "bun:test";
import { breakLengthMs, numberedBreaks } from "./breaks.ts";
import { daysBetween, isoWeek, weeksBetween } from "./days.ts";

describe("the breaks of an hour", () => {
  test("are numbered within their type, in the order of the clock", () => {
    const elements = [
      { kind: "item", itemId: "time signal" },
      { kind: "break", breakTypeId: "top" },
      { kind: "category" },
      { kind: "break", breakTypeId: "mid" },
      { kind: "category" },
      { kind: "break", breakTypeId: "mid" },
      { kind: "bulletin", breakTypeId: null },
    ];
    expect(numberedBreaks(elements)).toEqual([
      { index: 1, breakTypeId: "top", ordinal: 0 },
      { index: 3, breakTypeId: "mid", ordinal: 0 },
      { index: 5, breakTypeId: "mid", ordinal: 1 },
    ]);
  });

  test("an hour without breaks has none", () => {
    expect(numberedBreaks([{ kind: "category" }])).toEqual([]);
  });

  test("a break lasts its spots between its jingles", () => {
    expect(breakLengthMs(2000, [30_000, 20_000], 1500)).toBe(53_500);
    expect(breakLengthMs(0, [30_000], 0)).toBe(30_000);
  });

  test("a break without spots does not play: no length, no jingles", () => {
    expect(breakLengthMs(2000, [], 1500)).toBe(0);
  });
});

describe("dates", () => {
  test("days between two dates, either way round", () => {
    expect(daysBetween("2026-01-05", "2026-01-05")).toBe(0);
    expect(daysBetween("2026-01-05", "2026-02-05")).toBe(31);
    expect(daysBetween("2026-03-01", "2026-02-27")).toBe(-2);
    // Over the day the clocks change: dates have no hours to lose.
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
  });

  test("weeks run from Monday to Sunday", () => {
    expect(weeksBetween("2026-01-07", "2026-01-11")).toBe(0);
    expect(weeksBetween("2026-01-07", "2026-01-12")).toBe(1);
    expect(weeksBetween("2026-01-12", "2026-01-04")).toBe(-2);
  });

  test("the ISO week number, also around New Year", () => {
    expect(isoWeek("2026-01-05")).toBe(2);
    expect(isoWeek("2026-01-01")).toBe(1);
    expect(isoWeek("2025-12-29")).toBe(1);
    expect(isoWeek("2026-12-31")).toBe(53);
    expect(isoWeek("2027-01-03")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
    expect(isoWeek("2024-12-30")).toBe(1);
    expect(isoWeek("2021-01-03")).toBe(53);
  });
});
