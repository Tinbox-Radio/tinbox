import type { AnalysedCues } from "@tinbox/contract";

/** An item's cue points in milliseconds from the start of the file, as the database holds them. */
export interface ItemCues {
  readonly cueInMs: number | null;
  readonly introMs: number | null;
  readonly outroMs: number | null;
  readonly segueMs: number | null;
  readonly cueOutMs: number | null;
  readonly cueSource: "import" | "analysis" | "manual" | null;
}

/**
 * What an item's cue points become when its file has been analysed.
 *
 * Cue points a person set, or that came with an import, stay: the analysis only fills an item
 * that has none, or renews the ones it made itself. It knows where the audio starts and ends and
 * where the next item should start; the intro and outro marks are a person's (or the import's)
 * and are kept when they still fall inside the new start and end.
 *
 * Returns `null` when nothing changes.
 */
export function cuesAfterAnalysis(current: ItemCues, analysed: AnalysedCues | null): ItemCues | null {
  if (analysed === null) return null;
  const hasCues = current.cueInMs !== null || current.cueOutMs !== null || current.segueMs !== null;
  if (hasCues && current.cueSource !== "analysis") return null;

  const inside = (point: number | null) =>
    point !== null && point >= analysed.inMs && point <= analysed.outMs ? point : null;
  const next: ItemCues = {
    cueInMs: analysed.inMs,
    introMs: inside(current.introMs),
    outroMs: inside(current.outroMs),
    segueMs: analysed.segueMs,
    cueOutMs: analysed.outMs,
    cueSource: "analysis",
  };
  const unchanged =
    next.cueInMs === current.cueInMs &&
    next.introMs === current.introMs &&
    next.outroMs === current.outroMs &&
    next.segueMs === current.segueMs &&
    next.cueOutMs === current.cueOutMs &&
    next.cueSource === current.cueSource;
  return unchanged ? null : next;
}
