import { describe, expect, test } from "bun:test";
import { clipOf } from "./clip.ts";
import { audio, shaOf, song, TARGET } from "./testing.ts";

describe("an item as the box plays it", () => {
  test("its cue points, its file and no gain when it is at the station's loudness", () => {
    expect(clipOf(song("a"), TARGET)).toEqual({
      clip: {
        itemId: "a",
        sha256: shaOf("a"),
        cueInMs: 500,
        segueMs: 195_000,
        cueOutMs: 198_000,
        gainDb: 0,
        flipRight: false,
      },
      file: { sha256: shaOf("a"), sizeBytes: 4_000_000 },
    });
  });

  test("a loud file is turned down, a quiet one up only as far as its peaks allow", () => {
    const loud = song("a", {
      audio: audio("a", { loudness: { integratedLufs: -9.4, rangeLu: 4, truePeakDbtp: 0.3 } }),
    });
    const quiet = song("b", { audio: audio("b", { loudness: { integratedLufs: -27, rangeLu: 9, truePeakDbtp: -4 } }) });
    const made = [clipOf(loud, TARGET), clipOf(quiet, TARGET)];
    expect(made.map((one) => ("clip" in one ? one.clip.gainDb : null))).toEqual([-8.6, 3]);
  });

  test("a file that was never analysed plays as it is", () => {
    const made = clipOf(song("a", { audio: audio("a", { loudness: null }) }), TARGET);
    expect("clip" in made && made.clip.gainDb).toBe(0);
  });

  test("the gain stays inside what the contract carries", () => {
    const whisper = song("a", {
      audio: audio("a", { loudness: { integratedLufs: -90, rangeLu: 1, truePeakDbtp: -80 } }),
    });
    const made = clipOf(whisper, TARGET);
    expect("clip" in made && made.clip.gainDb).toBe(30);
  });

  test("without cue points the whole file plays and the next entry starts at its end", () => {
    const made = clipOf(song("a", { cueInMs: null, segueMs: null, cueOutMs: null }), TARGET);
    expect("clip" in made && made.clip).toMatchObject({ cueInMs: 0, segueMs: 200_000, cueOutMs: 200_000 });
  });

  test("cue points past the end of the audio come back to it, the segue between start and stop", () => {
    const long = clipOf(song("a", { segueMs: 250_000, cueOutMs: 260_000 }), TARGET);
    expect("clip" in long && long.clip).toMatchObject({ cueInMs: 500, segueMs: 200_000, cueOutMs: 200_000 });
    const early = clipOf(song("a", { segueMs: 100 }), TARGET);
    expect("clip" in early && early.clip.segueMs).toBe(500);
  });

  test("a flipped channel is turned back by the box", () => {
    const made = clipOf(song("a", { audio: audio("a", { faults: ["flipped_channel", "low_bitrate"] }) }), TARGET);
    expect("clip" in made && made.clip.flipRight).toBe(true);
  });

  test("what cannot play says why", () => {
    expect(clipOf(song("a", { audio: null }), TARGET)).toEqual({ reason: "no_audio" });
    expect(clipOf(song("a", { audio: audio("a", { faults: ["unreadable"] }) }), TARGET)).toEqual({
      reason: "bad_file",
    });
    expect(clipOf(song("a", { audio: audio("a", { faults: ["silent"] }) }), TARGET)).toEqual({ reason: "bad_file" });
    // The engine refuses to open it, so it would be a gap on air.
    expect(clipOf(song("a", { audio: audio("a", { faults: ["odd_sample_rate"] }) }), TARGET)).toEqual({
      reason: "bad_file",
    });
    // Starts where it stops.
    expect(clipOf(song("a", { cueInMs: 198_000 }), TARGET)).toEqual({ reason: "no_length" });
    // Starts past the end of the audio.
    expect(clipOf(song("a", { cueInMs: 210_000, cueOutMs: 220_000 }), TARGET)).toEqual({ reason: "no_length" });
    // Nobody knows how long it is.
    expect(clipOf(song("a", { cueOutMs: null, audio: audio("a", { durationMs: null }) }), TARGET)).toEqual({
      reason: "no_length",
    });
  });

  test("an item that is put away does not play, whatever its file is like", () => {
    expect(clipOf(song("a", { archived: true }), TARGET)).toEqual({ reason: "archived" });
    // That it is put away is what a person can do something about, so that is the reason given.
    expect(clipOf(song("a", { archived: true, audio: null }), TARGET)).toEqual({ reason: "archived" });
    expect(clipOf(song("a", { archived: true, audio: audio("a", { faults: ["silent"] }) }), TARGET)).toEqual({
      reason: "archived",
    });
  });
});
