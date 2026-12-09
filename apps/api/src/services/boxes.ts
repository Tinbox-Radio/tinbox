import { createHash } from "node:crypto";
import type {
  EnrolReply,
  EnrolRequest,
  Manifest,
  OutboxAck,
  OutboxBatch,
  OutboxEntry,
  TokenRequest,
} from "@tinbox/contract";
import { newId, type Db, type Tx } from "@tinbox/db";
import { box, boxEntry, item, mediaFile, play, station, type BoxRole } from "@tinbox/db/schema";
import { stableJson } from "@tinbox/playout";
import { and, asc, eq, inArray, isNull, max } from "drizzle-orm";
import { writeAudit } from "../audit.ts";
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
import { stationStock } from "./playout.ts";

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
  createdAt: string;
}

const iso = (at: Date | null): string | null => (at === null ? null : at.toISOString());

const stateOf = (row: BoxRow): BoxState => {
  if (row.revokedAt !== null) return "revoked";
  return row.publicKey === null ? "pending" : "enrolled";
};

const viewOf = (row: BoxRow, now: Date): BoxView => ({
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
  createdAt: row.createdAt.toISOString(),
});

const ofStation = (orgId: string, stationId: string) => and(eq(box.orgId, orgId), eq(box.stationId, stationId));

export async function listBoxes(tx: Tx, orgId: string, stationId: string, now: Date): Promise<BoxView[]> {
  const rows = await tx.select().from(box).where(ofStation(orgId, stationId)).orderBy(asc(box.createdAt), asc(box.id));
  return rows.map((row) => viewOf(row, now));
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
  return { box: viewOf(row, now), code: fresh.code };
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
  return { outcome: "done", value: { box: viewOf(after, now), code: fresh.code } };
}

export async function updateBox(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  boxId: string,
  change: { name?: string | undefined; role?: BoxRole | undefined },
  now: Date,
): Promise<BoxChange<BoxView>> {
  const row = await findBox(tx, orgId, stationId, boxId);
  if (row === null) return { outcome: "not_found" };
  if (row.revokedAt !== null) return { outcome: "revoked" };
  const name = change.name ?? row.name;
  const role = change.role ?? row.role;
  if (name === row.name && role === row.role) return { outcome: "done", value: viewOf(row, now) };
  if (role === "on_air" && row.role !== "on_air") await standDown(tx, orgId, stationId, actor, boxId, now);
  const [after] = await tx
    .update(box)
    .set({ name, role, updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, boxId)))
    .returning();
  if (!after) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.update", boxId, auditView(row), auditView(after));
  return { outcome: "done", value: viewOf(after, now) };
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
  now: Date,
): Promise<BoxView | null> {
  const row = await findBox(tx, orgId, stationId, boxId);
  if (row === null) return null;
  if (row.revokedAt !== null) return viewOf(row, now);
  const [after] = await tx
    .update(box)
    .set({ revokedAt: now, enrolCodeHash: null, enrolCodeExpiresAt: null, updatedAt: now })
    .where(and(eq(box.orgId, orgId), eq(box.id, boxId)))
    .returning();
  if (!after) throw new Error("the box was not stored");
  await audit(tx, orgId, stationId, actor, "box.revoke", boxId, auditView(row), auditView(after));
  return viewOf(after, now);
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
      .set({ agentVersion: request.agentVersion, lastSeenAt: now })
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
 * Everything the box should hold, as it stands now, and a tag that changes when it does. Asking
 * makes the station's day logs again (see the playout service), so a box always gets what the
 * schedule says at this moment.
 */
export async function manifestOf(tx: Tx, caller: BoxCaller, now: Date): Promise<{ manifest: Manifest; etag: string }> {
  const stock = await stationStock(tx, caller.orgId, caller.station, now);
  const manifest: Manifest = {
    stationId: caller.station.id,
    // Which software a box should run comes with the update unit; until then a box stays as it is.
    playerVersion: null,
    days: stock.days.map((day) => ({ date: day.date, version: day.version })),
    editions: stock.editions.editions,
    filler: stock.emergency.clips,
    files: stock.files,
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

/** A clip that went on air and is an item of the library: what `play` keeps. */
const airedItem = (entry: OutboxEntry): entry is OutboxEntry & { kind: "as_run" } =>
  entry.kind === "as_run" && entry.editionId === null && entry.playedMs > 0;

/**
 * Takes a batch of what a box reports. Every entry is kept once, under the box, its outbox and
 * the entry's sequence number, however often it is sent. What aired on the box on air also
 * becomes the station's play log: one `play` for every clip that is an item of the library (a
 * bulletin is not; it stays in the box's own entries). The answer is the highest sequence held
 * of that outbox, which the box may delete up to.
 */
export async function takeOutbox(tx: Tx, caller: BoxCaller, batch: OutboxBatch, now: Date): Promise<OutboxAck> {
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

  const aired = caller.role === "on_air" ? batch.entries.filter(airedItem).filter((entry) => isNew.has(entry.seq)) : [];
  if (aired.length > 0) {
    const known = await tx
      .select({ id: item.id })
      .from(item)
      .where(and(eq(item.orgId, caller.orgId), inArray(item.id, [...new Set(aired.map((entry) => entry.itemId))])));
    const inLibrary = new Set(known.map((row) => row.id));
    const plays = aired
      .filter((entry) => inLibrary.has(entry.itemId))
      .map((entry) => {
        const startedAt = new Date(entry.at);
        return {
          id: newId("play"),
          orgId: caller.orgId,
          stationId: caller.station.id,
          itemId: entry.itemId,
          startedAt,
          endedAt: new Date(startedAt.getTime() + entry.playedMs),
          source: "box",
          sourceRef: `${caller.id}:${batch.outboxId}:${entry.seq}`,
          createdAt: now,
        };
      });
    if (plays.length > 0) await tx.insert(play).values(plays).onConflictDoNothing();
  }

  await seen(tx, caller, now);
  const [held] = await tx
    .select({ highest: max(boxEntry.seq) })
    .from(boxEntry)
    .where(and(eq(boxEntry.orgId, caller.orgId), eq(boxEntry.boxId, caller.id), eq(boxEntry.outboxId, batch.outboxId)));
  // What was just kept is at least the batch's own highest.
  return { highestSeq: held?.highest ?? Math.max(...batch.entries.map((entry) => entry.seq)) };
}
