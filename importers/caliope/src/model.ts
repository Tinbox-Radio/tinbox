import { z } from "zod";

/**
 * The part of a Caliope OnAir library the import reads, as plain data. source.ts fills it from
 * the Caliope database (schema 1.2.5); tests build it by hand.
 */

export interface CaliopeCategory {
  id: number;
  name: string;
  parentId: number | null;
}

export interface CaliopeDayPart {
  id: number;
  name: string;
  /** Monday to Sunday, each 24 characters of 0 and 1, the hour of the day as the index. */
  days: readonly string[];
}

/** Caliope calls a property of items a grid, and its values columns. */
export interface CaliopeGrid {
  id: number;
  name: string;
  columns: { id: number; number: number; name: string }[];
}

export interface CaliopeItem {
  id: number;
  name: string;
  /** Standard, Jingle, Commercial, Promo, Agenda, Info, Background or empty. */
  type: string;
  /** Milliseconds; see cuesOf() in map.ts for what each is measured from. */
  preroll: number;
  intro: number;
  outro: number;
  nextpoint: number;
  postroll: number;
  length: number;
  year: number | null;
  hidden: boolean;
  /** The station's own code; the ad planner names spots by it. */
  mediaId: string | null;
  album: string | null;
  dayPartId: number | null;
  mood: number | null;
  createdAt: Date | null;
  /** Folder and file name as Caliope stores them, such as `U:\muziek1` and `Song.mp3`. */
  folder: string | null;
  fileName: string | null;
  /** First-named artist first. */
  artists: string[];
  categoryIds: number[];
  gridColumnIds: number[];
}

export interface CaliopeLibrary {
  categories: CaliopeCategory[];
  dayParts: CaliopeDayPart[];
  grids: CaliopeGrid[];
  items: CaliopeItem[];
  /** Audio files Caliope knows that no item uses; they are not imported. */
  unusedSoundFiles: number;
}

/** Rows as the Caliope database returns them. Validated, because it is another system's data. */
const Int = z.number().int();
const HourMask = z.string().regex(/^[01]{24}$/);

export const CategoryRow = z.object({
  category_id: Int,
  category_name: z.string(),
  category_parent_id: Int.nullable(),
});

export const DayPartRow = z.object({
  day_part_id: Int,
  day_part_name: z.string().nullable(),
  mon: HourMask,
  tue: HourMask,
  wed: HourMask,
  thu: HourMask,
  fri: HourMask,
  sat: HourMask,
  sun: HourMask,
});

export const GridColumnRow = z.object({
  grid_id: Int,
  grid_name: z.string().nullable(),
  grid_column_id: Int,
  grid_number: Int.nullable(),
  grid_column_name: z.string().nullable(),
});

export const ItemRow = z.object({
  playitem_id: Int,
  playitem_name: z.string().nullable(),
  playitem_type: z.string().nullable(),
  preroll: Int,
  intro: Int,
  outro: Int,
  nextpoint: Int,
  postroll: Int,
  playitem_length: Int,
  year: Int.nullable(),
  hidden: z.boolean(),
  media_id: z.string().nullable(),
  cd_playitem: z.string().nullable(),
  day_part_id: Int.nullable(),
  mood: Int.nullable(),
  create_date: z.date().nullable(),
  path_name: z.string().nullable(),
  sound_file_name: z.string().nullable(),
});

export const ItemArtistRow = z.object({ playitem_id: Int, artist_name: z.string().nullable() });
export const ItemCategoryRow = z.object({ playitem_id: Int, category_id: Int });
export const ItemGridColumnRow = z.object({ playitem_id: Int, grid_column_id: Int });
export const CountRow = z.object({ n: Int });
