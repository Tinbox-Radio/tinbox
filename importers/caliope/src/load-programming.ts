import { inOrder, nameKey, newId, type Db, type Tx } from "@tinbox/db";
import {
  auditLog,
  breakType,
  clock,
  clockElement,
  clockElementCategory,
  dayTemplate,
  dayTemplateHour,
  DEFAULT_SCHEDULING_RULES,
  feed,
  play,
  schedulingRules,
  station,
  weekDay,
} from "@tinbox/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { chunks, inImport, Links, Notes, SOURCE, tally, type NoteOf, type Tally } from "./links.ts";
import {
  mapProgramming,
  type MappedElement,
  type MappedProgramming,
  type MappedStart,
  type ProgrammingNoteCode,
} from "./map-programming.ts";
import { distinctNames } from "./map.ts";
import type { CaliopeCategory, CaliopePlay, CaliopeProgramming } from "./model.ts";

/**
 * Writes Caliope's clocks, day templates, week and play log into one Tinbox station, in one
 * transaction. The library is imported first: clocks name its items and categories.
 *
 * Running it again changes only what changed in Caliope. Until the station has switched, Caliope
 * is the master for clocks, templates, the week and the feeds and break types its clocks use.
 * The station's rules are set once and then left to the station.
 */

export type ProgrammingNote = NoteOf<
  | ProgrammingNoteCode
  | "unknown_item"
  | "unknown_category"
  | "unknown_clock"
  | "start_out_of_order"
  | "separation_not_imported"
  | "play_of_unknown_item"
>;

export interface ProgrammingReport {
  /** True when nothing was written: the report says what would happen. */
  dryRun: boolean;
  /** `archived`: imported earlier, and Caliope no longer has it. */
  feeds: Tally & { archived: number };
  breakTypes: Tally & { archived: number };
  clocks: Tally & { archived: number };
  dayTemplates: Tally;
  week: "set" | "unchanged";
  /** `set`: the station had no rules yet. `kept`: it has its own. */
  rules: "set" | "kept";
  /** `known`: brought in by an earlier run. */
  plays: { added: number; known: number };
  notes: ProgrammingNote[];
}

export interface ProgrammingSource {
  programming: CaliopeProgramming;
  /** Caliope's categories, as the library import read them. */
  categories: readonly CaliopeCategory[];
  /** The play log in pages; leave out to bring in no plays. */
  plays?: AsyncIterable<CaliopePlay[]>;
}

export interface ProgrammingOptions {
  now: Date;
  /** Do everything, report, then roll back. */
  dryRun?: boolean;
  /** Names for the break types of ad blocks; blocks given the same name share one break type. */
  breakNames?: ReadonlyMap<number, string>;
}

type Notebook = Notes<ProgrammingNote["code"]>;

interface Context {
  tx: Tx;
  orgId: string;
  stationId: string;
  now: Date;
  links: Links;
  notes: Notebook;
  report: ProgrammingReport;
  /** Caliope id (as text) to Tinbox id, from the library import. */
  itemOf: ReadonlyMap<string, string>;
  categoryOf: ReadonlyMap<string, string>;
}

/** A named row at the station that an import can take over: by its link first, then by its name. */
interface Named {
  id: string;
  nameKey: string;
}

function finder<Row extends Named>(existing: readonly Row[]) {
  const byId = new Map(existing.map((row) => [row.id, row]));
  const byKey = new Map(existing.map((row) => [row.nameKey, row]));
  const claimed = new Set<string>();
  return (linkedId: string | undefined, key: string): Row | undefined => {
    const linked = byId.get(linkedId ?? "");
    const sameName = byKey.get(key);
    const found = linked ?? (sameName && !claimed.has(sameName.id) ? sameName : undefined);
    if (found) claimed.add(found.id);
    return found;
  };
}

const count = (target: Tally, found: unknown, same: boolean): void => {
  if (!found) target.created++;
  else if (same) target.unchanged++;
  else target.updated++;
};

