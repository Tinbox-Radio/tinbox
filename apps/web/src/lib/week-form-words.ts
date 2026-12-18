import { isDay, weekdayOf } from "@tinbox/scheduler";
import type { Clock, DayBody, DayTemplate, Programme, SpecialDay } from "../api/programme.ts";
import { choicesOf, type Asked, type NamedChoice } from "./clock-form-words.ts";
import { WEEKDAYS, runsOf, weekdaysOf, weekdaysWords } from "./clock-words.ts";
import { say, type Lang, type Said } from "./language.ts";
import { dayWords } from "./schedule-words.ts";
import { counted } from "./words.ts";

/**
 * The forms of the Week page, as rules without a screen: a day made and changed, the week
 * said anew, a special day added, changed and taken out.
 *
 * A day is typed as the page reads it: as stretches, each from its hour until the next one
 * starts, with the clock that plays in it. The API takes the clock of each of the 24 hours
 * (`hoursOf`). Nothing here can be typed wrong but a name and a date, so a form's problems
 * are few; what a change does to the hours is said beside its button.
 */

// ---------- A day ----------

export interface TypedStretch {
  /** Its own name on the page: a stretch that moves in the list keeps its fields. */
  key: string;
  /** The hour it starts at, 0 to 23. The first stretch of a day starts at 0. */
  from: number;
  /** The clock that plays until the next stretch starts; "" for none. */
  clockId: string;
}

export interface TypedDay {
  name: string;
  /** In the order of the day; never empty. */
  stretches: TypedStretch[];
}

const HOURS = 24;

const keyOf = (index: number): string => `s${index}`;

/** A key no stretch of the form has. */
function freeKey(stretches: readonly TypedStretch[]): string {
  const taken = new Set(stretches.map((stretch) => stretch.key));
  let index = stretches.length;
  while (taken.has(keyOf(index))) index += 1;
  return keyOf(index);
}

const inOrder = (stretches: readonly TypedStretch[]): TypedStretch[] => stretches.toSorted((a, b) => a.from - b.from);

/** A new day: one stretch over all of it, with no clock chosen yet. */
export const blankDay = (): TypedDay => ({ name: "", stretches: [{ key: keyOf(0), from: 0, clockId: "" }] });

/** A day as the form holds it: the same clock in hours that follow each other is one stretch. */
export function typedDayOf(template: Pick<DayTemplate, "name" | "hours">): TypedDay {
  const runs = runsOf(template.hours);
  if (runs.length === 0) return { ...blankDay(), name: template.name };
  return {
    name: template.name,
    stretches: runs.map((run, index) => ({ key: keyOf(index), from: run.from, clockId: run.clockId ?? "" })),
  };
}

/** The hours after midnight no stretch starts at, or none but the one named. */
function freeStarts(typed: TypedDay, but?: string): number[] {
  const taken = new Set(typed.stretches.filter((stretch) => stretch.key !== but).map((stretch) => stretch.from));
  return Array.from({ length: HOURS - 1 }, (_, index) => index + 1).filter((hour) => !taken.has(hour));
}

/** The hours a stretch may start at: its own, and every hour after midnight no other stretch starts at. */
export const startsFor = (typed: TypedDay, key: string): number[] => freeStarts(typed, key);

/** Whether an hour is left for one more stretch to start at. */
export const canAddStretch = (typed: TypedDay): boolean => freeStarts(typed).length > 0;

/**
 * The day with one more stretch, with no clock yet: from the first free hour after the last
 * stretch's start, or from the last free hour of the day when that one starts at 23:00.
 */
export function withStretch(typed: TypedDay): TypedDay {
  const free = freeStarts(typed);
  const last = Math.max(0, ...typed.stretches.map((stretch) => stretch.from));
  const from = free.find((hour) => hour > last) ?? free.at(-1);
  if (from === undefined) return typed;
  return {
    ...typed,
    stretches: inOrder([...typed.stretches, { key: freeKey(typed.stretches), from, clockId: "" }]),
  };
}

