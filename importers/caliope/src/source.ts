import { Client } from "pg";
import type { z } from "zod";
import {
  CategoryRow,
  ClockItemRow,
  ClockRow,
  CommandRow,
  CountRow,
  DayPartRow,
  GridColumnRow,
  ItemArtistRow,
  ItemCategoryRow,
  ItemGridColumnRow,
  ItemRow,
  PlayRow,
  SeparationRow,
  TemplateClockRow,
  TemplateRow,
  WeekRow,
  type CaliopeGrid,
  type CaliopeItem,
  type CaliopeLibrary,
  type CaliopePlay,
  type CaliopeProgramming,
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

/** Runs a query whose tables are written `@.name` in the given schema and validates its rows. */
function reader(query: CaliopeQuery, schema: string) {
  if (!SCHEMA_NAME.test(schema)) throw new Error(`not a schema name: ${schema}`);
  return async <T extends z.ZodType>(row: T, text: string): Promise<z.output<T>[]> =>
    row.array().parse(await query(text.replaceAll("@.", `${schema}.`)));
}

/**
 * Reads the library from a Caliope OnAir database (schema 1.2.5, as Radio Beach runs it).
 * `schema` is where its tables live: `public` in a real Caliope, another name in tests.
 */
export async function readCaliopeLibrary(query: CaliopeQuery, schema = "public"): Promise<CaliopeLibrary> {
  const rows = reader(query, schema);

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
            p.year, p.hidden, p.media_id, p.cd_playitem, p.day_part_id, p.mood, p.create_date, p.last_played,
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
      lastPlayedAt: row.last_played,
      folder: row.path_name,
      fileName: row.sound_file_name,
      artists: artistsOf.get(row.playitem_id) ?? [],
      categoryIds: categoriesOf.get(row.playitem_id) ?? [],
      gridColumnIds: gridColumnsOf.get(row.playitem_id) ?? [],
    })),
    unusedSoundFiles: unused[0]?.n ?? 0,
  };
}

/** Reads clocks, the commands they place, day templates and the week. */
export async function readCaliopeProgramming(query: CaliopeQuery, schema = "public"): Promise<CaliopeProgramming> {
  const rows = reader(query, schema);
  const commands = await rows(
    CommandRow,
    `select c.command_id, c.command_type_id, t.command_type_name, c.command_value, c.remark, c.avg_length,
            c.news_file
       from @.command c left join @.command_type t on t.command_type_id = c.command_type_id
      order by c.command_id`,
  );
  const clocks = await rows(ClockRow, "select clock_id, clock_name from @.clock order by clock_id");
  const clockItems = await rows(
    ClockItemRow,
    `select clock_id, playitem_id, category_id, command_id from @.clock_item
      order by clock_id, counter, clock_item_id`,
  );
  const templates = await rows(TemplateRow, "select template_id, template_name from @.template order by template_id");
  const templateClocks = await rows(
    TemplateClockRow,
    `select template_id, hour::int as hour, minute::int as minute, clock_id from @.template_clock
      order by template_id, hour, minute, template_clock_id`,
  );
  const week = await rows(
    WeekRow,
    `select license_id, day::int as day, template_id from @.default_day_template
      order by license_id, day, default_day_template_id`,
  );
  const [separation] = await rows(
    SeparationRow,
    `select max(default_artist_separation)::int as artist, max(default_title_separation)::int as title
       from @.category_rule`,
  );

  const itemsOf = new Map<number, CaliopeProgramming["clocks"][number]["items"]>();
  for (const row of clockItems) {
    push(itemsOf, row.clock_id, { itemId: row.playitem_id, categoryId: row.category_id, commandId: row.command_id });
  }
  const slotsOf = new Map<number, CaliopeProgramming["templates"][number]["slots"]>();
  for (const row of templateClocks) {
    push(slotsOf, row.template_id, { hour: row.hour, minute: row.minute, clockId: row.clock_id });
  }
  return {
    commands: commands.map((row) => ({
      id: row.command_id,
      type: row.command_type_id,
      typeName: row.command_type_name ?? "",
      value: row.command_value,
      name: row.remark ?? "",
      avgLengthMs: row.avg_length ?? 0,
      newsFile: row.news_file === null || row.news_file.trim() === "" ? null : row.news_file,
    })),
    clocks: clocks.map((row) => ({ id: row.clock_id, name: row.clock_name, items: itemsOf.get(row.clock_id) ?? [] })),
    templates: templates.map((row) => ({
      id: row.template_id,
      name: row.template_name,
      slots: slotsOf.get(row.template_id) ?? [],
    })),
    week: week.map((row) => ({ licenseId: row.license_id, weekday: row.day, templateId: row.template_id })),
    artistSeparation: separation?.artist ?? 0,
    titleSeparation: separation?.title ?? 0,
  };
}

