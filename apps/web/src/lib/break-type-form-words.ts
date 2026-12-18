import type { ItemKind, LibraryItem, NotPlayable } from "../api/library.ts";
import type { BreakType, BreakTypeBody } from "../api/programme.ts";
import { MAX_NAME, type Asked } from "./clock-form-words.ts";
import { problemOf } from "./item-picker-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { say, type Lang } from "./language.ts";
import { counted, notPlayableWords } from "./words.ts";

/**
 * The words and rules of the form that makes and changes a break type: a kind of ad break the
 * station names, with what a break of it may hold. Nothing here reads or sends anything.
 */

const HOUR_MS = 3_600_000;

/** The tune a break opens or closes with, as the form holds it: what the picker shows of the item. */
export interface TypedTune {
  itemId: string;
  title: string;
  artists: readonly string[];
  /** None for a tune the page only knows by its title. */
  kind: ItemKind | null;
  lengthMs: number | null;
  /** Why it cannot go on air as it is; null when it can. */
  problem: NotPlayable | null;
}

/** A break type as it is typed: every number and length is text until it is sent. */
export interface TypedBreakType {
  name: string;
  /** What its spots usually take together: "2:00". */
  usual: string;
  /** The most spots a break holds; empty for no limit. */
  mostSpots: string;
  /** The longest its spots may take together; empty for no limit. */
  mostTime: string;
  opens: TypedTune | null;
  closes: TypedTune | null;
  /** The places in a break a campaign's airing plan may ask for. */
  positions: readonly string[];
}

/** The places an airing plan may ask for, in the order of a break. */
const POSITIONS = [
  { id: "first", name: { en: "First", nl: "Eerste" } },
  { id: "second", name: { en: "Second", nl: "Tweede" } },
  { id: "last", name: { en: "Last", nl: "Laatste" } },
] as const;

export const positionChoices = (lang: Lang): { id: string; name: string }[] =>
  POSITIONS.map((choice) => ({ id: choice.id, name: say(lang, choice.name) }));

const ORDER: readonly string[] = POSITIONS.map((choice) => choice.id);

/** The places in the order of a break; one this page does not know yet comes after them. */
const inOrder = (positions: readonly string[]): string[] =>
  [...new Set(positions)].toSorted((a, b) => {
    const [at, bt] = [ORDER.indexOf(a), ORDER.indexOf(b)];
    return (at === -1 ? ORDER.length : at) - (bt === -1 ? ORDER.length : bt) || a.localeCompare(b, "en");
  });

export const blankBreakType = (): TypedBreakType => ({
  name: "",
  usual: "",
  mostSpots: "",
  mostTime: "",
  opens: null,
  closes: null,
  positions: [...ORDER],
});

const typedTune = (tune: BreakType["opensWith"]): TypedTune | null =>
  tune === null
    ? null
    : {
        itemId: tune.itemId,
        title: tune.title,
        artists: [],
        kind: null,
        lengthMs: tune.lengthMs,
        problem: tune.problem,
      };

/** The form as it opens on a break type. */
export const typedBreakTypeOf = (type: BreakType): TypedBreakType => ({
  name: type.name,
  usual: lengthWords(type.expectedMs),
  mostSpots: type.maxSpots === null ? "" : String(type.maxSpots),
  mostTime: type.maxMs === null ? "" : lengthWords(type.maxMs),
  opens: typedTune(type.opensWith),
  closes: typedTune(type.closesWith),
  positions: inOrder(type.positions),
});

/** An item of the library as the tune it becomes. */
export const tuneOf = (
  item: Pick<LibraryItem, "id" | "title" | "kind" | "artists" | "lengthMs" | "archived" | "audio">,
): TypedTune => ({
  itemId: item.id,
  title: item.title,
  artists: item.artists.map((artist) => artist.name),
  kind: item.kind,
  lengthMs: item.lengthMs,
  problem: problemOf(item),
});

/** Said under a tune that cannot go on air as it is: the break plays, the tune does not. */
export const tuneNote = (tune: TypedTune | null, lang: Lang = "en"): string | null => {
  if (tune === null || tune.problem === null) return null;
  const why = notPlayableWords(tune.problem, lang).said;
  return say(lang, {
    en: `It will not play as it is: ${why}. An ad break then plays without it.`,
    nl: `Zo speelt hij niet: ${why}. Een reclameblok speelt dan zonder.`,
  });
};

/** The form with a place ticked or not. */
export const withPosition = (typed: TypedBreakType, position: string, on: boolean): TypedBreakType => ({
  ...typed,
  positions: inOrder(on ? [...typed.positions, position] : typed.positions.filter((one) => one !== position)),
});

