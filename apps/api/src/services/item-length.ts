import type { Tx } from "@tinbox/db";
import { sql } from "drizzle-orm";
import { z } from "zod";

/** Where an item starts and ends on air, in milliseconds from the start of its file. */
export interface Cues {
  cueInMs: number | null;
  segueMs: number | null;
  cueOutMs: number | null;
  /** The length of the stored audio; null when there is none or it could not be read. */
  mediaMs: number | null;
}

/**
 * An item's time on air: from where playback starts to where the next item starts. Null when
 * neither its cue points nor its audio say how long it is.
 *
 * It is the time a box plays it (`clipOf` of @tinbox/playout): the next item never starts after
 * this one has stopped, and nothing plays past the end of the file, whatever the cue points say.
 * Cue points made for another recording would otherwise plan an hour with time nothing fills.
 */
export function airTimeMs(cues: Cues): number | null {
  const start = Math.max(0, cues.cueInMs ?? 0);
  const ends = [cues.segueMs, cues.cueOutMs, cues.mediaMs].filter((end) => end !== null);
  if (ends.length === 0) return null;
  const end = Math.min(...ends);
  return end > start ? end - start : null;
}

const LengthRow = z.object({
  id: z.string(),
  cue_in_ms: z.number().nullable(),
  segue_ms: z.number().nullable(),
  cue_out_ms: z.number().nullable(),
  media_ms: z.number().nullable(),
});

/** Faults that mean a file cannot go on air, whatever else is allowed. */
export const UNPLAYABLE = ["unreadable", "silent"] as const;

/** For a query: true when the media file `m` of a row can be played, or when there is none yet. */
export const playable = sql.raw(`not (coalesce(m.faults, '{}') && '{${UNPLAYABLE.join(",")}}'::text[])`);

/**
 * The time on air of the items named, for those that have one and whose file can be played.
 * Audio that is not stored yet does not matter here: the cue points say how long the item is.
 * Archived items are included unless `onlyLive` is set.
 */
export async function itemLengths(
  tx: Tx,
  orgId: string,
  ids: readonly (string | null)[],
  onlyLive = false,
): Promise<Map<string, number>> {
  const lengths = new Map<string, number>();
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const live = onlyLive ? sql`and i.archived_at is null` : sql``;
  for (let from = 0; from < wanted.length; from += 5000) {
    // One query after the other: the transaction's connection takes one at a time.
    // oxlint-disable-next-line no-await-in-loop
    const found = await tx.execute(
      sql`select i.id, i.cue_in_ms, i.segue_ms, i.cue_out_ms, m.duration_ms as media_ms
            from item i
            left join media_file m on m.org_id = i.org_id and m.id = i.media_file_id
           where i.org_id = ${orgId} and i.id in ${wanted.slice(from, from + 5000)} and ${playable} ${live}`,
    );
    for (const row of LengthRow.array().parse(found.rows)) {
      const length = airTimeMs({
        cueInMs: row.cue_in_ms,
        segueMs: row.segue_ms,
        cueOutMs: row.cue_out_ms,
        mediaMs: row.media_ms,
      });
      if (length !== null) lengths.set(row.id, length);
    }
  }
  return lengths;
}
