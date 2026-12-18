import { inOrder, nameKey, newId, type Db, type Tx } from "@tinbox/db";
import {
  artist,
  attribute,
  attributeValue,
  auditLog,
  category,
  dayPart,
  item,
  itemArtist,
  itemAttribute,
  itemCategory,
  spot,
} from "@tinbox/db/schema";
import { pathKey } from "@tinbox/library";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  artistNames,
  cuesOf,
  distinctNames,
  keepersOf,
  kindOf,
  sourcePathOf,
  textOf,
  tidyLabel,
  titleOf,
  weekMaskOf,
  yearOf,
  type RawCues,
} from "./map.ts";
import { chunks, inImport, Links, Notes, SOURCE, tally, type NoteOf, type Tally } from "./links.ts";
import type { CaliopeItem, CaliopeLibrary } from "./model.ts";

/**
 * Writes a Caliope library into one Tinbox organisation, in one transaction: all of it or none.
 *
 * Running it again changes only what changed in Caliope. What was imported before is found
 * through `import_link`, never by guessing; a category, day part or attribute that already
 * exists under the same name is taken over instead of doubled. Until the station has switched,
 * Caliope is the master: its values replace Tinbox's for the fields the import fills. Cue points
 * a person or Tinbox's own analysis set are left alone, and so is an item's audio.
 */

export type Note = NoteOf<
  | "no_title"
  | "no_length"
  | "cues_out_of_range"
  | "no_audio_file"
  | "unknown_category"
  | "unknown_day_part"
  | "unused_sound_files"
  | "same_file"
>;

export interface ImportReport {
  /** True when nothing was written: the report says what would happen. */
  dryRun: boolean;
  categories: Tally;
  dayParts: Tally;
  attributes: Tally;
  attributeValues: Tally;
  artists: { created: number; unchanged: number };
  /**
   * `archived`: items imported earlier that Caliope no longer has. `skipped`: see the notes.
   * `joined`: items an earlier run made that were one song with another, now that one item.
   */
  items: Tally & { archived: number; skipped: number; joined: number };
  notes: Note[];
}

export interface ImportOptions {
  now: Date;
  /** Do everything, report, then roll back. */
  dryRun?: boolean;
}

/** Parents before their children. A parent that is missing, or part of a loop, counts as none. */
function parentsFirst(categories: CaliopeLibrary["categories"]): CaliopeLibrary["categories"] {
  const byId = new Map(categories.map((row) => [row.id, row]));
  const depthOf = (id: number, seen: Set<number>): number => {
    const parentId = byId.get(id)?.parentId ?? null;
    if (parentId === null || !byId.has(parentId) || seen.has(parentId)) return 0;
    return 1 + depthOf(parentId, new Set([...seen, id]));
  };
  return categories
    .map((row) => ({ row, depth: depthOf(row.id, new Set([row.id])) }))
    .toSorted((a, b) => a.depth - b.depth || a.row.id - b.row.id)
    .map(({ row }) => row);
}

/** Where a category sits: its parent and its name key. */
const place = (parentId: string | null, key: string): string => `${parentId ?? ""}\n${key}`;

