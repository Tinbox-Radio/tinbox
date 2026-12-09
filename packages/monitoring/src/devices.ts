import { ANSWERS_METRIC, Metric, Oid, type DevicePlan } from "@tinbox/contract";
import { z } from "zod";
import type { BoxReading } from "./health.ts";
import { DEVICE_KINDS, type DeviceKind, type Finding, type Level, type Subject } from "./model.ts";

/**
 * Devices at the station (an encoder, a processor, a transmitter, a UPS) that the box reads over
 * SNMP. A *driver* says, for one model of device, which numbers there are to read and what they
 * mean: it is a file (`drivers/<id>.yaml`), so a new model is a new file and no new code, on the
 * box or here. The cloud holds the drivers and sends the box only what to read (`planOf`); the
 * box sends numbers back and never judges them (`deviceFindings` does).
 */

const Label = z.string().trim().min(1).max(60);

/** Where a number stops being right. `above: 5` is wrong from anything more than 5. */
const Limit = z
  .strictObject({ above: z.number().optional(), below: z.number().optional() })
  .refine((limit) => limit.above !== undefined || limit.below !== undefined, {
    message: "Say above which or below which value (above, below).",
  });

/** The largest number an SNMP object id can hold. */
const MOST_ARC = 4_294_967_295;

/** What one value of a reading that is a state means, such as 3 = "on battery". */
const State = z.strictObject({
  label: Label,
  level: z.enum(["ok", "warning", "error"]).default("ok"),
});

export const DriverReading = z
  .strictObject({
    metric: Metric.refine((metric) => metric !== ANSWERS_METRIC, {
      message: `"${ANSWERS_METRIC}" is the box's own word for whether a device answers.`,
    }),
    /** What it is, as it reads inside a sentence: "forward power", "battery charge". */
    label: Label,
    /** Every number of it fits 32 bits: SNMP has no larger ones, and a box could not ask for it. */
    oid: Oid.refine((oid) => oid.split(".").every((arc) => Number(arc) <= MOST_ARC), {
      message: "A number in this object id is larger than SNMP allows (4294967295 at most).",
    }),
    /** After the number: "W", "%", "°C". Empty for a state or a count. */
    unit: z.string().trim().max(12).default(""),
    /** The reading is the device's number times `scale`, plus `offset`. */
    scale: z
      .number()
      .refine((scale) => scale !== 0, { message: "A scale of 0 makes every reading 0." })
      .default(1),
    offset: z.number().default(0),
    /** How far it must move before the box sends it ahead of its turn. Without it: every change. */
    step: z.number().min(0).default(0),
    /** Digits after the point when it is shown. */
    decimals: z.int().min(0).max(3).default(0),
    warning: Limit.optional(),
    error: Limit.optional(),
    /** For a reading that is one of a few states: what each value means. */
    states: z.record(z.string().regex(/^-?(0|[1-9]\d{0,8})$/), State).optional(),
  })
  .refine((reading) => reading.states === undefined || (reading.warning === undefined && reading.error === undefined), {
    message: "A reading is a number with limits or a state with meanings, not both.",
  })
  .refine((reading) => reading.states === undefined || Object.keys(reading.states).length > 0, {
    message: "A state needs at least one value with a meaning.",
  });
export type DriverReading = z.infer<typeof DriverReading>;

/** The names of two things that are the same, or null when all differ. */
const twice = (names: readonly string[]): string | null =>
  names.find((name, index) => names.indexOf(name) !== index) ?? null;

export const Driver = z
  .strictObject({
    /** The file's name without `.yaml`. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
    /** The model, as people know it: "DEVA DB91-TX". */
    name: z.string().trim().min(1).max(80),
    kind: z.enum(DEVICE_KINDS),
    /** What must be switched on at the device before it can be read, for whoever adds one. */
    setup: z.string().trim().max(500).default(""),
    readings: z.array(DriverReading).min(1).max(100),
  })
  .superRefine((driver, ctx) => {
    const metric = twice(driver.readings.map((reading) => reading.metric));
    if (metric !== null) ctx.addIssue({ code: "custom", message: `Two readings are called "${metric}".` });
    const oid = twice(driver.readings.map((reading) => reading.oid));
    if (oid !== null) ctx.addIssue({ code: "custom", message: `Two readings read ${oid}.` });
  });
export type Driver = z.infer<typeof Driver>;

