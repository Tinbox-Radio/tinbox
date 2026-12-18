import type { AdBreak, Breaks, PlacedSpot } from "../api/ads.ts";
import { clockTime, wallClock } from "./clock.ts";
import { listed, say, type Lang, type Said } from "./language.ts";
import { lengthWords } from "./on-air-words.ts";
import type { Check } from "./schedule-words.ts";
import { counted, notPlayableWords } from "./words.ts";

/**
 * What the Ads screen says about a day's breaks. The API plans the spots and says which of them
 * cannot play; nothing here decides where a spot goes. These are the words, the sums and the
 * order of what it told.
 */

export type Names = Pick<
  Breaks,
  "breakTypes" | "sources" | "items" | "problems" | "campaigns" | "advertisers" | "sectors"
>;

// ---------- Whose spot ----------

export interface Client {
  id: string;
  name: string;
  sector: string | null;
}

/**
 * The client behind a spot: the advertiser of its campaign, else whose spot the item is. Null
 * for a spot that is nobody's (a station promo placed by hand), and for who may not see clients:
 * the API leaves them out then.
 */
export function clientOf(spot: Pick<PlacedSpot, "itemId" | "campaignId">, names: Names): Client | null {
  const campaign = spot.campaignId === null ? undefined : names.campaigns[spot.campaignId];
  const id = campaign?.advertiserId ?? names.items[spot.itemId]?.advertiserId ?? null;
  const advertiser = id === null ? undefined : names.advertisers[id];
  if (id === null || advertiser === undefined) return null;
  const sector = advertiser.sectorId === null ? undefined : names.sectors[advertiser.sectorId];
  return { id, name: advertiser.name, sector: sector?.name ?? null };
}

/** A spot's own title, as the library has it. */
export const spotTitle = (spot: Pick<PlacedSpot, "itemId">, names: Names, lang: Lang): string =>
  names.items[spot.itemId]?.title ?? say(lang, { en: "A spot that is gone", nl: "Een spot die weg is" });

/** What a spot goes by where there is room for one name: its client, else its own title. */
export const spotName = (spot: Pick<PlacedSpot, "itemId" | "campaignId">, names: Names, lang: Lang): string =>
  clientOf(spot, names)?.name ?? spotTitle(spot, names, lang);

// ---------- A break ----------

/** The time of its spots, without the tunes around them: what the type's limit counts. */
export const spotMs = (of: Pick<AdBreak, "spots">): number =>
  of.spots.reduce((sum, spot) => sum + (spot.durationMs ?? 0), 0);

const WISHES: Readonly<Record<string, { badge: Said; said: Said }>> = {
  position: {
    badge: { en: "Not at its place", nl: "Niet op zijn plaats" },
    said: {
      en: "is not at the place in the ad break its campaign asks for",
      nl: "staat niet op de plaats in het reclameblok die de campagne vraagt",
    },
  },
  spread: {
    badge: { en: "Not spread as asked", nl: "Niet gespreid zoals gevraagd" },
    said: {
      en: "is not spread over the day the way its campaign asks",
      nl: "is niet over de dag gespreid zoals de campagne vraagt",
    },
  },
  voice_separation: {
    badge: { en: "Same voice twice", nl: "Twee keer dezelfde stem" },
    said: {
      en: "shares the ad break with a spot of the same voice",
      nl: "staat in hetzelfde reclameblok als een spot met dezelfde stem",
    },
  },
  sector_separation: {
    badge: { en: "Same sector twice", nl: "Twee keer dezelfde sector" },
    said: {
      en: "shares the ad break with a spot of the same sector",
      nl: "staat in hetzelfde reclameblok als een spot uit dezelfde sector",
    },
  },
  advertiser_separation: {
    badge: { en: "Same advertiser twice", nl: "Twee keer dezelfde adverteerder" },
    said: {
      en: "shares the ad break with another spot of its advertiser",
      nl: "staat in hetzelfde reclameblok als een andere spot van dezelfde adverteerder",
    },
  },
};
/** A wish the planner learned to give up before this page learned its name. */
const SOME_WISH = {
  badge: { en: "A wish given up", nl: "Een wens opgegeven" },
  said: {
    en: "gave up a wish of its campaign to get a place",
    nl: "gaf een wens van de campagne op om een plaats te krijgen",
  },
};

