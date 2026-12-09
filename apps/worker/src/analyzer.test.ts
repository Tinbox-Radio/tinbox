import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { AudioAnalysis } from "@tinbox/contract";
import { AnalyzerError, commandAnalyzer, findAnalyzerBinary } from "./analyzer.ts";
import { audioFixture } from "./testing.ts";

const binary = findAnalyzerBinary();
/** CI's end-to-end job sets this: there, a missing analyser is a failure, not a skip. */
const required = process.env["TINBOX_REQUIRE_ANALYZER"] === "1";

const failure = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("finding the analyser", () => {
  test("the one named in TINBOX_ANALYZE_BIN, when it exists", () => {
    expect(findAnalyzerBinary({ TINBOX_ANALYZE_BIN: "/bin/sh" })).toBe("/bin/sh");
    expect(findAnalyzerBinary({ TINBOX_ANALYZE_BIN: "/no/such/tinbox-analyze" })).toBeNull();
  });

  test("where it is required, it is there", () => {
    if (required) expect(binary).not.toBeNull();
  });
});

describe("a program that is not the analyser", () => {
  test("one that fails is an error with its exit code", async () => {
    const error = await failure(() => commandAnalyzer("/bin/false").analyze(audioFixture("tone.mp3")));
    expect(error).toBeInstanceOf(AnalyzerError);
    expect(String(error)).toContain("exited with 1");
  });

  test("one that prints something else is an error, not a result", async () => {
    // `echo` prints the path it was given: one line, and not JSON.
    const error = await failure(() => commandAnalyzer("/bin/echo").analyze(audioFixture("tone.mp3")));
    expect(error).toBeInstanceOf(AnalyzerError);
    expect(String(error)).toContain("the contract does not know");
  });

  test("one that prints nothing is an error", async () => {
    const error = await failure(() => commandAnalyzer("/bin/true").analyze(audioFixture("tone.mp3")));
    expect(error).toBeInstanceOf(AnalyzerError);
    expect(String(error)).toContain("printed 0 lines");
  });
});

describe.skipIf(binary === null)("tinbox-analyze itself", () => {
  const analyzer = commandAnalyzer(binary ?? "");

  test("its answer for the MP3 fixture is the contract's golden fixture", async () => {
    const golden = AudioAnalysis.parse(
      await Bun.file(join(import.meta.dir, "../../../packages/contract/fixtures/AudioAnalysis.measured.json")).json(),
    );
    const analysis = await analyzer.analyze(audioFixture("tone.mp3"));
    if (analysis.kind !== "measured" || golden.kind !== "measured") throw new Error("expected measurements");
    // Whole numbers and names are exact; levels may differ in their last digit between processors.
    expect({ ...analysis, loudness: null, channels: null }).toEqual({ ...golden, loudness: null, channels: null });
    expect(analysis.loudness.integratedLufs).toBeCloseTo(golden.loudness.integratedLufs ?? Number.NaN, 1);
    expect(analysis.loudness.truePeakDbtp).toBeCloseTo(golden.loudness.truePeakDbtp ?? Number.NaN, 1);
    expect(analysis.channels).toHaveLength(2);
  });

  test("a format the box cannot play is a result, not an error", async () => {
    const analysis = await analyzer.analyze(audioFixture("tone.wma"));
    expect(analysis).toMatchObject({ kind: "unreadable", reason: "unsupported" });
    expect(analysis.file.sizeBytes).toBe(19_744);
  });

  test("a file that is not there is an error that says so", async () => {
    const error = await failure(() => analyzer.analyze("/no/such/file.mp3"));
    expect(error).toBeInstanceOf(AnalyzerError);
    expect(String(error)).toContain("cannot read the file");
  });

  test("a file named like an option is still a file", async () => {
    // Run from the fixtures folder, "--version" would be an option if it were passed as typed.
    const error = await failure(() => analyzer.analyze("--version"));
    expect(error).toBeInstanceOf(AnalyzerError);
    expect(String(error)).toContain("cannot read the file");
  });
});
