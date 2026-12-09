import { breakKey, numberedBreaks } from "@tinbox/ads";
import { freshFrom } from "@tinbox/bulletins";
import type { BulletinFallback, Clip, DayLog, LogEntry, LogStart } from "@tinbox/contract";
import { HOUR_MS, hoursOfDay } from "@tinbox/scheduler";
import { clipOf, Files } from "./clip.ts";
import type { ClipRole, DayInput, NeededFile, PlannedEntry, PlannedHour, Problem } from "./model.ts";

/**
 * A station's day as the box plays it.
 *
 * The schedule says what is planned in each hour; this turns it into the contract's `DayLog`: a
 * clip for every item, a break opened up into its jingles and spots, a bulletin slot with its
 * freshness rule and fallback. Every choice that needs the library is made here, so the box only
 * keeps time.
 *
 * Rules:
 * - What cannot play is left out and named in `problems`: an item without a file, a file that is
 *   unreadable, silent or at a sample rate the box refuses. The box could not play it either, and
 *   the day's files stay a list the cloud can serve.
 * - A start time is never lost with the entry that carried it. When an entry with a fixed or soft
 *   start is left out, the next entry of the hour that is expected to play takes that start.
 * - An hour that does not go on from a scheduled hour starts on time: its first entry gets a
 *   fixed start at the top of the hour (or keeps its own time, made fixed). Without that the box
 *   would run into it as soon as the hours before had played out, hours early.
 * - A break plays when at least one of its spots can: jingle, spots, jingle. A break without
 *   spots is not in the log.
 */

/** The log without its version: the version says how often this content changed. */
export type DayLogContent = Omit<DayLog, "version">;

export interface BuiltDay {
  log: DayLogContent;
  /** Every file the log names, each once. */
  files: NeededFile[];
  problems: Problem[];
}

const instant = (ms: number): string => new Date(ms).toISOString();

