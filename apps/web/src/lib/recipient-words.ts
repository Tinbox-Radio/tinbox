import type { Recipients, Severity } from "../api/monitoring.ts";
import { listed as listedIn, say, type Lang } from "./language.ts";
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

const WANTS_SAID = {
  none: { en: "Not told", nl: "Niet verwittigd" },
  error: { en: "Errors", nl: "Fouten" },
  warning: { en: "Warnings and errors", nl: "Waarschuwingen en fouten" },
} as const satisfies Record<Wants, { en: string; nl: string }>;

/** What someone is told, in a word or three. */
export const wantsWords = (wants: Wants, lang: Lang = "en"): string => say(lang, WANTS_SAID[wants]);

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

/** How things stand, in a line for the panel's head: "2 people are told". */
export function toldWords(reply: Recipients, lang: Lang = "en"): string {
  if (reply.told.length === 0) return say(lang, { en: "Nobody is told", nl: "Niemand wordt verwittigd" });
  const n = reply.told.length;
  return say(lang, {
    en: `${counted(n, "person is", "people are")} told`,
    nl: `${counted(n, "persoon wordt", "personen worden")} verwittigd`,
  });
}

/**
 * What there is to know while nobody is chosen: who is told then, and that it follows who
 * holds the roles. Null once somebody is chosen.
 */
export function defaultWords(reply: Recipients, lang: Lang = "en"): string | null {
  if (reply.recipients.length > 0) return null;
  const names = listedIn(
    lang,
    reply.told.map((person) => person.name),
  );
  const who =
    reply.told.length === 0
      ? say(lang, {
          en: "Nobody holds such a role now, so nobody is told.",
          nl: "Niemand heeft nu zo'n rol, dus niemand wordt verwittigd.",
        })
      : say(lang, { en: `That is ${names} now.`, nl: `Dat is nu ${names}.` });
  return say(lang, {
    en: `Nobody is chosen for this station, so the organisation's owners and the station's admins hear of every alert, whoever they are at the time. ${who} Saving a choice below fixes who is told.`,
    nl: `Voor deze zender is niemand gekozen, dus de eigenaars van de organisatie en de beheerders van de zender horen van elke melding, wie dat op dat moment ook is. ${who} Een keuze hieronder bewaren, legt vast wie verwittigd wordt.`,
  });
}

/** What saving the form as it stands will do, when that is not what it looks like; null otherwise. */
export function savingWords(choices: readonly Choice[], lang: Lang = "en"): string | null {
  return choices.every((choice) => choice.wants === "none")
    ? say(lang, {
        en: "With nobody chosen, the organisation's owners and the station's admins are told of every alert: an alert nobody gets is worth nothing.",
        nl: "Als niemand gekozen is, worden de eigenaars van de organisatie en de beheerders van de zender over elke melding verwittigd: een melding die niemand krijgt, is niets waard.",
      })
    : null;
}
