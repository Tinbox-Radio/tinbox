import { HOUR_MS, retime } from "@tinbox/scheduler";
import type { EntryAdd, EntryChange, ScheduleEntry, ScheduleHour } from "../api/schedule.ts";
import { wallClock } from "./clock.ts";
import type { Asked } from "./clock-form-words.ts";
import { choiceNotes, planProblem, type SwapItem } from "./entry-change-words.ts";
import { lengthWords } from "./on-air-words.ts";
import type { PlanRow } from "./schedule-words.ts";
import { say, type Lang } from "./language.ts";
import { counted } from "./words.ts";

/**
 * The words and rules of where an item stands in an hour that has not started
 * (`src/routes/schedule.tsx`): an item of the library added to it, an entry moved to another
 * place, an entry taken out. A place is the entry of the hour it comes after, or first. The API
 * lays the hour out; what is here says before the call what that will come to, by the
 * scheduler's own `retime`, as the API does.
 */

type Hour = Pick<ScheduleHour, "startsAt" | "entries" | "carryInMs" | "endsWith">;

/** The place before every entry of the hour. */
export const FIRST = "first";

export interface PlaceChoice {
  /** The id of the entry it comes after, or `FIRST`. */
  value: string;
  label: string;
}

/** A moment on the station's clock, to the second: "14:28:08". */
const toTheSecond = (at: number, timeZone: string): string => wallClock(new Date(at), timeZone).time;

/** The place an entry has now: the entry before it, or `FIRST`. */
export function standsAfter(hour: Pick<ScheduleHour, "entries">, entryId: string): string {
  const at = hour.entries.findIndex((entry) => entry.id === entryId);
  return hour.entries[at - 1]?.id ?? FIRST;
}

/** What a place asks of the API. */
export const afterOf = (place: string): string | null => (place === FIRST ? null : place);

/**
 * The places an item can take in an hour, named by what it comes after: nothing (first), or
 * each of the hour's entries, in their order. An hour that opens on a start the clock sets at
 * its very beginning has no first place to give: nothing has time to play before it. For an
 * entry that moves (`moving`) they are the places among the others, and the one it has now
 * says so.
 */
export function placeChoices(
  hour: Pick<ScheduleHour, "entries">,
  rows: readonly Pick<PlanRow, "id" | "title" | "startsAt">[],
  timeZone: string,
  lang: Lang,
  moving: string | null = null,
): PlaceChoice[] {
  const stands = moving === null ? null : standsAfter(hour, moving);
  const here = (value: string): string =>
    value === stands ? say(lang, { en: " · where it stands now", nl: " · waar het nu staat" }) : "";
  const others = hour.entries.filter((entry) => entry.id !== moving);
  const said = new Map(rows.map((row) => [row.id, row]));
  const choices: PlaceChoice[] = [];
  const opens = others[0];
  if (opens === undefined || opens.start.kind === "follow" || opens.start.offsetMs > 0 || stands === FIRST) {
    choices.push({
      value: FIRST,
      label: say(lang, { en: "Nothing: first in the hour", nl: "Niets: eerst in het uur" }) + here(FIRST),
    });
  }
  for (const entry of others) {
    const row = said.get(entry.id);
    if (row === undefined) continue;
    // Without a start it waits in reserve, or has nothing to play: a break nobody booked.
    const when =
      row.startsAt !== null
        ? toTheSecond(row.startsAt, timeZone)
        : entry.durationMs > 0
          ? say(lang, { en: "in reserve", nl: "in reserve" })
          : say(lang, { en: "empty", nl: "leeg" });
    choices.push({ value: entry.id, label: `${row.title} (${when})${here(entry.id)}` });
  }
  return choices;
}

// ---------- What a place comes to ----------

/** An entry as the laying out reads it; `id` null for an item that is not in the hour yet. */
interface Piece {
  id: string | null;
  start: ScheduleEntry["start"];
  durationMs: number;
}

const pieceOf = (entry: ScheduleEntry): Piece => ({ id: entry.id, start: entry.start, durationMs: entry.durationMs });

/** The hour's entries with one of them, or a new item, at a place. Null when the place is not in the hour. */
function orderWith(hour: Hour, piece: Piece, place: string): Piece[] | null {
  const others = hour.entries.filter((entry) => entry.id !== piece.id).map(pieceOf);
  if (place === piece.id) return null;
  const at = place === FIRST ? 0 : others.findIndex((other) => other.id === place) + 1;
  if (place !== FIRST && at === 0) return null;
  return [...others.slice(0, at), piece, ...others.slice(at)];
}

