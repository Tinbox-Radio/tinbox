/**
 * Listens to the stations' public streams from outside, the way a listener does: a few seconds
 * of every stream whose turn has come, measured by the analyser. What it hears is written down;
 * the watch (apps/api/scripts/watch.ts) raises the alert when a stream is down or silent twice
 * in a row. Runs until it is stopped (SIGTERM or Ctrl-C); several may run side by side.
 *
 *   DATABASE_URL=postgres://... bun apps/worker/scripts/check-streams.ts [--rest 5] [--once]
 *
 * --rest is the number of seconds between rounds (each stream has its own rhythm; this is only
 * how often the worker asks which are due). --once makes one round and stops. The analyser is
 * `tinbox-analyze`: build it with `cargo build --release -p tinbox-analyze`, or name it in
 * TINBOX_ANALYZE_BIN.
 *
 * It must run where it reaches the public internet directly: behind an outgoing proxy, the proxy
 * and not this program would decide where a stream's name leads.
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@tinbox/db";
import { commandAnalyzer, findAnalyzerBinary } from "@tinbox/media";
import { checkDueStreams, createListener, type StreamDeps } from "@tinbox/monitoring/probe";
import { describeStreams, runStreamLoop } from "../src/stream-loop.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

/** A stream's id says enough to find it. */
function onError(error: unknown, streamId?: string): void {
  console.error(streamId === undefined ? "streams: a round broke" : `streams: listening to ${streamId} broke`, error);
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const restSeconds = Number(option("--rest") ?? 5);
const once = args.includes("--once");
const databaseUrl = process.env["DATABASE_URL"];
const binary = findAnalyzerBinary();

if (!Number.isFinite(restSeconds) || restSeconds < 1 || restSeconds > 300) fail("--rest takes 1 to 300 seconds.");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");
if (!binary) fail("No analyser. Build it (cargo build --release -p tinbox-analyze) or set TINBOX_ANALYZE_BIN.");

const scratch = join(process.env["TINBOX_SCRATCH"] ?? tmpdir(), "tinbox-streams");
await mkdir(scratch, { recursive: true });

const db = createDb({ connectionString: databaseUrl, maxConnections: 8 });
const stop = new AbortController();
const onSignal = (): void => stop.abort();
process.once("SIGTERM", onSignal);
process.once("SIGINT", onSignal);
try {
  await db.verifyRole();
  const deps: StreamDeps = {
    db,
    now: () => new Date(),
    listen: createListener(),
    analyzer: commandAnalyzer(binary),
    scratch,
  };
  if (once) {
    console.log(describeStreams(await checkDueStreams(deps, { onError })));
  } else {
    console.log(`Listening for due streams every ${restSeconds} s.`);
    await runStreamLoop(deps, {
      signal: stop.signal,
      restMs: restSeconds * 1000,
      due: { onError },
      onRound: (report) => console.log(describeStreams(report)),
      onError,
    });
  }
} finally {
  process.off("SIGTERM", onSignal);
  process.off("SIGINT", onSignal);
  await db.close();
}
