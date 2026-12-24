import { createHash } from "node:crypto";
import {
  BOX_SOURCE,
  BoxMetric,
  type AirPart,
  type AsRunEntry,
  type EnrolReply,
  type EnrolRequest,
  type Manifest,
  type OutboxAck,
  type OutboxBatch,
  type OutboxEntry,
  type ReadingEntry,
  type TokenRequest,
} from "@tinbox/contract";
import { newId, type Db, type Tx } from "@tinbox/db";
import {
  box,
  boxEntry,
  feedEdition,
  item,
  mediaFile,
  play,
  readingNow,
  station,
  type BoxRole,
} from "@tinbox/db/schema";
import { upSince } from "@tinbox/monitoring";
import { stableJson } from "@tinbox/playout";
import { and, asc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "../audit.ts";
import type { Drivers } from "../drivers.ts";
import {
  ENROL_CODE_HOURS,
  hashEnrolCode,
  keyMarkOf,
  newEnrolCode,
  normaliseEnrolCode,
  signedByBox,
  type BoxIdentity,
  type BoxTokens,
} from "../box-auth.ts";
import type { StationContext } from "../principal.ts";
import { deviceMetrics, devicePlans, type DeviceDeps } from "./devices.ts";
import { stationStock } from "./playout.ts";
import { offerFor, type Release } from "./systems.ts";

/**
 * Boxes: the playout machines of a station.
 *
 * A person with `boxes.manage` makes a box and reads its enrolment code once; the box enrols with
 * that code and its own key, signs in with the key, and from then on fetches what it should hold
 * (`manifestOf`) and reports what happened (`takeOutbox`).
 */

type BoxRow = typeof box.$inferSelect;

export type BoxState = "pending" | "enrolled" | "revoked";

/** A box as people see it. The key and the code's hash stay inside. */
export interface BoxView {
  id: string;
  name: string;
  role: BoxRole;
  state: BoxState;
  /** Until when the code that is out enrols this box; null when none is out. */
  codeExpiresAt: string | null;
  enrolledAt: string | null;
  revokedAt: string | null;
  lastSeenAt: string | null;
  agentVersion: string | null;
  /** The system the box started, as it last said; null when it named none. */
  systemVersion: string | null;
  /**
   * The system the box is offered and when it takes it (about a minute off air); null when there
   * is none for it. `asked` says whether a person chose that moment.
   */
  newSystem: { version: string; installAt: string; asked: boolean } | null;
  /**
   * Where the box is with a new system, as it last said (`system_step`); null when nothing is
   * under way, or it never said.
   */
  systemUpdate: SystemUpdateView | null;
  /** What the box last measured about itself; null when it has told nothing yet. */
  health: BoxHealthView | null;
  /** How far the box's clock is ahead of Tinbox's (behind when negative), and when that was measured. */
  clock: { offsetMs: number; checkedAt: string } | null;
  createdAt: string;
}

/**
 * The newest of each thing a box measures about itself. Each was true at its own moment, which
 * is at most a few minutes before `at`, the newest of them; a box that stopped telling keeps
 * its last numbers here, so read `at` before believing them.
 */
export interface BoxHealthView {
  at: string;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  memoryTotalBytes: number | null;
  temperatureC: number | null;
  load1m: number | null;
  /** Since when the machine runs, to the minute. */
  upSince: string | null;
  /** How many sound cards on USB it has: the only kind a box plays out of. */
  usbSoundCards: number | null;
  /** How many files it is to hold for what it plays, and how many of those it is still to fetch. */
  audioFilesWanted: number | null;
  audioFilesMissing: number | null;
  /** How many whole days its disk has room for, today first. */
  audioDaysFit: number | null;
}

/** The steps of `system_step`, by their number (the contract's `BoxMetric`). */
export const SYSTEM_STEPS = ["fetching", "waiting", "installing", "on_trial", "kept", "given_up"] as const;
export type SystemStep = (typeof SYSTEM_STEPS)[number];

/** A step of a new system as the box said it, with the system it is about. */
export interface SystemUpdateView {
  step: SystemStep;
  /**
   * The system it is about: the one offered while it is fetched, waits, is put on or was given
   * up; the one the box runs once it started from it (on trial, kept). Null when not known.
   */
  version: string | null;
  /** How much of the bundle is on the box, and how big it is; null when it did not say. */
  bytesHere: number | null;
  bytes: number | null;
  /** When it said so. */
  at: string;
}

/** A step number the box sent, as a step; none for 0 (nothing under way) or a number not known. */
export function systemStepOf(value: number): SystemStep | null {
  return Number.isInteger(value) && value >= 1 ? (SYSTEM_STEPS[value - 1] ?? null) : null;
}

function systemUpdateOf(readings: readonly OwnReading[], row: BoxRow, systems: Systems): SystemUpdateView | null {
  const find = (metric: BoxMetric): OwnReading | undefined => readings.find((reading) => reading.metric === metric);
  const said = find("system_step");
  if (said === undefined) return null;
  const step = systemStepOf(said.value);
  if (step === null) return null;
  const started = step === "on_trial" || step === "kept";
  return {
    step,
    version: started ? row.systemVersion : (systems.newest?.version ?? null),
    bytesHere: find("system_bytes_here")?.value ?? null,
    bytes: find("system_bytes")?.value ?? null,
    at: said.at.toISOString(),
  };
}

/** A reading of the box itself, as `reading_now` keeps it. */
interface OwnReading {
  boxId: string;
  metric: string;
  value: number;
  at: Date;
}

const iso = (at: Date | null): string | null => (at === null ? null : at.toISOString());

function healthOf(readings: readonly OwnReading[]): BoxHealthView | null {
  let newest: Date | null = null;
  const values = new Map<string, OwnReading>();
  for (const reading of readings) {
    values.set(reading.metric, reading);
    if (newest === null || reading.at > newest) newest = reading.at;
  }
  if (newest === null) return null;
  const value = (metric: BoxMetric): number | null => values.get(metric)?.value ?? null;
  const uptime = values.get("uptime_s" satisfies BoxMetric);
  return {
    at: newest.toISOString(),
    diskFreeBytes: value("disk_free_bytes"),
    diskTotalBytes: value("disk_total_bytes"),
    memoryAvailableBytes: value("memory_available_bytes"),
    memoryTotalBytes: value("memory_total_bytes"),
    temperatureC: value("temperature_c"),
    load1m: value("load_1m"),
    upSince:
      uptime === undefined ? null : new Date(upSince({ value: uptime.value, at: uptime.at.getTime() })).toISOString(),
    usbSoundCards: value("usb_sound_cards"),
    audioFilesWanted: value("audio_files_wanted"),
    audioFilesMissing: value("audio_files_missing"),
    audioDaysFit: value("audio_days_fit"),
  };
}

/**
 * How far a box is in fetching the audio it plays, as it last told it; null when it never
 * told. A day plays only once all its files are on the box, so a new box is silent until then.
 */
export interface BoxAudioView {
  wanted: number;
  missing: number;
  /** When it said so. */
  at: string;
}

export async function boxAudioOf(tx: Tx, orgId: string, boxId: string): Promise<BoxAudioView | null> {
  const rows = await tx
    .select({ metric: readingNow.metric, value: readingNow.value, at: readingNow.at })
    .from(readingNow)
    .where(
      and(
        eq(readingNow.orgId, orgId),
        eq(readingNow.boxId, boxId),
        eq(readingNow.source, BOX_SOURCE),
        inArray(readingNow.metric, ["audio_files_wanted", "audio_files_missing"] satisfies BoxMetric[]),
      ),
    );
  const wanted = rows.find((row) => row.metric === "audio_files_wanted");
  const missing = rows.find((row) => row.metric === "audio_files_missing");
  if (wanted === undefined || missing === undefined) return null;
  return { wanted: wanted.value, missing: missing.value, at: missing.at.toISOString() };
}

/** What the boxes of a station are offered of the systems released for boxes. */
export interface Systems {
  newest: Release | null;
  timeZone: string;
}

function newSystemOf(row: BoxRow, systems: Systems): BoxView["newSystem"] {
  if (row.revokedAt !== null) return null;
  const offer = offerFor(systems.newest, row, systems.timeZone);
  if (offer === null || offer.installAt === null || systems.newest === null) return null;
  const asked = row.updateAskedAt !== null && row.updateAskedAt >= systems.newest.releasedAt;
  return { version: offer.version, installAt: offer.installAt, asked };
}

const stateOf = (row: BoxRow): BoxState => {
  if (row.revokedAt !== null) return "revoked";
  return row.publicKey === null ? "pending" : "enrolled";
};

const viewOf = (row: BoxRow, systems: Systems, now: Date, readings: readonly OwnReading[]): BoxView => ({
  id: row.id,
  name: row.name,
  role: row.role,
  state: stateOf(row),
  codeExpiresAt:
    row.enrolCodeExpiresAt !== null && row.enrolCodeExpiresAt > now ? row.enrolCodeExpiresAt.toISOString() : null,
  enrolledAt: iso(row.enrolledAt),
  revokedAt: iso(row.revokedAt),
  lastSeenAt: iso(row.lastSeenAt),
  agentVersion: row.agentVersion,
  systemVersion: row.systemVersion,
  newSystem: newSystemOf(row, systems),
  systemUpdate: systemUpdateOf(
    readings.filter((reading) => reading.boxId === row.id),
    row,
    systems,
  ),
  health: healthOf(readings.filter((reading) => reading.boxId === row.id)),
  clock:
    row.clockOffsetMs === null || row.clockCheckedAt === null
      ? null
      : { offsetMs: row.clockOffsetMs, checkedAt: row.clockCheckedAt.toISOString() },
  createdAt: row.createdAt.toISOString(),
});

const ofStation = (orgId: string, stationId: string) => and(eq(box.orgId, orgId), eq(box.stationId, stationId));

/** What these boxes last measured about themselves. */
async function ownReadings(tx: Tx, orgId: string, boxIds: readonly string[]): Promise<OwnReading[]> {
  if (boxIds.length === 0) return [];
  return tx
    .select({ boxId: readingNow.boxId, metric: readingNow.metric, value: readingNow.value, at: readingNow.at })
    .from(readingNow)
    .where(and(eq(readingNow.orgId, orgId), inArray(readingNow.boxId, [...boxIds]), eq(readingNow.source, BOX_SOURCE)));
}

/** One box as people see it, with what it last measured. */
const seeBox = async (tx: Tx, row: BoxRow, systems: Systems, now: Date): Promise<BoxView> =>
  viewOf(row, systems, now, await ownReadings(tx, row.orgId, [row.id]));

export async function listBoxes(
  tx: Tx,
  orgId: string,
  stationId: string,
  systems: Systems,
  now: Date,
): Promise<BoxView[]> {
  const rows = await tx.select().from(box).where(ofStation(orgId, stationId)).orderBy(asc(box.createdAt), asc(box.id));
  const readings = await ownReadings(
    tx,
    orgId,
    rows.map((row) => row.id),
  );
  return rows.map((row) => viewOf(row, systems, now, readings));
}

async function findBox(tx: Tx, orgId: string, stationId: string, boxId: string): Promise<BoxRow | null> {
  const [row] = await tx
    .select()
    .from(box)
    .where(and(ofStation(orgId, stationId), eq(box.id, boxId)))
    .for("update");
  return row ?? null;
}

/** The station's box on air, if it has one. */
async function onAirBox(tx: Tx, orgId: string, stationId: string): Promise<BoxRow | null> {
  const [row] = await tx
    .select()
    .from(box)
    .where(and(ofStation(orgId, stationId), eq(box.role, "on_air"), isNull(box.revokedAt)))
    .for("update");
  return row ?? null;
}

interface Actor {
  userId: string;
}

const audit = (
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  action: string,
  boxId: string,
  before: unknown,
  after: unknown,
): Promise<void> =>
  writeAudit(tx, {
    orgId,
    stationId,
    actor: { kind: "user", id: actor.userId },
    action,
    entityType: "box",
    entityId: boxId,
    before,
    after,
  });

/** What the audit trail keeps of a box: never the key or the code. */
const auditView = (row: BoxRow) => ({ name: row.name, role: row.role, state: stateOf(row) });

/** A code for a box: what the person reads, and what is kept of it. */
async function freshCode(now: Date): Promise<{ code: string; hash: string; expiresAt: Date }> {
  const code = newEnrolCode();
  const normalised = normaliseEnrolCode(code);
  if (normalised === null) throw new Error("a new enrolment code must be one");
  return {
    code,
    hash: await hashEnrolCode(normalised),
    expiresAt: new Date(now.getTime() + ENROL_CODE_HOURS * 3_600_000),
  };
}

/** One station has one box on air: another that held the role stands by from now on. */
async function standDown(tx: Tx, orgId: string, stationId: string, actor: Actor, except: string, now: Date) {
  const other = await onAirBox(tx, orgId, stationId);
  if (other === null || other.id === except) return;
  await tx
    .update(box)
    .set({ role: "standby", updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, other.id)));
  await audit(tx, orgId, stationId, actor, "box.update", other.id, auditView(other), {
    ...auditView(other),
    role: "standby",
  });
}

