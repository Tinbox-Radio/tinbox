import type { Tx } from "@tinbox/db";
import type { BreakPosition } from "@tinbox/db/schema";
import { weekdayOf, type Clock, type DayHour, type HourRequest } from "@tinbox/scheduler";
import { sql } from "drizzle-orm";
import { itemLengths } from "./item-length.ts";
import {
  listBreakTypes,
  listFeeds,
  listSpecialDays,
  readClocks,
  readDayTemplates,
  readWeek,
  type BreakTypeJson,
  type ClockJson,
  type DayTemplateJson,
  type FeedJson,
  type SpecialDayJson,
} from "./programming.ts";

/**
 * A station's programme as the schedule and the ads planner read it: which clock plays in which
 * hour, and what its break types are.
 */

/**
 * One change at a time per station to what it plans to play: two people generating the same day,
 * or planning its ads, would otherwise both write its hours. Held until the transaction ends.
 */
export async function lockSchedule(tx: Tx, stationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`schedule:${stationId}`}, 0))`);
}

export interface BreakTypeInfo {
  id: string;
  /** How long its opening and closing jingle are on air; 0 when it has none. */
  openMs: number;
  closeMs: number;
  /** What the schedule plans with while an ad source's file for the day has not arrived. */
  expectedMs: number;
  maxSpots: number | null;
  maxMs: number | null;
  positions: readonly BreakPosition[];
  /** The ad source that fills it; null when Tinbox plans it from campaigns. */
  adSourceId: string | null;
  archived: boolean;
}

/** Everything that says which clock plays when, loaded once per request. */
export interface Programme {
  clocks: Map<string, Clock>;
  templates: Map<string, (string | null)[]>;
  week: (string | null)[];
  special: Map<string, string>;
  breakTypes: Map<string, BreakTypeInfo>;
  /** How long each feed's bulletin is planned with, its jingles included. */
  feedMs: Map<string, number>;
}

/** A station's programme as it is stored, before it is made into what the generator reads. */
export interface ProgrammeSource {
  feeds: FeedJson[];
  breakTypes: BreakTypeJson[];
  clocks: ClockJson[];
  templates: DayTemplateJson[];
  week: (string | null)[];
  specialDays: SpecialDayJson[];
  /** The time on air of the jingles around the bulletins and the breaks. */
  jingleMs: Map<string, number>;
}

/** Reads the programme, one query after the other: the transaction's connection takes one at a time. */
export async function readProgramme(tx: Tx, orgId: string, stationId: string): Promise<ProgrammeSource> {
  const feeds = await listFeeds(tx, orgId, stationId);
  const breakTypes = await listBreakTypes(tx, orgId, stationId);
  const jingleMs = await itemLengths(tx, orgId, [
    ...feeds.flatMap((feed) => [feed.introItemId, feed.outroItemId]),
    ...breakTypes.flatMap((type) => [type.openItemId, type.closeItemId]),
  ]);
  const clocks = await readClocks(tx, orgId, stationId);
  const templates = await readDayTemplates(tx, orgId, stationId);
  const { days: week } = await readWeek(tx, orgId, stationId);
  const specialDays = await listSpecialDays(tx, orgId, stationId);
  return { feeds, breakTypes, clocks, templates, week, specialDays, jingleMs };
}

/**
 * The programme as the generator and the ads planner read it. The jingles around a bulletin or
 * a break count with their own time on air, also while their audio is not stored yet.
 */
export function programmeOf(source: ProgrammeSource): Programme {
  const lengthOf = (itemId: string | null): number => (itemId === null ? 0 : (source.jingleMs.get(itemId) ?? 0));
  const feedMs = new Map(
    source.feeds.map((feed) => [feed.id, lengthOf(feed.introItemId) + feed.expectedMs + lengthOf(feed.outroItemId)]),
  );
  const breakTypes = new Map(
    source.breakTypes.map((type): [string, BreakTypeInfo] => [
      type.id,
      {
        id: type.id,
        openMs: lengthOf(type.openItemId),
        closeMs: lengthOf(type.closeItemId),
        expectedMs: type.expectedMs,
        maxSpots: type.maxSpots,
        maxMs: type.maxMs,
        positions: type.positions,
        adSourceId: type.adSourceId,
        archived: type.archived,
      },
    ]),
  );
  const toClock = (clock: ClockJson): Clock => ({
    id: clock.id,
    elements: clock.elements.map((element) => {
      if (element.kind === "bulletin") return { ...element, durationMs: feedMs.get(element.feedId) ?? 0 };
      if (element.kind === "break")
        return { ...element, durationMs: expectedBreakMs(breakTypes.get(element.breakTypeId)) };
      return element;
    }),
  });
  return {
    clocks: new Map(source.clocks.map((clock) => [clock.id, toClock(clock)])),
    templates: new Map(source.templates.map((entry) => [entry.id, entry.hours])),
    week: source.week,
    special: new Map(source.specialDays.map((row) => [row.day, row.templateId])),
    breakTypes,
    feedMs,
  };
}

/** A break's length as it is planned before anything is known about its spots; 0 for one that is not there. */
export const expectedBreakMs = (type: BreakTypeInfo | undefined): number =>
  type ? type.openMs + type.expectedMs + type.closeMs : 0;

/** Loads the programme for the generator. */
export async function loadProgramme(tx: Tx, orgId: string, stationId: string): Promise<Programme> {
  return programmeOf(await readProgramme(tx, orgId, stationId));
}

/** The clock of an hour: the day's template (a special day's, or the weekday's) says which. */
export function clockFor(programme: Programme, hour: Pick<DayHour, "day" | "hour">): Clock | null {
  const templateId = programme.special.get(hour.day) ?? programme.week[weekdayOf(hour.day) - 1] ?? null;
  const clockId = templateId === null ? null : (programme.templates.get(templateId)?.[hour.hour] ?? null);
  return clockId === null ? null : (programme.clocks.get(clockId) ?? null);
}

/** An hour ends with a cut when the next hour's clock starts with an element fixed at its top. */
export function endOf(programme: Programme, next: DayHour | undefined): HourRequest["endsWith"] {
  const first = next ? clockFor(programme, next)?.elements[0] : undefined;
  return first?.start.kind === "fixed" && first.start.offsetMs === 0 ? "cut" : "overrun";
}
