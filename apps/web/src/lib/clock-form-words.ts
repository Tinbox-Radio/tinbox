import { HOUR_MS, poolKey } from "@tinbox/scheduler";
import { isApiError } from "../api/client.ts";
import type { LibraryItem } from "../api/library.ts";
import type { Clock, ClockBody, ClockElement, Pool, Programme } from "../api/programme.ts";
import { clockRows, hoursAWeek, pastTheHour, type ClockRow, type Names } from "./clock-words.ts";
import { problemOf } from "./item-picker-words.ts";
import { say, type Lang, type Said } from "./language.ts";
import { counted, issueWords } from "./words.ts";

/**
 * The form that makes and changes a clock: what was typed, what shows to be wrong before
 * anything is sent, what is sent, and the hour as it would lie while the form is open.
 *
 * A clock is saved whole (the API replaces its places), so the form holds every place.
 */

export type PlaceKind = ClockElement["kind"];
export type Starts = ClockElement["start"]["kind"];

/** One place of a clock as its form holds it. What is typed is text until it is checked. */
export interface TypedPlace {
  /** Its own name on the page: a place that is moved keeps its fields. */
  key: string;
  kind: PlaceKind;
  /** What a slot picks from. */
  categoryIds: readonly string[];
  itemId: string | null;
  feedId: string | null;
  breakTypeId: string | null;
  starts: Starts;
  /** Where in the hour it starts, as typed: "30:00". Read only when it does not follow. */
  at: string;
}

export interface TypedClock {
  name: string;
  places: readonly TypedPlace[];
}

/** The most places a clock has, the most categories a slot picks from, and the longest name. The API holds the same. */
export const MAX_PLACES = 200;
export const MAX_SLOT_CATEGORIES = 20;
export const MAX_NAME = 120;

export const blankClock = (): TypedClock => ({ name: "", places: [] });

const keyOf = (index: number): string => `p${index}`;

/** The form of a clock as it is. */
export const typedOf = (clock: Pick<Clock, "name" | "elements">): TypedClock => ({
  name: clock.name,
  places: clock.elements.map((element, index) => ({
    key: keyOf(index),
    kind: element.kind,
    categoryIds: element.kind === "category" ? element.categoryIds : [],
    itemId: element.kind === "item" ? element.itemId : null,
    feedId: element.kind === "bulletin" ? element.feedId : null,
    breakTypeId: element.kind === "break" ? element.breakTypeId : null,
    starts: element.start.kind,
    at: element.start.kind === "follow" ? "" : pastTheHour(element.start.offsetMs),
  })),
});

/** A key no place of the form has. */
function freeKey(places: readonly TypedPlace[]): string {
  const taken = new Set(places.map((place) => place.key));
  let index = places.length;
  while (taken.has(keyOf(index))) index += 1;
  return keyOf(index);
}

/** The clock with one more place at its end, with nothing chosen yet. */
export const withPlace = (typed: TypedClock, kind: PlaceKind): TypedClock => ({
  ...typed,
  places: [
    ...typed.places,
    {
      key: freeKey(typed.places),
      kind,
      categoryIds: [],
      itemId: null,
      feedId: null,
      breakTypeId: null,
      starts: "follow",
      at: "",
    },
  ],
});

export const withoutPlace = (typed: TypedClock, key: string): TypedClock => ({
  ...typed,
  places: typed.places.filter((place) => place.key !== key),
});

/** The clock with one place changed. */
export const withChange = (typed: TypedClock, key: string, change: Partial<Omit<TypedPlace, "key">>): TypedClock => ({
  ...typed,
  places: typed.places.map((place) => (place.key === key ? { ...place, ...change } : place)),
});

/** The clock with a place one up (`-1`) or one down (`1`); as it was when there is nowhere to go. */
export function withMove(typed: TypedClock, key: string, by: -1 | 1): TypedClock {
  const from = typed.places.findIndex((place) => place.key === key);
  const to = from + by;
  const moved = typed.places[from];
  const other = typed.places[to];
  if (moved === undefined || other === undefined) return typed;
  const places = [...typed.places];
  places[from] = other;
  places[to] = moved;
  return { ...typed, places };
}

/**
 * A place in the hour as it is typed: "30:00", "7:30", or minutes alone ("30"). Null for what
 * cannot be read, and for a place that is not within the hour.
 */
