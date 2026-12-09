import { basename } from "node:path";
import { type Db, type Tx } from "@tinbox/db";
import { auditLog, item } from "@tinbox/db/schema";
import { cuesAfterAnalysis, FILE_FAULTS, noFaultsCounted, pathKey, type FileFault } from "@tinbox/library";
import { takeFile, type MediaDeps } from "@tinbox/media";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

/**
 * Brings the audio of an imported library in: every file that an item points at is stored under
 * its hash, analysed, checked for faults and linked to its items. Safe to run again: a file
 * already stored and analysed is only hashed, and an item already linked is left alone.
 */

/** What the ingest needs from outside: the database, the media store, the analyser and the clock. */
export type IngestDeps = MediaDeps;

export interface FolderFile {
  /** Where the file is on this machine. */
  path: string;
  /** Its path below the library's root, which is how the old system named it. */
  relativePath: string;
}

export interface IngestReport {
  /** Audio files found. */
  files: number;
  /** Of those: no item points at them, so they were left where they are. */
  filesWithoutItem: number;
  /** Stored now. */
  filesStored: number;
  /** Already in the store from an earlier run. */
  filesAlreadyStored: number;
  /** Decoded and measured now (the others kept the analysis they had). */
  filesAnalysed: number;
  /** Could not be read or stored. The first few, and how many in all. */
  failures: { relativePath: string; message: string }[];
  filesFailed: number;
  /** Items that got their file, or another file than they had. */
  itemsLinked: number;
  /** Items whose cue points now come from the analysis. */
  itemsCued: number;
  /** Items that name a file nobody found. */
  itemsWithoutFile: number;
  /** Files per fault, over every file ingested in this run. */
  faults: Record<FileFault, number>;
}

/** What the ingest remembers of one item: enough to find it by its old path. */
interface ItemRef {
  id: string;
  mediaFileId: string | null;
}

const FAILURES_KEPT = 50;

