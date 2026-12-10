import { describe, expect, test } from "bun:test";
import { untilTheStory } from "./scene.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (text: string): number => Date.parse(text);

describe("the scene's story starts on a Monday at nine in the morning at its first station", () => {
  test("two minutes before midnight on a Wednesday, the hour the browser tests once broke at: the Monday after", () => {
    // 23:58 in Brussels in winter is 22:58 UTC; 9 December 2026 is a Wednesday.
    expect(untilTheStory(at("2026-12-09T22:58:00Z"), "Europe/Brussels")).toBe(4 * DAY + 9 * HOUR + 2 * MINUTE);
  });

  test("on a Monday before nine it is that day's nine, at nine sharp it is now, and a second later it is next week's", () => {
    // 14 December 2026 is a Monday; nine in Brussels is 08:00 UTC.
    expect(untilTheStory(at("2026-12-14T07:59:00Z"), "Europe/Brussels")).toBe(MINUTE);
    expect(untilTheStory(at("2026-12-14T08:00:00Z"), "Europe/Brussels")).toBe(0);
    expect(untilTheStory(at("2026-12-14T08:00:01Z"), "Europe/Brussels")).toBe(7 * DAY - 1000);
  });

  test("on a Sunday it is the next morning", () => {
    expect(untilTheStory(at("2026-12-13T12:00:00Z"), "Europe/Brussels")).toBe(20 * HOUR);
  });

  test("across the night the clocks go forward the week is an hour shorter, and nine is still nine on the wall", () => {
    // Saturday 27 March 2027, 12:00 in Brussels (winter time); Monday 29 March, 09:00 summer time, is 07:00 UTC.
    expect(untilTheStory(at("2027-03-27T11:00:00Z"), "Europe/Brussels")).toBe(DAY + 20 * HOUR);
  });

  test("on another clock it is that clock's Monday and that clock's nine", () => {
    // Sunday 23:30 in Lisbon is Monday 00:30 in Brussels.
    expect(untilTheStory(at("2026-12-13T23:30:00Z"), "Europe/Lisbon")).toBe(9 * HOUR + 30 * MINUTE);
    expect(untilTheStory(at("2026-12-13T23:30:00Z"), "Europe/Brussels")).toBe(8 * HOUR + 30 * MINUTE);
  });
});
