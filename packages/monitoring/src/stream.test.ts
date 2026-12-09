import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { AudioAnalysis, type AudioMeasurement } from "@tinbox/contract";
import type { Finding, Subject } from "./model.ts";
import { reconcile } from "./reconcile.ts";
import {
  DEFAULT_STREAM_LIMITS,
  lookOf,
  runAfter,
  staleAfterMs,
  streamFinding,
  type StreamLook,
  type WatchedStream,
} from "./stream.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "contract", "fixtures");
const golden = async (name: string): Promise<AudioAnalysis> =>
  AudioAnalysis.parse(await Bun.file(join(FIXTURES, name)).json());
const measured = async (change: Partial<AudioMeasurement> = {}): Promise<AudioAnalysis> => {
  const analysis = await golden("AudioAnalysis.measured.json");
  if (analysis.kind !== "measured") throw new Error("the measured fixture is not a measurement");
  return { ...analysis, ...change };
};
const levels = (...rms: (number | null)[]) => rms.map((rmsDbfs) => ({ rmsDbfs, peakDbfs: rmsDbfs }));

const SECOND = 1000;
const NOW = Date.UTC(2026, 11, 9, 2, 12, 0);
const FORMAT = { contentType: "audio/mpeg", codec: "mp3", bitrateKbps: 98, sampleRate: 44100, channels: 2 };

describe("what a few captured seconds say about a stream", () => {
  test("sound on it: the stream is on, and its loudest channel is its level", async () => {
    expect(lookOf(await measured({ channels: levels(-19.5, -12.19) }), "audio/mpeg")).toEqual({
      outcome: "ok",
      judged: true,
      levelDbfs: -12.19,
      format: FORMAT,
    });
  });

  test("every channel under -50 dBFS is silence; one channel with sound is not", async () => {
    expect(lookOf(await measured({ channels: levels(-50.1, -73) }), null)).toMatchObject({
      outcome: "silent",
      levelDbfs: -50.1,
    });
    expect(lookOf(await measured({ channels: levels(-50, -73) }), null)).toMatchObject({ outcome: "ok", judged: true });
    // Sound on the left only is a fault of its own, not a silent stream.
    expect(lookOf(await measured({ channels: levels(-14, null) }), null)).toMatchObject({ outcome: "ok" });
  });

  test("no signal at all is silence without a level", async () => {
    expect(lookOf(await measured({ channels: levels(null, null), cues: null }), "audio/mpeg")).toEqual({
      outcome: "silent",
      levelDbfs: null,
      format: FORMAT,
    });
  });

  test("under a second without sound is too little to call silence", async () => {
    const short = await measured({ channels: levels(null, null), durationMs: 999 });
    expect(lookOf(short, null)).toMatchObject({ outcome: "ok", judged: false });
    const enough = await measured({ channels: levels(null, null), durationMs: 1000 });
    expect(lookOf(enough, null)).toMatchObject({ outcome: "silent" });
    // Sound is sound, however short.
    expect(lookOf(await measured({ durationMs: 200 }), null)).toMatchObject({ outcome: "ok", judged: true });
  });

  test("a stream Tinbox has no decoder for is on, and nothing is said about silence", async () => {
    expect(lookOf(await golden("AudioAnalysis.unreadable.json"), "audio/aacp")).toEqual({
      outcome: "ok",
      judged: false,
      levelDbfs: null,
      format: { contentType: "audio/aacp", codec: null, bitrateKbps: null, sampleRate: null, channels: null },
    });
  });
});

describe("looks in a row", () => {
  const ok: StreamLook = { outcome: "ok", judged: true, levelDbfs: -14, format: FORMAT };
  const silent: StreamLook = { outcome: "silent", levelDbfs: null, format: FORMAT };
  const down: StreamLook = { outcome: "down", reason: "not_found" };

  test("a bad look adds to the run and keeps when it began; a good one ends it", () => {
    const first = runAfter({ badInRow: 0, badSince: null }, down, NOW);
    expect(first).toEqual({ badInRow: 1, badSince: NOW });
    // Silent after down is the same run: the stream was not right in between.
    const second = runAfter(first, silent, NOW + 30 * SECOND);
    expect(second).toEqual({ badInRow: 2, badSince: NOW });
    expect(runAfter(second, ok, NOW + 60 * SECOND)).toEqual({ badInRow: 0, badSince: null });
  });
});

