import type { AdBreak, AdsBook, Breaks, NewPlacement, PlacedSpot, PlacementChange } from "../api/ads.ts";
import type { ItemKind, LibraryItem, NotPlayable } from "../api/library.ts";
import { spotMs, type BreakColumn, type BreakRow, type SpotLine } from "./ad-words.ts";
import type { Asked } from "./clock-form-words.ts";
import { clockTime } from "./clock.ts";
import { problemOf } from "./item-picker-words.ts";
import { kindWords } from "./library-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { say, type Lang } from "./language.ts";
import type { Choice } from "./rule-form-words.ts";
import { counted, notPlayableWords } from "./words.ts";

/**
 * The words and rules of the spots a person places in a break (`src/routes/ads-break.tsx`): a
 * spot added by hand, a spot moved to another place or to another break of the day, a campaign's
 * play locked where it stands, a spot taken out. The API is the judge of every one of these;
 * what is here says before the call what the page shows already.
 */

type BreakAt = Pick<AdBreak, "hourStartsAt" | "breakTypeId" | "ordinal">;

/** A break by what names it: its hour, its type and which break of that type in the hour. */
export const breakId = (of: BreakAt): string => `${of.hourStartsAt}|${of.breakTypeId}|${of.ordinal}`;

/** A break takes changes while its hour has not started and Tinbox plans it. */
export const isOpen = (of: Pick<AdBreak, "started" | "sourceId">): boolean => !of.started && of.sourceId === null;

/** One more spot goes in by the number of places. Whether it goes in by its length shows once it is chosen. */
export const hasPlace = (of: Pick<AdBreak, "maxSpots" | "spots">): boolean =>
  of.maxSpots === null || of.spots.length < of.maxSpots;

// ---------- What may be done to a spot ----------

export interface SpotActs {
  move: boolean;
  lock: "lock" | "unlock" | null;
  out: boolean;
}

const NOTHING: SpotActs = { move: false, lock: null, out: false };

/**
 * What may be done to a spot of a break. Nothing in a break that takes no changes, and nothing
 * to a spot another planner placed. A spot a person put in stays until it is taken out, so it has
 * no lock; a campaign's play is locked or let go, and comes out only through its campaign. A
 * spot is moved where there is somewhere to move it: another place in its break, or another
 * break of the day that takes changes.
 */
export function actsOf(
  spot: Pick<PlacedSpot, "origin" | "locked">,
  of: AdBreak,
  view: Pick<Breaks, "breaks">,
): SpotActs {
  if (!isOpen(of) || spot.origin === "source") return NOTHING;
  const move = of.spots.length > 1 || view.breaks.some((other) => breakId(other) !== breakId(of) && isOpen(other));
  if (spot.origin === "manual") return { move, lock: null, out: true };
  return { move, lock: spot.locked ? "unlock" : "lock", out: false };
}

/** "First", "2nd", "3rd", "11th", "21st" / "Eerste", "2de", "8ste": a place in a break, from 1. */
export function placeWord(place: number, lang: Lang): string {
  if (lang === "nl") return place === 1 ? "Eerste" : `${place}${place === 8 || place >= 20 ? "ste" : "de"}`;
  if (place === 1) return "First";
  const tens = place % 100;
  if (tens >= 11 && tens <= 13) return `${place}th`;
  const ends = place % 10;
  return `${place}${ends === 1 ? "st" : ends === 2 ? "nd" : ends === 3 ? "rd" : "th"}`;
}

/**
 * What a spot goes by on its buttons: what its line shows first, and its place where another
 * line of the break shows the same (a client with two spots in one break).
 */
export function spotSaid(
  line: Pick<SpotLine, "client" | "title" | "place">,
  lines: readonly SpotLine[],
  lang: Lang,
): string {
  const name = line.client ?? line.title;
  const twice = lines.filter((other) => (other.client ?? other.title) === name).length > 1;
  if (!twice) return name;
  const place = placeWord(line.place, lang).toLowerCase();
  return say(lang, { en: `${name}, ${place} in the ad break`, nl: `${name}, ${place} in het reclameblok` });
}

