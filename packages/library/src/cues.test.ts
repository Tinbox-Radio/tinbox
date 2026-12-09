import { describe, expect, test } from "bun:test";
import { cuesAfterAnalysis, type ItemCues } from "./cues.ts";

const none: ItemCues = {
  cueInMs: null,
  introMs: null,
  outroMs: null,
  segueMs: null,
  cueOutMs: null,
  cueSource: null,
};
const analysed = { inMs: 120, segueMs: 201_500, outMs: 204_000 };

describe("cuesAfterAnalysis", () => {
  test("an item without cue points gets the analysed ones", () => {
    expect(cuesAfterAnalysis(none, analysed)).toEqual({
      cueInMs: 120,
      introMs: null,
      outroMs: null,
      segueMs: 201_500,
      cueOutMs: 204_000,
      cueSource: "analysis",
    });
  });

  test.each(["import", "manual"] as const)("cue points from %s are never touched", (cueSource) => {
    const set: ItemCues = { ...none, cueInMs: 0, segueMs: 199_000, cueOutMs: 203_000, cueSource };
    expect(cuesAfterAnalysis(set, analysed)).toBeNull();
  });

  test("cue points the analysis made itself are renewed, and a hand-set intro inside them stays", () => {
    const earlier: ItemCues = {
      cueInMs: 100,
      introMs: 14_200,
      outroMs: 190_000,
      segueMs: 200_000,
      cueOutMs: 203_000,
      cueSource: "analysis",
    };
    expect(cuesAfterAnalysis(earlier, analysed)).toEqual({
      cueInMs: 120,
      introMs: 14_200,
      outroMs: 190_000,
      segueMs: 201_500,
      cueOutMs: 204_000,
      cueSource: "analysis",
    });
  });

  test("an intro or outro that falls outside the new start and end is dropped", () => {
    const earlier: ItemCues = { ...none, introMs: 50, outroMs: 205_000, cueSource: "analysis" };
    const next = cuesAfterAnalysis(earlier, analysed);
    expect(next?.introMs).toBeNull();
    expect(next?.outroMs).toBeNull();
  });

  test("the same analysis twice changes nothing", () => {
    const first = cuesAfterAnalysis(none, analysed);
    if (first === null) throw new Error("the first analysis sets cue points");
    expect(cuesAfterAnalysis(first, analysed)).toBeNull();
  });

  test("a silent or unreadable file gives no cue points and takes none away", () => {
    expect(cuesAfterAnalysis(none, null)).toBeNull();
    expect(cuesAfterAnalysis({ ...none, cueInMs: 0, cueOutMs: 1_000, cueSource: "analysis" }, null)).toBeNull();
  });

  test("an imported item with only an intro mark still gets its start, segue and end", () => {
    // 107 Radio Beach items came out of Caliope without a length, so without cue in and out.
    const introOnly: ItemCues = { ...none, introMs: 9_000, cueSource: "import" };
    expect(cuesAfterAnalysis(introOnly, analysed)).toEqual({
      cueInMs: 120,
      introMs: 9_000,
      outroMs: null,
      segueMs: 201_500,
      cueOutMs: 204_000,
      cueSource: "analysis",
    });
  });
});
