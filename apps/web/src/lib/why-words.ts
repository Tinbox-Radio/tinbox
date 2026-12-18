import type { Rule, ScheduleEntry, Why } from "../api/schedule.ts";
import { itemSaid, momentWords } from "./log-search-words.ts";
import { listed, numberWords, say, type Lang, type Said } from "./language.ts";
import type { Names } from "./schedule-words.ts";

/**
 * "Why this song" on the Schedule screen (`src/routes/schedule.tsx`): what the generator
 * recorded when it picked an item for a slot, said in sentences. The record is of that moment:
 * what was changed in the hour since is not in it, so everything here is said in the past.
 */

/** A pick of the generator that carries its record; narrowed, so the record is there to read. */
export type Picked = ScheduleEntry & { kind: "item"; itemId: string; why: Why };

/** Whether the page can say why this entry is here: only a pick for a slot has a record. */
export const isPicked = (entry: ScheduleEntry): entry is Picked =>
  entry.kind === "item" && entry.origin === "category" && entry.itemId !== null && entry.why !== null;

/** The panel's heading: a song is called a song. */
export const whyTitle = (entry: Picked, names: Pick<Names, "items">, lang: Lang): string =>
  names.items[entry.itemId]?.kind === "song"
    ? say(lang, { en: "Why this song", nl: "Waarom dit nummer" })
    : say(lang, { en: "Why this item", nl: "Waarom dit item" });

/** Under the heading: whose record it is, and of when. */
export const whyNote = (lang: Lang): string =>
  say(lang, {
    en: "As the generator recorded it when it made this pick. What changed in the hour since is not in it.",
    nl: "Zoals de planner het noteerde toen hij dit koos. Wat sindsdien in het uur veranderde, staat er niet in.",
  });

const GONE: Said = {
  en: "An item that is no longer in the library",
  nl: "Een item dat niet meer in de bibliotheek staat",
};

/** An item by its id, as a sentence names it. */
function saidOf(itemId: string, names: Pick<Names, "items">, lang: Lang): string {
  const item = names.items[itemId];
  return item === undefined ? say(lang, GONE) : itemSaid(item, lang);
}

/** A rule as a pick's record names the ones it broke. */
const BROKEN: Readonly<Record<Rule, Said>> = {
  title_separation: { en: "title separation", nl: "afstand tot dezelfde titel" },
  artist_separation: { en: "artist separation", nl: "afstand tot dezelfde artiest" },
  day_part: { en: "its own hours", nl: "zijn eigen uren" },
  same_hour: { en: "once in an hour", nl: "één keer per uur" },
};

/** Why an item that had rested longer did not play. */
const STOPPED: Readonly<Record<Rule, Said>> = {
  title_separation: { en: "Too close to the same title", nl: "Te dicht bij dezelfde titel" },
  artist_separation: { en: "Too close to the same artist", nl: "Te dicht bij dezelfde artiest" },
  day_part: { en: "Outside its own hours", nl: "Buiten zijn eigen uren" },
  same_hour: { en: "Already in this hour", nl: "Al in dit uur" },
};

export interface WhyFact {
  label: string;
  text: string;
}

/** Another item the record names. */
export interface WhyOther {
  id: string;
  said: string;
  /** What stopped it; null for one that nothing stopped. */
  stopped: string | null;
}

export interface WhyWords {
  /** The item, as a sentence names it: "Glass Kites by Mara Quist". */
  said: string;
  /** How the pick came about, a line each. */
  facts: WhyFact[];
  /** What had rested longer and was passed over, the longest rested first. */
  passedOver: WhyOther[];
  /** "and 3 more", when more were passed over than the record lists. */
  passedOverMore: string | null;
  /** What would have played otherwise, the first in line first. */
  nextInLine: WhyOther[];
}

