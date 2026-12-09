/**
 * Test support for the worker: scratch folders, the audio fixtures of box/crates/audio, and an
 * analyser that answers from the contract's golden fixture instead of decoding.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioAnalysis, type AudioMeasurement } from "@tinbox/contract";
import type { Analyzer } from "./analyzer.ts";
import { sha256OfFile } from "./store.ts";

/** A folder that exists until `dispose()`. */
export async function scratchFolder(): Promise<{ path: string; dispose(): Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), "tinbox-worker-"));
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
