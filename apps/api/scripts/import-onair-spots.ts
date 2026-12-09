/**
 * Brings the clients, spots and campaigns of an OnAir Spots export into one station and plans
 * its ads for the days that changed:
 *
 *   DATABASE_URL=... bun apps/api/scripts/import-onair-spots.ts \
 *     --org org_... --station stn_... --export <folder> [--dry-run] [--break "14=Mid-hour"] ...
 *
 * --export is the unpacked export: the folder with one CSV file per table of Spots' database, or
 * the folder that holds it as `tables`. The library and the station's clocks come first (the
 * Caliope import): a commercial is the library item with its code, and a rule plays in the break
 * types the clocks' ad blocks became. --break gives one of Spots' ad blocks, by its minute, a
 * break type of the station by name instead.
 *
 * Safe to run again: it changes only what changed in Spots. --dry-run does everything, says what
 * would happen, and writes nothing.
 */
import { parseArgs } from "node:util";
import { createDb, isId } from "@tinbox/db";
import { station } from "@tinbox/db/schema";
import { describeSpotsReport, readSpotsExport } from "@tinbox/importer-caliope";
import { and, eq } from "drizzle-orm";
import { importOnAirSpots } from "../src/services/import-spots.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const { values } = parseArgs({
  options: {
    org: { type: "string" },
    station: { type: "string" },
    export: { type: "string" },
    break: { type: "string", multiple: true },
    "dry-run": { type: "boolean" },
  },
});
const { org: orgId, station: stationId, export: folder } = values;
const databaseUrl = process.env["DATABASE_URL"];
if (!orgId || !isId("org", orgId)) fail("Say which organisation: --org org_...");
if (!stationId || !isId("station", stationId)) fail("Say which station: --station stn_...");
if (!folder) fail("Say where the export is: --export <folder>");
if (!databaseUrl) fail("Set DATABASE_URL to the Tinbox database.");

const breakTypeNames = new Map<number, string>();
for (const value of values.break ?? []) {
  const named = /^(\d{1,2})=(.+)$/.exec(value);
  if (!named?.[1] || !named[2]) fail(`Write --break as minute=name, such as --break "14=Mid-hour". Got: ${value}`);
  breakTypeNames.set(Number(named[1]), named[2].trim());
}

const source = await readSpotsExport(folder);
console.log(
  `Read ${source.accounts.length} clients, ${source.campaigns.length} campaigns and ` +
    `${source.commercials.length} commercials from the export.`,
);
const db = createDb({ connectionString: databaseUrl, maxConnections: 2 });
try {
  await db.verifyRole();
  const [found] = await db.withOrg(orgId, (tx) =>
    tx
      .select({ id: station.id, timezone: station.timezone })
      .from(station)
      .where(and(eq(station.orgId, orgId), eq(station.id, stationId))),
  );
  if (!found) fail(`The organisation has no station ${stationId}.`);
  const report = await importOnAirSpots(db, orgId, found, source, {
    now: new Date(),
    dryRun: values["dry-run"] ?? false,
    breakTypeNames,
  });
  console.log(describeSpotsReport(report));
} finally {
  await db.close();
}
