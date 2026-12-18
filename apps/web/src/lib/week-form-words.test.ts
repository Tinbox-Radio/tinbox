import { describe, expect, test } from "bun:test";
import type { DayTemplate } from "../api/programme.ts";
import {
  weekSaving,
  blankDay,
  blankSpecial,
  canAddStretch,
  clockChoices,
  dayBodyOf,
  dayChoices,
  dayProblems,
  daySaveWords,
  daySavingWords,
  hasSpecialProblems,
  hourWords,
  hoursOf,
  isDayChanged,
  isDayFree,
  isWeekChanged,
  openHours,
  removeDayWords,
  removeSpecialWords,
  specialChoiceHint,
  specialDateHint,
  specialOf,
  specialProblems,
  startsFor,
  stretchWords,
  typedDayOf,
  typedWeekOf,
  weekBodyOf,
  whoPlaysWords,
  withStretch,
  withStretchChange,
  withWeekday,
  withoutStretch,
  type TypedDay,
} from "./week-form-words.ts";

const NIGHT = "clk_night";
const DAYTIME = "clk_daytime";

/** A day's 24 hours from what plays from which hour on: `hours([0, NIGHT], [6, DAYTIME])`. */
const hours = (...stretches: readonly [number, string | null][]): (string | null)[] =>
  Array.from({ length: 24 }, (_, hour) => stretches.findLast(([from]) => from <= hour)?.[1] ?? null);

const day = (id: string, name: string, ...stretches: readonly [number, string | null][]): DayTemplate => ({
  id,
  name,
  hours: hours(...stretches),
});

const WEEKDAY = day("day_weekday", "Weekday", [0, DAYTIME]);
const WEEKEND = day("day_weekend", "Weekend", [0, NIGHT], [7, DAYTIME], [19, NIGHT]);

/** Mon to Fri play Weekday, the weekend plays nothing; Friday 25 December 2026 plays Weekend. */
const programme = {
  dayTemplates: [WEEKDAY, WEEKEND],
  week: [WEEKDAY.id, WEEKDAY.id, WEEKDAY.id, WEEKDAY.id, WEEKDAY.id, null, null],
  specialDays: [{ day: "2026-12-25", templateId: WEEKEND.id }],
};

const starts = (typed: TypedDay): [number, string][] =>
  typed.stretches.map((stretch) => [stretch.from, stretch.clockId]);

