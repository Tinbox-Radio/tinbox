import type { Db } from "@tinbox/db";
import { station } from "@tinbox/db/schema";
import { wallTime } from "@tinbox/scheduler";
import { asc, isNull } from "drizzle-orm";
import { writeAudit } from "./audit.ts";
import { generateSchedule } from "./services/schedule.ts";
import { restFor } from "./watch.ts";

/**
 * Keeping every station scheduled ahead: the standing job that gives each hour from the one on
 * air to `AHEAD_DAYS` days after today a schedule, without anyone asking. It is not a request:
 * `scripts/schedule-ahead.ts` runs it next to the API. It only fills what is missing; what is
 * there is left as it is, so a person's changes stay. Several may run side by side: a station's
 * schedule takes one change at a time (the advisory lock of `generateSchedule`), and the second
 * finds the hours there.
 */

/** Days after the station's today that are kept scheduled: with today, a box always holds a week. */
export const AHEAD_DAYS = 7;

/** Who the audit trail says generated the hours. */
export const AHEAD_ACTOR = "schedule-ahead";

export interface AheadDeps {
  db: Db;
  now: () => Date;
  /** Told when one station's round breaks; the others go on. */
  onError: (error: unknown, what: string) => void;
}

export interface AheadReport {
  stations: number;
  /** Stations that were given hours in this round. */
  filled: number;
  /** Hours given a schedule. */
  generated: number;
  entries: number;
  /** Hours the generator had something to say about. */
  hoursWithWarnings: number;
  /** Stations whose round broke. */
  broken: number;
}

/** One round over every station that is not archived. */
export async function scheduleAheadOnce(deps: AheadDeps, days: number = AHEAD_DAYS): Promise<AheadReport> {
  const now = deps.now();
  const stations = await deps.db.withSystem("fan-out", (tx) =>
    tx
      .select({ orgId: station.orgId, id: station.id, timezone: station.timezone })
      .from(station)
      .where(isNull(station.archivedAt))
      .orderBy(asc(station.id)),
  );
  const report: AheadReport = { stations: 0, filled: 0, generated: 0, entries: 0, hoursWithWarnings: 0, broken: 0 };
  for (const { orgId, ...found } of stations) {
    report.stations += 1;
    try {
      // One station after the other: each holds its schedule's lock while it is generated.
      // oxlint-disable-next-line no-await-in-loop
      const done = await deps.db.withOrg(orgId, async (tx) => {
        const options = {
          from: wallTime(now.getTime(), found.timezone).day,
          days: days + 1,
          replace: false,
          allowMissingAudio: false,
          waitForClock: true,
        };
        const result = await generateSchedule(tx, orgId, found, options, now);
        if (result.generated > 0) {
          await writeAudit(tx, {
            orgId,
            stationId: found.id,
            actor: { kind: "system", id: AHEAD_ACTOR },
            action: "schedule.generate",
            entityType: "schedule",
            entityId: found.id,
            after: { from: options.from, days: options.days, replace: false, ...result },
          });
        }
        return result;
      });
      if (done.generated > 0) report.filled += 1;
      report.generated += done.generated;
      report.entries += done.entries;
      report.hoursWithWarnings += done.hoursWithWarnings;
    } catch (error) {
      report.broken += 1;
      deps.onError(error, `scheduling ${found.id} ahead`);
    }
  }
  return report;
}

export interface AheadLoopOptions {
  signal: AbortSignal;
  /** Between rounds. A station that has fallen behind gets its hour on air at most this late. */
  restMs: number;
  /** Told after every round that generated something or broke. */
  onRound?: (report: AheadReport) => void;
  /** Resting, for tests: resolves after `ms` or as soon as the signal aborts. */
  rest?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Runs until `signal` aborts. Resolves with the number of rounds it made. */
export async function runScheduleAheadLoop(deps: AheadDeps, options: AheadLoopOptions): Promise<number> {
  const rest = options.rest ?? restFor;
  let rounds = 0;
  while (!options.signal.aborted) {
    // One round after the other: that is the loop.
    /* oxlint-disable no-await-in-loop */
    try {
      const report = await scheduleAheadOnce(deps);
      rounds += 1;
      if (report.generated + report.broken > 0) options.onRound?.(report);
    } catch (error) {
      deps.onError(error, "a round of scheduling ahead");
    }
    await rest(options.restMs, options.signal);
    /* oxlint-enable no-await-in-loop */
  }
  return rounds;
}

/** One line for the log about a round. */
export function describeAhead(report: AheadReport): string {
  const parts = [
    `${report.stations} stations`,
    `${report.generated} hours generated at ${report.filled}`,
    `${report.entries} entries`,
  ];
  if (report.hoursWithWarnings > 0) parts.push(`${report.hoursWithWarnings} hours with warnings`);
  if (report.broken > 0) parts.push(`${report.broken} stations broke`);
  return `schedule: ${parts.join(", ")}`;
}
