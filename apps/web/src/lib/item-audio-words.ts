import type { GivenAudio, LibraryItem } from "../api/library.ts";
import { lengthWords } from "./on-air-words.ts";
import { say, type Lang } from "./language.ts";
import { errorWords, issueWords } from "./words.ts";

/**
 * The words of the form that gives a library item its audio: what is said before a file is
 * sent, what is asked about the item's cue points, and what is said once the API has answered.
 */

/** The largest file an item can be given. The API holds the same limit. */
export const MAX_ITEM_AUDIO_BYTES = 1024 * 1024 * 1024;

/** What happens to the item's cue points when it gets the file (`cues` of the API's path). */
export type CuesChoice = "keep" | "measure";

/** The button that opens the form: a first file is sent in, a later one takes the place of another. */
export const sendWords = (item: Pick<LibraryItem, "audio">, lang: Lang = "en"): string =>
  item.audio === null
    ? say(lang, { en: "Upload a file", nl: "Bestand uploaden" })
    : say(lang, { en: "Replace the file", nl: "Bestand vervangen" });

/** What shows of a file before it is sent; null when it can go. What is in it only the API can tell. */
export function audioFileProblem(file: { size: number } | null, lang: Lang = "en"): string | null {
  if (file === null)
    return say(lang, { en: "Choose the audio file to upload.", nl: "Kies het audiobestand om te uploaden." });
  if (file.size === 0) return say(lang, { en: "This file is empty.", nl: "Dit bestand is leeg." });
  return file.size > MAX_ITEM_AUDIO_BYTES
    ? say(lang, {
        en: "The file is larger than an item's audio can be (1 GB).",
        nl: "Het bestand is groter dan de audio van een item mag zijn (1 GB).",
      })
    : null;
}

/**
 * Must the person say what happens to the cue points? Only when the file takes the place of
 * another and the cue points were set by a person or came with an import: they were made for
 * the recording that goes, and nothing says whether the new file is the same one.
 */
export const asksForCues = (item: Pick<LibraryItem, "audio" | "cues">): boolean =>
  item.audio !== null && item.cues !== null && item.cues.source !== "analysis";

/** What becomes of the cue points without anything being asked; null when the person is asked. */
export function cuesWords(item: Pick<LibraryItem, "audio" | "cues">, lang: Lang = "en"): string | null {
  if (asksForCues(item)) return null;
  if (item.cues === null)
    return say(lang, {
      en: "Tinbox measures where its audio starts and ends, and those become its cue points.",
      nl: "Tinbox meet waar de audio begint en eindigt, en dat worden de cuepunten.",
    });
  if (item.cues.source === "analysis")
    return say(lang, {
      en: "Its cue points were measured, and are measured again from this file.",
      nl: "De cuepunten werden gemeten, en worden opnieuw gemeten in dit bestand.",
    });
  return say(lang, { en: "The cue points it has stay as they are.", nl: "De cuepunten blijven zoals ze zijn." });
}

/** The choices about the cue points, as the form offers them. */
export const CUES_CHOICES: readonly { value: CuesChoice; label: string }[] = [
  { value: "keep", label: "Keep them: it is the same recording" },
  { value: "measure", label: "Measure them from the new file" },
];

/** The same choices in the reader's language. */
export const cuesChoices = (lang: Lang): { value: CuesChoice; label: string }[] => [
  {
    value: "keep",
    label: say(lang, { en: "Keep them: it is the same recording", nl: "Behouden: het is dezelfde opname" }),
  },
  {
    value: "measure",
    label: say(lang, { en: "Measure them from the new file", nl: "Opnieuw meten in het nieuwe bestand" }),
  },
];

/** The choice as the form's field holds it; null while nothing is chosen. */
export const cuesChoiceOf = (value: string): CuesChoice | null =>
  CUES_CHOICES.find((choice) => choice.value === value)?.value ?? null;

/** What is wrong with the choice about the cue points; null when the form can go. */
export const cuesProblem = (
  item: Pick<LibraryItem, "audio" | "cues">,
  choice: CuesChoice | null,
  lang: Lang = "en",
): string | null =>
  asksForCues(item) && choice === null
    ? say(lang, { en: "Say what happens to the cue points.", nl: "Zeg wat er met de cuepunten gebeurt." })
    : null;

/** What the API is asked to do with the cue points: the person's choice where one was asked for. */
export const cuesAsked = (item: Pick<LibraryItem, "audio" | "cues">, choice: CuesChoice | null): CuesChoice =>
  asksForCues(item) && choice !== null ? choice : "keep";

/** What is said once the API took the file. */
export function givenWords(given: GivenAudio, lang: Lang = "en"): string {
  if (!given.changed)
    return say(lang, {
      en: "The item plays this very file already, so nothing changed.",
      nl: "Het item speelt dit bestand al, dus er veranderde niets.",
    });
  const { lengthMs } = given.item;
  if (lengthMs === null)
    return say(lang, {
      en: "The file is stored, and the item plays it from now on.",
      nl: "Het bestand is opgeslagen, en het item speelt het vanaf nu.",
    });
  const length = lengthWords(lengthMs);
  return say(lang, {
    en: `The file is stored, and the item plays it from now on: ${length} on air.`,
    nl: `Het bestand is opgeslagen, en het item speelt het vanaf nu: ${length} op antenne.`,
  });
}

/** Why the API did not take a file: its own words about the file, else what went wrong. */
export const audioRefusedWords = (error: unknown, lang: Lang = "en"): string =>
  issueWords(error, "") ?? errorWords(error, lang);
