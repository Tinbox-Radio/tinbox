import { inOrder, nameKey, newId, postgresError, type Tx } from "@tinbox/db";
import {
  artist,
  attribute,
  attributeValue,
  category,
  dayPart,
  item,
  itemArtist,
  itemAttribute,
  itemCategory,
  mediaFile,
  type CueSource,
  type ItemKind,
} from "@tinbox/db/schema";
import { AudioFormat } from "@tinbox/contract";
import { isFileFault, noFaultsCounted, type FileFault } from "@tinbox/library";
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { z } from "zod";
import { invalid } from "../http.ts";
import { airTimeMs } from "./item-length.ts";
import type { AttributePatch, Cues, ItemPatch, ItemQuery, NewItem } from "../schemas-library.ts";

/** The library of one organisation: reading and changing items and what they are sorted by. */

export interface ItemJson {
  id: string;
  kind: ItemKind;
  title: string;
  /** First-named artist first. */
  artists: { id: string; name: string }[];
  categoryIds: string[];
  /** Attribute id to value id. */
  attributes: Record<string, string>;
  year: number | null;
  album: string | null;
  code: string | null;
  dayPartId: string | null;
  /** Milliseconds from the start of the file; null when the item has no cue points at all. */
  cues: {
    inMs: number | null;
    introMs: number | null;
    outroMs: number | null;
    segueMs: number | null;
    outMs: number | null;
    source: CueSource | null;
  } | null;
  /**
   * Its time on air, from where it starts to where the next item takes over: by its cue points,
   * else the length of its file. Null when neither says.
   */
  lengthMs: number | null;
  /** The stored audio; null until a file is stored for the item. */
  audio: AudioJson | null;
  /** Where an import expects the audio to come from. */
  sourcePath: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AudioJson {
  id: string;
  sha256: string;
  bytes: number;
  /** False until the file has been analysed; the fields below are then empty. */
  analysed: boolean;
  /** Null when the file cannot be played. */
  durationMs: number | null;
  /** Integrated loudness (EBU R 128); null when it cannot be played or measured. */
  loudnessLufs: number | null;
  /** How the file is coded; null when it cannot be played, or was measured before this was kept. */
  format: AudioFormat | null;
  /** What is wrong with the file, by today's limits; empty when all is well. */
  faults: FileFault[];
}

type ItemRow = typeof item.$inferSelect;
type ItemInput = z.output<typeof NewItem>;
type ItemChange = z.output<typeof ItemPatch>;
type CuesInput = z.output<typeof Cues>;

const cuesJson = (row: ItemRow): ItemJson["cues"] => {
  const points = [row.cueInMs, row.introMs, row.outroMs, row.segueMs, row.cueOutMs];
  if (points.every((point) => point === null)) return null;
  return {
    inMs: row.cueInMs,
    introMs: row.introMs,
    outroMs: row.outroMs,
    segueMs: row.segueMs,
    outMs: row.cueOutMs,
    source: row.cueSource,
  };
};

/** Of what the analyser printed for a file, the part that says how it is coded. */
const Measured = z.object({ format: AudioFormat });

const formatOf = (analysis: unknown): AudioFormat | null => {
  const read = Measured.safeParse(analysis);
  return read.success ? read.data.format : null;
};

const cueColumns = (cues: CuesInput | null) => ({
  cueInMs: cues?.inMs ?? null,
  introMs: cues?.introMs ?? null,
  outroMs: cues?.outroMs ?? null,
  segueMs: cues?.segueMs ?? null,
  cueOutMs: cues?.outMs ?? null,
  // What a person sets stays: analysis never overwrites it.
  cueSource: cues && Object.values(cues).some((point) => point !== null) ? ("manual" as const) : null,
});

const push = <T>(map: Map<string, T[]>, key: string, value: T): void => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** Adds artists, categories, attribute values and audio to a page of item rows, in four queries. */
export async function itemsJson(tx: Tx, rows: readonly ItemRow[]): Promise<ItemJson[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const fileIds = rows.map((row) => row.mediaFileId).filter((id) => id !== null);

  const artists = new Map<string, { id: string; name: string }[]>();
  const artistRows = await tx
    .select({ itemId: itemArtist.itemId, id: artist.id, name: artist.name })
    .from(itemArtist)
    .innerJoin(artist, and(eq(artist.orgId, itemArtist.orgId), eq(artist.id, itemArtist.artistId)))
    .where(inArray(itemArtist.itemId, ids))
    .orderBy(asc(itemArtist.position));
  for (const row of artistRows) push(artists, row.itemId, { id: row.id, name: row.name });

  const categories = new Map<string, string[]>();
  const categoryRows = await tx
    .select({ itemId: itemCategory.itemId, categoryId: itemCategory.categoryId })
    .from(itemCategory)
    .where(inArray(itemCategory.itemId, ids))
    .orderBy(asc(itemCategory.categoryId));
  for (const row of categoryRows) push(categories, row.itemId, row.categoryId);

  const attributes = new Map<string, [string, string][]>();
  const attributeRows = await tx
    .select({ itemId: itemAttribute.itemId, attributeId: itemAttribute.attributeId, valueId: itemAttribute.valueId })
    .from(itemAttribute)
    .where(inArray(itemAttribute.itemId, ids))
    .orderBy(asc(itemAttribute.attributeId));
  for (const row of attributeRows) push(attributes, row.itemId, [row.attributeId, row.valueId]);

  const files = new Map<string, AudioJson>();
  if (fileIds.length > 0) {
    const fileRows = await tx
      .select({
        id: mediaFile.id,
        sha256: mediaFile.sha256,
        bytes: mediaFile.bytes,
        analysedAt: mediaFile.analysedAt,
        durationMs: mediaFile.durationMs,
        loudnessLufs: mediaFile.loudnessLufs,
        analysis: mediaFile.analysis,
        faults: mediaFile.faults,
      })
      .from(mediaFile)
      .where(inArray(mediaFile.id, fileIds));
    for (const { analysedAt, analysis, faults, ...row } of fileRows) {
      files.set(row.id, {
        ...row,
        analysed: analysedAt !== null,
        format: formatOf(analysis),
        faults: faults.filter(isFileFault),
      });
    }
  }

  return rows.map((row) => {
    const audio = (row.mediaFileId === null ? undefined : files.get(row.mediaFileId)) ?? null;
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      artists: artists.get(row.id) ?? [],
      categoryIds: categories.get(row.id) ?? [],
      attributes: Object.fromEntries(attributes.get(row.id) ?? []),
      year: row.year,
      album: row.album,
      code: row.code,
      dayPartId: row.dayPartId,
      cues: cuesJson(row),
      lengthMs: airTimeMs({
        cueInMs: row.cueInMs,
        segueMs: row.segueMs,
        cueOutMs: row.cueOutMs,
        mediaMs: audio?.durationMs ?? null,
      }),
      audio,
      sourcePath: row.sourcePath,
      archived: row.archivedAt !== null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

/** `%` and `_` in what someone typed are ordinary characters, not wildcards. */
const containing = (text: string): string => `%${text.replaceAll(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** Words someone typed, as keys to match on: at most six, so a pasted paragraph stays cheap. */
export const searchWords = (q: string): string[] => nameKey(q).split(" ").filter(Boolean).slice(0, 6);

/** An item has the word: in its title, in its code or in the name of one of its artists. */
export const itemHasWord = (word: string): SQL => {
  const pattern = containing(word);
  return sql`(${item.titleKey} like ${pattern} or lower(${item.code}) like ${pattern} or exists (
            select 1 from ${itemArtist}
              join ${artist} on ${artist.orgId} = ${itemArtist.orgId} and ${artist.id} = ${itemArtist.artistId}
             where ${itemArtist.itemId} = ${item.id} and ${artist.nameKey} like ${pattern}))`;
};

/** A name key has the word. */
export const keyHasWord = (key: SQL | AnyColumn, word: string): SQL => sql`${key} like ${containing(word)}`;

/** Another live item plays the very same file. Two items for one recording is how a duplicate looks. */
const sharesAudio = sql`exists (select 1 from ${item} twin
  where twin.org_id = ${item.orgId} and twin.media_file_id = ${item.mediaFileId}
    and twin.id <> ${item.id} and twin.archived_at is null)`;

function itemFilters(orgId: string, query: z.output<typeof ItemQuery>): SQL[] {
  const filters: SQL[] = [eq(item.orgId, orgId)];
  if (query.kind) filters.push(eq(item.kind, query.kind));
  if (query.archived === "exclude") filters.push(isNull(item.archivedAt));
  if (query.archived === "only") filters.push(isNotNull(item.archivedAt));
  if (query.audio === "missing") filters.push(isNull(item.mediaFileId));
  if (query.audio === "present") filters.push(isNotNull(item.mediaFileId));
  if (query.audio === "shared") filters.push(sharesAudio);
  if (query.fault) {
    const has = query.fault === "any" ? sql`cardinality(m.faults) > 0` : sql`m.faults @> array[${query.fault}]::text[]`;
    filters.push(
      sql`exists (select 1 from ${mediaFile} m
           where m.org_id = ${item.orgId} and m.id = ${item.mediaFileId} and ${has})`,
    );
  }
  if (query.artistId) {
    filters.push(
      sql`exists (select 1 from ${itemArtist}
           where ${itemArtist.itemId} = ${item.id} and ${itemArtist.artistId} = ${query.artistId})`,
    );
  }
  if (query.categoryId) {
    // The category and everything below it. UNION, not UNION ALL: a loop could never run forever.
    filters.push(
      sql`exists (select 1 from ${itemCategory}
           where ${itemCategory.itemId} = ${item.id} and ${itemCategory.categoryId} in (
             with recursive tree(id) as (
               select ${query.categoryId}::text
               union
               select c.id from ${category} c join tree on c.parent_id = tree.id
             ) select id from tree))`,
    );
  }
  // Every word must be in the title, in the code or in an artist's name.
  for (const word of searchWords(query.q ?? "")) filters.push(itemHasWord(word));
  return filters;
}

export async function listItems(
  tx: Tx,
  orgId: string,
  query: z.output<typeof ItemQuery>,
): Promise<{ items: ItemJson[]; total: number }> {
  const where = and(...itemFilters(orgId, query));
  const byTitle = [asc(item.titleKey), asc(item.id)];
  const order =
    query.sort === "newest"
      ? [desc(item.createdAt), desc(item.id)]
      : query.sort === "year"
        ? [sql`${item.year} asc nulls last`, ...byTitle]
        : byTitle;
  const [count] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(item)
    .where(where);
  const rows = await tx
    .select()
    .from(item)
    .where(where)
    .orderBy(...order)
    .limit(query.limit)
    .offset(query.offset);
  return { items: await itemsJson(tx, rows), total: count?.total ?? 0 };
}

export interface AudioCheckJson {
  /** Live items, and how many of them still wait for a file or for its analysis. */
  items: number;
  withoutAudio: number;
  notAnalysed: number;
  /** Live items that play the same file as another live item. */
  sharingAudio: number;
  /** Live items whose file has at least one fault. */
  withFault: number;
  /** Live items per file fault. An item whose file has two faults counts under both. */
  faults: Record<FileFault, number>;
}

/** The state of the library's audio at a glance: what is missing, doubled or faulty. */
export async function audioCheck(tx: Tx, orgId: string): Promise<AudioCheckJson> {
  const live = and(eq(item.orgId, orgId), isNull(item.archivedAt));
  const [counts] = await tx
    .select({
      items: sql<number>`count(*)::int`,
      withoutAudio: sql<number>`(count(*) filter (where ${item.mediaFileId} is null))::int`,
      notAnalysed: sql<number>`(count(*) filter (where ${mediaFile.id} is not null and ${mediaFile.analysedAt} is null))::int`,
      sharingAudio: sql<number>`(count(*) filter (where ${sharesAudio}))::int`,
      withFault: sql<number>`(count(*) filter (where cardinality(${mediaFile.faults}) > 0))::int`,
    })
    .from(item)
    .leftJoin(mediaFile, and(eq(mediaFile.orgId, item.orgId), eq(mediaFile.id, item.mediaFileId)))
    .where(live);
  const perFault = await tx
    .select({ fault: sql<string>`fault`, items: sql<number>`count(*)::int` })
    .from(item)
    .innerJoin(mediaFile, and(eq(mediaFile.orgId, item.orgId), eq(mediaFile.id, item.mediaFileId)))
    .innerJoin(sql`unnest(${mediaFile.faults}) as fault`, sql`true`)
    .where(live)
    .groupBy(sql`fault`);
  const faults = noFaultsCounted();
  for (const row of perFault) {
    if (isFileFault(row.fault)) faults[row.fault] = row.items;
  }
  return {
    items: counts?.items ?? 0,
    withoutAudio: counts?.withoutAudio ?? 0,
    notAnalysed: counts?.notAnalysed ?? 0,
    sharingAudio: counts?.sharingAudio ?? 0,
    withFault: counts?.withFault ?? 0,
    faults,
  };
}

export async function getItem(tx: Tx, orgId: string, itemId: string): Promise<ItemJson | null> {
  const rows = await tx
    .select()
    .from(item)
    .where(and(eq(item.orgId, orgId), eq(item.id, itemId)));
  const [json] = await itemsJson(tx, rows);
  return json ?? null;
}

/** The ids of the artists with these names, in the order given; an artist not known yet is made. */
async function artistIds(tx: Tx, orgId: string, names: readonly string[]): Promise<string[]> {
  const wanted = new Map<string, string>();
  for (const name of names) {
    const key = nameKey(name);
    if (!wanted.has(key)) wanted.set(key, name);
  }
  if (wanted.size === 0) return [];
  await tx
    .insert(artist)
    .values([...wanted].map(([key, name]) => ({ id: newId("artist"), orgId, name, nameKey: key })))
    .onConflictDoNothing({ target: [artist.orgId, artist.nameKey] });
  const rows = await tx
    .select({ id: artist.id, nameKey: artist.nameKey })
    .from(artist)
    .where(and(eq(artist.orgId, orgId), inArray(artist.nameKey, [...wanted.keys()])));
  const idByKey = new Map(rows.map((row) => [row.nameKey, row.id]));
  return [...wanted.keys()].map((key) => idByKey.get(key)).filter((id) => id !== undefined);
}

async function setArtists(tx: Tx, orgId: string, itemId: string, names: readonly string[]): Promise<void> {
  const ids = await artistIds(tx, orgId, names);
  await tx.delete(itemArtist).where(and(eq(itemArtist.orgId, orgId), eq(itemArtist.itemId, itemId)));
  if (ids.length === 0) return;
  await tx.insert(itemArtist).values(ids.map((artistId, position) => ({ orgId, itemId, artistId, position })));
}

async function setCategories(tx: Tx, orgId: string, itemId: string, categoryIds: readonly string[]): Promise<void> {
  await tx.delete(itemCategory).where(and(eq(itemCategory.orgId, orgId), eq(itemCategory.itemId, itemId)));
  const unique = [...new Set(categoryIds)];
  if (unique.length === 0) return;
  await tx.insert(itemCategory).values(unique.map((categoryId) => ({ orgId, itemId, categoryId })));
}

/** Sets or clears the attributes named; attributes not named stay as they are. */
async function setAttributes(
  tx: Tx,
  orgId: string,
  itemId: string,
  values: Readonly<Record<string, string | null>>,
): Promise<void> {
  const entries = Object.entries(values);
  if (entries.length === 0) return;
  await tx.delete(itemAttribute).where(
    and(
      eq(itemAttribute.orgId, orgId),
      eq(itemAttribute.itemId, itemId),
      inArray(
        itemAttribute.attributeId,
        entries.map(([attributeId]) => attributeId),
      ),
    ),
  );
  const set = entries.flatMap(([attributeId, valueId]) =>
    valueId === null ? [] : [{ orgId, itemId, attributeId, valueId }],
  );
  if (set.length > 0) await tx.insert(itemAttribute).values(set);
}

const mustFind = (found: ItemJson | null): ItemJson => {
  if (!found) throw new Error("the item just written is not there");
  return found;
};

export async function createItem(tx: Tx, orgId: string, input: ItemInput, now: Date): Promise<ItemJson> {
  const id = newId("item");
  await tx.insert(item).values({
    id,
    orgId,
    kind: input.kind,
    title: input.title,
    titleKey: nameKey(input.title),
    year: input.year,
    album: input.album,
    code: input.code,
    dayPartId: input.dayPartId,
    ...cueColumns(input.cues),
    createdAt: now,
    updatedAt: now,
  });
  await setArtists(tx, orgId, id, input.artists);
  await setCategories(tx, orgId, id, input.categoryIds);
  await setAttributes(tx, orgId, id, input.attributes);
  return mustFind(await getItem(tx, orgId, id));
}

/** Changes what the patch names. Null when there is no such item. */
export async function updateItem(
  tx: Tx,
  orgId: string,
  itemId: string,
  patch: ItemChange,
  now: Date,
): Promise<{ before: ItemJson; after: ItemJson } | null> {
  const [row] = await tx
    .select()
    .from(item)
    .where(and(eq(item.orgId, orgId), eq(item.id, itemId)))
    .for("update");
  if (!row) return null;
  const [before] = await itemsJson(tx, [row]);
  if (!before) return null;

  const archivedAt = patch.archived === undefined ? row.archivedAt : patch.archived ? (row.archivedAt ?? now) : null;
  await tx
    .update(item)
    .set({
      kind: patch.kind ?? row.kind,
      title: patch.title ?? row.title,
      titleKey: nameKey(patch.title ?? row.title),
      year: patch.year === undefined ? row.year : patch.year,
      album: patch.album === undefined ? row.album : patch.album,
      code: patch.code === undefined ? row.code : patch.code,
      dayPartId: patch.dayPartId === undefined ? row.dayPartId : patch.dayPartId,
      ...(patch.cues === undefined ? {} : cueColumns(patch.cues)),
      archivedAt,
      updatedAt: now,
    })
    .where(and(eq(item.orgId, orgId), eq(item.id, itemId)));
  if (patch.artists) await setArtists(tx, orgId, itemId, patch.artists);
  if (patch.categoryIds) await setCategories(tx, orgId, itemId, patch.categoryIds);
  if (patch.attributes) await setAttributes(tx, orgId, itemId, patch.attributes);
  return { before, after: mustFind(await getItem(tx, orgId, itemId)) };
}

/** Which field of a request a failed foreign key belongs to. */
const FOREIGN_KEY_FIELDS: Readonly<Record<string, { path: string; message: string }>> = {
  item_day_part_fk: { path: "dayPartId", message: "Unknown day part." },
  item_category_category_fk: { path: "categoryIds", message: "Unknown category." },
  item_attribute_value_fk: { path: "attributes", message: "Unknown attribute or value." },
  category_parent_fk: { path: "parentId", message: "Unknown category." },
};

/** A request that names something that does not exist is the caller's mistake: 400, not 500. */
export function asInvalidReference(error: unknown): unknown {
  const failed = postgresError(error);
  const field = failed?.code === "23503" && failed.constraint ? FOREIGN_KEY_FIELDS[failed.constraint] : undefined;
  return field ? invalid([field]) : error;
}

export interface CategoryJson {
  id: string;
  parentId: string | null;
  name: string;
  /** Items directly in the category that are not archived. */
  items: number;
}

/**
 * Counts of live items, as sub-queries in a select list. They are written out by hand: Drizzle
 * drops the table name from a column it renders inside a select list, which a correlated
 * sub-query cannot do without.
 */
const liveItemsInCategory = sql<number>`(select count(*)::int from item_category ic
    join item i on i.org_id = ic.org_id and i.id = ic.item_id
   where ic.category_id = category.id and i.archived_at is null)`;
const liveItemsOfArtist = sql<number>`(select count(*)::int from item_artist ia
    join item i on i.org_id = ia.org_id and i.id = ia.item_id
   where ia.artist_id = artist.id and i.archived_at is null)`;
const liveItemsInDayPart = sql<number>`(select count(*)::int from item i
   where i.org_id = day_part.org_id and i.day_part_id = day_part.id and i.archived_at is null)`;

export function listCategories(tx: Tx, orgId: string): Promise<CategoryJson[]> {
  return tx
    .select({
      id: category.id,
      parentId: category.parentId,
      name: category.name,
      items: liveItemsInCategory,
    })
    .from(category)
    .where(eq(category.orgId, orgId))
    .orderBy(asc(category.nameKey), asc(category.id));
}

/** Would making `parentId` the parent of `categoryId` put the category below itself? */
export async function wouldLoop(tx: Tx, categoryId: string, parentId: string): Promise<boolean> {
  const found = await tx.execute(
    sql`with recursive tree(id) as (
          select ${categoryId}::text
          union
          select c.id from ${category} c join tree on c.parent_id = tree.id
        ) select 1 from tree where id = ${parentId} limit 1`,
  );
  return found.rows.length > 0;
}

export interface ArtistJson {
  id: string;
  name: string;
  items: number;
}

export async function listArtists(
  tx: Tx,
  orgId: string,
  query: { q?: string | undefined; limit: number; offset: number },
): Promise<{ artists: ArtistJson[]; total: number }> {
  const filters: SQL[] = [eq(artist.orgId, orgId)];
  for (const word of searchWords(query.q ?? "")) filters.push(sql`${artist.nameKey} like ${containing(word)}`);
  const where = and(...filters);
  const [count] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(artist)
    .where(where);
  const artists = await tx
    .select({
      id: artist.id,
      name: artist.name,
      items: liveItemsOfArtist,
    })
    .from(artist)
    .where(where)
    .orderBy(asc(artist.nameKey), asc(artist.id))
    .limit(query.limit)
    .offset(query.offset);
  return { artists, total: count?.total ?? 0 };
}

export interface DayPartJson {
  id: string;
  name: string;
  /** 168 characters, `1` for allowed: Monday 00:00 first, Sunday 23:00 last. */
  hours: string;
  /** Items that may only play in this day part and are not archived. */
  items: number;
}

export function listDayParts(tx: Tx, orgId: string): Promise<DayPartJson[]> {
  return tx
    .select({
      id: dayPart.id,
      name: dayPart.name,
      hours: dayPart.hours,
      items: liveItemsInDayPart,
    })
    .from(dayPart)
    .where(eq(dayPart.orgId, orgId))
    .orderBy(asc(dayPart.nameKey), asc(dayPart.id));
}

export interface AttributeJson {
  id: string;
  name: string;
  values: { id: string; name: string }[];
}

export async function listAttributes(tx: Tx, orgId: string, attributeId?: string): Promise<AttributeJson[]> {
  const attributes = await tx
    .select({ id: attribute.id, name: attribute.name })
    .from(attribute)
    .where(and(eq(attribute.orgId, orgId), attributeId === undefined ? undefined : eq(attribute.id, attributeId)))
    .orderBy(asc(attribute.nameKey), asc(attribute.id));
  const values = await tx
    .select({ id: attributeValue.id, attributeId: attributeValue.attributeId, name: attributeValue.name })
    .from(attributeValue)
    .where(
      and(
        eq(attributeValue.orgId, orgId),
        attributeId === undefined ? undefined : eq(attributeValue.attributeId, attributeId),
      ),
    )
    .orderBy(asc(attributeValue.position), asc(attributeValue.id));
  const byAttribute = new Map<string, { id: string; name: string }[]>();
  for (const value of values) push(byAttribute, value.attributeId, { id: value.id, name: value.name });
  return attributes.map((row) => ({ ...row, values: byAttribute.get(row.id) ?? [] }));
}

export async function createAttribute(
  tx: Tx,
  orgId: string,
  input: { name: string; values: readonly string[] },
): Promise<AttributeJson> {
  const id = newId("attribute");
  await tx.insert(attribute).values({ id, orgId, name: input.name, nameKey: nameKey(input.name) });
  const values = input.values.map((name, position) => ({
    id: newId("attributeValue"),
    orgId,
    attributeId: id,
    name,
    nameKey: nameKey(name),
    position,
  }));
  if (values.length > 0) await tx.insert(attributeValue).values(values);
  return { id, name: input.name, values: values.map((value) => ({ id: value.id, name: value.name })) };
}

/** Renames the attribute and makes its values the list given. Null when there is no such attribute. */
export async function updateAttribute(
  tx: Tx,
  orgId: string,
  attributeId: string,
  patch: z.output<typeof AttributePatch>,
): Promise<{ before: AttributeJson; after: AttributeJson } | null> {
  const [locked] = await tx
    .select({ id: attribute.id })
    .from(attribute)
    .where(and(eq(attribute.orgId, orgId), eq(attribute.id, attributeId)))
    .for("update");
  if (!locked) return null;
  const [before] = await listAttributes(tx, orgId, attributeId);
  if (!before) return null;

  if (patch.name !== undefined) {
    await tx
      .update(attribute)
      .set({ name: patch.name, nameKey: nameKey(patch.name) })
      .where(and(eq(attribute.orgId, orgId), eq(attribute.id, attributeId)));
  }
  if (patch.values) {
    const known = new Set(before.values.map((value) => value.id));
    const kept = patch.values.flatMap((value) => (value.id === undefined ? [] : [value.id]));
    const stranger = kept.findIndex((id) => !known.has(id));
    if (stranger !== -1) throw invalid([{ path: `values.${stranger}.id`, message: "Not a value of this attribute." }]);
    if (new Set(kept).size !== kept.length) throw invalid([{ path: "values", message: "A value is listed twice." }]);

    const ofAttribute = and(eq(attributeValue.orgId, orgId), eq(attributeValue.attributeId, attributeId));
    // A value left out goes, and with it the items' use of it (the foreign key cascades).
    await tx
      .delete(attributeValue)
      .where(and(ofAttribute, kept.length > 0 ? notInArray(attributeValue.id, kept) : undefined));
    // Two values may swap names: park every kept key first so no step meets a taken name.
    // A real key never starts with a space.
    if (kept.length > 0) {
      await tx
        .update(attributeValue)
        .set({ nameKey: sql`' ' || ${attributeValue.id}` })
        .where(and(ofAttribute, inArray(attributeValue.id, kept)));
    }
    const added: (typeof attributeValue.$inferInsert)[] = [];
    const renames: (() => Promise<unknown>)[] = [];
    for (const [position, value] of patch.values.entries()) {
      if (value.id === undefined) {
        added.push({
          id: newId("attributeValue"),
          orgId,
          attributeId,
          name: value.name,
          nameKey: nameKey(value.name),
          position,
        });
      } else {
        const id = value.id;
        renames.push(() =>
          tx
            .update(attributeValue)
            .set({ name: value.name, nameKey: nameKey(value.name), position })
            .where(and(ofAttribute, eq(attributeValue.id, id))),
        );
      }
    }
    await inOrder(renames);
    if (added.length > 0) await tx.insert(attributeValue).values(added);
  }
  const [after] = await listAttributes(tx, orgId, attributeId);
  return after ? { before, after } : null;
}
