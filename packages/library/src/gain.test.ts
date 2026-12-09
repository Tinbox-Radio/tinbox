import { describe, expect, test } from "bun:test";
import { playbackGainDb } from "./gain.ts";

const target = { loudnessLufs: -18, peakCeilingDbtp: -1 };

describe("playbackGainDb", () => {
  test("a loud master is turned down to the target", () => {
    expect(playbackGainDb({ integratedLufs: -8.3, rangeLu: 4, truePeakDbtp: 0.4 }, target)).toBe(-9.7);
  });

  test("a file at the target is left alone", () => {
    expect(playbackGainDb({ integratedLufs: -18, rangeLu: 6, truePeakDbtp: -3 }, target)).toBe(0);
  });

  test("a quiet file is turned up to the target when its peaks allow", () => {
    expect(playbackGainDb({ integratedLufs: -24, rangeLu: 9, truePeakDbtp: -9.5 }, target)).toBe(6);
  });

  test("a quiet file with high peaks is turned up only to the ceiling", () => {
    // Wants +8 dB; its peak at -4 dBTP leaves 3 dB under the -1 dBTP ceiling.
    expect(playbackGainDb({ integratedLufs: -26, rangeLu: 14, truePeakDbtp: -4 }, target)).toBe(3);
  });

  test("the ceiling never turns a file down further than the target does", () => {
    // Peaks over the ceiling, but the target already takes 10 dB off.
    expect(playbackGainDb({ integratedLufs: -8, rangeLu: 3, truePeakDbtp: 1.2 }, target)).toBe(-10);
  });

  test("a file too short or too quiet to measure plays as it is", () => {
    expect(playbackGainDb({ integratedLufs: null, rangeLu: null, truePeakDbtp: -6 }, target)).toBe(0);
    expect(playbackGainDb({ integratedLufs: null, rangeLu: null, truePeakDbtp: null }, target)).toBe(0);
  });

  test("the gain is rounded to a tenth and is never minus zero", () => {
    expect(playbackGainDb({ integratedLufs: -17.96, rangeLu: 5, truePeakDbtp: -6 }, target)).toBe(0);
    expect(Object.is(playbackGainDb({ integratedLufs: -17.96, rangeLu: 5, truePeakDbtp: -6 }, target), 0)).toBe(true);
    expect(playbackGainDb({ integratedLufs: -12.34, rangeLu: 5, truePeakDbtp: -6 }, target)).toBe(-5.7);
  });
});
