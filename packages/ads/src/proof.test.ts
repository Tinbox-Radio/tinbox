import { describe, expect, test } from "bun:test";
import { proofOfPlay, type AiredPlay, type PlannedPlay } from "./proof.ts";

const MINUTE = 60_000;
const planned = (ref: string, itemId: string, minute: number): PlannedPlay => ({ ref, itemId, at: minute * MINUTE });
const aired = (ref: string, itemId: string, minute: number): AiredPlay => ({ ref, itemId, at: minute * MINUTE });
const TOLERANCE = 20 * MINUTE;

describe("proof of play", () => {
  test("a planned spot is proved by a play of the same item near its time", () => {
    const proof = proofOfPlay([planned("p1", "spot", 3)], [aired("a1", "spot", 5)], TOLERANCE);
    expect(proof).toEqual({
      lines: [{ planned: planned("p1", "spot", 3), aired: aired("a1", "spot", 5) }],
      aired: 1,
      missed: 0,
      unplanned: 0,
    });
  });

  test("a play of another item, or too far off, proves nothing", () => {
    const proof = proofOfPlay(
      [planned("p1", "spot", 3)],
      [aired("a1", "other", 3), aired("a2", "spot", 40)],
      TOLERANCE,
    );
    expect([proof.aired, proof.missed, proof.unplanned]).toEqual([0, 1, 2]);
    expect(proof.lines.map((line) => [line.planned?.ref ?? null, line.aired?.ref ?? null])).toEqual([
      ["p1", null],
      [null, "a1"],
      [null, "a2"],
    ]);
  });

  test("each play proves one planned spot: the same spot twice in an hour pairs off in order", () => {
    const proof = proofOfPlay(
      [planned("p14", "spot", 14), planned("p42", "spot", 42)],
      [aired("a44", "spot", 44), aired("a15", "spot", 15)],
      TOLERANCE,
    );
    expect(proof.lines.map((line) => [line.planned?.ref, line.aired?.ref])).toEqual([
      ["p14", "a15"],
      ["p42", "a44"],
    ]);
    expect(proof.missed).toBe(0);
  });

  test("one play for two planned spots leaves one missed", () => {
    const proof = proofOfPlay(
      [planned("p14", "spot", 14), planned("p20", "spot", 20)],
      [aired("a16", "spot", 16)],
      TOLERANCE,
    );
    expect([proof.aired, proof.missed, proof.unplanned]).toEqual([1, 1, 0]);
    expect(proof.lines.map((line) => line.aired?.ref ?? null)).toEqual(["a16", null]);
  });

  test("the lines come in time order, whatever order they were given in", () => {
    const proof = proofOfPlay(
      [planned("late", "b", 50), planned("early", "a", 5)],
      [aired("stray", "c", 30)],
      TOLERANCE,
    );
    expect(proof.lines.map((line) => line.planned?.ref ?? line.aired?.ref)).toEqual(["early", "stray", "late"]);
  });

  test("nothing planned and nothing aired is an empty proof", () => {
    expect(proofOfPlay([], [], TOLERANCE)).toEqual({ lines: [], aired: 0, missed: 0, unplanned: 0 });
  });
});
