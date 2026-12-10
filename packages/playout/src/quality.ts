import type { AirEnding, AirPart } from "@tinbox/contract";
import { HOUR_MS, type Start } from "@tinbox/scheduler";

/**
 * How a station sounded over a number of days: where its log has nothing, when the emergency
 * list was on air, which bulletins were old, replaced or missing, which timed starts came late
 * or not at all, and which files broke on air.
 *
 * Two things are known: what the box on air logged (a play for every clip, with the entry of
 * the plan it was a clip of) and the plan (the schedule's hours, entry by entry). The log is
 * believed. Nothing is held against the station where the log does not reach: before the box's
 * first play, and after the end of its newest.
 *
 * Rules:
 * - A gap is five seconds or more between the furthest end the log had reached and the start of
 *   the next play. It is one gap however many days it crosses: it counts on the day it began
 *   (the first day looked at, when it began before), and each day gets the time of it that lies
 *   in that day. What comes after the newest play is no gap: the box may not have said yet.
 * - The emergency list is on air from its first clip to the end of its last, as long as nothing
 *   else is logged in between and no gap falls there. A stretch counts like a gap does.
 * - A bulletin that aired is counted as the box told it: good, or stale. A fallback clip is
 *   counted where it aired. A bulletin the plan had is missing when nothing of the three was
 *   logged for its entry.
 * - A start with a time (fixed or soft) is kept when its entry went on air in time: within ten
 *   seconds for a fixed start, which the box starts on the frame, so anything later means it
 *   was not playing the plan; within five minutes for a soft start, which waits for what is on
 *   air. An entry that went on air later is late. When nothing of the entry was logged, the
 *   next entry of the hour that was logged may have taken its time, as long as that one has no
 *   time of its own and is not in reserve (the day log hands a time on in the same way, when
 *   an entry cannot play): in time, the start is kept and nothing is told; else it did not
 *   start.
 * - The plan is held against the log hour by hour, and only for hours that the log reaches over
 *   from start to end: an hour still on air is not judged, and neither is one before the box's
 *   first play. An entry in reserve is never judged: it was not expected to play.
 * - A file broke on air when the box said its clip `failed` after it had sounded. A file that
 *   never opened is no play, so it is not here.
 * - Every list holds the newest `QUALITY_LISTED` at most; the counts are of all.
 */

/** A pause between two plays of this length or more is a gap: the Log page's rule too. */
export const QUALITY_GAP_MS = 5000;

/** A fixed start that began this much after its time is late. */
export const LATE_FIXED_MS = 10_000;

/** A soft start waits for the clip on air: it is late once it began this much after its time. */
export const LATE_SOFT_MS = 5 * 60_000;

/** As many of each kind of trouble are listed, the newest of them. */
export const QUALITY_LISTED = 500;

/** A clip the box on air logged. */
export interface LoggedPlay {
  id: string;
  /** Its first frame, in milliseconds since 1970. */
  startedAt: number;
  /** Where the next clip took over. */
  endedAt: number;
  /** The plan's entry (`<entry>`, or `<entry>:<part>` in a break); null for the emergency list. */
  entryId: string | null;
  part: AirPart;
  ending: AirEnding;
}

/** One entry of a scheduled hour, as far as the report asks. */
export interface PlannedQualityEntry {
  /** The schedule entry's id: what the box names in what it logs. */
  id: string;
  kind: "item" | "bulletin" | "break";
  start: Start;
  reserve: boolean;
  /** The planned start in the hour; null for a reserve entry. */
  offsetMs: number | null;
}

export interface PlannedQualityHour {
  /** Milliseconds since 1970. */
  startsAt: number;
  /** In the order they play. */
  entries: readonly PlannedQualityEntry[];
}

export interface QualityDay {
  day: string;
  /** Its first instant and the first of the next day. */
  startsAt: number;
  endsAt: number;
}

export interface QualityInput {
  /** The days looked at, in order, each going on where the one before it ends. */
  days: readonly QualityDay[];
  /** What the box's log reaches over at all: its first play, and the end of its newest. Null when it never logged. */
  log: { from: number; to: number } | null;
  /** The box's plays around the days: everything from an hour before them to an hour after. */
  plays: readonly LoggedPlay[];
  /** The furthest end among the plays before the first of `plays`; null when there are none. */
  reachBefore: number | null;
  /** When the first play after the last of `plays` started; null when there is none. */
  nextAfter: number | null;
  /** The scheduled hours of the days. */
  hours: readonly PlannedQualityHour[];
}

export interface QualityCounts {
  /** The time the log reaches over. */
  coveredMs: number;
  gaps: number;
  gapMs: number;
  emergencies: number;
  emergencyMs: number;
  /** Bulletins that aired and were good. */
  bulletins: number;
  stale: number;
  fallbacks: number;
  /** Bulletins of the plan that did not air. */
  missing: number;
  /** The timed starts that were judged. */
  starts: number;
  late: number;
  notStarted: number;
  /** Clips whose file broke on air. */
  broken: number;
}

/** A stretch of time; it may begin before the days looked at and end after them. */
export interface QualitySpan {
  from: number;
  to: number;
}

