import type { Tx } from "@tinbox/db";
import { category, type BreakPosition, type FeedKind } from "@tinbox/db/schema";
import type { NotPlayable } from "@tinbox/playout";
import { poolKey, poolSizes, wallTime, type ItemKind, type PoolSize } from "@tinbox/scheduler";
import { and, eq, inArray } from "drizzle-orm";
import type { StationContext } from "../principal.ts";
import { listAdSources, type AdSourceJson } from "./ad-sources.ts";
import { itemLengths } from "./item-length.ts";
import { notPlayable } from "./playout.ts";
import { expectedBreakMs, programmeOf, readProgramme } from "./programme.ts";
import { readRules, type ClockJson, type DayTemplateJson, type RulesJson, type SpecialDayJson } from "./programming.ts";
import { itemRefs, loadLibrary } from "./schedule.ts";

/**
 * What a station sounds like, on one page: its clocks, which clock plays in which hour of the
 * week, and the rules of its rotation. It carries what the clocks point at by name and by
 * length, so a screen can lay a clock out without asking again.
 */

/** An item a clock names: a jingle on the hour, a fixed song. */
export interface NamedItem {
  title: string;
  kind: ItemKind;
  artists: string[];
  /** Its time on air; null when neither its cue points nor its file say. */
  lengthMs: number | null;
  /** Why it cannot go on air as it is, by the judgement a day log is made with; null when it can. */
  problem: NotPlayable | null;
}

/** The tune that opens or closes the breaks of a type. */
export interface BreakTypeTune {
  itemId: string;
  title: string;
  /** Its time on air, as the break is planned with; 0 while neither its cue points nor its file say. */
  lengthMs: number;
  /** Why it cannot go on air as it is: the break then plays without it. Null when it can. */
  problem: NotPlayable | null;
}

/** A break type as its breaks are planned. */
export interface BreakTypeView {
  name: string;
  /** What its spots usually take together: the station's own figure, without the tunes. */
  expectedMs: number;
  /** What a break is planned with before its spots are known, its tunes included. */
  lengthMs: number;
  /** The most spots a break holds and the longest its spots may take together; null without a limit. */
  maxSpots: number | null;
  maxMs: number | null;
  /** The places in a break a campaign may ask for. */
  positions: BreakPosition[];
  opensWith: BreakTypeTune | null;
  closesWith: BreakTypeTune | null;
  /** The ad source whose file of the day fills it; null when Tinbox plans it from campaigns. */
  adSourceId: string | null;
  archived: boolean;
}

export interface ProgrammeJson {
  /** Every clock of the station, by name, also the ones put away. */
  clocks: ClockJson[];
  dayTemplates: DayTemplateJson[];
  /** The day template of Monday to Sunday; null for a weekday without one. */
  week: (string | null)[];
  /** The days from today on that play another template than their weekday's. */
  specialDays: SpecialDayJson[];
  rules: RulesJson;
  /** The items the clocks name, by id. */
  items: Record<string, NamedItem>;
  /** The station's feeds: `lengthMs` is what a bulletin is planned with, its jingles included. */
  feeds: Record<string, { name: string; kind: FeedKind; lengthMs: number; archived: boolean }>;
  /** The station's break types, with what a break may hold, the tunes around it and what fills it. */
  breakTypes: Record<string, BreakTypeView>;
  /** The station's ad sources, by id: the other planners whose daily file fills some break types. */
  adSources: Record<string, Pick<AdSourceJson, "name" | "format">>;
  /** The categories the slots name, by id. */
  categories: Record<string, { name: string }>;
  /**
   * What each slot draws from, by `poolKey` of its categories: how many items the generator may
   * pick (live, with audio that plays, in the categories or below them), how long one usually is
   * and what most of them are.
   */
  pools: Record<string, PoolSize>;
}

/**
 * What a slot for these categories would pick from, counted as `programmeView` counts the pools
 * of the slots that exist: for a clock that is being made, whose slots no clock has yet.
 */
