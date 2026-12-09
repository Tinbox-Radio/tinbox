import type { Tx } from "@tinbox/db";
import { specialDay, type BreakPosition } from "@tinbox/db/schema";
import { weekdayOf, type Clock, type DayHour, type HourRequest } from "@tinbox/scheduler";
import { and, eq, sql } from "drizzle-orm";
import { itemLengths } from "./item-length.ts";
import { listBreakTypes, listFeeds, readClocks, readDayTemplates, readWeek, type ClockJson } from "./programming.ts";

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
}

/**
 * Loads the programme. The jingles around a bulletin or a break count with their own time on air,
 * also while their audio is not stored yet.
 */
export async function loadProgramme(tx: Tx, orgId: string, stationId: string): Promise<Programme> {
  const feedRows = await listFeeds(tx, orgId, stationId);
  const typeRows = await listBreakTypes(tx, orgId, stationId);
  const lengths = await itemLengths(tx, orgId, [
    ...feedRows.flatMap((feed) => [feed.introItemId, feed.outroItemId]),
    ...typeRows.flatMap((type) => [type.openItemId, type.closeItemId]),
  ]);
  const lengthOf = (itemId: string | null): number => (itemId === null ? 0 : (lengths.get(itemId) ?? 0));
  const feeds = new Map(
    feedRows.map((feed) => [feed.id, lengthOf(feed.introItemId) + feed.expectedMs + lengthOf(feed.outroItemId)]),
  );
  const breakTypes = new Map(
    typeRows.map((type): [string, BreakTypeInfo] => [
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
  // A break's length here is what it is planned with before anything is known about its spots.
  const expected = (breakTypeId: string): number => {
    const type = breakTypes.get(breakTypeId);
    return type ? type.openMs + type.expectedMs + type.closeMs : 0;
  };
  const toClock = (clock: ClockJson): Clock => ({
    id: clock.id,
    elements: clock.elements.map((element) => {
      if (element.kind === "bulletin") return { ...element, durationMs: feeds.get(element.feedId) ?? 0 };
      if (element.kind === "break") return { ...element, durationMs: expected(element.breakTypeId) };
      return element;
    }),
  });
  const clocks = new Map((await readClocks(tx, orgId, stationId)).map((clock) => [clock.id, toClock(clock)]));
  const templates = new Map((await readDayTemplates(tx, orgId, stationId)).map((entry) => [entry.id, entry.hours]));
  const { days: week } = await readWeek(tx, orgId, stationId);
  const special = new Map(
    (
      await tx
        .select({ day: specialDay.day, templateId: specialDay.templateId })
        .from(specialDay)
        .where(and(eq(specialDay.orgId, orgId), eq(specialDay.stationId, stationId)))
    ).map((row) => [row.day, row.templateId]),
  );
  return { clocks, templates, week, special, breakTypes };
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
