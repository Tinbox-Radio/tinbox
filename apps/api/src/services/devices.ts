import { secretContext, SecretError, type SecretBox } from "@tinbox/bulletins/ingest";
import { ANSWERS_METRIC, type DevicePlan } from "@tinbox/contract";
import { newId, nameKey, type Tx } from "@tinbox/db";
import { device, readingNow } from "@tinbox/db/schema";
import {
  DEFAULT_DEVICE_LIMITS,
  judge,
  planOf,
  shown,
  type BoxReading,
  type DeviceKind,
  type Driver,
  type Level,
} from "@tinbox/monitoring";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import { writeAudit } from "../audit.ts";
import type { Drivers } from "../drivers.ts";
import type { DeviceChangeBody, NewDeviceBody } from "../schemas-devices.ts";

/**
 * A station's devices: the encoder, processor, transmitter or UPS that its box reads over the
 * station's own network. People add them here and pick the driver for the model; the box on air
 * gets what to read in its manifest (`devicePlans`), and what it reads comes back as readings
 * with the device's id as their source. The watch makes alerts of those.
 */

type DeviceRow = typeof device.$inferSelect;

/** A box asks no more devices than this: the manifest holds fifty, and a mast site has a handful. */
export const MOST_DEVICES = 20;

export interface DeviceReadingView {
  metric: string;
  /** What it is, in the driver's words. */
  label: string;
  unit: string;
  /** The number as read; null when the box has not told it lately. */
  value: number | null;
  /** The value for people: "47.5 W", or what a state means ("battery"). */
  text: string | null;
  /** What the driver makes of it; `unknown` when nothing was told lately or the value has no meaning. */
  level: Level;
  at: string | null;
}

/** A device as people see it. Never its community. */
export interface DeviceView {
  id: string;
  name: string;
  driver: string;
  /** The model in the driver's words; null when Tinbox no longer has this driver. */
  model: string | null;
  kind: DeviceKind;
  host: string;
  port: number;
  snmpVersion: "v1" | "v2c";
  pollEveryS: number;
  archived: boolean;
  /**
   * Does it answer the box? `unknown`: the box has not said lately (it is new, the box is off or
   * cut off, or this station has no box on air).
   */
  state: "answers" | "silent" | "unknown";
  /** When the box last said whether it answers, however long ago that is. */
  toldAt: string | null;
  readings: DeviceReadingView[];
  createdAt: string;
}

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

export function deviceView(
  row: DeviceRow,
  driver: Driver | null,
  readings: readonly BoxReading[],
  now: Date,
): DeviceView {
  const fresh = (metric: string): BoxReading | null => {
    const reading = readings.find((one) => one.metric === metric);
    if (reading === undefined || row.archivedAt !== null) return null;
    return Math.abs(now.getTime() - reading.at) <= DEFAULT_DEVICE_LIMITS.staleAfterMs ? reading : null;
  };
  const answers = fresh(ANSWERS_METRIC);
  const state = answers === null ? "unknown" : answers.value === 0 ? "silent" : "answers";
  // However long ago: "last told three hours ago" is what explains an unknown state.
  const lastTold = readings.find((one) => one.metric === ANSWERS_METRIC);
  return {
    id: row.id,
    name: row.name,
    driver: row.driver,
    model: driver?.name ?? null,
    kind: driver?.kind ?? "other",
    host: row.host,
    port: row.port,
    snmpVersion: row.snmpVersion,
    pollEveryS: row.pollEveryS,
    archived: row.archivedAt !== null,
    state,
    toldAt: iso(lastTold?.at ?? null),
    readings: (driver?.readings ?? []).map((reading) => {
      // What a device said before it went quiet is not how it is now.
      const told = state === "answers" ? fresh(reading.metric) : null;
      const judged = told === null ? null : judge(reading, told.value);
      return {
        metric: reading.metric,
        label: reading.label,
        unit: reading.unit,
        value: told?.value ?? null,
        text: told === null ? null : (judged?.state ?? shown(told.value, reading.unit, reading.decimals)),
        level: judged?.level ?? "unknown",
        at: iso(told?.at ?? null),
      };
    }),
    createdAt: row.createdAt.toISOString(),
  };
}

const ofStation = (orgId: string, stationId: string) => and(eq(device.orgId, orgId), eq(device.stationId, stationId));