/** Under the spots, for who may change them: what stays where it is, and what does not. */
export const placingNote = (lang: Lang): string =>
  say(lang, {
    en: "A spot that is placed, moved or locked stays where it is when the ads are planned again. A campaign's own plays are added and taken away in the campaign.",
    nl: "Een spot die geplaatst, verplaatst of vastgezet is, blijft staan als de reclame opnieuw gepland wordt. De uitzendingen van een campagne zelf voeg je toe en haal je weg in de campagne.",
  });

// ---------- A place in a break ----------

/** The value of "after everything that stands there". */
export const LAST = "last";

/**
 * The places a spot can take among the other spots of a break, which are named in the order
 * they play: before each of them, or last. `stands` is the place it has now, when it stands in
 * this break already; that choice says so.
 */
export function placeChoices(others: readonly string[], lang: Lang, stands: string | null = null): Choice[] {
  const here = (value: string): string =>
    value === stands ? say(lang, { en: " (where it stands)", nl: " (waar hij nu staat)" }) : "";
  const choices = others.map((name, index): Choice => {
    const value = String(index);
    const place = placeWord(index + 1, lang);
    return {
      value,
      label: say(lang, { en: `${place}, before ${name}${here(value)}`, nl: `${place}, voor ${name}${here(value)}` }),
    };
  });
  const last = others.at(-1);
  choices.push({
    value: LAST,
    label:
      last === undefined
        ? say(lang, { en: "The only spot of the ad break", nl: "De enige spot van het reclameblok" })
        : say(lang, { en: `Last, after ${last}${here(LAST)}`, nl: `Laatste, na ${last}${here(LAST)}` }),
  });
  return choices;
}

// ---------- A spot added by hand ----------

/** The item of the library that is to play, as the search found it. */
export interface PlacedItem {
  id: string;
  title: string;
  kind: ItemKind;
  lengthMs: number | null;
  /** Why it would not go on air as it is; null when it would. */
  problem: NotPlayable | null;
}

export const placedItemOf = (
  item: Pick<LibraryItem, "id" | "title" | "kind" | "lengthMs" | "archived" | "audio">,
): PlacedItem => ({
  id: item.id,
  title: item.title,
  kind: item.kind,
  lengthMs: item.lengthMs,
  problem: problemOf(item),
});

/** The form as it is filled in: the spot, the campaign it plays for ("" for none) and its place. */
export interface TypedPlacement {
  item: PlacedItem | null;
  campaign: string;
  place: string;
}

export const blankPlacement = (): TypedPlacement => ({ item: null, campaign: "", place: LAST });

type Book = Pick<AdsBook, "campaigns" | "advertisers">;

/**
 * The campaigns a spot may play for in a break of this day, as the API takes them: a campaign
 * that is not cancelled, has a rule at this station, runs that day and plays this spot on it.
 */
export function campaignsFor(itemId: string, day: string, stationId: string, book: Book): Choice[] {
  return book.campaigns
    .filter(
      (campaign) =>
        campaign.cancelledAt === null &&
        campaign.startsOn <= day &&
        day <= campaign.endsOn &&
        campaign.rules.some((rule) => rule.stationId === stationId) &&
        campaign.spots.some(
          (held) =>
            held.itemId === itemId &&
            (held.startsOn ?? campaign.startsOn) <= day &&
            day <= (held.endsOn ?? campaign.endsOn),
        ),
    )
    .map((campaign): Choice => {
      const client = book.advertisers.find((one) => one.id === campaign.advertiserId);
      return { value: campaign.id, label: client === undefined ? campaign.name : `${campaign.name} · ${client.name}` };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));
}

export const noCampaign = (lang: Lang): Choice => ({
  value: "",
  label: say(lang, { en: "No campaign", nl: "Geen campagne" }),
});

/** What choosing a campaign means, under the field. */
export const campaignHint = (lang: Lang): string =>
  say(lang, {
    en: "With a campaign, the play shows among that campaign's plays and in its proof of play. It comes on top of what the campaign's airing plan asks for.",
    nl: "Met een campagne staat de uitzending bij de uitzendingen van die campagne en in haar uitzendbewijs. Ze komt bovenop wat het uitzendplan van de campagne vraagt.",
  });