/** What the slot drew from: its categories by name, and how many items they held. */
function poolWords(entry: Picked, names: Pick<Names, "categories">, lang: Lang): string {
  const categories = (entry.categoryIds ?? []).flatMap((id) => {
    const name = names.categories[id]?.name;
    return name === undefined ? [] : [name];
  });
  const size = `${numberWords(lang, entry.why.pool)} ${entry.why.pool === 1 ? "item" : "items"}`;
  return categories.length === 0 ? size : `${listed(lang, categories)}: ${size}`;
}

/** Where the pick stood in the rotation, which runs from the longest rested. */
function turnWords(entry: Picked, lang: Lang): string {
  const { rank, pool } = entry.why;
  if (entry.reserve) {
    return say(lang, {
      en: `Number ${rank + 1} of ${pool} in line. A reserve comes from further down the line: neither due for its turn nor just played.`,
      nl: `Nummer ${rank + 1} van ${pool} in de rij. Een reserve komt van verder in de rij: niet aan de beurt en ook niet net gespeeld.`,
    });
  }
  if (rank <= 0)
    return say(lang, {
      en: "First in line: it had rested the longest.",
      nl: "Eerste in de rij: het rustte het langst.",
    });
  const items = `${numberWords(lang, rank)} ${rank === 1 ? "item" : "items"}`;
  return say(lang, {
    en: `Number ${rank + 1} in line: ${items} had rested longer.`,
    nl: `Nummer ${rank + 1} in de rij: ${items} rustte${rank === 1 ? "" : "n"} langer.`,
  });
}

/** The rules the pick broke, when everything in line broke one. */
function rulesWords(why: Why, lang: Lang): string {
  if (why.broken.length === 0) return say(lang, { en: "It broke none.", nl: "Het brak er geen." });
  const broken = listed(
    lang,
    why.broken.map((rule) => say(lang, BROKEN[rule])),
  );
  return say(lang, {
    en: `Everything in line broke a rule. This pick broke the least: ${broken}.`,
    nl: `Alles in de rij brak een regel. Deze keuze brak er het minst: ${broken}.`,
  });
}

/** A pick's record in words. */
export function whyWords(
  entry: Picked,
  names: Pick<Names, "items" | "categories">,
  timeZone: string,
  lang: Lang,
): WhyWords {
  const { why } = entry;
  const facts: WhyFact[] = [
    { label: say(lang, { en: "Picked from", nl: "Gekozen uit" }), text: poolWords(entry, names, lang) },
    { label: say(lang, { en: "Its turn", nl: "Zijn beurt" }), text: turnWords(entry, lang) },
  ];
  if (why.fitted === true) {
    facts.push({
      label: say(lang, { en: "Its length", nl: "Zijn lengte" }),
      text: say(lang, {
        en: "Not the rotation's own pick: this one stood a little further down the line, and its length fits the time left before the next start.",
        nl: "Niet de eigen keuze van de rotatie: dit stond iets verder in de rij, en zijn lengte past in de tijd die overblijft tot de volgende start.",
      }),
    });
  }
  const last = why.lastPlayedAt === null ? null : momentWords(why.lastPlayedAt, timeZone, lang);
  facts.push(
    {
      label: say(lang, { en: "Before this", nl: "Daarvoor" }),
      text:
        last === null
          ? say(lang, {
              en: "It had no turn at this station yet.",
              nl: "Het was op deze zender nog niet aan de beurt geweest.",
            })
          : say(lang, { en: `Its last turn was on ${last}.`, nl: `Het was het laatst aan de beurt op ${last}.` }),
    },
    { label: say(lang, { en: "Rules", nl: "Regels" }), text: rulesWords(why, lang) },
  );
  const more = numberWords(lang, why.passedOverMore);
  return {
    said: saidOf(entry.itemId, names, lang),
    facts,
    passedOver: why.passedOver.map((passed) => ({
      id: passed.itemId,
      said: saidOf(passed.itemId, names, lang),
      stopped: say(lang, STOPPED[passed.rule]),
    })),
    passedOverMore: why.passedOverMore > 0 ? say(lang, { en: `and ${more} more`, nl: `en nog ${more}` }) : null,
    nextInLine: why.nextInLine.map((id) => ({ id, said: saidOf(id, names, lang), stopped: null })),
  };
}
