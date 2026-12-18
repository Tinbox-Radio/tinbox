import type { AdSource, AdSourceBody, SourceBreak, SourceDay, SourceProblem } from "../api/ad-sources.ts";
import type { Programme } from "../api/programme.ts";
import type { Asked } from "./box-words.ts";
import { listed, say, type Lang } from "./language.ts";
import { dayFrom, dayWords } from "./schedule-words.ts";
import { counted } from "./words.ts";

/**
 * The words and rules of a station's ad sources: which of the station's breaks a source's own
 * break names stand for, which days its file came in, what a file held that will not play, and
 * the form that sets a source up. Nothing here reads or sends anything.
 */

/** How many days the page shows: today and the six after it, as a box holds them. */
export const SOURCE_DAYS = 7;

/** The largest file the API takes for a day (1 MiB). */
export const MAX_SOURCE_FILE_BYTES = 1024 * 1024;

const FORMATS: Record<AdSource["format"], { en: string; nl: string }> = {
  onair_spots: { en: "OnAir Spots: a text file for each day", nl: "OnAir Spots: een tekstbestand per dag" },
};

export const formatWords = (format: AdSource["format"], lang: Lang): string => say(lang, FORMATS[format]);

type Types = Programme["breakTypes"];

const NTH: Readonly<Record<Lang, readonly string[]>> = {
  en: ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"],
  nl: ["eerste", "tweede", "derde", "vierde", "vijfde", "zesde", "zevende", "achtste", "negende", "tiende"],
};

/** Which break of a type in the hour: "the first of the hour", "break 12 of the hour". */
export const nthWords = (ordinal: number, lang: Lang): string => {
  const nth = NTH[lang][ordinal];
  if (nth === undefined) {
    return say(lang, { en: `break ${ordinal + 1} of the hour`, nl: `reclameblok ${ordinal + 1} van het uur` });
  }
  return say(lang, { en: `the ${nth} of the hour`, nl: `het ${nth} van het uur` });
};

/** One of the station's breaks, by its type and which of the hour it is: "Ad break, the second of the hour". */
export function breakWords(target: Pick<SourceBreak, "breakTypeId" | "ordinal">, types: Types, lang: Lang): string {
  const name =
    types[target.breakTypeId]?.name ??
    say(lang, { en: "A break type that is gone", nl: "Een bloktype dat er niet meer is" });
  return `${name}, ${nthWords(target.ordinal, lang)}`;
}

/** A moment of a day's file, as the station's clock has it: "08:03". */
export const atWords = (at: { hour: number; minute: number }): string =>
  `${String(at.hour).padStart(2, "0")}:${String(at.minute).padStart(2, "0")}`;

const spotsWords = (spots: number): string => counted(spots, "spot", "spots");
/** "its spot does not", "its 3 spots do not": a sentence about a break's spots with its verb. */
const itsSpots = (spots: number, one: string, more: string): string =>
  spots === 1 ? `its spot ${one}` : `its ${spots} spots ${more}`;
const zijnSpots = (spots: number, one: string, more: string): string =>
  spots === 1 ? `zijn spot ${one}` : `zijn ${spots} spots ${more}`;

/** A source's break names in the order of the hour, each with the station's break it stands for. */
export function mappingRows(
  source: Pick<AdSource, "breaks">,
  types: Types,
  lang: Lang,
): { key: string; stands: string }[] {
  return source.breaks
    .toSorted((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))
    .map((entry) => ({ key: entry.key, stands: breakWords(entry, types, lang) }));
}

/** The break types a source fills, by name; none while it names no break. */
export function filledTypes(source: Pick<AdSource, "id">, types: Types): string[] {
  return Object.entries(types)
    .filter(([, type]) => type.adSourceId === source.id)
    .map(([, type]) => type.name)
    .toSorted((a, b) => a.localeCompare(b, "en"));
}