async function importCategories(
  tx: Tx,
  orgId: string,
  library: CaliopeLibrary,
  links: Links,
  report: ImportReport,
): Promise<Map<number, string>> {
  const existing = await tx
    .select({ id: category.id, parentId: category.parentId, name: category.name, nameKey: category.nameKey })
    .from(category)
    .where(eq(category.orgId, orgId));
  const byId = new Map(existing.map((row) => [row.id, row]));
  const byPlace = new Map(existing.map((row) => [place(row.parentId, row.nameKey), row]));

  // Names are made distinct among the children of one parent, as Caliope has them.
  const names = new Map<number, string>();
  const siblings = new Map<number | null, { id: number; name: string }[]>();
  const sourceIds = new Set(library.categories.map((row) => row.id));
  const ordered = parentsFirst(library.categories);
  for (const row of ordered) {
    const parent =
      row.parentId !== null && sourceIds.has(row.parentId) && row.parentId !== row.id ? row.parentId : null;
    const list = siblings.get(parent) ?? [];
    list.push({ id: row.id, name: row.name });
    siblings.set(parent, list);
  }
  for (const list of siblings.values()) for (const [id, name] of distinctNames(list)) names.set(id, name);

  const idOf = new Map<number, string>();
  const claimed = new Set<string>();
  const writes: (typeof category.$inferInsert)[] = [];
  for (const row of ordered) {
    const name = names.get(row.id) ?? row.name;
    const key = nameKey(name);
    const parentId = row.parentId === null || row.parentId === row.id ? null : (idOf.get(row.parentId) ?? null);
    const linked = byId.get(links.get("category", row.id)?.entityId ?? "");
    const sameName = byPlace.get(place(parentId, key));
    const found = linked ?? (sameName && !claimed.has(sameName.id) ? sameName : undefined);
    const id = found?.id ?? newId("category");
    claimed.add(id);
    idOf.set(row.id, id);
    links.set("category", row.id, id);
    if (found && found.name === name && found.parentId === parentId) {
      report.categories.unchanged++;
      continue;
    }
    if (found) report.categories.updated++;
    else report.categories.created++;
    writes.push({ id, orgId, parentId, name, nameKey: key });
  }
  if (writes.length > 0) {
    // One statement: a child may come before its parent, the foreign key is checked at the end.
    await tx
      .insert(category)
      .values(writes)
      .onConflictDoUpdate({
        target: category.id,
        set: { parentId: sql`excluded.parent_id`, name: sql`excluded.name`, nameKey: sql`excluded.name_key` },
      });
  }
  return idOf;
}

/** Caliope day part id to Tinbox day part id; null for a day part that allows every hour. */
async function importDayParts(
  tx: Tx,
  orgId: string,
  library: CaliopeLibrary,
  links: Links,
  report: ImportReport,
): Promise<Map<number, string | null>> {
  const existing = await tx
    .select({ id: dayPart.id, name: dayPart.name, nameKey: dayPart.nameKey, hours: dayPart.hours })
    .from(dayPart)
    .where(eq(dayPart.orgId, orgId));
  const byId = new Map(existing.map((row) => [row.id, row]));
  const byKey = new Map(existing.map((row) => [row.nameKey, row]));

  const idOf = new Map<number, string | null>();
  const restricted = library.dayParts.flatMap((row) => {
    const hours = weekMaskOf(row);
    if (hours === null) idOf.set(row.id, null);
    return hours === null ? [] : [{ id: row.id, name: row.name, hours }];
  });
  const names = distinctNames(restricted);
  const claimed = new Set<string>();
  const writes: (typeof dayPart.$inferInsert)[] = [];
  for (const row of restricted) {
    const name = names.get(row.id) ?? row.name;
    const key = nameKey(name);
    const linked = byId.get(links.get("day_part", row.id)?.entityId ?? "");
    const sameName = byKey.get(key);
    const found = linked ?? (sameName && !claimed.has(sameName.id) ? sameName : undefined);
    const id = found?.id ?? newId("dayPart");
    claimed.add(id);
    idOf.set(row.id, id);
    links.set("day_part", row.id, id);
    if (found && found.name === name && found.hours === row.hours) {
      report.dayParts.unchanged++;
      continue;
    }
    if (found) report.dayParts.updated++;
    else report.dayParts.created++;
    writes.push({ id, orgId, name, nameKey: key, hours: row.hours });
  }
  if (writes.length > 0) {
    await tx
      .insert(dayPart)
      .values(writes)
      .onConflictDoUpdate({
        target: dayPart.id,
        set: { name: sql`excluded.name`, nameKey: sql`excluded.name_key`, hours: sql`excluded.hours` },
      });
  }
  return idOf;
}

interface ValueRef {
  attributeId: string;
  valueId: string;
}

/**
 * Caliope's grids become attributes and their columns values. Only grids that at least one item
 * uses are brought over: Caliope ships with a dozen empty ones.
 */