async function importFeeds(c: Context, mapped: MappedProgramming): Promise<Map<number, string>> {
  const own = and(eq(feed.orgId, c.orgId), eq(feed.stationId, c.stationId));
  const existing = await c.tx.select().from(feed).where(own);
  const find = finder(existing);
  const names = distinctNames(mapped.feeds.map((entry) => ({ id: entry.commandId, name: entry.name })));
  const idOf = new Map<number, string>();
  const writes: (() => Promise<unknown>)[] = [];

  const itemFor = (id: number | null, feedName: string): string | null => {
    if (id === null) return null;
    const found = c.itemOf.get(String(id));
    if (!found) c.notes.add("unknown_item", `item ${id} around "${feedName}"`);
    return found ?? null;
  };

  for (const source of mapped.feeds) {
    const name = names.get(source.commandId) ?? source.name;
    const found = find(c.links.get("feed", source.commandId)?.entityId, nameKey(name));
    const values = {
      name,
      nameKey: nameKey(name),
      kind: source.kind,
      expectedMs: source.expectedMs,
      sourcePath: source.sourcePath,
      introItemId: itemFor(source.introItemId, name),
      outroItemId: itemFor(source.outroItemId, name),
      archivedAt: null,
    };
    const id = found?.id ?? newId("feed");
    idOf.set(source.commandId, id);
    c.links.set("feed", source.commandId, id);
    const same =
      found !== undefined &&
      found.name === values.name &&
      found.kind === values.kind &&
      found.expectedMs === values.expectedMs &&
      found.sourcePath === values.sourcePath &&
      found.introItemId === values.introItemId &&
      found.outroItemId === values.outroItemId &&
      found.archivedAt === null;
    count(c.report.feeds, found, same);
    if (same) continue;
    writes.push(() =>
      found
        ? c.tx
            .update(feed)
            .set({ ...values, updatedAt: c.now })
            .where(eq(feed.id, id))
        : c.tx.insert(feed).values({ ...values, id, orgId: c.orgId, stationId: c.stationId, createdAt: c.now }),
    );
  }

  const kept = new Set(idOf.values());
  const gone = existing.filter(
    (row) => row.archivedAt === null && !kept.has(row.id) && c.links.entities("feed").has(row.id),
  );
  if (gone.length > 0) {
    c.report.feeds.archived = gone.length;
    writes.push(() =>
      c.tx
        .update(feed)
        .set({ archivedAt: c.now })
        .where(
          and(
            own,
            inArray(
              feed.id,
              gone.map((row) => row.id),
            ),
          ),
        ),
    );
  }
  await inOrder(writes);
  return idOf;
}

async function importBreakTypes(c: Context, mapped: MappedProgramming): Promise<Map<number, string>> {
  const own = and(eq(breakType.orgId, c.orgId), eq(breakType.stationId, c.stationId));
  const existing = await c.tx.select().from(breakType).where(own);
  const find = finder(existing);
  const idOf = new Map<number, string>();
  /** Blocks that were given the same name are one break type. */
  const byKey = new Map<string, string>();
  const writes: (() => Promise<unknown>)[] = [];

  for (const source of mapped.breakTypes) {
    const key = nameKey(source.name);
    const shared = byKey.get(key);
    if (shared) {
      idOf.set(source.block, shared);
      c.links.set("break_type", source.block, shared);
      continue;
    }
    const found = find(c.links.get("break_type", source.block)?.entityId, key);
    const values = { name: source.name, nameKey: key, expectedMs: source.expectedMs, archivedAt: null };
    const id = found?.id ?? newId("breakType");
    byKey.set(key, id);
    idOf.set(source.block, id);
    c.links.set("break_type", source.block, id);
    const same =
      found !== undefined &&
      found.name === values.name &&
      found.expectedMs === values.expectedMs &&
      found.archivedAt === null;
    count(c.report.breakTypes, found, same);
    if (same) continue;
    writes.push(() =>
      found
        ? c.tx
            .update(breakType)
            .set({ ...values, updatedAt: c.now })
            .where(eq(breakType.id, id))
        : c.tx.insert(breakType).values({ ...values, id, orgId: c.orgId, stationId: c.stationId, createdAt: c.now }),
    );
  }

  const kept = new Set(idOf.values());
  const gone = existing.filter(
    (row) => row.archivedAt === null && !kept.has(row.id) && c.links.entities("break_type").has(row.id),
  );
  if (gone.length > 0) {
    c.report.breakTypes.archived = gone.length;
    writes.push(() =>
      c.tx
        .update(breakType)
        .set({ archivedAt: c.now })
        .where(
          and(
            own,
            inArray(
              breakType.id,
              gone.map((row) => row.id),
            ),
          ),
        ),
    );
  }
  await inOrder(writes);
  return idOf;
}

