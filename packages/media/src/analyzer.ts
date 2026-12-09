import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { AudioAnalysis } from "@tinbox/contract";

/** Measures one audio file. The real one is the Rust program; tests may pass their own. */
export interface Analyzer {
  analyze(path: string): Promise<AudioAnalysis>;
}

/** The analyser produced no result: the file could not be read, or the program is broken. */
export class AnalyzerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AnalyzerError";
  }
}

/** A file that hangs the decoder must not hang the run. A two-hour show takes half a minute. */
const TIMEOUT_MS = 10 * 60_000;

/**
 * Runs `tinbox-analyze` (box/crates/analyze) on one file and checks its answer against the
 * contract. One process per file: a file that crashes the decoder costs that file only.
 */
export function commandAnalyzer(binary: string): Analyzer {
  return {
    async analyze(path) {
      // An absolute path cannot be mistaken for an option.
      const proc = Bun.spawn([binary, resolve(path)], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: TIMEOUT_MS,
      });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      if (code !== 0) {
        throw new AnalyzerError(`tinbox-analyze exited with ${code}: ${err.trim() || "no message"}`);
      }
      const lines = out.split("\n").filter((line) => line.trim() !== "");
      const [line] = lines;
      if (line === undefined || lines.length !== 1) {
        throw new AnalyzerError(`tinbox-analyze printed ${lines.length} lines for one file`);
      }
      try {
        return AudioAnalysis.parse(JSON.parse(line));
      } catch (cause) {
        throw new AnalyzerError("tinbox-analyze printed something the contract does not know", { cause });
      }
    },
  };
}

/**
 * Where the analyser is: `TINBOX_ANALYZE_BIN`, or the workspace's own build (release first).
 * `null` when there is none, which a caller reports in its own words.
 */
export function findAnalyzerBinary(env: Record<string, string | undefined> = process.env): string | null {
  const named = env["TINBOX_ANALYZE_BIN"];
  if (named) return existsSync(named) ? named : null;
  const workspace = join(import.meta.dir, "..", "..", "..");
  const builds = ["release", "debug"].map((profile) => join(workspace, "target", profile, "tinbox-analyze"));
  return builds.find((build) => existsSync(build)) ?? null;
}