async function importAttributes(
  tx: Tx,
  orgId: string,
  library: CaliopeLibrary,
  links: Links,
  report: ImportReport,
): Promise<Map<number, ValueRef>> {
  const usedColumns = new Set(library.items.flatMap((row) => row.gridColumnIds));
  const grids = library.grids.filter((grid) => grid.columns.some((column) => usedColumns.has(column.id)));

  const existing = await tx
    .select({ id: attribute.id, name: attribute.name, nameKey: attribute.nameKey })
    .from(attribute)
    .where(eq(attribute.orgId, orgId));
  const existingValues = await tx
    .select({
      id: attributeValue.id,
      attributeId: attributeValue.attributeId,
      name: attributeValue.name,
      nameKey: attributeValue.nameKey,
      position: attributeValue.position,
    })
    .from(attributeValue)
    .where(eq(attributeValue.orgId, orgId));
  const byId = new Map(existing.map((row) => [row.id, row]));
  const byKey = new Map(existing.map((row) => [row.nameKey, row]));
  const valueById = new Map(existingValues.map((row) => [row.id, row]));
  const valueByKey = new Map(existingValues.map((row) => [`${row.attributeId}\n${row.nameKey}`, row]));

  const valueOf = new Map<number, ValueRef>();
  const claimed = new Set<string>();
  const attributeWrites: (typeof attribute.$inferInsert)[] = [];
  const valueWrites: (typeof attributeValue.$inferInsert)[] = [];
  const gridNames = distinctNames(grids.map((grid) => ({ id: grid.id, name: tidyLabel(grid.name) })));
  for (const grid of grids) {
    const name = gridNames.get(grid.id) ?? grid.name;
    const key = nameKey(name);
    const linked = byId.get(links.get("attribute", grid.id)?.entityId ?? "");
    const sameName = byKey.get(key);
    const found = linked ?? (sameName && !claimed.has(sameName.id) ? sameName : undefined);
    const attributeId = found?.id ?? newId("attribute");
    claimed.add(attributeId);
    links.set("attribute", grid.id, attributeId);
    if (found && found.name === name) report.attributes.unchanged++;
    else {
      if (found) report.attributes.updated++;
      else report.attributes.created++;
      attributeWrites.push({ id: attributeId, orgId, name, nameKey: key });
    }

    const columns = grid.columns.toSorted((a, b) => a.number - b.number || a.id - b.id);
    const columnNames = distinctNames(columns.map((column) => ({ id: column.id, name: tidyLabel(column.name) })));
    for (const [position, column] of columns.entries()) {
      const valueName = columnNames.get(column.id) ?? column.name;
      const valueKey = nameKey(valueName);
      const linkedValue = valueById.get(links.get("attribute_value", column.id)?.entityId ?? "");
      const sameValue = valueByKey.get(`${attributeId}\n${valueKey}`);
      const foundValue =
        (linkedValue?.attributeId === attributeId ? linkedValue : undefined) ??
        (sameValue && !claimed.has(sameValue.id) ? sameValue : undefined);
      const valueId = foundValue?.id ?? newId("attributeValue");
      claimed.add(valueId);
      links.set("attribute_value", column.id, valueId);
      valueOf.set(column.id, { attributeId, valueId });
      if (foundValue && foundValue.name === valueName && foundValue.position === position) {
        report.attributeValues.unchanged++;
        continue;
      }
      if (foundValue) report.attributeValues.updated++;
      else report.attributeValues.created++;
      valueWrites.push({ id: valueId, orgId, attributeId, name: valueName, nameKey: valueKey, position });
    }
  }
  if (attributeWrites.length > 0) {
    await tx
      .insert(attribute)
      .values(attributeWrites)
      .onConflictDoUpdate({
        target: attribute.id,
        set: { name: sql`excluded.name`, nameKey: sql`excluded.name_key` },
      });
  }
  if (valueWrites.length > 0) {
    await tx
      .insert(attributeValue)
      .values(valueWrites)
      .onConflictDoUpdate({
        target: attributeValue.id,
        set: { name: sql`excluded.name`, nameKey: sql`excluded.name_key`, position: sql`excluded.position` },
      });
  }
  return valueOf;
}

