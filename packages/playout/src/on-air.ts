import type { AirEnding, AirPart } from "@tinbox/contract";
import type { Start } from "@tinbox/scheduler";

/**
 * What a station plays now, what comes next, and how the hour went so far.
 *
 * Two things are known: the plan (the schedule's hour, entry by entry) and what the box on air
 * said: a clip when it went on air, and again when it had left it. The box is believed; the plan
 * only says what the clips it names were meant to be and what has not come yet. Nothing here
 * guesses that something played because its time has come.
 *
 * Rules:
 * - On air is the newest clip the box said went on air, as long as it did not say that this
 *   clip, or a later one, has left the air. Its end is where its own length puts it, or the next
 *   fixed start when that comes first.
 * - An entry of the plan is `played` when a clip of it left the air, `on_air` while one of its
 *   clips is on air, and `failed` when every clip of it broke without a sound. A break is the
 *   clips `<entry>:<part>`; a bulletin is its intro, the bulletin and its outro, or its fallback.
 * - An entry nothing was heard of is `skipped` when a later entry of the hour went on air, and
 *   `queued` otherwise. A reserve entry that is passed over is skipped like any other; that it
 *   was a reserve is for the screen to say.
 * - What aired in the hour without being an entry of its plan (the emergency list, a clip of a
 *   log the plan no longer holds) is a row of its own, where it aired.
 * - Queued entries get the time they are expected at: one after the other from the end of what
 *   is on air (from now, when that is over or not known). A fixed start is its own time, and
 *   what was to start at or after it is not expected; a soft start waits for the entry on air at
 *   its time. A reserve entry is not expected.
 * - A fixed start that has gone by without the box does not cut any more: the clip on air
 *   started at or after it, or the box spoke well after it and named nothing new. That is a box
 *   without its log (the emergency list plays), or one that plays another version of it. The clip
 *   plays to its own end. What the plan has in the time gone by is not expected; as when a box
 *   gets its log in the middle of a day, the entries go on from the one whose time is still to come.
 * - What follows a break or a bulletin waits for the length the plan gave it, counted from its
 *   first clip. Once the bulletin itself is on air (or what plays in its place) its own length
 *   is what counts.
 * - An entry the box was not given (`leftOut`: an item without audio, say) is not expected
 *   either. As in the day log, a fixed or soft start it carried goes to the next entry of the
 *   hour that is expected to play, and an hour that does not go on from a scheduled hour starts
 *   at its top.
 * - The box is heard while it spoke to the cloud in the last minute (it asks every 20 seconds).
 *   What an unheard box last said is still shown; it is the screen that says it may be old.
 */

/** A box that was silent for longer than this is not heard: three of its polls. */
export const ON_AIR_HEARD_MS = 60_000;

/**
 * A box that spoke this long after a fixed start would have told of it: it looks for what went
 * on air every five seconds, and tells at once.
 */
const ON_AIR_TOLD_MS = 15_000;

/** As many entries are named as coming next. */
export const ON_AIR_NEXT = 3;

/** A clip the box said went on air. */
export interface ToldStart {
  /** Its first frame, in milliseconds since 1970. */
  at: number;
  /** The log entry; null for the emergency list. */
  entryId: string | null;
  part: AirPart;
  itemId: string;
  editionId: string | null;
}

/** A clip the box said has left the air. */
export interface ToldEnd extends ToldStart {
  playedMs: number;
  ending: AirEnding;
}

/** One entry of the schedule's hour. */
export interface PlannedRow {
  /** The schedule entry's id: what the box names in what it tells. */
  id: string;
  kind: "item" | "bulletin" | "break";
  start: Start;
  reserve: boolean;
  /** The planned start in the hour; null for a reserve entry. */
  offsetMs: number | null;
  durationMs: number;
  /** True when the day log leaves it out, because it cannot play: the box never hears of it. */
  leftOut: boolean;
}

export interface PlannedOnAirHour {
  /** Milliseconds since 1970. */
  startsAt: number;
  entries: readonly PlannedRow[];
}

