import { describe, expect, test } from "bun:test";
import type { Recipients } from "../api/monitoring.ts";
import {
  WANTS,
  WANTS_WORDS,
  chosenOf,
  choicesOf,
  defaultWords,
  sameChoices,
  savingWords,
  toldWords,
  withChoice,
} from "./recipient-words.ts";

const ada = { userId: "usr_ada", name: "Ada" };
const bo = { userId: "usr_bo", name: "Bo" };
const cy = { userId: "usr_cy", name: "Cy" };

/** Nobody is chosen: the owner and the admin are told of everything. */
const byDefault: Recipients = {
  recipients: [],
  told: [
    { ...ada, minSeverity: "warning" },
    { ...bo, minSeverity: "warning" },
  ],
  candidates: [ada, bo, cy],
};

const chosen: Recipients = {
  recipients: [{ ...cy, minSeverity: "error" }],
  told: [{ ...cy, minSeverity: "error" }],
  candidates: [ada, bo, cy],
};

describe("who is told about a station's alerts", () => {
  test("the form starts from who is told as things stand, everyone who could be in the API's order", () => {
    expect(choicesOf(byDefault).map((choice) => [choice.name, choice.wants])).toEqual([
      ["Ada", "warning"],
      ["Bo", "warning"],
      ["Cy", "none"],
    ]);
    expect(choicesOf(chosen).map((choice) => choice.wants)).toEqual(["none", "none", "error"]);
  });

  test("a choice changes one person, and only who is told is sent", () => {
    const form = withChoice(withChoice(choicesOf(byDefault), "usr_bo", "none"), "usr_cy", "error");
    expect(form.map((choice) => choice.wants)).toEqual(["warning", "none", "error"]);
    expect(chosenOf(form)).toEqual([
      { userId: "usr_ada", minSeverity: "warning" },
      { userId: "usr_cy", minSeverity: "error" },
    ]);
    expect(sameChoices(form, choicesOf(byDefault))).toBe(false);
    expect(
      sameChoices(withChoice(form, "usr_bo", "warning"), withChoice(choicesOf(byDefault), "usr_cy", "error")),
    ).toBe(true);
    expect(sameChoices(choicesOf(byDefault), choicesOf(byDefault).slice(1))).toBe(false);
  });

  test("while nobody is chosen it says who is told instead, and that it follows the roles", () => {
    expect(defaultWords(byDefault)).toBe(
      "Nobody is chosen for this station, so the organisation's owners and the station's admins hear of every alert, whoever they are at the time. That is Ada and Bo now. Saving a choice below fixes who is told.",
    );
    expect(defaultWords({ ...byDefault, told: [{ ...ada, minSeverity: "warning" }] })).toContain("That is Ada now.");
    expect(
      defaultWords({ ...byDefault, told: [ada, bo, cy].map((one) => ({ ...one, minSeverity: "warning" as const })) }),
    ).toContain("That is Ada, Bo and Cy now.");
    expect(defaultWords({ ...byDefault, told: [] })).toContain("so nobody is told.");
    expect(defaultWords(chosen)).toBeNull();
  });

  test("how many are told, in a line", () => {
    expect(toldWords(byDefault)).toBe("2 people are told");
    expect(toldWords(chosen)).toBe("1 person is told");
    expect(toldWords({ ...byDefault, told: [] })).toBe("Nobody is told");
  });

  test("nobody told at all cannot be chosen, and the form says what happens then", () => {
    const nobody = choicesOf(chosen).map((choice) => ({ ...choice, wants: "none" as const }));
    expect(chosenOf(nobody)).toEqual([]);
    expect(savingWords(nobody)).toContain("With nobody chosen, the organisation's owners and the station's admins");
    expect(savingWords(choicesOf(chosen))).toBeNull();
  });

  test("every choice has its words", () => {
    expect(WANTS.map((wants) => WANTS_WORDS[wants])).toEqual(["Not told", "Errors", "Warnings and errors"]);
  });
});