/** Name key to artist id, for every artist the items name. An artist keeps the spelling first seen. */
async function importArtists(
  tx: Tx,
  orgId: string,
  library: CaliopeLibrary,
  report: ImportReport,
): Promise<Map<string, string>> {
  const wanted = new Map<string, string>();
  for (const row of library.items) {
    for (const name of artistNames(row.artists)) {
      const key = nameKey(name);
      if (!wanted.has(key)) wanted.set(key, name);
    }
  }
  const existing = await tx
    .select({ id: artist.id, nameKey: artist.nameKey })
    .from(artist)
    .where(eq(artist.orgId, orgId));
  const idOf = new Map(existing.map((row) => [row.nameKey, row.id]));
  const writes: (typeof artist.$inferInsert)[] = [];
  for (const [key, name] of wanted) {
    if (idOf.has(key)) {
      report.artists.unchanged++;
      continue;
    }
    const id = newId("artist");
    idOf.set(key, id);
    writes.push({ id, orgId, name, nameKey: key });
    report.artists.created++;
  }
  await inOrder(chunks(writes).map((rows) => () => tx.insert(artist).values(rows)));
  return idOf;
}

type ItemRow = typeof item.$inferSelect;

/** The keeper a twin's link names, if the link is a twin's. */
function twinOfData(data: unknown): number | null {
  if (data === null || typeof data !== "object" || !("twinOf" in data)) return null;
  return typeof data.twinOf === "number" ? data.twinOf : null;
}

/**
 * Columns that name an item, outside the item's own artists, categories and attributes. A new one
 * must be added here: deleting a joined item fails on a reference left behind, so it cannot slip.
 */
const ITEM_REFERENCES: readonly (readonly [table: string, column: string])[] = [
  ["play", "item_id"],
  ["schedule_entry", "item_id"],
  ["clock_element", "item_id"],
  ["feed", "intro_item_id"],
  ["feed", "outro_item_id"],
  ["feed", "fallback_item_id"],
  ["break_type", "open_item_id"],
  ["break_type", "close_item_id"],
];

/** Pairs of item ids as a table `m (gone, kept)`, to join on in one statement. */
const pairsTable = (part: readonly (readonly [string, string])[]): SQL =>
  sql`(values ${sql.join(
    part.map(([gone, kept]) => sql`(${gone}::text, ${kept}::text)`),
    sql`, `,
  )}) as m (gone, kept)`;

/**
 * Makes items an earlier run brought in as two into one: what names the one that goes (plays,
 * planned hours, clocks, feeds, break types) names the one that stays, which also takes its audio
 * if it has none, and the one that goes is deleted. An item that is a spot is not the import's to
 * join, as a spot belongs to its campaigns: it is archived and keeps what names it. Returns how
 * many went.
 */
async function joinItems(tx: Tx, orgId: string, joining: Map<string, string>, now: Date): Promise<number> {
  if (joining.size === 0) return 0;
  const spots = new Set(
    (
      await tx
        .select({ itemId: spot.itemId })
        .from(spot)
        .where(and(eq(spot.orgId, orgId), inArray(spot.itemId, [...joining.keys()])))
    ).map((row) => row.itemId),
  );
  const pairs = [...joining].filter(([gone]) => !spots.has(gone));
  await inOrder(
    chunks(pairs).flatMap((part) => [
      ...ITEM_REFERENCES.map(([table, column]) => async () => {
        await tx.execute(
          sql`update ${sql.identifier(table)} t set ${sql.identifier(column)} = m.kept from ${pairsTable(part)}
               where t.org_id = ${orgId} and t.${sql.identifier(column)} = m.gone`,
        );
      }),
      async () => {
        await tx.execute(
          sql`update item k set media_file_id = g.media_file_id, updated_at = ${now} from ${pairsTable(part)}, item g
               where k.org_id = ${orgId} and k.id = m.kept and k.media_file_id is null
                 and g.org_id = ${orgId} and g.id = m.gone and g.media_file_id is not null`,
        );
      },
    ]),
  );
  const gone = pairs.map(([id]) => id);
  await inOrder(
    chunks(gone).flatMap((ids) => [
      () => tx.delete(itemArtist).where(and(eq(itemArtist.orgId, orgId), inArray(itemArtist.itemId, ids))),
      () => tx.delete(itemCategory).where(and(eq(itemCategory.orgId, orgId), inArray(itemCategory.itemId, ids))),
      () => tx.delete(itemAttribute).where(and(eq(itemAttribute.orgId, orgId), inArray(itemAttribute.itemId, ids))),
      () => tx.delete(item).where(and(eq(item.orgId, orgId), inArray(item.id, ids))),
    ]),
  );
  if (spots.size > 0) {
    await tx
      .update(item)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(item.orgId, orgId), inArray(item.id, [...spots])));
  }
  return gone.length;
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

