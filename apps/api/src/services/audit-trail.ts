import { ID_PREFIXES, type Tx } from "@tinbox/db";
import {
  adSource,
  advertiser,
  artist,
  attribute,
  auditLog,
  authUser,
  box,
  breakType,
  campaign,
  category,
  clock,
  dayPart,
  dayTemplate,
  device,
  feed,
  item,
  sector,
  station,
  stream,
} from "@tinbox/db/schema";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";

/** What is asked of the trail. Everything given must hold. */
export interface TrailAsk {
  limit: number;
  /** Only entries older than this one: the `next` of the page before. */
  before?: bigint | undefined;
  /** Only what was changed at this station. */
  stationId?: string | undefined;
  /** Only changes to these kinds of thing, such as `clock`. */
  entityType?: readonly string[] | undefined;
  /** Only changes to this one thing. */
  entityId?: string | undefined;
  /** Only what this person, box or job did. */
  actorId?: string | undefined;
  /** Only what happened at this moment or before it. */
  until?: Date | undefined;
}

export interface TrailEntryJson {
  id: string;
  at: string;
  /** The station it was changed at; null for what the organisation's stations share. */
  stationId: string | null;
  actorKind: "user" | "box" | "system";
  /** A user id, a box id, or the name of the job for `system`. */
  actorId: string;
  /** What the person or the box is called; null for a job, and for who is not known any more. */
  actorName: string | null;
  /** `<entity>.<verb>`, such as `clock.update`. */
  action: string;
  entityType: string;
  entityId: string;
  /** What the thing was called when it changed, as far as the entry or its id still says. */
  entityName: string | null;
  before: unknown;
  after: unknown;
}

export interface TrailJson {
  /** The newest first. */
  entries: TrailEntryJson[];
  /**
   * What the ids in these entries name, as it is called now: people, stations, items, clocks and
   * so on. An id that is missing names something that is gone.
   */
  names: Record<string, string>;
  /** Pass as `before` to read on; null when this was the last page. */
  next: string | null;
}

/** The most ids one reply puts a name to. */
export const NAMED_IDS = 1000;
/** How much of the entries is looked through for ids: nothing is read without an end. */
const LOOKED_AT = 100_000;
const DEEPEST = 12;

/** What an id of the app looks like: three letters that say what it names, then a ULID. */
const AN_ID = /^[a-z]{3}_[0-9a-hjkmnp-tv-z]{26}$/;

/**
 * The ids that stand anywhere in these values, in the order they are met: the values first, then
 * what lies inside them, level by level. It stops at `most` ids, and after looking at `LOOKED_AT`
 * values or `DEEPEST` levels down: what it has found by then is all it says.
 */
export function idsIn(values: readonly unknown[], most: number = NAMED_IDS): string[] {
  const found = new Set<string>();
  const take = (text: string) => {
    if (found.size < most && AN_ID.test(text)) found.add(text);
  };
  let level: unknown[] = [...values];
  let looked = 0;
  for (let depth = 0; depth < DEEPEST && level.length > 0; depth++) {
    const below: unknown[] = [];
    for (const value of level) {
      if (found.size >= most || looked >= LOOKED_AT) return [...found];
      looked += 1;
      if (typeof value === "string") take(value);
      else if (Array.isArray(value)) {
        for (const inside of value) below.push(inside);
      } else if (typeof value === "object" && value !== null) {
        for (const [key, inside] of Object.entries(value)) {
          take(key);
          below.push(inside);
        }
      }
    }
    level = below;
  }
  return [...found];
}

interface Named {
  id: string;
  name: string;
}

/** Reads what some ids of one kind are called now. Row-level security keeps it to the organisation. */
type NameReader = (tx: Tx, orgId: string, ids: string[]) => Promise<Named[]>;

/**
 * Who reads the names of each kind of id, by the id's first letters. A kind that is not here has
 * no name of its own (an hour of the schedule, a play, an entry).
 */
