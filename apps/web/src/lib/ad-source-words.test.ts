import { describe, expect, test } from "bun:test";
import type { AdSource, SourceDay } from "../api/ad-sources.ts";
import type { Programme } from "../api/programme.ts";
import {
  breakWords,
  changesBreaks,
  dayRows,
  dayStanding,
  filledTypes,
  heldWords,
  isSourceChanged,
  mappingRows,
  nextWaited,
  nthWords,
  problemWords,
  receivedWords,
  removeWords,
  sourceBodyOf,
  sourceFileProblem,
  sourceProblems,
  typeChoices,
  typedSourceOf,
  withBreak,
} from "./ad-source-words.ts";

type Type = Programme["breakTypes"][string];
const type = (name: string, adSourceId: string | null, archived = false): Type => ({
  name,
  adSourceId,
  archived,
  expectedMs: 0,
  lengthMs: 0,
  maxSpots: null,
  maxMs: null,
  positions: [],
  opensWith: null,
  closesWith: null,
});
const types: Programme["breakTypes"] = {
  top: type("Top of the hour", null),
  net: type("Network", "src_a"),
  other: type("Regional", "src_b"),
  old: type("Old", null, true),
};
const source: AdSource = {
  id: "src_a",
  name: "Network ads",
  format: "onair_spots",
  breaks: [
    { key: "42", breakTypeId: "net", ordinal: 1 },
    { key: "15", breakTypeId: "net", ordinal: 0 },
  ],
};
const day = (on: string, problems: SourceDay["problems"] = []): SourceDay => ({
  day: on,
  receivedAt: "2026-12-14T08:00:00.000Z",
  sha256: "0".repeat(64),
  fileName: "a.asc",
  breaks: 2,
  spots: 3,
  problems,
});

describe("a source's breaks", () => {
  test("say which break of the hour, by name, in the order of the file", () => {
    expect(nthWords(0, "en")).toBe("the first of the hour");
    expect(nthWords(11, "en")).toBe("break 12 of the hour");
    expect(breakWords({ breakTypeId: "gone", ordinal: 0 }, types, "en")).toBe(
      "A break type that is gone, the first of the hour",
    );
    expect(mappingRows(source, types, "en")).toEqual([
      { key: "15", stands: "Network, the first of the hour" },
      { key: "42", stands: "Network, the second of the hour" },
    ]);
    expect(filledTypes(source, types)).toEqual(["Network"]);
  });
});

describe("what a day's file held that will not play", () => {
  test("is said in a sentence each, with the hour on the station's clock", () => {
    expect(problemWords({ kind: "bad_line", line: 3, text: "x" }, types, "en")).toBe(
      "Line 3 is not laid out as the planner's lines are: “x”.",
    );
    expect(problemWords({ kind: "unmapped_break", key: "55", spots: 2, hour: 10, minute: 55 }, types, "en")).toBe(
      "10:55: the source's break “55” stands for none of the station's ad breaks, so its 2 spots do not play. Add the name to the source.",
    );
    expect(
      problemWords(
        { kind: "no_break_in_clock", breakTypeId: "net", ordinal: 0, spots: 1, hour: 8, minute: 3 },
        types,
        "en",
      ),
    ).toBe("08:03: the clock of that hour has no Network, the first of the hour, so its spot has nowhere to play.");
    expect(
      problemWords({ kind: "break_twice", breakTypeId: "net", ordinal: 1, spots: 3, hour: 9, minute: 42 }, types, "en"),
    ).toBe("09:42: a second break of the file lands on Network, the second of the hour; its 3 spots are left out.");
    expect(
      problemWords(
        {
          kind: "over_limit",
          breakTypeId: "net",
          limit: "length",
          allowed: 120_000,
          planned: 130_000,
          hour: 7,
          minute: 15,
        },
        types,
        "en",
      ),
    ).toBe("07:15: Network holds 2:10 where 2:00 may. They play all the same: they were sold.");
    expect(problemWords({ kind: "other" }, types, "en")).toBe(
      "Something in the file this page has no words for; the rest plays as it stands.",
    );
  });

  test("names whose an unknown spot is only where the API said it", () => {
    const at = { kind: "unknown_spot" as const, code: "CP1", title: "Sale", hour: 8, minute: 3 };
    expect(problemWords(at, types, "en")).toBe(
      "08:03: no spot of the library has the code CP1 (“Sale”). Give the spot that code in the library and upload the file again.",
    );
    expect(problemWords({ ...at, advertiser: "Somebody" }, types, "en")).toContain("(“Sale”, for Somebody)");
  });
});

