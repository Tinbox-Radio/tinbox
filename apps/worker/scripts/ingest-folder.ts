/**
 * Brings the audio of an imported library into Tinbox: every file under --root that an item of
 * the organisation points at is stored under its hash in --store, analysed, checked for faults
 * and linked to its items.
 *
 *   DATABASE_URL=postgres://... bun apps/worker/scripts/ingest-folder.ts \
 *     --org org_... --root /mnt/library --store /var/lib/tinbox/media [--concurrency 8]
 *
 * --root is the old system's library folder (for Radio Beach: the copy of its U: drive), on a
 * disk or a mounted bucket. --store is Tinbox's own media folder. The analyser is
 * `tinbox-analyze`: build it with `cargo build --release -p tinbox-analyze`, or name it in
 * TINBOX_ANALYZE_BIN. Safe to stop and to run again: what is done is only hashed the next time.
 */
import { createDb, isId } from "@tinbox/db";
import { commandAnalyzer, findAnalyzerBinary } from "../src/analyzer.ts";
import { listAudioFiles } from "../src/folder.ts";
import { describeIngest, ingestFolder } from "../src/ingest.ts";
import { diskStore } from "../src/store.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const orgId = option("--org");
const root = option("--root");
const store = option("--store");
const concurrency = Number(option("--concurrency") ?? navigator.hardwareConcurrency);
const databaseUrl = process.env["DATABASE_URL"];
const binary = findAnalyzerBinary();

if (!orgId || !isId("org", orgId)) fail("Say which organisation: --org org_...");
if (!root) fail("Say where the audio files are: --root /path/to/library");
if (!store) fail("Say where Tinbox keeps its media: --store /path/to/media");
if (!Number.isInteger(concurrency) || concurrency < 1) fail("--concurrency takes a whole number from 1.");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");
if (!binary) fail("No analyser. Build it (cargo build --release -p tinbox-analyze) or set TINBOX_ANALYZE_BIN.");

const db = createDb({ connectionString: databaseUrl, maxConnections: Math.min(concurrency, 16) });
try {
  await db.verifyRole();
  const files = await listAudioFiles(root);
  console.log(`Found ${files.length} audio files under ${root}. Analysing ${concurrency} at a time.`);
  const started = Date.now();
  const report = await ingestFolder(
    { db, store: diskStore(store), analyzer: commandAnalyzer(binary), now: () => new Date() },
    orgId,
    files,
    {
      concurrency,
      onProgress: (done) => {
        if (done % 500 === 0) console.log(`  ${done} of ${files.length}`);
      },
    },
  );
  console.log(describeIngest(report));
  console.log(`Took ${Math.round((Date.now() - started) / 1000)} s.`);
  if (report.filesFailed > 0) process.exitCode = 1;
} finally {
  await db.close();
}