const wishOf = (name: string, lang: Lang): { badge: string; said: string } => {
  const wish = WISHES[name] ?? SOME_WISH;
  return { badge: say(lang, wish.badge), said: say(lang, wish.said) };
};

/** What there is to look at in a break, in sentences. An empty list is a break as it was asked for. */
export function breakNotes(of: AdBreak, names: Names, lang: Lang): string[] {
  const notes: string[] = [];
  if (of.waiting) {
    const source = of.sourceId === null ? undefined : names.sources[of.sourceId];
    const who = source?.name;
    notes.push(
      say(lang, {
        en: `The file of ${who ?? "its ad source"} for this day has not arrived: the ad break is planned with the length it usually has.`,
        nl: `Het bestand van ${who ?? "de reclamebron"} voor deze dag is niet binnen: het reclameblok wordt gepland met zijn gewone lengte.`,
      }),
    );
  }
  for (const spot of of.spots) {
    const name = spotName(spot, names, lang);
    const problem = names.problems[spot.itemId];
    if (problem !== undefined) {
      const why = notPlayableWords(problem, lang).said;
      notes.push(say(lang, { en: `${name} will not play: ${why}.`, nl: `${name} zal niet spelen: ${why}.` }));
    }
    for (const wish of spot.dropped) notes.push(`${name} ${wishOf(wish, lang).said}.`);
  }
  if (of.maxSpots !== null && of.spots.length > of.maxSpots) {
    const more = of.spots.length - of.maxSpots;
    notes.push(
      say(lang, {
        en: `It holds ${counted(of.spots.length, "spot", "spots")}, ${more} more than its type allows.`,
        nl: `Het bevat ${counted(of.spots.length, "spot", "spots")}, ${more} meer dan zijn bloktype toelaat.`,
      }),
    );
  }
  const taken = spotMs(of);
  if (of.maxMs !== null && taken > of.maxMs) {
    const over = lengthWords(taken - of.maxMs);
    notes.push(
      say(lang, {
        en: `Its spots take ${lengthWords(taken)}, ${over} more than its type allows.`,
        nl: `De spots duren ${lengthWords(taken)}, ${over} meer dan zijn bloktype toelaat.`,
      }),
    );
  }
  return notes;
}

/** How full a break is: "2 of 3 spots · 0:59 of 2:00", "2 spots · 0:59" where its type sets no limit. */
export function filledWords(of: AdBreak, lang: Lang): string {
  const ofWord = say(lang, { en: "of", nl: "van" });
  const count =
    of.maxSpots === null
      ? counted(of.spots.length, "spot", "spots")
      : `${of.spots.length} ${ofWord} ${of.maxSpots} spots`;
  const time =
    of.maxMs === null ? lengthWords(spotMs(of)) : `${lengthWords(spotMs(of))} ${ofWord} ${lengthWords(of.maxMs)}`;
  return `${count} · ${time}`;
}

/**
 * What still fits in a break that Tinbox plans and that has not started: "2 places and 1:21
 * free", "Full". Null where nothing can be added, or where the type sets no limit to say it by.
 */
export function roomWords(of: AdBreak, lang: Lang): string | null {
  if (of.started || of.sourceId !== null) return null;
  const places = of.maxSpots === null ? null : Math.max(0, of.maxSpots - of.spots.length);
  const time = of.maxMs === null ? null : Math.max(0, of.maxMs - spotMs(of));
  if (places === null && time === null) return null;
  if (places === 0 || time === 0) return say(lang, { en: "Full", nl: "Vol" });
  const said = [
    ...(places === null
      ? []
      : [say(lang, { en: counted(places, "place", "places"), nl: counted(places, "plaats", "plaatsen") })]),
    ...(time === null ? [] : [lengthWords(time)]),
  ];
  return say(lang, { en: `${listed(lang, said)} free`, nl: `${listed(lang, said)} vrij` });
}

