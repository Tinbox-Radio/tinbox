import { daysBetween } from "@tinbox/ads";
import type { Db } from "@tinbox/db";
import { importSpots, type SpotsExport, type SpotsReport } from "@tinbox/importer-caliope";
import type { StationContext } from "../principal.ts";
import { loadProgramme } from "./programme.ts";
import { replanAds, syncBreaksFrom } from "./schedule.ts";

export interface ImportSpotsOptions {
  now: Date;
  /** Do everything, report, then roll back. */
  dryRun?: boolean;
  /** Break types for Spots' ad blocks by name, for a station whose clocks did not come from Caliope. */
  breakTypeNames?: ReadonlyMap<number, string>;
}

/**
 * Brings an OnAir Spots export into a station and plans the days it changed, in one transaction:
 * the breaks never show campaigns that are half there. A dry run plans too, and rolls back.
 */
export function importOnAirSpots(
  db: Db,
  orgId: string,
  station: StationContext,
  source: SpotsExport,
  options: ImportSpotsOptions,
): Promise<SpotsReport> {
  return importSpots(db, orgId, station.id, source, {
    ...options,
    replan: async (tx, range) => {
      const days = daysBetween(range.from, range.to) + 1;
      const outcome = await replanAds(tx, orgId, station, { from: range.from, days }, options.now);
      // Other jingles around the breaks: the hours that have a schedule are laid out again.
      if (range.jingles) {
        await syncBreaksFrom(tx, orgId, station.id, await loadProgramme(tx, orgId, station.id), options.now);
      }
      return {
        placed: outcome.placed,
        unplacedPlays: outcome.unplaced.reduce((sum, line) => sum + line.count, 0),
      };
    },
  });
}
