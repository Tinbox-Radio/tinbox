import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Analyzer } from "@tinbox/media";
import { lookOf, type StreamLimits, type StreamLook } from "../stream.ts";
import { ListenError, type StreamListener } from "./listen.ts";

/** What a look at a stream needs from outside. */
export interface LookDeps {
  listen: StreamListener;
  /** Measures the captured sound: the same program that measures the library. */
  analyzer: Analyzer;
  /** A folder on this machine. Each look makes its own folder in it and removes it. */
  scratch: string;
  limits?: StreamLimits;
}

/**
 * One look at a stream: listen to a few seconds and measure them. A stream that cannot be
 * listened to is `down`; any other failure (no analyser, no disk) is thrown, since it says
 * nothing about the stream.
 */
export async function lookAtStream(deps: LookDeps, address: string): Promise<StreamLook> {
  let capture;
  try {
    capture = await deps.listen(address);
  } catch (error) {
    if (!(error instanceof ListenError)) throw error;
    return { outcome: "down", reason: error.reason };
  }
  const folder = await mkdtemp(join(deps.scratch, "stream-"));
  try {
    const path = join(folder, "capture");
    await Bun.write(path, capture.bytes);
    return lookOf(await deps.analyzer.analyze(path), capture.contentType, deps.limits);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