/**
 * The day without one stretch: the one before it plays on through its hours. Without its
 * first, the next one starts the day. The only stretch of a day stays.
 */
export function withoutStretch(typed: TypedDay, key: string): TypedDay {
  const left = typed.stretches.filter((stretch) => stretch.key !== key);
  if (left.length === 0 || left.length === typed.stretches.length) return typed;
  return { ...typed, stretches: left.map((stretch, index) => (index === 0 ? { ...stretch, from: 0 } : stretch)) };
}

/**
 * A stretch with another start or another clock, and the list in the order of the day again.
 * The first stretch keeps midnight, and a start another stretch has is not taken.
 */
export function withStretchChange(
  typed: TypedDay,
  key: string,
  change: Partial<Pick<TypedStretch, "from" | "clockId">>,
): TypedDay {
  const free = freeStarts(typed, key);
  return {
    ...typed,
    stretches: inOrder(
      typed.stretches.map((stretch) => {
        if (stretch.key !== key) return stretch;
        const moves = change.from !== undefined && stretch.from !== 0 && free.includes(change.from);
        return {
          ...stretch,
          from: moves && change.from !== undefined ? change.from : stretch.from,
          clockId: change.clockId ?? stretch.clockId,
        };
      }),
    ),
  };
}

/** The clock of each hour from 00:00 to 23:00, as the API takes a day; null for an hour without one. */
export function hoursOf(typed: TypedDay): (string | null)[] {
  return Array.from({ length: HOURS }, (_, hour) => {
    const stretch = typed.stretches.findLast((one) => one.from <= hour);
    return stretch === undefined || stretch.clockId === "" ? null : stretch.clockId;
  });
}

/** An hour as a stretch starts at it: "06:00". */
export const hourWords = (hour: number): string => `${String(hour).padStart(2, "0")}:00`;

/** What a stretch covers, beside its fields: "until 06:00 · 6 hours". */
export function stretchWords(typed: TypedDay, key: string, lang: Lang = "en"): string {
  const index = typed.stretches.findIndex((stretch) => stretch.key === key);
  const from = typed.stretches[index]?.from ?? 0;
  const to = typed.stretches[index + 1]?.from ?? HOURS;
  const until = to === HOURS ? say(lang, { en: "midnight", nl: "middernacht" }) : hourWords(to);
  return say(lang, {
    en: `until ${until} · ${counted(to - from, "hour", "hours")}`,
    nl: `tot ${until} · ${counted(to - from, "uur", "uren")}`,
  });
}

/** The hours of the day in the form that no clock plays. */
export const openHours = (typed: TypedDay): number => hoursOf(typed).filter((clockId) => clockId === null).length;

export interface DayProblems {
  name?: string;
}

/** What keeps the day from being saved. A name of its own station is the API's to refuse. */
export const dayProblems = (typed: TypedDay, lang: Lang = "en"): DayProblems =>
  typed.name.trim() === "" ? { name: say(lang, { en: "Give the day a name.", nl: "Geef de dag een naam." }) } : {};

export const dayBodyOf = (typed: TypedDay): DayBody => ({ name: typed.name.trim(), hours: hoursOf(typed) });

/** Whether saving would change the day: two stretches of one clock side by side are the day it was. */
export function isDayChanged(template: Pick<DayTemplate, "name" | "hours">, typed: TypedDay): boolean {
  if (typed.name.trim() !== template.name) return true;
  return hoursOf(typed).some((clockId, hour) => clockId !== (template.hours[hour] ?? null));
}

/**
 * The clocks a stretch chooses from, by name. One that is put away is offered only where the
 * stretch has it; so is one that is gone.
 */