/** A clock element in Tinbox ids, in the one shape that stored and wanted elements are compared in. */
interface Element {
  kind: "category" | "item" | "bulletin" | "break";
  itemId: string | null;
  feedId: string | null;
  breakTypeId: string | null;
  categoryIds: string[];
  startKind: MappedStart["kind"];
  startOffsetMs: number | null;
}

const NOTHING = { itemId: null, feedId: null, breakTypeId: null, categoryIds: [] as string[] };

/** A clock's elements as one text, the same for the same elements however they were built. */
const written = (elements: readonly Element[]): string =>
  JSON.stringify(
    elements.map((element) => [
      element.kind,
      element.itemId,
      element.feedId,
      element.breakTypeId,
      element.categoryIds,
      element.startKind,
      element.startOffsetMs,
    ]),
  );

/** Turns a clock's mapped elements into Tinbox's, leaving out what the library does not have. */
function elementsOf(
  c: Context,
  where: string,
  elements: readonly MappedElement[],
  feedOf: ReadonlyMap<number, string>,
  breakTypeOf: ReadonlyMap<number, string>,
): Element[] {
  const out: Element[] = [];
  /** The start of an element that was left out passes to the one after it. */
  let carried: MappedStart | null = null;
  let anchoredAt = -1;
  for (const element of elements) {
    let named: Omit<Element, "startKind" | "startOffsetMs"> | null = null;
    if (element.kind === "item") {
      const itemId = c.itemOf.get(String(element.itemId));
      if (itemId) named = { ...NOTHING, kind: "item", itemId };
      else c.notes.add("unknown_item", `item ${element.itemId} in ${where}`);
    } else if (element.kind === "category") {
      const categoryIds = element.categoryIds.flatMap((id) => c.categoryOf.get(String(id)) ?? []).toSorted();
      if (categoryIds.length > 0) named = { ...NOTHING, kind: "category", categoryIds };
      else c.notes.add("unknown_category", `category ${element.categoryIds.join(", ")} in ${where}`);
    } else if (element.kind === "bulletin") {
      const feedId = feedOf.get(element.commandId);
      if (feedId) named = { ...NOTHING, kind: "bulletin", feedId };
    } else {
      const breakTypeId = breakTypeOf.get(element.block);
      if (breakTypeId) named = { ...NOTHING, kind: "break", breakTypeId };
    }
    let start: MappedStart = element.start.kind === "follow" ? (carried ?? element.start) : element.start;
    if (!named) {
      carried = start.kind === "follow" ? carried : start;
      continue;
    }
    carried = null;
    // Tinbox wants each fixed or soft start later than the one before it.
    if (start.kind !== "follow") {
      if (start.offsetMs <= anchoredAt) {
        c.notes.add("start_out_of_order", where);
        start = { kind: "follow" };
      } else {
        anchoredAt = start.offsetMs;
      }
    }
    out.push({ ...named, startKind: start.kind, startOffsetMs: start.kind === "follow" ? null : start.offsetMs });
  }
  return out;
}