export function buildDayLog(input: DayInput): BuiltDay {
  const hoursOfTheDay = hoursOfDay(input.date, input.timeZone);
  const first = hoursOfTheDay[0];
  const last = hoursOfTheDay.at(-1);
  if (!first || !last) throw new RangeError(`${input.date} has no hours in ${input.timeZone}`);
  const startsAt = first.startsAt;
  const endsAt = last.startsAt + HOUR_MS;

  const entries: LogEntry[] = [];
  const files = new Files();
  const problems: Problem[] = [];

  const clip = (itemId: string, role: ClipRole, entryId: string): Clip | null => {
    const item = input.items.get(itemId);
    const made = item ? clipOf(item, input.target) : { reason: "unknown_item" as const };
    if ("reason" in made) {
      problems.push({ kind: "not_playable", reason: made.reason, role, entryId, itemId });
      return null;
    }
    files.add(made.file);
    return made.clip;
  };

  const hours = input.hours
    .filter((hour) => hour.startsAt >= startsAt && hour.startsAt < endsAt)
    .toSorted((a, b) => a.startsAt - b.startsAt);
  // Up to where the schedule runs without a hole: an hour that starts there goes on from it.
  let scheduledTo: number | null = input.scheduledBefore ? startsAt : null;

  for (const hour of hours) {
    let afterGap = scheduledTo !== hour.startsAt;
    scheduledTo = hour.startsAt + HOUR_MS;
    // The start of an entry that was left out, waiting for the next entry expected to play.
    let carried: LogStart | null = null;

    const startOf = (entry: PlannedEntry): LogStart =>
      entry.start.kind === "follow"
        ? { kind: "follow" }
        : { kind: entry.start.kind, at: instant(hour.startsAt + entry.start.offsetMs) };

    /** The start an entry goes into the log with, given what was left out before it. */
    const settle = (own: LogStart, reserve: boolean): LogStart => {
      if (reserve) return own;
      let start = own.kind === "follow" && carried !== null ? carried : own;
      carried = null;
      if (afterGap) {
        start = { kind: "fixed", at: start.kind === "follow" ? instant(hour.startsAt) : start.at };
        afterGap = false;
      }
      return start;
    };

    /** An entry is left out: a time it carried goes to the next entry expected to play. */
    const leaveOut = (entry: PlannedEntry): void => {
      if (!entry.reserve && entry.start.kind !== "follow") carried ??= startOf(entry);
    };

    const ordinals = new Map(numberedBreaks(hour.entries).map((found) => [found.index, found.ordinal]));

    for (const [index, entry] of hour.entries.entries()) {
      if (entry.kind === "item") {
        const made = clip(entry.itemId, "item", entry.id);
        if (made === null) {
          leaveOut(entry);
          continue;
        }
        entries.push({
          kind: "clip",
          id: entry.id,
          start: settle(startOf(entry), entry.reserve),
          reserve: entry.reserve,
          clip: made,
        });
      } else if (entry.kind === "bulletin") {
        const made = bulletin(input, hour, entry, clip);
        if (made === null) {
          problems.push({ kind: "unknown_feed", entryId: entry.id, feedId: entry.feedId });
          leaveOut(entry);
          continue;
        }
        entries.push({
          kind: "bulletin",
          id: entry.id,
          start: settle(startOf(entry), entry.reserve),
          reserve: entry.reserve,
          ...made,
        });
      } else {
        const ordinal = ordinals.get(index) ?? 0;
        const key = breakKey({ hourStartsAt: hour.startsAt, breakTypeId: entry.breakTypeId, ordinal });
        const spots = (input.spots.get(key) ?? []).flatMap((spot) => {
          const made = clip(spot.itemId, "spot", entry.id);
          return made === null ? [] : [{ id: `${entry.id}:${spot.id}`, clip: made }];
        });
        if (spots.length === 0) {
          leaveOut(entry);
          continue;
        }
        const type = input.breakTypes.get(entry.breakTypeId);
        const open = type?.openItemId ? clip(type.openItemId, "break_open", entry.id) : null;
        const close = type?.closeItemId ? clip(type.closeItemId, "break_close", entry.id) : null;
        const parts = [
          ...(open ? [{ id: `${entry.id}:open`, clip: open }] : []),
          ...spots,
          ...(close ? [{ id: `${entry.id}:close`, clip: close }] : []),
        ];
        for (const [place, part] of parts.entries()) {
          entries.push({
            kind: "clip",
            id: part.id,
            // The break's own start is its first clip's; the rest of the break follows.
            start: place === 0 ? settle(startOf(entry), entry.reserve) : { kind: "follow" },
            reserve: entry.reserve,
            clip: part.clip,
          });
        }
      }
    }
  }

  return {
    log: {
      stationId: input.stationId,
      date: input.date,
      startsAt: instant(startsAt),
      endsAt: instant(endsAt),
      entries,
    },
    files: files.list(),
    problems,
  };
}

/** What a bulletin slot carries besides its place in the log; null when its feed is not known. */
function bulletin(
  input: DayInput,
  hour: PlannedHour,
  entry: PlannedEntry & { kind: "bulletin" },
  clip: (itemId: string, role: ClipRole, entryId: string) => Clip | null,
): {
  feedId: string;
  expectedMs: number;
  freshFrom: string | null;
  fallback: BulletinFallback;
  intro: Clip | null;
  outro: Clip | null;
} | null {
  const feed = input.feeds.get(entry.feedId);
  if (!feed) return null;
  // When it is planned to air: its place in the hour, or the time its start names.
  const planned = entry.offsetMs ?? (entry.start.kind === "follow" ? 0 : entry.start.offsetMs);
  const from = freshFrom(feed.fresh, hour.startsAt + planned, input.timeZone);

  let fallback: BulletinFallback = { kind: "skip" };
  if (feed.fallback === "stale") fallback = { kind: "stale" };
  else if (feed.fallback === "item" && feed.fallbackItemId !== null) {
    const made = clip(feed.fallbackItemId, "fallback", entry.id);
    if (made !== null) fallback = { kind: "clip", clip: made };
  }
  return {
    feedId: feed.id,
    expectedMs: feed.expectedMs,
    freshFrom: Number.isFinite(from) ? instant(from) : null,
    fallback,
    intro: feed.introItemId === null ? null : clip(feed.introItemId, "intro", entry.id),
    outro: feed.outroItemId === null ? null : clip(feed.outroItemId, "outro", entry.id),
  };
}
