import { z } from "zod";
import type { AppLang } from "./locales/index.ts";

/**
 * The pictures and clips of the app that the website shows. None is drawn by hand: every one
 * is taken from the real app by `media/media.e2e.ts` (`bun run --filter @tinbox/www media`),
 * in every language the website needs (`APP_LANGS`) and in light and dark, so after a screen
 * changes they are made again with one command. A name here without its way of being taken
 * there fails the type check of that file.
 */
export const MEDIA = {
  /** The On air screen while a song plays: a clip of the countdown. */
  onAir: "clip",
  /** The wall screen in a studio: a clip of its clock. */
  wall: "clip",
  /** An hour of the schedule with "Why" opened on a pick: a clip of the opening. */
  schedule: "clip",
  /** An item of the library with its waveform and cue points. */
  library: "shot",
  /** The ad breaks of a day with one break opened. */
  ads: "shot",
  /** The station's feeds with how each stands. */
  bulletins: "shot",
  /** The box, the stream and the studio devices. */
  box: "shot",
  /** An hour of the log. */
  log: "shot",
} as const satisfies Record<string, "shot" | "clip">;

export type MediaName = keyof typeof MEDIA;
const isMediaName = (name: string): name is MediaName => Object.hasOwn(MEDIA, name);
/** Every picture's name, in the order of `MEDIA`. */
export const MEDIA_NAMES: readonly MediaName[] = Object.keys(MEDIA).filter(isMediaName);
export type Theme = "light" | "dark";
export const THEMES: readonly Theme[] = ["light", "dark"];

/** Where a picture is, from the site's root: a clip's picture is its first frame and its poster. */
export const picturePath = (lang: AppLang, name: MediaName, theme: Theme): string =>
  `/media/${lang}/${name}-${theme}.png`;
export const clipPath = (lang: AppLang, name: MediaName, theme: Theme): string =>
  `/media/${lang}/${name}-${theme}.webm`;

/** What `media.json` says of each picture: its size in px, the same in light and dark. */
export interface MediaSize {
  width: number;
  height: number;
}
export type MediaManifest = Partial<Record<AppLang, Partial<Record<MediaName, MediaSize>>>>;

/** `media.json` as it is read. */
export const MediaManifestFile = z.partialRecord(
  z.enum(["en", "nl"] as const satisfies readonly AppLang[]),
  z.partialRecord(
    z.string().refine(isMediaName),
    z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  ),
);
export const readManifest = (text: string): MediaManifest => MediaManifestFile.parse(JSON.parse(text));