async function importClocks(
  c: Context,
  mapped: MappedProgramming,
  feedOf: ReadonlyMap<number, string>,
  breakTypeOf: ReadonlyMap<number, string>,
): Promise<Map<number, string>> {
  const own = and(eq(clock.orgId, c.orgId), eq(clock.stationId, c.stationId));
  const existing = await c.tx.select().from(clock).where(own);
  const storedElements = await c.tx
    .select()
    .from(clockElement)
    .where(and(eq(clockElement.orgId, c.orgId), eq(clockElement.stationId, c.stationId)))
    .orderBy(asc(clockElement.clockId), asc(clockElement.position));
  const storedCategories =
    storedElements.length === 0
      ? []
      : await c.tx
          .select({ elementId: clockElementCategory.elementId, categoryId: clockElementCategory.categoryId })
          .from(clockElementCategory)
          .innerJoin(
            clockElement,
            and(
              eq(clockElement.orgId, clockElementCategory.orgId),
              eq(clockElement.id, clockElementCategory.elementId),
            ),
          )
          .where(and(eq(clockElement.orgId, c.orgId), eq(clockElement.stationId, c.stationId)));
  const categoriesOf = new Map<string, string[]>();
  for (const row of storedCategories) {
    const list = categoriesOf.get(row.elementId);
    if (list) list.push(row.categoryId);
    else categoriesOf.set(row.elementId, [row.categoryId]);
  }
  const stored = new Map<string, Element[]>();
  for (const row of storedElements) {
    const element: Element = {
      kind: row.kind,
      itemId: row.itemId,
      feedId: row.feedId,
      breakTypeId: row.breakTypeId,
      categoryIds: (categoriesOf.get(row.id) ?? []).toSorted(),
      startKind: row.startKind,
      startOffsetMs: row.startOffsetMs,
    };
    const list = stored.get(row.clockId);
    if (list) list.push(element);
    else stored.set(row.clockId, [element]);
  }

  const find = finder(existing);
  const names = distinctNames(mapped.clocks.map((entry) => ({ id: entry.id, name: entry.name })));
  const idOf = new Map<number, string>();
  const clockRows: (typeof clock.$inferInsert)[] = [];
  const renamed: (() => Promise<unknown>)[] = [];
  const emptied: string[] = [];
  const elementRows: (typeof clockElement.$inferInsert)[] = [];
  const categoryRows: (typeof clockElementCategory.$inferInsert)[] = [];

  for (const source of mapped.clocks) {
    const name = names.get(source.id) ?? source.name;
    const key = nameKey(name);
    const found = find(c.links.get("clock", source.id)?.entityId, key);
    const id = found?.id ?? newId("clock");
    idOf.set(source.id, id);
    c.links.set("clock", source.id, id);
    const wanted = elementsOf(c, `clock ${source.id} "${name}"`, source.elements, feedOf, breakTypeOf);
    const sameElements = written(stored.get(id) ?? []) === written(wanted);
    const same = found !== undefined && found.name === name && found.archivedAt === null && sameElements;
    count(c.report.clocks, found, same);
    if (same) continue;
    if (!found) {
      clockRows.push({ id, orgId: c.orgId, stationId: c.stationId, name, nameKey: key, createdAt: c.now });
    } else if (found.name !== name || found.archivedAt !== null) {
      renamed.push(() =>
        c.tx.update(clock).set({ name, nameKey: key, archivedAt: null, updatedAt: c.now }).where(eq(clock.id, id)),
      );
    }
    if (sameElements) continue;
    if (found) emptied.push(id);
    for (const [position, element] of wanted.entries()) {
      const elementId = newId("clockElement");
      elementRows.push({
        id: elementId,
        orgId: c.orgId,
        stationId: c.stationId,
        clockId: id,
        position,
        kind: element.kind,
        itemId: element.itemId,
        feedId: element.feedId,
        breakTypeId: element.breakTypeId,
        startKind: element.startKind,
        startOffsetMs: element.startOffsetMs,
      });
      for (const categoryId of element.categoryIds) categoryRows.push({ orgId: c.orgId, elementId, categoryId });
    }
  }

  const kept = new Set(idOf.values());
  const gone = existing.filter(
    (row) => row.archivedAt === null && !kept.has(row.id) && c.links.entities("clock").has(row.id),
  );
  c.report.clocks.archived = gone.length;

  if (clockRows.length > 0) await c.tx.insert(clock).values(clockRows);
  await inOrder(renamed);
  if (emptied.length > 0) await c.tx.delete(clockElement).where(inArray(clockElement.clockId, emptied));
  await inOrder(chunks(elementRows).map((rows) => () => c.tx.insert(clockElement).values(rows)));
  await inOrder(chunks(categoryRows).map((rows) => () => c.tx.insert(clockElementCategory).values(rows)));
  if (gone.length > 0) {
    await c.tx
      .update(clock)
      .set({ archivedAt: c.now, updatedAt: c.now })
      .where(
        and(
          own,
          inArray(
            clock.id,
            gone.map((row) => row.id),
          ),
        ),
      );
  }
  return idOf;
}

