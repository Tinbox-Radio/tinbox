import { describe, expect, test } from "bun:test";
import type { Rules } from "../api/programme.ts";
import { ruleRows } from "./clock-words.ts";
import {
  hasRulesProblems,
  isRulesChanged,
  MAX_SEPARATION_MIN,
  MAX_SPREAD_PCT,
  RULES_SAVING,
  rulesOf,
  rulesProblems,
  separationHint,
  shownRules,
  SPREAD_HINT,
  typedRulesOf,
  type TypedRules,
} from "./rules-form-words.ts";

const rules: Rules = { artistSeparationMin: 60, titleSeparationMin: 120, rotationSpreadPct: 10, enforceDayParts: true };
const typed: TypedRules = { artist: "60", title: "120", spread: "10", dayParts: true };

describe("the rules as a form", () => {
  test("opens with what is set, and says the same back", () => {
    expect(typedRulesOf(rules)).toEqual(typed);
    expect(rulesOf(typed)).toEqual(rules);
    expect(isRulesChanged(rules, typed)).toBe(false);
  });

  test("a number may have spaces around it and zeros before it; it is the number that counts", () => {
    expect(rulesOf({ ...typed, artist: " 090 " })).toEqual({ ...rules, artistSeparationMin: 90 });
    expect(isRulesChanged(rules, { ...typed, artist: " 060 " })).toBe(false);
    expect(isRulesChanged(rules, { ...typed, artist: "61" })).toBe(true);
    expect(isRulesChanged(rules, { ...typed, dayParts: false })).toBe(true);
    expect(isRulesChanged(rules, { ...typed, spread: "0" })).toBe(true);
  });

  test("0 switches a separation off and makes the rotation strict", () => {
    const off = rulesOf({ artist: "0", title: "0", spread: "0", dayParts: false });
    expect(off).toEqual({
      artistSeparationMin: 0,
      titleSeparationMin: 0,
      rotationSpreadPct: 0,
      enforceDayParts: false,
    });
    expect(rulesProblems({ artist: "0", title: "0", spread: "0", dayParts: false })).toEqual({});
  });

  test("what is not whole minutes, or lies past what the API takes, is said at its field", () => {
    const minutes = `Give whole minutes, from 0 to 10,080 (a week). 0 switches the rule off.`;
    for (const wrong of ["", "  ", "1.5", "1,5", "-1", "an hour", "1:30", "9e2", String(MAX_SEPARATION_MIN + 1)]) {
      expect(rulesProblems({ ...typed, artist: wrong })).toEqual({ artist: minutes });
      expect(rulesProblems({ ...typed, title: wrong })).toEqual({ title: minutes });
      expect(rulesOf({ ...typed, artist: wrong })).toBeNull();
    }
    expect(rulesProblems({ ...typed, artist: String(MAX_SEPARATION_MIN) })).toEqual({});
    const percent = "Give a whole number from 0 to 50. 0 always plays the song that has rested longest.";
    for (const wrong of ["", "ten", "12.5", "-5", String(MAX_SPREAD_PCT + 1), "10 %"]) {
      expect(rulesProblems({ ...typed, spread: wrong })).toEqual({ spread: percent });
      expect(rulesOf({ ...typed, spread: wrong })).toBeNull();
    }
    expect(rulesProblems({ ...typed, spread: String(MAX_SPREAD_PCT) })).toEqual({});
    expect(hasRulesProblems({})).toBe(false);
    expect(hasRulesProblems(rulesProblems({ ...typed, title: "x", spread: "y" }))).toBe(true);
  });

  test("under a field stands what the number means, in hours where that reads better", () => {
    expect(separationHint("120")).toBe("2 hours. 0 switches the rule off.");
    expect(separationHint("90")).toBe("90 minutes. 0 switches the rule off.");
    expect(separationHint("1")).toBe("1 minute. 0 switches the rule off.");
    expect(separationHint("0")).toBe("Off.");
    expect(separationHint("soon")).toBe("In minutes. 0 switches the rule off.");
    expect(SPREAD_HINT).toBe("In percent, at most 50. 0 always plays the song that has rested longest.");
  });

  test("the table shows the form while every number can be read, and what is set until then", () => {
    expect(shownRules(rules, { ...typed, artist: "180", dayParts: false })).toEqual({
      ...rules,
      artistSeparationMin: 180,
      enforceDayParts: false,
    });
    expect(ruleRows(shownRules(rules, { ...typed, artist: "180" }))[0]?.value).toBe("3 hours apart");
    // One field that cannot be read does not blank the others.
    expect(shownRules(rules, { ...typed, artist: "", title: "30", spread: "0" })).toEqual({
      ...rules,
      titleSeparationMin: 30,
      rotationSpreadPct: 0,
    });
  });

  test("saving says what it does to the hours", () => {
    expect(RULES_SAVING).toBe(
      "Hours that are planned already keep their songs; what is generated from now on is picked by the rules as they are saved.",
    );
  });
});
