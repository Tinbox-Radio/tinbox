import { describe, expect, test } from "bun:test";
import { proofOfPlay, type AiredPlay, type PlannedPlay } from "./proof.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A spot planned somewhere in an hour of the day. */
const planned = (ref: string, itemId: string, hour: number): PlannedPlay => ({
  ref,
  itemId,
  from: hour * HOUR,
  to: (hour + 1) * HOUR,
});
/** A play that started at a minute of an hour. */
const aired = (ref: string, itemId: string, hour: number, minute: number): AiredPlay => ({
  ref,
  itemId,
  at: hour * HOUR + minute * MINUTE,
});
const SLACK = 10 * MINUTE;
const pairs = (proof: ReturnType<typeof proofOfPlay>) =>
  proof.lines.map((line) => [line.planned?.ref ?? null, line.aired?.ref ?? null]);

describe("proof of play", () => {
  test("a planned spot is proved by a play of the same item in its hour", () => {
    const proof = proofOfPlay([planned("p1", "spot", 10)], [aired("a1", "spot", 10, 44)], SLACK);
    expect(proof).toEqual({
      lines: [{ planned: planned("p1", "spot", 10), aired: aired("a1", "spot", 10, 44) }],
      aired: 1,
      missed: 0,
      unplanned: 0,
    });
  });

  test("a play of another item, or in another hour, proves nothing", () => {
    const proof = proofOfPlay(
      [planned("p1", "spot", 10)],
      [aired("a1", "other", 10, 3), aired("a2", "spot", 12, 3)],
      SLACK,
    );
    expect([proof.aired, proof.missed, proof.unplanned]).toEqual([0, 1, 2]);
    expect(pairs(proof)).toEqual([
      ["p1", null],
      [null, "a1"],
      [null, "a2"],
    ]);
  });

  test("each play proves one planned spot: the same spot twice in an hour pairs off in order", () => {
    const proof = proofOfPlay(
      [planned("first", "spot", 10), planned("second", "spot", 10)],
      [aired("a44", "spot", 10, 44), aired("a15", "spot", 10, 15)],
      SLACK,
    );
    expect(pairs(proof)).toEqual([
      ["first", "a15"],
      ["second", "a44"],
    ]);
    expect(proof.missed).toBe(0);
  });

  test("one play for two planned spots leaves one missed", () => {
    const proof = proofOfPlay(
      [planned("first", "spot", 10), planned("second", "spot", 10)],
      [aired("a16", "spot", 10, 16)],
      SLACK,
    );
    expect([proof.aired, proof.missed, proof.unplanned]).toEqual([1, 1, 0]);
    expect(pairs(proof)).toEqual([
      ["first", "a16"],
      ["second", null],
    ]);
  });

  test("a spot that did not air does not take the next hour's play of the same spot", () => {
    const proof = proofOfPlay(
      [planned("at10", "spot", 10), planned("at11", "spot", 11)],
      // Four minutes into the next hour: within the slack of the hour before.
      [aired("a11", "spot", 11, 4)],
      SLACK,
    );
    expect(pairs(proof)).toEqual([
      ["at10", null],
      ["at11", "a11"],
    ]);
  });

  test("an hour that ran late: a play just after the hour still proves its spot", () => {
    const proof = proofOfPlay([planned("at10", "spot", 10)], [aired("late", "spot", 11, 4)], SLACK);
    expect(pairs(proof)).toEqual([["at10", "late"]]);
    // And a break that started just before its hour.
    const early = proofOfPlay([planned("at10", "spot", 10)], [aired("early", "spot", 9, 55)], SLACK);
    expect(pairs(early)).toEqual([["at10", "early"]]);
    // Further off than the slack proves nothing.
    const far = proofOfPlay([planned("at10", "spot", 10)], [aired("far", "spot", 11, 10)], SLACK);
    expect([far.aired, far.missed, far.unplanned]).toEqual([0, 1, 1]);
  });

  test("a planned time narrower than an hour is kept to", () => {
    const narrow: PlannedPlay = { ref: "p", itemId: "spot", from: 10 * HOUR, to: 10 * HOUR + 5 * MINUTE };
    expect(proofOfPlay([narrow], [aired("a", "spot", 10, 30)], SLACK).missed).toBe(1);
    expect(proofOfPlay([narrow], [aired("a", "spot", 10, 12)], SLACK).aired).toBe(1);
  });

  test("the lines come in time order, whatever order they were given in", () => {
    const proof = proofOfPlay(
      [planned("late", "b", 12), planned("early", "a", 10)],
      [aired("stray", "c", 11, 30)],
      SLACK,
    );
    expect(proof.lines.map((line) => line.planned?.ref ?? line.aired?.ref)).toEqual(["early", "stray", "late"]);
  });

  test("nothing planned and nothing aired is an empty proof", () => {
    expect(proofOfPlay([], [], SLACK)).toEqual({ lines: [], aired: 0, missed: 0, unplanned: 0 });
  });
});