async function importItems(
  tx: Tx,
  orgId: string,
  library: CaliopeLibrary,
  links: Links,
  maps: {
    categoryOf: Map<number, string>;
    dayPartOf: Map<number, string | null>;
    valueOf: Map<number, ValueRef>;
    artistOf: Map<string, string>;
  },
  report: ImportReport,
  notes: Notes<Note["code"]>,
  now: Date,
): Promise<void> {
  const existing = new Map<string, ItemRow>();
  for (const row of await tx.select().from(item).where(eq(item.orgId, orgId))) existing.set(row.id, row);

  const artistsNow = new Map<string, string[]>();
  const artistRows = await tx
    .select({ itemId: itemArtist.itemId, artistId: itemArtist.artistId })
    .from(itemArtist)
    .where(eq(itemArtist.orgId, orgId))
    .orderBy(itemArtist.itemId, itemArtist.position);
  for (const row of artistRows) artistsNow.set(row.itemId, [...(artistsNow.get(row.itemId) ?? []), row.artistId]);

  const categoriesNow = new Map<string, string[]>();
  const categoryRows = await tx
    .select({ itemId: itemCategory.itemId, categoryId: itemCategory.categoryId })
    .from(itemCategory)
    .where(eq(itemCategory.orgId, orgId))
    .orderBy(itemCategory.itemId, itemCategory.categoryId);
  for (const row of categoryRows) {
    categoriesNow.set(row.itemId, [...(categoriesNow.get(row.itemId) ?? []), row.categoryId]);
  }

  const attributesNow = new Map<string, string[]>();
  const attributeRows = await tx
    .select({ itemId: itemAttribute.itemId, attributeId: itemAttribute.attributeId, valueId: itemAttribute.valueId })
    .from(itemAttribute)
    .where(eq(itemAttribute.orgId, orgId))
    .orderBy(itemAttribute.itemId, itemAttribute.attributeId);
  for (const row of attributeRows) {
    attributesNow.set(row.itemId, [...(attributesNow.get(row.itemId) ?? []), `${row.attributeId}=${row.valueId}`]);
  }

  // Songs on one file become one item (see keepersOf): the group's item is the one an earlier run
  // made of the keeper, else of a twin, else a new one.
  const linkedItem = (sourceId: number): ItemRow | undefined =>
    existing.get(links.get("item", sourceId)?.entityId ?? "");
  const keptBefore = new Set<number>();
  for (const source of library.items) {
    const twinOf = twinOfData(links.get("item", source.id)?.data);
    if (twinOf !== null) keptBefore.add(twinOf);
  }
  const parents = new Set(library.categories.flatMap((row) => (row.parentId === null ? [] : [row.parentId])));
  const keeperOf = keepersOf(
    library.items
      .filter((source) => titleOf(source) !== null)
      .map((source) => {
        const path = sourcePathOf(source.folder, source.fileName);
        return {
          id: source.id,
          kind: kindOf(source.type),
          hidden: source.hidden,
          fileKey: path === null ? null : pathKey(path),
          mediaFileId: linkedItem(source.id)?.mediaFileId ?? null,
          inLeafCategory: source.categoryIds.some((categoryId) => !parents.has(categoryId)),
          lastPlayedAt: source.lastPlayedAt,
        };
      }),
    keptBefore,
  );
  const twinsOf = new Map<number, CaliopeItem[]>();
  for (const source of library.items) {
    const keeper = keeperOf.get(source.id);
    if (keeper !== undefined) twinsOf.set(keeper, [...(twinsOf.get(keeper) ?? []), source]);
  }
  const groupItem = new Map<number, string>();
  for (const [keeper, twins] of twinsOf) {
    const ordered = twins.toSorted((a, b) => Number(b.id === keeper) - Number(a.id === keeper) || a.id - b.id);
    const made = ordered.map((twin) => linkedItem(twin.id)?.id).find((id) => id !== undefined);
    groupItem.set(keeper, made ?? newId("item"));
  }
  /** Items an earlier run made of a twin, to the item of its group. */
  const joining = new Map<string, string>();

  const itemWrites: (typeof item.$inferInsert)[] = [];
  const artistWrites = new Map<string, string[]>();
  const categoryWrites = new Map<string, string[]>();
  const attributeWrites = new Map<string, ValueRef[]>();
  const seen = new Set<string>();

  for (const source of library.items) {
    const label = `${source.id}: ${source.name.trim()}`;
    const title = titleOf(source);
    if (title === null) {
      report.items.skipped++;
      notes.add("no_title", label);
      continue;
    }
    const raw: RawCues = {
      preroll: source.preroll,
      intro: source.intro,
      outro: source.outro,
      nextpoint: source.nextpoint,
      postroll: source.postroll,
      length: source.length,
    };

    const keeper = keeperOf.get(source.id);
    const groupId = keeper === undefined ? undefined : groupItem.get(keeper);
    if (keeper !== undefined && keeper !== source.id && groupId !== undefined) {
      const before = linkedItem(source.id);
      if (before && before.id !== groupId) joining.set(before.id, groupId);
      links.set("item", source.id, groupId, { ...raw, mood: source.mood, twinOf: keeper });
      notes.add("same_file", `${label}, with ${keeper}`);
      continue;
    }
    const cues = cuesOf(raw);
    if (typeof cues === "string") notes.add(cues, label);
    const sourcePath = sourcePathOf(source.folder, source.fileName);
    if (sourcePath === null) notes.add("no_audio_file", label);
    if (source.dayPartId !== null && !maps.dayPartOf.has(source.dayPartId)) notes.add("unknown_day_part", label);

    const linked = existing.get(groupId ?? links.get("item", source.id)?.entityId ?? "");
    const id = groupId ?? linked?.id ?? newId("item");
    seen.add(id);
    links.set("item", source.id, id, { ...raw, mood: source.mood });

    // Cue points a person or the analysis set are not the import's to change.
    const keepCues = linked?.cueSource === "manual" || linked?.cueSource === "analysis";
    const imported = typeof cues === "string" ? null : cues;
    const wanted = {
      kind: kindOf(source.type),
      title,
      titleKey: nameKey(title),
      code: textOf(source.mediaId),
      album: textOf(source.album),
      year: yearOf(source.year),
      sourcePath,
      dayPartId: source.dayPartId === null ? null : (maps.dayPartOf.get(source.dayPartId) ?? null),
      cueInMs: keepCues ? linked.cueInMs : (imported?.cueInMs ?? null),
      introMs: keepCues ? linked.introMs : (imported?.introMs ?? null),
      outroMs: keepCues ? linked.outroMs : (imported?.outroMs ?? null),
      segueMs: keepCues ? linked.segueMs : (imported?.segueMs ?? null),
      cueOutMs: keepCues ? linked.cueOutMs : (imported?.cueOutMs ?? null),
      cueSource: keepCues ? linked.cueSource : imported ? ("import" as const) : null,
      archivedAt: source.hidden ? (linked?.archivedAt ?? now) : null,
    };

    const artists = artistNames(source.artists).flatMap((name) => maps.artistOf.get(nameKey(name)) ?? []);
    // A song kept for its twins is in the categories of each of them, but those of a twin the
    // station hid: that copy was taken off the air on purpose.
    const twins = twinsOf.get(source.id) ?? [source];
    const shown = twins.filter((twin) => !twin.hidden);
    const categories = [
      ...new Set(
        (shown.length > 0 ? shown : twins)
          .flatMap((twin) => twin.categoryIds)
          .flatMap((categoryId) => {
            const mapped = maps.categoryOf.get(categoryId);
            if (mapped === undefined) notes.add("unknown_category", label);
            return mapped ?? [];
          }),
      ),
    ].toSorted();
    // At most one value per attribute: the first column of a grid wins.
    const values = new Map<string, ValueRef>();
    for (const columnId of source.gridColumnIds) {
      const value = maps.valueOf.get(columnId);
      if (value && !values.has(value.attributeId)) values.set(value.attributeId, value);
    }
    const attributes = [...values.values()].toSorted((a, b) => (a.attributeId < b.attributeId ? -1 : 1));

    const fieldsChanged =
      !linked ||
      linked.kind !== wanted.kind ||
      linked.title !== wanted.title ||
      linked.code !== wanted.code ||
      linked.album !== wanted.album ||
      linked.year !== wanted.year ||
      linked.sourcePath !== wanted.sourcePath ||
      linked.dayPartId !== wanted.dayPartId ||
      linked.cueInMs !== wanted.cueInMs ||
      linked.introMs !== wanted.introMs ||
      linked.outroMs !== wanted.outroMs ||
      linked.segueMs !== wanted.segueMs ||
      linked.cueOutMs !== wanted.cueOutMs ||
      linked.cueSource !== wanted.cueSource ||
      (linked.archivedAt === null) !== (wanted.archivedAt === null);
    const artistsChanged = !sameList(artistsNow.get(id) ?? [], artists);
    const categoriesChanged = !sameList(categoriesNow.get(id) ?? [], categories);
    const attributesChanged = !sameList(
      attributesNow.get(id) ?? [],
      attributes.map((value) => `${value.attributeId}=${value.valueId}`),
    );

    if (!fieldsChanged && !artistsChanged && !categoriesChanged && !attributesChanged) {
      report.items.unchanged++;
      continue;
    }
    if (linked) report.items.updated++;
    else report.items.created++;
    itemWrites.push({ id, orgId, ...wanted, createdAt: linked?.createdAt ?? source.createdAt ?? now, updatedAt: now });
    if (artistsChanged) artistWrites.set(id, artists);
    if (categoriesChanged) categoryWrites.set(id, categories);
    if (attributesChanged) attributeWrites.set(id, attributes);
  }

  await inOrder(
    chunks(itemWrites).map(
      (rows) => () =>
        tx
          .insert(item)
          .values(rows)
          .onConflictDoUpdate({
            target: item.id,
            set: {
              kind: sql`excluded.kind`,
              title: sql`excluded.title`,
              titleKey: sql`excluded.title_key`,
              code: sql`excluded.code`,
              album: sql`excluded.album`,
              year: sql`excluded.year`,
              sourcePath: sql`excluded.source_path`,
              dayPartId: sql`excluded.day_part_id`,
              cueInMs: sql`excluded.cue_in_ms`,
              introMs: sql`excluded.intro_ms`,
              outroMs: sql`excluded.outro_ms`,
              segueMs: sql`excluded.segue_ms`,
              cueOutMs: sql`excluded.cue_out_ms`,
              cueSource: sql`excluded.cue_source`,
              archivedAt: sql`excluded.archived_at`,
              updatedAt: sql`excluded.updated_at`,
            },
          }),
    ),
  );

  const artistLinks = [...artistWrites].flatMap(([itemId, ids]) =>
    ids.map((artistId, position) => ({ orgId, itemId, artistId, position })),
  );
  const categoryLinks = [...categoryWrites].flatMap(([itemId, ids]) =>
    ids.map((categoryId) => ({ orgId, itemId, categoryId })),
  );
  const attributeLinks = [...attributeWrites].flatMap(([itemId, refs]) =>
    refs.map((ref) => ({ orgId, itemId, attributeId: ref.attributeId, valueId: ref.valueId })),
  );
  await inOrder([
    ...chunks([...artistWrites.keys()]).map(
      (ids) => () => tx.delete(itemArtist).where(and(eq(itemArtist.orgId, orgId), inArray(itemArtist.itemId, ids))),
    ),
    ...chunks(artistLinks).map((rows) => () => tx.insert(itemArtist).values(rows)),
    ...chunks([...categoryWrites.keys()]).map(
      (ids) => () =>
        tx.delete(itemCategory).where(and(eq(itemCategory.orgId, orgId), inArray(itemCategory.itemId, ids))),
    ),
    ...chunks(categoryLinks).map((rows) => () => tx.insert(itemCategory).values(rows)),
    ...chunks([...attributeWrites.keys()]).map(
      (ids) => () =>
        tx.delete(itemAttribute).where(and(eq(itemAttribute.orgId, orgId), inArray(itemAttribute.itemId, ids))),
    ),
    ...chunks(attributeLinks).map((rows) => () => tx.insert(itemAttribute).values(rows)),
  ]);
  report.items.joined = await joinItems(tx, orgId, joining, now);

  // Items that came from Caliope and are gone there: archived, never deleted, so logs keep them.
  const gone = [...links.ofKind("item").values()].filter((id) => {
    const row = existing.get(id);
    return row !== undefined && row.archivedAt === null && !seen.has(id);
  });
  report.items.archived = gone.length;
  await inOrder(
    chunks(gone).map(
      (ids) => () =>
        tx
          .update(item)
          .set({ archivedAt: now, updatedAt: now })
          .where(and(eq(item.orgId, orgId), inArray(item.id, ids))),
    ),
  );
}

