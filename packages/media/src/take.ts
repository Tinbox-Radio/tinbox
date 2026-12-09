import { ANALYSIS_VERSION, AudioAnalysis } from "@tinbox/contract";
import { newId, type Db, type Tx } from "@tinbox/db";
import { mediaFile } from "@tinbox/db/schema";
import { DEFAULT_FAULT_LIMITS, faultsOf, type FaultLimits, type FileFault } from "@tinbox/library";
import { and, eq, sql } from "drizzle-orm";
import type { Analyzer } from "./analyzer.ts";
import { sha256OfFile, type MediaStore } from "./store.ts";

/** Everything outside the process that taking a file in needs. */
export interface MediaDeps {
  db: Db;
  store: MediaStore;
  analyzer: Analyzer;
  now: () => Date;
  limits?: FaultLimits;
}

/** A file on this machine, with the name people know it by. */
export interface LocalFile {
  path: string;
  name: string | null;
}

export interface TakenFile {
  mediaFileId: string;
  sha256: string;
  bytes: number;
  /** Copied into the store now; false when it was there already. */
  stored: boolean;
  /** Decoded and measured now; false when today's analysis was kept. */
  analysed: boolean;
  analysis: AudioAnalysis;
  faults: FileFault[];
}

/** The caller did not want the file after hearing what the analyser found. Nothing was stored. */
export class FileRefused extends Error {
  constructor(
    readonly reason: string,
    readonly sha256: string,
  ) {
    super(`The file was refused: ${reason}.`);
    this.name = "FileRefused";
  }
}

export interface TakeOptions {
  /**
   * Asked once the file is measured and before it is stored: a reason refuses the file
   * (`FileRefused`), `null` lets it in.
   */
  refuse?: (analysis: AudioAnalysis, faults: readonly FileFault[]) => string | null;
}

/**
 * One file becomes a `media_file` of the organisation: hashed, analysed unless today's analysis
 * is stored, copied into the store under its hash, and saved with its faults. Taking the same
 * bytes again only hashes them.
 */
export async function takeFile(
  deps: MediaDeps,
  orgId: string,
  file: LocalFile,
  options: TakeOptions = {},
): Promise<TakenFile> {
  const { sha256, bytes } = await sha256OfFile(file.path);
  if (bytes === 0) throw new Error("The file is empty.");

  const known = await deps.db.withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({ id: mediaFile.id, analysis: mediaFile.analysis, analysisVersion: mediaFile.analysisVersion })
      .from(mediaFile)
      .where(eq(mediaFile.sha256, sha256));
    return row;
  });

  // An analysis by today's analyser is kept; an older one, or one that no longer parses, is redone.
  const kept =
    known !== undefined && known.analysisVersion === ANALYSIS_VERSION
      ? AudioAnalysis.safeParse(known.analysis)
      : undefined;
  const analysis = kept?.success ? kept.data : await deps.analyzer.analyze(file.path);
  if (analysis.file.sha256 !== sha256 || analysis.file.sizeBytes !== bytes) {
    throw new Error("The file changed while it was being read.");
  }

  const faults = faultsOf(analysis, deps.limits ?? DEFAULT_FAULT_LIMITS);
  const refused = options.refuse?.(analysis, faults) ?? null;
  if (refused !== null) throw new FileRefused(refused, sha256);

  const { added } = await deps.store.put(orgId, sha256, file.path);
  const measured = analysis.kind === "measured" ? analysis : null;
  const mediaFileId = await deps.db.withOrg(orgId, (tx) =>
    known !== undefined && kept?.success
      ? keepAnalysis(tx, known.id, faults)
      : saveAnalysis(tx, {
          id: newId("media"),
          orgId,
          sha256,
          bytes,
          originalName: file.name,
          analysis,
          analysisVersion: analysis.analysisVersion,
          analysedAt: deps.now(),
          durationMs: measured?.durationMs ?? null,
          loudnessLufs: measured?.loudness.integratedLufs ?? null,
          faults,
        }),
  );
  return { mediaFileId, sha256, bytes, stored: added, analysed: !kept?.success, analysis, faults };
}

/** The analysis stands; only the faults follow today's limits, which may have moved. */
async function keepAnalysis(tx: Tx, id: string, faults: FileFault[]): Promise<string> {
  await tx
    .update(mediaFile)
    .set({ faults })
    .where(and(eq(mediaFile.id, id), sql`${mediaFile.faults} is distinct from ${sql.param(faults)}::text[]`));
  return id;
}

/** A new file, or a new analysis of a file that is already there. */
async function saveAnalysis(tx: Tx, row: typeof mediaFile.$inferInsert): Promise<string> {
  const { id: _id, orgId: _orgId, sha256: _sha256, bytes: _bytes, originalName: _name, ...analysed } = row;
  const [saved] = await tx
    .insert(mediaFile)
    .values(row)
    .onConflictDoUpdate({ target: [mediaFile.orgId, mediaFile.sha256], set: analysed })
    .returning({ id: mediaFile.id });
  if (saved === undefined) throw new Error("The media file was not saved.");
  return saved.id;
}
