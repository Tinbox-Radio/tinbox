import { z } from "zod";
import { isApiError, type Api, type CallOptions } from "./client.ts";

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
  /** What the organisation's own attributes say of it: attribute id to value id. */
  attributes: z.record(z.string(), z.string()),
  year: z.number().nullable(),
  album: z.string().nullable(),
  /** The station's own number for it, such as a spot's. */
  code: z.string().nullable(),
  /** The day part it keeps to: it plays only in that part's hours. Null plays at any hour. */
  dayPartId: z.string().nullable(),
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

/** Hours of the week, named: an item that keeps to a day part plays only in them. */
export const DayPart = z.object({ id: z.string(), name: z.string() });
export type DayPart = z.infer<typeof DayPart>;

const DayParts = z.object({ dayParts: z.array(DayPart) });

/** Something the organisation says of its items, such as a mood, with the values it can have. */
export const Attribute = z.object({
  id: z.string(),
  name: z.string(),
  /** In the order lists show them. */
  values: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type Attribute = z.infer<typeof Attribute>;

const Attributes = z.object({ attributes: z.array(Attribute) });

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

/** A file's level through time, for its waveform: base64, one byte a point. */
export const FileWaveform = z.object({
  fileId: z.string(),
  durationMs: z.number(),
  pointMs: z.number().int().min(1),
  peak: z.base64(),
  rms: z.base64(),
});
export type FileWaveform = z.infer<typeof FileWaveform>;

/**
 * The waveform of one of the organisation's files; null while it has none (a file an older
 * analyser measured, until it is measured again, and one that cannot be played).
 */
export async function readWaveform(
  api: Api,
  orgId: string,
  fileId: string,
  options?: CallOptions,
): Promise<FileWaveform | null> {
  try {
    return await api.get(`${library(orgId)}/files/${encodeURIComponent(fileId)}/waveform`, FileWaveform, options);
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
}

/** Where the browser listens to one of the organisation's files: the API gives it in parts. */
export const soundAddress = (orgId: string, fileId: string): string =>
  `${library(orgId)}/files/${encodeURIComponent(fileId)}/sound`;

export const readCategories = async (api: Api, orgId: string, options?: CallOptions): Promise<Category[]> =>
  (await api.get(`${library(orgId)}/categories`, Categories, options)).categories;

export const readAudioCheck = (api: Api, orgId: string, options?: CallOptions): Promise<AudioCheck> =>
  api.get(`${library(orgId)}/audio-check`, AudioCheck, options);

export const readDayParts = async (api: Api, orgId: string, options?: CallOptions): Promise<DayPart[]> =>
  (await api.get(`${library(orgId)}/day-parts`, DayParts, options)).dayParts;

export const readAttributes = async (api: Api, orgId: string, options?: CallOptions): Promise<Attribute[]> =>
  (await api.get(`${library(orgId)}/attributes`, Attributes, options)).attributes;

/** Cue points as they are sent: every point, null where there is none. */
export interface SentCues {
  inMs: number | null;
  introMs: number | null;
  outroMs: number | null;
  segueMs: number | null;
  outMs: number | null;
}

/** A new item, as it is sent. Its audio comes after it. */
export interface NewItem {
  kind: ItemKind;
  title: string;
  /** Names, first-named first. A name the library does not know becomes a new artist. */
  artists: string[];
  categoryIds: string[];
  /** Attribute id to value id. */
  attributes: Record<string, string>;
  year: number | null;
  album: string | null;
  code: string | null;
  dayPartId: string | null;
}

/**
 * What changes of an item: only what is named. `artists` and `categoryIds` replace the whole
 * list, an attribute set to null is taken off the item, and `cues: null` takes every cue point
 * away, so that the file plays from its first second to its last.
 */
export interface ItemChange {
  kind?: ItemKind;
  title?: string;
  artists?: string[];
  categoryIds?: string[];
  attributes?: Record<string, string | null>;
  year?: number | null;
  album?: string | null;
  code?: string | null;
  dayPartId?: string | null;
  cues?: SentCues | null;
  archived?: boolean;
}

export const makeItem = (api: Api, orgId: string, item: NewItem): Promise<LibraryItem> =>
  api.send("POST", `${library(orgId)}/items`, item, LibraryItem);

export const changeItem = (api: Api, orgId: string, itemId: string, change: ItemChange): Promise<LibraryItem> =>
  api.send("PATCH", `${library(orgId)}/items/${encodeURIComponent(itemId)}`, change, LibraryItem);

/** What the API answers to a file sent in for an item: the item as it is now, and whether that changed it. */
export const GivenAudio = z.object({
  /** False when the item played this very file already. */
  changed: z.boolean(),
  item: LibraryItem,
});
export type GivenAudio = z.infer<typeof GivenAudio>;

/** An upload straight to the bucket, as the API opens it; null where files go to the API itself. */
const OpenedUpload = z.union([
  z.object({ sendTo: z.string(), upload: z.string() }),
  z.object({ sendTo: z.null(), upload: z.null() }),
]);

/**
 * Sends a file in as the item's audio. The API measures and stores it, and refuses what holds
 * nothing to play. `cues` says what becomes of the item's cue points: `keep` leaves what a
 * person or an import set, `measure` takes them from the file.
 *
 * Where Tinbox is deployed the file goes to the bucket directly (a long recording is more than
 * one request to the API may hold) and the API is then told it is there; elsewhere it goes to
 * the API as it is. Either way the answer is the same.
 */
export const sendItemAudio = async (
  api: Api,
  orgId: string,
  itemId: string,
  file: Blob,
  name: string,
  cues: "keep" | "measure",
): Promise<GivenAudio> => {
  const audio = `${library(orgId)}/items/${encodeURIComponent(itemId)}/audio`;
  const opened = await api.send("POST", `${audio}/upload`, { bytes: file.size }, OpenedUpload);
  if (opened.sendTo === null) return api.sendFile("PUT", `${audio}?cues=${cues}`, file, name, GivenAudio);
  await api.sendAway(opened.sendTo, file);
  return api.send("POST", `${audio}/uploaded?cues=${cues}`, { upload: opened.upload, name }, GivenAudio);
};
