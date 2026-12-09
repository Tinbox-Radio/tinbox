import type { Tx } from "@tinbox/db";
import { newId } from "@tinbox/db";
import { feed, feedEdition, mediaFile, type EditionOrigin } from "@tinbox/db/schema";
import { FileRefused, takeFile, type MediaDeps } from "@tinbox/media";
import { and, desc, eq, type SQL } from "drizzle-orm";

/**
 * An edition is one arrival of a feed's audio. A file becomes one when it holds audio that can
 * be heard and is not the file the feed already has: the same bytes again are not news.
 */

export interface EditionInfo {
  id: string;
  feedId: string;
  receivedAt: Date;
  origin: EditionOrigin;
  fileName: string | null;
  uploadedBy: string | null;
  sourceModifiedAt: Date | null;
  mediaFileId: string;
  sha256: string;
  bytes: number;
  durationMs: number | null;
  /** File fault codes of @tinbox/library: a bulletin that is on air and does not sound right. */
  faults: string[];
}

const editionColumns = {
  id: feedEdition.id,
  feedId: feedEdition.feedId,
  receivedAt: feedEdition.receivedAt,
  origin: feedEdition.origin,
  fileName: feedEdition.fileName,
  uploadedBy: feedEdition.uploadedBy,
  sourceModifiedAt: feedEdition.sourceModifiedAt,
  mediaFileId: feedEdition.mediaFileId,
  sha256: mediaFile.sha256,
  bytes: mediaFile.bytes,
  durationMs: mediaFile.durationMs,
  faults: mediaFile.faults,
};

/** Editions with what is known of their file, newest first. */
export function selectEditions(tx: Tx, orgId: string, where: SQL | undefined, limit: number): Promise<EditionInfo[]> {
  return tx
    .select(editionColumns)
    .from(feedEdition)
    .innerJoin(mediaFile, and(eq(mediaFile.orgId, feedEdition.orgId), eq(mediaFile.id, feedEdition.mediaFileId)))
    .where(and(eq(feedEdition.orgId, orgId), where))
    .orderBy(desc(feedEdition.receivedAt), desc(feedEdition.id))
    .limit(limit);
}

/** Why a file is no bulletin, in words for the person who sent it or set the source up. */
export const REFUSALS = {
  unreadable: "The file holds no audio that Tinbox can play.",
  silent: "There is nothing to hear in the file.",
} as const;
export type Refusal = keyof typeof REFUSALS;

const isRefusal = (reason: string): reason is Refusal => reason in REFUSALS;

export interface IncomingEdition {
  /** The file on this machine. */
  path: string;
  /** Its name where it came from. */
  fileName: string | null;
  origin: EditionOrigin;
  /** The member who sent it; null for a fetched file. */
  uploadedBy: string | null;
  sourceModifiedAt: Date | null;
}

export interface TakeEditionOptions {
  /** Runs in the transaction that adds the edition, for what must be written with it or not at all. */
  added?: (tx: Tx, edition: EditionInfo) => Promise<void>;
}

export type TakeEditionResult =
  | { kind: "added"; edition: EditionInfo }
  /** The feed has this very file already; `edition` is the one it has. */
  | { kind: "same"; edition: EditionInfo }
  | { kind: "refused"; reason: Refusal; message: string; sha256: string }
  | { kind: "no_feed" };

/**
 * Takes a file in as the feed's newest edition. The file is measured first: one without audio,
 * or with nothing to hear, is refused and not stored. A fetched file is compared with the last
 * fetched one (has the source changed?), an upload with the newest edition of all, so a source
 * that still has yesterday's file never pushes aside what a person sent in since.
 */
export async function takeEdition(
  deps: MediaDeps,
  orgId: string,
  feedId: string,
  incoming: IncomingEdition,
  options: TakeEditionOptions = {},
): Promise<TakeEditionResult> {
  const exists = await deps.db.withOrg(orgId, (tx) =>
    tx
      .select({ id: feed.id })
      .from(feed)
      .where(and(eq(feed.orgId, orgId), eq(feed.id, feedId))),
  );
  if (exists.length === 0) return { kind: "no_feed" };

  let taken;
  try {
    taken = await takeFile(
      deps,
      orgId,
      { path: incoming.path, name: incoming.fileName },
      {
        refuse: (analysis, faults) => {
          if (analysis.kind === "unreadable") return "unreadable";
          return faults.includes("silent") ? "silent" : null;
        },
      },
    );
  } catch (error) {
    if (error instanceof FileRefused && isRefusal(error.reason)) {
      return { kind: "refused", reason: error.reason, message: REFUSALS[error.reason], sha256: error.sha256 };
    }
    throw error;
  }
  const { mediaFileId } = taken;

  return deps.db.withOrg(orgId, async (tx) => {
    // One arrival at a time per feed.
    const [row] = await tx
      .select({ stationId: feed.stationId })
      .from(feed)
      .where(and(eq(feed.orgId, orgId), eq(feed.id, feedId)))
      .for("update");
    if (!row) return { kind: "no_feed" };

    const [last] = await selectEditions(
      tx,
      orgId,
      and(eq(feedEdition.feedId, feedId), incoming.origin === "fetch" ? eq(feedEdition.origin, "fetch") : undefined),
      1,
    );
    if (last?.mediaFileId === mediaFileId) return { kind: "same", edition: last };

    const id = newId("feedEdition");
    await tx.insert(feedEdition).values({
      id,
      orgId,
      stationId: row.stationId,
      feedId,
      mediaFileId,
      receivedAt: deps.now(),
      origin: incoming.origin,
      uploadedBy: incoming.uploadedBy,
      fileName: incoming.fileName,
      sourceModifiedAt: incoming.sourceModifiedAt,
    });
    const [edition] = await selectEditions(tx, orgId, eq(feedEdition.id, id), 1);
    if (!edition) throw new Error("The edition was not saved.");
    await options.added?.(tx, edition);
    return { kind: "added", edition };
  });
}