describe("a day in the form", () => {
  test("is read as stretches: the same clock in hours that follow each other is one", () => {
    const typed = typedDayOf(WEEKEND);
    expect(typed.name).toBe("Weekend");
    expect(starts(typed)).toEqual([
      [0, NIGHT],
      [7, DAYTIME],
      [19, NIGHT],
    ]);
    expect(new Set(typed.stretches.map((stretch) => stretch.key)).size).toBe(3);
    // Hours without a clock are a stretch as well.
    expect(starts(typedDayOf(day("d", "Half", [0, null], [12, DAYTIME])))).toEqual([
      [0, ""],
      [12, DAYTIME],
    ]);
    expect(hoursOf(typed)).toEqual(WEEKEND.hours);
  });

  test("starts as one stretch over all of it, with no clock yet", () => {
    const typed = blankDay();
    expect(starts(typed)).toEqual([[0, ""]]);
    expect(hoursOf(typed)).toEqual(hours([0, null]));
    expect(openHours(typed)).toBe(24);
    expect(dayProblems(typed)).toEqual({ name: "Give the day a name." });
    expect(dayProblems({ ...typed, name: "  " })).toEqual({ name: "Give the day a name." });
    expect(dayProblems({ ...typed, name: "Sunday" })).toEqual({});
  });

  test("gets one more stretch from the first free hour after the last one's start", () => {
    const one = withStretch(typedDayOf(WEEKDAY));
    expect(starts(one)).toEqual([
      [0, DAYTIME],
      [1, ""],
    ]);
    const weekend = withStretch(typedDayOf(WEEKEND));
    expect(starts(weekend).at(-1)).toEqual([20, ""]);
    expect(new Set(weekend.stretches.map((stretch) => stretch.key)).size).toBe(4);
  });

  test("gets it from the last free hour once a stretch starts at 23:00, and none when every hour starts one", () => {
    const late = typedDayOf(day("d", "Late", [0, DAYTIME], [23, NIGHT]));
    expect(starts(withStretch(late))).toEqual([
      [0, DAYTIME],
      [22, ""],
      [23, NIGHT],
    ]);
    let full = blankDay();
    for (let hour = 1; hour < 24; hour += 1) full = withStretch(full);
    expect(full.stretches.map((stretch) => stretch.from)).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    expect(canAddStretch(full)).toBe(false);
    expect(withStretch(full)).toBe(full);
    expect(canAddStretch(late)).toBe(true);
  });

  test("a stretch that gets another start moves to its place in the day and keeps its key", () => {
    const typed = withStretch(typedDayOf(WEEKEND));
    const added = typed.stretches.at(-1);
    if (added === undefined) throw new Error("no stretch was added");
    const moved = withStretchChange(typed, added.key, { from: 9, clockId: DAYTIME });
    expect(starts(moved)).toEqual([
      [0, NIGHT],
      [7, DAYTIME],
      [9, DAYTIME],
      [19, NIGHT],
    ]);
    expect(moved.stretches[2]?.key).toBe(added.key);
    // Two stretches of one clock side by side are the day it was.
    expect(hoursOf(moved)).toEqual(WEEKEND.hours);
    expect(isDayChanged(WEEKEND, moved)).toBe(false);
  });

  test("a start another stretch has is not taken, and the first stretch keeps midnight", () => {
    const typed = typedDayOf(WEEKEND);
    const [first, second] = typed.stretches;
    if (first === undefined || second === undefined) throw new Error("the day has no stretches");
    expect(startsFor(typed, second.key)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23,
    ]);
    expect(starts(withStretchChange(typed, second.key, { from: 19 }))).toEqual(starts(typed));
    expect(starts(withStretchChange(typed, second.key, { from: 0 }))).toEqual(starts(typed));
    expect(starts(withStretchChange(typed, second.key, { from: 24 }))).toEqual(starts(typed));
    expect(starts(withStretchChange(typed, first.key, { from: 3, clockId: DAYTIME }))).toEqual([
      [0, DAYTIME],
      [7, DAYTIME],
      [19, NIGHT],
    ]);
  });

  test("without a stretch the one before it plays on; without the first the next one starts the day", () => {
    const typed = typedDayOf(WEEKEND);
    const [first, second] = typed.stretches;
    if (first === undefined || second === undefined) throw new Error("the day has no stretches");
    expect(starts(withoutStretch(typed, second.key))).toEqual([
      [0, NIGHT],
      [19, NIGHT],
    ]);
    expect(starts(withoutStretch(typed, first.key))).toEqual([
      [0, DAYTIME],
      [19, NIGHT],
    ]);
    const only = typedDayOf(WEEKDAY);
    expect(withoutStretch(only, only.stretches[0]?.key ?? "")).toBe(only);
    expect(withoutStretch(typed, "nobody")).toBe(typed);
  });

  test("says what each stretch covers", () => {
    const typed = typedDayOf(WEEKEND);
    expect(typed.stretches.map((stretch) => stretchWords(typed, stretch.key))).toEqual([
      "until 07:00 · 7 hours",
      "until 19:00 · 12 hours",
      "until midnight · 5 hours",
    ]);
    const short = withStretchChange(typed, typed.stretches[2]?.key ?? "", { from: 23 });
    expect(stretchWords(short, short.stretches[2]?.key ?? "")).toBe("until midnight · 1 hour");
    expect(hourWords(6)).toBe("06:00");
    expect(hourWords(23)).toBe("23:00");
  });

  test("is sent whole, and only when it differs from the day it was", () => {
    const typed = typedDayOf(WEEKEND);
    expect(isDayChanged(WEEKEND, typed)).toBe(false);
    expect(isDayChanged(WEEKEND, { ...typed, name: " Weekend " })).toBe(false);
    expect(isDayChanged(WEEKEND, { ...typed, name: "Sunday" })).toBe(true);
    const later = withStretchChange(typed, typed.stretches[1]?.key ?? "", { from: 8 });
    expect(isDayChanged(WEEKEND, later)).toBe(true);
    expect(dayBodyOf({ ...later, name: " Sunday " })).toEqual({
      name: "Sunday",
      hours: hours([0, NIGHT], [8, DAYTIME], [19, NIGHT]),
    });
    const open = withStretchChange(typed, typed.stretches[0]?.key ?? "", { clockId: "" });
    expect(openHours(open)).toBe(7);
    expect(dayBodyOf(open).hours.slice(0, 8)).toEqual([null, null, null, null, null, null, null, DAYTIME]);
  });

  test("offers the clocks in use, and one put away or gone only where the stretch has it", () => {
    const clocks = [
      { id: NIGHT, name: "Night", archived: false },
      { id: DAYTIME, name: "Daytime", archived: false },
      { id: "clk_old", name: "Old breakfast", archived: true },
    ];
    expect(clockChoices(clocks, "")).toEqual([
      { id: DAYTIME, name: "Daytime" },
      { id: NIGHT, name: "Night" },
    ]);
    expect(clockChoices(clocks, "clk_old").map((choice) => choice.name)).toEqual([
      "Daytime",
      "Night",
      "Old breakfast (archived)",
    ]);
    expect(clockChoices(clocks, "clk_gone")[0]).toEqual({ id: "clk_gone", name: "A clock that is gone" });
  });

  test("says who plays it, and what saving it does to the hours", () => {
    expect(whoPlaysWords(WEEKDAY.id, programme)).toBe("Monday to Friday play this day.");
    expect(whoPlaysWords(WEEKEND.id, programme)).toBe("1 special day plays this day.");
    expect(whoPlaysWords("day_free", programme)).toBeNull();
    const all = { ...programme, week: programme.week.map(() => WEEKEND.id) };
    expect(whoPlaysWords(WEEKEND.id, all)).toBe("Every day of the week plays this day, and so does 1 special day.");
    const sunday = {
      week: [null, null, null, null, null, null, WEEKEND.id],
      specialDays: [...programme.specialDays, { day: "2026-12-26", templateId: WEEKEND.id }],
    };
    expect(whoPlaysWords(WEEKEND.id, sunday)).toBe("Sunday plays this day, and so do 2 special days.");
    expect(whoPlaysWords(WEEKEND.id, { ...sunday, week: programme.week })).toBe("2 special days play this day.");

    expect(daySavingWords(WEEKDAY, programme)).toBe(
      "Monday to Friday play this day. Hours that are planned already keep their plan; what is generated from now on follows the day as it is saved.",
    );
    expect(daySavingWords({ id: "day_free" }, programme)).toBe(
      "Neither the week nor a special day names this day, so no hour changes with it.",
    );
    expect(daySavingWords(undefined, programme)).toBe(
      "Once it is made, the week or a special day can name it; until then nothing plays it.",
    );
    expect([daySaveWords(true, false), daySaveWords(true, true)]).toEqual(["Make the day", "Making the day…"]);
    expect([daySaveWords(false, false), daySaveWords(false, true)]).toEqual(["Save", "Saving…"]);
  });

  test("can be removed only while nothing plays it", () => {
    expect(isDayFree(WEEKDAY.id, programme)).toBe(false);
    expect(isDayFree(WEEKEND.id, programme)).toBe(false);
    expect(isDayFree(WEEKEND.id, { ...programme, specialDays: [] })).toBe(true);
    expect(removeDayWords(WEEKEND)).toEqual({
      question: 'Remove "Weekend"?',
      said: "Nothing plays this day, so no hour changes. It is gone for good: a day is not archived.",
      yes: "Remove",
      doing: "Removing…",
    });
  });
});

