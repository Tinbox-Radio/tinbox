/**
 * Brings a Caliope library into one Tinbox organisation.
 *
 *   CALIOPE_URL=postgres://... DATABASE_URL=postgres://... \
 *     bun importers/caliope/scripts/import.ts --org org_... [--dry-run]
 *
 * CALIOPE_URL is the Caliope OnAir database (read only: the connection refuses writes).
 * DATABASE_URL is Tinbox's, with the login role the API uses. Safe to run again: it changes only
 * what changed in Caliope since the last run.
 */
import { createDb, isId } from "@tinbox/db";
import { describeReport, importLibrary, openCaliope, readCaliopeLibrary } from "../src/index.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const args = process.argv.slice(2);
const orgAt = args.indexOf("--org");
const orgId = orgAt === -1 ? undefined : args[orgAt + 1];
const dryRun = args.includes("--dry-run");
const caliopeUrl = process.env["CALIOPE_URL"];
const databaseUrl = process.env["DATABASE_URL"];

if (!orgId || !isId("org", orgId)) fail("Say which organisation: --org org_...");
if (!caliopeUrl) fail("Set CALIOPE_URL to the Caliope database.");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");

const caliope = await openCaliope(caliopeUrl);
const db = createDb({ connectionString: databaseUrl, maxConnections: 2 });
try {
  await db.verifyRole();
  const library = await readCaliopeLibrary(caliope.query);
  console.log(`Read ${library.items.length} items and ${library.categories.length} categories from Caliope.`);
  const report = await importLibrary(db, orgId, library, { now: new Date(), dryRun });
  console.log(describeReport(report));
} finally {
  await caliope.close();
  await db.close();
}