/** Where a break stands: on air or over, planned at a time, waiting, or not scheduled yet. */
export function standingWords(of: AdBreak, timeZone: string, lang: Lang): string {
  if (of.started) {
    return of.spots.length === 0
      ? say(lang, { en: "Over: it was empty and did not play", nl: "Voorbij: het was leeg en speelde niet" })
      : say(lang, { en: "On air or over", nl: "Op antenne of voorbij" });
  }
  if (!of.scheduled) {
    return of.spots.length === 0
      ? say(lang, { en: "Empty: it will not play", nl: "Leeg: het zal niet spelen" })
      : say(lang, {
          en: "The hour has no schedule yet: the ad break plays where the hour's clock puts it",
          nl: "Het uur heeft nog geen planning: het reclameblok speelt waar de klok van het uur het zet",
        });
  }
  if (of.plannedAt !== null) {
    const time = wallClock(new Date(of.plannedAt), timeZone, lang).time;
    return say(lang, { en: `Planned at ${time}`, nl: `Gepland om ${time}` });
  }
  return of.spots.length === 0
    ? say(lang, { en: "Empty: it does not play", nl: "Leeg: het speelt niet" })
    : say(lang, {
        en: "In reserve: it plays only when the hour runs short",
        nl: "In reserve: het speelt alleen als het uur te kort komt",
      });
}

export interface SpotLine {
  id: string;
  /** Its place in the break, from 1. */
  place: number;
  title: string;
  code: string | null;
  client: string | null;
  sector: string | null;
  campaign: string | null;
  lengthMs: number | null;
  checks: Check[];
}

/** The spots of a break in the order they play, each with whose it is and what stands out about it. */
export function spotLines(of: AdBreak, names: Names, timeZone: string, lang: Lang): SpotLine[] {
  return of.spots.map((spot, index) => {
    const client = clientOf(spot, names);
    const campaign = spot.campaignId === null ? undefined : names.campaigns[spot.campaignId];
    const checks: Check[] = [];
    if (spot.origin === "manual") {
      checks.push({ word: say(lang, { en: "Placed by hand", nl: "Met de hand geplaatst" }), tone: "neutral" });
    }
    if (spot.origin === "source") {
      const source = spot.sourceId === null ? undefined : names.sources[spot.sourceId];
      const who = source?.name;
      checks.push({
        word: say(lang, { en: `From ${who ?? "another planner"}`, nl: `Van ${who ?? "een andere planner"}` }),
        tone: "neutral",
      });
    }
    if (spot.locked) checks.push({ word: say(lang, { en: "Locked", nl: "Vastgezet" }), tone: "neutral" });
    if (spot.standsFor !== null && spot.standsFor !== spot.hourStartsAt) {
      const from = clockTime(new Date(spot.standsFor), timeZone);
      checks.push({ word: say(lang, { en: `Moved from ${from}`, nl: `Verplaatst van ${from}` }), tone: "neutral" });
    }
    for (const wish of spot.dropped) checks.push({ word: wishOf(wish, lang).badge, tone: "warning" });
    const problem = names.problems[spot.itemId];
    if (problem !== undefined) checks.push({ word: notPlayableWords(problem, lang).badge, tone: "warning" });
    return {
      id: spot.id,
      place: index + 1,
      title: spotTitle(spot, names, lang),
      code: names.items[spot.itemId]?.code ?? null,
      client: client?.name ?? null,
      sector: client?.sector ?? null,
      campaign: campaign?.name ?? null,
      lengthMs: spot.durationMs,
      checks,
    };
  });
}

// ---------- The day as a grid ----------

/** A break an hour can have: a break type, and which break of that type in the hour. */
export interface BreakColumn {
  key: string;
  breakTypeId: string;
  ordinal: number;
  title: string;
  /** The most its type allows: "Up to 3 spots, 2:00". Null where it sets no limit. */
  limits: string | null;
}

const columnKey = (of: Pick<AdBreak, "breakTypeId" | "ordinal">): string => `${of.breakTypeId}:${of.ordinal}`;

function limitWords(of: Pick<AdBreak, "maxSpots" | "maxMs">, lang: Lang): string | null {
  const said = [
    ...(of.maxSpots === null ? [] : [counted(of.maxSpots, "spot", "spots")]),
    ...(of.maxMs === null ? [] : [lengthWords(of.maxMs)]),
  ];
  return said.length === 0 ? null : say(lang, { en: `Up to ${said.join(", ")}`, nl: `Tot ${said.join(", ")}` });
}

/** The breaks of an hour in the order they play, by the instant the hour starts. */
function byHour(breaks: readonly AdBreak[]): Map<string, AdBreak[]> {
  const hours = new Map<string, AdBreak[]>();
  for (const one of breaks) {
    const list = hours.get(one.hourStartsAt) ?? [];
    list.push(one);
    hours.set(one.hourStartsAt, list);
  }
  return hours;
}

