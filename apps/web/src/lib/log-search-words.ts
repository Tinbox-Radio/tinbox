import { wallTime } from "@tinbox/scheduler";
import type { FoundPlays, LogPlay, LogSearchAsked } from "../api/log.ts";
import { clockTime, knownZone, wallClock } from "./clock.ts";
import { PAGE_SIZE, countWords } from "./library-words.ts";
import { logPlaces, type LogPlace } from "./log-words.ts";
import { dayFrom, dayWords } from "./schedule-words.ts";
import { listed, type Lang } from "./language.ts";

/**
 * What the Log's Search page says: every time a title, an artist or a bulletin aired at the
 * station. The API finds and counts; this file reads the address, asks the API and puts words
 * to its answer.
 */

/** The days a search can be kept to, counted back from today. Without one it is all the log has. */
export const SEARCH_PERIODS = [7, 30, 365] as const;
export type SearchPeriod = (typeof SEARCH_PERIODS)[number];

/** What the address asks for, as far as it is something this page knows; the rest is not asked for. */
export interface SearchAsked {
  q: string;
  /** One item of the library, by its id: only its plays. */
  item: string | null;
  days: SearchPeriod | null;
  /** From 1. */
  page: number;
}

/** An item's id as the API makes them: anything else in the address names no item, and the API would refuse it. */
const ITEM_ID = /^itm_[0-9a-hjkmnp-tv-z]{26}$/;

export function searchAskedOf(search: { q?: unknown; item?: unknown; days?: unknown; page?: unknown }): SearchAsked {
  const page = typeof search.page === "number" ? search.page : Number(search.page);
  const days = Number(search.days);
  return {
    q: typeof search.q === "string" || typeof search.q === "number" ? String(search.q).trim().slice(0, 100) : "",
    item: typeof search.item === "string" && ITEM_ID.test(search.item) ? search.item : null,
    days: SEARCH_PERIODS.find((period) => period === days) ?? null,
    page: Number.isInteger(page) && page >= 1 && page <= 200_000 ? page : 1,
  };
}

/** What the address must say to ask for this: nothing for what is asked without saying so. */
export function searchAddressOf(asked: SearchAsked): { q?: string; item?: string; days?: number; page?: number } {
  return {
    ...(asked.q === "" ? {} : { q: asked.q }),
    ...(asked.item === null ? {} : { item: asked.item }),
    ...(asked.days === null ? {} : { days: asked.days }),
    ...(asked.page === 1 ? {} : { page: asked.page }),
  };
}

/** Is anything looked for? Without words and without an item the API is not asked. */
export const isSearched = (asked: Pick<SearchAsked, "q" | "item">): boolean => asked.q !== "" || asked.item !== null;

/** The same question as the API takes it; `today` is the station's date. */
export function logSearchAsked(asked: SearchAsked, today: string): LogSearchAsked {
  return {
    ...(asked.q === "" ? {} : { q: asked.q }),
    ...(asked.item === null ? {} : { itemId: asked.item }),
    ...(asked.days === null ? {} : { from: dayFrom(today, 1 - asked.days), to: today }),
    limit: PAGE_SIZE,
    offset: (asked.page - 1) * PAGE_SIZE,
  };
}

/** A period as the page offers it. */
export const periodChoiceWords = (days: SearchPeriod | null): string =>
  days === null ? "All the log" : days === 365 ? "A year" : `${days} days`;

/** A period at the end of a sentence: " in the last 7 days"; nothing for all the log. */
const inPeriod = (days: SearchPeriod | null): string =>
  days === null ? "" : days === 365 ? " in the last year" : ` in the last ${days} days`;

/** An item as a sentence names it: "Paper Boats by Juno Hale and The Low Tides". */
export const itemSaid = (item: { title: string; artists: readonly string[] }, lang: Lang = "en"): string =>
  item.artists.length === 0
    ? item.title
    : `${item.title} ${lang === "nl" ? "van" : "by"} ${listed(lang, item.artists)}`;

/** A moment on the station's clock, with its year: "Tue 8 Dec 2026 at 09:03". */
export function momentWords(at: string, timeZone: string, lang: Lang = "en"): string {
  const zone = knownZone(timeZone);
  const moment = Date.parse(at);
  return `${dayWords(wallTime(moment, zone).day, lang)} ${lang === "nl" ? "om" : "at"} ${clockTime(new Date(moment), zone)}`;
}

/** What was found, in a heading and a sentence: how often it aired, and from when to when. */
export function foundWords(
  found: Pick<FoundPlays, "total" | "first" | "newest" | "timeZone">,
  asked: Pick<SearchAsked, "days">,
): { title: string; text: string | null } {
  const title = `${countWords(found.total)} ${found.total === 1 ? "play" : "plays"}${inPeriod(asked.days)}`;
  if (found.first === null || found.newest === null) return { title, text: null };
  const newest = momentWords(found.newest, found.timeZone);
  if (found.total === 1) return { title, text: `It aired on ${newest}.` };
  return { title, text: `The first on ${momentWords(found.first, found.timeZone)}, the newest on ${newest}.` };
}

/** Why the list is empty, and where to look instead. */
export interface NothingFound {
  title: string;
  text: string;
  /** Where the button leads, and what it says; null for no button. */
  go: { asked: SearchAsked; label: string } | null;
}

export function nothingFoundWords(found: Pick<FoundPlays, "total" | "item">, asked: SearchAsked): NothingFound {
  if (found.total > 0) {
    return {
      title: "There is no such page",
      text: `What is looked for has ${countWords(found.total)} ${found.total === 1 ? "play" : "plays"}.`,
      go: { asked: { ...asked, page: 1 }, label: "To the first page" },
    };
  }
  const wider = asked.days === null ? null : { asked: { ...asked, days: null, page: 1 }, label: "Look in all the log" };
  if (asked.item !== null && found.item === null) {
    return {
      title: "The library has no such item",
      text: "It may have been removed since. Its title or its artist may still find what aired.",
      go: asked.q === "" ? null : { asked: { ...asked, item: null, page: 1 }, label: "Look for the words alone" },
    };
  }
  if (found.item !== null) {
    return asked.q === ""
      ? {
          title: `It has not aired here${inPeriod(asked.days)}`,
          text: `The log of this station has no play of ${itemSaid(found.item)}${inPeriod(asked.days)}.`,
          go: wider,
        }
      : {
          title: `Nothing like that aired${inPeriod(asked.days)}`,
          text: `${found.item.title} does not have these words in its title, its code or its artists, or it has not aired here${inPeriod(asked.days)}.`,
          go: { asked: { ...asked, item: null, page: 1 }, label: "Look for the words alone" },
        };
  }
  return {
    title: `Nothing like that aired${inPeriod(asked.days)}`,
    text: "Every word has to be in the title, the code or an artist of one item, or in the name of a bulletin's feed.",
    go: wider,
  };
}

/** A play that was found, with when it aired on the station's clock and where the Log has it. */
export interface FoundRow {
  play: LogPlay;
  /** "Tue 8 Dec 2026" and "09:03:25". */
  day: string;
  time: string;
  log: LogPlace;
}

export function foundRows(found: Pick<FoundPlays, "plays" | "timeZone">): FoundRow[] {
  const zone = knownZone(found.timeZone);
  const inLog = logPlaces(zone);
  return found.plays.map((play) => {
    const at = Date.parse(play.startedAt);
    const log = inLog(at);
    return { play, day: dayWords(log.day), time: wallClock(new Date(at), zone).time, log };
  });
}