/** What an hour would look like for one item of it, and for the others, in another order. */
export interface PlaceOutcome {
  /** Where the item would start, in the hour; null when it would stand in reserve. */
  offsetMs: number | null;
  /** How much of it would go on air; null in reserve. */
  airMs: number | null;
  /** Other entries that play now and would stand in reserve. */
  toReserve: number;
  /** Other entries that stand in reserve now and would play. */
  fromReserve: number;
}

/** Lays the hour out in this order, and says what that comes to for the piece at `at` (none for -1). */
function outcomeOf(hour: Hour, list: readonly Piece[], at: number): PlaceOutcome {
  const { offsets } = retime(list, hour.carryInMs, hour.endsWith);
  const before = new Map(hour.entries.map((entry) => [entry.id, entry.offsetMs]));
  let toReserve = 0;
  let fromReserve = 0;
  for (const [index, piece] of list.entries()) {
    // An entry with nothing to play has no time either way.
    if (index === at || piece.id === null || piece.durationMs <= 0) continue;
    const was = before.get(piece.id) ?? null;
    const is = offsets[index] ?? null;
    if (was !== null && is === null) toReserve++;
    if (was === null && is !== null) fromReserve++;
  }
  const piece = list[at];
  const offsetMs = offsets[at] ?? null;
  if (piece === undefined || offsetMs === null) return { offsetMs: null, airMs: null, toReserve, fromReserve };
  // An hour that ends with a cut hands over on the hour; one that runs over lets its last item play out.
  const next = offsets.find((offset, index) => index > at && offset !== null) ?? null;
  const until = next ?? (hour.endsWith === "cut" ? HOUR_MS : Number.POSITIVE_INFINITY);
  return { offsetMs, airMs: Math.max(0, Math.min(piece.durationMs, until - offsetMs)), toReserve, fromReserve };
}

/** What adding an item of this length at a place comes to; null for a place that is not in the hour. */
export function addOutcome(hour: Hour, lengthMs: number, place: string): PlaceOutcome | null {
  const piece: Piece = { id: null, start: { kind: "follow" }, durationMs: lengthMs };
  const list = orderWith(hour, piece, place);
  return list === null ? null : outcomeOf(hour, list, list.indexOf(piece));
}

/** What moving an entry to a place comes to; null for a place that is not in the hour. */
export function moveOutcome(hour: Hour, entry: ScheduleEntry, place: string): PlaceOutcome | null {
  const list = orderWith(hour, pieceOf(entry), place);
  return list === null
    ? null
    : outcomeOf(
        hour,
        list,
        list.findIndex((piece) => piece.id === entry.id),
      );
}

/** What taking an entry out comes to for the others. */
export function outOutcome(hour: Hour, entryId: string): Pick<PlaceOutcome, "toReserve" | "fromReserve"> {
  const list = hour.entries.filter((entry) => entry.id !== entryId).map(pieceOf);
  const { toReserve, fromReserve } = outcomeOf(hour, list, -1);
  return { toReserve, fromReserve };
}

/** What the others get of it, in words. */
function othersSaid(outcome: Pick<PlaceOutcome, "toReserve" | "fromReserve">, lang: Lang): string[] {
  const said: string[] = [];
  if (outcome.toReserve > 0) {
    said.push(
      say(lang, {
        en: `${counted(outcome.toReserve, "entry that plays now", "entries that play now")} would stand in reserve.`,
        nl: `${counted(outcome.toReserve, "onderdeel dat nu speelt", "onderdelen die nu spelen")} zou${outcome.toReserve === 1 ? "" : "den"} in reserve staan.`,
      }),
    );
  }
  if (outcome.fromReserve > 0) {
    said.push(
      say(lang, {
        en: `${counted(outcome.fromReserve, "entry", "entries")} in reserve would play.`,
        nl: `${counted(outcome.fromReserve, "onderdeel", "onderdelen")} in reserve zou${outcome.fromReserve === 1 ? "" : "den"} spelen.`,
      }),
    );
  }
  return said;
}

