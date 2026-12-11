import type { AiringPlays, AiringState } from "@tinbox/bulletins";
import { DEFAULT_DEVICE_LIMITS, type DeviceLimits } from "./devices.ts";
import { DEFAULT_HEALTH_LIMITS, type HealthLimits } from "./health.ts";
import type { AlertCode, Finding, Subject } from "./model.ts";
import { DEFAULT_STREAM_LIMITS, type StreamLimits } from "./stream.ts";

/**
 * The checks the cloud makes from what it already knows: is every box still heard from, and
 * does every feed have its bulletin. Each takes what was read from the database and "now".
 */

export interface WatchLimits {
  /**
   * A box that has not asked for anything this long is silent. A box asks every 20 seconds, so
   * two minutes is six missed turns in a row: a restart or a short hiccup of the line stays under it.
   */
  boxSilentAfterMs: number;
  /** A box must be heard from this long without a gap before its alert is over. */
  boxSettleMs: number;
  /**
   * With at least this many boxes in all, silence from every one of them at once is taken for
   * the cloud's own trouble, not theirs.
   */
  deafFromBoxes: number;
  /** When a public stream counts as off (`streamFinding`). */
  stream: StreamLimits;
  /** When what a box measures about itself needs a look (`healthFindings`). */
  health: HealthLimits;
  /** How long what a device reported is believed, and how long it must stay right (`deviceFindings`). */
  devices: DeviceLimits;
}

export const DEFAULT_WATCH_LIMITS: WatchLimits = {
  boxSilentAfterMs: 120_000,
  boxSettleMs: 180_000,
  deafFromBoxes: 3,
  stream: DEFAULT_STREAM_LIMITS,
  health: DEFAULT_HEALTH_LIMITS,
  devices: DEFAULT_DEVICE_LIMITS,
};

/** How long a subject must stay right before an alert of this kind is over. */
export const settleFor =
  (limits: WatchLimits) =>
  (code: AlertCode): number => {
    if (code === "box_silent") return limits.boxSettleMs;
    if (code === "stream_off") return limits.stream.settleMs;
    // A restart is over when the machine has been up long enough; that is its own wait.
    if (
      code === "box_disk_low" ||
      code === "box_memory_low" ||
      code === "box_hot" ||
      code === "box_clock_off" ||
      // A cable that sits loose gives and takes the card: one alert, not one per touch.
      code === "box_sound_card_gone"
    ) {
      return limits.health.settleMs;
    }
    if (code === "device_silent" || code === "device_reading") return limits.devices.settleMs;
    return 0;
  };

export interface WatchedBox {
  id: string;
  name: string;
  role: "on_air" | "standby";
  /** When it enrolled; null for a box that is only a code so far. */
  enrolledAt: number | null;
  revokedAt: number | null;
  /** The last time it asked for anything with a good token. */
  lastSeenAt: number | null;
}

/**
 * Is the box still heard from? A box that never enrolled or whose access was taken away is not
 * watched at all. Silence of the box on air is an error; of a standby, a warning.
 *
 * Silence says the cloud cannot see the box, not that the station is off the air: a box plays on
 * from its own disk when the internet is away.
 */
export function boxFinding(box: WatchedBox, now: number, limits: WatchLimits = DEFAULT_WATCH_LIMITS): Finding | null {
  if (box.enrolledAt === null || box.revokedAt !== null) return null;
  const subject: Subject = { kind: "box", id: box.id, name: box.name };
  const heard = Math.max(box.lastSeenAt ?? box.enrolledAt, box.enrolledAt);
  if (now - heard <= limits.boxSilentAfterMs) return { subject, code: "box_silent", level: "ok" };
  return {
    subject,
    code: "box_silent",
    level: box.role === "on_air" ? "error" : "warning",
    since: heard,
    detail: { code: "box_silent", role: box.role, lastSeenAt: box.lastSeenAt },
  };
}

/**
 * Is it the cloud that cannot hear? When not one box of any station was heard from in the time
 * after which a box counts as silent, the likelier story is that boxes cannot reach Tinbox (its
 * own servers or network are in trouble) than that every station lost its line in the same two
 * minutes. Then no box is called silent, and no alert about one is called over: `boxUnknown`.
 * With only a box or two in all there is no telling the two apart, and each is judged on its own.
 */
export function cloudIsDeaf(
  all: { boxes: number; lastHeardAt: number | null },
  now: number,
  limits: WatchLimits = DEFAULT_WATCH_LIMITS,
): boolean {
  if (all.boxes < limits.deafFromBoxes) return false;
  return all.lastHeardAt === null || now - all.lastHeardAt > limits.boxSilentAfterMs;
}

/** What is said about a watched box while the cloud is deaf: nothing either way. */
export function boxUnknown(box: WatchedBox): Finding | null {
  if (box.enrolledAt === null || box.revokedAt !== null) return null;
  return { subject: { kind: "box", id: box.id, name: box.name }, code: "box_silent", level: "unknown" };
}

export interface WatchedFeed {
  id: string;
  name: string;
  /** Its next airing in the week ahead, as `airingStatus` of @tinbox/bulletins has it; null when it has none. */
  next: { airsAt: number; deadline: number; state: AiringState; plays: AiringPlays } | null;
  /** Does Tinbox read the bulletin from a source itself? False for a feed people send files to. */
  fetched: boolean;
  /** Set when the source failed often enough in a row to tell someone (`feedAlerts`). */
  failing: { since: number | null; failures: number; error: string | null } | null;
}

/**
 * What a feed's bulletins need someone to know.
 *
 * `bulletin_late` opens when the next airing has no good bulletin and its deadline has passed,
 * and is over only when a good bulletin is in. In between, when that airing has gone by and the
 * next one's deadline is still ahead, nothing is said either way: the bulletin never came, so
 * the alert stays as it is and people are not told "over" and "late" again every hour of the night.
 */
export function feedFindings(feed: WatchedFeed): Finding[] {
  const subject: Subject = { kind: "feed", id: feed.id, name: feed.name };
  const findings: Finding[] = [];
  if (feed.next !== null) {
    const { state, airsAt, deadline, plays } = feed.next;
    if (state === "late") {
      findings.push({
        subject,
        code: "bulletin_late",
        level: "warning",
        since: deadline,
        detail: { code: "bulletin_late", airsAt, deadline, plays },
      });
    } else {
      findings.push({ subject, code: "bulletin_late", level: state === "waiting" ? "unknown" : "ok" });
    }
  }
  if (feed.fetched) {
    if (feed.failing === null) {
      findings.push({ subject, code: "source_failing", level: "ok" });
    } else {
      findings.push({
        subject,
        code: "source_failing",
        level: "warning",
        since: feed.failing.since,
        detail: {
          code: "source_failing",
          failures: Math.max(1, Math.trunc(feed.failing.failures)),
          error: feed.failing.error === null ? null : feed.failing.error.slice(0, 500),
        },
      });
    }
  }
  return findings;
}