describe("the week in the form", () => {
  test("holds a choice per weekday and is sent as seven days", () => {
    const typed = typedWeekOf(programme.week);
    expect(typed).toEqual([WEEKDAY.id, WEEKDAY.id, WEEKDAY.id, WEEKDAY.id, WEEKDAY.id, "", ""]);
    expect(weekBodyOf(typed)).toEqual(programme.week);
    expect(isWeekChanged(programme.week, typed)).toBe(false);
    const weekend = withWeekday(withWeekday(typed, 5, WEEKEND.id), 6, WEEKEND.id);
    expect(isWeekChanged(programme.week, weekend)).toBe(true);
    expect(weekBodyOf(weekend).slice(4)).toEqual([WEEKDAY.id, WEEKEND.id, WEEKEND.id]);
    expect(weekBodyOf(withWeekday(weekend, 0, ""))[0]).toBeNull();
    // A week that came short still has its seven days.
    expect(typedWeekOf([WEEKDAY.id])).toEqual([WEEKDAY.id, "", "", "", "", "", ""]);
    expect(weekBodyOf([WEEKDAY.id])).toHaveLength(7);
    expect(weekSaving("en")).toContain("keep their plan");
  });

  test("offers the station's days, and one that is gone only where it is chosen", () => {
    expect(dayChoices(programme.dayTemplates, "")).toEqual([
      { id: WEEKDAY.id, name: "Weekday" },
      { id: WEEKEND.id, name: "Weekend" },
    ]);
    expect(dayChoices(programme.dayTemplates, WEEKEND.id)).toHaveLength(2);
    expect(dayChoices(programme.dayTemplates, "day_gone")[0]).toEqual({ id: "day_gone", name: "A day that is gone" });
  });
});

