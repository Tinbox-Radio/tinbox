/**
 * Proof of play: what was planned against what went on air. A planned spot and a play belong
 * together when they are the same item and the play started in the time the spot was planned in:
 * its hour, as a plan knows a break by its place in the hour and not by a minute. Each play proves
 * one planned spot at most.
 */

export interface PlannedPlay {
  /** The caller's own name for the planned spot. */
  ref: string;
  itemId: string;
  /** The time it was planned in, from `from` up to `to`: its hour, or less when the plan knows more. */
  from: number;
  to: number;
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

/**
 * Pairs planned spots with plays. A play inside the planned time counts first; only then may a
 * spot that is still without one take a play that started up to `slackMs` outside it, for an hour
 * that ran late or a break that started early. So a spot that did not air never takes the play of
 * the same spot an hour later.
 */
export function proofOfPlay(planned: readonly PlannedPlay[], aired: readonly AiredPlay[], slackMs: number): Proof {
  const byItem = new Map<string, AiredPlay[]>();
  for (const play of aired.toSorted((a, b) => a.at - b.at)) {
    const list = byItem.get(play.itemId);
    if (list) list.push(play);
    else byItem.set(play.itemId, [play]);
  }
  const inOrder = planned.toSorted((a, b) => a.from - b.from || a.to - b.to);
  const proved = new Map<PlannedPlay, AiredPlay>();
  // In time order, each planned spot takes the earliest play in reach that is still free: plays
  // and plans of one item then pair off in order, however close together they are.
  for (const slack of [0, slackMs]) {
    for (const spot of inOrder) {
      if (proved.has(spot)) continue;
      const plays = byItem.get(spot.itemId) ?? [];
      const index = plays.findIndex((play) => play.at >= spot.from - slack && play.at < spot.to + slack);
      const [play] = index === -1 ? [] : plays.splice(index, 1);
      if (play) proved.set(spot, play);
    }
  }
  const lines: ProofLine[] = inOrder.map((spot) => ({ planned: spot, aired: proved.get(spot) ?? null }));
  const left = [...byItem.values()].flat();
  for (const play of left) lines.push({ planned: null, aired: play });
  const when = (line: ProofLine): number => line.planned?.from ?? line.aired?.at ?? 0;
  return {
    lines: lines.toSorted((a, b) => when(a) - when(b)),
    aired: proved.size,
    missed: planned.length - proved.size,
    unplanned: left.length,
  };
}