/**
 * The breaks a day shows: all the API tells, but for an hour that is on air or over, never got a
 * schedule and holds no spot. Nothing of Tinbox's played in such an hour, so it had no break to
 * fill or to leave empty. With a spot in it the hour stays: that spot was booked and missed.
 */
export function shownBreaks(view: Breaks): Breaks {
  const kept = new Set<string>();
  for (const one of view.breaks) {
    if (!one.started || one.scheduled || one.spots.length > 0) kept.add(one.hourStartsAt);
  }
  const breaks = view.breaks.filter((one) => kept.has(one.hourStartsAt));
  return breaks.length === view.breaks.length ? view : { ...view, breaks };
}

/**
 * The columns of the day: every break an hour of the day has, from the one that plays earliest
 * in its hours to the one that plays latest. A type with several breaks an hour numbers them.
 */
export function breakColumns(view: Pick<Breaks, "breaks" | "breakTypes">, lang: Lang): BreakColumn[] {
  const several = new Set(view.breaks.filter((one) => one.ordinal > 0).map((one) => one.breakTypeId));
  const found = new Map<string, { column: BreakColumn; places: number; hours: number; first: number }>();
  for (const hour of byHour(view.breaks).values()) {
    for (const [place, one] of hour.entries()) {
      const key = columnKey(one);
      const seen = found.get(key);
      if (seen !== undefined) {
        seen.places += place;
        seen.hours += 1;
        continue;
      }
      const name = view.breakTypes[one.breakTypeId]?.name ?? say(lang, { en: "An ad break", nl: "Een reclameblok" });
      found.set(key, {
        column: {
          key,
          breakTypeId: one.breakTypeId,
          ordinal: one.ordinal,
          title: several.has(one.breakTypeId) ? `${name} ${one.ordinal + 1}` : name,
          limits: limitWords(one, lang),
        },
        places: place,
        hours: 1,
        first: found.size,
      });
    }
  }
  // Hours can differ (a night clock with one break): a column stands where its break usually plays.
  return [...found.values()]
    .toSorted((a, b) => a.places / a.hours - b.places / b.hours || a.first - b.first)
    .map((entry) => entry.column);
}

export interface BreakCell {
  /** Which break of its hour, from 1, in the order they play: what the address names. */
  nr: number;
  of: AdBreak;
  /** What its spots go by, in the order they play. */
  names: string[];
  /** "2/3", or "2" where its type sets no limit. */
  count: string;
  /** How many things there are to look at in it. */
  notes: number;
}

export interface BreakRow {
  /** The hour as the address names it: "14", and "2b" for the second 02:00 of an autumn night. */
  key: string;
  startsAt: string;
  /** The hour is on air or over. */
  started: boolean;
  /** One per column; null where the hour has no such break. */
  cells: (BreakCell | null)[];
}

/** The hours of the day that have a break, each with its breaks under the day's columns. */
export function breakRows(view: Breaks, columns: readonly BreakColumn[], lang: Lang): BreakRow[] {
  const seen = new Set<number>();
  const rows: BreakRow[] = [];
  for (const [startsAt, hour] of byHour(view.breaks)) {
    const first = hour[0];
    if (first === undefined) continue;
    const again = seen.has(first.hour);
    seen.add(first.hour);
    const cells = new Map<string, BreakCell>();
    for (const [index, one] of hour.entries()) {
      cells.set(columnKey(one), {
        nr: index + 1,
        of: one,
        names: one.spots.map((spot) => spotName(spot, view, lang)),
        count: one.maxSpots === null ? String(one.spots.length) : `${one.spots.length}/${one.maxSpots}`,
        notes: breakNotes(one, view, lang).length,
      });
    }
    rows.push({
      key: again ? `${first.hour}b` : String(first.hour),
      startsAt,
      started: first.started,
      cells: columns.map((column) => cells.get(column.key) ?? null),
    });
  }
  return rows;
}

export interface Chosen {
  row: BreakRow;
  cell: BreakCell;
  column: BreakColumn;
}

/**
 * The break that shows beside the grid: the one the address names, else the next break with
 * spots in an hour that has not started, else the first with spots, else the first there is.
 */