export function atOf(text: string): number | null {
  const found = /^(\d{1,2})(?::(\d{2}))?$/.exec(text.trim());
  if (found === null) return null;
  const minutes = Number(found[1]);
  const seconds = Number(found[2] ?? 0);
  if (seconds > 59) return null;
  const ms = (minutes * 60 + seconds) * 1000;
  return ms < HOUR_MS ? ms : null;
}

/** A place as the API takes it; null while something of it is still to be chosen or cannot be read. */
export function elementOf(place: TypedPlace): ClockElement | null {
  let start: ClockElement["start"];
  if (place.starts === "follow") start = { kind: "follow" };
  else {
    const offsetMs = atOf(place.at);
    if (offsetMs === null) return null;
    start = { kind: place.starts, offsetMs };
  }
  if (place.kind === "category") {
    return place.categoryIds.length === 0 || place.categoryIds.length > MAX_SLOT_CATEGORIES
      ? null
      : { kind: "category", categoryIds: [...place.categoryIds], start };
  }
  if (place.kind === "item") return place.itemId === null ? null : { kind: "item", itemId: place.itemId, start };
  if (place.kind === "bulletin")
    return place.feedId === null ? null : { kind: "bulletin", feedId: place.feedId, start };
  return place.breakTypeId === null ? null : { kind: "break", breakTypeId: place.breakTypeId, start };
}

const NOTHING_CHOSEN: Readonly<Record<PlaceKind, Said>> = {
  category: { en: "Choose at least one category to pick from.", nl: "Kies minstens één categorie om uit te kiezen." },
  item: { en: "Choose the item that plays here.", nl: "Kies het item dat hier speelt." },
  bulletin: {
    en: "Choose the feed whose bulletin plays here.",
    nl: "Kies de rubriek waarvan het bulletin hier speelt.",
  },
  break: { en: "Choose the break type.", nl: "Kies het bloktype." },
};

export interface PlaceProblems {
  /** What is wrong with what plays. */
  what?: string;
  /** What is wrong with where it starts. */
  at?: string;
}

export interface ClockProblems {
  name?: string;
  /** Too many places for one clock. */
  places?: string;
  /** By the key of the place; a place without a problem is not in it. */
  byPlace: Readonly<Record<string, PlaceProblems>>;
}

/** What shows to be wrong with the form before anything is sent. */
export function clockProblems(typed: TypedClock, lang: Lang = "en"): ClockProblems {
  const s = (said: Said): string => say(lang, said);
  const byPlace: Record<string, PlaceProblems> = {};
  // A fixed or soft start takes over from what is listed before it, so they come in the order of their times.
  let latest: number | null = null;
  for (const place of typed.places) {
    const problems: PlaceProblems = {};
    const chosen =
      place.kind === "category"
        ? place.categoryIds.length > 0
        : (place.kind === "item" ? place.itemId : place.kind === "bulletin" ? place.feedId : place.breakTypeId) !==
          null;
    if (!chosen) problems.what = s(NOTHING_CHOSEN[place.kind]);
    else if (place.kind === "category" && place.categoryIds.length > MAX_SLOT_CATEGORIES) {
      problems.what = s({
        en: `A slot picks from ${MAX_SLOT_CATEGORIES} categories at most.`,
        nl: `Een keuzeplaats kiest uit hoogstens ${MAX_SLOT_CATEGORIES} categorieën.`,
      });
    }
    if (place.starts !== "follow") {
      const offsetMs = atOf(place.at);
      if (offsetMs === null)
        problems.at = s({
          en: "Write a place in the hour, such as 30:00.",
          nl: "Schrijf een plaats in het uur, zoals 30:00.",
        });
      else {
        if (latest !== null && offsetMs <= latest) {
          const before = pastTheHour(latest);
          problems.at = s({
            en: `This must be later than ${before}, the start that is set before it.`,
            nl: `Dit moet later zijn dan ${before}, de start die ervoor staat.`,
          });
        }
        latest = Math.max(latest ?? 0, offsetMs);
      }
    }
    if (problems.what !== undefined || problems.at !== undefined) byPlace[place.key] = problems;
  }
  return {
    ...(typed.name.trim() === "" ? { name: s({ en: "Give the clock a name.", nl: "Geef de klok een naam." }) } : {}),
    ...(typed.places.length > MAX_PLACES
      ? {
          places: s({
            en: `A clock has ${MAX_PLACES} places at most.`,
            nl: `Een klok heeft hoogstens ${MAX_PLACES} plaatsen.`,
          }),
        }
      : {}),
    byPlace,
  };
}

