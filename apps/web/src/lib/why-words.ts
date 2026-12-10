import type { Rule, ScheduleEntry, Why } from "../api/schedule.ts";
import { itemSaid, momentWords } from "./log-search-words.ts";
import type { Names } from "./schedule-words.ts";
import { counted, listed } from "./words.ts";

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
export const whyTitle = (entry: Picked, names: Pick<Names, "items">): string =>
  names.items[entry.itemId]?.kind === "song" ? "Why this song" : "Why this item";

/** Under the heading: whose record it is, and of when. */
export const WHY_NOTE =
  "As the generator recorded it when it made this pick. What changed in the hour since is not in it.";

const GONE = "An item that is no longer in the library";

/** An item by its id, as a sentence names it. */
function saidOf(itemId: string, names: Pick<Names, "items">): string {
  const item = names.items[itemId];
  return item === undefined ? GONE : itemSaid(item);
}

/** A rule as a pick's record names the ones it broke. */
const BROKEN: Readonly<Record<Rule, string>> = {
  title_separation: "title separation",
  artist_separation: "artist separation",
  day_part: "its own hours",
  same_hour: "once in an hour",
};

/** Why an item that had rested longer did not play. */
const STOPPED: Readonly<Record<Rule, string>> = {
  title_separation: "Too close to the same title",
  artist_separation: "Too close to the same artist",
  day_part: "Outside its own hours",
  same_hour: "Already in this hour",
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
function poolWords(entry: Picked, names: Pick<Names, "categories">): string {
  const categories = (entry.categoryIds ?? []).flatMap((id) => {
    const name = names.categories[id]?.name;
    return name === undefined ? [] : [name];
  });
  const size = counted(entry.why.pool, "item", "items");
  return categories.length === 0 ? size : `${listed(categories)}: ${size}`;
}

/** Where the pick stood in the rotation, which runs from the longest rested. */
function turnWords(entry: Picked): string {
  const { rank, pool } = entry.why;
  if (entry.reserve) {
    return `Number ${rank + 1} of ${pool} in line. A reserve comes from further down the line: neither due for its turn nor just played.`;
  }
  if (rank <= 0) return "First in line: it had rested the longest.";
  return `Number ${rank + 1} in line: ${counted(rank, "item", "items")} had rested longer.`;
}

/** The rules the pick broke, when everything in line broke one. */
function rulesWords(why: Why): string {
  if (why.broken.length === 0) return "It broke none.";
  const broken = listed(why.broken.map((rule) => BROKEN[rule]));
  return `Everything in line broke a rule. This pick broke the least: ${broken}.`;
}

/** A pick's record in words. */
export function whyWords(entry: Picked, names: Pick<Names, "items" | "categories">, timeZone: string): WhyWords {
  const { why } = entry;
  const facts: WhyFact[] = [
    { label: "Picked from", text: poolWords(entry, names) },
    { label: "Its turn", text: turnWords(entry) },
  ];
  if (why.fitted === true) {
    facts.push({
      label: "Its length",
      text: "Not the rotation's own pick: this one stood a little further down the line, and its length fits the time left before the next start.",
    });
  }
  facts.push(
    {
      label: "Before this",
      text:
        why.lastPlayedAt === null
          ? "It had no turn at this station yet."
          : `Its last turn was on ${momentWords(why.lastPlayedAt, timeZone)}.`,
    },
    { label: "Rules", text: rulesWords(why) },
  );
  return {
    said: saidOf(entry.itemId, names),
    facts,
    passedOver: why.passedOver.map((passed) => ({
      id: passed.itemId,
      said: saidOf(passed.itemId, names),
      stopped: STOPPED[passed.rule],
    })),
    passedOverMore: why.passedOverMore > 0 ? `and ${why.passedOverMore} more` : null,
    nextInLine: why.nextInLine.map((id) => ({ id, said: saidOf(id, names), stopped: null })),
  };
}
