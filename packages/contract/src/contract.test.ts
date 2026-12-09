import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANALYSIS_VERSION, analysisMessages } from "./analysis.ts";
import {
  ANSWERS_METRIC,
  BOX_SOURCE,
  BoxMetric,
  boxV1Messages,
  DevicePlan,
  Manifest,
  Metric,
  Oid,
  OnAirEntry,
  ReadingEntry,
} from "./box-v1.ts";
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

describe("what goes on air", () => {
  const batch = boxV1Messages.OutboxBatch.parse(fixture("OutboxBatch"));
  const started = batch.entries.find((entry) => entry.kind === "on_air");

  test("a start names the clip as the entry that follows when it has ended will", () => {
    expect(started).toEqual({
      kind: "on_air",
      seq: 1004,
      at: "2027-01-11T06:59:02.500Z",
      entryId: "sen_01jeb7k4tq9v3m2x8c5n0p6r6f",
      part: "clip",
      itemId: "itm_01jeb7k4tq9v3m2x8c5n0p6r3d",
      editionId: null,
    });
    // The emergency list has no entry of the log behind it.
    expect(OnAirEntry.safeParse({ ...started, entryId: null, part: "filler" }).success).toBe(true);
  });

  test("a start does not say how it ended: that is what aired", () => {
    expect(OnAirEntry.safeParse({ ...started, playedMs: 0 }).success).toBe(false);
    expect(OnAirEntry.safeParse({ ...started, ending: "complete" }).success).toBe(false);
  });

  test("a start without its instant, its part or its item is not one", () => {
    for (const key of ["at", "part", "itemId", "entryId", "editionId"]) {
      const rest = Object.fromEntries(Object.entries({ ...started }).filter(([name]) => name !== key));
      expect(OnAirEntry.safeParse(rest).success).toBe(false);
    }
    expect(OnAirEntry.safeParse({ ...started, part: "song" }).success).toBe(false);
    expect(OnAirEntry.safeParse({ ...started, itemId: "" }).success).toBe(false);
  });
});

describe("readings", () => {
  const reading = {
    kind: "reading",
    seq: 7,
    at: "2027-01-11T06:21:00Z",
    source: BOX_SOURCE,
    metric: "disk_free_bytes",
  };

  test("a whole number is a value as Rust writes it, with a point", () => {
    const fromRust: unknown = JSON.parse(
      JSON.stringify({ ...reading, value: 0 }).replace('"value":0', '"value":181822410752.0'),
    );
    expect(ReadingEntry.parse(fromRust).value).toBe(181_822_410_752);
  });

  test("what is not a number is not a value", () => {
    for (const value of [null, "61.5", Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(ReadingEntry.safeParse({ ...reading, value }).success).toBe(false);
    }
  });

  test("a metric is named in small letters, digits and underscores", () => {
    for (const good of [...BoxMetric.options, "forward_power_w", "x"])
      expect(Metric.safeParse(good).success).toBe(true);
    for (const bad of ["", "Disk", "1st", "forward power", "temp-c", "m".repeat(65)]) {
      expect(Metric.safeParse(bad).success).toBe(false);
    }
  });

  test("a source has a name of at most 64 characters", () => {
    expect(ReadingEntry.safeParse({ ...reading, value: 1, source: "" }).success).toBe(false);
    expect(ReadingEntry.safeParse({ ...reading, value: 1, source: "d".repeat(65) }).success).toBe(false);
    expect(ReadingEntry.safeParse({ ...reading, value: 1, source: "dev_01jeb7k4tq9v3m2x8c5n0p6r1a" }).success).toBe(
      true,
    );
  });
});

describe("devices the box reads", () => {
  const plan = Manifest.parse(fixture("Manifest")).devices[0];

  test("an object id is numbers with dots, as a device spells it", () => {
    for (const good of ["1.3.6.1.2.1.1.3.0", "0.0", "2.999.1", "1.3.6.1.4.1.4294967295.1"]) {
      expect(Oid.safeParse(good).success).toBe(true);
    }
    for (const bad of ["", "1", "3.1", ".1.3.6", "1.3.6.", "1.3..6", "1.03.6", "1.3.6.x", "sysUpTime.0", "1.3 .6"]) {
      expect(Oid.safeParse(bad).success).toBe(false);
    }
    expect(Oid.safeParse(`1${".1".repeat(128)}`).success).toBe(false);
  });

  test("a plan names where the device is, how to ask, how often, and at least one number", () => {
    expect(DevicePlan.safeParse(plan).success).toBe(true);
    for (const bad of [
      { readings: [] },
      { everyS: 4 },
      { port: 0 },
      { port: 65_536 },
      { host: "" },
      { snmp: { version: "v3", community: "x" } },
      { snmp: { version: "v2c", community: "" } },
    ]) {
      expect(DevicePlan.safeParse({ ...plan, ...bad }).success).toBe(false);
    }
  });

  test("whether a device answers is a reading like any other", () => {
    expect(Metric.safeParse(ANSWERS_METRIC).success).toBe(true);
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
