import type { Finding, Level, Problem, Severity, Subject } from "./model.ts";

/**
 * How a box itself is doing, from what it measures about itself (the contract's `BoxMetric`
 * readings) and from how far its clock is off. The box measures; this judges.
 *
 * A reading says how things stood when it was taken. One that is old, or dated in the future
 * (the box's clock is off), says nothing about now: then the check cannot tell, and whatever
 * was said before stands. A box sends every reading at least every five minutes, so "old" is
 * three of those missed.
 *
 * The sound card is the one thing judged against what was: a box plays out of a sound card on
 * USB and out of nothing else, and a box that had one and has none is a station nobody hears.
 * A box that never told of a card has lost none, so a machine set up without one (to run
 * beside the system it will replace) is no alert.
 */

export interface HealthLimits {
  /** A reading this far from now, either way, says nothing about now. */
  staleAfterMs: number;
  /** Warning: less than this share of the audio's disk is free. */
  diskWarnBelowShare: number;
  /**
   * Error: fewer bytes than this are free. A box keeps two gigabytes free and fetches no more
   * audio when it gets there, so this is the last moment before days stop arriving whole.
   * This and the share are for a box that does not tell how many days fit.
   */
  diskErrorBelowBytes: number;
  /**
   * A box that tells how many whole days its disk has room for keeps the nearest days and
   * fills the disk on purpose, so its free room is judged by those days: fewer than this is a
   * warning (a line that is down overnight ends in the emergency list), none at all an error.
   */
  daysWarnBelow: number;
  /** Error on such a box: it keeps two gigabytes free, so something else is filling the disk. */
  diskLostBelowBytes: number;
  /** Less than this share of memory is still to be had: a warning, an error. */
  memoryWarnBelowShare: number;
  memoryErrorBelowShare: number;
  /** The hottest sensor, in degrees Celsius: a warning, an error (a processor slows itself down near 100). */
  hotWarnC: number;
  hotErrorC: number;
  /** A machine that started less than this ago "restarted". */
  restartedForMs: number;
  /** The box's clock against the cloud's: a warning, an error. Radio is told by the clock. */
  clockWarnMs: number;
  clockErrorMs: number;
  /**
   * A value must stay on the good side this long before its alert is over, so a temperature
   * that hovers at the limit is one alert.
   */
  settleMs: number;
}

const GIB = 1024 ** 3;

export const DEFAULT_HEALTH_LIMITS: HealthLimits = {
  staleAfterMs: 15 * 60_000,
  diskWarnBelowShare: 0.1,
  diskErrorBelowBytes: 4 * GIB,
  daysWarnBelow: 2,
  diskLostBelowBytes: GIB,
  memoryWarnBelowShare: 0.1,
  memoryErrorBelowShare: 0.04,
  hotWarnC: 85,
  hotErrorC: 95,
  restartedForMs: 15 * 60_000,
  clockWarnMs: 5000,
  clockErrorMs: 60_000,
  settleMs: 10 * 60_000,
};

/** The kinds of trouble this check looks for. */
export const HEALTH_CODES = [
  "box_disk_low",
  "box_memory_low",
  "box_hot",
  "box_restarted",
  "box_clock_off",
  "box_sound_card_gone",
] as const satisfies readonly Finding["code"][];
export type HealthCode = (typeof HEALTH_CODES)[number];

export interface BoxReading {
  /** A `BoxMetric` of the contract; others are passed over. */
  metric: string;
  value: number;
  /** When it was measured, by the box's clock. */
  at: number;
}

export interface BoxHealth {
  id: string;
  name: string;
  role: "on_air" | "standby";
  /** When it enrolled; null for a box that is only a code so far. */
  enrolledAt: number | null;
  revokedAt: number | null;
  /** The newest reading of each metric of the box itself. */
  readings: readonly BoxReading[];
  /** The box's clock against the cloud's, as last measured: ahead when positive. */
  clock: { offsetMs: number; checkedAt: number } | null;
  /** The last time it told of a sound card on USB; null when it never has since it enrolled. */
  soundCardSeenAt: number | null;
}

/** Listeners hear the box on air; trouble at a standby box wants a look, no more. */
const forRole = (role: BoxHealth["role"], severity: Severity): Severity => (role === "on_air" ? severity : "warning");

/** When a machine started, to the minute: the reading's moment less how long it had been up. */
export function upSince(uptime: Pick<BoxReading, "value" | "at">): number {
  return Math.floor((uptime.at - uptime.value * 1000) / 60_000) * 60_000;
}