export interface OnAirInput {
  now: number;
  /** The hour shown: its start and end, whether it has a schedule or not. */
  hourStartsAt: number;
  hourEndsAt: number;
  /** The plan of the hour shown; null when it has none. */
  hour: PlannedOnAirHour | null;
  /** The plan of the hour after it, for what comes next; null when it has none. */
  nextHour: PlannedOnAirHour | null;
  /** The newest clip the box said went on air; null when it never said one. */
  started: ToldStart | null;
  /** How long that clip is, as the library knows it; null when it does not. */
  startedLengthMs: number | null;
  /** What the box said left the air: everything from the hour shown, and the end of `started`. */
  ended: readonly ToldEnd[];
  /** When the box on air last spoke to the cloud; null for never, or no box. */
  heardAt: number | null;
}

export type OnAirState = "played" | "on_air" | "queued" | "skipped" | "failed";

/** What a row says besides its state. */
export type OnAirNote =
  /** The bulletin's fallback played, not a bulletin. */
  | "fallback"
  /** A bulletin played that was older than the feed allows. */
  | "stale"
  /** It was cut before its end, by a fixed start or by the log coming back. */
  | "cut";

export interface OnAirRow {
  /** The plan's entry; null for what aired without being planned in this hour. */
  planned: PlannedRow | null;
  /** The log entry the box named; null for the emergency list. */
  entryId: string | null;
  /** The item heard, for a row that is not of the plan. */
  itemId: string | null;
  /** True for a clip of the emergency list. */
  emergency: boolean;
  state: OnAirState;
  /** When the plan has it; null for a reserve entry and for what was not planned. */
  plannedAt: number | null;
  /** When it went on air. */
  startedAt: number | null;
  /** How long it was on air, once it has left it. */
  playedMs: number | null;
  /** When a queued entry is expected; null when it is not expected to play. */
  expectedAt: number | null;
  note: OnAirNote | null;
}

export interface OnAirNow extends ToldStart {
  /** The plan's entry it is a clip of; null for the emergency list and for what the plans given do not hold. */
  planned: PlannedRow | null;
  /** When it is expected to hand over; null when its length is not known. */
  endsAt: number | null;
  /** True when a fixed start will cut it before its own end. */
  cut: boolean;
}

export interface OnAirView {
  /** Whether the box spoke to the cloud in the last minute. */
  heard: boolean;
  current: OnAirNow | null;
  /** The hour shown, in the order it plays. */
  rows: OnAirRow[];
  /** The entries expected next, of this hour or the one after it. */
  next: OnAirRow[];
}

/** True when the box's clip is a clip of this entry: the entry itself, or one of its parts. */
const isOf = (entryId: string | null, planned: PlannedRow): boolean =>
  entryId !== null && (entryId === planned.id || entryId.startsWith(`${planned.id}:`));

/** True when both are the box's word on one and the same clip. */
const sameClip = (one: ToldStart, other: ToldStart): boolean =>
  one.at === other.at && one.entryId === other.entryId && one.part === other.part && one.itemId === other.itemId;

/** What the clips of a row say about it; `last` is how the last of them left the air, when it has. */
const noteOf = (clips: readonly ToldStart[], last: AirEnding | null): OnAirNote | null => {
  if (clips.some((clip) => clip.part === "fallback")) return "fallback";
  if (clips.some((clip) => clip.part === "stale_bulletin")) return "stale";
  return last === "trimmed" ? "cut" : null;
};

/** The row of a clip that aired without being an entry of the plans; `end` once it has left the air. */
const extraOf = (told: ToldStart, end: ToldEnd | null): OnAirRow => ({
  planned: null,
  entryId: told.entryId,
  itemId: told.itemId,
  emergency: told.part === "filler",
  state: end === null ? "on_air" : end.playedMs > 0 ? "played" : "failed",
  plannedAt: null,
  startedAt: told.at,
  playedMs: end === null ? null : end.playedMs,
  expectedAt: null,
  note: end === null || end.playedMs > 0 ? noteOf([told], end?.ending ?? null) : null,
});