export const clockChoices = (
  clocks: readonly Pick<Clock, "id" | "name" | "archived">[],
  chosen: string,
  lang: Lang = "en",
): NamedChoice[] =>
  choicesOf(
    Object.fromEntries(clocks.map((clock) => [clock.id, clock])),
    chosen === "" ? null : chosen,
    say(lang, { en: "A clock that is gone", nl: "Een klok die er niet meer is" }),
    lang,
  );

type Use = Pick<Programme, "week" | "specialDays">;

/** Whether nothing plays a day: neither a weekday nor a special day to come. Only then can it be removed. */
export const isDayFree = (templateId: string, programme: Use): boolean =>
  !programme.week.includes(templateId) && !programme.specialDays.some((special) => special.templateId === templateId);

/** Who plays a day, as a sentence: "Monday to Friday play this day, and so does 1 special day." Null when nothing does. */
export function whoPlaysWords(templateId: string, programme: Use, lang: Lang = "en"): string | null {
  const weekdays = programme.week.flatMap((id, index) => (id === templateId ? [index] : []));
  const special = programme.specialDays.filter((day) => day.templateId === templateId).length;
  const nl = lang === "nl";
  if (weekdays.length === 0) {
    if (special === 0) return null;
    return nl
      ? `${counted(special, "speciale dag speelt", "speciale dagen spelen")} deze dag.`
      : `${counted(special, "special day plays", "special days play")} this day.`;
  }
  const days = weekdaysWords(weekdays, lang);
  const week =
    weekdays.length === WEEKDAYS.length
      ? say(lang, { en: "Every day of the week plays this day", nl: "Elke dag van de week speelt deze dag" })
      : nl
        ? `${days} ${weekdays.length === 1 ? "speelt" : "spelen"} deze dag`
        : `${days} ${weekdays.length === 1 ? "plays" : "play"} this day`;
  if (special === 0) return `${week}.`;
  return nl
    ? `${week}, en ook ${counted(special, "speciale dag", "speciale dagen")}.`
    : `${week}, and so ${special === 1 ? "does" : "do"} ${counted(special, "special day", "special days")}.`;
}

const PLANNED_STAYS: Said = {
  en: "Hours that are planned already keep their plan",
  nl: "Uren die al gepland zijn, houden hun planning",
};

/**
 * What saving a day does to the hours, said beside the button: a plan that is made stays as
 * it is, and only what is generated afterwards follows the day.
 */
export function daySavingWords(
  template: Pick<DayTemplate, "id"> | undefined,
  programme: Use,
  lang: Lang = "en",
): string {
  if (template === undefined) {
    return say(lang, {
      en: "Once it is made, the week or a special day can name it; until then nothing plays it.",
      nl: "Zodra hij gemaakt is, kan de week of een speciale dag hem noemen; tot dan speelt niets hem.",
    });
  }
  const who = whoPlaysWords(template.id, programme, lang);
  const stays = say(lang, PLANNED_STAYS);
  return who === null
    ? say(lang, {
        en: "Neither the week nor a special day names this day, so no hour changes with it.",
        nl: "Noch de week noch een speciale dag noemt deze dag, dus geen enkel uur verandert mee.",
      })
    : say(lang, {
        en: `${who} ${stays}; what is generated from now on follows the day as it is saved.`,
        nl: `${who} ${stays}; wat vanaf nu gegenereerd wordt, volgt de dag zoals hij bewaard is.`,
      });
}

