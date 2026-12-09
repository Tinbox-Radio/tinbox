import { describe, expect, test } from "bun:test";
import { untilMorning } from "./scene.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (text: string): number => Date.parse(text);

describe("the scene's story starts at nine in the morning at its first station", () => {
  test("two minutes before midnight, the hour the browser tests once broke at: nine hours and two minutes on", () => {
    // 23:58 in Brussels in winter is 22:58 UTC.
    expect(untilMorning(at("2026-12-09T22:58:00Z"), "Europe/Brussels")).toBe(9 * HOUR + 2 * MINUTE);
  });

  test("before nine it is today's nine, at nine sharp it is now, and a second later it is tomorrow's", () => {
    expect(untilMorning(at("2026-12-10T07:59:00Z"), "Europe/Brussels")).toBe(MINUTE);
    expect(untilMorning(at("2026-12-10T08:00:00Z"), "Europe/Brussels")).toBe(0);
    expect(untilMorning(at("2026-12-10T08:00:01Z"), "Europe/Brussels")).toBe(24 * HOUR - 1000);
  });

  test("the night the clocks go forward is an hour shorter, and nine is still nine on the wall", () => {
    // 28 March 2027, 00:30 in Brussels (still winter time); nine that morning is 07:00 UTC.
    expect(untilMorning(at("2027-03-27T23:30:00Z"), "Europe/Brussels")).toBe(7 * HOUR + 30 * MINUTE);
  });

  test("on another clock it is that clock's nine", () => {
    expect(untilMorning(at("2026-12-09T22:58:00Z"), "Europe/Lisbon")).toBe(10 * HOUR + 2 * MINUTE);
  });
});
