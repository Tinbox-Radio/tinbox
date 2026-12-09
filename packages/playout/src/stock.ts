import type { Clip, FeedEdition } from "@tinbox/contract";
import type { LoudnessTarget } from "@tinbox/library";
import { addDays, weekdayOf } from "@tinbox/scheduler";
import { clipOf, Files } from "./clip.ts";
import type { NeededFile, PlayItem } from "./model.ts";

/**
 * What a box holds besides its day logs: the emergency list it plays when nothing of a log may,
 * and the newest bulletin of every feed.
 */

/** How many songs the emergency list holds: about four hours before one comes round again. */
export const EMERGENCY_CLIPS = 60;

/**
 * What the emergency list is drawn with. It changes with the station's week (Monday to Sunday),
 * so a box plays other songs next week, and stays the same within it, so a box is not kept
 * fetching files.
 */
export function emergencySeed(stationId: string, day: string): string {
  return `${stationId}:${addDays(day, 1 - weekdayOf(day))}`;
}

export interface Emergency {
  clips: Clip[];
  files: NeededFile[];
}

/** The emergency list: the items given, in their order, without those that cannot play. */
export function emergencyList(items: readonly PlayItem[], target: LoudnessTarget): Emergency {
  const files = new Files();
  const clips: Clip[] = [];
  for (const item of items) {
    const made = clipOf(item, target);
    if ("reason" in made) continue;
    clips.push(made.clip);
    files.add(made.file);
  }
  return { clips, files: files.list() };
}

/** A bulletin that arrived for a feed. */
export interface ArrivedEdition {
  feedId: string;
  editionId: string;
  /** When Tinbox had it. Milliseconds since 1970. */
  receivedAt: number;
  /** Its audio, with the cue points the analysis found; the id is the edition's. */
  audio: PlayItem;
}

export interface Editions {
  editions: FeedEdition[];
  files: NeededFile[];
}

/**
 * The newest bulletin of every feed, as the box holds it. Whether it is good for a slot is the
 * slot's rule (`freshFrom` in the day log); the box always has the newest, so a slot that plays a
 * stale one has it too. Feeds are listed in the order of their ids.
 */
export function newestEditions(arrived: readonly ArrivedEdition[], target: LoudnessTarget): Editions {
  const newest = new Map<string, ArrivedEdition>();
  for (const edition of arrived) {
    const held = newest.get(edition.feedId);
    const newer =
      !held ||
      edition.receivedAt > held.receivedAt ||
      (edition.receivedAt === held.receivedAt && edition.editionId > held.editionId);
    if (newer) newest.set(edition.feedId, edition);
  }
  const files = new Files();
  const editions: FeedEdition[] = [];
  for (const edition of [...newest.values()].toSorted((a, b) => (a.feedId < b.feedId ? -1 : 1))) {
    const made = clipOf(edition.audio, target);
    if ("reason" in made) continue;
    editions.push({
      feedId: edition.feedId,
      editionId: edition.editionId,
      receivedAt: new Date(edition.receivedAt).toISOString(),
      clip: made.clip,
    });
    files.add(made.file);
  }
  return { editions, files: files.list() };
}
