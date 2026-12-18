import { wallTime } from "@tinbox/scheduler";
import type { FoundPlays, LogPlay, LogSearchAsked } from "../api/log.ts";
import { clockTime, knownZone, wallClock } from "./clock.ts";
import { PAGE_SIZE } from "./library-words.ts";
import { logPlaces, type LogPlace } from "./log-words.ts";
import { dayFrom, dayWords } from "./schedule-words.ts";
import { listed, numberWords, say, type Lang } from "./language.ts";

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
export const periodChoiceWords = (days: SearchPeriod | null, lang: Lang = "en"): string =>
  days === null
    ? say(lang, { en: "All the log", nl: "Heel het logboek" })
    : days === 365
      ? say(lang, { en: "A year", nl: "Een jaar" })
      : say(lang, { en: `${days} days`, nl: `${days} dagen` });

/** A period at the end of a sentence: " in the last 7 days"; nothing for all the log. */
const inPeriod = (days: SearchPeriod | null, lang: Lang): string =>
  days === null
    ? ""
    : days === 365
      ? say(lang, { en: " in the last year", nl: " in het voorbije jaar" })
      : say(lang, { en: ` in the last ${days} days`, nl: ` in de laatste ${days} dagen` });

const playsWords = (count: number, lang: Lang): string =>
  `${numberWords(lang, count)} ${
    lang === "nl" ? (count === 1 ? "uitzending" : "uitzendingen") : count === 1 ? "play" : "plays"
  }`;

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
  lang: Lang = "en",
): { title: string; text: string | null } {
  const title = `${playsWords(found.total, lang)}${inPeriod(asked.days, lang)}`;
  if (found.first === null || found.newest === null) return { title, text: null };
  const newest = momentWords(found.newest, found.timeZone, lang);
  if (found.total === 1)
    return { title, text: say(lang, { en: `It aired on ${newest}.`, nl: `Het werd uitgezonden op ${newest}.` }) };
  const first = momentWords(found.first, found.timeZone, lang);
  return {
    title,
    text: say(lang, {
      en: `The first on ${first}, the newest on ${newest}.`,
      nl: `De eerste op ${first}, de laatste op ${newest}.`,
    }),
  };
}

/** Why the list is empty, and where to look instead. */
export interface NothingFound {
  title: string;
  text: string;
  /** Where the button leads, and what it says; null for no button. */
  go: { asked: SearchAsked; label: string } | null;
}

export function nothingFoundWords(
  found: Pick<FoundPlays, "total" | "item">,
  asked: SearchAsked,
  lang: Lang = "en",
): NothingFound {
  if (found.total > 0) {
    const plays = playsWords(found.total, lang);
    return {
      title: say(lang, { en: "There is no such page", nl: "Die pagina bestaat niet" }),
      text: say(lang, { en: `What is looked for has ${plays}.`, nl: `Wat gezocht wordt, heeft ${plays}.` }),
      go: { asked: { ...asked, page: 1 }, label: say(lang, { en: "To the first page", nl: "Naar de eerste pagina" }) },
    };
  }
  const alone = say(lang, { en: "Look for the words alone", nl: "Zoek alleen op de woorden" });
  const wider =
    asked.days === null
      ? null
      : {
          asked: { ...asked, days: null, page: 1 },
          label: say(lang, { en: "Look in all the log", nl: "Zoek in heel het logboek" }),
        };
  const period = inPeriod(asked.days, lang);
  if (asked.item !== null && found.item === null) {
    return {
      title: say(lang, { en: "The library has no such item", nl: "De bibliotheek heeft dat item niet" }),
      text: say(lang, {
        en: "It may have been removed since. Its title or its artist may still find what aired.",
        nl: "Het is misschien intussen verwijderd. De titel of de artiest kan nog vinden wat er uitgezonden werd.",
      }),
      go: asked.q === "" ? null : { asked: { ...asked, item: null, page: 1 }, label: alone },
    };
  }
  if (found.item !== null) {
    const item = found.item;
    return asked.q === ""
      ? {
          title: say(lang, { en: `It has not aired here${period}`, nl: `Het werd hier niet uitgezonden${period}` }),
          text: say(lang, {
            en: `The log of this station has no play of ${itemSaid(item, lang)}${period}.`,
            nl: `Het logboek van deze zender heeft geen uitzending van ${itemSaid(item, lang)}${period}.`,
          }),
          go: wider,
        }
      : {
          title: say(lang, { en: `Nothing like that aired${period}`, nl: `Niets daarvan werd uitgezonden${period}` }),
          text: say(lang, {
            en: `${item.title} does not have these words in its title, its code or its artists, or it has not aired here${period}.`,
            nl: `${item.title} heeft deze woorden niet in de titel, de code of de artiesten, of het werd hier niet uitgezonden${period}.`,
          }),
          go: { asked: { ...asked, item: null, page: 1 }, label: alone },
        };
  }
  return {
    title: say(lang, { en: `Nothing like that aired${period}`, nl: `Niets daarvan werd uitgezonden${period}` }),
    text: say(lang, {
      en: "Every word has to be in the title, the code or an artist of one item, or in the name of a bulletin's feed.",
      nl: "Elk woord moet in de titel, de code of een artiest van één item staan, of in de naam van de rubriek van een bulletin.",
    }),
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

export function foundRows(found: Pick<FoundPlays, "plays" | "timeZone">, lang: Lang = "en"): FoundRow[] {
  const zone = knownZone(found.timeZone);
  const inLog = logPlaces(zone);
  return found.plays.map((play) => {
    const at = Date.parse(play.startedAt);
    const log = inLog(at);
    return { play, day: dayWords(log.day, lang), time: wallClock(new Date(at), zone).time, log };
  });
}
