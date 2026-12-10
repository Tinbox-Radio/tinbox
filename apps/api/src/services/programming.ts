import { FeedSource, isFetched } from "@tinbox/bulletins";
import { secretContext, type SecretBox } from "@tinbox/bulletins/ingest";
import { nameKey, newId, type Tx } from "@tinbox/db";
import {
  BREAK_POSITIONS,
  breakType,
  clock,
  clockElement,
  clockElementCategory,
  dayTemplate,
  dayTemplateHour,
  DEFAULT_SCHEDULING_RULES,
  feed,
  schedulingRules,
  specialDay,
  weekDay,
  type BreakPosition,
  type FeedFallback,
  type FeedFreshRule,
  type FeedKind,
} from "@tinbox/db/schema";
import { and, asc, eq, inArray, lt } from "drizzle-orm";
import type { z } from "zod";
import {
  feedRuleIssues,
  takesPassword,
  type BreakTypePatch,
  type ClockBody,
  type ClockElement,
  type DayTemplateBody,
  type FeedPatch,
  type NewBreakType,
  type NewFeed,
  type RulesBody,
  type Start,
} from "../schemas-programming.ts";

/**
 * A station's programming: clocks, the feeds and break types they place, day templates, the week
 * and the rules. Every function takes the station and never reaches past it.
 */

type StartJson = z.output<typeof Start>;
export type ElementJson = z.output<typeof ClockElement>;

export interface ClockJson {
  id: string;
  name: string;
  archived: boolean;
  elements: ElementJson[];
  createdAt: string;
  updatedAt: string;
}

type ClockRow = typeof clock.$inferSelect;
type ElementRow = typeof clockElement.$inferSelect;

const startOf = (row: Pick<ElementRow, "startKind" | "startOffsetMs">): StartJson =>
  row.startKind === "follow" || row.startOffsetMs === null
    ? { kind: "follow" }
    : { kind: row.startKind, offsetMs: row.startOffsetMs };

function elementJson(row: ElementRow, categoryIds: string[]): ElementJson | null {
  const start = startOf(row);
  if (row.kind === "category") return { kind: "category", categoryIds, start };
  if (row.kind === "item" && row.itemId !== null) return { kind: "item", itemId: row.itemId, start };
  if (row.kind === "bulletin" && row.feedId !== null) return { kind: "bulletin", feedId: row.feedId, start };
  if (row.kind === "break" && row.breakTypeId !== null) {
    return { kind: "break", breakTypeId: row.breakTypeId, start };
  }
  return null;
}