describe("a source's days", () => {
  test("are today and the six after it, each with its file if it came", () => {
    const rows = dayRows("2026-12-14", [day("2026-12-15"), day("2026-12-25")], "en");
    expect(rows.map((row) => row.day)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    expect(rows[1]?.came?.day).toBe("2026-12-15");
    expect(nextWaited(rows, "2026-12-14")).toBe("2026-12-14");
    expect(
      nextWaited(
        dayRows(
          "2026-12-14",
          rows.map((row) => day(row.day)),
          "en",
        ),
        "2026-12-14",
      ),
    ).toBe("2026-12-14");
  });

  test("stand as waited for, in, or in with things to look at", () => {
    expect(dayStanding({ day: "d", said: "", came: null }, "en")).toEqual({ word: "Waited for", tone: "neutral" });
    expect(dayStanding({ day: "d", said: "", came: day("d") }, "en")).toEqual({ word: "In", tone: "ok" });
    expect(dayStanding({ day: "d", said: "", came: day("d", [{ kind: "other" }]) }, "en")).toEqual({
      word: "In, 1 thing to look at",
      tone: "warning",
    });
    expect(heldWords({ breaks: 1, spots: 1 }, "en")).toBe("1 ad break, 1 spot");
    expect(heldWords({ breaks: 0, spots: 0 }, "en")).toBe("No ads that day");
  });

  test("a file sent in says what it held and what it changed", () => {
    expect(receivedWords({ day: "2026-12-15", breaks: 2, spots: 3, hoursChanged: 0 }, "en")).toBe(
      "The file for Tue 15 Dec 2026 is in: 2 ad breaks, 3 spots. No hour changed: the file says what stood there already.",
    );
    expect(receivedWords({ day: "2026-12-15", breaks: 2, spots: 3, hoursChanged: 4 }, "en")).toContain(
      "4 hours to come changed.",
    );
    expect(sourceFileProblem(null, "en")).toBe("Choose the day's file to upload.");
    expect(sourceFileProblem({ size: 1024 * 1024 + 1 }, "en")).toBe(
      "The file is larger than a day's file can be (1 MB).",
    );
    expect(sourceFileProblem({ size: 0 }, "en")).toBeNull();
  });
});

describe("the form that sets a source up", () => {
  test("opens with the source, in the order of the file, and says the same back", () => {
    const typed = typedSourceOf(source);
    expect(typed.breaks.map((entry) => [entry.key, entry.nth])).toEqual([
      ["15", "1"],
      ["42", "2"],
    ]);
    expect(isSourceChanged(source, typed)).toBe(false);
    expect(changesBreaks(source, typed)).toBe(false);
    expect(sourceBodyOf(typed)?.breaks).toEqual([
      { key: "15", breakTypeId: "net", ordinal: 0 },
      { key: "42", breakTypeId: "net", ordinal: 1 },
    ]);
  });

  test("offers the break types Tinbox plans and its own, never another source's or one put away", () => {
    expect(typeChoices(types, "src_a", { breaks: [] }, "en")).toEqual([
      { id: "net", name: "Network", note: null },
      { id: "top", name: "Top of the hour", note: null },
    ]);
    // What the form names already stays a choice, said for what it is.
    const named = withBreak(withBreak({ name: "", format: "onair_spots", breaks: [] }, "other"), "old");
    expect(typeChoices(types, "src_a", named, "en").map((choice) => [choice.id, choice.note])).toEqual([
      ["net", null],
      ["old", "archived"],
      ["other", "filled by another source"],
      ["top", null],
    ]);
  });

  test("says what keeps it from being saved, at the field and the break it is about", () => {
    const typed = withBreak(typedSourceOf(source), "net");
    expect(sourceProblems({ ...typed, name: " " }).name).toBe("Give the source a name, such as the planner's.");
    const problems = sourceProblems(typed);
    expect(problems.breaks[2]?.key).toBe(
      "Give the name the source's file gives this break, such as 03 for a break at minute 3.",
    );
    // The new break stands for the first of the hour, which "15" stands for already.
    expect(problems.breaks[2]?.row).toBe("Two names stand for the same ad break.");
    const twice = typed.breaks.map((entry) => (entry.row === 2 ? { ...entry, key: "15", nth: "3" } : entry));
    expect(sourceProblems({ ...typed, breaks: twice }).breaks[2]).toEqual({ key: "This name is listed twice." });
    const fine = typed.breaks.map((entry) => (entry.row === 2 ? { ...entry, key: " 55 ", nth: "3" } : entry));
    expect(sourceProblems({ ...typed, breaks: fine })).toEqual({ breaks: {} });
    expect(sourceBodyOf({ ...typed, breaks: fine })?.breaks.at(-1)).toEqual({
      key: "55",
      breakTypeId: "net",
      ordinal: 2,
    });
    expect(changesBreaks(source, { ...typed, breaks: fine })).toBe(true);
    for (const nth of ["0", "61", "one", ""]) {
      const wrong = typed.breaks.map((entry) => (entry.row === 2 ? { ...entry, key: "55", nth } : entry));
      expect(sourceProblems({ ...typed, breaks: wrong }).breaks[2]?.nth).toBe("Give a whole number from 1 to 60.");
      expect(sourceBodyOf({ ...typed, breaks: wrong })).toBeNull();
    }
  });

  test("another name alone changes the source and not its breaks", () => {
    const typed = { ...typedSourceOf(source), name: "Network" };
    expect(isSourceChanged(source, typed)).toBe(true);
    expect(changesBreaks(source, typed)).toBe(false);
  });

  test("removing it says which break types go back to Tinbox's planner", () => {
    expect(removeWords(source, ["Network"], "en").said).toContain("Network goes back to Tinbox's planner");
    expect(removeWords(source, ["A", "B"], "en").said).toContain(
      "A and B go back to Tinbox's planner, which plans the campaigns into them",
    );
    expect(removeWords(source, [], "en").said).toContain("It fills no break type.");
  });
});
