import { checkDueFeeds, type BulletinDeps, type DueOptions, type DueReport } from "@tinbox/bulletins/ingest";

/**
 * The worker's standing job for bulletins: look at every feed source whose time has come, rest,
 * and look again, until it is told to stop. Several workers may run it side by side: a due feed
 * is claimed by one of them.
 */

export interface FeedLoopOptions {
  /** Stops the loop: the round in hand is finished, the rest is cut short. */
  signal: AbortSignal;
  /** How long to rest between rounds when nothing more is due. */
  restMs: number;
  /** What one round may take on; see `checkDueFeeds`. */
  due?: DueOptions;
  /** Told after every round that looked at something. */
  onRound?: (report: DueReport) => void;
  /** Told when a round itself breaks (the database is away); the loop goes on after a rest. */
  onError?: (error: unknown) => void;
  /** Resting, for tests: resolves after `ms` or as soon as the signal aborts. */
  rest?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Waits `ms`, or less when the signal aborts. The timer and the listener are both taken away again. */
export function restFor(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

const DEFAULT_LIMIT = 20;

/** Runs until `signal` aborts. Resolves with the number of rounds it made. */
export async function runFeedLoop(deps: BulletinDeps, options: FeedLoopOptions): Promise<number> {
  const rest = options.rest ?? restFor;
  const limit = options.due?.limit ?? DEFAULT_LIMIT;
  let rounds = 0;
  while (!options.signal.aborted) {
    let more = false;
    try {
      // One round after the other: that is the loop.
      // oxlint-disable-next-line no-await-in-loop
      const report = await checkDueFeeds(deps, { ...options.due, limit });
      rounds += 1;
      if (report.looked > 0) options.onRound?.(report);
      // A full round may have left feeds waiting: take those before resting.
      more = report.looked >= limit;
    } catch (error) {
      options.onError?.(error);
    }
    // oxlint-disable-next-line no-await-in-loop
    if (!more) await rest(options.restMs, options.signal);
  }
  return rounds;
}

/** One line for the log about a round. */
export function describeRound(report: DueReport): string {
  const parts = [
    `${report.looked} looked at`,
    `${report.new} new`,
    `${report.unchanged} unchanged`,
    `${report.failed} failed`,
    `${report.refused} refused`,
  ];
  if (report.skipped > 0) parts.push(`${report.skipped} skipped`);
  if (report.errors > 0) parts.push(`${report.errors} broke`);
  return `feeds: ${parts.join(", ")}`;
}