/** A driver file's content, or what is wrong with it in words (one line a problem). */
export function parseDriver(
  input: unknown,
  fileId: string,
): { ok: true; driver: Driver } | { ok: false; problems: string[] } {
  const parsed = Driver.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "driver"}: ${issue.message}`),
    };
  }
  if (parsed.data.id !== fileId) {
    return { ok: false, problems: [`id: the file is called "${fileId}", the driver says "${parsed.data.id}".`] };
  }
  return { ok: true, driver: parsed.data };
}

/** How the box asks one device, as its settings say. */
export interface DeviceAccess {
  id: string;
  host: string;
  port: number;
  snmpVersion: "v1" | "v2c";
  community: string;
  everyS: number;
}

/** What the box is told to read from a device: the driver's numbers, without what they mean. */
export function planOf(device: DeviceAccess, driver: Driver): DevicePlan {
  return {
    deviceId: device.id,
    host: device.host,
    port: device.port,
    snmp: { version: device.snmpVersion, community: device.community },
    everyS: device.everyS,
    readings: driver.readings.map((reading) => ({
      metric: reading.metric,
      oid: reading.oid,
      scale: reading.scale,
      offset: reading.offset,
      step: reading.step,
    })),
  };
}

/** Does anything a reading can say call for an alert? A reading without limits is only shown. */
export const isJudged = (reading: DriverReading): boolean =>
  reading.warning !== undefined ||
  reading.error !== undefined ||
  Object.values(reading.states ?? {}).some((state) => state.level !== "ok");

const past = (limit: z.infer<typeof Limit> | undefined, value: number): boolean =>
  limit !== undefined &&
  ((limit.above !== undefined && value > limit.above) || (limit.below !== undefined && value < limit.below));

/**
 * What a value of a reading means. `state` is the meaning of a state's value in words; a value
 * the driver has no meaning for cannot be judged (`unknown`), it is not taken for good or bad.
 */
export function judge(reading: DriverReading, value: number): { level: Level; state: string | null } {
  if (reading.states !== undefined) {
    const state = Number.isInteger(value) ? reading.states[String(value)] : undefined;
    return state === undefined ? { level: "unknown", state: null } : { level: state.level, state: state.label };
  }
  if (past(reading.error, value)) return { level: "error", state: null };
  return { level: past(reading.warning, value) ? "warning" : "ok", state: null };
}

export interface DeviceLimits {
  /** A reading this far from now, either way, says nothing about now. */
  staleAfterMs: number;
  /** A device must answer, and a value must stay right, this long before its alert is over. */
  settleMs: number;
}

/** The box sends every reading at least every five minutes, so "old" is three of those missed. */
export const DEFAULT_DEVICE_LIMITS: DeviceLimits = { staleAfterMs: 15 * 60_000, settleMs: 5 * 60_000 };

export const DEVICE_CODES = ["device_silent", "device_reading"] as const satisfies readonly Finding["code"][];

export interface WatchedDevice {
  id: string;
  name: string;
  archivedAt: number | null;
  /** The newest reading of each metric with this device as its source. */
  readings: readonly BoxReading[];
}

/**
 * What a device's readings say. For a device that is watched (not archived): one finding about
 * whether it answers the box, and one per reading the driver has limits or bad states for,
 * each under the reading's own name (`aspect`), so each is an alert of its own.
 *
 * Nothing can be said (`unknown`) when the box has not told lately whether the device answers,
 * and about its values while it does not answer. A device whose driver is gone (`null`) is only
 * watched for answering.
 *
 * A device that does not answer is a warning, whatever it is: the box cannot see it, which is
 * not the same as it not working. What listeners hear is the stream's check to say.
 */
export function deviceFindings(
  device: WatchedDevice,
  driver: Driver | null,
  now: number,
  limits: DeviceLimits = DEFAULT_DEVICE_LIMITS,
): Finding[] {
  if (device.archivedAt !== null) return [];
  const subject: Subject = { kind: "device", id: device.id, name: device.name };
  const kind: DeviceKind = driver?.kind ?? "other";
  const fresh = (metric: string): BoxReading | null => {
    const reading = device.readings.find((one) => one.metric === metric);
    if (reading === undefined || !Number.isFinite(reading.value)) return null;
    return Math.abs(now - reading.at) <= limits.staleAfterMs ? reading : null;
  };
  const answers = fresh(ANSWERS_METRIC);
  const findings: Finding[] = [];
  if (answers === null) {
    findings.push({ subject, code: "device_silent", level: "unknown" });
  } else if (answers.value === 0) {
    findings.push({
      subject,
      code: "device_silent",
      level: "warning",
      since: null,
      detail: { code: "device_silent", kind },
    });
  } else {
    findings.push({ subject, code: "device_silent", level: "ok" });
  }
  for (const reading of driver?.readings ?? []) {
    if (!isJudged(reading)) continue;
    const told = answers !== null && answers.value !== 0 ? fresh(reading.metric) : null;
    const judged = told === null ? null : judge(reading, told.value);
    if (told === null || judged === null || judged.level === "unknown" || judged.level === "ok") {
      findings.push({
        subject,
        code: "device_reading",
        aspect: reading.metric,
        level: judged?.level === "ok" ? "ok" : "unknown",
      });
    } else {
      findings.push({
        subject,
        code: "device_reading",
        aspect: reading.metric,
        level: judged.level,
        since: null,
        detail: {
          code: "device_reading",
          kind,
          label: reading.label,
          value: told.value,
          unit: reading.unit,
          decimals: reading.decimals,
          state: judged.state,
        },
      });
    }
  }
  return findings;
}