async function importTemplates(
  c: Context,
  mapped: MappedProgramming,
  clockOf: ReadonlyMap<number, string>,
): Promise<Map<number, string>> {
  const own = and(eq(dayTemplate.orgId, c.orgId), eq(dayTemplate.stationId, c.stationId));
  const existing = await c.tx.select().from(dayTemplate).where(own);
  const storedHours = await c.tx
    .select()
    .from(dayTemplateHour)
    .where(and(eq(dayTemplateHour.orgId, c.orgId), eq(dayTemplateHour.stationId, c.stationId)));
  const stored = new Map<string, (string | null)[]>();
  for (const row of storedHours) {
    const hours = stored.get(row.templateId) ?? Array.from({ length: 24 }, (): string | null => null);
    hours[row.hour] = row.clockId;
    stored.set(row.templateId, hours);
  }

  const find = finder(existing);
  const names = distinctNames(mapped.templates.map((entry) => ({ id: entry.id, name: entry.name })));
  const idOf = new Map<number, string>();
  const templateRows: (typeof dayTemplate.$inferInsert)[] = [];
  const renamed: (() => Promise<unknown>)[] = [];
  const emptied: string[] = [];
  const hourRows: (typeof dayTemplateHour.$inferInsert)[] = [];

  for (const source of mapped.templates) {
    const name = names.get(source.id) ?? source.name;
    const key = nameKey(name);
    const found = find(c.links.get("day_template", source.id)?.entityId, key);
    const id = found?.id ?? newId("dayTemplate");
    idOf.set(source.id, id);
    c.links.set("day_template", source.id, id);
    const wanted = source.hours.map((clockId, hour): string | null => {
      if (clockId === null) return null;
      const known = clockOf.get(clockId);
      if (!known) c.notes.add("unknown_clock", `clock ${clockId} at ${hour}h in template "${name}"`);
      return known ?? null;
    });
    const before = stored.get(id) ?? Array.from({ length: 24 }, (): string | null => null);
    const sameHours = JSON.stringify(before) === JSON.stringify(wanted);
    const same = found !== undefined && found.name === name && sameHours;
    count(c.report.dayTemplates, found, same);
    if (same) continue;
    if (!found) {
      templateRows.push({ id, orgId: c.orgId, stationId: c.stationId, name, nameKey: key, createdAt: c.now });
    } else if (found.name !== name) {
      renamed.push(() =>
        c.tx.update(dayTemplate).set({ name, nameKey: key, updatedAt: c.now }).where(eq(dayTemplate.id, id)),
      );
    }
    if (sameHours) continue;
    if (found) emptied.push(id);
    for (const [hour, clockId] of wanted.entries()) {
      if (clockId !== null) {
        hourRows.push({ orgId: c.orgId, stationId: c.stationId, templateId: id, hour, clockId });
      }
    }
  }

  if (templateRows.length > 0) await c.tx.insert(dayTemplate).values(templateRows);
  await inOrder(renamed);
  if (emptied.length > 0) await c.tx.delete(dayTemplateHour).where(inArray(dayTemplateHour.templateId, emptied));
  await inOrder(chunks(hourRows).map((rows) => () => c.tx.insert(dayTemplateHour).values(rows)));
  return idOf;
}