export function chosenBreak(
  rows: readonly BreakRow[],
  columns: readonly BreakColumn[],
  askedHour: string | undefined,
  askedNr: number | undefined,
): Chosen | null {
  const all: Chosen[] = [];
  for (const row of rows) {
    const inOrder: Chosen[] = [];
    for (const [index, cell] of row.cells.entries()) {
      const column = columns[index];
      if (cell !== null && column !== undefined) inOrder.push({ row, cell, column });
    }
    all.push(...inOrder.toSorted((a, b) => a.cell.nr - b.cell.nr));
  }
  const held = (one: Chosen): boolean => one.cell.of.spots.length > 0;
  return (
    all.find((one) => one.row.key === askedHour && one.cell.nr === (askedNr ?? 1)) ??
    all.find((one) => held(one) && !one.row.started) ??
    all.find(held) ??
    all[0] ??
    null
  );
}

/** A break's heading: "15:00 · Mid-hour 2". */
export const breakHeading = (chosen: Chosen, timeZone: string): string =>
  `${clockTime(new Date(chosen.row.startsAt), timeZone)} · ${chosen.column.title}`;

// ---------- The day in figures ----------

export interface DayStats {
  breaks: number;
  /** Breaks with a spot in them. */
  used: number;
  spots: number;
  /** How many clients have a spot this day; null for who does not see clients. */
  clients: number | null;
  /** Spots that are nobody's: station promos and the like. Null with `clients`. */
  ownSpots: number | null;
  /** The time of all spots, and the most the break types allow; null when a break has no limit. */
  spotMs: number;
  maxMs: number | null;
  /** Spots in hours that have not started; null when the whole day is still to come, or is over. */
  toCome: number | null;
  /** Breaks with something to look at. */
  flagged: number;
}

export function dayStats(view: Breaks, seesClients: boolean): DayStats {
  // Whether a break has something to look at does not depend on the words it is said in.
  const lang: Lang = "en";
  const clients = new Set<string>();
  let spots = 0;
  let own = 0;
  let ms = 0;
  let maxMs: number | null = 0;
  let toCome = 0;
  let started = 0;
  let flagged = 0;
  for (const one of view.breaks) {
    spots += one.spots.length;
    ms += spotMs(one);
    maxMs = maxMs === null || one.maxMs === null ? null : maxMs + one.maxMs;
    if (one.started) started += 1;
    else toCome += one.spots.length;
    if (breakNotes(one, view, lang).length > 0) flagged += 1;
    for (const spot of one.spots) {
      const client = clientOf(spot, view);
      if (client === null) own += 1;
      else clients.add(client.id);
    }
  }
  return {
    breaks: view.breaks.length,
    used: view.breaks.filter((one) => one.spots.length > 0).length,
    spots,
    clients: seesClients ? clients.size : null,
    ownSpots: seesClients ? own : null,
    spotMs: ms,
    maxMs: view.breaks.length === 0 ? null : maxMs,
    toCome: started === 0 || started === view.breaks.length ? null : toCome,
    flagged,
  };
}

/** Whose spots these are, under the day's number of spots: "4 advertisers and 2 of the station's own". */
export function clientsWords(stats: Pick<DayStats, "clients" | "ownSpots" | "spots">, lang: Lang): string | null {
  if (stats.clients === null || stats.spots === 0) return null;
  const clients = say(lang, {
    en: counted(stats.clients, "advertiser", "advertisers"),
    nl: counted(stats.clients, "adverteerder", "adverteerders"),
  });
  if (stats.ownSpots === null || stats.ownSpots === 0) return clients;
  const own = stats.ownSpots;
  return stats.clients === 0
    ? say(lang, { en: "all the station's own", nl: "allemaal van de zender zelf" })
    : say(lang, { en: `${clients} and ${own} of the station's own`, nl: `${clients} en ${own} van de zender zelf` });
}

/** The ad breaks without a spot, under the number of ad breaks used: "5 empty", "none empty". */
export const emptyWords = (stats: Pick<DayStats, "breaks" | "used">, lang: Lang): string =>
  stats.breaks === stats.used
    ? say(lang, { en: "none empty", nl: "geen leeg" })
    : say(lang, { en: `${stats.breaks - stats.used} empty`, nl: `${stats.breaks - stats.used} leeg` });