/** The form with another item chosen: it plays for the campaign that has it, when that is one alone. */
export function withItem(typed: TypedPlacement, item: PlacedItem, choices: readonly Choice[]): TypedPlacement {
  const [only, ...more] = choices;
  return { ...typed, item, campaign: only !== undefined && more.length === 0 ? only.value : "" };
}

/** The kinds of item that go in a break: a promo is the station advertising itself. */
const SOLD: ReadonlySet<ItemKind> = new Set<ItemKind>(["spot", "promo"]);

const kindSaid = (kind: ItemKind, lang: Lang): string =>
  kind === "other"
    ? say(lang, { en: "neither", nl: "geen van beide" })
    : say(lang, { en: `a ${kindWords(kind, lang).toLowerCase()}`, nl: `een ${kindWords(kind, lang).toLowerCase()}` });

/** What a break has left for one more spot by its time; null where its type sets no limit. */
const timeLeft = (of: Pick<AdBreak, "maxMs" | "spots">): number | null =>
  of.maxMs === null ? null : Math.max(0, of.maxMs - spotMs(of));

/** Why a spot of this length does not go in a break; null when it does, or its length is not known. */
function tooLong(
  lengthMs: number | null,
  of: Pick<AdBreak, "maxMs" | "spots">,
  which: "this" | "that",
  lang: Lang,
): string | null {
  const left = timeLeft(of);
  if (left === null || lengthMs === null || lengthMs <= left) return null;
  const takes = lengthWords(lengthMs);
  const rest = lengthWords(left);
  return which === "this"
    ? say(lang, {
        en: `This spot takes ${takes} and the ad break has ${rest} left.`,
        nl: `Deze spot duurt ${takes} en het reclameblok heeft nog ${rest}.`,
      })
    : say(lang, {
        en: `This spot takes ${takes} and that ad break has ${rest} left.`,
        nl: `Deze spot duurt ${takes} en dat reclameblok heeft nog ${rest}.`,
      });
}

/** What keeps a spot from being added to a break; null when nothing shows. */
export function placementProblem(
  typed: TypedPlacement,
  of: Pick<AdBreak, "maxMs" | "spots">,
  lang: Lang,
): string | null {
  const { item } = typed;
  if (item === null) return say(lang, { en: "Choose the spot it plays.", nl: "Kies de spot die speelt." });
  if (!SOLD.has(item.kind)) {
    const is = kindSaid(item.kind, lang);
    return say(lang, {
      en: `Only a spot or a promo of the library goes in an ad break. This is ${is}.`,
      nl: `Alleen een spot of een promo uit de bibliotheek kan in een reclameblok. Dit is ${is}.`,
    });
  }
  return tooLong(item.lengthMs, of, "this", lang);
}

/** A spot that would not go on air as it is still goes in the break: the form says what then happens. */
export function playNote(item: PlacedItem | null, lang: Lang): string | null {
  if (item === null || item.problem === null) return null;
  const why = notPlayableWords(item.problem, lang).said;
  return say(lang, {
    en: `It will not play as it is: ${why}. It keeps its place in the ad break until it can.`,
    nl: `Zo zal hij niet spelen: ${why}. Hij houdt zijn plaats in het reclameblok tot het wel kan.`,
  });
}

/** The spot as it is sent; null while none is chosen. */
export function newPlacementOf(typed: TypedPlacement, of: BreakAt): NewPlacement | null {
  if (typed.item === null) return null;
  return {
    hourStartsAt: of.hourStartsAt,
    breakTypeId: of.breakTypeId,
    ordinal: of.ordinal,
    itemId: typed.item.id,
    campaignId: typed.campaign === "" ? null : typed.campaign,
    ...(typed.place === LAST ? {} : { position: Number(typed.place) }),
  };
}

