import { describe, expect, test } from "bun:test";
import type { Category } from "../api/library.ts";
import type { PlayoutSettings } from "../api/playout.ts";
import {
  categoryHint,
  emergencyChoices,
  hasPlayoutProblems,
  isPlayoutChanged,
  levelWords,
  playoutOf,
  playoutProblems,
  playoutRows,
  typedPlayoutOf,
} from "./playout-words.ts";

const standard: PlayoutSettings = { loudnessLufs: -18, peakCeilingDbtp: -1, emergencyCategoryId: null };
const categories: Category[] = [
  { id: "music", parentId: null, name: "Music", items: 0 },
  { id: "gold", parentId: "music", name: "Gold", items: 12 },
  { id: "hits", parentId: "music", name: "Hits", items: 80 },
  { id: "empty", parentId: null, name: "Jingles", items: 0 },
];

describe("a level in words", () => {
  test("has a minus sign that is one, and a tenth only where there is one", () => {
    expect(levelWords(-18, "LUFS")).toBe("−18 LUFS");
    expect(levelWords(-18.5, "LUFS")).toBe("−18.5 LUFS");
    expect(levelWords(-0.04, "dBTP")).toBe("0 dBTP");
    expect(levelWords(-1.26, "dBTP")).toBe("−1.3 dBTP");
  });
});

describe("how the box plays, as a form", () => {
  test("opens with what is set, and says the same back", () => {
    const typed = typedPlayoutOf(standard);
    expect(typed).toEqual({ loudness: "−18", ceiling: "−1", category: "" });
    expect(playoutOf(typed)).toEqual(standard);
    expect(isPlayoutChanged(standard, typed)).toBe(false);
    expect(typedPlayoutOf({ ...standard, peakCeilingDbtp: 0, emergencyCategoryId: "gold" })).toEqual({
      loudness: "−18",
      ceiling: "0",
      category: "gold",
    });
  });

  test("takes a level as people type it: either minus, a comma or a point, the unit after it", () => {
    const typed = typedPlayoutOf(standard);
    expect(playoutOf({ ...typed, loudness: " -23 " })?.loudnessLufs).toBe(-23);
    expect(playoutOf({ ...typed, loudness: "–16,5" })?.loudnessLufs).toBe(-16.5);
    expect(playoutOf({ ...typed, loudness: "−14 LUFS" })?.loudnessLufs).toBe(-14);
    expect(playoutOf({ ...typed, ceiling: "-0" })?.peakCeilingDbtp).toBe(0);
    expect(playoutOf({ ...typed, ceiling: "-2 dBTP" })?.peakCeilingDbtp).toBe(-2);
  });

  test("refuses what is not a level within the API's bounds, at the field it is about", () => {
    const typed = typedPlayoutOf(standard);
    for (const loudness of ["18", "-4", "-41", "-18.25", "loud", ""]) {
      const problems = playoutProblems({ ...typed, loudness }, categories);
      expect(problems.loudness).toBe("Give a level from −40 to −5 LUFS, to a tenth, such as −18.");
      expect(hasPlayoutProblems(problems)).toBe(true);
      expect(playoutOf({ ...typed, loudness })).toBeNull();
    }
    for (const ceiling of ["1", "-21", "-1.05"]) {
      expect(playoutProblems({ ...typed, ceiling }, categories).ceiling).toBe(
        "Give a level from −20 to 0 dBTP, to a tenth, such as −1.",
      );
    }
    expect(playoutProblems({ ...typed, loudness: "-40", ceiling: "-20" }, categories)).toEqual({});
    expect(playoutProblems({ ...typed, loudness: "-5", ceiling: "0" }, categories)).toEqual({});
  });

  test("a category with nothing in it or below it would leave the box nothing to fall back on", () => {
    const typed = typedPlayoutOf(standard);
    expect(playoutProblems({ ...typed, category: "empty" }, categories).category).toBe(
      "Jingles holds nothing yet: the emergency list would be empty. Choose one that holds songs.",
    );
    // Music holds nothing itself, but what lies below it counts.
    expect(playoutProblems({ ...typed, category: "music" }, categories)).toEqual({});
    expect(playoutOf({ ...typed, category: "gold" })).toEqual({ ...standard, emergencyCategoryId: "gold" });
    expect(isPlayoutChanged(standard, { ...typed, category: "gold" })).toBe(true);
  });

  test("what cannot be read is a change", () => {
    expect(isPlayoutChanged(standard, { ...typedPlayoutOf(standard), loudness: "x" })).toBe(true);
  });
});

describe("the categories to draw from", () => {
  test("are in the order of the tree, each with what it lies under and what lies below it counted", () => {
    expect(emergencyChoices(categories)).toEqual([
      { id: "empty", name: "Jingles", items: 0 },
      { id: "music", name: "Music", items: 92 },
      { id: "gold", name: "Music / Gold", items: 12 },
      { id: "hits", name: "Music / Hits", items: 80 },
    ]);
  });

  test("the field says what the choice holds", () => {
    expect(categoryHint({ category: "" }, categories)).toBe(
      "60 songs drawn from all the songs of the library, anew every Monday.",
    );
    expect(categoryHint({ category: "gold" }, categories)).toBe("Music / Gold holds 12 items with what lies below it.");
    expect(categoryHint({ category: "gone" }, categories)).toBe(
      "This category is no longer in the library: choose another.",
    );
  });
});

describe("the settings in the table", () => {
  test("say each what it does to what plays", () => {
    const rows = playoutRows(standard, categories);
    expect(rows.map((row) => [row.name, row.value])).toEqual([
      ["Loudness", "−18 LUFS"],
      ["Peak ceiling", "−1 dBTP"],
      ["Emergency list", "The whole library"],
    ]);
    expect(rows[0]?.means).toContain("−18 LUFS on average");
    expect(rows[1]?.means).toContain("No peak goes above −1 dBTP.");
    expect(rows[2]?.means).toContain("60 songs are drawn anew every Monday from all the songs of the library.");
  });

  test("a category is said by its place in the tree, and how few items it has when they are few", () => {
    const [, , few] = playoutRows({ ...standard, emergencyCategoryId: "gold" }, categories);
    expect(few?.value).toBe("Music / Gold");
    expect(few?.means).toContain(
      "from Music / Gold and the categories below it. It holds 12 items, so they come round more often.",
    );
    const [, , many] = playoutRows({ ...standard, emergencyCategoryId: "hits" }, categories);
    expect(many?.means).toMatch(/below it\.$/u);
    const [, , none] = playoutRows({ ...standard, emergencyCategoryId: "empty" }, categories);
    expect(none?.means).toContain("It holds nothing now: the box has no songs to fall back on.");
  });

  test("a category that is gone is said as such, never by its id", () => {
    const [, , gone] = playoutRows({ ...standard, emergencyCategoryId: "cat_x" }, categories);
    expect(gone?.value).toBe("A category that is gone");
    expect(gone?.means).not.toContain("cat_x");
  });
});
