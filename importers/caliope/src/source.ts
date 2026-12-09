import { Client } from "pg";
import type { z } from "zod";
import {
  CategoryRow,
  CountRow,
  DayPartRow,
  GridColumnRow,
  ItemArtistRow,
  ItemCategoryRow,
  ItemGridColumnRow,
  ItemRow,
  type CaliopeGrid,
  type CaliopeItem,
  type CaliopeLibrary,
} from "./model.ts";

/** Runs one read-only query on the Caliope database and returns its rows. */
export type CaliopeQuery = (text: string) => Promise<unknown[]>;

export interface CaliopeConnection {
  query: CaliopeQuery;
  close(): Promise<void>;
}

/**
 * Connects to a Caliope database. Every transaction on the connection is read-only, so an import
 * can never change the system it reads from.
 */
export async function openCaliope(connectionString: string): Promise<CaliopeConnection> {
  const client = new Client({
    connectionString,
    application_name: "tinbox-importer",
    options: "-c default_transaction_read_only=on",
  });
  await client.connect();
  return {
    async query(text) {
      const result = await client.query<Record<string, unknown>>(text);
      return result.rows;
    },
    close: () => client.end(),
  };
}

const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

const push = <T>(map: Map<number, T[]>, key: number, value: T): void => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/**
 * Reads the library from a Caliope OnAir database (schema 1.2.5, as Radio Beach runs it).
 * `schema` is where its tables live: `public` in a real Caliope, another name in tests.
 */
export async function readCaliopeLibrary(query: CaliopeQuery, schema = "public"): Promise<CaliopeLibrary> {
  if (!SCHEMA_NAME.test(schema)) throw new Error(`not a schema name: ${schema}`);
  const rows = async <T extends z.ZodType>(row: T, text: string): Promise<z.output<T>[]> =>
    row.array().parse(await query(text.replaceAll("@.", `${schema}.`)));

  // One query at a time: the connection takes no more.
  const categories = await rows(
    CategoryRow,
    "select category_id, category_name, category_parent_id from @.category order by category_id",
  );
  const dayParts = await rows(
    DayPartRow,
    "select day_part_id, day_part_name, mon, tue, wed, thu, fri, sat, sun from @.day_part order by day_part_id",
  );
  const gridColumns = await rows(
    GridColumnRow,
    `select g.grid_id, g.grid_name, c.grid_column_id, c.grid_number, c.grid_column_name
       from @.grid g join @.grid_column c on c.grid_id = g.grid_id
      order by g.grid_id, c.grid_number, c.grid_column_id`,
  );
  const items = await rows(
    ItemRow,
    `select p.playitem_id, p.playitem_name, p.playitem_type::text as playitem_type,
            p.preroll, p.intro, p.outro, p.nextpoint, p.postroll, p.playitem_length,
            p.year, p.hidden, p.media_id, p.cd_playitem, p.day_part_id, p.mood, p.create_date,
            s.path_name, s.sound_file_name
       from @.playitem p left join @.sound_file s on s.sound_file_id = p.sound_file_id
      order by p.playitem_id`,
  );
  const itemArtists = await rows(
    ItemArtistRow,
    `select pa.playitem_id, a.artist_name
       from @.playitem_artist pa join @.artist a on a.artist_id = pa.artist_id
      order by pa.playitem_id, pa.ordering, pa.playitem_artist_id`,
  );
  const itemCategories = await rows(
    ItemCategoryRow,
    "select playitem_id, category_id from @.playitem_category order by playitem_id, category_id",
  );
  const itemGridColumns = await rows(
    ItemGridColumnRow,
    "select playitem_id, grid_column_id from @.playitem_grid_column order by playitem_id, grid_column_id",
  );
  const unused = await rows(
    CountRow,
    `select count(*)::int as n from @.sound_file s
      where not exists (select 1 from @.playitem p where p.sound_file_id = s.sound_file_id)`,
  );

  const grids = new Map<number, CaliopeGrid>();
  for (const row of gridColumns) {
    const grid = grids.get(row.grid_id) ?? { id: row.grid_id, name: row.grid_name ?? "", columns: [] };
    grid.columns.push({
      id: row.grid_column_id,
      number: row.grid_number ?? grid.columns.length,
      name: row.grid_column_name ?? "",
    });
    grids.set(row.grid_id, grid);
  }

  const artistsOf = new Map<number, string[]>();
  for (const row of itemArtists) push(artistsOf, row.playitem_id, row.artist_name ?? "");
  const categoriesOf = new Map<number, number[]>();
  for (const row of itemCategories) push(categoriesOf, row.playitem_id, row.category_id);
  const gridColumnsOf = new Map<number, number[]>();
  for (const row of itemGridColumns) push(gridColumnsOf, row.playitem_id, row.grid_column_id);

  return {
    categories: categories.map((row) => ({
      id: row.category_id,
      name: row.category_name,
      parentId: row.category_parent_id,
    })),
    dayParts: dayParts.map((row) => ({
      id: row.day_part_id,
      name: row.day_part_name ?? "",
      days: [row.mon, row.tue, row.wed, row.thu, row.fri, row.sat, row.sun],
    })),
    grids: [...grids.values()],
    items: items.map((row): CaliopeItem => ({
      id: row.playitem_id,
      name: row.playitem_name ?? "",
      type: row.playitem_type ?? "",
      preroll: row.preroll,
      intro: row.intro,
      outro: row.outro,
      nextpoint: row.nextpoint,
      postroll: row.postroll,
      length: row.playitem_length,
      year: row.year,
      hidden: row.hidden,
      mediaId: row.media_id,
      album: row.cd_playitem,
      dayPartId: row.day_part_id,
      mood: row.mood,
      createdAt: row.create_date,
      folder: row.path_name,
      fileName: row.sound_file_name,
      artists: artistsOf.get(row.playitem_id) ?? [],
      categoryIds: categoriesOf.get(row.playitem_id) ?? [],
      gridColumnIds: gridColumnsOf.get(row.playitem_id) ?? [],
    })),
    unusedSoundFiles: unused[0]?.n ?? 0,
  };
}