/** Beside the button that adds a spot. */
export const addSaying = (lang: Lang): string =>
  say(lang, {
    en: "A spot placed by hand stays in this ad break when the ads are planned again, and the hour is laid out around it.",
    nl: "Een spot die met de hand geplaatst is, blijft in dit reclameblok als de reclame opnieuw gepland wordt, en het uur wordt eromheen geschikt.",
  });

export const addWords = (saving: boolean, lang: Lang): string =>
  saving
    ? say(lang, { en: "Adding the spot…", nl: "De spot toevoegen…" })
    : say(lang, { en: "Add the spot", nl: "De spot toevoegen" });

// ---------- A spot moved ----------

/** The form that moves a spot: the break it goes to (`breakId`) and its place there. */
export interface TypedMove {
  to: string;
  place: string;
}

/** The place a spot has in its break, as a choice: before the spot that follows it, or last. */
const standsAt = (spot: Pick<PlacedSpot, "id">, of: Pick<AdBreak, "spots">): string => {
  const index = of.spots.findIndex((one) => one.id === spot.id);
  return index === -1 || index === of.spots.length - 1 ? LAST : String(index);
};

/** The form as it opens: the spot where it stands. */
export const typedMoveOf = (spot: Pick<PlacedSpot, "id">, of: AdBreak): TypedMove => ({
  to: breakId(of),
  place: standsAt(spot, of),
});

/** The form with another break chosen: the spot goes last there, and back to its own place in its own break. */
export const withTarget = (to: string, spot: Pick<PlacedSpot, "id">, from: AdBreak): TypedMove => ({
  to,
  place: to === breakId(from) ? standsAt(spot, from) : LAST,
});

export interface MoveTarget extends Choice {
  of: AdBreak;
}

/**
 * The breaks of the day a spot can go to, in the order they play: its own, and every other that
 * takes changes and has a place free. Each says its hour, which break it is and how full it is.
 */
export function moveTargets(
  from: AdBreak,
  view: Pick<Breaks, "breaks">,
  columns: readonly BreakColumn[],
  timeZone: string,
  lang: Lang,
): MoveTarget[] {
  const own = breakId(from);
  return view.breaks
    .filter((of) => breakId(of) === own || (isOpen(of) && hasPlace(of)))
    .map((of): MoveTarget => {
      const column = columns.find((one) => one.breakTypeId === of.breakTypeId && one.ordinal === of.ordinal);
      const held =
        of.maxSpots === null
          ? counted(of.spots.length, "spot", "spots")
          : say(lang, {
              en: `${of.spots.length} of ${of.maxSpots} spots`,
              nl: `${of.spots.length} van ${of.maxSpots} spots`,
            });
      const said = `${clockTime(new Date(of.hourStartsAt), timeZone)} · ${column?.title ?? say(lang, { en: "An ad break", nl: "Een reclameblok" })}`;
      return {
        value: breakId(of),
        label:
          breakId(of) === own
            ? say(lang, { en: `${said} · where it stands`, nl: `${said} · waar hij nu staat` })
            : `${said} · ${held}`,
        of,
      };
    });
}

/** What keeps a spot from going where the form says; null when nothing shows. */
export function moveProblem(
  typed: TypedMove,
  spot: Pick<PlacedSpot, "durationMs">,
  from: AdBreak,
  targets: readonly MoveTarget[],
  lang: Lang,
): string | null {
  const target = targets.find((one) => one.value === typed.to);
  if (target === undefined) {
    return say(lang, { en: "Choose the ad break it goes to.", nl: "Kies het reclameblok waar hij naartoe gaat." });
  }
  if (target.value === breakId(from)) return null;
  return tooLong(spot.durationMs, target.of, "that", lang);
}

/**
 * The move as it is sent: the break when it goes to another, and its place, counted among the
 * spots it will stand with. Null when the form says where the spot stands already.
 */
export function moveOf(
  typed: TypedMove,
  spot: Pick<PlacedSpot, "id">,
  from: AdBreak,
  target: AdBreak,
): PlacementChange | null {
  if (breakId(target) === breakId(from)) {
    if (typed.place === standsAt(spot, from)) return null;
    return { position: typed.place === LAST ? from.spots.length - 1 : Number(typed.place) };
  }
  return {
    hourStartsAt: target.hourStartsAt,
    breakTypeId: target.breakTypeId,
    ordinal: target.ordinal,
    ...(typed.place === LAST ? {} : { position: Number(typed.place) }),
  };
}

