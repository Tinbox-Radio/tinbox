import { z } from "zod";

/**
 * Monitoring in words: a *check* looks at one thing a station depends on (a box, a feed) and
 * says how it stands: a *finding*. Findings become *alerts*: one alert per thing and kind of
 * trouble, open from the moment it goes wrong until it is right again. People are told when an
 * alert opens, gets worse and is over.
 *
 * Everything here is pure: instants are milliseconds since 1970 and "now" is an input.
 */

/**
 * How bad it is. A `warning` wants a look today (a bulletin is late, a source cannot be read);
 * an `error` is what listeners hear, or will hear soon.
 */
export const SEVERITIES = ["warning", "error"] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * How a check found its subject. `unknown`: the check cannot tell right now, so whatever was
 * said before stands: nothing opens and nothing is called over.
 */
export type Level = "ok" | Severity | "unknown";

/** What an alert is about. Devices come with their own checks. */
export const SUBJECT_KINDS = ["box", "feed", "stream", "device"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

export interface Subject {
  kind: SubjectKind;
  id: string;
  /** Its name for people, as it is now. */
  name: string;
}

/** What a device does at the station; it picks the word people read ("Transmitter", "UPS"). */
export const DEVICE_KINDS = ["encoder", "processor", "transmitter", "receiver", "ups", "link", "other"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

const Instant = z.int().min(0);

/**
 * Why a stream could not be listened to. `not_allowed`: its address is not on the public
 * internet. `unreachable`: no connection. `timeout`: too slow. `not_found`: the server has no
 * stream there, which is what most say while no encoder is sending. `refused`: any other "no"
 * from the server. `no_sound`: it answers and then sends nothing. `not_a_stream`: a web page or
 * a kind of stream Tinbox cannot listen to. `bad_response`: an answer that makes no sense.
 */
export const STREAM_DOWN_REASONS = [
  "not_allowed",
  "unreachable",
  "timeout",
  "not_found",
  "refused",
  "no_sound",
  "not_a_stream",
  "bad_response",
] as const;
export type StreamDownReason = (typeof STREAM_DOWN_REASONS)[number];

/**
 * The facts behind an alert, by kind of trouble. They are kept with the alert and made into
 * words when someone reads it (`describe`), so the wording can change without touching what is
 * stored.
 *
 * - `box_silent`: the cloud has not heard from a box for too long.
 * - `bulletin_late`: a feed's next airing has no bulletin that is good to air, and its deadline
 *   has passed.
 * - `source_failing`: Tinbox cannot read where a feed's bulletin comes from.
 * - `stream_off`: a public stream cannot be listened to (`down`), or plays without sound (`silent`).
 * - `box_disk_low`, `box_memory_low`, `box_hot`, `box_restarted`, `box_clock_off`,
 *   `box_sound_card_gone`: what a box measures about itself says it needs a look
 *   (`healthFindings`).
 * - `device_silent`: a device at the station does not answer the box.
 * - `device_reading`: a number or a state a device reports is past what its driver calls right
 *   (`deviceFindings`). One alert per device and reading: the alert's `aspect` is the reading.
 */
export const AlertDetail = z.discriminatedUnion("code", [
  z.strictObject({
    code: z.literal("box_silent"),
    role: z.enum(["on_air", "standby"]),
    /** When the box last asked for anything; null when it never has since it enrolled. */
    lastSeenAt: Instant.nullable(),
  }),
  z.strictObject({
    code: z.literal("bulletin_late"),
    airsAt: Instant,
    deadline: Instant,
    /** What the slot plays if nothing arrives. */
    plays: z.enum(["bulletin", "stale_bulletin", "item", "nothing"]),
  }),
  z.strictObject({
    code: z.literal("source_failing"),
    /** How many looks at the source failed in a row. */
    failures: z.int().min(1),
    /** Why, in words written for people; never a raw error. */
    error: z.string().max(500).nullable(),
  }),
  z.strictObject({
    code: z.literal("stream_off"),
    state: z.enum(["down", "silent"]),
    /** Why it could not be listened to; null when it is silent. */
    reason: z.enum(STREAM_DOWN_REASONS).nullable(),
    /** The loudest channel's level while silent, in dBFS; null for no signal at all, and when down. */
    levelDbfs: z.number().nullable(),
  }),
  z.strictObject({
    code: z.literal("box_disk_low"),
    /** Of the disk the box keeps its audio on. */
    freeBytes: z.number().min(0),
    totalBytes: z.number().min(0),
    /** So few whole days fit on it, when that is what is wrong. */
    daysFit: z.number().min(0).optional(),
  }),
  z.strictObject({
    code: z.literal("box_memory_low"),
    /** What programs can still get without swapping. */
    availableBytes: z.number().min(0),
    totalBytes: z.number().min(0),
  }),
  z.strictObject({
    code: z.literal("box_hot"),
    /** The hottest of the box's sensors, in whole degrees. */
    celsius: z.number(),
  }),
  z.strictObject({
    code: z.literal("box_restarted"),
    /** When the machine started, to the minute. */
    upSince: Instant,
  }),
  z.strictObject({
    code: z.literal("box_clock_off"),
    /** The box's clock against the cloud's, to the second: ahead when positive. */
    offsetMs: z.number(),
  }),
  z.strictObject({
    code: z.literal("box_sound_card_gone"),
    role: z.enum(["on_air", "standby"]),
    /** The last time the box told of a sound card on USB. */
    lastHadAt: Instant,
  }),
  z.strictObject({
    code: z.literal("device_silent"),
    kind: z.enum(DEVICE_KINDS),
  }),
  z.strictObject({
    code: z.literal("device_reading"),
    kind: z.enum(DEVICE_KINDS),
    /** What was read, as its driver calls it inside a sentence: "reflected power". */
    label: z.string().min(1).max(60),
    value: z.number(),
    unit: z.string().max(12),
    /** Digits after the point when the value is shown. */
    decimals: z.int().min(0).max(3),
    /** What the value means, for a reading that is a state ("on battery"); null for a number. */
    state: z.string().min(1).max(60).nullable(),
  }),
]);
export type AlertDetail = z.infer<typeof AlertDetail>;
export type AlertCode = AlertDetail["code"];

export const ALERT_CODES = [
  "box_silent",
  "bulletin_late",
  "source_failing",
  "stream_off",
  "box_disk_low",
  "box_memory_low",
  "box_hot",
  "box_restarted",
  "box_clock_off",
  "box_sound_card_gone",
  "device_silent",
  "device_reading",
] as const satisfies readonly AlertCode[];

/**
 * What one check says about one subject, now. `aspect` tells apart several findings of one
 * code about one subject (the readings of a device); most checks have one and leave it out.
 */
export type Finding =
  | { subject: Subject; code: AlertCode; aspect?: string; level: "ok" | "unknown" }
  | {
      subject: Subject;
      code: AlertCode;
      aspect?: string;
      level: Severity;
      /** When the trouble began, as far as the check knows. */
      since: number | null;
      detail: AlertDetail;
    };

/** A finding that says something is wrong. */
export type Problem = Extract<Finding, { level: Severity }>;

/** An alert that is open, as `reconcile` needs to know it. */
export interface OpenAlert {
  id: string;
  code: string;
  subjectId: string;
  /** Which of the subject's findings of this code it is about; empty when there is only one. */
  aspect: string;
  subjectName: string;
  severity: Severity;
  since: number | null;
  /** The stored facts, as they were read: compared, never trusted. */
  detail: unknown;
  /** Since when every look found it right again; null while it is wrong. */
  recoveringSince: number | null;
}

/** Why an alert is over. `gone`: what it was about is no longer watched (a box taken away, a feed archived). */
export type Resolution = "recovered" | "gone";

/**
 * What to do to the stored alerts. `open`, `worse` and a `resolve` that is `recovered` are worth
 * telling people; the others only keep the record right.
 */
export type Change =
  | { kind: "open"; finding: Problem }
  | { kind: "worse"; alertId: string; finding: Problem }
  /** The same trouble with other facts, or trouble again while it was settling. */
  | { kind: "refresh"; alertId: string; finding: Problem }
  /** Found right for the first time: the wait starts before it is called over. */
  | { kind: "recovering"; alertId: string; since: number }
  | { kind: "resolve"; alertId: string; resolution: Resolution };

export const isWorse = (a: Severity, b: Severity): boolean => SEVERITIES.indexOf(a) > SEVERITIES.indexOf(b);