/**
 * A length as it is typed: minutes and seconds ("2:30"), or minutes alone ("3"), up to an hour.
 * Null for anything else.
 */
export function spanOf(text: string): number | null {
  const found = /^(\d{1,2})(?::(\d{2}))?$/.exec(text.trim());
  if (found === null) return null;
  const seconds = Number(found[2] ?? 0);
  if (seconds > 59) return null;
  const ms = (Number(found[1]) * 60 + seconds) * 1000;
  return ms <= HOUR_MS ? ms : null;
}

/** A length that still reads as the page showed it keeps its milliseconds; any other is what was typed. */
export const spanKept = (text: string, was: number | null | undefined): number | null =>
  was !== null && was !== undefined && text.trim() === lengthWords(was) ? was : spanOf(text);

/** The most spots as it is typed: a whole number from 1 to 100; null for anything else. */
function spotsOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const count = Number(trimmed);
  return count >= 1 && count <= 100 ? count : null;
}

export interface BreakTypeProblems {
  name?: string;
  usual?: string;
  mostSpots?: string;
  mostTime?: string;
}

/** What keeps a break type from being saved. A name another type has is the API's to refuse. */
export function breakTypeProblems(typed: TypedBreakType, lang: Lang): BreakTypeProblems {
  const name = typed.name.trim();
  const mostTime = typed.mostTime.trim() === "" ? undefined : spanOf(typed.mostTime);
  return {
    ...(name === ""
      ? { name: say(lang, { en: "Give the break type a name.", nl: "Geef het bloktype een naam." }) }
      : name.length > MAX_NAME
        ? {
            name: say(lang, {
              en: `A name has at most ${MAX_NAME} signs.`,
              nl: `Een naam heeft hoogstens ${MAX_NAME} tekens.`,
            }),
          }
        : {}),
    ...(spanOf(typed.usual) === null
      ? {
          usual: say(lang, {
            en: "Give a length as minutes and seconds, such as 2:00, or minutes alone. At most an hour.",
            nl: "Geef een duur in minuten en seconden, zoals 2:00, of alleen minuten. Hoogstens een uur.",
          }),
        }
      : {}),
    ...(typed.mostSpots.trim() !== "" && spotsOf(typed.mostSpots) === null
      ? {
          mostSpots: say(lang, {
            en: "Give a whole number from 1 to 100, or leave it empty for no limit.",
            nl: "Geef een geheel getal van 1 tot 100, of laat het leeg voor geen grens.",
          }),
        }
      : {}),
    ...(mostTime === null || mostTime === 0
      ? {
          mostTime: say(lang, {
            en: "Give a length such as 3:00, or leave it empty for no limit. At most an hour.",
            nl: "Geef een duur zoals 3:00, of laat het leeg voor geen grens. Hoogstens een uur.",
          }),
        }
      : {}),
  };
}

export const hasBreakTypeProblems = (problems: BreakTypeProblems): boolean =>
  problems.name !== undefined ||
  problems.usual !== undefined ||
  problems.mostSpots !== undefined ||
  problems.mostTime !== undefined;

/**
 * Said under the lengths when a break usually holds more than it may: nothing forbids it, but
 * the hours are then planned with a break that the campaigns cannot fill that far.
 */
export function limitNote(typed: TypedBreakType, lang: Lang): string | null {
  const usual = spanOf(typed.usual);
  const most = typed.mostTime.trim() === "" ? null : spanOf(typed.mostTime);
  if (usual === null || most === null || most === 0 || usual <= most) return null;
  return say(lang, {
    en: `Its spots usually take ${lengthWords(usual)}, which is more than the ${lengthWords(most)} they may: an hour is planned with an ad break that cannot be filled that far.`,
    nl: `De spots duren gewoonlijk ${lengthWords(usual)}, meer dan de ${lengthWords(most)} die mag: een uur wordt gepland met een reclameblok dat niet zo ver gevuld kan worden.`,
  });
}

/** What the form says, read: null while something of it is missing or cannot be read. */
function readOf(typed: TypedBreakType, was?: BreakType): BreakTypeBody | null {
  if (hasBreakTypeProblems(breakTypeProblems(typed, "en"))) return null;
  const expectedMs = spanKept(typed.usual, was?.expectedMs);
  if (expectedMs === null) return null;
  return {
    name: typed.name.trim(),
    expectedMs,
    maxSpots: typed.mostSpots.trim() === "" ? null : spotsOf(typed.mostSpots),
    maxMs: typed.mostTime.trim() === "" ? null : spanKept(typed.mostTime, was?.maxMs),
    openItemId: typed.opens?.itemId ?? null,
    closeItemId: typed.closes?.itemId ?? null,
    positions: inOrder(typed.positions),
  };
}