export const hasClockProblems = (problems: ClockProblems): boolean =>
  problems.name !== undefined || problems.places !== undefined || Object.keys(problems.byPlace).length > 0;

/** The clock as it is sent. Only for a form without problems: a place that cannot be read is left out. */
export const bodyOf = (typed: TypedClock, archived: boolean): ClockBody => ({
  name: typed.name.trim(),
  elements: typed.places.flatMap((place) => elementOf(place) ?? []),
  archived,
});

/** One line per place, the same for two places that play the same at the same start. */
function lineOf(element: ClockElement): string {
  const start = element.start.kind === "follow" ? "follow" : `${element.start.kind}@${element.start.offsetMs}`;
  if (element.kind === "category") return `category ${poolKey(element.categoryIds)} ${start}`;
  if (element.kind === "item") return `item ${element.itemId} ${start}`;
  if (element.kind === "bulletin") return `bulletin ${element.feedId} ${start}`;
  return `break ${element.breakTypeId} ${start}`;
}

/** Does the form say anything else than the clock does? A slot's categories count as a set. */
export function isChanged(clock: Pick<Clock, "name" | "elements">, typed: TypedClock): boolean {
  if (typed.name.trim() !== clock.name) return true;
  if (typed.places.length !== clock.elements.length) return true;
  return typed.places.some((place, index) => {
    const element = elementOf(place);
    const was = clock.elements[index];
    return element === null || was === undefined || lineOf(element) !== lineOf(was);
  });
}

// ---------- The hour as it would lie ----------

type NamedItem = Programme["items"][string];

/** An item that was chosen from the library, as the sketch of a clock needs it. */
export const namedOf = (item: LibraryItem): NamedItem => ({
  title: item.title,
  kind: item.kind,
  artists: item.artists.map((artist) => artist.name),
  lengthMs: item.lengthMs,
  problem: problemOf(item),
});

/**
 * The sets of categories that the form's slots pick from and the page knows no pool of yet, each
 * by its key (`poolKey`): they are asked of the API, so that the sketch counts a new slot as the
 * generator will.
 */
export function uncountedPools(typed: TypedClock, pools: Readonly<Record<string, Pool>>): string[] {
  const keys = new Set<string>();
  for (const place of typed.places) {
    if (place.kind !== "category" || place.categoryIds.length === 0) continue;
    if (place.categoryIds.length > MAX_SLOT_CATEGORIES) continue;
    const key = poolKey(place.categoryIds);
    if (!(key in pools)) keys.add(key);
  }
  return [...keys];
}

/** What the form's places point at: what the programme names, and what the form has brought in since. */
export const namesWith = (
  programme: Names,
  more: {
    categories: readonly { id: string; name: string }[];
    items: Readonly<Record<string, NamedItem>>;
    pools: Readonly<Record<string, Pool>>;
  },
): Names => ({
  ...programme,
  categories: {
    ...programme.categories,
    ...Object.fromEntries(more.categories.map((category) => [category.id, { name: category.name }])),
  },
  items: { ...programme.items, ...more.items },
  pools: { ...programme.pools, ...more.pools },
});

export interface Sketch {
  /** The places that can be laid out, as a clock. */
  clock: Pick<Clock, "elements">;
  rows: ClockRow[];
  /** The row of a place, by its key; none for a place that is not chosen yet. */
  byPlace: ReadonlyMap<string, ClockRow>;
}

/**
 * The hour as the form's clock would lie in it. A place of which something is still to be
 * chosen is left out, as if it were not there yet, and so is a slot while nothing says what it
 * picks from (its pool is still asked for): it would count as a slot with nothing to pick. The
 * others keep the number they have in the form, so that "place 3" is the form's third.
 */
export function sketchOf(typed: TypedClock, names: Names, lang: Lang = "en"): Sketch {
  const complete = typed.places.flatMap((place, index) => {
    const element = elementOf(place);
    if (element === null) return [];
    if (element.kind === "category" && !(poolKey(element.categoryIds) in names.pools)) return [];
    return [{ key: place.key, number: index + 1, element }];
  });
  const clock = { elements: complete.map((place) => place.element) };
  const rows = clockRows(clock, names, lang).map((row, index) => ({
    ...row,
    place: complete[index]?.number ?? row.place,
  }));
  return {
    clock,
    rows,
    byPlace: new Map(complete.flatMap((place, index) => (rows[index] ? [[place.key, rows[index]]] : []))),
  };
}

// ---------- The words of the form ----------