export interface NewBox {
  name: string;
  /** Left out: on air when the station has no box on air yet, otherwise standing by. */
  role?: BoxRole | undefined;
}

/** Makes a box and the code that enrols it. The code is given here, once. */
export async function createBox(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  input: NewBox,
  systems: Systems,
  now: Date,
): Promise<{ box: BoxView; code: string }> {
  const role = input.role ?? ((await onAirBox(tx, orgId, stationId)) === null ? "on_air" : "standby");
  const id = newId("box");
  if (role === "on_air") await standDown(tx, orgId, stationId, actor, id, now);
  const fresh = await freshCode(now);
  const [row] = await tx
    .insert(box)
    .values({
      id,
      orgId,
      stationId,
      name: input.name,
      role,
      enrolCodeHash: fresh.hash,
      enrolCodeExpiresAt: fresh.expiresAt,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.create", id, null, auditView(row));
  return { box: await seeBox(tx, row, systems, now), code: fresh.code };
}

export type BoxChange<T> = { outcome: "done"; value: T } | { outcome: "not_found" } | { outcome: "revoked" };

/**
 * A new code for a box: for one whose code ran out, or one that must enrol again (a new disk).
 * A box that enrolled keeps working with its old key until the new code is used.
 */
export async function newCode(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  boxId: string,
  systems: Systems,
  now: Date,
): Promise<BoxChange<{ box: BoxView; code: string }>> {
  const row = await findBox(tx, orgId, stationId, boxId);
  if (row === null) return { outcome: "not_found" };
  if (row.revokedAt !== null) return { outcome: "revoked" };
  const fresh = await freshCode(now);
  const [after] = await tx
    .update(box)
    .set({ enrolCodeHash: fresh.hash, enrolCodeExpiresAt: fresh.expiresAt, updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, boxId)))
    .returning();
  if (!after) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.code", boxId, null, { codeExpiresAt: fresh.expiresAt.toISOString() });
  return { outcome: "done", value: { box: await seeBox(tx, after, systems, now), code: fresh.code } };
}

/**
 * A person asks the box to take the newest system now, which costs about a minute off air: the
 * box installs it and starts again from it as soon as it has it. Asking again changes nothing
 * more; a system released later waits for its own moment.
 */
export async function askUpdate(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  boxId: string,
  systems: Systems,
  now: Date,
): Promise<BoxChange<BoxView> | { outcome: "nothing_new" }> {
  const row = await findBox(tx, orgId, stationId, boxId);
  if (row === null) return { outcome: "not_found" };
  if (row.revokedAt !== null) return { outcome: "revoked" };
  const offered = newSystemOf(row, systems);
  if (offered === null) return { outcome: "nothing_new" };
  if (offered.asked) return { outcome: "done", value: await seeBox(tx, row, systems, now) };
  const [after] = await tx
    .update(box)
    .set({ updateAskedAt: now, updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, boxId)))
    .returning();
  if (!after) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.system", boxId, null, { version: offered.version });
  return { outcome: "done", value: await seeBox(tx, after, systems, now) };
}