async function importWeek(c: Context, mapped: MappedProgramming, templateOf: ReadonlyMap<number, string>) {
  const own = and(eq(weekDay.orgId, c.orgId), eq(weekDay.stationId, c.stationId));
  const existing = await c.tx.select().from(weekDay).where(own);
  const before: (string | null)[] = Array.from({ length: 7 }, () => null);
  for (const row of existing) before[row.weekday - 1] = row.templateId;
  const wanted = mapped.week.map((templateId) => (templateId === null ? null : (templateOf.get(templateId) ?? null)));
  if (JSON.stringify(before) === JSON.stringify(wanted)) return;
  c.report.week = "set";
  await c.tx.delete(weekDay).where(own);
  const rows = wanted.flatMap((templateId, index) =>
    templateId === null ? [] : [{ orgId: c.orgId, stationId: c.stationId, weekday: index + 1, templateId }],
  );
  if (rows.length > 0) await c.tx.insert(weekDay).values(rows);
}

/**
 * A station without rules starts the way Caliope plays: the song that rested longest, and no
 * day parts (checked on Radio Beach's play log: Caliope rotates strictly and plays "Night" items
 * all day). The separations stay Tinbox's own. Caliope's category rules hold numbers for them
 * (3 for artists at Radio Beach), but the play log cannot say what they count: about twelve pairs
 * of songs by one artist play within an hour of each other every day, whatever the rule says.
 */
async function importRules(c: Context, programming: CaliopeProgramming) {
  const [existing] = await c.tx
    .select({ stationId: schedulingRules.stationId })
    .from(schedulingRules)
    .where(and(eq(schedulingRules.orgId, c.orgId), eq(schedulingRules.stationId, c.stationId)));
  if (existing) return;
  c.report.rules = "set";
  const { artistSeparationMin, titleSeparationMin } = DEFAULT_SCHEDULING_RULES;
  await c.tx.insert(schedulingRules).values({
    orgId: c.orgId,
    stationId: c.stationId,
    artistSeparationMin,
    titleSeparationMin,
    rotationSpreadPct: 0,
    enforceDayParts: false,
    updatedAt: c.now,
  });
  if (programming.artistSeparation > 0 || programming.titleSeparation > 0) {
    c.notes.add(
      "separation_not_imported",
      `Caliope: artist ${programming.artistSeparation}, title ${programming.titleSeparation}; ` +
        `Tinbox starts with ${artistSeparationMin} and ${titleSeparationMin} minutes`,
    );
  }
}

const PLAY_CHUNK = 1000;

async function importPlays(c: Context, pages: AsyncIterable<CaliopePlay[]>) {
  for await (const page of pages) {
    const rows = page.flatMap((source): (typeof play.$inferInsert)[] => {
      const itemId = c.itemOf.get(String(source.itemId));
      if (!itemId) {
        c.notes.add("play_of_unknown_item", `item ${source.itemId}`);
        return [];
      }
      return [
        {
          id: newId("play"),
          orgId: c.orgId,
          stationId: c.stationId,
          itemId,
          startedAt: source.startedAt,
          endedAt: source.endedAt,
          source: SOURCE,
          sourceRef: String(source.id),
          createdAt: c.now,
        },
      ];
    });
    for (const part of chunks(rows, PLAY_CHUNK)) {
      // A play that an earlier run brought in is found by its id in Caliope and left alone.
      // oxlint-disable-next-line no-await-in-loop
      const added = await c.tx
        .insert(play)
        .values(part)
        .onConflictDoNothing({ target: [play.orgId, play.stationId, play.source, play.sourceRef] })
        .returning({ id: play.id });
      c.report.plays.added += added.length;
      c.report.plays.known += part.length - added.length;
    }
  }
}

