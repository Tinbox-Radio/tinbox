import type { Tx } from "@tinbox/db";
import { item } from "@tinbox/db/schema";
import { cuesForFile, type CuesForFile } from "@tinbox/library";
import { FileRefused, takeFile, type LocalFile, type MediaDeps } from "@tinbox/media";
import { and, eq } from "drizzle-orm";
import { getItem, type ItemJson } from "./library.ts";

/**
 * A file sent in for one item of the library: stored and measured like every file of the
 * library (`takeFile` of @tinbox/media), then the item plays it.
 */

/** The largest file an item can be given: about an hour and a half of CD-quality WAV. */
export const MAX_ITEM_AUDIO_BYTES = 1024 * 1024 * 1024;

/** Why a file is not taken, in words for the person who sent it. */
export const AUDIO_REFUSALS = {
  unreadable: "The file holds no audio that Tinbox can play.",
  silent: "There is nothing to hear in the file.",
} as const;
type Refusal = keyof typeof AUDIO_REFUSALS;

const isRefusal = (reason: string): reason is Refusal => reason in AUDIO_REFUSALS;

export type GivenAudio =
  | { kind: "no_item" }
  | { kind: "refused"; reason: Refusal; message: string }
  /** The item plays this very file already, and its cue points stay as they are. */
  | { kind: "same"; item: ItemJson }
  | { kind: "given"; before: ItemJson; item: ItemJson };

export interface GiveAudioOptions {
  /** Runs in the transaction that gives the item its file, for what must be written with it or not at all. */
  given?: (tx: Tx, before: ItemJson, after: ItemJson) => Promise<void>;
}

/**
 * Gives an item the file as its audio. The file is measured first: one without audio, or with
 * nothing to hear, is refused and not stored, since no box would play it. The item's cue points
 * follow `cues`: kept as an analysis keeps them (what a person or an import set stays, an item
 * without any gets the file's), or measured from the file whatever they were.
 */
export async function giveItemAudio(
  deps: MediaDeps,
  orgId: string,
  itemId: string,
  file: LocalFile,
  cues: CuesForFile,
  options: GiveAudioOptions = {},
): Promise<GivenAudio> {
  let taken;
  try {
    taken = await takeFile(deps, orgId, file, {
      refuse: (analysis, faults) => {
        if (analysis.kind === "unreadable") return "unreadable";
        return faults.includes("silent") ? "silent" : null;
      },
    });
  } catch (error) {
    if (error instanceof FileRefused && isRefusal(error.reason)) {
      return { kind: "refused", reason: error.reason, message: AUDIO_REFUSALS[error.reason] };
    }
    throw error;
  }
  const { mediaFileId, analysis } = taken;
  const analysed = analysis.kind === "measured" ? analysis.cues : null;

  return deps.db.withOrg(orgId, async (tx) => {
    // One change at a time per item.
    const [row] = await tx
      .select()
      .from(item)
      .where(and(eq(item.orgId, orgId), eq(item.id, itemId)))
      .for("update");
    const before = row && (await getItem(tx, orgId, itemId));
    if (!row || !before) return { kind: "no_item" };

    const next = cuesForFile(row, analysed, cues);
    if (row.mediaFileId === mediaFileId && next === null) return { kind: "same", item: before };
    await tx
      .update(item)
      .set({ mediaFileId, ...next, updatedAt: deps.now() })
      .where(and(eq(item.orgId, orgId), eq(item.id, itemId)));
    const after = await getItem(tx, orgId, itemId);
    if (!after) throw new Error("the item just written is not there");
    await options.given?.(tx, before, after);
    return { kind: "given", before, item: after };
  });
}

/** What the audit trail keeps of an item's audio: which file, and where it starts and ends. */
export const audioRecord = (json: ItemJson) => ({
  audio: json.audio === null ? null : { id: json.audio.id, sha256: json.audio.sha256, bytes: json.audio.bytes },
  cues: json.cues,
  lengthMs: json.lengthMs,
});
