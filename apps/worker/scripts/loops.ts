/**
 * Everything that is not a request, in one container: the watch that raises alerts
 * (apps/api/scripts/watch.ts), what keeps every station scheduled a week ahead
 * (apps/api/scripts/schedule-ahead.ts), the reader of the feeds' sources (check-feeds.ts), the
 * listener to the public streams (check-streams.ts) and what measures files again that an
 * older analyser measured (analyse-again.ts). Each stays a program of its own; this one
 * starts them, and when it is told to stop (SIGTERM or Ctrl-C) or one of them ends, stops them
 * all and ends itself, so that whatever runs the container starts all of it again.
 *
 *   DATABASE_URL=postgres://... PUBLIC_URL=https://... TINBOX_MEDIA_ROOT=/media \
 *     TINBOX_SECRET_KEY=... bun apps/worker/scripts/loops.ts
 *
 * The settings are the programs' own, each checked by the program that needs it; the
 * analyser must be built or named in TINBOX_ANALYZE_BIN. The streams are listened to from here,
 * so this must run where it reaches the public internet directly.
 */
import { join } from "node:path";
import { runTogether, type Program } from "../src/together.ts";

/** A container platform gives ten seconds between asking and ending: the loops get eight of them. */
const GRACE_MS = 8000;

const repository = join(import.meta.dir, "..", "..", "..");
const script = (...path: string[]): string[] => [process.execPath, join(repository, ...path)];
const programs: Program[] = [
  { name: "watch", command: script("apps", "api", "scripts", "watch.ts") },
  { name: "schedule", command: script("apps", "api", "scripts", "schedule-ahead.ts") },
  { name: "feeds", command: script("apps", "worker", "scripts", "check-feeds.ts") },
  { name: "streams", command: script("apps", "worker", "scripts", "check-streams.ts") },
  { name: "analyses", command: script("apps", "worker", "scripts", "analyse-again.ts") },
];

const stop = new AbortController();
const onSignal = (): void => stop.abort();
process.once("SIGTERM", onSignal);
process.once("SIGINT", onSignal);
console.log(`Starting ${programs.map((program) => program.name).join(", ")}.`);
const result = await runTogether(programs, {
  signal: stop.signal,
  graceMs: GRACE_MS,
  say: (line) => console.error(`loops: ${line}`),
});
process.off("SIGTERM", onSignal);
process.off("SIGINT", onSignal);
// Stopped because it was asked to: that went well. Anything else is for the platform to mend.
process.exit(result.outcome === "stopped" ? 0 : 1);