export async function ingestFolder(
  deps: IngestDeps,
  orgId: string,
  files: Iterable<FolderFile>,
  options: { concurrency?: number; onProgress?: (done: number) => void } = {},
): Promise<IngestReport> {
  const itemsByPath = await loadItemsByPath(deps.db, orgId);
  const report: IngestReport = {
    files: 0,
    filesWithoutItem: 0,
    filesStored: 0,
    filesAlreadyStored: 0,
    filesAnalysed: 0,
    failures: [],
    filesFailed: 0,
    itemsLinked: 0,
    itemsCued: 0,
    itemsWithoutFile: 0,
    faults: noFaultsCounted(),
  };

  const queue = files[Symbol.iterator]();
  const worker = async (): Promise<void> => {
    for (let next = queue.next(); !next.done; next = queue.next()) {
      const file = next.value;
      report.files += 1;
      const items = itemsByPath.get(pathKey(file.relativePath));
      if (items === undefined) {
        report.filesWithoutItem += 1;
      } else {
        try {
          // One file at a time per worker; `concurrency` workers share the queue.
          // oxlint-disable-next-line no-await-in-loop
          const outcome = await ingestFile(deps, orgId, file, items);
          if (outcome.stored) report.filesStored += 1;
          else report.filesAlreadyStored += 1;
          if (outcome.analysed) report.filesAnalysed += 1;
          report.itemsLinked += outcome.itemsLinked;
          report.itemsCued += outcome.itemsCued;
          for (const fault of outcome.faults) report.faults[fault] += 1;
        } catch (error) {
          report.filesFailed += 1;
          if (report.failures.length < FAILURES_KEPT) {
            report.failures.push({
              relativePath: file.relativePath,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
      options.onProgress?.(report.files);
    }
  };
  const workers = Math.max(1, Math.min(options.concurrency ?? 4, 64));
  await Promise.all(Array.from({ length: workers }, worker));

  await deps.db.withOrg(orgId, async (tx) => {
    const [missing] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(item)
      .where(and(isNotNull(item.sourcePath), isNull(item.mediaFileId), isNull(item.archivedAt)));
    report.itemsWithoutFile = missing?.n ?? 0;
    await tx.insert(auditLog).values({
      orgId,
      at: deps.now(),
      actorKind: "system",
      actorId: "worker:ingest",
      action: "library.ingest",
      entityType: "org",
      entityId: orgId,
      after: report,
    });
  });
  return report;
}

export interface FileOutcome {
  mediaFileId: string;
  sha256: string;
  stored: boolean;
  analysed: boolean;
  faults: FileFault[];
  itemsLinked: number;
  itemsCued: number;
}

/** One file: taken into the library's media (`takeFile`), then linked to its items. */
export async function ingestFile(
  deps: IngestDeps,
  orgId: string,
  file: FolderFile,
  items: readonly ItemRef[],
): Promise<FileOutcome> {
  const taken = await takeFile(deps, orgId, { path: file.path, name: basename(file.relativePath) });
  const cues = taken.analysis.kind === "measured" ? taken.analysis.cues : null;
  const linked = await deps.db.withOrg(orgId, (tx) => linkItems(tx, taken.mediaFileId, cues, items, deps.now()));
  return {
    mediaFileId: taken.mediaFileId,
    sha256: taken.sha256,
    stored: taken.stored,
    analysed: taken.analysed,
    faults: taken.faults,
    ...linked,
  };
}

/** Points the items at the file and gives cue points to those that have none of their own. */
async function linkItems(
  tx: Tx,
  mediaFileId: string,
  analysed: Parameters<typeof cuesAfterAnalysis>[1],
  items: readonly ItemRef[],
  now: Date,
): Promise<{ itemsLinked: number; itemsCued: number }> {
  const rows = await tx
    .select({
      id: item.id,
      mediaFileId: item.mediaFileId,
      cueInMs: item.cueInMs,
      introMs: item.introMs,
      outroMs: item.outroMs,
      segueMs: item.segueMs,
      cueOutMs: item.cueOutMs,
      cueSource: item.cueSource,
    })
    .from(item)
    .where(
      inArray(
        item.id,
        items.map((i) => i.id),
      ),
    )
    .orderBy(item.id)
    .for("update");

  let itemsLinked = 0;
  let itemsCued = 0;
  for (const row of rows) {
    const cues = cuesAfterAnalysis(row, analysed);
    const relink = row.mediaFileId !== mediaFileId;
    if (!relink && cues === null) continue;
    // A handful of items share one file at most; each needs its own cue points.
    // oxlint-disable-next-line no-await-in-loop
    await tx
      .update(item)
      .set({ mediaFileId, ...cues, updatedAt: now })
      .where(eq(item.id, row.id));
    if (relink) itemsLinked += 1;
    if (cues !== null) itemsCued += 1;
  }
  return { itemsLinked, itemsCued };
}

/** Every live item that names a file, by the one spelling of that file's path. */
async function loadItemsByPath(db: Db, orgId: string): Promise<Map<string, ItemRef[]>> {
  const rows = await db.withOrg(orgId, (tx) =>
    tx
      .select({ id: item.id, sourcePath: item.sourcePath, mediaFileId: item.mediaFileId })
      .from(item)
      .where(and(isNotNull(item.sourcePath), isNull(item.archivedAt))),
  );
  const byPath = new Map<string, ItemRef[]>();
  for (const row of rows) {
    if (row.sourcePath === null) continue;
    const key = pathKey(row.sourcePath);
    const list = byPath.get(key);
    if (list) list.push({ id: row.id, mediaFileId: row.mediaFileId });
    else byPath.set(key, [{ id: row.id, mediaFileId: row.mediaFileId }]);
  }
  return byPath;
}

/** A report a person can read at the end of a run. */
export function describeIngest(report: IngestReport): string {
  const lines = [
    `${report.files} audio files found; ${report.filesWithoutItem} belong to no item and were left alone.`,
    `${report.filesStored} stored now, ${report.filesAlreadyStored} were stored before; ${report.filesAnalysed} analysed now.`,
    `${report.itemsLinked} items got their file; ${report.itemsCued} got cue points from the analysis.`,
    `${report.itemsWithoutFile} items name a file that was not found.`,
  ];
  const faults = FILE_FAULTS.filter((fault) => report.faults[fault] > 0).map(
    (fault) => `  ${fault}: ${report.faults[fault]}`,
  );
  lines.push(faults.length > 0 ? `Files with a fault:\n${faults.join("\n")}` : "No file has a fault.");
  if (report.filesFailed > 0) {
    lines.push(
      `${report.filesFailed} files failed:`,
      ...report.failures.map((failure) => `  ${failure.relativePath}: ${failure.message}`),
    );
    if (report.filesFailed > report.failures.length) {
      lines.push(`  ... and ${report.filesFailed - report.failures.length} more.`);
    }
  }
  return lines.join("\n");
}
