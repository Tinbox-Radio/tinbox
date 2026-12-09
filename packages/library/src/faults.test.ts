import { describe, expect, test } from "bun:test";
import type { AudioMeasurement } from "@tinbox/contract";
import { DEFAULT_FAULT_LIMITS, FILE_FAULTS, faultsOf } from "./faults.ts";
import { healthyFile, unreadableFile } from "./testing.ts";

const file = (change: Partial<AudioMeasurement> = {}): AudioMeasurement => ({ ...healthyFile(), ...change });
const format = (change: Partial<AudioMeasurement["format"]>) => ({ ...healthyFile().format, ...change });
const levels = (left: number | null, right: number | null) => [
  { rmsDbfs: left, peakDbfs: left },
  { rmsDbfs: right, peakDbfs: right },
];

const clipped = (runs: number, durationMs: number) =>
  faultsOf(
    file({
      durationMs,
      clipping: { runs, samples: runs * 4, longestRunSamples: 9 },
      format: format({ bitrateKbps: 192 }),
    }),
  ).includes("clipping");

describe("faultsOf", () => {
  test("a healthy file has no faults", () => {
    // 96 kbit/s is low; the fixture is small on purpose. Give it a broadcast bit rate.
    expect(faultsOf(file({ format: format({ bitrateKbps: 192 }) }))).toEqual([]);
  });

  test("a file the decoder cannot play is unreadable and nothing else", () => {
    expect(faultsOf(unreadableFile())).toEqual(["unreadable"]);
  });

  test("a file with nothing above -60 dBFS is silent and nothing else", () => {
    const silent = file({
      cues: null,
      loudness: { integratedLufs: null, rangeLu: null, truePeakDbtp: null },
      channels: levels(null, null),
      correlation: null,
      format: format({ bitrateKbps: 32 }),
    });
    expect(faultsOf(silent)).toEqual(["silent"]);
  });

  test.each([
    [-1, true],
    [-0.5, true],
    [-0.2, true],
    [-0.19, false],
    [0, false],
    [0.9, false],
    [null, false],
  ])("left against right at %p: flipped channel %p", (correlation, flipped) => {
    const faults = faultsOf(file({ correlation, format: format({ bitrateKbps: 192 }) }));
    expect(faults.includes("flipped_channel")).toBe(flipped);
  });

  test.each([
    [-12, -12, false],
    [-12, -31.9, false],
    [-12, -32, true],
    [-40, -12, true],
    [-12, null, true],
    [null, -12, true],
  ])("left at %p dBFS and right at %p: one side silent %p", (left, right, silent) => {
    const faults = faultsOf(file({ channels: levels(left, right), format: format({ bitrateKbps: 192 }) }));
    expect(faults.includes("one_side_silent")).toBe(silent);
  });

  test("a mono file has no sides to compare", () => {
    const mono = file({
      channels: [{ rmsDbfs: -12, peakDbfs: -3 }],
      correlation: null,
      format: format({ channels: 1, bitrateKbps: 192 }),
    });
    expect(faultsOf(mono)).toEqual([]);
  });

  test.each([
    ["mp3", 128, true],
    ["mp3", 159, true],
    ["mp3", 160, false],
    ["mp3", 320, false],
    ["mp2", 160, true],
    ["mp2", 192, false],
    ["vorbis", 96, true],
    ["vorbis", 112, false],
    ["some_new_codec", 127, true],
    ["some_new_codec", 128, false],
  ])("%s at %p kbit/s: low bit rate %p", (codec, bitrateKbps, low) => {
    const faults = faultsOf(file({ format: format({ codec, bitrateKbps, lossy: true }) }));
    expect(faults.includes("low_bitrate")).toBe(low);
  });

  test("a lossless file is never low on bits, however well it packs", () => {
    const flac = file({ format: format({ codec: "flac", container: "flac", lossy: false, bitrateKbps: 81 }) });
    expect(faultsOf(flac)).toEqual([]);
  });

  test.each([
    [22_050, true],
    [31_999, true],
    [32_000, false],
    [44_100, false],
  ])("sampled at %p Hz: low sample rate %p", (sampleRate, low) => {
    const faults = faultsOf(file({ format: format({ sampleRate, bitrateKbps: 192 }) }));
    expect(faults.includes("low_sample_rate")).toBe(low);
  });

  test.each([
    [44_100, false],
    [48_000, false],
    [22_050, false],
    [96_000, false],
    [8_000, false],
    [44_101, true],
    [44_056, true],
    [2_000, true],
    [400_000, true],
  ])("sampled at %p Hz: a rate the box cannot play %p", (sampleRate, odd) => {
    // The same rates the engine's own tests open and refuse (box/crates/engine/src/source.rs).
    const faults = faultsOf(file({ format: format({ sampleRate, bitrateKbps: 192 }) }));
    expect(faults.includes("odd_sample_rate")).toBe(odd);
  });

  test("clipping is judged per minute of audio, not per file", () => {
    // 100 runs a minute is the limit: 399 in four minutes is under, 400 is on it.
    expect(clipped(399, 240_000)).toBe(false);
    expect(clipped(400, 240_000)).toBe(true);
    // A jingle of 6 s with 10 clipped runs is at the same rate as a song with 400.
    expect(clipped(10, 6_000)).toBe(true);
    expect(clipped(0, 6_000)).toBe(false);
  });

  test("one damaged packet is a dropout", () => {
    expect(faultsOf(file({ damagedPackets: 1, format: format({ bitrateKbps: 192 }) }))).toEqual(["dropouts"]);
  });

  test.each([
    [2_999, false],
    [3_000, true],
    [227_000, true],
  ])("silence of %p ms inside the file: dead air %p", (longestGapMs, deadAir) => {
    const faults = faultsOf(file({ longestGapMs, longestGapAtMs: 1_000, format: format({ bitrateKbps: 192 }) }));
    expect(faults.includes("dead_air")).toBe(deadAir);
  });

  test("several faults come in the order of the list, each once", () => {
    const wreck = file({
      correlation: -0.9,
      damagedPackets: 3,
      longestGapMs: 5_000,
      clipping: { runs: 500, samples: 5_000, longestRunSamples: 40 },
      format: format({ bitrateKbps: 96, sampleRate: 22_051 }),
    });
    const faults = faultsOf(wreck);
    expect(faults).toEqual([
      "flipped_channel",
      "low_bitrate",
      "low_sample_rate",
      "odd_sample_rate",
      "clipping",
      "dropouts",
      "dead_air",
    ]);
    expect(faults).toEqual(FILE_FAULTS.filter((fault) => faults.includes(fault)));
  });

  test("a station can draw its own lines", () => {
    const strict = { ...DEFAULT_FAULT_LIMITS, minBitrateKbps: { other: 256 }, deadAirMs: 500 };
    const fine = file({ longestGapMs: 600, format: format({ bitrateKbps: 192 }) });
    expect(faultsOf(fine)).toEqual([]);
    expect(faultsOf(fine, strict)).toEqual(["low_bitrate", "dead_air"]);
  });

  test("the fixture's own 96 kbit/s MP3 is on the list to redo", () => {
    expect(faultsOf(healthyFile())).toEqual(["low_bitrate"]);
  });
});
