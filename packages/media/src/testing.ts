/**
 * Test support for whoever stores or analyses audio: scratch folders, the audio fixtures of box/crates/audio, and an
 * analyser that answers from the contract's golden fixture instead of decoding.
 */
import { openSync, readSync, closeSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioAnalysis, type AudioMeasurement } from "@tinbox/contract";
import type { Analyzer } from "./analyzer.ts";
import { sha256OfFile } from "./store.ts";

/** A folder that exists until `dispose()`. */
export async function scratchFolder(): Promise<{ path: string; dispose(): Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), "tinbox-media-"));
  return { path, dispose: () => rm(path, { recursive: true, force: true }) };
}

const WORKSPACE = join(import.meta.dir, "..", "..", "..");

/** A committed audio fixture: `tone.mp3`, `tone.flac`, `tone.wma`... (2 s of tone each). */
export const audioFixture = (name: string): string => join(WORKSPACE, "box/crates/audio/tests/fixtures", name);

async function goldenMeasurement(): Promise<AudioMeasurement> {
  const golden = AudioAnalysis.parse(
    await Bun.file(join(WORKSPACE, "packages/contract/fixtures/AudioAnalysis.measured.json")).json(),
  );
  if (golden.kind !== "measured") throw new Error("the measured fixture is not a measurement");
  return golden;
}

/**
 * An analyser that does not decode: it hashes the file and answers with the golden measurement,
 * changed by `change(path)` when a test wants a particular file to be different. `calls` lists
 * the files it was asked about, so a test can see what was not analysed again.
 */
export function fakeAnalyzer(
  change: (path: string) => Partial<AudioMeasurement> | "unreadable" = () => ({}),
): Analyzer & {
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    async analyze(path) {
      calls.push(path);
      const { sha256, bytes } = await sha256OfFile(path);
      const file = { sha256, sizeBytes: bytes };
      const golden = await goldenMeasurement();
      const changed = change(path);
      if (changed === "unreadable") {
        return {
          kind: "unreadable",
          analysisVersion: golden.analysisVersion,
          file,
          reason: "unsupported",
          detail: "not a known audio file",
        };
      }
      return AudioAnalysis.parse({ ...golden, ...changed, file });
    },
  };
}

/** How a file starts, as text: enough to tell the test files below apart. */
function startOf(path: string): string {
  const file = openSync(path, "r");
  try {
    const bytes = new Uint8Array(16);
    return new TextDecoder().decode(bytes.subarray(0, readSync(file, bytes, 0, bytes.byteLength, 0)));
  } finally {
    closeSync(file);
  }
}

/** What the analyser says of a file without any signal: no cue points, no levels, no loudness. */
const NOTHING_TO_HEAR: Partial<AudioMeasurement> = {
  cues: null,
  channels: [
    { rmsDbfs: null, peakDbfs: null },
    { rmsDbfs: null, peakDbfs: null },
  ],
  correlation: null,
  loudness: { integratedLufs: null, rangeLu: null, truePeakDbtp: null },
};

/**
 * A pretend analyser that judges a file by how it starts, for tests that send bytes in: a web
 * page (`<html`) cannot be read, a file that starts with `silence` has nothing to hear, and
 * anything else is audio with the golden measurement.
 */
export function contentAnalyzer(): ReturnType<typeof fakeAnalyzer> {
  return fakeAnalyzer((path) => {
    const start = startOf(path);
    if (start.startsWith("<html")) return "unreadable";
    return start.startsWith("silence") ? NOTHING_TO_HEAR : {};
  });
}