describe("a special day in the form", () => {
  const today = "2026-12-14";

  test("needs a date that is not over and a day to play", () => {
    expect(specialProblems(blankSpecial(), today)).toEqual({
      day: "Choose a date.",
      templateId: "Choose the day it plays.",
    });
    expect(specialProblems({ day: "2026-12-13", templateId: WEEKEND.id }, today)).toEqual({ day: "That day is over." });
    expect(specialProblems({ day: "2026-02-30", templateId: WEEKEND.id }, today)).toEqual({
      day: "That is not a date.",
    });
    const good = { day: today, templateId: WEEKEND.id };
    expect(specialProblems(good, today)).toEqual({});
    expect(hasSpecialProblems(specialProblems(good, today))).toBe(false);
    expect(hasSpecialProblems(specialProblems(blankSpecial(), today))).toBe(true);
    expect(specialOf(good)).toEqual(good);
    expect(specialOf({ day: today, templateId: "" })).toBeNull();
    expect(specialOf({ day: "", templateId: WEEKEND.id })).toBeNull();
  });

  test("says what the date plays as things stand", () => {
    expect(specialDateHint("", programme)).toBeUndefined();
    expect(specialDateHint("2026-12-24", programme)).toBe('A Thursday, which plays "Weekday" in the week.');
    expect(specialDateHint("2026-12-26", programme)).toBe(
      "A Saturday, which has no day in the week: nothing is planned for it as things stand.",
    );
    expect(specialDateHint("2026-12-25", programme)).toBe(
      'A special day already, playing "Weekend": saving changes it.',
    );
    expect(specialChoiceHint({ day: "2026-12-24", templateId: WEEKDAY.id }, programme)).toBe(
      "That is what a Thursday plays anyway.",
    );
    expect(specialChoiceHint({ day: "2026-12-24", templateId: WEEKEND.id }, programme)).toBeUndefined();
    expect(specialChoiceHint({ day: "2026-12-26", templateId: WEEKEND.id }, programme)).toBeUndefined();
    expect(specialChoiceHint({ day: "", templateId: WEEKDAY.id }, programme)).toBeUndefined();
  });

  test("says what the date plays once it is taken out", () => {
    expect(removeSpecialWords({ day: "2026-12-25" }, programme)).toEqual({
      question: "Take Fri 25 Dec 2026 out of the special days?",
      said: 'It plays "Weekday" again, as every Friday. Hours that are planned already keep their plan.',
      yes: "Take it out",
      doing: "Taking it out…",
    });
    expect(removeSpecialWords({ day: "2026-12-26" }, programme).said).toBe(
      "Nothing is planned for it then: a Saturday has no day in the week. Hours that are planned already keep their plan.",
    );
  });
});