/**
 * What the box last read from these devices: of each device and metric the newest reading,
 * whichever box told it (the box on air reads the devices, and which box that is can change).
 */
export async function deviceReadings(
  tx: Tx,
  orgId: string,
  deviceIds: readonly string[],
): Promise<Map<string, BoxReading[]>> {
  const found = new Map<string, BoxReading[]>();
  if (deviceIds.length === 0) return found;
  const rows = await tx
    .select({ source: readingNow.source, metric: readingNow.metric, value: readingNow.value, at: readingNow.at })
    .from(readingNow)
    .where(and(eq(readingNow.orgId, orgId), inArray(readingNow.source, [...deviceIds])));
  for (const row of rows) {
    const reading = { metric: row.metric, value: row.value, at: row.at.getTime() };
    const held = found.get(row.source) ?? [];
    const index = held.findIndex((one) => one.metric === row.metric);
    if (index === -1) held.push(reading);
    else if (reading.at > (held[index]?.at ?? 0)) held[index] = reading;
    found.set(row.source, held);
  }
  return found;
}

/** The station's devices that are read, in the order they were added. */
export async function listDevices(
  tx: Tx,
  orgId: string,
  stationId: string,
  drivers: Drivers,
  now: Date,
): Promise<DeviceView[]> {
  const rows = await tx
    .select()
    .from(device)
    .where(and(ofStation(orgId, stationId), isNull(device.archivedAt)))
    .orderBy(asc(device.createdAt), asc(device.id));
  const readings = await deviceReadings(
    tx,
    orgId,
    rows.map((row) => row.id),
  );
  return rows.map((row) => deviceView(row, drivers.get(row.driver) ?? null, readings.get(row.id) ?? [], now));
}

async function liveDevices(tx: Tx, orgId: string, stationId: string): Promise<number> {
  const [found] = await tx
    .select({ n: count() })
    .from(device)
    .where(and(ofStation(orgId, stationId), isNull(device.archivedAt)));
  return found?.n ?? 0;
}

interface Actor {
  userId: string;
}

/** What the audit trail keeps of a device: everything but its community. */
const auditView = (row: DeviceRow) => ({
  name: row.name,
  driver: row.driver,
  host: row.host,
  port: row.port,
  snmpVersion: row.snmpVersion,
  pollEveryS: row.pollEveryS,
  archived: row.archivedAt !== null,
});

export type DeviceChange =
  | { outcome: "done"; view: DeviceView }
  | { outcome: "not_found" }
  | { outcome: "too_many" }
  | { outcome: "no_driver" };

export interface DeviceDeps {
  secrets: SecretBox;
  drivers: Drivers;
}

