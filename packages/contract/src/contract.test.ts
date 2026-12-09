import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANALYSIS_VERSION, analysisMessages } from "./analysis.ts";
import { boxV1Messages } from "./box-v1.ts";
import { dayLogMessages } from "./day-log.ts";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", `${name}.json`), "utf8"));

describe("golden fixtures (also parsed by box/crates/contract)", () => {
  for (const [name, schema] of Object.entries({ ...boxV1Messages, ...dayLogMessages })) {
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

describe("the day log", () => {
  const { DayLog } = dayLogMessages;

  test("an entry narrows on kind, and a start on its own kind", () => {
    const log = DayLog.parse(fixture("DayLog"));
    expect(log.entries.map((entry) => `${entry.kind}:${entry.start.kind}`)).toEqual([
      "clip:fixed",
      "bulletin:follow",
      "clip:follow",
      "bulletin:soft",
      "clip:follow",
      "bulletin:fixed",
    ]);
    const [, news] = log.entries;
    if (news?.kind !== "bulletin") throw new Error("expected a bulletin");
    expect(news.fallback.kind).toBe("clip");
    expect(news.intro?.segueMs).toBe(3200);
    expect(news.outro).toBeNull();
  });

  test("a start at an instant needs the instant, and an unknown start is rejected", () => {
    const log = DayLog.parse(fixture("DayLog"));
    const [first, ...rest] = log.entries;
    if (!first) throw new Error("no entries");
    const withStart = (start: unknown) => ({ ...log, entries: [{ ...first, start }, ...rest] });
    expect(DayLog.safeParse(withStart({ kind: "fixed" })).success).toBe(false);
    expect(DayLog.safeParse(withStart({ kind: "follow", at: "2027-01-11T06:00:00Z" })).success).toBe(false);
    expect(DayLog.safeParse(withStart({ kind: "whenever" })).success).toBe(false);
    expect(DayLog.safeParse(withStart({ kind: "soft", at: "2027-01-11T06:00:00+01:00" })).success).toBe(false);
  });

  test("a bulletin says what is fresh and what plays otherwise, even when that is nothing", () => {
    const log = DayLog.parse(fixture("DayLog"));
    const news = log.entries[1];
    if (news?.kind !== "bulletin") throw new Error("expected a bulletin");
    const { freshFrom: _freshFrom, ...withoutFresh } = news;
    const { fallback: _fallback, ...withoutFallback } = news;
    for (const entry of [withoutFresh, withoutFallback, { ...news, fallback: { kind: "clip" } }]) {
      expect(DayLog.safeParse({ ...log, entries: [entry] }).success).toBe(false);
    }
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
