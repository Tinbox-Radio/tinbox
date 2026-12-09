import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { feed, type FeedCheckOutcome } from "@tinbox/db/schema";
import { sha256OfFile, type MediaDeps } from "@tinbox/media";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { FeedSource, isFetched } from "../source.ts";
import { takeEdition } from "./edition.ts";
import { FetchError, SourceState, type SourceFetcher } from "./fetch.ts";
import { SecretError, type SecretBox } from "./secret.ts";

/**
 * Looking at a feed's source: fetch what it has, take it in as an edition when it is another
 * file than last time, and write down how the look went. Safe to run from several machines: a
 * due feed is claimed by one of them.
 */

export interface BulletinDeps extends MediaDeps {
  secrets: SecretBox;
  fetchSource: SourceFetcher;
  /** A folder on this machine for files on their way in. Each look makes its own folder in it and removes it. */
  scratch: string;
}

/** Where a feed's password is sealed for: it opens for this feed of this organisation only. */
export const secretContext = (orgId: string, feedId: string): string => `${orgId}:${feedId}`;

export interface CheckResult {
  feedId: string;
  /** `skipped`: the feed has no source to read, is archived, or changed while it was read. */
  outcome: FeedCheckOutcome | "skipped";
  /** For people: why the look failed, or why the file was refused. */
  error: string | null;
  /** The new edition, when there is one. */
  editionId: string | null;
}

const MINUTE_MS = 60_000;

/** One look at one feed's source. `null` when the organisation has no such feed. */
export async function checkFeed(deps: BulletinDeps, orgId: string, feedId: string): Promise<CheckResult | null> {
  const here = and(eq(feed.orgId, orgId), eq(feed.id, feedId));
  const [row] = await deps.db.withOrg(orgId, (tx) =>
    tx
      .select({
        source: feed.source,
        sourceSecret: feed.sourceSecret,
        sourceState: feed.sourceState,
        checkEveryMin: feed.checkEveryMin,
        archivedAt: feed.archivedAt,
      })
      .from(feed)
      .where(here),
  );
  if (!row) return null;
  const source = FeedSource.safeParse(row.source);
  const skipped: CheckResult = { feedId, outcome: "skipped", error: null, editionId: null };
  if (!source.success || !isFetched(source.data) || row.archivedAt !== null) return skipped;
  const previous = SourceState.safeParse(row.sourceState).data ?? null;

  /** Writes the look down, unless the source was changed while it was being read. */
  const record = async (
    outcome: FeedCheckOutcome,
    error: string | null,
    state: SourceState | null,
    editionId: string | null = null,
  ): Promise<CheckResult> => {
    const now = deps.now();
    const failing = outcome === "failed" || outcome === "refused";
    const written = await deps.db.withOrg(orgId, (tx) =>
      tx
        .update(feed)
        .set({
          checkedAt: now,
          checkOutcome: outcome,
          checkError: error,
          failuresInRow: failing ? sql`${feed.failuresInRow} + 1` : 0,
          failingSince: failing ? sql`coalesce(${feed.failingSince}, ${now.toISOString()}::timestamptz)` : null,
          sourceState: state,
          nextCheckAt: new Date(now.getTime() + row.checkEveryMin * MINUTE_MS),
        })
        .where(and(here, sql`${feed.source} = ${JSON.stringify(row.source)}::jsonb`))
        .returning({ id: feed.id }),
    );
    return written.length === 0 ? skipped : { feedId, outcome, error, editionId };
  };

  let password: string | null = null;
  if (row.sourceSecret !== null) {
    try {
      password = await deps.secrets.open(row.sourceSecret, secretContext(orgId, feedId));
    } catch (error) {
      if (!(error instanceof SecretError)) throw error;
      return record("failed", "The stored password can no longer be read. Enter it again.", previous);
    }
  }

  const folder = await mkdtemp(join(deps.scratch, "feed-"));
  try {
    let fetched;
    try {
      fetched = await deps.fetchSource({ source: source.data, password, previous, folder });
    } catch (error) {
      if (!(error instanceof FetchError)) throw error;
      return await record("failed", error.message, previous);
    }

    if (fetched.kind === "unchanged") {
      // The file that was refused last time is still there.
      if (previous?.refused) return await record("refused", previous.refused.message, previous);
      return await record("unchanged", null, fetched.state);
    }

    const { sha256 } = await sha256OfFile(fetched.path);
    if (previous?.refused?.sha256 === sha256) {
      return await record("refused", previous.refused.message, { ...fetched.state, refused: previous.refused });
    }
    const taken = await takeEdition(deps, orgId, feedId, {
      path: fetched.path,
      fileName: fetched.fileName,
      origin: "fetch",
      uploadedBy: null,
      sourceModifiedAt: fetched.modifiedAt,
    });
    if (taken.kind === "no_feed") return skipped;
    if (taken.kind === "refused") {
      const refused = { sha256: taken.sha256, message: taken.message };
      return await record("refused", taken.message, { ...fetched.state, refused });
    }
    if (taken.kind === "same") return await record("unchanged", null, fetched.state);
    return await record("new", null, fetched.state, taken.edition.id);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export interface DueOptions {
  /** The most feeds to look at in one round. */
  limit?: number;
  /** How many sources are read at once. */
  concurrency?: number;
  /** Told about a look that broke for another reason than its source. */
  onError?: (error: unknown, feedId: string) => void;
}

export interface DueReport {
  looked: number;
  new: number;
  unchanged: number;
  failed: number;
  refused: number;
  skipped: number;
  /** Looks that broke: a bug or the database, not the source. */
  errors: number;
}

const Claimed = z.array(z.object({ id: z.string(), org_id: z.string() }));

/**
 * Looks at every feed whose time has come, across all organisations. Claiming a feed moves its
 * next look forward in the same statement, so two machines never read one source at once and a
 * look that breaks is simply tried again at the feed's next turn.
 */
export async function checkDueFeeds(deps: BulletinDeps, options: DueOptions = {}): Promise<DueReport> {
  const now = deps.now().toISOString();
  const limit = Math.max(1, Math.min(options.limit ?? 20, 200));
  const claimed = await deps.db.withSystem("fan-out", async (tx) => {
    const result = await tx.execute(sql`
      update feed
         set next_check_at = ${now}::timestamptz + check_every_min * interval '1 minute'
       where id in (
               select id from feed
                where archived_at is null
                  and source->>'kind' <> 'upload'
                  and (next_check_at is null or next_check_at <= ${now}::timestamptz)
                order by next_check_at nulls first, id
                limit ${limit}
                  for update skip locked)
      returning id, org_id`);
    return Claimed.parse(result.rows);
  });

  const report: DueReport = { looked: 0, new: 0, unchanged: 0, failed: 0, refused: 0, skipped: 0, errors: 0 };
  const queue = claimed[Symbol.iterator]();
  const worker = async (): Promise<void> => {
    for (let next = queue.next(); !next.done; next = queue.next()) {
      const { id, org_id: orgId } = next.value;
      report.looked += 1;
      try {
        // One source at a time per worker; `concurrency` workers share the queue.
        // oxlint-disable-next-line no-await-in-loop
        const result = await checkFeed(deps, orgId, id);
        report[result?.outcome ?? "skipped"] += 1;
      } catch (error) {
        report.errors += 1;
        options.onError?.(error, id);
      }
    }
  };
  const workers = Math.max(1, Math.min(options.concurrency ?? 4, 16));
  await Promise.all(Array.from({ length: workers }, worker));
  return report;
}