export async function createDevice(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  body: NewDeviceBody,
  deps: DeviceDeps,
  now: Date,
): Promise<DeviceChange> {
  const driver = deps.drivers.get(body.driver);
  if (driver === undefined) return { outcome: "no_driver" };
  if ((await liveDevices(tx, orgId, stationId)) >= MOST_DEVICES) return { outcome: "too_many" };
  const id = newId("device");
  const [row] = await tx
    .insert(device)
    .values({
      id,
      orgId,
      stationId,
      name: body.name,
      nameKey: nameKey(body.name),
      driver: body.driver,
      host: body.host,
      port: body.port,
      snmpVersion: body.snmpVersion,
      communitySealed: await deps.secrets.seal(body.community, secretContext(orgId, id)),
      pollEveryS: body.pollEveryS,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("the new device was not written");
  await writeAudit(tx, {
    orgId,
    stationId,
    actor: { kind: "user", id: actor.userId },
    action: "device.create",
    entityType: "device",
    entityId: id,
    after: auditView(row),
  });
  return { outcome: "done", view: deviceView(row, driver, [], now) };
}

export async function updateDevice(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  deviceId: string,
  change: DeviceChangeBody,
  deps: DeviceDeps,
  now: Date,
): Promise<DeviceChange> {
  const [before] = await tx
    .select()
    .from(device)
    .where(and(ofStation(orgId, stationId), eq(device.id, deviceId)))
    .for("update");
  if (!before) return { outcome: "not_found" };
  const driverId = change.driver ?? before.driver;
  if (change.driver !== undefined && !deps.drivers.has(change.driver)) return { outcome: "no_driver" };
  const comesBack = change.archived === false && before.archivedAt !== null;
  if (comesBack && (await liveDevices(tx, orgId, stationId)) >= MOST_DEVICES) return { outcome: "too_many" };
  const archivedAt =
    change.archived === undefined ? before.archivedAt : change.archived ? (before.archivedAt ?? now) : null;
  const [after] = await tx
    .update(device)
    .set({
      ...(change.name !== undefined && { name: change.name, nameKey: nameKey(change.name) }),
      ...(change.host !== undefined && { host: change.host }),
      ...(change.port !== undefined && { port: change.port }),
      ...(change.snmpVersion !== undefined && { snmpVersion: change.snmpVersion }),
      ...(change.pollEveryS !== undefined && { pollEveryS: change.pollEveryS }),
      ...(change.community !== undefined && {
        communitySealed: await deps.secrets.seal(change.community, secretContext(orgId, deviceId)),
      }),
      driver: driverId,
      archivedAt,
      updatedAt: now,
    })
    .where(and(ofStation(orgId, stationId), eq(device.id, deviceId)))
    .returning();
  if (!after) return { outcome: "not_found" };
  // What was read belongs to the device it was read from, in the words of the driver it was
  // read with: at another address, as another model, or back from the archive, nothing is known.
  const another = after.host !== before.host || after.port !== before.port || after.driver !== before.driver;
  let readings: Map<string, BoxReading[]>;
  if (another || comesBack || after.archivedAt !== null) {
    await tx.delete(readingNow).where(and(eq(readingNow.orgId, orgId), eq(readingNow.source, deviceId)));
    readings = new Map();
  } else {
    readings = await deviceReadings(tx, orgId, [deviceId]);
  }
  await writeAudit(tx, {
    orgId,
    stationId,
    actor: { kind: "user", id: actor.userId },
    action: after.archivedAt !== null && before.archivedAt === null ? "device.archive" : "device.update",
    entityType: "device",
    entityId: deviceId,
    before: auditView(before),
    // That it changed is on record; what it was and is, is not.
    after: { ...auditView(after), ...(change.community !== undefined && { communityChanged: true }) },
  });
  return {
    outcome: "done",
    view: deviceView(after, deps.drivers.get(after.driver) ?? null, readings.get(deviceId) ?? [], now),
  };
}

/**
 * What the station's box should read: every live device whose driver Tinbox has, with its
 * community in the clear. This is the one place a community leaves the cloud, and it goes to the
 * station's own box only. A device whose community no longer opens (the service's key changed)
 * is left out until someone enters it again; it then shows as not heard from.
 */
export async function devicePlans(tx: Tx, orgId: string, stationId: string, deps: DeviceDeps): Promise<DevicePlan[]> {
  const rows = await tx
    .select()
    .from(device)
    .where(and(ofStation(orgId, stationId), isNull(device.archivedAt)))
    .orderBy(asc(device.id));
  const plans: DevicePlan[] = [];
  for (const row of rows) {
    const driver = deps.drivers.get(row.driver);
    if (driver === undefined) continue;
    try {
      // One after the other: a station has a handful.
      // oxlint-disable-next-line no-await-in-loop
      const community = await deps.secrets.open(row.communitySealed, secretContext(orgId, row.id));
      plans.push(
        planOf(
          {
            id: row.id,
            host: row.host,
            port: row.port,
            snmpVersion: row.snmpVersion,
            community,
            everyS: row.pollEveryS,
          },
          driver,
        ),
      );
    } catch (error) {
      if (!(error instanceof SecretError)) throw error;
    }
  }
  return plans;
}

/** The metrics a box may tell about each live device of a station: its driver's, and whether it answers. */
export async function deviceMetrics(
  tx: Tx,
  orgId: string,
  stationId: string,
  drivers: Drivers,
): Promise<Map<string, ReadonlySet<string>>> {
  const rows = await tx
    .select({ id: device.id, driver: device.driver })
    .from(device)
    .where(and(ofStation(orgId, stationId), isNull(device.archivedAt)));
  return new Map(
    rows.map((row) => [
      row.id,
      new Set([ANSWERS_METRIC, ...(drivers.get(row.driver)?.readings ?? []).map((reading) => reading.metric)]),
    ]),
  );
}