export interface EmergencyStretch extends QualitySpan {
  clips: number;
}

export interface BulletinTrouble {
  /** When it aired, or when the plan had it for one that is missing. */
  at: number;
  what: "stale" | "fallback" | "missing";
  /** The plan's entry; null when the play names none the hours given hold. */
  entryId: string | null;
  /** The play; null for a missing bulletin. */
  playId: string | null;
}

export interface StartTrouble {
  /** The entry that had the time. */
  entryId: string;
  start: "fixed" | "soft";
  plannedAt: number;
  /** When the entry went on air, late; null when it did not, and nothing took its time. */
  startedAt: number | null;
}

export interface BrokenPlay {
  playId: string;
  at: number;
  playedMs: number;
}

export interface AirQuality {
  /** What of the days the log reaches over; null when nothing. */
  covered: QualitySpan | null;
  /** One for every day asked, in order. */
  days: (QualityCounts & { day: string })[];
  totals: QualityCounts;
  gaps: QualitySpan[];
  emergencies: EmergencyStretch[];
  bulletins: BulletinTrouble[];
  starts: StartTrouble[];
  broken: BrokenPlay[];
}

const noCounts = (): QualityCounts => ({
  coveredMs: 0,
  gaps: 0,
  gapMs: 0,
  emergencies: 0,
  emergencyMs: 0,
  bulletins: 0,
  stale: 0,
  fallbacks: 0,
  missing: 0,
  starts: 0,
  late: 0,
  notStarted: 0,
  broken: 0,
});

/** The counts of several days as one. */
const sumOf = (all: readonly QualityCounts[]): QualityCounts => {
  const sum = noCounts();
  for (const one of all) {
    sum.coveredMs += one.coveredMs;
    sum.gaps += one.gaps;
    sum.gapMs += one.gapMs;
    sum.emergencies += one.emergencies;
    sum.emergencyMs += one.emergencyMs;
    sum.bulletins += one.bulletins;
    sum.stale += one.stale;
    sum.fallbacks += one.fallbacks;
    sum.missing += one.missing;
    sum.starts += one.starts;
    sum.late += one.late;
    sum.notStarted += one.notStarted;
    sum.broken += one.broken;
  }
  return sum;
};

/** How much of one stretch lies in another. */
const shared = (one: QualitySpan, other: QualitySpan): number =>
  Math.max(0, Math.min(one.to, other.to) - Math.max(one.from, other.from));

/** The newest of a list that is in order of time. */
const newest = <T>(list: readonly T[]): T[] => list.slice(-QUALITY_LISTED);

/** The schedule entry a play's entry names: a clip of a break is `<entry>:<part>`. */
const entryOf = (entryId: string): string => {
  const cut = entryId.indexOf(":");
  return cut === -1 ? entryId : entryId.slice(0, cut);
};

/** What was logged for one entry of the plan. */
interface Heard {
  /** When its first clip went on air. */
  first: number;
  /** True when a bulletin, a stale one or a fallback clip was among its clips. */
  bulletin: boolean;
}

const IN_PLACE_OF_NEWS: ReadonlySet<AirPart> = new Set<AirPart>(["bulletin", "stale_bulletin", "fallback"]);