/** What a place of each kind is called, and what adds one. */
const KINDS: Readonly<Record<PlaceKind, { word: Said; add: Said }>> = {
  category: { word: { en: "Slot", nl: "Keuzeplaats" }, add: { en: "A slot", nl: "Een keuzeplaats" } },
  item: { word: { en: "Item", nl: "Item" }, add: { en: "An item", nl: "Een item" } },
  bulletin: { word: { en: "Bulletin", nl: "Bulletin" }, add: { en: "A bulletin", nl: "Een bulletin" } },
  break: { word: { en: "Ad break", nl: "Reclameblok" }, add: { en: "An ad break", nl: "Een reclameblok" } },
};

/** What a place of a kind is called, and what adds one, in the reader's language. */
export const kindWords = (kind: PlaceKind, lang: Lang = "en"): { word: string; add: string } => ({
  word: say(lang, KINDS[kind].word),
  add: say(lang, KINDS[kind].add),
});

export const KIND_WORDS: Readonly<Record<PlaceKind, { word: string; add: string }>> = {
  category: kindWords("category"),
  item: kindWords("item"),
  bulletin: kindWords("bulletin"),
  break: kindWords("break"),
};

/** The kinds in the order they are offered. */
export const KIND_ORDER: readonly PlaceKind[] = ["category", "item", "bulletin", "break"];

/** How a place can start, in the order the choice lists them. */
export const STARTS_CHOICES: readonly { value: Starts; word: string }[] = [
  { value: "follow", word: "After the place before it" },
  { value: "fixed", word: "At a fixed time" },
  { value: "soft", word: "At a soft time" },
];

/** The same choices in the reader's language. */
export const startsChoices = (lang: Lang): { value: Starts; word: string }[] => [
  { value: "follow", word: say(lang, { en: "After the place before it", nl: "Na de plaats ervoor" }) },
  { value: "fixed", word: say(lang, { en: "At a fixed time", nl: "Op een vast tijdstip" }) },
  { value: "soft", word: say(lang, { en: "At a soft time", nl: "Op een zacht tijdstip" }) },
];

export const startsOf = (value: string): Starts | null =>
  STARTS_CHOICES.find((choice) => choice.value === value)?.value ?? null;

/** What a time means, under its field. */
export const atHint = (starts: Starts, lang: Lang = "en"): string | undefined =>
  starts === "fixed"
    ? say(lang, {
        en: "Past the hour, to the second: what still plays then is cut.",
        nl: "Na het uur, op de seconde: wat dan nog speelt, wordt afgebroken.",
      })
    : starts === "soft"
      ? say(lang, {
          en: "Past the hour: what plays then plays out first.",
          nl: "Na het uur: wat dan speelt, speelt eerst uit.",
        })
      : undefined;

export interface NamedChoice {
  id: string;
  name: string;
}

/**
 * The feeds or the break types a place chooses from, by name. One that is put away is not
 * offered, but stays in the list where the place has it; so does one that is gone.
 */