/**
 * What a move does besides moving, beside the button. A campaign's play that goes to another
 * hour still is the play of the hour it was planned in, so that hour gets no other in its place.
 */
export function moveSaying(
  spot: Pick<PlacedSpot, "origin" | "hourStartsAt" | "standsFor">,
  target: Pick<AdBreak, "hourStartsAt"> | null,
  timeZone: string,
  lang: Lang,
): string {
  const held = say(lang, {
    en: "It stays where you put it when the ads are planned again",
    nl: "Hij blijft waar je hem zet als de reclame opnieuw gepland wordt",
  });
  if (spot.origin !== "planner" || target === null) return `${held}.`;
  const plannedFor = spot.standsFor ?? spot.hourStartsAt;
  if (target.hourStartsAt === plannedFor) return `${held}.`;
  const at = clockTime(new Date(plannedFor), timeZone);
  return say(lang, {
    en: `${held}, and still counts as its campaign's play of ${at}: that hour gets no other in its place.`,
    nl: `${held}, en telt nog als de uitzending van ${at} van zijn campagne: dat uur krijgt er geen andere in de plaats.`,
  });
}

export const moveWords = (saving: boolean, lang: Lang): string =>
  saving ? say(lang, { en: "Moving…", nl: "Verplaatsen…" }) : say(lang, { en: "Move it", nl: "Verplaatsen" });

/** Where a break stands in the day's grid, as the address names it; null for a break the day does not show. */
export function addressOf(of: BreakAt, rows: readonly BreakRow[]): { hour: string; nr: number } | null {
  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell !== null && breakId(cell.of) === breakId(of)) return { hour: row.key, nr: cell.nr };
    }
  }
  return null;
}

// ---------- Locked, let go, taken out ----------

export const lockWords = (act: "lock" | "unlock", lang: Lang): string =>
  act === "lock" ? say(lang, { en: "Lock", nl: "Vastzetten" }) : say(lang, { en: "Unlock", nl: "Losmaken" });

/**
 * What is asked before a play is let go that a person moved to another hour: the planner then
 * puts it back. Null for a play that stands in the hour it was planned in, which only loses its
 * hold on its place: that is done without a question.
 */
export function unlockAsked(
  spot: Pick<PlacedSpot, "hourStartsAt" | "standsFor">,
  name: string,
  timeZone: string,
  lang: Lang,
): Asked | null {
  if (spot.standsFor === null || spot.standsFor === spot.hourStartsAt) return null;
  const from = clockTime(new Date(spot.standsFor), timeZone);
  return {
    question: say(lang, { en: `Unlock ${name}?`, nl: `${name} losmaken?` }),
    said: say(lang, {
      en: `This play was moved here from ${from}. Unlocked, it is the planner's again, which puts it back in the hour its campaign asks for.`,
      nl: `Deze uitzending is hierheen verplaatst van ${from}. Losgemaakt is ze weer van de planner, die ze terugzet in het uur dat de campagne vraagt.`,
    }),
    yes: say(lang, { en: "Unlock it", nl: "Losmaken" }),
    doing: say(lang, { en: "Unlocking…", nl: "Losmaken…" }),
  };
}

/** What is asked before a spot that was placed by hand is taken out. */
export const takeOutAsked = (name: string, lang: Lang): Asked => ({
  question: say(lang, { en: `Take ${name} out of this ad break?`, nl: `${name} uit dit reclameblok halen?` }),
  said: say(lang, {
    en: "It was placed by hand, so nothing puts it back. The ad break gets shorter and its hour is laid out again.",
    nl: "Hij is met de hand geplaatst, dus niets zet hem terug. Het reclameblok wordt korter en het uur wordt opnieuw geschikt.",
  }),
  yes: say(lang, { en: "Take it out", nl: "Eruit halen" }),
  doing: say(lang, { en: "Taking it out…", nl: "Eruit halen…" }),
});