/**
 * What a box's own readings say. One finding per kind of trouble for a box that is watched
 * (enrolled, access not taken away), none for any other. Each is `unknown` when its readings
 * are missing or say nothing about now.
 */
export function healthFindings(box: BoxHealth, now: number, limits: HealthLimits = DEFAULT_HEALTH_LIMITS): Finding[] {
  if (box.enrolledAt === null || box.revokedAt !== null) return [];
  const subject: Subject = { kind: "box", id: box.id, name: box.name };
  const fresh = (metric: string): BoxReading | null => {
    const reading = box.readings.find((one) => one.metric === metric);
    if (reading === undefined || !Number.isFinite(reading.value)) return null;
    return Math.abs(now - reading.at) <= limits.staleAfterMs ? reading : null;
  };
  const say = (code: HealthCode, level: Level, detail: Problem["detail"] | null, since: number | null): Finding =>
    (level === "warning" || level === "error") && detail !== null
      ? { subject, code, level: forRole(box.role, level), since, detail }
      : { subject, code, level: level === "unknown" ? "unknown" : "ok" };
  const findings: Finding[] = [];

  const [free, total] = [fresh("disk_free_bytes"), fresh("disk_total_bytes")];
  if (free === null || total === null || total.value <= 0) {
    findings.push(say("box_disk_low", "unknown", null, null));
  } else {
    const room = { code: "box_disk_low" as const, freeBytes: free.value, totalBytes: total.value };
    const days = fresh("audio_days_fit");
    if (days !== null && days.value < limits.daysWarnBelow) {
      findings.push(say("box_disk_low", days.value < 1 ? "error" : "warning", { ...room, daysFit: days.value }, null));
    } else {
      const errorBelow = days === null ? limits.diskErrorBelowBytes : limits.diskLostBelowBytes;
      const warnBelow = days === null ? total.value * limits.diskWarnBelowShare : 0;
      const level = free.value < errorBelow ? "error" : free.value < warnBelow ? "warning" : "ok";
      findings.push(say("box_disk_low", level, room, null));
    }
  }

  const [available, memory] = [fresh("memory_available_bytes"), fresh("memory_total_bytes")];
  if (available === null || memory === null || memory.value <= 0) {
    findings.push(say("box_memory_low", "unknown", null, null));
  } else {
    const share = available.value / memory.value;
    const level =
      share < limits.memoryErrorBelowShare ? "error" : share < limits.memoryWarnBelowShare ? "warning" : "ok";
    findings.push(
      say(
        "box_memory_low",
        level,
        { code: "box_memory_low", availableBytes: available.value, totalBytes: memory.value },
        null,
      ),
    );
  }

  const heat = fresh("temperature_c");
  if (heat === null) {
    findings.push(say("box_hot", "unknown", null, null));
  } else {
    const level = heat.value >= limits.hotErrorC ? "error" : heat.value >= limits.hotWarnC ? "warning" : "ok";
    findings.push(say("box_hot", level, { code: "box_hot", celsius: Math.round(heat.value) }, null));
  }

  const uptime = fresh("uptime_s");
  if (uptime === null || uptime.value < 0) {
    findings.push(say("box_restarted", "unknown", null, null));
  } else {
    const started = upSince(uptime);
    // A restart is never worse than a warning: the box plays again, and someone should know why it stopped.
    const level = now - started < limits.restartedForMs ? "warning" : "ok";
    findings.push(say("box_restarted", level, { code: "box_restarted", upSince: Math.max(0, started) }, started));
  }

  if (box.clock === null || Math.abs(now - box.clock.checkedAt) > limits.staleAfterMs) {
    findings.push(say("box_clock_off", "unknown", null, null));
  } else {
    const off = Math.abs(box.clock.offsetMs);
    const level = off >= limits.clockErrorMs ? "error" : off >= limits.clockWarnMs ? "warning" : "ok";
    // To the second: the measurement is no finer than the line is fast.
    const offsetMs = Math.round(box.clock.offsetMs / 1000) * 1000;
    findings.push(say("box_clock_off", level, { code: "box_clock_off", offsetMs }, null));
  }

  const cards = fresh("usb_sound_cards");
  if (cards === null || cards.value < 0) {
    findings.push(say("box_sound_card_gone", "unknown", null, null));
  } else if (cards.value >= 1 || box.soundCardSeenAt === null) {
    // A card, or a box that never had one: nothing went.
    findings.push(say("box_sound_card_gone", "ok", null, null));
  } else {
    const lastHadAt = box.soundCardSeenAt;
    findings.push(
      say("box_sound_card_gone", "error", { code: "box_sound_card_gone", role: box.role, lastHadAt }, lastHadAt),
    );
  }
  return findings;
}
