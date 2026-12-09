import { describe, expect, test } from "bun:test";
import { addDays, hoursOfDay, hourStartAt, isDay, wallTime, weekdayOf } from "./calendar.ts";
import { HOUR_MS } from "./model.ts";

describe("dates", () => {
  test("a date is YYYY-MM-DD and exists", () => {
    expect(isDay("2026-12-09")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-1-1")).toBe(false);
    expect(isDay("tomorrow")).toBe(false);
  });

  test("days are added across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-09", 0)).toBe("2026-12-09");
    expect(() => addDays("soon", 1)).toThrow(RangeError);
  });

  test("Monday is 1 and Sunday is 7", () => {
    expect(weekdayOf("2026-12-07")).toBe(1);
    expect(weekdayOf("2026-12-09")).toBe(3);
    expect(weekdayOf("2026-12-13")).toBe(7);
  });
});

describe("the hours of a day", () => {
  test("a normal day has 24 hours, from the station's own midnight", () => {
    const hours = hoursOfDay("2026-12-09", "Europe/Brussels");
    expect(hours).toHaveLength(24);
    expect(new Date(hours[0]?.startsAt ?? 0).toISOString()).toBe("2026-12-08T23:00:00.000Z");
    expect(hours.map((hour) => hour.hour)).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    // Wednesday 00:00 is the 48th hour of the week.
    expect(hours[0]?.weekHour).toBe(48);
    expect(hours[23]?.weekHour).toBe(71);
    expect(wallTime(hours[7]?.startsAt ?? 0, "Europe/Brussels")).toEqual({ day: "2026-12-09", hour: 7, minute: 0 });
  });

  test("the day the clocks go forward has 23 hours and no 02:00", () => {
    const hours = hoursOfDay("2026-03-29", "Europe/Brussels");
    expect(hours.map((hour) => hour.hour)).toEqual([
      0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    ]);
    expect((hours[2]?.startsAt ?? 0) - (hours[1]?.startsAt ?? 0)).toBe(HOUR_MS);
  });

  test("the day the clocks go back has 25 hours and 02:00 twice", () => {
    const hours = hoursOfDay("2026-10-25", "Europe/Brussels");
    expect(hours).toHaveLength(25);
    expect(hours.slice(0, 5).map((hour) => hour.hour)).toEqual([0, 1, 2, 2, 3]);
    expect(new Set(hours.map((hour) => hour.startsAt)).size).toBe(25);
    // Both count as Sunday 02:00 for an item's hours of the week.
    expect(hours[2]?.weekHour).toBe(hours[3]?.weekHour ?? -1);
  });

  test("hours follow each other without a gap, also across the change", () => {
    for (const day of ["2026-03-29", "2026-10-25", "2026-12-09"]) {
      const hours = hoursOfDay(day, "Europe/Brussels");
      for (const [index, hour] of hours.entries()) {
        if (index > 0) expect(hour.startsAt - (hours[index - 1]?.startsAt ?? 0)).toBe(HOUR_MS);
      }
      const next = hoursOfDay(
        day === "2026-12-09" ? "2026-12-10" : day === "2026-03-29" ? "2026-03-30" : "2026-10-26",
        "Europe/Brussels",
      );
      expect((next[0]?.startsAt ?? 0) - (hours.at(-1)?.startsAt ?? 0)).toBe(HOUR_MS);
    }
  });

  test("a zone off the hour starts its hours on the quarter", () => {
    const hours = hoursOfDay("2026-12-09", "Asia/Kathmandu");
    expect(hours).toHaveLength(24);
    expect(new Date(hours[0]?.startsAt ?? 0).toISOString()).toBe("2026-12-08T18:15:00.000Z");
  });

  test("an instant lies in the hour of the wall clock that started last, in any zone", () => {
    const at = Date.parse("2026-12-09T13:23:07.250Z");
    expect(hourStartAt(at, "Europe/Brussels")).toBe(Date.parse("2026-12-09T13:00:00.000Z"));
    expect(hourStartAt(at, "Asia/Kathmandu")).toBe(Date.parse("2026-12-09T13:15:00.000Z"));
    expect(hourStartAt(at, "Asia/Kolkata")).toBe(Date.parse("2026-12-09T12:30:00.000Z"));
    // The first instant of an hour is in that hour, the last one before it in the hour before.
    const top = Date.parse("2026-12-09T14:00:00.000Z");
    expect(hourStartAt(top, "Europe/Brussels")).toBe(top);
    expect(hourStartAt(top - 1, "Europe/Brussels")).toBe(top - HOUR_MS);
    // Every hour of a day the clocks change starts where the day's own list says.
    for (const hour of hoursOfDay("2026-10-25", "Europe/Brussels")) {
      expect(hourStartAt(hour.startsAt + 59 * 60_000 + 59_999, "Europe/Brussels")).toBe(hour.startsAt);
    }
  });

  test("zones far from Greenwich get their own day", () => {
    expect(new Date(hoursOfDay("2026-12-09", "Pacific/Kiritimati")[0]?.startsAt ?? 0).toISOString()).toBe(
      "2026-12-08T10:00:00.000Z",
    );
    expect(new Date(hoursOfDay("2026-12-09", "Pacific/Pago_Pago")[0]?.startsAt ?? 0).toISOString()).toBe(
      "2026-12-09T11:00:00.000Z",
    );
    expect(hoursOfDay("2026-12-09", "UTC")).toHaveLength(24);
  });
});