/** The station's clocks with their elements, by name. `ids` narrows it to those clocks. */
export async function readClocks(
  tx: Tx,
  orgId: string,
  stationId: string,
  ids?: readonly string[],
): Promise<ClockJson[]> {
  if (ids?.length === 0) return [];
  const rows = await tx
    .select()
    .from(clock)
    .where(and(eq(clock.orgId, orgId), eq(clock.stationId, stationId), ids ? inArray(clock.id, [...ids]) : undefined))
    .orderBy(asc(clock.nameKey));
  if (rows.length === 0) return [];
  const clockIds = rows.map((row) => row.id);
  const elements = await tx
    .select()
    .from(clockElement)
    .where(and(eq(clockElement.orgId, orgId), inArray(clockElement.clockId, clockIds)))
    .orderBy(asc(clockElement.clockId), asc(clockElement.position));
  const categories = await tx
    .select({ elementId: clockElementCategory.elementId, categoryId: clockElementCategory.categoryId })
    .from(clockElementCategory)
    .innerJoin(
      clockElement,
      and(eq(clockElement.orgId, clockElementCategory.orgId), eq(clockElement.id, clockElementCategory.elementId)),
    )
    .where(and(eq(clockElementCategory.orgId, orgId), inArray(clockElement.clockId, clockIds)))
    .orderBy(asc(clockElementCategory.categoryId));
  const categoriesOf = new Map<string, string[]>();
  for (const row of categories) {
    const list = categoriesOf.get(row.elementId);
    if (list) list.push(row.categoryId);
    else categoriesOf.set(row.elementId, [row.categoryId]);
  }
  const elementsOf = new Map<string, ElementJson[]>();
  for (const row of elements) {
    const json = elementJson(row, categoriesOf.get(row.id) ?? []);
    if (!json) continue;
    const list = elementsOf.get(row.clockId);
    if (list) list.push(json);
    else elementsOf.set(row.clockId, [json]);
  }
  return rows.map((row: ClockRow): ClockJson => ({
    id: row.id,
    name: row.name,
    archived: row.archivedAt !== null,
    elements: elementsOf.get(row.id) ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function readClock(tx: Tx, orgId: string, stationId: string, clockId: string): Promise<ClockJson | null> {
  const [found] = await readClocks(tx, orgId, stationId, [clockId]);
  return found ?? null;
}

type ClockInput = z.output<typeof ClockBody>;

async function writeElements(
  tx: Tx,
  orgId: string,
  stationId: string,
  clockId: string,
  elements: readonly ElementJson[],
): Promise<void> {
  if (elements.length === 0) return;
  const rows = elements.map((element, position) => ({
    id: newId("clockElement"),
    orgId,
    stationId,
    clockId,
    position,
    kind: element.kind,
    itemId: element.kind === "item" ? element.itemId : null,
    feedId: element.kind === "bulletin" ? element.feedId : null,
    breakTypeId: element.kind === "break" ? element.breakTypeId : null,
    startKind: element.start.kind,
    startOffsetMs: element.start.kind === "follow" ? null : element.start.offsetMs,
  }));
  await tx.insert(clockElement).values(rows);
  const links = elements.flatMap((element, position) =>
    element.kind === "category"
      ? element.categoryIds.map((categoryId) => ({ orgId, elementId: rows[position]?.id ?? "", categoryId }))
      : [],
  );
  if (links.length > 0) await tx.insert(clockElementCategory).values(links);
}

export async function createClock(
  tx: Tx,
  orgId: string,
  stationId: string,
  body: ClockInput,
  now: Date,
): Promise<ClockJson> {
  const id = newId("clock");
  await tx.insert(clock).values({
    id,
    orgId,
    stationId,
    name: body.name,
    nameKey: nameKey(body.name),
    archivedAt: body.archived ? now : null,
    createdAt: now,
    updatedAt: now,
  });
  await writeElements(tx, orgId, stationId, id, body.elements);
  const made = await readClock(tx, orgId, stationId, id);
  if (!made) throw new Error("the new clock cannot be read back");
  return made;
}

export interface Change<T> {
  before: T;
  after: T;
}

export async function replaceClock(
  tx: Tx,
  orgId: string,
  stationId: string,
  clockId: string,
  body: ClockInput,
  now: Date,
): Promise<Change<ClockJson> | null> {
  const [row] = await tx
    .select()
    .from(clock)
    .where(and(eq(clock.orgId, orgId), eq(clock.stationId, stationId), eq(clock.id, clockId)))
    .for("update");
  if (!row) return null;
  const before = await readClock(tx, orgId, stationId, clockId);
  if (!before) return null;
  await tx
    .update(clock)
    .set({
      name: body.name,
      nameKey: nameKey(body.name),
      archivedAt: body.archived ? (row.archivedAt ?? now) : null,
      updatedAt: now,
    })
    .where(eq(clock.id, clockId));
  await tx.delete(clockElement).where(and(eq(clockElement.orgId, orgId), eq(clockElement.clockId, clockId)));
  await writeElements(tx, orgId, stationId, clockId, body.elements);
  const after = await readClock(tx, orgId, stationId, clockId);
  return after ? { before, after } : null;
}

export async function deleteClock(
  tx: Tx,
  orgId: string,
  stationId: string,
  clockId: string,
): Promise<ClockJson | null> {
  const before = await readClock(tx, orgId, stationId, clockId);
  if (!before) return null;
  await tx.delete(clock).where(and(eq(clock.orgId, orgId), eq(clock.stationId, stationId), eq(clock.id, clockId)));
  return before;
}

export interface FeedJson {
  id: string;
  name: string;
  kind: FeedKind;
  expectedMs: number;
  introItemId: string | null;
  outroItemId: string | null;
  sourcePath: string | null;
  /**
   * How the bulletin arrives. Only who may change the programming sees where from: an address
   * someone shared is a key to the file. Everyone else sees the kind.
   */
  source: FeedSource | { kind: FeedSource["kind"] };
  /** Whether a password is kept for the source. The password itself never leaves. */
  hasPassword: boolean;
  checkEveryMin: number;
  freshRule: FeedFreshRule;
  maxAgeMin: number | null;
  leadMin: number;
  fallback: FeedFallback;
  fallbackItemId: string | null;
  archived: boolean;
}

type FeedRow = typeof feed.$inferSelect;

/** A feed's source as stored; a row that somehow holds nonsense reads as "people upload". */
export const sourceOf = (row: Pick<FeedRow, "source">): FeedSource =>
  FeedSource.safeParse(row.source).data ?? { kind: "upload" };

const feedJson = (row: FeedRow, full: boolean): FeedJson => {
  const source = sourceOf(row);
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    expectedMs: row.expectedMs,
    introItemId: row.introItemId,
    outroItemId: row.outroItemId,
    sourcePath: row.sourcePath,
    source: full ? source : { kind: source.kind },
    hasPassword: row.sourceSecret !== null,
    checkEveryMin: row.checkEveryMin,
    freshRule: row.freshRule,
    maxAgeMin: row.maxAgeMin,
    leadMin: row.leadMin,
    fallback: row.fallback,
    fallbackItemId: row.fallbackItemId,
    archived: row.archivedAt !== null,
  };
};

/** A station's feeds by name. `full` adds where each source is read from. */
export async function listFeeds(tx: Tx, orgId: string, stationId: string, full = false): Promise<FeedJson[]> {
  const rows = await tx
    .select()
    .from(feed)
    .where(and(eq(feed.orgId, orgId), eq(feed.stationId, stationId)))
    .orderBy(asc(feed.nameKey));
  return rows.map((row) => feedJson(row, full));
}

/** A source that is read for the first time, or again after a change, starts with a clean record. */
const freshCheck = (source: FeedSource, now: Date) => ({
  checkedAt: null,
  checkOutcome: null,
  checkError: null,
  failuresInRow: 0,
  failingSince: null,
  sourceState: null,
  nextCheckAt: isFetched(source) ? now : null,
});

export async function createFeed(
  tx: Tx,
  orgId: string,
  stationId: string,
  body: z.output<typeof NewFeed>,
  now: Date,
  secrets: SecretBox,
): Promise<FeedJson> {
  const id = newId("feed");
  const [row] = await tx
    .insert(feed)
    .values({
      id,
      orgId,
      stationId,
      name: body.name,
      nameKey: nameKey(body.name),
      kind: body.kind,
      expectedMs: body.expectedMs,
      introItemId: body.introItemId,
      outroItemId: body.outroItemId,
      source: body.source,
      sourceSecret: body.password ? await secrets.seal(body.password, secretContext(orgId, id)) : null,
      checkEveryMin: body.checkEveryMin,
      freshRule: body.freshRule,
      maxAgeMin: body.maxAgeMin,
      leadMin: body.leadMin,
      fallback: body.fallback,
      fallbackItemId: body.fallbackItemId,
      ...freshCheck(body.source, now),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("insert returned no row");
  return feedJson(row, true);
}

/**
 * Is this still the place the password was given for? The same server and account, whatever the
 * file: a password is never sent on to a new address by changing the address alone.
 */
function samePlace(before: FeedSource, after: FeedSource): boolean {
  if (before.kind === "ftp" && after.kind === "ftp") {
    return before.host === after.host && before.port === after.port && before.username === after.username;
  }
  if (before.kind === "http" && after.kind === "http") {
    return new URL(before.url).origin === new URL(after.url).origin && before.username === after.username;
  }
  return false;
}

export type FeedChange = Change<FeedJson> | { issues: { path: string; message: string }[] };

export async function updateFeed(
  tx: Tx,
  orgId: string,
  stationId: string,
  feedId: string,
  body: z.output<typeof FeedPatch>,
  now: Date,
  secrets: SecretBox,
): Promise<FeedChange | null> {
  const where = and(eq(feed.orgId, orgId), eq(feed.stationId, stationId), eq(feed.id, feedId));
  const [before] = await tx.select().from(feed).where(where).for("update");
  if (!before) return null;
  const name = body.name ?? before.name;
  const was = sourceOf(before);
  const source = body.source ?? was;
  const freshRule = body.freshRule ?? before.freshRule;
  const fallback = body.fallback ?? before.fallback;
  // A value that belongs to the rule left behind goes with it, unless the change says otherwise.
  const maxAgeMin = body.maxAgeMin === undefined ? (freshRule === "max_age" ? before.maxAgeMin : null) : body.maxAgeMin;
  const fallbackItemId =
    body.fallbackItemId === undefined ? (fallback === "item" ? before.fallbackItemId : null) : body.fallbackItemId;
  const issues = feedRuleIssues({ source, password: body.password, freshRule, maxAgeMin, fallback, fallbackItemId });
  if (issues.length > 0) return { issues };

  let sourceSecret = before.sourceSecret;
  if (body.password !== undefined) {
    sourceSecret = body.password === null ? null : await secrets.seal(body.password, secretContext(orgId, feedId));
  } else if (!takesPassword(source) || !samePlace(was, source)) {
    sourceSecret = null;
  }
  const sourceChanged = JSON.stringify(source) !== JSON.stringify(was) || sourceSecret !== before.sourceSecret;
  const checkEveryMin = body.checkEveryMin ?? before.checkEveryMin;
  // A source that is to be read more or less often starts its new rhythm now.
  const rhythmChanged = checkEveryMin !== before.checkEveryMin && isFetched(source);

  const [after] = await tx
    .update(feed)
    .set({
      name,
      nameKey: nameKey(name),
      kind: body.kind ?? before.kind,
      expectedMs: body.expectedMs ?? before.expectedMs,
      introItemId: body.introItemId === undefined ? before.introItemId : body.introItemId,
      outroItemId: body.outroItemId === undefined ? before.outroItemId : body.outroItemId,
      source,
      sourceSecret,
      checkEveryMin,
      freshRule,
      maxAgeMin,
      leadMin: body.leadMin ?? before.leadMin,
      fallback,
      fallbackItemId,
      ...(rhythmChanged && { nextCheckAt: now }),
      ...(sourceChanged && freshCheck(source, now)),
      archivedAt: body.archived === undefined ? before.archivedAt : body.archived ? (before.archivedAt ?? now) : null,
      updatedAt: now,
    })
    .where(where)
    .returning();
  return after ? { before: feedJson(before, true), after: feedJson(after, true) } : null;
}

export async function deleteFeed(tx: Tx, orgId: string, stationId: string, feedId: string): Promise<FeedJson | null> {
  const [gone] = await tx
    .delete(feed)
    .where(and(eq(feed.orgId, orgId), eq(feed.stationId, stationId), eq(feed.id, feedId)))
    .returning();
  return gone ? feedJson(gone, true) : null;
}

export interface BreakTypeJson {
  id: string;
  name: string;
  expectedMs: number;
  maxSpots: number | null;
  maxMs: number | null;
  openItemId: string | null;
  closeItemId: string | null;
  /** The places in the break a campaign may ask for by name. */
  positions: BreakPosition[];
  /** The ad source that fills its breaks; null when Tinbox plans them from campaigns. */
  adSourceId: string | null;
  archived: boolean;
}

type BreakTypeRow = typeof breakType.$inferSelect;

const breakTypeJson = (row: BreakTypeRow): BreakTypeJson => ({
  id: row.id,
  name: row.name,
  expectedMs: row.expectedMs,
  maxSpots: row.maxSpots,
  maxMs: row.maxMs,
  openItemId: row.openItemId,
  closeItemId: row.closeItemId,
  positions: BREAK_POSITIONS.filter((position) => row.positions.includes(position)),
  adSourceId: row.adSourceId,
  archived: row.archivedAt !== null,
});

export async function listBreakTypes(tx: Tx, orgId: string, stationId: string): Promise<BreakTypeJson[]> {
  const rows = await tx
    .select()
    .from(breakType)
    .where(and(eq(breakType.orgId, orgId), eq(breakType.stationId, stationId)))
    .orderBy(asc(breakType.nameKey));
  return rows.map(breakTypeJson);
}

export async function createBreakType(
  tx: Tx,
  orgId: string,
  stationId: string,
  body: z.output<typeof NewBreakType>,
  now: Date,
): Promise<BreakTypeJson> {
  const [row] = await tx
    .insert(breakType)
    .values({
      id: newId("breakType"),
      orgId,
      stationId,
      name: body.name,
      nameKey: nameKey(body.name),
      expectedMs: body.expectedMs,
      maxSpots: body.maxSpots,
      maxMs: body.maxMs,
      openItemId: body.openItemId,
      closeItemId: body.closeItemId,
      positions: body.positions,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("insert returned no row");
  return breakTypeJson(row);
}

export async function updateBreakType(
  tx: Tx,
  orgId: string,
  stationId: string,
  breakTypeId: string,
  body: z.output<typeof BreakTypePatch>,
  now: Date,
): Promise<Change<BreakTypeJson> | null> {
  const where = and(eq(breakType.orgId, orgId), eq(breakType.stationId, stationId), eq(breakType.id, breakTypeId));
  const [before] = await tx.select().from(breakType).where(where).for("update");
  if (!before) return null;
  const name = body.name ?? before.name;
  const [after] = await tx
    .update(breakType)
    .set({
      name,
      nameKey: nameKey(name),
      expectedMs: body.expectedMs ?? before.expectedMs,
      maxSpots: body.maxSpots === undefined ? before.maxSpots : body.maxSpots,
      maxMs: body.maxMs === undefined ? before.maxMs : body.maxMs,
      openItemId: body.openItemId === undefined ? before.openItemId : body.openItemId,
      closeItemId: body.closeItemId === undefined ? before.closeItemId : body.closeItemId,
      positions: body.positions ?? before.positions,
      archivedAt: body.archived === undefined ? before.archivedAt : body.archived ? (before.archivedAt ?? now) : null,
      updatedAt: now,
    })
    .where(where)
    .returning();
  return after ? { before: breakTypeJson(before), after: breakTypeJson(after) } : null;
}

export async function deleteBreakType(
  tx: Tx,
  orgId: string,
  stationId: string,
  breakTypeId: string,
): Promise<BreakTypeJson | null> {
  const [gone] = await tx
    .delete(breakType)
    .where(and(eq(breakType.orgId, orgId), eq(breakType.stationId, stationId), eq(breakType.id, breakTypeId)))
    .returning();
  return gone ? breakTypeJson(gone) : null;
}

export interface DayTemplateJson {
  id: string;
  name: string;
  /** The clock of each hour from 00:00 to 23:00; null for an hour without one. */
  hours: (string | null)[];
}

const NO_HOURS: readonly null[] = Array.from({ length: 24 }, () => null);

export async function readDayTemplates(
  tx: Tx,
  orgId: string,
  stationId: string,
  ids?: readonly string[],
): Promise<DayTemplateJson[]> {
  if (ids?.length === 0) return [];
  const rows = await tx
    .select()
    .from(dayTemplate)
    .where(
      and(
        eq(dayTemplate.orgId, orgId),
        eq(dayTemplate.stationId, stationId),
        ids ? inArray(dayTemplate.id, [...ids]) : undefined,
      ),
    )
    .orderBy(asc(dayTemplate.nameKey));
  if (rows.length === 0) return [];
  const hours = await tx
    .select()
    .from(dayTemplateHour)
    .where(
      and(
        eq(dayTemplateHour.orgId, orgId),
        inArray(
          dayTemplateHour.templateId,
          rows.map((row) => row.id),
        ),
      ),
    );
  const byTemplate = new Map<string, (string | null)[]>(rows.map((row) => [row.id, [...NO_HOURS]]));
  for (const row of hours) {
    const list = byTemplate.get(row.templateId);
    if (list && row.hour >= 0 && row.hour < 24) list[row.hour] = row.clockId;
  }
  return rows.map((row) => ({ id: row.id, name: row.name, hours: byTemplate.get(row.id) ?? [...NO_HOURS] }));
}

type DayTemplateInput = z.output<typeof DayTemplateBody>;

async function writeHours(
  tx: Tx,
  orgId: string,
  stationId: string,
  templateId: string,
  hours: readonly (string | null)[],
): Promise<void> {
  const rows = hours.flatMap((clockId, hour) =>
    clockId === null ? [] : [{ orgId, stationId, templateId, hour, clockId }],
  );
  if (rows.length > 0) await tx.insert(dayTemplateHour).values(rows);
}

export async function createDayTemplate(
  tx: Tx,
  orgId: string,
  stationId: string,
  body: DayTemplateInput,
  now: Date,
): Promise<DayTemplateJson> {
  const id = newId("dayTemplate");
  await tx
    .insert(dayTemplate)
    .values({ id, orgId, stationId, name: body.name, nameKey: nameKey(body.name), createdAt: now, updatedAt: now });
  await writeHours(tx, orgId, stationId, id, body.hours);
  return { id, name: body.name, hours: [...body.hours] };
}

export async function replaceDayTemplate(
  tx: Tx,
  orgId: string,
  stationId: string,
  templateId: string,
  body: DayTemplateInput,
  now: Date,
): Promise<Change<DayTemplateJson> | null> {
  const where = and(eq(dayTemplate.orgId, orgId), eq(dayTemplate.stationId, stationId), eq(dayTemplate.id, templateId));
  const [row] = await tx.select().from(dayTemplate).where(where).for("update");
  if (!row) return null;
  const [before] = await readDayTemplates(tx, orgId, stationId, [templateId]);
  if (!before) return null;
  await tx
    .update(dayTemplate)
    .set({ name: body.name, nameKey: nameKey(body.name), updatedAt: now })
    .where(where);
  await tx
    .delete(dayTemplateHour)
    .where(and(eq(dayTemplateHour.orgId, orgId), eq(dayTemplateHour.templateId, templateId)));
  await writeHours(tx, orgId, stationId, templateId, body.hours);
  return { before, after: { id: templateId, name: body.name, hours: [...body.hours] } };
}

/** A day template as it was removed, with the special days that went with it. */
export interface GoneDayTemplate extends DayTemplateJson {
  /** The special days before `today` that named it, earliest first. */
  pastDays: string[];
}

/**
 * Removes a day template nothing plays any more. The special days that are over go with it:
 * nothing is planned for them and nobody is shown them, so nobody could take them out first.
 * The week or a special day from `today` on still holds it: the database refuses that.
 */
export async function deleteDayTemplate(
  tx: Tx,
  orgId: string,
  stationId: string,
  templateId: string,
  today: string,
): Promise<GoneDayTemplate | null> {
  const [before] = await readDayTemplates(tx, orgId, stationId, [templateId]);
  if (!before) return null;
  const over = await tx
    .delete(specialDay)
    .where(
      and(
        eq(specialDay.orgId, orgId),
        eq(specialDay.stationId, stationId),
        eq(specialDay.templateId, templateId),
        lt(specialDay.day, today),
      ),
    )
    .returning({ day: specialDay.day });
  await tx
    .delete(dayTemplate)
    .where(and(eq(dayTemplate.orgId, orgId), eq(dayTemplate.stationId, stationId), eq(dayTemplate.id, templateId)));
  return { ...before, pastDays: over.map((row) => row.day).toSorted() };
}

export interface WeekJson {
  /** The day template of Monday to Sunday; null for a weekday without one. */
  days: (string | null)[];
}

export async function readWeek(tx: Tx, orgId: string, stationId: string): Promise<WeekJson> {
  const rows = await tx
    .select()
    .from(weekDay)
    .where(and(eq(weekDay.orgId, orgId), eq(weekDay.stationId, stationId)));
  const days: (string | null)[] = Array.from({ length: 7 }, () => null);
  for (const row of rows) {
    if (row.weekday >= 1 && row.weekday <= 7) days[row.weekday - 1] = row.templateId;
  }
  return { days };
}

export async function writeWeek(
  tx: Tx,
  orgId: string,
  stationId: string,
  days: readonly (string | null)[],
): Promise<Change<WeekJson>> {
  const before = await readWeek(tx, orgId, stationId);
  await tx.delete(weekDay).where(and(eq(weekDay.orgId, orgId), eq(weekDay.stationId, stationId)));
  const rows = days.flatMap((templateId, index) =>
    templateId === null ? [] : [{ orgId, stationId, weekday: index + 1, templateId }],
  );
  if (rows.length > 0) await tx.insert(weekDay).values(rows);
  return { before, after: { days: [...days] } };
}

export interface SpecialDayJson {
  day: string;
  templateId: string;
}

export async function listSpecialDays(tx: Tx, orgId: string, stationId: string): Promise<SpecialDayJson[]> {
  const rows = await tx
    .select({ day: specialDay.day, templateId: specialDay.templateId })
    .from(specialDay)
    .where(and(eq(specialDay.orgId, orgId), eq(specialDay.stationId, stationId)))
    .orderBy(asc(specialDay.day));
  return rows;
}

export async function putSpecialDay(
  tx: Tx,
  orgId: string,
  stationId: string,
  day: string,
  templateId: string,
): Promise<{ before: SpecialDayJson | null; after: SpecialDayJson }> {
  const where = and(eq(specialDay.orgId, orgId), eq(specialDay.stationId, stationId), eq(specialDay.day, day));
  const [before] = await tx
    .select({ day: specialDay.day, templateId: specialDay.templateId })
    .from(specialDay)
    .where(where);
  await tx
    .insert(specialDay)
    .values({ orgId, stationId, day, templateId })
    .onConflictDoUpdate({ target: [specialDay.stationId, specialDay.day], set: { templateId } });
  return { before: before ?? null, after: { day, templateId } };
}

export async function deleteSpecialDay(
  tx: Tx,
  orgId: string,
  stationId: string,
  day: string,
): Promise<SpecialDayJson | null> {
  const [gone] = await tx
    .delete(specialDay)
    .where(and(eq(specialDay.orgId, orgId), eq(specialDay.stationId, stationId), eq(specialDay.day, day)))
    .returning({ day: specialDay.day, templateId: specialDay.templateId });
  return gone ?? null;
}

export type RulesJson = z.output<typeof RulesBody>;

/** What a station plays by until it says otherwise. */
export const DEFAULT_RULES: RulesJson = DEFAULT_SCHEDULING_RULES;

export async function readRules(tx: Tx, orgId: string, stationId: string): Promise<RulesJson> {
  const [row] = await tx
    .select()
    .from(schedulingRules)
    .where(and(eq(schedulingRules.orgId, orgId), eq(schedulingRules.stationId, stationId)));
  if (!row) return DEFAULT_RULES;
  return {
    artistSeparationMin: row.artistSeparationMin,
    titleSeparationMin: row.titleSeparationMin,
    rotationSpreadPct: row.rotationSpreadPct,
    enforceDayParts: row.enforceDayParts,
  };
}

export async function writeRules(
  tx: Tx,
  orgId: string,
  stationId: string,
  rules: RulesJson,
  now: Date,
): Promise<Change<RulesJson>> {
  const before = await readRules(tx, orgId, stationId);
  await tx
    .insert(schedulingRules)
    .values({ orgId, stationId, ...rules, updatedAt: now })
    .onConflictDoUpdate({ target: schedulingRules.stationId, set: { ...rules, updatedAt: now } });
  return { before, after: rules };
}
