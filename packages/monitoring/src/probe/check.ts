import type { Db } from "@tinbox/db";
import { stream } from "@tinbox/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { runAfter, type StreamLook } from "../stream.ts";
import { lookAtStream, type LookDeps } from "./look.ts";

/**
 * Listening to the streams whose turn has come, and writing down what was heard. Safe to run
 * from several machines: a stream that is due is claimed by one of them.
 *
 * Nothing here makes an alert: the watch reads what is written here (`streamFinding`).
 */

export interface StreamDeps extends LookDeps {
  db: Db;
  now: () => Date;
}

export interface StreamCheck {
  streamId: string;
  /** `skipped`: the stream is archived, or its address was changed while it was listened to. */
  outcome: StreamLook["outcome"] | "skipped";
}

const SECOND_MS = 1000;

/** One look at one stream. `null` when the organisation has no such stream. */
export async function checkStream(deps: StreamDeps, orgId: string, streamId: string): Promise<StreamCheck | null> {
  const here = and(eq(stream.orgId, orgId), eq(stream.id, streamId));
  const [row] = await deps.db.withOrg(orgId, (tx) =>
    tx
      .select({
        url: stream.url,
        checkEveryS: stream.checkEveryS,
        archivedAt: stream.archivedAt,
        badInRow: stream.badInRow,
        badSince: stream.badSince,
      })
      .from(stream)
      .where(here),
  );
  if (!row) return null;
  if (row.archivedAt !== null) return { streamId, outcome: "skipped" };

  const look = await lookAtStream(deps, row.url);
  const now = deps.now();
  const run = runAfter({ badInRow: row.badInRow, badSince: row.badSince?.getTime() ?? null }, look, now.getTime());
  const written = await deps.db.withOrg(orgId, (tx) =>
    tx
      .update(stream)
      .set({
        checkedAt: now,
        checkOutcome: look.outcome,
        checkReason: look.outcome === "down" ? look.reason : null,
        // What was heard last stays on show while the stream is down.
        ...(look.outcome !== "down" && { levelDbfs: look.levelDbfs, heard: look.format }),
        badInRow: run.badInRow,
        badSince: run.badSince === null ? null : new Date(run.badSince),
        nextCheckAt: new Date(now.getTime() + row.checkEveryS * SECOND_MS),
      })
      // An address that was changed in the meantime was not the one listened to.
      .where(and(here, eq(stream.url, row.url), sql`${stream.archivedAt} is null`))
      .returning({ id: stream.id }),
  );
  return { streamId, outcome: written.length === 0 ? "skipped" : look.outcome };
}

export interface DueStreamsOptions {
  /** The most streams to listen to in one round. */
  limit?: number;
  /** How many are listened to at once. */
  concurrency?: number;
  /** Told about a look that broke for another reason than its stream. */
  onError?: (error: unknown, streamId: string) => void;
}

export interface StreamsReport {
  looked: number;
  ok: number;
  silent: number;
  down: number;
  skipped: number;
  /** Looks that broke: a bug, the analyser or the database, not the stream. */
  errors: number;
}

const Claimed = z.array(z.object({ id: z.string(), org_id: z.string() }));

/**
 * Listens to every stream whose time has come, across all organisations. Claiming a stream
 * moves its next look forward in the same statement, so two machines never listen to one stream
 * at once, and a look that breaks is simply made again at the stream's next turn.
 */
export async function checkDueStreams(deps: StreamDeps, options: DueStreamsOptions = {}): Promise<StreamsReport> {
  const now = deps.now().toISOString();
  const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
  const claimed = await deps.db.withSystem("fan-out", async (tx) => {
    const result = await tx.execute(sql`
      update stream
         set next_check_at = ${now}::timestamptz + check_every_s * interval '1 second'
       where id in (
               select id from stream
                where archived_at is null
                  and (next_check_at is null or next_check_at <= ${now}::timestamptz)
                order by next_check_at nulls first, id
                limit ${limit}
                  for update skip locked)
      returning id, org_id`);
    return Claimed.parse(result.rows);
  });

  const report: StreamsReport = { looked: 0, ok: 0, silent: 0, down: 0, skipped: 0, errors: 0 };
  const queue = claimed[Symbol.iterator]();
  const worker = async (): Promise<void> => {
    for (let next = queue.next(); !next.done; next = queue.next()) {
      const { id, org_id: orgId } = next.value;
      report.looked += 1;
      try {
        // One stream at a time per worker; `concurrency` workers share the queue.
        // oxlint-disable-next-line no-await-in-loop
        const result = await checkStream(deps, orgId, id);
        report[result?.outcome ?? "skipped"] += 1;
      } catch (error) {
        report.errors += 1;
        options.onError?.(error, id);
      }
    }
  };
  const workers = Math.max(1, Math.min(options.concurrency ?? 8, 32));
  await Promise.all(Array.from({ length: workers }, worker));
  return report;
}
