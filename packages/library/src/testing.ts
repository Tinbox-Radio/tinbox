import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AudioAnalysis, type AudioMeasurement, type AudioUnreadable } from "@tinbox/contract";

const fixture = (name: string) =>
  AudioAnalysis.parse(
    JSON.parse(readFileSync(join(import.meta.dir, "../../contract/fixtures", `${name}.json`), "utf8")),
  );

/** The analyser's real output for a healthy 2 s MP3 (the contract's golden fixture). */
export function healthyFile(): AudioMeasurement {
  const analysis = fixture("AudioAnalysis.measured");
  if (analysis.kind !== "measured") throw new Error("the measured fixture is not a measurement");
  return analysis;
}

/** The analyser's real output for a WMA file. */
export function unreadableFile(): AudioUnreadable {
  const analysis = fixture("AudioAnalysis.unreadable");
  if (analysis.kind !== "unreadable") throw new Error("the unreadable fixture is readable");
  return analysis;
}