export async function importLibrary(
  db: Db,
  orgId: string,
  library: CaliopeLibrary,
  options: ImportOptions,
): Promise<ImportReport> {
  const dryRun = options.dryRun ?? false;
  const run = async (tx: Tx): Promise<ImportReport> => {
    const report: ImportReport = {
      dryRun,
      categories: tally(),
      dayParts: tally(),
      attributes: tally(),
      attributeValues: tally(),
      artists: { created: 0, unchanged: 0 },
      items: { ...tally(), archived: 0, skipped: 0, joined: 0 },
      notes: [],
    };
    const notes = new Notes<Note["code"]>();
    const links = await Links.load(tx, orgId, options.now);
    const categoryOf = await importCategories(tx, orgId, library, links, report);
    const dayPartOf = await importDayParts(tx, orgId, library, links, report);
    const valueOf = await importAttributes(tx, orgId, library, links, report);
    const artistOf = await importArtists(tx, orgId, library, report);
    await importItems(
      tx,
      orgId,
      library,
      links,
      { categoryOf, dayPartOf, valueOf, artistOf },
      report,
      notes,
      options.now,
    );
    await links.save(tx);
    if (library.unusedSoundFiles > 0) notes.add("unused_sound_files", undefined, library.unusedSoundFiles);
    report.notes = notes.list();

    await tx.insert(auditLog).values({
      orgId,
      at: options.now,
      actorKind: "system",
      actorId: `importer:${SOURCE}`,
      action: "library.import",
      entityType: "org",
      entityId: orgId,
      after: report,
    });
    return report;
  };
  return inImport(db, orgId, dryRun, run);
}

