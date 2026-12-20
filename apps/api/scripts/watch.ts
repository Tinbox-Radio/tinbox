/**
 * The watch: looks at every station, writes down what is wrong and tells people. Runs next to
 * the API until it is stopped (SIGTERM or Ctrl-C); several may run side by side.
 *
 *   DATABASE_URL=postgres://... PUBLIC_URL=https://... bun apps/api/scripts/watch.ts \
 *     [--rest 15] [--feeds 60] [--once]
 *
 * --rest is the number of seconds between rounds: a box that goes quiet is noticed two minutes
 * after it was last heard, give or take one rest. --feeds is how often, in seconds, a station's
 * bulletins are looked at. --once makes one round and stops.
 *
 * Notices go out through Resend with RESEND_API_KEY and TINBOX_MAIL_FROM; without them they are
 * printed instead of sent.
 */
import { parseArgs } from "node:util";
import { createDb } from "@tinbox/db";
import { z } from "zod";
import { loadDrivers } from "../src/drivers.ts";
import { mailerFromEnv } from "../src/mailer.ts";
import { describeRound, pruneAlerts, runWatchLoop, sendDueNotices, watchOnce, type WatchDeps } from "../src/watch.ts";

const Env = z.object({ DATABASE_URL: z.url(), PUBLIC_URL: z.url() });
const Args = z.object({
  rest: z.coerce.number().int().min(1).max(300).default(15),
  feeds: z.coerce.number().int().min(10).max(3600).default(60),
  once: z.boolean().default(false),
});

const env = Env.safeParse(process.env);
const args = Args.safeParse(
  parseArgs({ options: { rest: { type: "string" }, feeds: { type: "string" }, once: { type: "boolean" } } }).values,
);
if (!env.success || !args.success) {
  console.error("Usage: DATABASE_URL=... PUBLIC_URL=... watch.ts [--rest <1-300 s>] [--feeds <10-3600 s>] [--once]");
  for (const issue of [...(env.error?.issues ?? []), ...(args.error?.issues ?? [])]) {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(2);
}

const db = createDb({ connectionString: env.data.DATABASE_URL, maxConnections: 4 });
const stop = new AbortController();
const onSignal = (): void => stop.abort();
process.once("SIGTERM", onSignal);
process.once("SIGINT", onSignal);
try {
  await db.verifyRole();
  const deps: WatchDeps = {
    db,
    mailer: mailerFromEnv(process.env),
    drivers: await loadDrivers(),
    now: () => new Date(),
    publicUrl: env.data.PUBLIC_URL,
    // Never an address or a message's text: what broke, and the error.
    onError: (error, what) => console.error(`watch: ${what} broke`, error),
  };
  const feedsEveryMs = args.data.feeds * 1000;
  if (args.data.once) {
    const round = await watchOnce(deps, { feeds: { everyMs: feedsEveryMs } });
    console.log(describeRound(round, await sendDueNotices(deps)));
    await pruneAlerts(deps);
  } else {
    console.log(`Watching every ${args.data.rest} s; bulletins every ${args.data.feeds} s.`);
    await runWatchLoop(deps, {
      signal: stop.signal,
      restMs: args.data.rest * 1000,
      feedsEveryMs,
      onRound: (round, mail) => console.log(describeRound(round, mail)),
    });
  }
} finally {
  process.off("SIGTERM", onSignal);
  process.off("SIGINT", onSignal);
  await db.close();
}