export function airQuality(input: QualityInput): AirQuality {
  const days = input.days.map((day) => ({ day: day.day, ...noCounts() }));
  const firstDay = input.days[0];
  const lastDay = input.days.at(-1);
  if (firstDay === undefined || lastDay === undefined) {
    return {
      covered: null,
      days,
      totals: noCounts(),
      gaps: [],
      emergencies: [],
      bulletins: [],
      starts: [],
      broken: [],
    };
  }
  const period: QualitySpan = { from: firstDay.startsAt, to: lastDay.endsAt };
  const plays = input.plays.toSorted((a, b) => a.startedAt - b.startedAt);

  /** The counts of the day an instant lies in; null outside the days. */
  const dayAt = (at: number): QualityCounts | null => {
    const index = input.days.findIndex((day) => at >= day.startsAt && at < day.endsAt);
    return days[index] ?? null;
  };
  /** Gives every day the time of a stretch that lies in it; the result is the day it counts on. */
  const spread = (span: QualitySpan, into: "gapMs" | "emergencyMs"): QualityCounts | null => {
    for (const [index, day] of input.days.entries()) {
      const counts = days[index];
      if (counts !== undefined) counts[into] += shared(span, { from: day.startsAt, to: day.endsAt });
    }
    return dayAt(Math.max(span.from, period.from));
  };
  const touches = (span: QualitySpan): boolean => span.to > period.from && span.from < period.to;

  const log = input.log;
  const covered: QualitySpan | null =
    log === null ? null : { from: Math.max(log.from, period.from), to: Math.min(log.to, period.to) };
  if (covered !== null) {
    for (const [index, day] of input.days.entries()) {
      const counts = days[index];
      if (counts !== undefined) counts.coveredMs = shared(covered, { from: day.startsAt, to: day.endsAt });
    }
  }

  // Where the log has nothing: between the furthest end reached and the next start.
  const gaps: QualitySpan[] = [];
  let reach = input.reachBefore;
  for (const play of plays) {
    if (reach !== null && play.startedAt - reach >= QUALITY_GAP_MS) gaps.push({ from: reach, to: play.startedAt });
    reach = Math.max(reach ?? play.endedAt, play.endedAt);
  }
  if (reach !== null && input.nextAfter !== null && input.nextAfter - reach >= QUALITY_GAP_MS) {
    gaps.push({ from: reach, to: input.nextAfter });
  }
  const gapsHere = gaps.filter(touches);
  for (const gap of gapsHere) {
    const counts = spread(gap, "gapMs");
    if (counts !== null) counts.gaps += 1;
  }

  // The emergency list: its clips one after the other, with nothing else and no gap between them.
  const stretches: EmergencyStretch[] = [];
  let open: EmergencyStretch | null = null;
  for (const play of plays) {
    if (play.part !== "filler") {
      open = null;
    } else if (open !== null && play.startedAt - open.to < QUALITY_GAP_MS) {
      open.to = Math.max(open.to, play.endedAt);
      open.clips += 1;
    } else {
      open = { from: play.startedAt, to: play.endedAt, clips: 1 };
      stretches.push(open);
    }
  }
  const emergencies = stretches.filter(touches);
  for (const stretch of emergencies) {
    const counts = spread(stretch, "emergencyMs");
    if (counts !== null) counts.emergencies += 1;
  }

  // What aired, as the box told it: bulletins good and stale, fallback clips, files that broke.
  const planned = new Set(input.hours.flatMap((hour) => hour.entries.map((entry) => entry.id)));
  const bulletins: BulletinTrouble[] = [];
  const broken: BrokenPlay[] = [];
  const heard = new Map<string, Heard>();
  for (const play of plays) {
    const entryId = play.entryId === null ? null : entryOf(play.entryId);
    if (entryId !== null) {
      const known = heard.get(entryId);
      heard.set(entryId, {
        first: Math.min(known?.first ?? play.startedAt, play.startedAt),
        bulletin: (known?.bulletin ?? false) || IN_PLACE_OF_NEWS.has(play.part),
      });
    }
    const counts = dayAt(play.startedAt);
    if (counts === null) continue;
    if (play.part === "bulletin") counts.bulletins += 1;
    if (play.part === "stale_bulletin" || play.part === "fallback") {
      if (play.part === "fallback") counts.fallbacks += 1;
      else counts.stale += 1;
      bulletins.push({
        at: play.startedAt,
        what: play.part === "fallback" ? "fallback" : "stale",
        entryId: entryId !== null && planned.has(entryId) ? entryId : null,
        playId: play.id,
      });
    }
    if (play.ending === "failed") {
      counts.broken += 1;
      broken.push({ playId: play.id, at: play.startedAt, playedMs: play.endedAt - play.startedAt });
    }
  }

  // The plan against the log, for the hours the log reaches over from start to end.
  const starts: StartTrouble[] = [];
  const judged = covered === null ? [] : input.hours.toSorted((a, b) => a.startsAt - b.startsAt);
  for (const hour of judged) {
    if (covered === null || hour.startsAt < covered.from || hour.startsAt + HOUR_MS > covered.to) continue;
    for (const [index, entry] of hour.entries.entries()) {
      if (entry.reserve) continue;
      const own = heard.get(entry.id);
      if (entry.kind === "bulletin" && own?.bulletin !== true) {
        const at = hour.startsAt + (entry.offsetMs ?? (entry.start.kind === "follow" ? 0 : entry.start.offsetMs));
        const counts = dayAt(at);
        if (counts !== null) {
          counts.missing += 1;
          bulletins.push({ at, what: "missing", entryId: entry.id, playId: null });
        }
      }
      if (entry.start.kind === "follow") continue;
      const plannedAt = hour.startsAt + entry.start.offsetMs;
      const counts = dayAt(plannedAt);
      if (counts === null) continue;
      // What took the start when the entry did not air: the next one logged with no time of its own.
      const startedAt = own?.first ?? null;
      let taken = startedAt;
      if (taken === null) {
        for (const next of hour.entries.slice(index + 1)) {
          if (next.reserve) continue;
          if (next.start.kind !== "follow") break;
          const after = heard.get(next.id);
          if (after !== undefined) {
            taken = after.first;
            break;
          }
        }
      }
      counts.starts += 1;
      const lateFrom = entry.start.kind === "fixed" ? LATE_FIXED_MS : LATE_SOFT_MS;
      if (taken !== null && taken - plannedAt < lateFrom) continue;
      if (startedAt === null) counts.notStarted += 1;
      else counts.late += 1;
      starts.push({ entryId: entry.id, start: entry.start.kind, plannedAt, startedAt });
    }
  }

  return {
    covered: covered !== null && covered.to > covered.from ? covered : null,
    days,
    totals: sumOf(days),
    gaps: newest(gapsHere),
    emergencies: newest(emergencies),
    bulletins: newest(bulletins.toSorted((a, b) => a.at - b.at)),
    starts: newest(starts),
    broken: newest(broken),
  };
}
