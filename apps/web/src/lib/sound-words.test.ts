import { describe, expect, test } from "bun:test";
import {
  cueMarks,
  cuesMoved,
  detailAround,
  levelsOf,
  listenFrom,
  listenWords,
  moveCue,
  movedWords,
  playerWords,
  sentOf,
} from "./sound-words.ts";

const CUES = { inMs: 400, introMs: 12_400, outroMs: null, segueMs: 247_000, outMs: 252_000 };
const FILE_MS = 254_000;

describe("an item's sound", () => {
  test("the cue points that are set are marks, in the order of the file", () => {
    expect(cueMarks(CUES)).toEqual([
      { key: "inMs", atMs: 400, label: "Start", name: "Start" },
      { key: "introMs", atMs: 12_400, label: "Intro", name: "Intro ends" },
      { key: "segueMs", atMs: 247_000, label: "Next", name: "Next starts" },
      { key: "outMs", atMs: 252_000, label: "End", name: "End" },
    ]);
    expect(cueMarks(null)).toEqual([]);
    expect(sentOf(null)).toEqual({ inMs: null, introMs: null, outroMs: null, segueMs: null, outMs: null });
    expect(sentOf({ ...CUES, source: "manual" })).toEqual(CUES);
  });

  test("a moved cue point stops at its neighbours and at the ends of the file", () => {
    expect(moveCue(CUES, "segueMs", 248_123.4, FILE_MS).segueMs).toBe(248_123);
    // The start stays before everything else; the end after.
    expect(moveCue(CUES, "inMs", 20_000, FILE_MS).inMs).toBe(12_400);
    expect(moveCue(CUES, "inMs", -50, FILE_MS).inMs).toBe(0);
    expect(moveCue(CUES, "outMs", 100_000, FILE_MS).outMs).toBe(247_000);
    expect(moveCue(CUES, "outMs", 300_000, FILE_MS).outMs).toBe(FILE_MS);
    // The others lie between start and end.
    expect(moveCue(CUES, "segueMs", 253_000, FILE_MS).segueMs).toBe(252_000);
    expect(moveCue(CUES, "introMs", 100, FILE_MS).introMs).toBe(400);
    // The singing starts before it ends.
    const sung = { ...CUES, outroMs: 230_000 };
    expect(moveCue(sung, "introMs", 240_000, FILE_MS).introMs).toBe(230_000);
    expect(moveCue(sung, "outroMs", 5000, FILE_MS).outroMs).toBe(12_400);
  });

  test("what was moved is said point by point", () => {
    const after = moveCue(moveCue(CUES, "segueMs", 248_000, FILE_MS), "inMs", 0, FILE_MS);
    const moved = cuesMoved(CUES, after);
    expect(moved.map((point) => point.key)).toEqual(["inMs", "segueMs"]);
    expect(movedWords(moved)).toBe("Start from 0:00.4 to 0:00.0, Next starts from 4:07.0 to 4:08.0");
    expect(cuesMoved(CUES, CUES)).toEqual([]);
  });

  test("listening starts at a start, and a little before an end", () => {
    expect(listenFrom("inMs", 400)).toBe(400);
    expect(listenFrom("introMs", 12_400)).toBe(12_400);
    expect(listenFrom("segueMs", 247_000)).toBe(242_000);
    expect(listenFrom("outMs", 3000)).toBe(0);
    expect(listenWords("inMs")).toBe('Listen from "start"');
    expect(listenWords("segueMs")).toBe('Listen to the 5 seconds before "next starts"');
  });

  test("the close look stays inside the file", () => {
    expect(detailAround(100_000, FILE_MS)).toEqual({ fromMs: 97_000, toMs: 103_000 });
    expect(detailAround(400, FILE_MS)).toEqual({ fromMs: 0, toMs: 6000 });
    expect(detailAround(253_000, FILE_MS)).toEqual({ fromMs: 248_000, toMs: 254_000 });
    expect(detailAround(1000, 2000)).toEqual({ fromMs: 0, toMs: 2000 });
  });

  test("the levels and the player's place", () => {
    expect(levelsOf({ fileId: "m", durationMs: 40, pointMs: 20, peak: "AP8=", rms: "AAA=" })).toEqual({
      pointMs: 20,
      peak: new Uint8Array([0, 255]),
      rms: new Uint8Array([0, 0]),
    });
    expect(playerWords(161_000, FILE_MS)).toBe("2:41.0 of 4:14.0");
  });
});
