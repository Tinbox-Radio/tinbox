import type { Tx } from "@tinbox/db";
import {
  artist,
  feed,
  item,
  itemArtist,
  play,
  type FeedKind,
  type ItemKind,
  type PlayEnding,
  type PlayPart,
} from "@tinbox/db/schema";
import { HOUR_MS, hoursOfDay } from "@tinbox/scheduler";
import { and, asc, eq, gte, inArray, lt, max, min } from "drizzle-orm";
import type { StationContext } from "../principal.ts";

/**
 * A station's play log, a day at a time: what went on air and when, as the box on air told it
 * or as an importer brought it. This is the record, not the plan: nothing is here because its
 * time came, and what the plan had instead is the Schedule's to say.
 */

/** A day never holds more than this many plays in one answer; a box gone wrong cannot make it longer. */
export const MAX_DAY_PLAYS = 5000;

export interface LogPlayJson {
  id: string;
  startedAt: string;
  /** How long it was on air, to where the next clip took over; null when nobody said when it ended. */
  playedMs: number | null;
  /** A library item, or a feed's bulletin. */
  kind: "item" | "bulletin";
  /** What it sounds like: the item's kind or the feed's; null when what played is not known any more. */
  content: ItemKind | FeedKind | null;
  itemId: string | null;
  /** The item's title, or the feed's name for a bulletin; null when it is not known any more. */
  title: string | null;
  artists: string[];
  /** Which part of the plan it was and how it left the air, as the box said; null for a play that was imported. */
  part: PlayPart | null;
  ending: PlayEnding | null;
  /** Who reported it: `box`, or the system an importer read. */
  source: string;
}

export interface PlayLogJson {
  day: string;
  timeZone: string;
  now: string;
  /** The hours that start on this date on the station's clock: 24, or 23 or 25 when the clocks change. */
  hours: { startsAt: string; hour: number }[];
  /** Where the day ends: the start of the first hour of the next. */
  endsAt: string;
  /** The station's oldest and newest play of all; null when nothing has ever been reported. */
  first: string | null;
  newest: string | null;
  /** The plays that started on this day, oldest first. */
  plays: LogPlayJson[];
  /** True when the day holds more plays than one answer gives: the rest is left out. */
  more: boolean;
}

/** What is read of a play to tell it by its names: the play, and the item or the feed it was. */
const PLAY_COLUMNS = {
  id: play.id,
  startedAt: play.startedAt,
  endedAt: play.endedAt,
  itemId: play.itemId,
  feedId: play.feedId,
  part: play.part,
  ending: play.ending,
  source: play.source,
  itemKind: item.kind,
  itemTitle: item.title,
  feedKind: feed.kind,
  feedName: feed.name,
};

/** The plays of an organisation with what each was, for a caller to narrow down and put in order. */
export const playsWithNames = (tx: Tx) =>
  tx
    .select(PLAY_COLUMNS)
    .from(play)
    .leftJoin(item, and(eq(item.orgId, play.orgId), eq(item.id, play.itemId)))
    .leftJoin(feed, and(eq(feed.orgId, play.orgId), eq(feed.id, play.feedId)));

type PlayRow = Awaited<ReturnType<typeof playsWithNames>>[number];

/** Plays as a reply tells them, in the order they came: each with its item's artists. */
export async function playsJson(tx: Tx, orgId: string, rows: readonly PlayRow[]): Promise<LogPlayJson[]> {
  const itemIds = [...new Set(rows.flatMap((row) => row.itemId ?? []))];
  const artists = new Map<string, string[]>();
  if (itemIds.length > 0) {
    const names = await tx
      .select({ itemId: itemArtist.itemId, name: artist.name })
      .from(itemArtist)
      .innerJoin(artist, and(eq(artist.orgId, itemArtist.orgId), eq(artist.id, itemArtist.artistId)))
      .where(and(eq(itemArtist.orgId, orgId), inArray(itemArtist.itemId, itemIds)))
      .orderBy(asc(itemArtist.itemId), asc(itemArtist.position));
    for (const row of names) artists.set(row.itemId, [...(artists.get(row.itemId) ?? []), row.name]);
  }
  return rows.map((row) => ({
    id: row.id,
    startedAt: row.startedAt.toISOString(),
    playedMs: row.endedAt === null ? null : row.endedAt.getTime() - row.startedAt.getTime(),
    kind: row.feedId === null ? "item" : "bulletin",
    content: row.feedId === null ? row.itemKind : row.feedKind,
    itemId: row.itemId,
    title: row.feedId === null ? row.itemTitle : row.feedName,
    artists: row.itemId === null ? [] : (artists.get(row.itemId) ?? []),
    part: row.part,
    ending: row.ending,
    source: row.source,
  }));
}

export async function playLog(
  tx: Tx,
  orgId: string,
  station: StationContext,
  day: string,
  now: Date,
): Promise<PlayLogJson> {
  const hours = hoursOfDay(day, station.timezone);
  const first = hours[0]?.startsAt ?? Date.parse(`${day}T00:00:00Z`);
  const end = (hours.at(-1)?.startsAt ?? first) + HOUR_MS;
  const ofStation = and(eq(play.orgId, orgId), eq(play.stationId, station.id));

  const rows = await playsWithNames(tx)
    .where(and(ofStation, gte(play.startedAt, new Date(first)), lt(play.startedAt, new Date(end))))
    .orderBy(asc(play.startedAt), asc(play.id))
    .limit(MAX_DAY_PLAYS + 1);
  const [ends] = await tx
    .select({ first: min(play.startedAt), newest: max(play.startedAt) })
    .from(play)
    .where(ofStation);

  return {
    day,
    timeZone: station.timezone,
    now: now.toISOString(),
    hours: hours.map((hour) => ({ startsAt: new Date(hour.startsAt).toISOString(), hour: hour.hour })),
    endsAt: new Date(end).toISOString(),
    first: ends?.first?.toISOString() ?? null,
    newest: ends?.newest?.toISOString() ?? null,
    plays: await playsJson(tx, orgId, rows.slice(0, MAX_DAY_PLAYS)),
    more: rows.length > MAX_DAY_PLAYS,
  };
}
