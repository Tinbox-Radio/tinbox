import type { Db } from "@tinbox/db";
import { box, livePart } from "@tinbox/db/schema";
import { ON_AIR_HEARD_MS } from "@tinbox/playout";
import { and, asc, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { BoxCaller } from "./boxes.ts";

/**
 * Listening to a station live: what its box on air plays, sent by the box while someone listens,
 * kept a minute in `live_part` and handed to each listener as one MP3 stream.
 *
 * A box behind a station's router cannot be called, so it asks: every few seconds it asks
 * whether anyone listens (`liveAsked`), and while someone does it sends what it plays a second
 * at a time (`takeLivePart`). Nothing is sent, stored or paid for while nobody listens.
 */
export const LIVE = {
  /** How far ahead a listener moves `box.listen_until`: a box that loses every listener stops within this. */
  listenForMs: 20_000,
  /** How often, in looks, a listener moves it on. */
  listenAgainLooks: 10,
  /** Parts older than this go: a listener starts at the newest. */
  keepMs: 60_000,
  /** One part is about a second of sound at 128 kbit/s; this is room for a slow line. */
  partMostBytes: 256 * 1024,
  /** A part that came this recently means the box is sending now. */
  freshMs: 4_000,
  /** How long apart a listener looks for new parts. */
  lookEveryMs: 500,
  /** Looks a listener waits for the box to start sending before it is told the box sends nothing. */
  firstWithinLooks: 30,
  /** Looks without a new part after which a stream ends: the box went quiet. */
  quietLooks: 30,
  /**
   * Looks after which a stream ends however it goes (ten minutes), so that no request outlives
   * the service's own limit; the player asks again where it ended.
   */
  mostLooks: 1_200,
  /** Parts a listener is given at once when it starts, so that the player has some in hand. */
  leadParts: 3,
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
export async function takeLivePart(db: Db, caller: BoxCaller, sound: Uint8Array, now: Date): Promise<boolean> {
  if (!(await liveAsked(db, caller, now))) return false;
  await db.withOrg(caller.orgId, async (tx) => {
    await tx.insert(livePart).values({ orgId: caller.orgId, boxId: caller.id, receivedAt: now, sound });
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

/** Someone listens to this box: it should send its sound for a while yet. */
export async function listenTo(db: Db, orgId: string, boxId: string, now: Date): Promise<void> {
  await db.withOrg(orgId, (tx) =>
    tx
      .update(box)
      .set({ listenUntil: new Date(now.getTime() + LIVE.listenForMs) })
      .where(and(eq(box.orgId, orgId), eq(box.id, boxId))),
  );
}

interface Part {
  id: number;
  sound: Uint8Array;
}

/** The newest parts that came in the last few seconds, oldest first, `most` at most. */
async function newestParts(db: Db, orgId: string, boxId: string, now: Date, most: number): Promise<Part[]> {
  const rows = await db.withOrg(orgId, (tx) =>
    tx
      .select({ id: livePart.id, sound: livePart.sound })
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
      .select({ id: livePart.id, sound: livePart.sound })
      .from(livePart)
      .where(and(eq(livePart.orgId, orgId), eq(livePart.boxId, boxId), gt(livePart.id, after)))
      .orderBy(asc(livePart.id))
      .limit(20),
  );
}

export interface LiveDeps {
  db: Db;
  now: () => Date;
  /** Waits between two looks: real time where Tinbox runs, next to nothing in tests. */
  wait: (ms: number) => Promise<void>;
}

/**
 * What the box plays, as one MP3 stream for one listener: null when the box sent nothing
 * within the looks it is given to start. The stream ends when the box goes quiet, after ten
 * minutes, or when the listener goes (`cancel`); while it runs, the box is asked to keep sending.
 */
export async function listenLive(
  deps: LiveDeps,
  orgId: string,
  boxId: string,
): Promise<ReadableStream<Uint8Array> | null> {
  const { db, now, wait } = deps;
  // One look after the other, apart in time: that is the waiting.
  /* oxlint-disable no-await-in-loop */
  await listenTo(db, orgId, boxId, now());
  let lead = await newestParts(db, orgId, boxId, now(), LIVE.leadParts);
  for (let look = 0; lead.length === 0; look += 1) {
    if (look >= LIVE.firstWithinLooks) return null;
    await wait(LIVE.lookEveryMs);
    lead = await newestParts(db, orgId, boxId, now(), LIVE.leadParts);
  }

  let last = lead.at(-1)?.id ?? 0;
  let looks = 0;
  let quiet = 0;
  let gone = false;
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        for (const part of lead) controller.enqueue(part.sound);
      },
      // Asked for more each time the listener has taken what it was given.
      async pull(controller) {
        for (;;) {
          if (gone) return;
          if (looks >= LIVE.mostLooks || quiet >= LIVE.quietLooks) {
            controller.close();
            return;
          }
          await wait(LIVE.lookEveryMs);
          looks += 1;
          if (gone) return;
          if (looks % LIVE.listenAgainLooks === 0) await listenTo(db, orgId, boxId, now());
          const parts = await partsAfter(db, orgId, boxId, last);
          if (parts.length === 0) {
            quiet += 1;
            continue;
          }
          quiet = 0;
          for (const part of parts) controller.enqueue(part.sound);
          last = parts.at(-1)?.id ?? last;
          return;
        }
      },
      cancel() {
        gone = true;
      },
    },
    // One part waiting at most: a listener that falls behind is not given more than it takes.
    { highWaterMark: 1 },
  );
  /* oxlint-enable no-await-in-loop */
}

/** Removes what boxes sent longer ago than it is kept, across every organisation. */
export async function pruneLiveParts(db: Db, now: Date): Promise<void> {
  await db.withSystem("fan-out", (tx) =>
    tx.delete(livePart).where(lt(livePart.receivedAt, new Date(now.getTime() - LIVE.keepMs))),
  );
}