/** A new break type as it is sent; null while the form cannot be sent. */
export const newBreakTypeOf = (typed: TypedBreakType): BreakTypeBody | null => readOf(typed);

export type BreakTypeChange = Partial<BreakTypeBody>;

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((one) => b.includes(one));

/**
 * What a change sends: only what differs from the break type. Null when nothing differs, and
 * while the form cannot be read.
 */
export function breakTypeChange(was: BreakType, typed: TypedBreakType): BreakTypeChange | null {
  const said = readOf(typed, was);
  if (said === null) return null;
  const change: BreakTypeChange = {
    ...(said.name !== was.name ? { name: said.name } : {}),
    ...(said.expectedMs !== was.expectedMs ? { expectedMs: said.expectedMs } : {}),
    ...(said.maxSpots !== was.maxSpots ? { maxSpots: said.maxSpots } : {}),
    ...(said.maxMs !== was.maxMs ? { maxMs: said.maxMs } : {}),
    ...(said.openItemId !== (was.opensWith?.itemId ?? null) ? { openItemId: said.openItemId } : {}),
    ...(said.closeItemId !== (was.closesWith?.itemId ?? null) ? { closeItemId: said.closeItemId } : {}),
    ...(sameSet(said.positions, was.positions) ? {} : { positions: said.positions }),
  };
  return Object.keys(change).length === 0 ? null : change;
}

/** The button that saves: what it says, and what it says while it is being done. */
export const typeSaveWords = (was: BreakType | undefined, saving: boolean, lang: Lang): string =>
  was === undefined
    ? saving
      ? say(lang, { en: "Making the break type…", nl: "Bloktype maken…" })
      : say(lang, { en: "Make the break type", nl: "Bloktype maken" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

/** What saving a break type does to the ad breaks, said beside the button. */
export const breakTypeSaving = (lang: Lang): string =>
  say(lang, {
    en: "Saving plans the campaigns again from today on, so the ad breaks to come follow what stands here. Hours that have started stay as they are.",
    nl: "Bewaren plant de campagnes opnieuw in vanaf vandaag, zodat de komende reclameblokken volgen wat hier staat. Uren die begonnen zijn, blijven zoals ze zijn.",
  });

/**
 * What is asked before a break type is archived or brought back. `aWeek` is how many breaks
 * of it the normal week has.
 */
export function awayTypeWords(
  type: Pick<BreakType, "name" | "archived" | "adSourceId">,
  aWeek: number,
  lang: Lang,
): Asked {
  if (type.archived) {
    return {
      question: say(lang, { en: `Bring "${type.name}" back?`, nl: `"${type.name}" terugzetten?` }),
      said:
        type.adSourceId === null
          ? say(lang, {
              en: "Campaigns are planned into its ad breaks again, from today on.",
              nl: "Campagnes worden weer in de reclameblokken ingepland, vanaf vandaag.",
            })
          : say(lang, {
              en: "It stands among the station's break types again, for a clock to name.",
              nl: "Het staat weer tussen de bloktypes van de zender, voor een klok om te gebruiken.",
            }),
      yes: say(lang, { en: "Bring it back", nl: "Terugzetten" }),
      doing: say(lang, { en: "Bringing it back…", nl: "Terugzetten…" }),
    };
  }
  const said =
    type.adSourceId !== null
      ? say(lang, {
          en: "Another planner fills its ad breaks and goes on doing so. A clock that does not have it is no longer offered it.",
          nl: "Een andere planner vult de reclameblokken en blijft dat doen. Een klok die het niet heeft, krijgt het niet meer aangeboden.",
        })
      : aWeek > 0
        ? say(lang, {
            en: `The week has ${counted(aWeek, "ad break", "ad breaks")} of it. They stay in their clocks, but no campaign is planned into them while it is archived: they play nothing.`,
            nl: `De week heeft er ${counted(aWeek, "reclameblok", "reclameblokken")} van. Die blijven in hun klokken, maar zolang het gearchiveerd is, wordt er geen campagne in ingepland: ze spelen niets.`,
          })
        : say(lang, {
            en: "No clock of the week has an ad break of it. No campaign is planned into it while it is archived.",
            nl: "Geen klok van de week heeft er een reclameblok van. Zolang het gearchiveerd is, wordt er geen campagne in ingepland.",
          });
  return {
    question: say(lang, { en: `Archive "${type.name}"?`, nl: `"${type.name}" archiveren?` }),
    said,
    yes: say(lang, { en: "Archive it", nl: "Archiveren" }),
    doing: say(lang, { en: "Archiving it…", nl: "Archiveren…" }),
  };
}