export async function updateBox(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  boxId: string,
  change: { name?: string | undefined; role?: BoxRole | undefined },
  systems: Systems,
  now: Date,
): Promise<BoxChange<BoxView>> {
  const row = await findBox(tx, orgId, stationId, boxId);
  if (row === null) return { outcome: "not_found" };
  if (row.revokedAt !== null) return { outcome: "revoked" };
  const name = change.name ?? row.name;
  const role = change.role ?? row.role;
  if (name === row.name && role === row.role) return { outcome: "done", value: await seeBox(tx, row, systems, now) };
  if (role === "on_air" && row.role !== "on_air") await standDown(tx, orgId, stationId, actor, boxId, now);
  const [after] = await tx
    .update(box)
    .set({ name, role, updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, boxId)))
    .returning();
  if (!after) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.update", boxId, auditView(row), auditView(after));
  return { outcome: "done", value: await seeBox(tx, after, systems, now) };
}

/**
 * Takes a box's access away for good: its next request is refused, whatever token it holds. The
 * row stays, with everything the box reported.
 */
export async function revokeBox(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  boxId: string,
  systems: Systems,
  now: Date,
): Promise<BoxView | null> {
  const row = await findBox(tx, orgId, stationId, boxId);
  if (row === null) return null;
  if (row.revokedAt !== null) return seeBox(tx, row, systems, now);
  const [after] = await tx
    .update(box)
    .set({ revokedAt: now, enrolCodeHash: null, enrolCodeExpiresAt: null, updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, boxId)))
    .returning();
  if (!after) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.revoke", boxId, auditView(row), auditView(after));
  return seeBox(tx, after, systems, now);
}

