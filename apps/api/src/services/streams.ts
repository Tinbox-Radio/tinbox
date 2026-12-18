import { newId, nameKey, type Tx } from "@tinbox/db";
import { stream, type StreamOutcome } from "@tinbox/db/schema";
import {
  DEFAULT_STREAM_LIMITS,
  downWords,
  staleAfterMs,
  STREAM_DOWN_REASONS,
  type StreamDownReason,
  type Lang,
} from "@tinbox/monitoring";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "../audit.ts";
import type { NewStreamBody, StreamChangeBody } from "../schemas-streams.ts";

/**
 * A station's public streams: the addresses Tinbox listens to from outside, the way a listener
 * does. People add and change them here; the listener (`@tinbox/monitoring/probe`, run by the
 * worker) writes down what it hears, and the watch makes alerts of that.
 */

type StreamRow = typeof stream.$inferSelect;

/** A station listens to no more streams than this: each look is a connection to someone's server. */
export const MOST_STREAMS = 10;

const Format = z.object({
  contentType: z.string().nullable(),
  codec: z.string().nullable(),
  bitrateKbps: z.number().nullable(),
  sampleRate: z.number().nullable(),
  channels: z.number().nullable(),
});

/** A stream as people see it. */
export interface StreamView {
  id: string;
  name: string;
  url: string;
  checkEveryS: number;
  archived: boolean;
  /**
   * How it stood at the last look. `unknown`: never listened to, or not lately, so nothing can
   * be said. One bad look is shown here at once; an alert takes two in a row.
   */
  state: StreamOutcome | "unknown";
  /** When it was last listened to. */
  checkedAt: string | null;
  /** Why it cannot be listened to, in words; null unless it is down. */
  trouble: string | null;
  /** Since when every look found it down or silent. */
  badSince: string | null;
  /** The loudest channel at the last look that measured one, in dBFS. */
  levelDbfs: number | null;
  /** How it is coded, as last heard. */
  format: z.infer<typeof Format> | null;
  /**
   * Can Tinbox tell silence on this stream? False for a stream it has no decoder for: then it
   * only knows whether the stream is up. Null before it was first heard.
   */
  hearsSilence: boolean | null;
  createdAt: string;
}

const iso = (at: Date | null): string | null => (at === null ? null : at.toISOString());

const downReason = (stored: string | null): StreamDownReason | null =>
  STREAM_DOWN_REASONS.find((reason) => reason === stored) ?? null;

export function streamView(row: StreamRow, now: Date, lang: Lang = "en"): StreamView {
  const format = Format.safeParse(row.heard).data ?? null;
  const stale =
    row.checkedAt === null ||
    now.getTime() - row.checkedAt.getTime() > staleAfterMs(row.checkEveryS, DEFAULT_STREAM_LIMITS);
  const state = row.archivedAt !== null || stale || row.checkOutcome === null ? "unknown" : row.checkOutcome;
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    checkEveryS: row.checkEveryS,
    archived: row.archivedAt !== null,
    state,
    checkedAt: iso(row.checkedAt),
    trouble: state === "down" ? downWords(downReason(row.checkReason), lang) : null,
    badSince: state === "unknown" ? null : iso(row.badSince),
    levelDbfs: row.levelDbfs,
    format,
    hearsSilence: format === null ? null : format.codec !== null,
    createdAt: row.createdAt.toISOString(),
  };
}

const ofStation = (orgId: string, stationId: string) => and(eq(stream.orgId, orgId), eq(stream.stationId, stationId));

/** The station's streams that are listened to, in the order they were added. */
export async function listStreams(
  tx: Tx,
  orgId: string,
  stationId: string,
  now: Date,
  lang: Lang = "en",
): Promise<StreamView[]> {
  const rows = await tx
    .select()
    .from(stream)
    .where(and(ofStation(orgId, stationId), isNull(stream.archivedAt)))
    .orderBy(asc(stream.createdAt), asc(stream.id));
  return rows.map((row) => streamView(row, now, lang));
}

async function findStream(tx: Tx, orgId: string, stationId: string, streamId: string): Promise<StreamRow | null> {
  const [row] = await tx
    .select()
    .from(stream)
    .where(and(ofStation(orgId, stationId), eq(stream.id, streamId)))
    .for("update");
  return row ?? null;
}

