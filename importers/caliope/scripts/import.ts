/**
 * Brings a Caliope library into one Tinbox organisation and, with --station, its clocks, day
 * templates, week and recent plays into one station.
 *
 *   CALIOPE_URL=postgres://... DATABASE_URL=postgres://... \
 *     bun importers/caliope/scripts/import.ts --org org_... [--station stn_...] [--dry-run]
 *       [--history-days 90] [--break "3=Top of hour"] [--break "14=Mid-hour"] ...
 *
 * CALIOPE_URL is the Caliope OnAir database (read only: the connection refuses writes).
 * DATABASE_URL is Tinbox's, with the login role the API uses. Safe to run again: it changes only
 * what changed in Caliope since the last run. The station's part needs the library in Tinbox: a
 * dry run of both on an empty organisation stops after the library.
 *
 * --history-days: every play of that many days, counted back from the newest, plus the last play
 * of every item before that. Of spots and promos every play comes over, however old: they are the
 * proof of play. --break names the break type of one of Caliope's ad blocks; blocks given the same
 * name share a break type.
 */
import { createDb, isId } from "@tinbox/db";
import { station } from "@tinbox/db/schema";
import { and, eq } from "drizzle-orm";
import {
  describeProgrammingReport,
  describeReport,
  importLibrary,
  importProgramming,
  openCaliope,
  readCaliopeLibrary,
  readCaliopePlays,
  readCaliopeProgramming,
} from "../src/index.ts";
import { kindOf } from "../src/map.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const args = process.argv.slice(2);
const valuesOf = (flag: string): string[] =>
  args.flatMap((arg, index) => (arg === flag ? [args[index + 1] ?? ""] : []));
const [orgId] = valuesOf("--org");
const [stationId] = valuesOf("--station");
const [historyDays = "90"] = valuesOf("--history-days");
const dryRun = args.includes("--dry-run");
const caliopeUrl = process.env["CALIOPE_URL"];
const databaseUrl = process.env["DATABASE_URL"];

if (!orgId || !isId("org", orgId)) fail("Say which organisation: --org org_...");
if (stationId !== undefined && !isId("station", stationId)) fail("Not a station: --station stn_...");
if (!/^\d{1,5}$/.test(historyDays)) fail("Give --history-days as a number of days.");
if (!caliopeUrl) fail("Set CALIOPE_URL to the Caliope database.");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");

const breakNames = new Map<number, string>();
for (const value of valuesOf("--break")) {
  const named = /^(\d+)=(.+)$/.exec(value);
  if (!named?.[1] || !named[2]) fail(`Write --break as block=name, such as --break "3=Top of hour". Got: ${value}`);
  breakNames.set(Number(named[1]), named[2].trim());
}

const caliope = await openCaliope(caliopeUrl);
const db = createDb({ connectionString: databaseUrl, maxConnections: 2 });
try {
  await db.verifyRole();
  const library = await readCaliopeLibrary(caliope.query);
  console.log(`Read ${library.items.length} items and ${library.categories.length} categories from Caliope.`);
  const now = new Date();
  const report = await importLibrary(db, orgId, library, { now, dryRun });
  console.log(describeReport(report));

  if (stationId !== undefined) {
    const [found] = await db.withOrg(orgId, (tx) =>
      tx
        .select({ timezone: station.timezone })
        .from(station)
        .where(and(eq(station.orgId, orgId), eq(station.id, stationId))),
    );
    if (!found) fail(`The organisation has no station ${stationId}.`);
    const programming = await readCaliopeProgramming(caliope.query);
    console.log(`Read ${programming.clocks.length} clocks and ${programming.templates.length} templates from Caliope.`);
    // Every play of a spot or promo, however old: the proof of play of the years before Tinbox.
    const everyPlayOf = library.items
      .filter((entry) => ["spot", "promo"].includes(kindOf(entry.type)))
      .map((entry) => entry.id);
    const plays = readCaliopePlays(caliope.query, {
      timeZone: found.timezone,
      days: Number(historyDays),
      everyPlayOf,
    });
    const done = await importProgramming(
      db,
      orgId,
      stationId,
      { programming, categories: library.categories, plays },
      { now, dryRun, breakNames },
    );
    console.log(describeProgrammingReport(done));
  }
} finally {
  await caliope.close();
  await db.close();
}
