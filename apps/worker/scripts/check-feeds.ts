/**
 * Keeps the bulletins coming: looks at every feed whose source Tinbox reads itself (a web address
 * or an FTP server) when its time has come, and takes a new file in as the feed's newest bulletin.
 * Runs until it is stopped (SIGTERM or Ctrl-C); several may run side by side.
 *
 *   DATABASE_URL=postgres://... TINBOX_MEDIA_ROOT=/var/lib/tinbox/media TINBOX_SECRET_KEY=... \
 *     bun apps/worker/scripts/check-feeds.ts [--rest 30] [--once]
 *
 * --rest is the number of seconds between rounds (each feed has its own rhythm; this is only how
 * often the worker asks which feeds are due). --once makes one round and stops. TINBOX_SECRET_KEY
 * and TINBOX_MEDIA_ROOT are the API's own: the key opens the passwords the API sealed. The
 * analyser is `tinbox-analyze`: build it with `cargo build --release -p tinbox-analyze`, or name
 * it in TINBOX_ANALYZE_BIN.
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDueFeeds, createFetcher, createSecretBox, type BulletinDeps } from "@tinbox/bulletins/ingest";
import { createDb } from "@tinbox/db";
import { commandAnalyzer, diskStore, findAnalyzerBinary } from "@tinbox/media";
import { describeRound, runFeedLoop } from "../src/feed-loop.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

/** Never a source's address or a password: a feed's id says enough to find it. */
function onError(error: unknown, feedId?: string): void {
  console.error(feedId === undefined ? "feeds: a round broke" : `feeds: looking at ${feedId} broke`, error);
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const restSeconds = Number(option("--rest") ?? 30);
const once = args.includes("--once");
const databaseUrl = process.env["DATABASE_URL"];
const mediaRoot = process.env["TINBOX_MEDIA_ROOT"];
const secretKey = process.env["TINBOX_SECRET_KEY"];
const binary = findAnalyzerBinary();

if (!Number.isFinite(restSeconds) || restSeconds < 1 || restSeconds > 3600) fail("--rest takes 1 to 3600 seconds.");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");
if (!mediaRoot) fail("Set TINBOX_MEDIA_ROOT to the folder Tinbox keeps its media in.");
if (!secretKey) fail("Set TINBOX_SECRET_KEY to the key the API seals feed passwords with.");
if (!binary) fail("No analyser. Build it (cargo build --release -p tinbox-analyze) or set TINBOX_ANALYZE_BIN.");

const scratch = join(process.env["TINBOX_SCRATCH"] ?? tmpdir(), "tinbox-feeds");
await mkdir(scratch, { recursive: true });

const db = createDb({ connectionString: databaseUrl, maxConnections: 8 });
const stop = new AbortController();
const onSignal = (): void => stop.abort();
process.once("SIGTERM", onSignal);
process.once("SIGINT", onSignal);
try {
  await db.verifyRole();
  const deps: BulletinDeps = {
    db,
    store: diskStore(mediaRoot),
    analyzer: commandAnalyzer(binary),
    now: () => new Date(),
    secrets: await createSecretBox(secretKey),
    fetchSource: createFetcher(),
    scratch,
  };
  if (once) {
    console.log(describeRound(await checkDueFeeds(deps, { onError })));
  } else {
    console.log(`Looking for due feeds every ${restSeconds} s.`);
    await runFeedLoop(deps, {
      signal: stop.signal,
      restMs: restSeconds * 1000,
      due: { onError },
      onRound: (report) => console.log(describeRound(report)),
      onError,
    });
  }
} finally {
  process.off("SIGTERM", onSignal);
  process.off("SIGINT", onSignal);
  await db.close();
}
