import { describe, expect, test } from "bun:test";
import { airTimeMs } from "./item-length.ts";

const cues = (over: Partial<Parameters<typeof airTimeMs>[0]> = {}) => ({
  cueInMs: null,
  segueMs: null,
  cueOutMs: null,
  mediaMs: null,
  ...over,
});

describe("an item's time on air", () => {
  test("runs from where it starts to where the next item starts", () => {
    expect(airTimeMs(cues({ cueInMs: 500, segueMs: 200_000, cueOutMs: 204_000, mediaMs: 205_000 }))).toBe(199_500);
    // Without a place for the next item to start, to where it stops.
    expect(airTimeMs(cues({ cueInMs: 500, cueOutMs: 204_000, mediaMs: 205_000 }))).toBe(203_500);
    // Without cue points, the whole file.
    expect(airTimeMs(cues({ mediaMs: 205_000 }))).toBe(205_000);
  });

  test("goes by the cue points alone while no file is stored", () => {
    expect(airTimeMs(cues({ cueInMs: 1000, segueMs: 218_000, cueOutMs: 220_000 }))).toBe(217_000);
    expect(airTimeMs(cues({ cueOutMs: 30_000 }))).toBe(30_000);
    expect(airTimeMs(cues({ cueInMs: 1000 }))).toBeNull();
    expect(airTimeMs(cues())).toBeNull();
  });

  test("never reaches past the end of its file, whatever the cue points say: a box plays no further", () => {
    // Cue points made for a longer recording than the file the item has.
    expect(airTimeMs(cues({ cueInMs: 1000, segueMs: 218_000, cueOutMs: 220_000, mediaMs: 2000 }))).toBe(1000);
    expect(airTimeMs(cues({ cueOutMs: 220_000, mediaMs: 180_000 }))).toBe(180_000);
    // The next item cannot start after this one has stopped.
    expect(airTimeMs(cues({ segueMs: 30_000, cueOutMs: 20_000, mediaMs: 60_000 }))).toBe(20_000);
    // A start that lies past the end leaves nothing to play.
    expect(airTimeMs(cues({ cueInMs: 5000, mediaMs: 2000 }))).toBeNull();
    expect(airTimeMs(cues({ cueInMs: 5000, cueOutMs: 9000, mediaMs: 2000 }))).toBeNull();
  });
});
