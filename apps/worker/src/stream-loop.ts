import { checkDueStreams, type DueStreamsOptions, type StreamDeps, type StreamsReport } from "@tinbox/monitoring/probe";
import { restFor } from "./feed-loop.ts";

/**
 * The worker's standing job for streams: listen to every public stream whose turn has come,
 * rest, and listen again, until it is told to stop. Several workers may run it side by side: a
 * stream that is due is claimed by one of them.
 *
 * It only writes down what it hears. The watch (apps/api) makes alerts of that, and says
 * nothing about a stream when this loop has not listened to it lately.
 */

export interface StreamLoopOptions {
  /** Stops the loop: the round in hand is finished, the rest is cut short. */
  signal: AbortSignal;
  /**
   * How long to rest between rounds when nothing more is due. A stream is listened to at its
   * own rhythm (half a minute unless told otherwise), give or take one rest.
   */
  restMs: number;
  /** What one round may take on; see `checkDueStreams`. */
  due?: DueStreamsOptions;
  /** Told after every round that found a stream down or silent, or broke on one. */
  onRound?: (report: StreamsReport) => void;
  /** Told when a round itself breaks (the database is away); the loop goes on after a rest. */
  onError?: (error: unknown) => void;
  /** Resting, for tests: resolves after `ms` or as soon as the signal aborts. */
  rest?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const DEFAULT_LIMIT = 50;

/** Runs until `signal` aborts. Resolves with the number of rounds it made. */
export async function runStreamLoop(deps: StreamDeps, options: StreamLoopOptions): Promise<number> {
  const rest = options.rest ?? restFor;
  const limit = options.due?.limit ?? DEFAULT_LIMIT;
  let rounds = 0;
  while (!options.signal.aborted) {
    let more = false;
    try {
      // One round after the other: that is the loop.
      // oxlint-disable-next-line no-await-in-loop
      const report = await checkDueStreams(deps, { ...options.due, limit });
      rounds += 1;
      // A round in which every stream plays is not worth a line every few seconds.
      if (report.down + report.silent + report.errors > 0) options.onRound?.(report);
      // A full round may have left streams waiting: take those before resting.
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
export function describeStreams(report: StreamsReport): string {
  const parts = [
    `${report.looked} listened to`,
    `${report.ok} playing`,
    `${report.silent} silent`,
    `${report.down} down`,
  ];
  if (report.skipped > 0) parts.push(`${report.skipped} skipped`);
  if (report.errors > 0) parts.push(`${report.errors} broke`);
  return `streams: ${parts.join(", ")}`;
}
