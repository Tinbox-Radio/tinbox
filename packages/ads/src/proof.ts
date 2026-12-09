/**
 * Proof of play: what was planned against what went on air. A planned spot and a play belong
 * together when they are the same item and the play started within the tolerance of the planned
 * time. Each play proves one planned spot at most.
 */

export interface PlannedPlay {
  /** The caller's own name for the planned spot. */
  ref: string;
  itemId: string;
  /** When it was planned to start. */
  at: number;
}

export interface AiredPlay {
  ref: string;
  itemId: string;
  /** When it started on air. */
  at: number;
}

export interface ProofLine {
  /** Null for a play nobody planned. */
  planned: PlannedPlay | null;
  /** Null for a planned spot that did not air. */
  aired: AiredPlay | null;
}

export interface Proof {
  /** In time order: by the planned time, or the play's own for one that was not planned. */
  lines: ProofLine[];
  /** Planned and aired. */
  aired: number;
  /** Planned and not aired. */
  missed: number;
  /** Aired and not planned. */
  unplanned: number;
}

export function proofOfPlay(planned: readonly PlannedPlay[], aired: readonly AiredPlay[], toleranceMs: number): Proof {
  const byItem = new Map<string, AiredPlay[]>();
  for (const play of aired.toSorted((a, b) => a.at - b.at)) {
    const list = byItem.get(play.itemId);
    if (list) list.push(play);
    else byItem.set(play.itemId, [play]);
  }
  const lines: ProofLine[] = [];
  let found = 0;
  // In time order, each planned spot takes the earliest play in reach that is still free: plays
  // and plans of one item then pair off in order, however close together they are.
  for (const spot of planned.toSorted((a, b) => a.at - b.at)) {
    const plays = byItem.get(spot.itemId) ?? [];
    const index = plays.findIndex((play) => Math.abs(play.at - spot.at) <= toleranceMs);
    const [play] = index === -1 ? [] : plays.splice(index, 1);
    if (play) found++;
    lines.push({ planned: spot, aired: play ?? null });
  }
  const left = [...byItem.values()].flat();
  for (const play of left) lines.push({ planned: null, aired: play });
  const when = (line: ProofLine): number => line.planned?.at ?? line.aired?.at ?? 0;
  return {
    lines: lines.toSorted((a, b) => when(a) - when(b)),
    aired: found,
    missed: planned.length - found,
    unplanned: left.length,
  };
}