export async function poolView(tx: Tx, orgId: string, categoryIds: readonly string[]): Promise<PoolSize> {
  const sizes = poolSizes(await loadLibrary(tx, orgId, false), [categoryIds]);
  return sizes.get(poolKey(categoryIds)) ?? { items: 0, typicalMs: null, kind: null };
}

export async function programmeView(tx: Tx, orgId: string, station: StationContext, now: Date): Promise<ProgrammeJson> {
  const source = await readProgramme(tx, orgId, station.id);
  const programme = programmeOf(source);
  const itemIds = new Set<string>();
  const categoryIds = new Set<string>();
  const slots = new Map<string, readonly string[]>();
  for (const clock of source.clocks) {
    for (const element of clock.elements) {
      if (element.kind === "item") itemIds.add(element.itemId);
      if (element.kind !== "category") continue;
      slots.set(poolKey(element.categoryIds), element.categoryIds);
      for (const id of element.categoryIds) categoryIds.add(id);
    }
  }

  // The tunes around the breaks are named and judged with the items of the clocks, in one go.
  const tuneIds = source.breakTypes.flatMap((type) => [type.openItemId, type.closeItemId]).filter((id) => id !== null);
  const asked = new Set([...itemIds, ...tuneIds]);
  const refs = await itemRefs(tx, orgId, asked);
  const lengths = await itemLengths(tx, orgId, [...itemIds]);
  const problems = await notPlayable(tx, orgId, asked);
  const items: Record<string, NamedItem> = {};
  for (const id of itemIds) {
    const ref = refs[id];
    if (ref === undefined) continue;
    items[id] = {
      title: ref.title,
      kind: ref.kind,
      artists: ref.artists,
      lengthMs: lengths.get(id) ?? null,
      problem: problems.get(id) ?? null,
    };
  }
  const tune = (itemId: string | null): BreakTypeTune | null => {
    const ref = itemId === null ? undefined : refs[itemId];
    if (itemId === null || ref === undefined) return null;
    return {
      itemId,
      title: ref.title,
      lengthMs: source.jingleMs.get(itemId) ?? 0,
      problem: problems.get(itemId) ?? null,
    };
  };
  const adSources = await listAdSources(tx, orgId, station.id);

  const categories: Record<string, { name: string }> = {};
  if (categoryIds.size > 0) {
    const rows = await tx
      .select({ id: category.id, name: category.name })
      .from(category)
      .where(and(eq(category.orgId, orgId), inArray(category.id, [...categoryIds])));
    for (const row of rows) categories[row.id] = { name: row.name };
  }
  // The whole library is read only when a clock has a slot: the pools are counted as the generator counts them.
  const pools = slots.size > 0 ? poolSizes(await loadLibrary(tx, orgId, false), slots.values()) : new Map();

  const today = wallTime(now.getTime(), station.timezone).day;
  return {
    clocks: source.clocks,
    dayTemplates: source.templates,
    week: source.week,
    specialDays: source.specialDays.filter((special) => special.day >= today),
    rules: await readRules(tx, orgId, station.id),
    items,
    feeds: Object.fromEntries(
      source.feeds.map((feed) => [
        feed.id,
        { name: feed.name, kind: feed.kind, lengthMs: programme.feedMs.get(feed.id) ?? 0, archived: feed.archived },
      ]),
    ),
    breakTypes: Object.fromEntries(
      source.breakTypes.map((type): [string, BreakTypeView] => [
        type.id,
        {
          name: type.name,
          expectedMs: type.expectedMs,
          lengthMs: expectedBreakMs(programme.breakTypes.get(type.id)),
          maxSpots: type.maxSpots,
          maxMs: type.maxMs,
          positions: type.positions,
          opensWith: tune(type.openItemId),
          closesWith: tune(type.closeItemId),
          adSourceId: type.adSourceId,
          archived: type.archived,
        },
      ]),
    ),
    adSources: Object.fromEntries(adSources.map((entry) => [entry.id, { name: entry.name, format: entry.format }])),
    categories,
    pools: Object.fromEntries(pools),
  };
}
