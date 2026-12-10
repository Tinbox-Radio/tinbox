import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * An organisation's library, as the API tells it: its items with the file behind each, the
 * categories they are sorted in, and how the audio stands as a whole. The library belongs to the
 * organisation; every station of it plays from the same one.
 */

const When = z.iso.datetime();

export const ItemKind = z.enum(["song", "jingle", "spot", "promo", "other"]);
export type ItemKind = z.infer<typeof ItemKind>;

/**
 * Why an item cannot go on air as it is: the judgement a day's log is made with, so what it names
 * is what no box is given. An item that is put away plays nowhere, also where it was planned.
 */
export const NotPlayable = z.enum(["archived", "no_audio", "bad_file", "no_length", "unknown_item"]);
export type NotPlayable = z.infer<typeof NotPlayable>;

/** Where an item starts and ends on air, in milliseconds from the start of its file. */
export const Cues = z.object({
  inMs: z.number().nullable(),
  /** Where the singing starts. */
  introMs: z.number().nullable(),
  /** Where the singing ends. */
  outroMs: z.number().nullable(),
  /** Where the next item starts. */
  segueMs: z.number().nullable(),
  outMs: z.number().nullable(),
  /** Who set them: an import, Tinbox's own measurement, or a person. */
  source: z.enum(["import", "analysis", "manual"]).nullable(),
});
export type Cues = z.infer<typeof Cues>;

/** How a file is coded. The bit rate is the audio alone, averaged over the file. */
export const AudioFormat = z.object({
  container: z.string(),
  codec: z.string(),
  lossy: z.boolean(),
  sampleRate: z.number(),
  channels: z.number(),
  bitrateKbps: z.number(),
});
export type AudioFormat = z.infer<typeof AudioFormat>;

/** The file stored for an item. */
export const ItemAudio = z.object({
  id: z.string(),
  bytes: z.number(),
  /** False until Tinbox has measured the file; what follows is empty until then. */
  analysed: z.boolean(),
  /** Null when the file cannot be played. */
  durationMs: z.number().nullable(),
  /** Integrated loudness (EBU R 128). */
  loudnessLufs: z.number().nullable(),
  format: AudioFormat.nullable(),
  /** What is wrong with the file, by the API's limits. A fault this page has no words for is still a fault. */
  faults: z.array(z.string()),
});
export type ItemAudio = z.infer<typeof ItemAudio>;

export const LibraryItem = z.object({
  id: z.string(),
  kind: ItemKind,
  title: z.string(),
  /** First-named artist first. */
  artists: z.array(z.object({ id: z.string(), name: z.string() })),
  categoryIds: z.array(z.string()),
  year: z.number().nullable(),
  album: z.string().nullable(),
  /** The station's own number for it, such as a spot's. */
  code: z.string().nullable(),
  cues: Cues.nullable(),
  /** Its time on air: by its cue points, else the length of its file; null when neither says. */
  lengthMs: z.number().nullable(),
  audio: ItemAudio.nullable(),
  /** Where an import expects the audio to come from. */
  sourcePath: z.string().nullable(),
  /** Put away: it plays nowhere and shows only when asked for. */
  archived: z.boolean(),
  createdAt: When,
  updatedAt: When,
});
export type LibraryItem = z.infer<typeof LibraryItem>;

export const LibraryItems = z.object({
  items: z.array(LibraryItem),
  /** How many items the question finds in all, of which `items` is one page. */
  total: z.number(),
});
export type LibraryItems = z.infer<typeof LibraryItems>;

export const Category = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  /** Items directly in the category that are not put away. */
  items: z.number(),
});
export type Category = z.infer<typeof Category>;

const Categories = z.object({ categories: z.array(Category) });

/** How the audio of the live items stands. */
export const AudioCheck = z.object({
  items: z.number(),
  withoutAudio: z.number(),
  notAnalysed: z.number(),
  /** Items that play the same file as another item: how a duplicate looks. */
  sharingAudio: z.number(),
  /** Items whose file has at least one fault. */
  withFault: z.number(),
  /** Items per fault; an item whose file has two faults counts under both. */
  faults: z.record(z.string(), z.number()),
});
export type AudioCheck = z.infer<typeof AudioCheck>;

/** What a page of items is asked with. Everything left out is not asked for. */
export interface ItemsAsked {
  /** Words from the title, an artist's name or the code. */
  q?: string;
  kind?: ItemKind;
  /** Items in this category or in one below it. */
  categoryId?: string;
  audio?: "missing" | "shared";
  fault?: "any";
  archived?: "only";
  limit: number;
  offset: number;
}

const library = (orgId: string): string => `/api/orgs/${encodeURIComponent(orgId)}/library`;

export function readItems(api: Api, orgId: string, asked: ItemsAsked, options?: CallOptions): Promise<LibraryItems> {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(asked)) {
    if (value !== undefined && value !== "") query.set(name, String(value));
  }
  return api.get(`${library(orgId)}/items?${query.toString()}`, LibraryItems, options);
}

export const readItem = (api: Api, orgId: string, itemId: string, options?: CallOptions): Promise<LibraryItem> =>
  api.get(`${library(orgId)}/items/${encodeURIComponent(itemId)}`, LibraryItem, options);

export const readCategories = async (api: Api, orgId: string, options?: CallOptions): Promise<Category[]> =>
  (await api.get(`${library(orgId)}/categories`, Categories, options)).categories;

export const readAudioCheck = (api: Api, orgId: string, options?: CallOptions): Promise<AudioCheck> =>
  api.get(`${library(orgId)}/audio-check`, AudioCheck, options);
