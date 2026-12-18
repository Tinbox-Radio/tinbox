import type { ItemsAsked, LibraryItem, LibraryItems, NotPlayable } from "../api/library.ts";
import { say, type Lang } from "./language.ts";
import { kindWords } from "./library-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { notPlayableWords } from "./words.ts";

/**
 * The words of the item picker (`src/routes/item-picker.tsx`): one item of the library, found
 * by searching for it.
 */

/** How many items a search offers. More than that asks for more letters, not for a second page. */
export const PICKER_SHOWS = 8;

/** What the library is asked for the words that were typed. */
export const pickerAsked = (q: string): ItemsAsked => ({ q, limit: PICKER_SHOWS, offset: 0 });

/** Faults that keep a file off air, as a day's log judges them. */
const OFF_AIR: ReadonlySet<string> = new Set(["unreadable", "silent", "odd_sample_rate"]);

/** Why an item of the library cannot go on air as it is; null when it can. The API is the judge once it is chosen. */
export function problemOf(item: Pick<LibraryItem, "archived" | "audio" | "lengthMs">): NotPlayable | null {
  if (item.archived) return "archived";
  if (item.audio === null) return "no_audio";
  if (item.audio.faults.some((fault) => OFF_AIR.has(fault))) return "bad_file";
  return item.lengthMs === null ? "no_length" : null;
}

const joined = (parts: readonly (string | null)[]): string | null => {
  const said = parts.filter((part) => part !== null && part !== "");
  return said.length === 0 ? null : said.join(" · ");
};

/** The line under a found item's title: who performs it, what it is, and why it would not play. */
export function resultLine(
  item: Pick<LibraryItem, "artists" | "kind" | "archived" | "audio" | "lengthMs">,
  lang: Lang = "en",
): string | null {
  const problem = problemOf(item);
  return joined([
    item.artists.map((artist) => artist.name).join(", "),
    kindWords(item.kind, lang),
    problem === null ? null : notPlayableWords(problem, lang).badge,
  ]);
}

/** The line under the chosen item's title: who performs it, what it is and how long. */
export function pickedLine(
  picked: {
    artists: readonly string[];
    kind: LibraryItem["kind"] | null;
    lengthMs: number | null;
  },
  lang: Lang = "en",
): string | null {
  return joined([
    picked.artists.join(", "),
    picked.kind === null ? null : kindWords(picked.kind, lang),
    picked.lengthMs === null ? null : lengthWords(picked.lengthMs),
  ]);
}

/**
 * What is said under what a search found: that it is still asked, that it failed (`failed`, in
 * words for a person), that nothing matches, or that there is more than shows. Null when the
 * list says it all.
 */
export function resultsWords(
  asked: string,
  found: Pick<LibraryItems, "total"> | undefined,
  failed: string | null,
  lang: Lang = "en",
): string | null {
  if (found === undefined)
    return failed ?? say(lang, { en: "Searching the library…", nl: "De bibliotheek doorzoeken…" });
  if (found.total === 0) {
    return say(lang, {
      en: `Nothing in the library matches “${asked}”. An archived item is not found here.`,
      nl: `Niets in de bibliotheek past bij “${asked}”. Een gearchiveerd item wordt hier niet gevonden.`,
    });
  }
  if (found.total > PICKER_SHOWS) {
    return say(lang, {
      en: `The first ${PICKER_SHOWS} of ${found.total}: type more to find the others.`,
      nl: `De eerste ${PICKER_SHOWS} van ${found.total}: typ meer om de andere te vinden.`,
    });
  }
  return null;
}