/**
 * A box enrols: the code names the box, the key becomes its key. Null when the code does not
 * work (unknown, used, run out, or its box revoked): the caller is told no more than that.
 */
export async function enrolBox(db: Db, request: EnrolRequest, now: Date): Promise<EnrolReply | null> {
  const normalised = normaliseEnrolCode(request.code);
  if (normalised === null) return null;
  const hash = await hashEnrolCode(normalised);
  // Whose code it is is not known until it is found: the one place a box is looked up by code.
  return db.withSystem("box-sign-in", async (tx) => {
    const [row] = await tx.select().from(box).where(eq(box.enrolCodeHash, hash)).for("update");
    if (!row || row.revokedAt !== null || row.enrolCodeExpiresAt === null || row.enrolCodeExpiresAt <= now) {
      return null;
    }
    await tx
      .update(box)
      .set({
        publicKey: request.publicKey,
        enrolledAt: now,
        enrolCodeHash: null,
        enrolCodeExpiresAt: null,
        agentVersion: request.agentVersion,
        // Another machine says which system it runs when it signs in.
        systemVersion: null,
        // Another machine may enrol as this box: the card the last one had is none it can lose.
        soundCardSeenAt: null,
        updatedAt: now,
      })
      .where(and(eq(box.orgId, row.orgId), eq(box.id, row.id)));
    await writeAudit(tx, {
      orgId: row.orgId,
      stationId: row.stationId,
      actor: { kind: "box", id: row.id },
      action: "box.enrol",
      entityType: "box",
      entityId: row.id,
      before: { state: stateOf(row) },
      after: { state: "enrolled", agentVersion: request.agentVersion },
    });
    return { boxId: row.id, stationId: row.stationId, name: row.name };
  });
}

