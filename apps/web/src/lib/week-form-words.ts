import { isDay, weekdayOf } from "@tinbox/scheduler";
import type { Clock, DayBody, DayTemplate, Programme, SpecialDay } from "../api/programme.ts";
import { choicesOf, type Asked, type NamedChoice } from "./clock-form-words.ts";
import { WEEKDAYS, runsOf, weekdaysWords } from "./clock-words.ts";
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
export function stretchWords(typed: TypedDay, key: string): string {
  const index = typed.stretches.findIndex((stretch) => stretch.key === key);
  const from = typed.stretches[index]?.from ?? 0;
  const to = typed.stretches[index + 1]?.from ?? HOURS;
  return `until ${to === HOURS ? "midnight" : hourWords(to)} · ${counted(to - from, "hour", "hours")}`;
}

/** The hours of the day in the form that no clock plays. */
export const openHours = (typed: TypedDay): number => hoursOf(typed).filter((clockId) => clockId === null).length;

export interface DayProblems {
  name?: string;
}

/** What keeps the day from being saved. A name of its own station is the API's to refuse. */
export const dayProblems = (typed: TypedDay): DayProblems =>
  typed.name.trim() === "" ? { name: "Give the day a name." } : {};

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
): NamedChoice[] =>
  choicesOf(
    Object.fromEntries(clocks.map((clock) => [clock.id, clock])),
    chosen === "" ? null : chosen,
    "A clock that is gone",
  );

type Use = Pick<Programme, "week" | "specialDays">;

/** Whether nothing plays a day: neither a weekday nor a special day to come. Only then can it be removed. */
export const isDayFree = (templateId: string, programme: Use): boolean =>
  !programme.week.includes(templateId) && !programme.specialDays.some((special) => special.templateId === templateId);

/** Who plays a day, as a sentence: "Monday to Friday play this day, and so does 1 special day." Null when nothing does. */
export function whoPlaysWords(templateId: string, programme: Use): string | null {
  const weekdays = programme.week.flatMap((id, index) => (id === templateId ? [index] : []));
  const special = programme.specialDays.filter((day) => day.templateId === templateId).length;
  if (weekdays.length === 0) {
    return special === 0 ? null : `${counted(special, "special day plays", "special days play")} this day.`;
  }
  const week =
    weekdays.length === WEEKDAYS.length
      ? "Every day of the week plays this day"
      : `${weekdaysWords(weekdays)} ${weekdays.length === 1 ? "plays" : "play"} this day`;
  if (special === 0) return `${week}.`;
  return `${week}, and so ${special === 1 ? "does" : "do"} ${counted(special, "special day", "special days")}.`;
}

const PLANNED_STAYS = "Hours that are planned already keep their plan";

/**
 * What saving a day does to the hours, said beside the button: a plan that is made stays as
 * it is, and only what is generated afterwards follows the day.
 */
export function daySavingWords(template: Pick<DayTemplate, "id"> | undefined, programme: Use): string {
  if (template === undefined) {
    return "Once it is made, the week or a special day can name it; until then nothing plays it.";
  }
  const who = whoPlaysWords(template.id, programme);
  return who === null
    ? "Neither the week nor a special day names this day, so no hour changes with it."
    : `${who} ${PLANNED_STAYS}; what is generated from now on follows the day as it is saved.`;
}

/** What the button that saves a day says. */
export const daySaveWords = (isNew: boolean, saving: boolean): string =>
  isNew ? (saving ? "Making the day…" : "Make the day") : saving ? "Saving…" : "Save";

/** What is asked before a day is removed. Only a day nothing plays is: see `isDayFree`. */
export const removeDayWords = (template: Pick<DayTemplate, "name">): Asked => ({
  question: `Remove "${template.name}"?`,
  said: "Nothing plays this day, so no hour changes. It is gone for good: a day is not put away.",
  yes: "Remove",
  doing: "Removing…",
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
export function dayChoices(templates: readonly Pick<DayTemplate, "id" | "name">[], chosen: string): NamedChoice[] {
  const choices = templates.map((template) => ({ id: template.id, name: template.name }));
  return chosen !== "" && !templates.some((template) => template.id === chosen)
    ? [{ id: chosen, name: "A day that is gone" }, ...choices]
    : choices;
}

/** What saving the week does to the hours, said beside the button. */
export const WEEK_SAVING = `${PLANNED_STAYS}; what is generated from now on follows the week as it is saved.`;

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
export function specialProblems(typed: TypedSpecial, today: string): SpecialProblems {
  const day =
    typed.day === ""
      ? "Choose a date."
      : !isDay(typed.day)
        ? "That is not a date."
        : typed.day < today
          ? "That day is over."
          : undefined;
  return {
    ...(day !== undefined ? { day } : {}),
    ...(typed.templateId === "" ? { templateId: "Choose the day it plays." } : {}),
  };
}

export const hasSpecialProblems = (problems: SpecialProblems): boolean =>
  problems.day !== undefined || problems.templateId !== undefined;

/** A special day as the API takes it; null while something of it is still to be chosen. */
export const specialOf = (typed: TypedSpecial): SpecialDay | null =>
  isDay(typed.day) && typed.templateId !== "" ? { day: typed.day, templateId: typed.templateId } : null;

type Named = Pick<Programme, "week" | "dayTemplates">;

/** What a date plays when it is not special: its weekday, and that weekday's day in the week. */
function weekdayPlays(day: string, programme: Named): { weekday: string; template: DayTemplate | null } {
  const index = weekdayOf(day) - 1;
  const templateId = programme.week[index] ?? null;
  return {
    weekday: WEEKDAYS[index]?.name ?? "",
    template: programme.dayTemplates.find((template) => template.id === templateId) ?? null,
  };
}

/**
 * Under the date of a new special day: what that date plays as things stand, so that nobody
 * makes a Friday special to play what Fridays play.
 */
export function specialDateHint(day: string, programme: Named & Pick<Programme, "specialDays">): string | undefined {
  if (!isDay(day)) return undefined;
  const already = programme.specialDays.find((special) => special.day === day);
  if (already !== undefined) {
    const name = programme.dayTemplates.find((template) => template.id === already.templateId)?.name;
    return `A special day already${name === undefined ? "" : `, playing "${name}"`}: saving changes it.`;
  }
  const { weekday, template } = weekdayPlays(day, programme);
  return template === null
    ? `A ${weekday}, which has no day in the week: nothing is planned for it as things stand.`
    : `A ${weekday}, which plays "${template.name}" in the week.`;
}

/** Under the day that is chosen: that it is what the date plays anyway. */
export function specialChoiceHint(typed: TypedSpecial, programme: Named): string | undefined {
  if (!isDay(typed.day) || typed.templateId === "") return undefined;
  const { weekday, template } = weekdayPlays(typed.day, programme);
  return template?.id === typed.templateId ? `That is what a ${weekday} plays anyway.` : undefined;
}

/** What saving a special day does to the hours, said beside the button. */
export const SPECIAL_SAVING = `${PLANNED_STAYS}; what is generated for that date from now on follows the day it names.`;

/** What is asked before a date is taken out of the special days. */
export function removeSpecialWords(special: Pick<SpecialDay, "day">, programme: Named): Asked {
  const { weekday, template } = weekdayPlays(special.day, programme);
  const then =
    template === null
      ? `Nothing is planned for it then: a ${weekday} has no day in the week.`
      : `It plays "${template.name}" again, as every ${weekday}.`;
  return {
    question: `Take ${dayWords(special.day)} out of the special days?`,
    said: `${then} ${PLANNED_STAYS}.`,
    yes: "Take it out",
    doing: "Taking it out…",
  };
}
