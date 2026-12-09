import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANALYSIS_VERSION, analysisMessages } from "./analysis.ts";
import { boxV1Messages } from "./box-v1.ts";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", `${name}.json`), "utf8"));

describe("golden fixtures (also parsed by box/crates/contract)", () => {
  for (const [name, schema] of Object.entries(boxV1Messages)) {
    test(`${name} fixture parses and round-trips unchanged`, () => {
      const input = fixture(name);
      const parsed: unknown = schema.parse(input);
      expect(parsed).toEqual(input);
    });
  }
});

describe("analysis fixtures (tinbox-analyze's real output for the audio fixtures)", () => {
  const { AudioAnalysis } = analysisMessages;

  for (const name of ["AudioAnalysis.measured", "AudioAnalysis.unreadable"]) {
    test(`${name} parses and round-trips unchanged`, () => {
      const input = fixture(name);
      const parsed = AudioAnalysis.parse(input);
      const plain: unknown = parsed;
      expect(plain).toEqual(input);
      // box/crates/analyze checks its own constant against the same file.
      expect(parsed.analysisVersion).toBe(ANALYSIS_VERSION);
    });
  }

  test("a measurement narrows on kind", () => {
    const parsed = AudioAnalysis.parse(fixture("AudioAnalysis.measured"));
    if (parsed.kind !== "measured") throw new Error("expected a measurement");
    expect(parsed.format.codec).toBe("mp3");
    expect(parsed.cues).toEqual({ inMs: 199, segueMs: 1640, outMs: 1798 });
  });

  test("a level may be null (no signal), but may not be missing", () => {
    const measured = AudioAnalysis.parse(fixture("AudioAnalysis.measured"));
    if (measured.kind !== "measured") throw new Error("expected a measurement");
    const silent = {
      ...measured,
      loudness: { integratedLufs: null, rangeLu: null, truePeakDbtp: null },
      cues: null,
    };
    expect(AudioAnalysis.safeParse(silent).success).toBe(true);
    const { truePeakDbtp: _dropped, ...withoutPeak } = silent.loudness;
    expect(AudioAnalysis.safeParse({ ...silent, loudness: withoutPeak }).success).toBe(false);
  });

  test("an unknown reason is rejected", () => {
    const unreadable = AudioAnalysis.parse(fixture("AudioAnalysis.unreadable"));
    expect(AudioAnalysis.safeParse({ ...unreadable, reason: "too_long" }).success).toBe(false);
  });
});

describe("strictness", () => {
  test("unknown keys are rejected", () => {
    const bad = { ...boxV1Messages.OutboxAck.parse(fixture("OutboxAck")), extra: true };
    expect(boxV1Messages.OutboxAck.safeParse(bad).success).toBe(false);
  });

  test("an unknown outbox kind is rejected", () => {
    const batch = boxV1Messages.OutboxBatch.parse(fixture("OutboxBatch"));
    const bad = { ...batch, entries: batch.entries.map((e) => ({ ...e, kind: "mystery" })) };
    expect(boxV1Messages.OutboxBatch.safeParse(bad).success).toBe(false);
  });
});