/** What a file held that will not play as it stands, in a sentence. */
export function problemWords(problem: SourceProblem, types: Types, lang: Lang): string {
  switch (problem.kind) {
    case "bad_line":
      return say(lang, {
        en: `Line ${problem.line} is not laid out as the planner's lines are: “${problem.text}”.`,
        nl: `Regel ${problem.line} is niet opgemaakt zoals de regels van de planner: “${problem.text}”.`,
      });
    case "other_day": {
      const day = dayWords(problem.day, lang);
      return say(lang, {
        en: `Line ${problem.line} is for ${day}, not for the day of the file.`,
        nl: `Regel ${problem.line} is voor ${day}, niet voor de dag van het bestand.`,
      });
    }
    case "unmapped_break":
      return say(lang, {
        en: `${atWords(problem)}: the source's break “${problem.key}” stands for none of the station's ad breaks, so ${itsSpots(problem.spots, "does not play", "do not play")}. Add the name to the source.`,
        nl: `${atWords(problem)}: het reclameblok “${problem.key}” van de bron staat voor geen enkel reclameblok van de zender, dus ${zijnSpots(problem.spots, "speelt niet", "spelen niet")}. Voeg de naam toe aan de bron.`,
      });
    case "no_break_in_clock": {
      const target = breakWords(problem, types, lang);
      return say(lang, {
        en: `${atWords(problem)}: the clock of that hour has no ${target}, so ${itsSpots(problem.spots, "has nowhere to play", "have nowhere to play")}.`,
        nl: `${atWords(problem)}: de klok van dat uur heeft geen ${target}, dus ${zijnSpots(problem.spots, "kan nergens spelen", "kunnen nergens spelen")}.`,
      });
    }
    case "break_twice": {
      const target = breakWords(problem, types, lang);
      return say(lang, {
        en: `${atWords(problem)}: a second break of the file lands on ${target}; ${itsSpots(problem.spots, "is left out", "are left out")}.`,
        nl: `${atWords(problem)}: een tweede reclameblok van het bestand valt op ${target}; ${zijnSpots(problem.spots, "valt weg", "vallen weg")}.`,
      });
    }
    case "unknown_spot": {
      const has = problem.advertiser !== undefined && problem.advertiser !== "";
      return say(lang, {
        en: `${atWords(problem)}: no spot of the library has the code ${problem.code} (“${problem.title}”${has ? `, for ${problem.advertiser}` : ""}). Give the spot that code in the library and upload the file again.`,
        nl: `${atWords(problem)}: geen spot in de bibliotheek heeft de code ${problem.code} (“${problem.title}”${has ? `, voor ${problem.advertiser}` : ""}). Geef de spot die code in de bibliotheek en upload het bestand opnieuw.`,
      });
    }
    case "over_limit": {
      const name = types[problem.breakTypeId]?.name ?? say(lang, { en: "the ad break", nl: "het reclameblok" });
      const held =
        problem.limit === "spots"
          ? say(lang, {
              en: `${problem.planned} spots where ${problem.allowed} may stand`,
              nl: `${problem.planned} spots waar er ${problem.allowed} mogen staan`,
            })
          : say(lang, {
              en: `${secondsWords(problem.planned)} where ${secondsWords(problem.allowed)} may`,
              nl: `${secondsWords(problem.planned)} waar ${secondsWords(problem.allowed)} mag`,
            });
      return say(lang, {
        en: `${atWords(problem)}: ${name} holds ${held}. They play all the same: they were sold.`,
        nl: `${atWords(problem)}: ${name} bevat ${held}. Ze spelen toch: ze zijn verkocht.`,
      });
    }
    case "other":
      break;
  }
  return say(lang, {
    en: "Something in the file this page has no words for; the rest plays as it stands.",
    nl: "Iets in het bestand waarvoor deze pagina geen woorden heeft; de rest speelt zoals het staat.",
  });
}