/** How a stream stands now; null when the station has no such stream. */
export async function readStream(
  tx: Tx,
  orgId: string,
  stationId: string,
  streamId: string,
  now: Date,
  lang: Lang = "en",
): Promise<{ view: StreamView; checkedAt: Date | null } | null> {
  const [row] = await tx
    .select()
    .from(stream)
    .where(and(ofStation(orgId, stationId), eq(stream.id, streamId)));
  return row ? { view: streamView(row, now, lang), checkedAt: row.checkedAt } : null;
}

async function liveStreams(tx: Tx, orgId: string, stationId: string): Promise<number> {
  const [found] = await tx
    .select({ n: count() })
    .from(stream)
    .where(and(ofStation(orgId, stationId), isNull(stream.archivedAt)));
  return found?.n ?? 0;
}

interface Actor {
  userId: string;
}

/** What the audit trail keeps of a stream. */
const auditView = (row: Pick<StreamRow, "name" | "url" | "checkEveryS" | "archivedAt">) => ({
  name: row.name,
  url: row.url,
  checkEveryS: row.checkEveryS,
  archived: row.archivedAt !== null,
});

export type StreamChange = { outcome: "done"; view: StreamView } | { outcome: "not_found" } | { outcome: "too_many" };

export async function createStream(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  body: NewStreamBody,
  now: Date,
  lang: Lang = "en",
): Promise<StreamChange> {
  if ((await liveStreams(tx, orgId, stationId)) >= MOST_STREAMS) return { outcome: "too_many" };
  const [row] = await tx
    .insert(stream)
    .values({
      id: newId("stream"),
      orgId,
      stationId,
      name: body.name,
      nameKey: nameKey(body.name),
      url: body.url,
      checkEveryS: body.checkEveryS,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("the new stream was not written");
  await writeAudit(tx, {
    orgId,
    stationId,
    actor: { kind: "user", id: actor.userId },
    action: "stream.create",
    entityType: "stream",
    entityId: row.id,
    after: auditView(row),
  });
  return { outcome: "done", view: streamView(row, now, lang) };
}

/** What was heard belongs to the address it was heard at: with a new address, nothing is known. */
const NEVER_HEARD = {
  checkedAt: null,
  checkOutcome: null,
  checkReason: null,
  levelDbfs: null,
  heard: null,
  badInRow: 0,
  badSince: null,
  nextCheckAt: null,
} satisfies Partial<typeof stream.$inferInsert>;

export async function updateStream(
  tx: Tx,
  orgId: string,
  stationId: string,
  actor: Actor,
  streamId: string,
  change: StreamChangeBody,
  now: Date,
  lang: Lang = "en",
): Promise<StreamChange> {
  const before = await findStream(tx, orgId, stationId, streamId);
  if (before === null) return { outcome: "not_found" };
  const comesBack = change.archived === false && before.archivedAt !== null;
  if (comesBack && (await liveStreams(tx, orgId, stationId)) >= MOST_STREAMS) return { outcome: "too_many" };
  const moved = change.url !== undefined && change.url !== before.url;
  const archivedAt =
    change.archived === undefined ? before.archivedAt : change.archived ? (before.archivedAt ?? now) : null;
  const [after] = await tx
    .update(stream)
    .set({
      ...(change.name !== undefined && { name: change.name, nameKey: nameKey(change.name) }),
      ...(change.url !== undefined && { url: change.url }),
      ...(change.checkEveryS !== undefined && { checkEveryS: change.checkEveryS }),
      // A stream that moved or comes back is listened to at once, as one never heard.
      ...((moved || comesBack) && NEVER_HEARD),
      archivedAt,
      updatedAt: now,
    })
    .where(and(ofStation(orgId, stationId), eq(stream.id, streamId)))
    .returning();
  if (!after) return { outcome: "not_found" };
  await writeAudit(tx, {
    orgId,
    stationId,
    actor: { kind: "user", id: actor.userId },
    action: after.archivedAt !== null && before.archivedAt === null ? "stream.archive" : "stream.update",
    entityType: "stream",
    entityId: streamId,
    before: auditView(before),
    after: auditView(after),
  });
  return { outcome: "done", view: streamView(after, now, lang) };
}
