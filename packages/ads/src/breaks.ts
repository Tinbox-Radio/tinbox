/** A break of a clock or of a scheduled hour, numbered within its type. */
export interface NumberedBreak {
  /** Its index in the list it came from. */
  index: number;
  breakTypeId: string;
  /** From 0: which break of this type in the hour. */
  ordinal: number;
}

/**
 * The breaks among an hour's elements, in order, each numbered within its type: the second
 * "Mid-hour" break of the hour is ordinal 1 wherever the clock puts it. This numbering is what
 * placements name, so moving a break within the hour moves its spots with it.
 */
export function numberedBreaks(elements: readonly { kind: string; breakTypeId?: string | null }[]): NumberedBreak[] {
  const seen = new Map<string, number>();
  const out: NumberedBreak[] = [];
  for (const [index, element] of elements.entries()) {
    if (element.kind !== "break" || typeof element.breakTypeId !== "string") continue;
    const ordinal = seen.get(element.breakTypeId) ?? 0;
    seen.set(element.breakTypeId, ordinal + 1);
    out.push({ index, breakTypeId: element.breakTypeId, ordinal });
  }
  return out;
}

/**
 * How long a break is on air: its spots between the opening and closing jingle. A break without
 * spots does not play at all, so it has no length and no jingles.
 */
export function breakLengthMs(openMs: number, spotsMs: readonly number[], closeMs: number): number {
  if (spotsMs.length === 0) return 0;
  return Math.max(0, openMs) + spotsMs.reduce((sum, ms) => sum + Math.max(0, ms), 0) + Math.max(0, closeMs);
}
