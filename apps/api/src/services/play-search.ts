import type { Tx } from "@tinbox/db";
import { artist, feed, item, itemArtist, play, type ItemKind } from "@tinbox/db/schema";
import { addDays, hoursOfDay } from "@tinbox/scheduler";
import { and, asc, desc, eq, gte, inArray, lt, max, min, or, sql, type SQL } from "drizzle-orm";
import type { StationContext } from "../principal.ts";
import { itemHasWord, keyHasWord, searchWords } from "./library.ts";
import { playsJson, playsWithNames, type LogPlayJson } from "./play-log.ts";

/**
 * Looking something up in a station's play log: every time a title, an artist or a bulletin went
 * on air, the newest first, over all the days the log has. The words are the Library's: each must
 * be in the item's title, its code or the name of one of its artists, or all of them in the name
 * of the feed a bulletin was of. Never in who a spot belongs to: the log does not say that.
 */

export interface PlaySearch {
  /** What someone typed; null when one item is asked for by its id alone. */
  q: string | null;
  itemId: string | null;
  /** Days on the station's clock, both counted in; null for no bound on that side. */
  from: string | null;
  to: string | null;
  limit: number;
  offset: number;
}

export interface PlaySearchJson {
  q: string | null;
  /** The words that were looked for: what was typed, as the keys names are matched on. */
  words: string[];
  /** The one item that was asked for by its id; null without one, and when it is not there. */
  item: { id: string; kind: ItemKind; title: string; artists: string[]; archived: boolean } | null;
  from: string | null;
  to: string | null;
  timeZone: string;
  now: string;
  /** How often it aired in all, and when for the first and the last time; null when it never did. */
  total: number;
  first: string | null;
  newest: string | null;
  /** The plays of this page, the newest first. */
  plays: LogPlayJson[];
}

async function itemAsked(tx: Tx, orgId: string, itemId: string): Promise<PlaySearchJson["item"]> {
  const [row] = await tx
    .select({ id: item.id, kind: item.kind, title: item.title, archivedAt: item.archivedAt })
    .from(item)
    .where(and(eq(item.orgId, orgId), eq(item.id, itemId)));
  if (!row) return null;
  const names = await tx
    .select({ name: artist.name })
    .from(itemArtist)
    .innerJoin(artist, and(eq(artist.orgId, itemArtist.orgId), eq(artist.id, itemArtist.artistId)))
    .where(and(eq(itemArtist.orgId, orgId), eq(itemArtist.itemId, itemId)))
    .orderBy(asc(itemArtist.position));
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    artists: names.map((name) => name.name),
    archived: row.archivedAt !== null,
  };
}

/** The plays that are what was asked for; null when nothing can be. */
function asked(tx: Tx, orgId: string, station: StationContext, search: PlaySearch, words: string[]): SQL | null {
  const filters: SQL[] = [eq(play.orgId, orgId), eq(play.stationId, station.id)];
  if (search.itemId !== null) filters.push(eq(play.itemId, search.itemId));
  if (search.q !== null) {
    // Typed, and nothing of it is left to match on (accents alone): that names nothing.
    if (words.length === 0) return null;
    const items = tx
      .select({ id: item.id })
      .from(item)
      .where(and(eq(item.orgId, orgId), ...words.map(itemHasWord)));
    const feeds = tx
      .select({ id: feed.id })
      .from(feed)
      .where(
        and(
          eq(feed.orgId, orgId),
          eq(feed.stationId, station.id),
          ...words.map((word) => keyHasWord(feed.nameKey, word)),
        ),
      );
    const named = or(inArray(play.itemId, items), inArray(play.feedId, feeds));
    if (named) filters.push(named);
  }
  if (search.from !== null) {
    const start = hoursOfDay(search.from, station.timezone)[0]?.startsAt;
    if (start !== undefined) filters.push(gte(play.startedAt, new Date(start)));
  }
  if (search.to !== null) {
    const end = hoursOfDay(addDays(search.to, 1), station.timezone)[0]?.startsAt;
    if (end !== undefined) filters.push(lt(play.startedAt, new Date(end)));
  }
  return and(...filters) ?? null;
}

export async function searchPlays(
  tx: Tx,
  orgId: string,
  station: StationContext,
  search: PlaySearch,
  now: Date,
): Promise<PlaySearchJson> {
  const words = searchWords(search.q ?? "");
  const where = asked(tx, orgId, station, search, words);
  const reply = {
    q: search.q,
    words,
    item: search.itemId === null ? null : await itemAsked(tx, orgId, search.itemId),
    from: search.from,
    to: search.to,
    timeZone: station.timezone,
    now: now.toISOString(),
  };
  if (where === null) return { ...reply, total: 0, first: null, newest: null, plays: [] };

  const [found] = await tx
    .select({ total: sql<number>`count(*)::int`, first: min(play.startedAt), newest: max(play.startedAt) })
    .from(play)
    .where(where);
  const rows = await playsWithNames(tx)
    .where(where)
    .orderBy(desc(play.startedAt), desc(play.id))
    .limit(search.limit)
    .offset(search.offset);
  return {
    ...reply,
    total: found?.total ?? 0,
    first: found?.first?.toISOString() ?? null,
    newest: found?.newest?.toISOString() ?? null,
    plays: await playsJson(tx, orgId, rows),
  };
}