const NAME_READERS: Record<string, NameReader> = {
  [ID_PREFIXES.station]: (tx, orgId, ids) =>
    tx
      .select({ id: station.id, name: station.name })
      .from(station)
      .where(and(eq(station.orgId, orgId), inArray(station.id, ids))),
  // A request sees a person only while they are a member of its organisation.
  [ID_PREFIXES.user]: (tx, _orgId, ids) =>
    tx.select({ id: authUser.id, name: authUser.name }).from(authUser).where(inArray(authUser.id, ids)),
  [ID_PREFIXES.box]: (tx, orgId, ids) =>
    tx
      .select({ id: box.id, name: box.name })
      .from(box)
      .where(and(eq(box.orgId, orgId), inArray(box.id, ids))),
  [ID_PREFIXES.item]: (tx, orgId, ids) =>
    tx
      .select({ id: item.id, name: item.title })
      .from(item)
      .where(and(eq(item.orgId, orgId), inArray(item.id, ids))),
  [ID_PREFIXES.artist]: (tx, orgId, ids) =>
    tx
      .select({ id: artist.id, name: artist.name })
      .from(artist)
      .where(and(eq(artist.orgId, orgId), inArray(artist.id, ids))),
  [ID_PREFIXES.category]: (tx, orgId, ids) =>
    tx
      .select({ id: category.id, name: category.name })
      .from(category)
      .where(and(eq(category.orgId, orgId), inArray(category.id, ids))),
  [ID_PREFIXES.dayPart]: (tx, orgId, ids) =>
    tx
      .select({ id: dayPart.id, name: dayPart.name })
      .from(dayPart)
      .where(and(eq(dayPart.orgId, orgId), inArray(dayPart.id, ids))),
  [ID_PREFIXES.attribute]: (tx, orgId, ids) =>
    tx
      .select({ id: attribute.id, name: attribute.name })
      .from(attribute)
      .where(and(eq(attribute.orgId, orgId), inArray(attribute.id, ids))),
  [ID_PREFIXES.feed]: (tx, orgId, ids) =>
    tx
      .select({ id: feed.id, name: feed.name })
      .from(feed)
      .where(and(eq(feed.orgId, orgId), inArray(feed.id, ids))),
  [ID_PREFIXES.breakType]: (tx, orgId, ids) =>
    tx
      .select({ id: breakType.id, name: breakType.name })
      .from(breakType)
      .where(and(eq(breakType.orgId, orgId), inArray(breakType.id, ids))),
  [ID_PREFIXES.clock]: (tx, orgId, ids) =>
    tx
      .select({ id: clock.id, name: clock.name })
      .from(clock)
      .where(and(eq(clock.orgId, orgId), inArray(clock.id, ids))),
  [ID_PREFIXES.dayTemplate]: (tx, orgId, ids) =>
    tx
      .select({ id: dayTemplate.id, name: dayTemplate.name })
      .from(dayTemplate)
      .where(and(eq(dayTemplate.orgId, orgId), inArray(dayTemplate.id, ids))),
  [ID_PREFIXES.sector]: (tx, orgId, ids) =>
    tx
      .select({ id: sector.id, name: sector.name })
      .from(sector)
      .where(and(eq(sector.orgId, orgId), inArray(sector.id, ids))),
  [ID_PREFIXES.advertiser]: (tx, orgId, ids) =>
    tx
      .select({ id: advertiser.id, name: advertiser.name })
      .from(advertiser)
      .where(and(eq(advertiser.orgId, orgId), inArray(advertiser.id, ids))),
  [ID_PREFIXES.campaign]: (tx, orgId, ids) =>
    tx
      .select({ id: campaign.id, name: campaign.name })
      .from(campaign)
      .where(and(eq(campaign.orgId, orgId), inArray(campaign.id, ids))),
  [ID_PREFIXES.adSource]: (tx, orgId, ids) =>
    tx
      .select({ id: adSource.id, name: adSource.name })
      .from(adSource)
      .where(and(eq(adSource.orgId, orgId), inArray(adSource.id, ids))),
  [ID_PREFIXES.stream]: (tx, orgId, ids) =>
    tx
      .select({ id: stream.id, name: stream.name })
      .from(stream)
      .where(and(eq(stream.orgId, orgId), inArray(stream.id, ids))),
  [ID_PREFIXES.device]: (tx, orgId, ids) =>
    tx
      .select({ id: device.id, name: device.name })
      .from(device)
      .where(and(eq(device.orgId, orgId), inArray(device.id, ids))),
};

/** What the entry of a person's leaving keeps of them. */
const Left = z.looseObject({ name: z.string().min(1) });

/**
 * The names of people who are members no longer, from the entries of their leaving: the trail
 * itself remembers who it was that changed something.
 */