/** A place's outcome in words: when the item would start and how much of it would play, then the others. */
export function outcomeWords(
  outcome: PlaceOutcome,
  lengthMs: number,
  hour: Pick<ScheduleHour, "startsAt">,
  timeZone: string,
  lang: Lang,
): string[] {
  const said: string[] = [];
  if (outcome.offsetMs === null || outcome.airMs === null) {
    said.push(
      say(lang, {
        en: "It would stand in reserve there: the box plays it only when the hour runs short.",
        nl: "Het zou daar in reserve staan: de box speelt het alleen als het uur te kort is.",
      }),
    );
  } else {
    const starts = Date.parse(hour.startsAt) + outcome.offsetMs;
    const at = toTheSecond(starts, timeZone);
    const cut = toTheSecond(starts + outcome.airMs, timeZone);
    const plays = lengthWords(outcome.airMs);
    const all = lengthWords(lengthMs);
    // Less than a second is not worth a word: a length is said to the second.
    said.push(
      lengthMs - outcome.airMs < 1000
        ? say(lang, { en: `It would start at ${at}.`, nl: `Het zou om ${at} beginnen.` })
        : say(lang, {
            en: `It would start at ${at} and be cut at ${cut}, after ${plays} of its ${all}.`,
            nl: `Het zou om ${at} beginnen en om ${cut} afgebroken worden, na ${plays} van zijn ${all}.`,
          }),
    );
  }
  return [...said, ...othersSaid(outcome, lang)];
}

// ---------- An item added to an hour ----------

/** What is typed in the form that adds an item: the item, and its place (`""` until one is chosen). */
export interface TypedAdd {
  item: SwapItem | null;
  place: string;
}

/** The form as it opens: in an hour with one place, that place. */
export const blankAdd = (places: readonly PlaceChoice[]): TypedAdd => ({
  item: null,
  place: places.length === 1 ? (places[0]?.value ?? "") : "",
});

export interface AddProblems {
  item?: string;
  place?: string;
}

/** What is wrong with the form, as far as the page can tell. */
export function addProblems(typed: TypedAdd, places: readonly PlaceChoice[], lang: Lang): AddProblems {
  const problems: AddProblems = {};
  const item =
    typed.item === null
      ? say(lang, { en: "Choose the item to add.", nl: "Kies het item om toe te voegen." })
      : planProblem(typed.item, lang);
  if (item !== null) problems.item = item;
  if (typed.place === "")
    problems.place = say(lang, { en: "Choose what it comes after.", nl: "Kies waar het na komt." });
  else if (!places.some((place) => place.value === typed.place)) {
    problems.place = say(lang, GONE_PLACE);
  }
  return problems;
}

const GONE_PLACE = {
  en: "That entry is not in the hour any more: choose another place.",
  nl: "Dat onderdeel staat niet meer in het uur: kies een andere plaats.",
} as const;

/** What to look at about an item that can be added, before it is. */
export function addNotes(
  typed: TypedAdd,
  hour: Pick<ScheduleHour, "startsAt" | "entries">,
  timeZone: string,
  lang: Lang,
): string[] {
  return typed.item === null || planProblem(typed.item, lang) !== null
    ? []
    : choiceNotes(typed.item, hour, timeZone, lang);
}

/** What adding it there comes to, once both are chosen; nothing until then. */
export function addSaid(typed: TypedAdd, hour: Hour, timeZone: string, lang: Lang): string[] {
  if (typed.item === null || typed.item.lengthMs === null || typed.place === "") return [];
  if (planProblem(typed.item, lang) !== null) return [];
  const outcome = addOutcome(hour, typed.item.lengthMs, typed.place);
  return outcome === null ? [] : outcomeWords(outcome, typed.item.lengthMs, hour, timeZone, lang);
}

/** What is sent; null while something is wrong. */
export function addOf(typed: TypedAdd, places: readonly PlaceChoice[]): EntryAdd | null {
  if (typed.item === null || Object.keys(addProblems(typed, places, "en")).length > 0) return null;
  return { itemId: typed.item.id, after: afterOf(typed.place) };
}

/** Beside the button: what adding an item does besides. */
export const addSaying = (lang: Lang): string =>
  say(lang, {
    en: "It is locked: it stays when the hour is generated again, until somebody unlocks it. The hour is laid out again around it.",
    nl: "Het wordt vastgezet: het blijft als het uur opnieuw gegenereerd wordt, tot iemand het losmaakt. Het uur wordt er opnieuw rond geschikt.",
  });

