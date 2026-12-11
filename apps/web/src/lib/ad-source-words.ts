import type { AdSource, AdSourceBody, SourceBreak, SourceDay, SourceProblem } from "../api/ad-sources.ts";
import type { Programme } from "../api/programme.ts";
import type { Asked } from "./box-words.ts";
import { dayFrom, dayWords } from "./schedule-words.ts";

/**
 * The words and rules of a station's ad sources: which of the station's breaks a source's own
 * break names stand for, which days its file came in, what a file held that will not play, and
 * the form that sets a source up. Nothing here reads or sends anything.
 */

/** How many days the page shows: today and the six after it, as a box holds them. */
export const SOURCE_DAYS = 7;

/** The largest file the API takes for a day (1 MiB). */
export const MAX_SOURCE_FILE_BYTES = 1024 * 1024;

export const FORMAT_WORDS: Record<AdSource["format"], string> = {
  onair_spots: "OnAir Spots: a text file for each day",
};

type Types = Programme["breakTypes"];

const NTH = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

/** Which break of a type in the hour: "the first of the hour", "break 12 of the hour". */
export const nthWords = (ordinal: number): string => {
  const nth = NTH[ordinal];
  return nth === undefined ? `break ${ordinal + 1} of the hour` : `the ${nth} of the hour`;
};

/** One of the station's breaks, by its type and which of the hour it is: "Ad break, the second of the hour". */
export function breakWords(target: Pick<SourceBreak, "breakTypeId" | "ordinal">, types: Types): string {
  const name = types[target.breakTypeId]?.name ?? "A break type that is gone";
  return `${name}, ${nthWords(target.ordinal)}`;
}

/** A moment of a day's file, as the station's clock has it: "08:03". */
export const atWords = (at: { hour: number; minute: number }): string =>
  `${String(at.hour).padStart(2, "0")}:${String(at.minute).padStart(2, "0")}`;

const spotsWords = (spots: number): string => (spots === 1 ? "1 spot" : `${spots} spots`);
/** "its spot does not", "its 3 spots do not": a sentence about a break's spots with its verb. */
const itsSpots = (spots: number, one: string, more: string): string =>
  spots === 1 ? `its spot ${one}` : `its ${spots} spots ${more}`;

/** A source's break names in the order of the hour, each with the station's break it stands for. */
export function mappingRows(source: Pick<AdSource, "breaks">, types: Types): { key: string; stands: string }[] {
  return source.breaks
    .toSorted((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))
    .map((entry) => ({ key: entry.key, stands: breakWords(entry, types) }));
}

/** The break types a source fills, by name; none while it names no break. */
export function filledTypes(source: Pick<AdSource, "id">, types: Types): string[] {
  return Object.entries(types)
    .filter(([, type]) => type.adSourceId === source.id)
    .map(([, type]) => type.name)
    .toSorted((a, b) => a.localeCompare(b, "en"));
}