/** A queued entry on its way to an expected time. */
interface Waiting {
  row: OnAirRow | null;
  start: number;
  end: number;
}

export function onAirView(input: OnAirInput): OnAirView {
  const { now, started } = input;
  const ended = input.ended.toSorted((a, b) => a.at - b.at);
  const heard = input.heardAt !== null && now - input.heardAt <= ON_AIR_HEARD_MS;

  // The newest start is on air until the box says that it, or anything after it, has ended. A
  // clip that broke without a sound ends at the instant the next one starts, and does not end it.
  const live = started !== null && !ended.some((end) => end.at > started.at || sameClip(end, started)) ? started : null;

  const hours = [input.hour, input.nextHour].filter((hour) => hour !== null);
  const everyPlanned = hours.flatMap((hour) => hour.entries.map((planned) => ({ hour, planned })));
  const liveOf = live === null ? undefined : everyPlanned.find(({ planned }) => isOf(live.entryId, planned));

  const rowOf = (hour: PlannedOnAirHour, planned: PlannedRow): OnAirRow => {
    const parts = ended.filter((end) => isOf(end.entryId, planned));
    const onAir = live !== null && isOf(live.entryId, planned);
    const first = parts[0]?.at ?? (onAir ? live.at : null);
    const last = parts.at(-1);
    const sounded = parts.some((part) => part.playedMs > 0);
    let state: OnAirState = "queued";
    let note: OnAirNote | null = null;
    if (onAir) {
      state = "on_air";
      note = noteOf([...parts, live], null);
    } else if (parts.length > 0) {
      state = sounded ? "played" : "failed";
      note = sounded ? noteOf(parts, last?.ending ?? null) : null;
    }
    return {
      planned,
      entryId: planned.id,
      itemId: null,
      emergency: false,
      state,
      plannedAt: planned.offsetMs === null ? null : hour.startsAt + planned.offsetMs,
      startedAt: first,
      playedMs: onAir || first === null || last === undefined ? null : last.at + last.playedMs - first,
      expectedAt: null,
      note,
    };
  };

  const planned = hours.map((hour) => ({ hour, rows: hour.entries.map((entry) => rowOf(hour, entry)) }));
  const inOrder = planned.flatMap((hour) => hour.rows);

  // Nothing was heard of an entry and a later one went on air: it was passed over.
  const lastHeard = inOrder.findLastIndex((row) => row.state !== "queued");
  for (const row of inOrder.slice(0, Math.max(lastHeard, 0))) {
    if (row.state === "queued") row.state = "skipped";
  }

  // When the clip on air ends by its own length, and when its entry has played out: the same
  // for an item, and the plan's length from the first clip for a break or a bulletin's intro.
  let clipEnd: number | null = null;
  let entryEnd: number | null = null;
  if (live !== null) {
    const row = liveOf === undefined ? undefined : inOrder.find((candidate) => candidate.planned === liveOf.planned);
    const length = input.startedLengthMs ?? (row?.planned?.kind === "item" ? row.planned.durationMs : null);
    clipEnd = length === null ? null : live.at + length;
    // The bulletin itself, or what plays in its place, ends its entry where the clip ends: how
    // long the plan thought it would be no longer matters. (An outro comes on top of that.)
    const tail = clipEnd !== null && live.part !== "clip" && live.part !== "intro";
    const several = row?.planned && row.planned.kind !== "item" && row.startedAt !== null && !tail;
    entryEnd = several ? (row.startedAt ?? live.at) + (row.planned?.durationMs ?? 0) : clipEnd;
  }

  // The times the queued entries are expected at.
  let cutAt: number | null = null;
  let free = Math.max(entryEnd ?? now, now);
  /** True for a fixed start that came and went while the box played something else. */
  const wentBy = (time: number): boolean =>
    live !== null &&
    time <= now &&
    (live.at >= time || (input.heardAt !== null && input.heardAt - time >= ON_AIR_TOLD_MS));
  // Set after a fixed start that went by: where the plan is, entry by entry, until it is at now.
  let place: number | null = null;
  let waiting: Waiting[] = live === null ? [] : [{ row: null, start: live.at, end: entryEnd ?? now }];
  for (const { hour, rows } of planned) {
    // The start of an entry that was left out, waiting for the next entry expected to play.
    let carried: Start | null = null;
    // The hour after one without a schedule has nothing to follow: it starts at its top.
    let afterGap = hour === input.nextHour && input.hour === null;
    for (const row of rows) {
      if (row.planned === null || row.planned.reserve) continue;
      if (row.planned.leftOut) {
        if (row.planned.start.kind !== "follow") carried ??= row.planned.start;
        continue;
      }
      let start: Start = row.planned.start.kind === "follow" && carried !== null ? carried : row.planned.start;
      carried = null;
      if (afterGap) start = { kind: "fixed", offsetMs: start.kind === "follow" ? 0 : start.offsetMs };
      afterGap = false;
      if (row.state !== "queued") continue;
      const { durationMs } = row.planned;
      if (start.kind === "fixed" && wentBy(hour.startsAt + start.offsetMs)) {
        // Nothing before it comes any more either: only the clip on air is still to end.
        for (const { row: before } of waiting) if (before !== null) before.expectedAt = null;
        waiting = waiting.filter((one) => one.row === null);
        free = Math.max(entryEnd ?? now, now);
        place = hour.startsAt + start.offsetMs;
      }
      if (place !== null) {
        if (start.kind !== "follow") place = Math.max(place, hour.startsAt + start.offsetMs);
        if (place <= now) {
          place += durationMs;
          continue;
        }
        place = null;
      }
      let at = free;
      if (start.kind !== "follow") {
        const time = hour.startsAt + start.offsetMs;
        if (free > time) {
          // What was to start at or after its time does not start any more.
          while (waiting.length > 0) {
            const last = waiting.at(-1);
            if (last === undefined || last.row === null || last.start < time) break;
            last.row.expectedAt = null;
            waiting.pop();
          }
          const spanning = waiting.at(-1);
          if (start.kind === "fixed") {
            // A fixed start cuts what is on air then.
            if (spanning !== undefined && spanning.row === null && spanning.end > time) cutAt = time;
            at = Math.max(time, now);
          } else {
            at = Math.max(spanning?.end ?? time, now);
          }
        } else if (start.kind === "fixed") {
          at = time;
        }
        waiting = [];
      }
      row.expectedAt = at;
      free = at + durationMs;
      waiting.push({ row, start: at, end: free });
    }
  }

  const current: OnAirNow | null =
    live === null
      ? null
      : {
          ...live,
          planned: liveOf?.planned ?? null,
          endsAt: cutAt !== null && (clipEnd === null || cutAt < clipEnd) ? cutAt : clipEnd,
          cut: cutAt !== null && (clipEnd === null || cutAt < clipEnd),
        };

  // What aired in the hour shown without being an entry of the plans: a row each, where it aired.
  const inHour = (at: number): boolean => at >= input.hourStartsAt && at < input.hourEndsAt;
  const unplanned = (told: ToldStart): boolean => !everyPlanned.some(({ planned: entry }) => isOf(told.entryId, entry));
  const extras = ended.filter((end) => inHour(end.at) && unplanned(end)).map((end) => extraOf(end, end));
  if (live !== null && inHour(live.at) && unplanned(live)) extras.push(extraOf(live, null));

  const rows: OnAirRow[] = [];
  for (const row of planned.find(({ hour }) => hour === input.hour)?.rows ?? []) {
    // A skipped entry has no time of its own: what aired around it stays where it is.
    if (row.state !== "skipped") {
      const before = row.startedAt ?? Number.POSITIVE_INFINITY;
      const ahead = extras.findIndex((extra) => (extra.startedAt ?? 0) >= before);
      rows.push(...extras.splice(0, ahead === -1 ? extras.length : ahead));
    }
    rows.push(row);
  }
  rows.push(...extras);

  const next = inOrder.filter((row) => row.state === "queued" && row.expectedAt !== null).slice(0, ON_AIR_NEXT);
  return { heard, current, rows, next };
}
