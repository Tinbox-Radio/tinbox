import { isId, isWeekMask, nameKey, type IdKind } from "@tinbox/db";
import { ITEM_KINDS } from "@tinbox/db/schema";
import { FILE_FAULTS } from "@tinbox/library";
import { z } from "zod";

/** Request bodies and queries of the library API. */

const idOf = (kind: IdKind) => z.string().refine((value) => isId(kind, value), "Not an id of the right kind.");

/** A name people gave something: trimmed, and not only white space or accents. */
const LibraryName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => nameKey(value) !== "", "Needs at least one letter or digit.");

const Text = z.string().trim().min(1).max(200);

/** A position in a file. Nothing in a library runs longer than a day. */
const Ms = z
  .number()
  .int()
  .min(0)
  .max(24 * 3600 * 1000);

export const ItemKind = z.enum(ITEM_KINDS);

/** Cue points in milliseconds from the start of the file. Leave out or null what is not set. */
export const Cues = z
  .strictObject({
    inMs: Ms.nullable().default(null),
    introMs: Ms.nullable().default(null),
    outroMs: Ms.nullable().default(null),
    segueMs: Ms.nullable().default(null),
    outMs: Ms.nullable().default(null),
  })
  .superRefine((cues, ctx) => {
    const start = cues.inMs ?? 0;
    const end = cues.outMs;
    if (end !== null && start >= end) {
      ctx.addIssue({ code: "custom", path: ["outMs"], message: "Playback must stop after it starts." });
      return;
    }
    for (const name of ["introMs", "outroMs", "segueMs"] as const) {
      const at = cues[name];
      if (at === null) continue;
      if (at < start || (end !== null && at > end)) {
        ctx.addIssue({ code: "custom", path: [name], message: "Must lie between the start and the end of playback." });
      }
    }
  });

const ArtistNames = z.array(LibraryName).max(20);
const CategoryIds = z.array(idOf("category")).max(50);
/** Attribute id to value id; null clears the attribute on the item. */
const AttributeValues = z.record(idOf("attribute"), idOf("attributeValue").nullable());
const Year = z.number().int().min(1000).max(2999);

export const NewItem = z.strictObject({
  kind: ItemKind,
  title: LibraryName,
  /** Artist names, first-named first. An artist that does not exist yet is made. */
  artists: ArtistNames.default([]),
  categoryIds: CategoryIds.default([]),
  attributes: AttributeValues.default({}),
  year: Year.nullable().default(null),
  album: Text.nullable().default(null),
  code: Text.nullable().default(null),
  dayPartId: idOf("dayPart").nullable().default(null),
  cues: Cues.nullable().default(null),
});

/** Only what is sent changes. `artists` and `categoryIds` replace the whole list. */
export const ItemPatch = z.strictObject({
  kind: ItemKind.optional(),
  title: LibraryName.optional(),
  artists: ArtistNames.optional(),
  categoryIds: CategoryIds.optional(),
  attributes: AttributeValues.optional(),
  year: Year.nullable().optional(),
  album: Text.nullable().optional(),
  code: Text.nullable().optional(),
  dayPartId: idOf("dayPart").nullable().optional(),
  cues: Cues.nullable().optional(),
  archived: z.boolean().optional(),
});

export const ItemQuery = z.strictObject({
  /** Words from the title, an artist's name or the code. */
  q: z.string().trim().max(100).optional(),
  kind: ItemKind.optional(),
  /** Items in this category or in one below it. */
  categoryId: idOf("category").optional(),
  artistId: idOf("artist").optional(),
  /** `shared`: another live item plays the very same file, which is how a duplicate looks. */
  audio: z.enum(["missing", "present", "shared"]).optional(),
  /** Items whose file has this fault, or `any` fault at all. */
  fault: z.enum([...FILE_FAULTS, "any"]).optional(),
  archived: z.enum(["exclude", "include", "only"]).default("exclude"),
  sort: z.enum(["title", "newest", "year"]).default("title"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
});

/** How an item's cue points follow the file it is given (`cuesForFile` of @tinbox/library). */
export const ItemAudioQuery = z.strictObject({ cues: z.enum(["keep", "measure"]).default("keep") });

/** An upload of an item's audio straight to the bucket, asked for with the file's length. */
export const NewItemUpload = z.strictObject({ bytes: z.int().min(1) });

/** An upload to the bucket that has been sent: the ticket it was opened with, and the file's name. */
export const ItemUploaded = z.strictObject({
  upload: z.string().min(1).max(2000),
  name: z.string().max(1000).nullable().default(null),
});

export const NewCategory = z.strictObject({ name: LibraryName, parentId: idOf("category").nullable().default(null) });
export const CategoryPatch = z.strictObject({
  name: LibraryName.optional(),
  parentId: idOf("category").nullable().optional(),
});

export const ArtistQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
});
export const ArtistPatch = z.strictObject({ name: LibraryName });

const WeekMask = z.string().refine(isWeekMask, "168 characters of 0 and 1: Monday 00:00 first, Sunday 23:00 last.");
export const NewDayPart = z.strictObject({ name: LibraryName, hours: WeekMask });
export const DayPartPatch = z.strictObject({ name: LibraryName.optional(), hours: WeekMask.optional() });

const uniqueNames = (names: readonly string[]): boolean => new Set(names.map(nameKey)).size === names.length;

export const NewAttribute = z.strictObject({
  name: LibraryName,
  /** In the order lists show them. */
  values: z.array(LibraryName).max(100).refine(uniqueNames, "Two values have the same name.").default([]),
});

/**
 * `values` is the whole list in its new order: a value with an id is kept (and renamed), one
 * without is new, and a value left out is removed, also from the items that had it.
 */
export const AttributePatch = z.strictObject({
  name: LibraryName.optional(),
  values: z
    .array(z.strictObject({ id: idOf("attributeValue").optional(), name: LibraryName }))
    .max(100)
    .refine((values) => uniqueNames(values.map((value) => value.name)), "Two values have the same name.")
    .optional(),
});