const stream = (change: Partial<WatchedStream> = {}): WatchedStream => ({
  id: "str_1",
  name: "Radio Pier 192",
  archivedAt: null,
  checkEveryS: 30,
  checkedAt: NOW - 10 * SECOND,
  outcome: "ok",
  reason: null,
  levelDbfs: -14,
  badInRow: 0,
  badSince: null,
  ...change,
});
const settleMs = (): number => DEFAULT_STREAM_LIMITS.settleMs;

describe("is the stream on", () => {
  const subject: Subject = { kind: "stream", id: "str_1", name: "Radio Pier 192" };
  const unknown: Finding = { subject, code: "stream_off", level: "unknown" };

  test("a stream that plays is in order", () => {
    expect(streamFinding(stream(), NOW)).toEqual({ subject, code: "stream_off", level: "ok" });
  });

  test("an archived stream is not watched", () => {
    expect(streamFinding(stream({ archivedAt: NOW - 1, outcome: "down", badInRow: 9 }), NOW)).toBeNull();
  });

  test("one failed look is a hiccup: nothing is said either way", () => {
    const once = stream({ outcome: "down", reason: "timeout", badInRow: 1, badSince: NOW - 10 * SECOND });
    expect(streamFinding(once, NOW)).toEqual(unknown);
  });

  test("down at two looks in a row is an error, since the first of them", () => {
    const twice = stream({ outcome: "down", reason: "not_found", badInRow: 2, badSince: NOW - 40 * SECOND });
    expect(streamFinding(twice, NOW)).toEqual({
      subject,
      code: "stream_off",
      level: "error",
      since: NOW - 40 * SECOND,
      detail: { code: "stream_off", state: "down", reason: "not_found", levelDbfs: null },
    });
  });

  test("silent at two looks in a row is an error with its level", () => {
    const twice = stream({ outcome: "silent", levelDbfs: -71.4, badInRow: 3, badSince: NOW - 70 * SECOND });
    expect(streamFinding(twice, NOW)).toMatchObject({
      level: "error",
      since: NOW - 70 * SECOND,
      detail: { state: "silent", reason: null, levelDbfs: -71.4 },
    });
  });

  test("a stream never listened to, or not lately, is not known either way", () => {
    expect(streamFinding(stream({ checkedAt: null, outcome: null }), NOW)).toEqual(unknown);
    // Two minutes for a stream listened to every half minute...
    expect(staleAfterMs(30)).toBe(120 * SECOND);
    expect(streamFinding(stream({ checkedAt: NOW - 120 * SECOND }), NOW)).toMatchObject({ level: "ok" });
    expect(streamFinding(stream({ checkedAt: NOW - 121 * SECOND }), NOW)).toEqual(unknown);
    // ... and four turns for one listened to less often.
    expect(staleAfterMs(300)).toBe(1200 * SECOND);
    const down = stream({ checkEveryS: 300, outcome: "down", reason: "timeout", badInRow: 2, badSince: NOW - 900_000 });
    expect(streamFinding({ ...down, checkedAt: NOW - 1200 * SECOND }, NOW)).toMatchObject({ level: "error" });
    expect(streamFinding({ ...down, checkedAt: NOW - 1201 * SECOND }, NOW)).toEqual(unknown);
  });

  test("an encoder that restarts while the stream was silent is one alert, not two", () => {
    const codes = new Set(["stream_off"] as const);
    const silent = streamFinding(stream({ outcome: "silent", levelDbfs: null, badInRow: 2, badSince: NOW }), NOW);
    const down = streamFinding(stream({ outcome: "down", reason: "not_found", badInRow: 5, badSince: NOW }), NOW);
    if (silent === null || down === null || silent.level !== "error") throw new Error("both are findings");
    const opened = reconcile({ open: [], findings: [silent], codes, now: NOW, settleMs });
    expect(opened.map((change) => change.kind)).toEqual(["open"]);
    const open = [
      {
        id: "alr_1",
        code: "stream_off",
        subjectId: "str_1",
        subjectName: "Radio Pier 192",
        severity: "error" as const,
        since: NOW,
        detail: silent.detail,
        aspect: "",
        recoveringSince: null,
      },
    ];
    // The facts change; nobody is told again.
    const later = reconcile({ open, findings: [down], codes, now: NOW + 90 * SECOND, settleMs });
    expect(later.map((change) => change.kind)).toEqual(["refresh"]);
  });
});
