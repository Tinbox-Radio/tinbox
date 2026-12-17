/**
 * Keeps every station scheduled ahead: the hour on air and every hour up to seven days after
 * today get a schedule, without anyone asking. Only what is missing is generated; what a person
 * planned or changed stays. Runs next to the API until it is stopped (SIGTERM or Ctrl-C);
 * several may run side by side.
 *
 *   DATABASE_URL=postgres://... bun apps/api/scripts/schedule-ahead.ts [--rest 60] [--once]
 *
 * --rest is the number of seconds between rounds: a station that fell behind has its hour on
 * air back within about one rest. --once makes one round and stops.
 */
import { parseArgs } from "node:util";
import { createDb } from "@tinbox/db";
import { z } from "zod";
import { describeAhead, runScheduleAheadLoop, scheduleAheadOnce, type AheadDeps } from "../src/schedule-ahead.ts";

const Env = z.object({ DATABASE_URL: z.url() });
const Args = z.object({
  rest: z.coerce.number().int().min(10).max(3600).default(60),
  once: z.boolean().default(false),
});

const env = Env.safeParse(process.env);
const args = Args.safeParse(parseArgs({ options: { rest: { type: "string" }, once: { type: "boolean" } } }).values);
if (!env.success || !args.success) {
  console.error("Usage: DATABASE_URL=... schedule-ahead.ts [--rest <10-3600 s>] [--once]");
  for (const issue of [...(env.error?.issues ?? []), ...(args.error?.issues ?? [])]) {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(2);
}

const db = createDb({ connectionString: env.data.DATABASE_URL, maxConnections: 2 });
const stop = new AbortController();
const onSignal = (): void => stop.abort();
process.once("SIGTERM", onSignal);
process.once("SIGINT", onSignal);
try {
  await db.verifyRole();
  const deps: AheadDeps = {
    db,
    now: () => new Date(),
    // The station's id and the error: nothing of what is planned.
    onError: (error, what) => console.error(`schedule: ${what} broke`, error),
  };
  if (args.data.once) {
    console.log(describeAhead(await scheduleAheadOnce(deps)));
  } else {
    console.log(`Keeping every station scheduled ahead; a round every ${args.data.rest} s.`);
    await runScheduleAheadLoop(deps, {
      signal: stop.signal,
      restMs: args.data.rest * 1000,
      onRound: (report) => console.log(describeAhead(report)),
    });
  }
} finally {
  process.off("SIGTERM", onSignal);
  process.off("SIGINT", onSignal);
  await db.close();
}