async function namesOfTheGone(tx: Tx, orgId: string, ids: string[]): Promise<Named[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ id: auditLog.entityId, before: auditLog.before })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.orgId, orgId),
        eq(auditLog.entityType, "member"),
        inArray(auditLog.entityId, ids),
        eq(auditLog.action, "member.remove"),
      ),
    )
    .orderBy(desc(auditLog.id));
  const names = new Map<string, string>();
  for (const row of rows) {
    // The newest leaving counts: they may have come back and left again under another name.
    if (names.has(row.id)) continue;
    const kept = Left.safeParse(row.before);
    if (kept.success) names.set(row.id, kept.data.name);
  }
  return [...names].map(([id, name]) => ({ id, name }));
}

/** What these ids name now, for every kind of id that has a name. */
async function namesOf(tx: Tx, orgId: string, ids: readonly string[]): Promise<Record<string, string>> {
  const byKind = new Map<string, string[]>();
  for (const id of ids) {
    const kind = id.slice(0, 3);
    const ofKind = byKind.get(kind);
    if (ofKind === undefined) byKind.set(kind, [id]);
    else ofKind.push(id);
  }
  const names: Record<string, string> = {};
  for (const [kind, ofKind] of byKind) {
    const read = Object.hasOwn(NAME_READERS, kind) ? NAME_READERS[kind] : undefined;
    if (read === undefined) continue;
    // One query after the other: the transaction's connection takes one at a time.
    // oxlint-disable-next-line no-await-in-loop
    for (const row of await read(tx, orgId, ofKind)) names[row.id] = row.name;
  }
  const gone = (byKind.get(ID_PREFIXES.user) ?? []).filter((id) => names[id] === undefined);
  for (const row of await namesOfTheGone(tx, orgId, gone)) names[row.id] = row.name;
  return names;
}

/** What a record calls the thing it is of: its name, its title, or the address of an invitation. */
const Called = z.looseObject({
  name: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  email: z.string().min(1).optional(),
});

function calledIn(record: unknown): string | null {
  const read = Called.safeParse(record);
  if (!read.success) return null;
  return read.data.name ?? read.data.title ?? read.data.email ?? null;
}

/** Later than anything in the trail, and still a year the database can read. */
const FAR_AHEAD = Date.UTC(9999, 0, 1);

/**
 * The first moment after one that was asked for. A moment is said to the millisecond and kept
 * finer, so an entry of that very millisecond counts. Nothing was written before 1970, and a
 * year the database does not know must not reach it: the year 0 can be typed, and the last
 * millisecond of 9999 has the year 10000 after it.
 */
const justAfter = (moment: Date): Date => new Date(Math.min(Math.max(0, moment.getTime()), FAR_AHEAD) + 1);

/**
 * The audit trail of an organisation, the newest entry first, a page at a time: who changed what
 * and when, with the values before and after as they were recorded, and the names of whatever the
 * entries name by id.
 */
export async function readTrail(tx: Tx, orgId: string, ask: TrailAsk): Promise<TrailJson> {
  const rows = await tx
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.orgId, orgId),
        ask.before === undefined ? undefined : lt(auditLog.id, ask.before),
        ask.stationId === undefined ? undefined : eq(auditLog.stationId, ask.stationId),
        ask.entityType === undefined ? undefined : inArray(auditLog.entityType, [...ask.entityType]),
        ask.entityId === undefined ? undefined : eq(auditLog.entityId, ask.entityId),
        ask.actorId === undefined ? undefined : eq(auditLog.actorId, ask.actorId),
        ask.until === undefined ? undefined : lt(auditLog.at, justAfter(ask.until)),
      ),
    )
    .orderBy(desc(auditLog.id))
    .limit(ask.limit + 1);
  const page = rows.slice(0, ask.limit);

  // Who and what the entries are about come first, so that they have a name whatever else is named.
  const ids = idsIn([
    ...page.flatMap((row) => [row.actorId, row.entityId, row.stationId]),
    ...page.flatMap((row) => [row.before, row.after]),
  ]);
  const names = await namesOf(tx, orgId, ids);

  return {
    entries: page.map((row) => ({
      id: row.id.toString(),
      at: row.at.toISOString(),
      stationId: row.stationId,
      actorKind: row.actorKind,
      actorId: row.actorId,
      actorName: row.actorKind === "system" ? null : (names[row.actorId] ?? null),
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      entityName: calledIn(row.after) ?? calledIn(row.before) ?? names[row.entityId] ?? null,
      before: row.before,
      after: row.after,
    })),
    names,
    next: rows.length > ask.limit ? (page.at(-1)?.id.toString() ?? null) : null,
  };
}