export function choicesOf(
  things: Readonly<Record<string, { name: string; archived: boolean }>>,
  chosen: string | null,
  gone: string,
  lang: Lang = "en",
): NamedChoice[] {
  const archived = say(lang, { en: "archived", nl: "gearchiveerd" });
  const choices = Object.entries(things)
    .filter(([id, thing]) => !thing.archived || id === chosen)
    .map(([id, thing]) => ({ id, name: thing.archived ? `${thing.name} (${archived})` : thing.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
  return chosen !== null && !(chosen in things) ? [{ id: chosen, name: gone }, ...choices] : choices;
}

/**
 * The library's categories as a slot chooses from them, in the order of the tree. Each is said
 * with what it lies under ("Music / Hits"): two categories may share a name under different ones.
 */
export function categoryChoices(
  tree: readonly { category: { id: string; name: string }; depth: number }[],
): NamedChoice[] {
  const above: string[] = [];
  return tree.map(({ category, depth }) => {
    above.length = depth;
    above.push(category.name);
    return { id: category.id, name: above.join(" / ") };
  });
}

/** What a kind of place needs that the station does not have yet; null when there is something to choose. */
export function nothingToChoose(
  kind: PlaceKind,
  programme: Pick<Programme, "feeds" | "breakTypes">,
  categories: number,
  lang: Lang = "en",
): string | null {
  if (kind === "category") {
    return categories === 0
      ? say(lang, {
          en: "The library has no categories yet: a slot picks from the items of one.",
          nl: "De bibliotheek heeft nog geen categorieën: een keuzeplaats kiest uit de items van een categorie.",
        })
      : null;
  }
  if (kind === "bulletin") {
    return Object.values(programme.feeds).some((feed) => !feed.archived)
      ? null
      : say(lang, { en: "This station has no feeds yet.", nl: "Deze zender heeft nog geen rubrieken." });
  }
  if (kind === "break") {
    return Object.values(programme.breakTypes).some((type) => !type.archived)
      ? null
      : say(lang, { en: "This station has no break types yet.", nl: "Deze zender heeft nog geen bloktypes." });
  }
  return null;
}

/**
 * What the API said about the name, in its own words: that another clock of the station has
 * it, or whatever else it holds against the name itself.
 */
export const nameRefused = (error: unknown): string | undefined =>
  isApiError(error) && error.code === "name_taken" ? error.message : (issueWords(error, "name") ?? undefined);

/**
 * What saving a clock that exists does to the hours, said beside the button: a plan that is
 * made stays as it is, and only what is generated afterwards follows the clock.
 */
export function savingWords(
  clock: Pick<Clock, "id">,
  programme: Pick<Programme, "week" | "dayTemplates">,
  lang: Lang = "en",
): string {
  const hours = hoursAWeek(clock.id, programme);
  return hours > 0
    ? say(lang, {
        en: `The week plays this clock in ${counted(hours, "hour", "hours")}. Hours that are planned already keep their plan; what is generated from now on follows the clock as it is saved.`,
        nl: `De week speelt deze klok in ${counted(hours, "uur", "uren")}. Uren die al gepland zijn, houden hun planning; wat vanaf nu gegenereerd wordt, volgt de klok zoals ze bewaard is.`,
      })
    : say(lang, {
        en: "No day of the week plays this clock, so no hour changes with it.",
        nl: "Geen dag van de week speelt deze klok, dus geen enkel uur verandert mee.",
      });
}

/**
 * Whether a change that shows when the form's thing is read again is somebody else's. While
 * our own save is under way it is ours: the page reads the station again before the save is
 * called done and the form closes.
 */
export const byAnother = (saving: "idle" | "pending" | "success" | "error"): boolean =>
  saving === "idle" || saving === "error";

/** What the button that saves says. */
export const saveWords = (isNew: boolean, saving: boolean, lang: Lang = "en"): string =>
  isNew
    ? saving
      ? say(lang, { en: "Making the clock…", nl: "De klok wordt gemaakt…" })
      : say(lang, { en: "Make the clock", nl: "Klok maken" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

// ---------- Putting a clock away ----------

export interface Asked {
  question: string;
  said: string;
  yes: string;
  doing: string;
}

/** What is asked before a clock is put away or brought back. */
export function awayWords(
  clock: Pick<Clock, "id" | "name" | "archived">,
  programme: Pick<Programme, "week" | "dayTemplates">,
  lang: Lang = "en",
): Asked {
  const s = (said: Said): string => say(lang, said);
  if (clock.archived) {
    return {
      question: s({ en: `Bring "${clock.name}" back?`, nl: `"${clock.name}" terugzetten?` }),
      said: s({
        en: "It stands among the station's clocks again, for a day to name.",
        nl: "Ze staat weer bij de klokken van de zender, zodat een dag ze kan noemen.",
      }),
      yes: s({ en: "Bring it back", nl: "Terugzetten" }),
      doing: s({ en: "Bringing it back…", nl: "Terugzetten…" }),
    };
  }
  const hours = hoursAWeek(clock.id, programme);
  return {
    question: s({ en: `Archive "${clock.name}"?`, nl: `"${clock.name}" archiveren?` }),
    said:
      hours > 0
        ? s({
            en: `The week still plays it in ${counted(hours, "hour", "hours")}: those are generated with it until their days name another clock. Hours that are planned keep their plan.`,
            nl: `De week speelt ze nog in ${counted(hours, "uur", "uren")}: die worden ermee gegenereerd tot hun dagen een andere klok noemen. Uren die gepland zijn, houden hun planning.`,
          })
        : s({
            en: "No day of the week plays it. Hours that were planned with it keep their plan.",
            nl: "Geen dag van de week speelt ze. Uren die ermee gepland werden, houden hun planning.",
          }),
    yes: s({ en: "Archive it", nl: "Archiveren" }),
    doing: s({ en: "Archiving…", nl: "Archiveren…" }),
  };
}
