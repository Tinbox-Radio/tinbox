import type { Db } from "@tinbox/db";
import { box, livePart } from "@tinbox/db/schema";
import { ON_AIR_HEARD_MS } from "@tinbox/playout";
import { and, asc, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { BoxCaller } from "./boxes.ts";

/**
 * Listening to a station live: what its box on air plays, sent by the box while someone listens,
 * kept a minute in `live_part` and handed to each listener in short answers: the player asks
 * every second for the parts after the last one it has (`livePartsAfter`). No request stays
 * open, so the service works a few milliseconds for every second that somebody listens.
 *
 * A box behind a station's router cannot be called, so it asks: every few seconds it asks
 * whether anyone listens (`liveAsked`), and while someone does it sends what it plays a second
 * at a time (`takeLivePart`). Nothing is sent, stored or paid for while nobody listens.
 */
export const LIVE = {
  /** How far ahead a listener moves `box.listen_until`: a box that loses every listener stops within this. */
  listenForMs: 20_000,
  /** A listener moves it on only once it lies less than this ahead: not a write at every ask. */
  listenAgainWithinMs: 15_000,
  /** Parts older than this go: a listener starts at the newest. */
  keepMs: 60_000,
  /** One part is about half a second of sound at 128 kbit/s; this is room for a slow line. */
  partMostBytes: 256 * 1024,
  /** A part that came this recently means the box is sending now. */
  freshMs: 4_000,
  /** Parts a listener is given when it starts: a second in hand, and no more behind than that. */
  leadParts: 2,
  /** Parts a listener is given at most in one answer: ten seconds of sound. */
  mostParts: 20,
} as const;

/** The station's box on air, as listening needs it; null when the station has none. */
export interface LiveBox {
  id: string;
  name: string;
  heard: boolean;
}

/** What `GET .../live` says: whose sound a listener would hear and whether it comes now. */
export interface LiveJson {
  box: LiveBox | null;
  /** The box sent its sound in the last few seconds: someone listens now. */
  sending: boolean;
}

export async function liveBoxOf(db: Db, orgId: string, stationId: string, now: Date): Promise<LiveBox | null> {
  const [row] = await db.withOrg(orgId, (tx) =>
    tx
      .select({ id: box.id, name: box.name, lastSeenAt: box.lastSeenAt })
      .from(box)
      .where(
        and(
          eq(box.orgId, orgId),
          eq(box.stationId, stationId),
          eq(box.role, "on_air"),
          isNull(box.revokedAt),
          sql`${box.publicKey} is not null`,
        ),
      )
      .limit(1),
  );
  if (row === undefined) return null;
  const heard = row.lastSeenAt !== null && now.getTime() - row.lastSeenAt.getTime() <= ON_AIR_HEARD_MS;
  return { id: row.id, name: row.name, heard };
}

export async function liveOf(db: Db, orgId: string, stationId: string, now: Date): Promise<LiveJson> {
  const onAir = await liveBoxOf(db, orgId, stationId, now);
  if (onAir === null) return { box: null, sending: false };
  const [newest] = await newestParts(db, orgId, onAir.id, now, 1);
  return { box: onAir, sending: newest !== undefined };
}

/** Whether someone listens to this box now: what the box asks every few seconds. */
export async function liveAsked(db: Db, caller: BoxCaller, now: Date): Promise<boolean> {
  const [row] = await db.withOrg(caller.orgId, (tx) =>
    tx
      .select({ listenUntil: box.listenUntil })
      .from(box)
      .where(and(eq(box.orgId, caller.orgId), eq(box.id, caller.id))),
  );
  const until = row?.listenUntil ?? null;
  return until !== null && until.getTime() > now.getTime();
}

/**
 * Takes a part of what the box plays, while someone listens, and says whether to go on. A part
 * that comes when nobody listens any more is not kept. What is older than a minute goes.
 */
export async function takeLivePart(
  db: Db,
  caller: BoxCaller,
  sound: Uint8Array,
  playedAt: Date | null,
  now: Date,
): Promise<boolean> {
  if (!(await liveAsked(db, caller, now))) return false;
  await db.withOrg(caller.orgId, async (tx) => {
    await tx.insert(livePart).values({ orgId: caller.orgId, boxId: caller.id, receivedAt: now, playedAt, sound });
    await tx
      .delete(livePart)
      .where(
        and(
          eq(livePart.orgId, caller.orgId),
          eq(livePart.boxId, caller.id),
          lt(livePart.receivedAt, new Date(now.getTime() - LIVE.keepMs)),
        ),
      );
  });
  return true;
}

/**
 * Someone listens to this box: it should send its sound for a while yet. Written only when what
 * is set lies less than `listenAgainWithinMs` ahead.
 */
export async function listenTo(db: Db, orgId: string, boxId: string, now: Date): Promise<void> {
  const soon = new Date(now.getTime() + LIVE.listenAgainWithinMs);
  await db.withOrg(orgId, (tx) =>
    tx
      .update(box)
      .set({ listenUntil: new Date(now.getTime() + LIVE.listenForMs) })
      .where(and(eq(box.orgId, orgId), eq(box.id, boxId), or(isNull(box.listenUntil), lt(box.listenUntil, soon)))),
  );
}

interface Part {
  id: number;
  receivedAt: Date;
  playedAt: Date | null;
  sound: Uint8Array;
}

/** The newest parts that came in the last few seconds, oldest first, `most` at most. */
async function newestParts(db: Db, orgId: string, boxId: string, now: Date, most: number): Promise<Part[]> {
  const rows = await db.withOrg(orgId, (tx) =>
    tx
      .select({ id: livePart.id, receivedAt: livePart.receivedAt, playedAt: livePart.playedAt, sound: livePart.sound })
      .from(livePart)
      .where(
        and(
          eq(livePart.orgId, orgId),
          eq(livePart.boxId, boxId),
          gt(livePart.receivedAt, new Date(now.getTime() - LIVE.freshMs)),
        ),
      )
      .orderBy(desc(livePart.id))
      .limit(most),
  );
  return rows.toReversed();
}

async function partsAfter(db: Db, orgId: string, boxId: string, after: number): Promise<Part[]> {
  return db.withOrg(orgId, (tx) =>
    tx
      .select({ id: livePart.id, receivedAt: livePart.receivedAt, playedAt: livePart.playedAt, sound: livePart.sound })
      .from(livePart)
      .where(and(eq(livePart.orgId, orgId), eq(livePart.boxId, boxId), gt(livePart.id, after)))
      .orderBy(asc(livePart.id))
      .limit(LIVE.mostParts),
  );
}

/** What a listener is given at one ask: the sound, and the part to ask after next time. */
export interface LiveParts {
  /** The parts' sound, one after the other; empty when nothing new came. */
  sound: Uint8Array;
  /** The newest part given, or the one asked after when nothing new came; null before the first. */
  last: number | null;
  /**
   * When the start of `sound` played, by the box's clock, as the box said it with its first
   * part; null when nothing came or the box did not say (an older box). What lets a screen show
   * what a listener hears rather than what plays now: a listener hears it a few seconds late.
   */
  playedFrom: Date | null;
  /**
   * When the end of `sound` played, about: the moment its last part came in, as a box sends a
   * part the moment it is full. Null when nothing came. For a box that does not say `playedFrom`.
   */
  playedUntil: Date | null;
}

/**
 * One ask of a listener: the box is asked to keep sending, and the listener gets the parts
 * after `after`, or the newest few to start with (`after` null). A listener that has fallen
 * behind further than the kept minute starts again at the newest.
 */
export async function livePartsAfter(
  db: Db,
  orgId: string,
  boxId: string,
  after: number | null,
  now: Date,
): Promise<LiveParts> {
  await listenTo(db, orgId, boxId, now);
  let parts = after === null ? [] : await partsAfter(db, orgId, boxId, after);
  if (after === null || parts.length === LIVE.mostParts)
    parts = await newestParts(db, orgId, boxId, now, LIVE.leadParts);
  const sound = new Uint8Array(parts.reduce((sum, part) => sum + part.sound.length, 0));
  let at = 0;
  for (const part of parts) {
    sound.set(part.sound, at);
    at += part.sound.length;
  }
  const newest = parts.at(-1);
  return {
    sound,
    last: newest?.id ?? after,
    playedFrom: parts[0]?.playedAt ?? null,
    playedUntil: newest?.receivedAt ?? null,
  };
}

/** Removes what boxes sent longer ago than it is kept, across every organisation. */
export async function pruneLiveParts(db: Db, now: Date): Promise<void> {
  await db.withSystem("fan-out", (tx) =>
    tx.delete(livePart).where(lt(livePart.receivedAt, new Date(now.getTime() - LIVE.keepMs))),
  );
}