/** What the button that saves a day says. */
export const daySaveWords = (isNew: boolean, saving: boolean, lang: Lang = "en"): string =>
  isNew
    ? saving
      ? say(lang, { en: "Making the day…", nl: "De dag wordt gemaakt…" })
      : say(lang, { en: "Make the day", nl: "Dag maken" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

/** What is asked before a day is removed. Only a day nothing plays is: see `isDayFree`. */
export const removeDayWords = (template: Pick<DayTemplate, "name">, lang: Lang = "en"): Asked => ({
  question: say(lang, { en: `Remove "${template.name}"?`, nl: `"${template.name}" verwijderen?` }),
  said: say(lang, {
    en: "Nothing plays this day, so no hour changes. It is gone for good: a day is not archived.",
    nl: "Niets speelt deze dag, dus geen enkel uur verandert. Hij is voorgoed weg: een dag wordt niet gearchiveerd.",
  }),
  yes: say(lang, { en: "Remove", nl: "Verwijderen" }),
  doing: say(lang, { en: "Removing…", nl: "Verwijderen…" }),
});

// ---------- The week ----------

/** The day template of Monday to Sunday as the form holds it: "" for a weekday without one. */
export type TypedWeek = readonly string[];

export const typedWeekOf = (week: readonly (string | null)[]): string[] =>
  WEEKDAYS.map((_, index) => week[index] ?? "");

/** The week as the API takes it: seven days, null for a weekday without a day. */
export const weekBodyOf = (typed: TypedWeek): (string | null)[] =>
  WEEKDAYS.map((_, index) => {
    const id = typed[index] ?? "";
    return id === "" ? null : id;
  });

export const withWeekday = (typed: TypedWeek, weekday: number, templateId: string): string[] =>
  typedWeekOf(weekBodyOf(typed)).map((id, index) => (index === weekday ? templateId : id));

export const isWeekChanged = (week: readonly (string | null)[], typed: TypedWeek): boolean =>
  weekBodyOf(typed).some((id, index) => id !== (week[index] ?? null));

/** The days a weekday or a special day chooses from, by name; one that is gone stays where it is chosen. */
export function dayChoices(
  templates: readonly Pick<DayTemplate, "id" | "name">[],
  chosen: string,
  lang: Lang = "en",
): NamedChoice[] {
  const choices = templates.map((template) => ({ id: template.id, name: template.name }));
  return chosen !== "" && !templates.some((template) => template.id === chosen)
    ? [{ id: chosen, name: say(lang, { en: "A day that is gone", nl: "Een dag die er niet meer is" }) }, ...choices]
    : choices;
}

/** What saving the week does to the hours, said beside the button. */
export const weekSaving = (lang: Lang): string =>
  say(lang, {
    en: `${PLANNED_STAYS.en}; what is generated from now on follows the week as it is saved.`,
    nl: `${PLANNED_STAYS.nl}; wat vanaf nu gegenereerd wordt, volgt de week zoals ze bewaard is.`,
  });

// ---------- Special days ----------

export interface TypedSpecial {
  /** The date as the browser's date field gives it: "2026-12-25", or "" while none is chosen. */
  day: string;
  /** The day template it plays; "" while none is chosen. */
  templateId: string;
}

export const blankSpecial = (): TypedSpecial => ({ day: "", templateId: "" });

export interface SpecialProblems {
  day?: string;
  templateId?: string;
}

/** What keeps a special day from being saved. `today` is the station's date: a day that is over plays nothing. */
export function specialProblems(typed: TypedSpecial, today: string, lang: Lang = "en"): SpecialProblems {
  const day =
    typed.day === ""
      ? say(lang, { en: "Choose a date.", nl: "Kies een datum." })
      : !isDay(typed.day)
        ? say(lang, { en: "That is not a date.", nl: "Dat is geen datum." })
        : typed.day < today
          ? say(lang, { en: "That day is over.", nl: "Die dag is voorbij." })
          : undefined;
  return {
    ...(day !== undefined ? { day } : {}),
    ...(typed.templateId === ""
      ? { templateId: say(lang, { en: "Choose the day it plays.", nl: "Kies de dag die hij speelt." }) }
      : {}),
  };
}

export const hasSpecialProblems = (problems: SpecialProblems): boolean =>
  problems.day !== undefined || problems.templateId !== undefined;

/** A special day as the API takes it; null while something of it is still to be chosen. */
export const specialOf = (typed: TypedSpecial): SpecialDay | null =>
  isDay(typed.day) && typed.templateId !== "" ? { day: typed.day, templateId: typed.templateId } : null;

type Named = Pick<Programme, "week" | "dayTemplates">;

/** What a date plays when it is not special: its weekday, and that weekday's day in the week. */
function weekdayPlays(
  day: string,
  programme: Named,
  lang: Lang = "en",
): { weekday: string; template: DayTemplate | null } {
  const index = weekdayOf(day) - 1;
  const templateId = programme.week[index] ?? null;
  return {
    weekday: weekdaysOf(lang)[index]?.name ?? "",
    template: programme.dayTemplates.find((template) => template.id === templateId) ?? null,
  };
}

/**
 * Under the date of a new special day: what that date plays as things stand, so that nobody
 * makes a Friday special to play what Fridays play.
 */
export function specialDateHint(
  day: string,
  programme: Named & Pick<Programme, "specialDays">,
  lang: Lang = "en",
): string | undefined {
  if (!isDay(day)) return undefined;
  const already = programme.specialDays.find((special) => special.day === day);
  if (already !== undefined) {
    const name = programme.dayTemplates.find((template) => template.id === already.templateId)?.name;
    return say(lang, {
      en: `A special day already${name === undefined ? "" : `, playing "${name}"`}: saving changes it.`,
      nl: `Al een speciale dag${name === undefined ? "" : `, die "${name}" speelt`}: bewaren wijzigt hem.`,
    });
  }
  const { weekday, template } = weekdayPlays(day, programme, lang);
  return template === null
    ? say(lang, {
        en: `A ${weekday}, which has no day in the week: nothing is planned for it as things stand.`,
        nl: `Een ${weekday}, die geen dag heeft in de week: er is niets voor gepland zoals het nu staat.`,
      })
    : say(lang, {
        en: `A ${weekday}, which plays "${template.name}" in the week.`,
        nl: `Een ${weekday}, die in de week "${template.name}" speelt.`,
      });
}

/** Under the day that is chosen: that it is what the date plays anyway. */
export function specialChoiceHint(typed: TypedSpecial, programme: Named, lang: Lang = "en"): string | undefined {
  if (!isDay(typed.day) || typed.templateId === "") return undefined;
  const { weekday, template } = weekdayPlays(typed.day, programme, lang);
  return template?.id === typed.templateId
    ? say(lang, { en: `That is what a ${weekday} plays anyway.`, nl: `Dat speelt een ${weekday} toch al.` })
    : undefined;
}

/** What saving a special day does to the hours, said beside the button. */
export const specialSaving = (lang: Lang): string =>
  say(lang, {
    en: `${PLANNED_STAYS.en}; what is generated for that date from now on follows the day it names.`,
    nl: `${PLANNED_STAYS.nl}; wat vanaf nu voor die datum gegenereerd wordt, volgt de dag die hij noemt.`,
  });

/** What is asked before a date is taken out of the special days. */
export function removeSpecialWords(special: Pick<SpecialDay, "day">, programme: Named, lang: Lang = "en"): Asked {
  const { weekday, template } = weekdayPlays(special.day, programme, lang);
  const then =
    template === null
      ? say(lang, {
          en: `Nothing is planned for it then: a ${weekday} has no day in the week.`,
          nl: `Er is dan niets voor gepland: een ${weekday} heeft geen dag in de week.`,
        })
      : say(lang, {
          en: `It plays "${template.name}" again, as every ${weekday}.`,
          nl: `Hij speelt weer "${template.name}", zoals elke ${weekday}.`,
        });
  const day = dayWords(special.day, lang);
  return {
    question: say(lang, {
      en: `Take ${day} out of the special days?`,
      nl: `${day} uit de speciale dagen weghalen?`,
    }),
    said: `${then} ${say(lang, PLANNED_STAYS)}.`,
    yes: say(lang, { en: "Take it out", nl: "Weghalen" }),
    doing: say(lang, { en: "Taking it out…", nl: "Weghalen…" }),
  };
}
