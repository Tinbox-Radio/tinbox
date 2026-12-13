/**
 * Measures again, with today's analyser, every stored file that an older one measured: when a
 * new version of the analysis says more of a file (its waveform), the whole library gets it
 * without anybody sending a file in again. One file at a time; an item's cue points are left
 * as they are. Runs until it is stopped (SIGTERM or Ctrl-C), resting while nothing is left.
 *
 *   DATABASE_URL=postgres://... TINBOX_MEDIA_ROOT=/var/lib/tinbox/media \
 *     bun apps/worker/scripts/analyse-again.ts [--rest 3600] [--once]
 *
 * --rest is the number of seconds to rest once nothing is left; --once makes rounds until
 * nothing is left and stops. The analyser is `tinbox-analyze`: build it with
 * `cargo build --release -p tinbox-analyze`, or name it in TINBOX_ANALYZE_BIN.
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@tinbox/db";
import { commandAnalyzer, diskStore, findAnalyzerBinary } from "@tinbox/media";
import { analyseAgain, describeAgain, runAnalyseAgainLoop, type AgainDeps } from "../src/analyse-again.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

/** A file goes by its id: that says enough to find it. */
function onError(error: unknown, mediaFileId: string): void {
  console.error(`analyses: measuring ${mediaFileId} again broke`, error);
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const restSeconds = Number(option("--rest") ?? 3600);
const once = args.includes("--once");
const databaseUrl = process.env["DATABASE_URL"];
const mediaRoot = process.env["TINBOX_MEDIA_ROOT"];
const binary = findAnalyzerBinary();

if (!Number.isFinite(restSeconds) || restSeconds < 1 || restSeconds > 86_400) fail("--rest takes 1 to 86400 seconds.");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");
if (!mediaRoot) fail("Set TINBOX_MEDIA_ROOT to the folder Tinbox keeps its media in.");
if (!binary) fail("No analyser. Build it (cargo build --release -p tinbox-analyze) or set TINBOX_ANALYZE_BIN.");

const scratch = join(process.env["TINBOX_SCRATCH"] ?? tmpdir(), "tinbox-analyses");
await mkdir(scratch, { recursive: true });

const db = createDb({ connectionString: databaseUrl, maxConnections: 2 });
const stop = new AbortController();
const onSignal = (): void => stop.abort();
process.once("SIGTERM", onSignal);
process.once("SIGINT", onSignal);
try {
  await db.verifyRole();
  const deps: AgainDeps = {
    db,
    store: diskStore(mediaRoot),
    analyzer: commandAnalyzer(binary),
    now: () => new Date(),
    scratch,
  };
  if (once) {
    const passOver = new Set<string>();
    let more = true;
    while (more && !stop.signal.aborted) {
      // oxlint-disable-next-line no-await-in-loop
      const round = await analyseAgain(deps, { passOver, onError });
      console.log(describeAgain(round));
      more = round.more;
    }
  } else {
    console.log(`Measuring older files again; resting ${restSeconds} s once none is left.`);
    await runAnalyseAgainLoop(deps, {
      signal: stop.signal,
      restMs: restSeconds * 1000,
      onError,
      onRound: (round) => console.log(describeAgain(round)),
      onBroke: (error) => console.error("analyses: a round broke", error),
    });
  }
} finally {
  process.off("SIGTERM", onSignal);
  process.off("SIGINT", onSignal);
  await db.close();
}
