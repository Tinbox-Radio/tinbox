import { rm } from "node:fs/promises";
import { join } from "node:path";
import { ANALYSIS_VERSION } from "@tinbox/contract";
import { mediaFile } from "@tinbox/db/schema";
import { DEFAULT_FAULT_LIMITS, faultsOf } from "@tinbox/library";
import { analysedColumns, type MediaDeps } from "@tinbox/media";
import { and, asc, count, eq, isNotNull, ne, notInArray } from "drizzle-orm";
import { restFor } from "./feed-loop.ts";

/**
 * Files that an older analyser measured are measured again by today's, one at a time, in the
 * background: when a new version of the analysis says more of a file (its waveform), every file
 * of every library gets it without anybody sending it in again.
 *
 * Only the file's own record changes (its analysis, faults, length, loudness and waveform). An
 * item's cue points stay as they are: they were set once, and a person may have moved them.
 */

export interface AgainDeps extends MediaDeps {
  /** A folder of its own where a file is copied out of the store to be measured. */
  scratch: string;
}

export interface AgainRound {
  /** Measured again and saved. */
  analysed: number;
  /** Could not be read from the store or measured: left as they were, not tried again this run. */
  failed: number;
  /** A full batch was found, so more may be waiting. */
  more: boolean;
  /** How many files an older analyser measured are left after the round, failed ones too: how far the run has got. */
  left: number;
}

export interface AgainOptions {
  /** How many files one round takes on. */
  batch?: number;
  /** Files this run will not try again. Bounded: a run that holds too many starts afresh. */
  passOver: Set<string>;
  onError?: (error: unknown, mediaFileId: string) => void;
}

const DEFAULT_BATCH = 10;
/** Files a run remembers as failed before it lets go of them all and tries them again. */
export const PASS_OVER_MOST = 10_000;

/** One round: the oldest files that an older analyser measured, measured again. */
export async function analyseAgain(deps: AgainDeps, options: AgainOptions): Promise<AgainRound> {
  const batch = options.batch ?? DEFAULT_BATCH;
  if (options.passOver.size >= PASS_OVER_MOST) options.passOver.clear();
  const passOver = [...options.passOver];
  const due = await deps.db.withSystem("fan-out", (tx) =>
    tx
      .select({ id: mediaFile.id, orgId: mediaFile.orgId, sha256: mediaFile.sha256 })
      .from(mediaFile)
      .where(
        and(
          isNotNull(mediaFile.analysisVersion),
          ne(mediaFile.analysisVersion, ANALYSIS_VERSION),
          passOver.length > 0 ? notInArray(mediaFile.id, passOver) : undefined,
        ),
      )
      .orderBy(asc(mediaFile.createdAt), asc(mediaFile.id))
      .limit(batch),
  );
  const round: AgainRound = { analysed: 0, failed: 0, more: due.length >= batch, left: 0 };
  for (const file of due) {
    // One file after the other: each is decoded whole, and a library is read once.
    // oxlint-disable-next-line no-await-in-loop
    const saved = await measureAgain(deps, file).catch((error: unknown) => {
      options.onError?.(error, file.id);
      return false;
    });
    if (saved) round.analysed += 1;
    else {
      round.failed += 1;
      options.passOver.add(file.id);
    }
  }
  const [older] = await deps.db.withSystem("fan-out", (tx) =>
    tx
      .select({ left: count() })
      .from(mediaFile)
      .where(and(isNotNull(mediaFile.analysisVersion), ne(mediaFile.analysisVersion, ANALYSIS_VERSION))),
  );
  round.left = older?.left ?? 0;
  return round;
}

async function measureAgain(deps: AgainDeps, file: { id: string; orgId: string; sha256: string }): Promise<boolean> {
  // The analyser reads a file on this machine. A store in a folder (a disk, or a bucket mounted
  // as one) is read where it lies: a copy would be held in memory where /tmp is memory, as on
  // Cloud Run, and a long WAV could take all of it. Any other store is copied first.
  const local = deps.store.localPath?.(file.orgId, file.sha256);
  const copied = local === undefined;
  const path = local ?? join(deps.scratch, `${file.sha256}.again`);
  try {
    if (!copied && (await deps.store.size(file.orgId, file.sha256)) === null) {
      throw new Error(`the file ${file.id} is not in the store`);
    }
    if (copied) await Bun.write(path, new Response(await deps.store.read(file.orgId, file.sha256)));
    const analysis = await deps.analyzer.analyze(path);
    if (analysis.file.sha256 !== file.sha256) throw new Error(`the stored file ${file.id} is not what its name says`);
    const faults = faultsOf(analysis, deps.limits ?? DEFAULT_FAULT_LIMITS);
    const {
      analysis: stored,
      analysisVersion,
      analysedAt,
      durationMs,
      loudnessLufs,
      waveform,
    } = analysedColumns(analysis, faults, deps.now());
    await deps.db.withOrg(file.orgId, (tx) =>
      tx
        .update(mediaFile)
        .set({ analysis: stored, analysisVersion, analysedAt, durationMs, loudnessLufs, faults, waveform })
        .where(and(eq(mediaFile.orgId, file.orgId), eq(mediaFile.id, file.id))),
    );
    return true;
  } finally {
    if (copied) await rm(path, { force: true });
  }
}

export interface AgainLoopOptions extends Omit<AgainOptions, "passOver"> {
  signal: AbortSignal;
  /** How long to rest once nothing is left to measure again. */
  restMs: number;
  onRound?: (round: AgainRound) => void;
  /** A round itself broke (the database is away); the loop goes on after a rest. */
  onBroke?: (error: unknown) => void;
  rest?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Runs until `signal` aborts; a full round is followed by the next at once. */
export async function runAnalyseAgainLoop(deps: AgainDeps, options: AgainLoopOptions): Promise<number> {
  const rest = options.rest ?? restFor;
  const passOver = new Set<string>();
  let rounds = 0;
  while (!options.signal.aborted) {
    let more = false;
    try {
      // oxlint-disable-next-line no-await-in-loop
      const round = await analyseAgain(deps, { ...options, passOver });
      rounds += 1;
      if (round.analysed + round.failed > 0) options.onRound?.(round);
      more = round.more;
    } catch (error) {
      options.onBroke?.(error);
    }
    // oxlint-disable-next-line no-await-in-loop
    if (!more) await rest(options.restMs, options.signal);
  }
  return rounds;
}

/** One line for the log about a round. */
export const describeAgain = (round: AgainRound): string =>
  `analyses: ${round.analysed} measured again, ${round.failed} failed, ${round.left} left${round.more ? ", more to come" : ""}`;