/**
 * A box signs in: the challenge must be ours and still stand, and the signature must be the
 * box's own. Null for every way this can fail, so the answer does not say which boxes exist.
 */
export async function signInBox(
  db: Db,
  tokens: BoxTokens,
  request: TokenRequest,
  now: Date,
): Promise<BoxIdentity | null> {
  if (!(await tokens.challengeStands(request.boxId, request.nonce, now))) return null;
  // The box's organisation is not known until the box is found.
  const [row] = await db.withSystem("box-sign-in", (tx) =>
    tx
      .select({ orgId: box.orgId, publicKey: box.publicKey, revokedAt: box.revokedAt })
      .from(box)
      .where(eq(box.id, request.boxId)),
  );
  if (!row || row.publicKey === null || row.revokedAt !== null) return null;
  if (!(await signedByBox(row.publicKey, request.boxId, request.nonce, request.signature))) return null;
  await db.withOrg(row.orgId, (tx) =>
    tx
      .update(box)
      .set({ agentVersion: request.agentVersion, systemVersion: request.systemVersion ?? null, lastSeenAt: now })
      .where(and(eq(box.orgId, row.orgId), eq(box.id, request.boxId))),
  );
  return { boxId: request.boxId, orgId: row.orgId, keyMark: keyMarkOf(row.publicKey) };
}

/** The box a request comes from. */
export interface BoxCaller {
  id: string;
  orgId: string;
  role: BoxRole;
  station: StationContext;
}

/**
 * The box a token names, as it stands now: null when it is gone, revoked, or has enrolled again
 * with another key since the token was made.
 */
