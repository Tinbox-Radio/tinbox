import type { Recipients, Severity } from "../api/monitoring.ts";
import { counted } from "./words.ts";

/**
 * Who is told about a station's alerts, as a form: one choice per person who can see the
 * station. The API keeps a list of chosen people, and while that list is empty it tells the
 * organisation's owners and the station's admins of everything: an alert nobody gets is worth
 * nothing. So nobody told at all cannot be chosen, and the form says so.
 */

/** What one person hears of. `none`: nothing. `error`: errors only. `warning`: warnings too. */
export type Wants = "none" | Severity;

export const WANTS: readonly Wants[] = ["none", "error", "warning"];

export const WANTS_WORDS: Readonly<Record<Wants, string>> = {
  none: "Not told",
  error: "Errors",
  warning: "Warnings and errors",
};

export interface Choice {
  userId: string;
  name: string;
  wants: Wants;
}

/** Everyone who can be told, in the API's order, with what they hear of as things stand. */
export function choicesOf(reply: Recipients): Choice[] {
  const told = new Map(reply.told.map((person) => [person.userId, person.minSeverity]));
  return reply.candidates.map((person) => ({ ...person, wants: told.get(person.userId) ?? "none" }));
}

/** The form with one person's choice changed. */
export const withChoice = (choices: readonly Choice[], userId: string, wants: Wants): Choice[] =>
  choices.map((choice) => (choice.userId === userId ? { ...choice, wants } : choice));

/** What the form sends: who is told, with the mildest alert they hear of. */
export function chosenOf(choices: readonly Choice[]): { userId: string; minSeverity: Severity }[] {
  return choices.flatMap((choice) =>
    choice.wants === "none" ? [] : [{ userId: choice.userId, minSeverity: choice.wants }],
  );
}

/** Do two forms say the same? */
export const sameChoices = (one: readonly Choice[], other: readonly Choice[]): boolean =>
  one.length === other.length &&
  one.every((choice, at) => choice.userId === other[at]?.userId && choice.wants === other[at]?.wants);

/** Names in a row: "Ada", "Ada and Bo", "Ada, Bo and Cy". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** How things stand, in a line for the panel's head: "2 people are told". */
export function toldWords(reply: Recipients): string {
  if (reply.told.length === 0) return "Nobody is told";
  return `${counted(reply.told.length, "person is", "people are")} told`;
}

/**
 * What there is to know while nobody is chosen: who is told then, and that it follows who
 * holds the roles. Null once somebody is chosen.
 */
export function defaultWords(reply: Recipients): string | null {
  if (reply.recipients.length > 0) return null;
  const who =
    reply.told.length === 0
      ? "Nobody holds such a role now, so nobody is told."
      : `That is ${listed(reply.told.map((person) => person.name))} now.`;
  return `Nobody is chosen for this station, so the organisation's owners and the station's admins hear of every alert, whoever they are at the time. ${who} Saving a choice below fixes who is told.`;
}

/** What saving the form as it stands will do, when that is not what it looks like; null otherwise. */
export function savingWords(choices: readonly Choice[]): string | null {
  return choices.every((choice) => choice.wants === "none")
    ? "With nobody chosen, the organisation's owners and the station's admins are told of every alert: an alert nobody gets is worth nothing."
    : null;
}