/** What a file held that will not play as it stands, in a sentence. */
export function problemWords(problem: SourceProblem, types: Types): string {
  switch (problem.kind) {
    case "bad_line":
      return `Line ${problem.line} is not laid out as the planner's lines are: “${problem.text}”.`;
    case "other_day":
      return `Line ${problem.line} is for ${dayWords(problem.day)}, not for the day of the file.`;
    case "unmapped_break":
      return `${atWords(problem)}: the source's break “${problem.key}” stands for none of the station's breaks, so ${itsSpots(problem.spots, "does not play", "do not play")}. Add the name to the source.`;
    case "no_break_in_clock":
      return `${atWords(problem)}: the clock of that hour has no ${breakWords(problem, types)}, so ${itsSpots(problem.spots, "has nowhere to play", "have nowhere to play")}.`;
    case "break_twice":
      return `${atWords(problem)}: a second break of the file lands on ${breakWords(problem, types)}; ${itsSpots(problem.spots, "is left out", "are left out")}.`;
    case "unknown_spot": {
      const whose = problem.advertiser === undefined || problem.advertiser === "" ? "" : `, for ${problem.advertiser}`;
      return `${atWords(problem)}: no spot of the library has the code ${problem.code} (“${problem.title}”${whose}). Give the spot that code in the library and send the file again.`;
    }
    case "over_limit": {
      const name = types[problem.breakTypeId]?.name ?? "the break";
      const held =
        problem.limit === "spots"
          ? `${problem.planned} spots where ${problem.allowed} may stand`
          : `${secondsWords(problem.planned)} where ${secondsWords(problem.allowed)} may`;
      return `${atWords(problem)}: ${name} holds ${held}. They play all the same: they were sold.`;
    }
    case "other":
      break;
  }
  return "Something in the file this page has no words for; the rest plays as it stands.";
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
export function dayRows(today: string, days: readonly SourceDay[]): DayRow[] {
  return Array.from({ length: SOURCE_DAYS }, (_, nth) => {
    const day = dayFrom(today, nth);
    return { day, said: dayWords(day), came: days.find((one) => one.day === day) ?? null };
  });
}

/** How a day stands, in a word: waited for, in, or in with something to look at. */
export function dayStanding(row: DayRow): { word: string; tone: "neutral" | "ok" | "warning" } {
  if (row.came === null) return { word: "Waited for", tone: "neutral" };
  if (row.came.problems.length > 0) {
    const n = row.came.problems.length;
    return { word: n === 1 ? "In, 1 thing to look at" : `In, ${n} things to look at`, tone: "warning" };
  }
  return { word: "In", tone: "ok" };
}

/** What a day's file held: "4 breaks, 6 spots", or a day without ads. */
export function heldWords(day: Pick<SourceDay, "breaks" | "spots">): string {
  if (day.spots === 0) return "No ads that day";
  return `${day.breaks === 1 ? "1 break" : `${day.breaks} breaks`}, ${spotsWords(day.spots)}`;
}

/** The first day shown that is still waited for, to send a file in for; today when every day is in. */
export const nextWaited = (rows: readonly DayRow[], today: string): string =>
  rows.find((row) => row.came === null)?.day ?? today;

/** What a file that went in did. */
export function receivedWords(
  received: Pick<SourceDay, "day" | "breaks" | "spots"> & { hoursChanged: number },
): string {
  const hours =
    received.hoursChanged === 0
      ? "No hour changed: the file says what stood there already."
      : received.hoursChanged === 1
        ? "1 hour to come changed."
        : `${received.hoursChanged} hours to come changed.`;
  return `The file for ${dayWords(received.day)} is in: ${heldWords(received).toLowerCase()}. ${hours}`;
}

/** What keeps a file from being sent. */
export function sourceFileProblem(file: { size: number } | null): string | null {
  if (file === null) return "Choose the day's file to send in.";
  return file.size > MAX_SOURCE_FILE_BYTES ? "The file is larger than a day's file can be (1 MB)." : null;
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

/** The break types a source may fill: those Tinbox plans or this source fills, not put away, unless the form has one. */
export function typeChoices(
  types: Types,
  sourceId: string | null,
  typed: Pick<TypedSource, "breaks">,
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
          ? "filled by another source"
          : type.archived
            ? "put away"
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
export function sourceProblems(typed: TypedSource): SourceProblems {
  const breaks: SourceProblems["breaks"] = {};
  const keys = new Map<string, number>();
  const targets = new Map<string, number>();
  for (const entry of typed.breaks) {
    const said: { key?: string; nth?: string; row?: string } = {};
    const key = entry.key.trim();
    if (key === "") said.key = "Give the name the source's file gives this break, such as 03 for a break at minute 3.";
    else if (key.length > 60) said.key = "60 letters at most.";
    else if (keys.has(key)) said.key = "This name is listed twice.";
    const nth = nthOf(entry.nth);
    if (nth === null) said.nth = "Give a whole number from 1 to 60.";
    else {
      const target = `${entry.breakTypeId}:${nth}`;
      if (targets.has(target)) said.row = "Two names stand for the same break.";
      targets.set(target, entry.row);
    }
    if (key !== "") keys.set(key, entry.row);
    if (Object.keys(said).length > 0) breaks[entry.row] = said;
  }
  const name = typed.name.trim();
  return {
    ...(name === "" ? { name: "Give the source a name, such as the planner's." } : {}),
    ...(name.length > 200 ? { name: "200 letters at most." } : {}),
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
export const SOURCE_SAVING =
  "Other break names forget what the source placed in the hours to come: those breaks wait for its files again, and break types it lets go of go back to Tinbox's planner.";

/** What is asked before a source is removed. */
export const removeWords = (source: Pick<AdSource, "name">, filled: readonly string[]): Asked => ({
  question: `Remove ${source.name}?`,
  said:
    filled.length === 0
      ? "It fills no break type. A source whose spots have been on air stays, for the reports."
      : `${filled.join(", ")} ${filled.length === 1 ? "goes" : "go"} back to Tinbox's planner, which plans the campaigns into ${filled.length === 1 ? "it" : "them"} from now on. A source whose spots have been on air stays, for the reports.`,
  yes: "Remove it",
  doing: "Removing…",
});