export async function importProgramming(
  db: Db,
  orgId: string,
  stationId: string,
  source: ProgrammingSource,
  options: ProgrammingOptions,
): Promise<ProgrammingReport> {
  const dryRun = options.dryRun ?? false;
  return inImport(db, orgId, dryRun, async (tx) => {
    const [found] = await tx
      .select({ id: station.id })
      .from(station)
      .where(and(eq(station.orgId, orgId), eq(station.id, stationId)));
    if (!found) throw new Error(`The organisation has no station ${stationId}.`);

    const links = await Links.load(tx, orgId, options.now);
    const itemOf = links.ofKind("item");
    if (itemOf.size === 0) throw new Error("Import the library first: the clocks name its items and categories.");
    // One Caliope database programmes one station: its clocks are linked by Caliope's ids alone.
    const linkedClocks = [...links.entities("clock")];
    if (linkedClocks.length > 0) {
      const elsewhere = await tx
        .select({ stationId: clock.stationId })
        .from(clock)
        .where(and(eq(clock.orgId, orgId), inArray(clock.id, linkedClocks)));
      const other = elsewhere.find((row) => row.stationId !== stationId);
      if (other) throw new Error(`This Caliope database was imported into station ${other.stationId} before.`);
    }

    const report: ProgrammingReport = {
      dryRun,
      feeds: { ...tally(), archived: 0 },
      breakTypes: { ...tally(), archived: 0 },
      clocks: { ...tally(), archived: 0 },
      dayTemplates: tally(),
      week: "unchanged",
      rules: "kept",
      plays: { added: 0, known: 0 },
      notes: [],
    };
    const notes: Notebook = new Notes();
    const mapped = mapProgramming(
      source.programming,
      source.categories,
      options.breakNames ? { breakNames: options.breakNames } : {},
    );
    for (const note of mapped.notes) notes.add(note.code, note.example);
    const c: Context = {
      tx,
      orgId,
      stationId,
      now: options.now,
      links,
      notes,
      report,
      itemOf,
      categoryOf: links.ofKind("category"),
    };

    const feedOf = await importFeeds(c, mapped);
    const breakTypeOf = await importBreakTypes(c, mapped);
    const clockOf = await importClocks(c, mapped, feedOf, breakTypeOf);
    const templateOf = await importTemplates(c, mapped, clockOf);
    await importWeek(c, mapped, templateOf);
    await importRules(c, source.programming);
    if (source.plays) await importPlays(c, source.plays);
    await links.save(tx);
    report.notes = notes.list();

    await tx.insert(auditLog).values({
      orgId,
      stationId,
      at: options.now,
      actorKind: "system",
      actorId: `importer:${SOURCE}`,
      action: "programming.import",
      entityType: "station",
      entityId: stationId,
      after: report,
    });
    return report;
  });
}

const line = (label: string, t: Tally & { archived?: number }): string =>
  `${label}: ${t.created} new, ${t.updated} changed, ${t.unchanged} unchanged` +
  (t.archived ? `, ${t.archived} archived` : "");

/** A few plain lines, for a person reading the result of a run. */
export function describeProgrammingReport(report: ProgrammingReport): string {
  const explain: Record<ProgrammingNote["code"], string> = {
    command_skipped: "clock lines left out: Tinbox has nothing for this command yet",
    clock_line_empty: "clock lines left out: they name nothing",
    break_without_follower: "clocks end on a fixed or floating break with nothing after it",
    feed_wrapped_differently:
      "bulletins stand between other jingles in some clocks than in the first; the first counts",
    template_minute_ignored: "template lines left out: Tinbox plans whole hours",
    several_licenses: "Caliope holds more than one licence; the week of the first was used",
    unknown_item: "places left out: the item is not in the imported library",
    unknown_category: "slots left out: the category is not in the imported library",
    unknown_clock: "template hours left empty: their clock does not exist",
    start_out_of_order: "fixed starts dropped: they are not later than the one before",
    separation_not_imported: "separation rule not taken over: check the station's rules",
    play_of_unknown_item: "plays left out: the item is not in the imported library",
  };
  return [
    report.dryRun ? "Dry run: nothing was written." : "Imported.",
    line("Feeds", report.feeds),
    line("Break types", report.breakTypes),
    line("Clocks", report.clocks),
    line("Day templates", report.dayTemplates),
    `Week: ${report.week}`,
    `Rules: ${report.rules === "set" ? "set for a station that had none" : "kept as the station has them"}`,
    `Plays: ${report.plays.added} new, ${report.plays.known} known`,
    ...report.notes.map(
      (note) =>
        `- ${note.count} ${explain[note.code]}${note.examples.length > 0 ? ` (such as ${note.examples.join("; ")})` : ""}`,
    ),
  ].join("\n");
}