export async function boxOfToken(db: Db, identity: BoxIdentity): Promise<BoxCaller | null> {
  const [row] = await db.withOrg(identity.orgId, (tx) =>
    tx
      .select({
        id: box.id,
        role: box.role,
        publicKey: box.publicKey,
        revokedAt: box.revokedAt,
        stationId: station.id,
        timezone: station.timezone,
      })
      .from(box)
      .innerJoin(station, and(eq(station.orgId, box.orgId), eq(station.id, box.stationId)))
      .where(and(eq(box.orgId, identity.orgId), eq(box.id, identity.boxId))),
  );
  if (!row || row.revokedAt !== null || row.publicKey === null) return null;
  if (keyMarkOf(row.publicKey) !== identity.keyMark) return null;
  return { id: row.id, orgId: identity.orgId, role: row.role, station: { id: row.stationId, timezone: row.timezone } };
}

const seen = (tx: Tx, caller: BoxCaller, now: Date) =>
  tx
    .update(box)
    .set({ lastSeenAt: now })
    .where(and(eq(box.orgId, caller.orgId), eq(box.id, caller.id)));

/**
 * Everything the box should hold and read, as it stands now, and a tag that changes when it
 * does. Asking makes the station's day logs again (see the playout service), so a box always
 * gets what the schedule says at this moment. The manifest carries the communities of the
 * station's devices: it goes to the station's own box and is never logged.
 */
export async function manifestOf(
  tx: Tx,
  caller: BoxCaller,
  deps: DeviceDeps,
  newest: Release | null,
  now: Date,
): Promise<{ manifest: Manifest; etag: string }> {
  const stock = await stationStock(tx, caller.orgId, caller.station, now);
  const [self] = await tx
    .select({ systemVersion: box.systemVersion, updateAskedAt: box.updateAskedAt })
    .from(box)
    .where(and(eq(box.orgId, caller.orgId), eq(box.id, caller.id)));
  const manifest: Manifest = {
    stationId: caller.station.id,
    // Which software a box should run comes with the update unit; until then a box stays as it is.
    playerVersion: null,
    days: stock.days.map((day) => ({ date: day.date, version: day.version })),
    editions: stock.editions.editions,
    filler: stock.emergency.clips,
    files: stock.files,
    // The devices are read once, by the box on air: two boxes asking would be two answers to
    // weigh, and a standby box may not even stand at the site.
    devices: caller.role === "on_air" ? await devicePlans(tx, caller.orgId, caller.station.id, deps) : [],
    system: self === undefined ? null : offerFor(newest, self, caller.station.timezone),
  };
  await seen(tx, caller, now);
  return { manifest, etag: createHash("sha256").update(stableJson(manifest)).digest("hex") };
}

/** The size of a file of the box's organisation, or null when the organisation has no such file. */
export async function fileOf(tx: Tx, orgId: string, sha256: string): Promise<number | null> {
  const [row] = await tx
    .select({ bytes: mediaFile.bytes })
    .from(mediaFile)
    .where(and(eq(mediaFile.orgId, orgId), eq(mediaFile.sha256, sha256)));
  return row?.bytes ?? null;
}

const isBulletin = (part: AirPart): part is "bulletin" | "stale_bulletin" =>
  part === "bulletin" || part === "stale_bulletin";

/**
 * A clip that went on air and was heard: what `play` keeps, when it is an item of the library
 * or a bulletin of the station. A box names a bulletin by its edition and says so in the part;
 * an entry in which the two do not agree is nothing the play log could tell people the truth
 * about.
 */
const sounded = (entry: OutboxEntry): entry is AsRunEntry =>
  entry.kind === "as_run" && entry.playedMs > 0 && isBulletin(entry.part) === (entry.editionId !== null);

const OWN_METRICS: ReadonlySet<string> = new Set(BoxMetric.options);

/**
 * A reading Tinbox knows the name of, which is what `reading_now` keeps: of the box itself, or
 * of a device of its station (`devices`: the metrics its driver names, by the device's id).
 * Anything else stays in the box's entries and is no part of how things stand, so a box cannot
 * fill the table with names of its own making.
 */
const knownReading =
  (devices: ReadonlyMap<string, ReadonlySet<string>>) =>
  (entry: OutboxEntry): entry is ReadingEntry =>
    entry.kind === "reading" &&
    (entry.source === BOX_SOURCE
      ? OWN_METRICS.has(entry.metric)
      : devices.get(entry.source)?.has(entry.metric) === true);