const line = (label: string, t: Tally): string =>
  `${label}: ${t.created} new, ${t.updated} changed, ${t.unchanged} unchanged`;

/** A few plain lines, for a person reading the result of a run. */
export function describeReport(report: ImportReport): string {
  const explain: Record<Note["code"], string> = {
    no_title: "skipped: no name and no file name",
    no_length: "imported without cue points: Caliope has no length for them",
    cues_out_of_range: "imported without cue points: the silence Caliope notes is longer than the file",
    no_audio_file: "imported without a file to fetch",
    unknown_category: "in a category Caliope no longer has",
    unknown_day_part: "with a day part Caliope no longer has",
    unused_sound_files: "audio files in Caliope that no item uses: not imported",
    same_file: "songs on the same audio as another song: one item in Tinbox, in the categories of both",
  };
  return [
    report.dryRun ? "Dry run: nothing was written." : "Imported.",
    line("Categories", report.categories),
    line("Day parts", report.dayParts),
    line("Attributes", report.attributes),
    line("Attribute values", report.attributeValues),
    `Artists: ${report.artists.created} new, ${report.artists.unchanged} unchanged`,
    `${line("Items", report.items)}, ${report.items.archived} archived, ${report.items.skipped} skipped, ` +
      `${report.items.joined} joined`,
    ...report.notes.map(
      (note) =>
        `- ${note.count} ${explain[note.code]}${note.examples.length > 0 ? ` (such as ${note.examples.join("; ")})` : ""}`,
    ),
  ].join("\n");
}