const TIME_ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;
const PLAY_PAGE = 20_000;

export interface PlayWindow {
  /**
   * The station's time zone. Caliope writes its play log in the station's wall-clock time; the
   * hour that happens twice when the clocks go back cannot be told apart and is read as the later.
   */
  timeZone: string;
  /** How many days back from the newest play to read everything. */
  days: number;
  /**
   * Items whose every play is read, however old: the spots, whose plays are the proof of play an
   * advertiser may ask for years later.
   */
  everyPlayOf?: readonly number[];
}

const toPlay = (row: z.output<typeof PlayRow>): CaliopePlay => ({
  id: row.buma_id,
  itemId: row.playitem_id,
  startedAt: row.started_at,
  // An item on air while the clocks go back ends, on paper, before it started.
  endedAt: row.ended_at !== null && row.ended_at.getTime() >= row.started_at.getTime() ? row.ended_at : null,
});

/**
 * Reads the play log in pages, oldest first: every play of the last `days` days, and before that
 * only each item's most recent play, which is what a rotation needs to carry on. Of the items in
 * `everyPlayOf` it reads every play.
 */
export async function* readCaliopePlays(
  query: CaliopeQuery,
  window: PlayWindow,
  schema = "public",
): AsyncGenerator<CaliopePlay[]> {
  if (!TIME_ZONE.test(window.timeZone)) throw new Error(`not a time zone: ${window.timeZone}`);
  if (!Number.isInteger(window.days) || window.days < 0) throw new Error(`not a number of days: ${window.days}`);
  const rows = reader(query, schema);
  const columns = `b.buma_id, b.playitem_id,
            b.start_date at time zone '${window.timeZone}' as started_at,
            b.end_date at time zone '${window.timeZone}' as ended_at`;
  const since = `(select max(start_date) - interval '${window.days} days' from @.buma)`;
  const every = window.everyPlayOf ?? [];
  if (!every.every((id) => Number.isSafeInteger(id))) throw new Error("not a list of item ids");
  // Numbers only, checked above: the list is written into the query.
  const whole = `b.playitem_id = any(array[${every.join(",")}]::int[])`;
  const older = await rows(
    PlayRow,
    `select distinct on (b.playitem_id) ${columns}
       from @.buma b
      where b.start_date is not null and b.start_date < ${since} and not ${whole}
        and not exists (select 1 from @.buma r where r.playitem_id = b.playitem_id and r.start_date >= ${since})
      order by b.playitem_id, b.start_date desc, b.buma_id desc`,
  );
  if (older.length > 0) yield older.map(toPlay);

  let after = 0;
  for (;;) {
    // One page after the other: the next page starts where this one ended.
    // oxlint-disable-next-line no-await-in-loop
    const page = await rows(
      PlayRow,
      `select ${columns} from @.buma b
        where (b.start_date >= ${since} or (b.start_date is not null and ${whole})) and b.buma_id > ${after}
        order by b.buma_id limit ${PLAY_PAGE}`,
    );
    if (page.length === 0) return;
    yield page.map(toPlay);
    after = page.at(-1)?.buma_id ?? after;
    if (page.length < PLAY_PAGE) return;
  }
}