/**
 * Keeps how things stand at the box: of each metric the newest reading, by the moment it was
 * measured. A reading older than the one held changes nothing, so a backlog sent after an outage,
 * or an old batch sent twice, never turns the picture back. Of two measured in the same
 * millisecond, the one that arrives last counts.
 */
async function noteReadings(
  tx: Tx,
  caller: BoxCaller,
  entries: readonly OutboxEntry[],
  drivers: Drivers,
  now: Date,
): Promise<void> {
  const readings = entries.filter((entry) => entry.kind === "reading");
  if (readings.length === 0) return;
  // Only the box on air reads the station's devices; what another box says of them counts for nothing.
  const devices =
    caller.role === "on_air" && readings.some((entry) => entry.source !== BOX_SOURCE)
      ? await deviceMetrics(tx, caller.orgId, caller.station.id, drivers)
      : new Map<string, ReadonlySet<string>>();
  const known = knownReading(devices);
  const newest = new Map<string, ReadingEntry>();
  for (const entry of readings) {
    if (!known(entry)) continue;
    const key = `${entry.source}\n${entry.metric}`;
    const held = newest.get(key);
    if (held === undefined || Date.parse(entry.at) >= Date.parse(held.at)) newest.set(key, entry);
  }
  if (newest.size === 0) return;
  await tx
    .insert(readingNow)
    .values(
      [...newest.values()].map((entry) => ({
        orgId: caller.orgId,
        boxId: caller.id,
        source: entry.source,
        metric: entry.metric,
        value: entry.value,
        at: new Date(entry.at),
        receivedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [readingNow.orgId, readingNow.boxId, readingNow.source, readingNow.metric],
      set: { value: sql`excluded.value`, at: sql`excluded.at`, receivedAt: sql`excluded.received_at` },
      setWhere: sql`excluded.at >= ${readingNow.at}`,
    });
}

/**
 * The newest moment in these entries at which the box told of a sound card on USB: null when
 * none of them does. A box's clock may run ahead, so the moment is never later than now.
 */
function soundCardToldAt(entries: readonly OutboxEntry[], now: Date): Date | null {
  let newest: number | null = null;
  for (const entry of entries) {
    if (entry.kind !== "reading" || entry.source !== BOX_SOURCE) continue;
    if (entry.metric !== ("usb_sound_cards" satisfies BoxMetric) || !(entry.value >= 1)) continue;
    const at = Math.min(Date.parse(entry.at), now.getTime());
    if (newest === null || at > newest) newest = at;
  }
  return newest === null ? null : new Date(newest);
}

/**
 * Takes a batch of what a box reports. Every entry is kept once, under the box, its outbox and
 * the entry's sequence number, however often it is sent. What aired on the box on air also
 * becomes the station's play log: one `play` for every clip that is an item of the library or
 * a bulletin of one of the station's feeds, with the part of the plan it was and how it left
 * the air. What the box measured about itself
 * becomes how it stands now (`reading_now`), and the batch's own time against this moment says
 * how far the box's clock is off. A count of one sound card or more is also kept as the last
 * time the box had one (`box.sound_card_seen_at`): how things stand now cannot say what was
 * there before. The answer is the highest sequence held of that outbox, which the box may
 * delete up to.
 */
export async function takeOutbox(
  tx: Tx,
  caller: BoxCaller,
  batch: OutboxBatch,
  drivers: Drivers,
  now: Date,
): Promise<OutboxAck> {
  const fresh = await tx
    .insert(boxEntry)
    .values(
      batch.entries.map((entry) => ({
        orgId: caller.orgId,
        boxId: caller.id,
        outboxId: batch.outboxId,
        seq: entry.seq,
        kind: entry.kind,
        at: new Date(entry.at),
        body: entry,
        receivedAt: now,
      })),
    )
    .onConflictDoNothing()
    .returning({ seq: boxEntry.seq });
  const isNew = new Set(fresh.map((row) => row.seq));

  const aired = caller.role === "on_air" ? batch.entries.filter(sounded).filter((entry) => isNew.has(entry.seq)) : [];
  if (aired.length > 0) {
    const itemIds = [...new Set(aired.flatMap((entry) => (entry.editionId === null ? [entry.itemId] : [])))];
    const editionIds = [...new Set(aired.flatMap((entry) => entry.editionId ?? []))];
    const known =
      itemIds.length === 0
        ? []
        : await tx
            .select({ id: item.id })
            .from(item)
            .where(and(eq(item.orgId, caller.orgId), inArray(item.id, itemIds)));
    const inLibrary = new Set(known.map((row) => row.id));
    // A bulletin is its feed's in the log: editions come and go, the news stays the news.
    const editions =
      editionIds.length === 0
        ? []
        : await tx
            .select({ id: feedEdition.id, feedId: feedEdition.feedId })
            .from(feedEdition)
            .where(
              and(
                eq(feedEdition.orgId, caller.orgId),
                eq(feedEdition.stationId, caller.station.id),
                inArray(feedEdition.id, editionIds),
              ),
            );
    const feedOf = new Map(editions.map((row) => [row.id, row.feedId]));
    const plays = aired.flatMap((entry): (typeof play.$inferInsert)[] => {
      const feedId = entry.editionId === null ? null : feedOf.get(entry.editionId);
      const itemId = entry.editionId === null && inLibrary.has(entry.itemId) ? entry.itemId : null;
      // Neither an item of the library nor a bulletin of this station: nothing the log can name.
      if (itemId === null && (feedId === null || feedId === undefined)) return [];
      const startedAt = new Date(entry.at);
      return [
        {
          id: newId("play"),
          orgId: caller.orgId,
          stationId: caller.station.id,
          itemId,
          feedId: feedId ?? null,
          part: entry.part,
          ending: entry.ending,
          entryId: entry.entryId,
          startedAt,
          endedAt: new Date(startedAt.getTime() + entry.playedMs),
          source: "box",
          sourceRef: `${caller.id}:${batch.outboxId}:${entry.seq}`,
          createdAt: now,
        },
      ];
    });
    if (plays.length > 0) await tx.insert(play).values(plays).onConflictDoNothing();
  }
  await noteReadings(tx, caller, batch.entries, drivers, now);

  const hadCardAt = soundCardToldAt(batch.entries, now);
  await tx
    .update(box)
    .set({
      lastSeenAt: now,
      clockOffsetMs: Date.parse(batch.sentAt) - now.getTime(),
      clockCheckedAt: now,
      // A backlog tells of then: it never turns back what a newer batch said.
      ...(hadCardAt === null
        ? {}
        : { soundCardSeenAt: sql`greatest(${box.soundCardSeenAt}, ${hadCardAt.toISOString()}::timestamptz)` }),
    })
    .where(and(eq(box.orgId, caller.orgId), eq(box.id, caller.id)));
  const [held] = await tx
    .select({ highest: max(boxEntry.seq) })
    .from(boxEntry)
    .where(and(eq(boxEntry.orgId, caller.orgId), eq(boxEntry.boxId, caller.id), eq(boxEntry.outboxId, batch.outboxId)));
  // What was just kept is at least the batch's own highest.
  return { highestSeq: held?.highest ?? Math.max(...batch.entries.map((entry) => entry.seq)) };
}

const Removed = z.array(z.object({ removed: z.int().min(0) }));

/** A reading is kept this long as it came: enough to look back over a month. */
export const KEEP_READINGS_DAYS = 35;
/** What aired on a box, and its alarms: thirteen months, like the alerts. */
export const KEEP_ENTRIES_DAYS = 400;

/**
 * Removes what boxes reported longer ago than it is kept. What aired stays in the station's
 * play log (`play`), which this never touches, and how a box stands now stays in `reading_now`.
 */
export async function pruneBoxEntries(
  db: Db,
  now: Date,
  keep: { readingsDays: number; entriesDays: number } = {
    readingsDays: KEEP_READINGS_DAYS,
    entriesDays: KEEP_ENTRIES_DAYS,
  },
): Promise<number> {
  const day = 24 * 60 * 60 * 1000;
  const readingsBefore = new Date(now.getTime() - keep.readingsDays * day);
  const entriesBefore = new Date(now.getTime() - keep.entriesDays * day);
  return db.withSystem("fan-out", async (tx) => {
    // Counted in the database: a month of readings is too many rows to bring back to count.
    const result = await tx.execute(sql`
      with gone as (
        delete from box_entry
         where (kind in ('reading', 'on_air') and received_at < ${readingsBefore}::timestamptz)
            or received_at < ${entriesBefore}::timestamptz
        returning 1)
      select count(*)::int as removed from gone`);
    return Removed.parse(result.rows)[0]?.removed ?? 0;
  });
}