function secondsWords(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A day of the source on the page: its file if it came, else that it is waited for. */
export interface DayRow {
  day: string;
  said: string;
  came: SourceDay | null;
}

/** Today and the days after it that the page shows, each with its file if it came. */
export function dayRows(today: string, days: readonly SourceDay[], lang: Lang): DayRow[] {
  return Array.from({ length: SOURCE_DAYS }, (_, nth) => {
    const day = dayFrom(today, nth);
    return { day, said: dayWords(day, lang), came: days.find((one) => one.day === day) ?? null };
  });
}

/** How a day stands, in a word: waited for, in, or in with something to look at. */
export function dayStanding(row: DayRow, lang: Lang): { word: string; tone: "neutral" | "ok" | "warning" } {
  if (row.came === null) return { word: say(lang, { en: "Waited for", nl: "Verwacht" }), tone: "neutral" };
  if (row.came.problems.length > 0) {
    const n = row.came.problems.length;
    return {
      word: say(lang, {
        en: n === 1 ? "In, 1 thing to look at" : `In, ${n} things to look at`,
        nl: n === 1 ? "Binnen, 1 punt om na te kijken" : `Binnen, ${n} punten om na te kijken`,
      }),
      tone: "warning",
    };
  }
  return { word: say(lang, { en: "In", nl: "Binnen" }), tone: "ok" };
}

/** What a day's file held: "4 ad breaks, 6 spots", or a day without ads. */
export function heldWords(day: Pick<SourceDay, "breaks" | "spots">, lang: Lang): string {
  if (day.spots === 0) return say(lang, { en: "No ads that day", nl: "Geen reclame die dag" });
  return say(lang, {
    en: `${counted(day.breaks, "ad break", "ad breaks")}, ${spotsWords(day.spots)}`,
    nl: `${counted(day.breaks, "reclameblok", "reclameblokken")}, ${spotsWords(day.spots)}`,
  });
}

/** The first day shown that is still waited for, to send a file in for; today when every day is in. */
export const nextWaited = (rows: readonly DayRow[], today: string): string =>
  rows.find((row) => row.came === null)?.day ?? today;

/** What a file that went in did. */
export function receivedWords(
  received: Pick<SourceDay, "day" | "breaks" | "spots"> & { hoursChanged: number },
  lang: Lang,
): string {
  const n = received.hoursChanged;
  const hours =
    n === 0
      ? say(lang, {
          en: "No hour changed: the file says what stood there already.",
          nl: "Geen uur veranderde: het bestand zegt wat er al stond.",
        })
      : say(lang, {
          en: n === 1 ? "1 hour to come changed." : `${n} hours to come changed.`,
          nl: n === 1 ? "1 komend uur veranderde." : `${n} komende uren veranderden.`,
        });
  const day = dayWords(received.day, lang);
  const held = heldWords(received, lang).toLowerCase();
  return say(lang, {
    en: `The file for ${day} is in: ${held}. ${hours}`,
    nl: `Het bestand voor ${day} is binnen: ${held}. ${hours}`,
  });
}

/** What keeps a file from being uploaded. */
export function sourceFileProblem(file: { size: number } | null, lang: Lang): string | null {
  if (file === null)
    return say(lang, { en: "Choose the day's file to upload.", nl: "Kies het bestand van de dag om te uploaden." });
  return file.size > MAX_SOURCE_FILE_BYTES
    ? say(lang, {
        en: "The file is larger than a day's file can be (1 MB).",
        nl: "Het bestand is groter dan een dagbestand mag zijn (1 MB).",
      })
    : null;
}

// ---------- The form that sets a source up ----------

/** A source's break name as it is typed: which break of the hour is text until it is sent. */
export interface TypedBreak {
  /** Holds the row in place while it is typed in; not sent. */
  row: number;
  key: string;
  breakTypeId: string;
  nth: string;
}

export interface TypedSource {
  name: string;
  format: AdSource["format"];
  breaks: TypedBreak[];
}

export const blankSource = (): TypedSource => ({ name: "", format: "onair_spots", breaks: [] });

export const typedSourceOf = (source: AdSource): TypedSource => ({
  name: source.name,
  format: source.format,
  breaks: source.breaks
    .toSorted((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))
    .map((entry, row) => ({ row, key: entry.key, breakTypeId: entry.breakTypeId, nth: String(entry.ordinal + 1) })),
});

/** One row more, for the type given (the first a source may fill), first of the hour. */
export function withBreak(typed: TypedSource, breakTypeId: string): TypedSource {
  const row = Math.max(-1, ...typed.breaks.map((entry) => entry.row)) + 1;
  return { ...typed, breaks: [...typed.breaks, { row, key: "", breakTypeId, nth: "1" }] };
}

/** The break types a source may fill: those Tinbox plans or this source fills, not archived, unless the form has one. */
export function typeChoices(
  types: Types,
  sourceId: string | null,
  typed: Pick<TypedSource, "breaks">,
  lang: Lang,
): { id: string; name: string; note: string | null }[] {
  const named = new Set(typed.breaks.map((entry) => entry.breakTypeId));
  return Object.entries(types)
    .filter(
      ([id, type]) => named.has(id) || (!type.archived && (type.adSourceId === null || type.adSourceId === sourceId)),
    )
    .map(([id, type]) => ({
      id,
      name: type.name,
      note:
        type.adSourceId !== null && type.adSourceId !== sourceId
          ? say(lang, { en: "filled by another source", nl: "gevuld door een andere bron" })
          : type.archived
            ? say(lang, { en: "archived", nl: "gearchiveerd" })
            : null,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
}

const nthOf = (text: string): number | null => {
  const trimmed = text.trim();
  if (!/^\d{1,2}$/u.test(trimmed)) return null;
  const nth = Number(trimmed);
  return nth >= 1 && nth <= 60 ? nth : null;
};

export interface SourceProblems {
  name?: string;
  /** By the row they are about. */
  breaks: Record<number, { key?: string; nth?: string; row?: string }>;
}

/** What keeps the source from being saved, said at the field it is about. */
export function sourceProblems(typed: TypedSource, lang: Lang = "en"): SourceProblems {
  const breaks: SourceProblems["breaks"] = {};
  const keys = new Map<string, number>();
  const targets = new Map<string, number>();
  for (const entry of typed.breaks) {
    const said: { key?: string; nth?: string; row?: string } = {};
    const key = entry.key.trim();
    if (key === "") {
      said.key = say(lang, {
        en: "Give the name the source's file gives this break, such as 03 for a break at minute 3.",
        nl: "Geef de naam die het bestand van de bron dit reclameblok geeft, zoals 03 voor een reclameblok op minuut 3.",
      });
    } else if (key.length > 60) said.key = say(lang, { en: "60 letters at most.", nl: "Hoogstens 60 tekens." });
    else if (keys.has(key))
      said.key = say(lang, { en: "This name is listed twice.", nl: "Deze naam staat er twee keer." });
    const nth = nthOf(entry.nth);
    if (nth === null)
      said.nth = say(lang, { en: "Give a whole number from 1 to 60.", nl: "Geef een geheel getal van 1 tot 60." });
    else {
      const target = `${entry.breakTypeId}:${nth}`;
      if (targets.has(target)) {
        said.row = say(lang, {
          en: "Two names stand for the same ad break.",
          nl: "Twee namen staan voor hetzelfde reclameblok.",
        });
      }
      targets.set(target, entry.row);
    }
    if (key !== "") keys.set(key, entry.row);
    if (Object.keys(said).length > 0) breaks[entry.row] = said;
  }
  const name = typed.name.trim();
  return {
    ...(name === ""
      ? {
          name: say(lang, {
            en: "Give the source a name, such as the planner's.",
            nl: "Geef de bron een naam, zoals die van de planner.",
          }),
        }
      : {}),
    ...(name.length > 200 ? { name: say(lang, { en: "200 letters at most.", nl: "Hoogstens 200 tekens." }) } : {}),
    breaks,
  };
}

export const hasSourceProblems = (problems: SourceProblems): boolean =>
  problems.name !== undefined || Object.keys(problems.breaks).length > 0;

/** The source as the API takes it; null while something cannot be read. */
export function sourceBodyOf(typed: TypedSource): AdSourceBody | null {
  if (hasSourceProblems(sourceProblems(typed))) return null;
  return {
    name: typed.name.trim(),
    format: typed.format,
    breaks: typed.breaks.map((entry) => ({
      key: entry.key.trim(),
      breakTypeId: entry.breakTypeId,
      ordinal: (nthOf(entry.nth) ?? 1) - 1,
    })),
  };
}

const mappingKey = (breaks: readonly SourceBreak[]): string =>
  breaks
    .map((entry) => `${entry.key}\u0000${entry.breakTypeId}\u0000${entry.ordinal}`)
    .toSorted()
    .join("\u0001");

/** Whether the form says something else than the source; what cannot be read is something else. */
export function isSourceChanged(source: AdSource, typed: TypedSource): boolean {
  const body = sourceBodyOf(typed);
  return (
    body === null ||
    body.name !== source.name ||
    body.format !== source.format ||
    mappingKey(body.breaks) !== mappingKey(source.breaks)
  );
}

/** Whether saving changes which breaks the source fills: then the days to come wait for its files again. */
export function changesBreaks(source: AdSource | null, typed: TypedSource): boolean {
  const body = sourceBodyOf(typed);
  if (body === null) return false;
  return mappingKey(body.breaks) !== mappingKey(source?.breaks ?? []);
}

/** What saving does, said beside the button. */
export const sourceSaving = (lang: Lang): string =>
  say(lang, {
    en: "Other break names forget what the source placed in the hours to come: those ad breaks wait for its files again, and break types it lets go of go back to Tinbox's planner.",
    nl: "Andere bloknamen vergeten wat de bron in de komende uren plaatste: die reclameblokken wachten weer op haar bestanden, en bloktypes die ze loslaat, gaan terug naar de Tinbox-planner.",
  });

/** What is asked before a source is removed. */
export const removeWords = (source: Pick<AdSource, "name">, filled: readonly string[], lang: Lang): Asked => {
  const types = listed(lang, filled);
  const one = filled.length === 1;
  return {
    question: say(lang, { en: `Remove ${source.name}?`, nl: `${source.name} verwijderen?` }),
    said:
      filled.length === 0
        ? say(lang, {
            en: "It fills no break type. A source whose spots have been on air stays, for the reports.",
            nl: "Ze vult geen bloktype. Een bron waarvan spots op antenne zijn geweest, blijft, voor de rapporten.",
          })
        : say(lang, {
            en: `${types} ${one ? "goes" : "go"} back to Tinbox's planner, which plans the campaigns into ${one ? "it" : "them"} from now on. A source whose spots have been on air stays, for the reports.`,
            nl: `${types} ${one ? "gaat" : "gaan"} terug naar de Tinbox-planner, die er vanaf nu de campagnes in plant. Een bron waarvan spots op antenne zijn geweest, blijft, voor de rapporten.`,
          }),
    yes: say(lang, { en: "Remove it", nl: "Verwijderen" }),
    doing: say(lang, { en: "Removing…", nl: "Verwijderen…" }),
  };
};