export const addWords = (pending: boolean, lang: Lang): string =>
  pending ? say(lang, { en: "Adding it…", nl: "Toevoegen…" }) : say(lang, { en: "Add it", nl: "Toevoegen" });

// ---------- An entry moved ----------

/** What is wrong with the place chosen for an entry that moves; null when it can go there. */
export function moveProblem(place: string, places: readonly PlaceChoice[], lang: Lang): string | null {
  return places.some((one) => one.value === place) ? null : say(lang, GONE_PLACE);
}

/** What moving it there comes to; nothing for the place it has. */
export function moveSaid(place: string, entry: ScheduleEntry, hour: Hour, timeZone: string, lang: Lang): string[] {
  if (place === standsAfter(hour, entry.id)) return [];
  const outcome = moveOutcome(hour, entry, place);
  return outcome === null ? [] : outcomeWords(outcome, entry.durationMs, hour, timeZone, lang);
}

/** What is sent; null for the place it has, which changes nothing, and for a place that is gone. */
export function moveOf(
  place: string,
  entry: Pick<ScheduleEntry, "id">,
  hour: Pick<ScheduleHour, "entries">,
  places: readonly PlaceChoice[],
): EntryChange | null {
  if (moveProblem(place, places, "en") !== null || place === standsAfter(hour, entry.id)) return null;
  return { after: afterOf(place) };
}

/** Beside the button: what a move does and does not do. */
const MOVE_SAYING = {
  en: "Only its place changes, and the hour is laid out again. When the hour is generated again, it goes back to the place the clock has for it.",
  nl: "Alleen zijn plaats verandert, en het uur wordt opnieuw geschikt. Als het uur opnieuw gegenereerd wordt, gaat het terug naar de plaats die de klok ervoor heeft.",
} as const;

/** The same, for an entry a person added: it has no place in the clock to go back to. */
const MOVE_ADDED_SAYING = {
  en: "Only its place changes, and the hour is laid out again. A person added it, so the clock has no place for it to go back to: when the hour is generated again it stays where it stands, as long as it is locked.",
  nl: "Alleen zijn plaats verandert, en het uur wordt opnieuw geschikt. Iemand voegde het toe, dus de klok heeft geen plaats om naar terug te gaan: als het uur opnieuw gegenereerd wordt, blijft het staan waar het staat, zolang het vastgezet is.",
} as const;

export const moveSaying = (entry: Pick<ScheduleEntry, "element">, lang: Lang): string =>
  say(lang, entry.element === null ? MOVE_ADDED_SAYING : MOVE_SAYING);

export const moveWords = (pending: boolean, lang: Lang): string =>
  pending ? say(lang, { en: "Moving it…", nl: "Verplaatsen…" }) : say(lang, { en: "Move it", nl: "Verplaatsen" });

// ---------- An entry taken out ----------

/** What is asked before an item is taken out of an hour. */
export function takeOutAsked(name: string, entry: ScheduleEntry, hour: Hour, lang: Lang): Asked {
  const back =
    entry.element === null
      ? say(lang, {
          en: "A person added it to the hour, so nothing brings it back.",
          nl: "Iemand voegde het toe aan het uur, dus niets brengt het terug.",
        })
      : say(lang, {
          en: "Its place in the clock stays empty until the hour is generated again.",
          nl: "Zijn plaats in de klok blijft leeg tot het uur opnieuw gegenereerd wordt.",
        });
  const follows =
    entry.offsetMs === null
      ? say(lang, {
          en: "It stands in reserve, so nothing else moves.",
          nl: "Het staat in reserve, dus niets anders verschuift.",
        })
      : say(lang, {
          en: "What follows it moves up, to the next fixed start.",
          nl: "Wat erna komt, schuift op, tot aan de volgende vaste start.",
        });
  return {
    question: say(lang, { en: `Take ${name} out of this hour?`, nl: `${name} uit dit uur halen?` }),
    said: [back, follows, ...othersSaid(outOutcome(hour, entry.id), lang)].join(" "),
    yes: say(lang, { en: "Take it out", nl: "Eruit halen" }),
    doing: say(lang, { en: "Taking it out…", nl: "Eruit halen…" }),
  };
}
