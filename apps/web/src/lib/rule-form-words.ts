import type { Campaign, CampaignBody, CampaignRule } from "../api/ads.ts";
import type { Programme } from "../api/programme.ts";
import { bodyOfCampaign, PLAN_ADS } from "./campaign-form-words.ts";
import { hourList } from "./campaign-words.ts";
import type { Asked } from "./clock-form-words.ts";
import { counted, listed } from "./words.ts";

/**
 * The words and rules of the form that says what a campaign asks of a station
 * (`src/routes/ads-rule-form.tsx`): how often it plays on each day of the week, in which hours,
 * in which breaks and where in them, how its plays are spread, and in which weeks.
 *
 * A rule is not saved by itself: the campaign is sent whole, with this rule in the place of the
 * one it was, or added to the others.
 */

/** A rule as it is sent with its campaign: a new one has no id yet. */
export type RuleBody = CampaignBody["rules"][number];

export const WEEK_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const DAY_HOURS = 24;
const WEEK_HOURS = 7 * DAY_HOURS;
/** The days of the week by their number, Monday 0. */
const DAY_NUMBERS = [0, 1, 2, 3, 4, 5, 6] as const;

/** The most plays a day the API takes. */
export const MOST_PLAYS = 500;
/** The longest cycle of weeks the API takes. */
export const MOST_CYCLE = 52;

export type TypedWeeks = "all" | "even" | "odd" | "cycle";

export interface TypedRule {
  /** Plays on Monday to Sunday, as typed; an empty field is a day without a play. */
  plays: string[];
  /** Every day names the same hours: the form then shows one day, and a tick is every day's. */
  sameHours: boolean;
  /** The hours of the week it may play in, Monday 00:00 first. */
  hours: boolean[];
  /** The break types it may play in, by id; none of them for any break. */
  breakTypes: string[];
  place: string;
  spread: string;
  weeks: TypedWeeks;
  /** Of a cycle: how many weeks it is long and which of them plays, as typed. */
  cycleLength: string;
  cycleWeek: string;
}

/** One day's hours out of the week's. */
export const dayHours = (typed: Pick<TypedRule, "hours">, day: number): boolean[] =>
  Array.from({ length: DAY_HOURS }, (_, hour) => typed.hours[day * DAY_HOURS + hour] ?? false);

const isSameEveryDay = (hours: readonly boolean[]): boolean =>
  hours.every((named, at) => named === (hours[at % DAY_HOURS] ?? false));

/** A rule that says nothing yet: no play, no hour, any break, every week. */
export const blankRule = (): TypedRule => ({
  plays: SHORT_DAYS.map(() => ""),
  sameHours: true,
  hours: Array.from({ length: WEEK_HOURS }, () => false),
  breakTypes: [],
  place: "any",
  spread: "even",
  weeks: "all",
  cycleLength: "2",
  cycleWeek: "1",
});

export function typedRuleOf(rule: CampaignRule): TypedRule {
  const hours = Array.from({ length: WEEK_HOURS }, (_, at) => rule.hours[at] === "1");
  return {
    plays: SHORT_DAYS.map((_, day) => String(rule.playsPerDay[day] ?? 0)),
    sameHours: isSameEveryDay(hours),
    hours,
    breakTypes: [...(rule.breakTypeIds ?? [])],
    place: rule.position,
    spread: rule.spread,
    weeks: rule.weeks.kind,
    cycleLength: rule.weeks.kind === "cycle" ? String(rule.weeks.length) : "2",
    cycleWeek: rule.weeks.kind === "cycle" ? String(rule.weeks.week) : "1",
  };
}

// ---------- Changing what is typed ----------

/** The hour is named when it was not, and the other way round: on that day, or on every day. */
export function withHour(typed: TypedRule, day: number, hour: number): TypedRule {
  const hours = [...typed.hours];
  const named = !(hours[day * DAY_HOURS + hour] ?? false);
  for (const [at] of SHORT_DAYS.entries()) {
    if (typed.sameHours || at === day) hours[at * DAY_HOURS + hour] = named;
  }
  return { ...typed, hours };
}

/**
 * The same hours on every day, or each day its own. Going to the same hours, every day takes
 * the hours of the first day that names one.
 */
export function withSameHours(typed: TypedRule, same: boolean): TypedRule {
  if (!same) return { ...typed, sameHours: false };
  const first = SHORT_DAYS.map((_, day) => dayHours(typed, day)).find((hours) => hours.includes(true));
  return {
    ...typed,
    sameHours: true,
    hours: Array.from({ length: WEEK_HOURS }, (_, at) => first?.[at % DAY_HOURS] ?? false),
  };
}

/** Every hour of the week named, or none. */
export const withAllHours = (typed: TypedRule, named: boolean): TypedRule => ({
  ...typed,
  hours: Array.from({ length: WEEK_HOURS }, () => named),
});

export const withBreakType = (typed: TypedRule, id: string, may: boolean): TypedRule => ({
  ...typed,
  breakTypes: may ? [...new Set([...typed.breakTypes, id])] : typed.breakTypes.filter((one) => one !== id),
});

// ---------- What is wrong with it ----------

const wholeOf = (typed: string): number | null => {
  const text = typed.trim();
  return /^\d{1,3}$/u.test(text) ? Number(text) : null;
};

/** A day's plays as they are sent: a whole number up to the most; an empty field is none. */
export function playsOf(typed: string): number | null {
  if (typed.trim() === "") return 0;
  const plays = wholeOf(typed);
  return plays !== null && plays <= MOST_PLAYS ? plays : null;
}

const EVERY_HOUR = "every_hour";

/** How many hours each day names, Monday first. */
const namedADay = (typed: Pick<TypedRule, "hours">): number[] =>
  SHORT_DAYS.map((_, day) => dayHours(typed, day).filter(Boolean).length);

export interface RuleProblems {
  plays?: string;
  hours?: string;
  cycle?: string;
}

/**
 * What stops a rule from being sent. A rule that plays once in every hour it names needs no
 * plays a day: its hours say how often.
 */
export function ruleProblems(typed: TypedRule): RuleProblems {
  const problems: RuleProblems = {};
  const everyHour = typed.spread === EVERY_HOUR;
  const plays = typed.plays.map(playsOf);
  if (!everyHour) {
    if (plays.includes(null)) problems.plays = `Plays a day are whole numbers from 0 to ${MOST_PLAYS}.`;
    else if (plays.every((count) => count === 0)) problems.plays = "Say how often it plays: no day has a play yet.";
  }
  const named = namedADay(typed);
  if (named.every((count) => count === 0)) {
    problems.hours = everyHour ? "Name the hours it plays in." : "Name the hours it may play in.";
  } else if (!everyHour) {
    const without = WEEK_DAYS.filter((_, day) => (plays[day] ?? 0) > 0 && named[day] === 0);
    if (without.length > 0) {
      problems.hours = `${listed(without)} ${without.length === 1 ? "plays but names" : "play but name"} no hour.`;
    }
  }
  if (typed.weeks === "cycle") {
    const length = wholeOf(typed.cycleLength);
    const week = wholeOf(typed.cycleWeek);
    if (length === null || length < 2 || length > MOST_CYCLE) {
      problems.cycle = `A cycle is 2 to ${MOST_CYCLE} weeks long.`;
    } else if (week === null || week < 1 || week > length) {
      problems.cycle = `The week that plays is one of the cycle's: 1 to ${length}.`;
    }
  }
  return problems;
}

export const hasRuleProblems = (problems: RuleProblems): boolean => Object.keys(problems).length > 0;

// ---------- As it is sent ----------

/** The rule as the API takes it, at a station; with its id when it is a rule the campaign has. */
export function ruleBodyOf(typed: TypedRule, stationId: string, id?: string): RuleBody {
  return {
    ...(id === undefined ? {} : { id }),
    stationId,
    playsPerDay: SHORT_DAYS.map((_, day) => playsOf(typed.plays[day] ?? "") ?? 0),
    hours: typed.hours.map((named) => (named ? "1" : "0")).join(""),
    breakTypeIds: typed.breakTypes.length === 0 ? null : [...typed.breakTypes],
    position: typed.place,
    spread: typed.spread,
    weeks:
      typed.weeks === "cycle"
        ? { kind: "cycle", length: wholeOf(typed.cycleLength) ?? 2, week: wholeOf(typed.cycleWeek) ?? 1 }
        : { kind: typed.weeks },
  };
}

/** A rule as one text. The plays a day of a rule that plays once in every hour say nothing. */
const ruleKey = (rule: RuleBody): string =>
  JSON.stringify([
    rule.spread === EVERY_HOUR ? [] : rule.playsPerDay,
    rule.hours,
    rule.breakTypeIds === null ? null : rule.breakTypeIds.toSorted((a, b) => a.localeCompare(b)),
    rule.position,
    rule.spread,
    rule.weeks.kind === "cycle" ? [rule.weeks.length, rule.weeks.week] : rule.weeks.kind,
  ]);

/** Whether the form says something else than the rule does. The order of its break types says nothing. */
export const isRuleChanged = (was: CampaignRule, typed: TypedRule): boolean =>
  ruleKey(ruleBodyOf(typed, was.stationId, was.id)) !== ruleKey(was);

/** The campaign as it is sent with this rule: in the place of the rule with its id, or after the others. */
export function withRule(campaign: Campaign, rule: RuleBody): CampaignBody {
  const body = bodyOfCampaign(campaign, campaign.status === "cancelled");
  const at = rule.id === undefined ? -1 : body.rules.findIndex((one) => one.id === rule.id);
  return { ...body, rules: at === -1 ? [...body.rules, rule] : body.rules.with(at, rule) };
}

/** The campaign as it is sent without one of its rules. */
export function withoutRule(campaign: Campaign, ruleId: string): CampaignBody {
  const body = bodyOfCampaign(campaign, campaign.status === "cancelled");
  return { ...body, rules: body.rules.filter((rule) => rule.id !== ruleId) };
}

// ---------- What the form offers ----------

export interface BreakChoice {
  id: string;
  name: string;
  /** Why a campaign's spots do not play in it, for one that the rule names all the same. */
  note: string | null;
}

/**
 * The break types a rule may name: those Tinbox plans from campaigns. One that the rule names
 * already stays on offer with why nothing plays in it: it is put away, or another planner's
 * file fills it.
 */
export function breakChoices(
  programme: Pick<Programme, "breakTypes" | "adSources">,
  chosen: readonly string[],
): BreakChoice[] {
  const known = Object.entries(programme.breakTypes).flatMap(([id, type]): BreakChoice[] => {
    const source = type.adSourceId === null ? null : (programme.adSources[type.adSourceId]?.name ?? "another planner");
    const note = type.archived
      ? "Put away: nothing is planned in it"
      : source === null
        ? null
        : `Filled by ${source}: no campaign plays in it`;
    return note === null || chosen.includes(id) ? [{ id, name: type.name, note }] : [];
  });
  const gone = chosen
    .filter((id) => programme.breakTypes[id] === undefined)
    .map((id): BreakChoice => ({ id, name: "A break type that is gone", note: null }));
  return [...known.toSorted((a, b) => a.name.localeCompare(b.name)), ...gone];
}

export interface Choice {
  value: string;
  label: string;
}

const PLACES: readonly Choice[] = [
  { value: "any", label: "Any place" },
  { value: "first", label: "First in the break" },
  { value: "second", label: "Second in the break" },
  { value: "last", label: "Last in the break" },
];

const SPREADS: readonly Choice[] = [
  { value: "even", label: "Spread evenly over its hours" },
  { value: "random", label: "In hours drawn by lot" },
  { value: EVERY_HOUR, label: "Once in every hour it names" },
];

/** The choices of a list, with the one the rule has when this page does not know it yet. */
const withUnknown = (choices: readonly Choice[], value: string, label: string): Choice[] =>
  choices.some((choice) => choice.value === value) ? [...choices] : [...choices, { value, label }];

export const placeChoices = (place: string): Choice[] =>
  withUnknown(PLACES, place, "A place this page does not know yet");

export const spreadChoices = (spread: string): Choice[] =>
  withUnknown(SPREADS, spread, "A way this page does not know yet");

export const WEEKS_CHOICES: readonly { value: TypedWeeks; label: string }[] = [
  { value: "all", label: "Every week" },
  { value: "even", label: "Even weeks" },
  { value: "odd", label: "Odd weeks" },
  { value: "cycle", label: "One week of a cycle" },
];

export const weeksAsked = (value: string): TypedWeeks =>
  WEEKS_CHOICES.find((choice) => choice.value === value)?.value ?? "all";

/** Under the weeks: what the choice means. */
export function weeksSaid(typed: Pick<TypedRule, "weeks">): string | null {
  if (typed.weeks === "even" || typed.weeks === "odd") return "By the number of the week in the year.";
  if (typed.weeks === "cycle") return "Counted from the week the campaign starts in.";
  return null;
}

const PLACE_NAMES: Readonly<Record<string, string>> = { first: "first", second: "second", last: "last" };

const quoted = (name: string): string => `“${name}”`;

/**
 * Under the place: what asking for one comes to. A break has one of each, so the planner looks
 * for a break where it is free, and gives the wish up where none is.
 */
export function placeSaid(typed: Pick<TypedRule, "place">): string {
  const place = PLACE_NAMES[typed.place];
  if (place === undefined) return "Where in the break its spot stands.";
  return `A break has one ${place} place. Where another spot has it, this one stands where there is room, and the break says so.`;
}

/** Which of the rule's break types offer no place like the one it asks for; null when all do. */
export function placeMissing(
  typed: Pick<TypedRule, "place" | "breakTypes">,
  programme: Pick<Programme, "breakTypes">,
): string | null {
  const place = PLACE_NAMES[typed.place];
  if (place === undefined) return null;
  const without = Object.entries(programme.breakTypes)
    .filter(([id, type]) =>
      typed.breakTypes.length === 0 ? !type.archived && type.adSourceId === null : typed.breakTypes.includes(id),
    )
    .filter(([, type]) => !type.positions.includes(typed.place))
    .map(([, type]) => quoted(type.name))
    .toSorted((a, b) => a.localeCompare(b));
  if (without.length === 0) return null;
  return `${listed(without)} ${without.length === 1 ? "has" : "have"} no ${place} place to ask for: there its spot stands where there is room.`;
}

// ---------- What it comes to ----------

const sum = (numbers: readonly number[]): number => numbers.reduce((total, one) => total + one, 0);

/** Beside the plays: what they come to in a week it runs in; null while a field cannot be read. */
export function aWeekSaid(typed: TypedRule): string | null {
  if (typed.spread === EVERY_HOUR) {
    return `Once in every hour it names: ${counted(sum(namedADay(typed)), "play", "plays")} a week.`;
  }
  const plays = typed.plays.map(playsOf);
  if (plays.includes(null)) return null;
  return `${counted(sum(plays.map((count) => count ?? 0)), "play", "plays")} a week.`;
}

/** Beside the hours: how many are named. */
export function hoursSaid(typed: Pick<TypedRule, "hours" | "sameHours">): string {
  const named = namedADay(typed);
  if (typed.sameHours) return `${counted(named[0] ?? 0, "hour", "hours")} a day.`;
  return `${counted(sum(named), "hour", "hours")} of the week.`;
}

// ---------- Where the station has a break for it ----------

/**
 * The hours of the normal week whose clock has a break the rule may play in, Monday 00:00
 * first: a break of a type that Tinbox plans from campaigns, and one of the rule's own types
 * when it names any. Special days are not looked at.
 */
export function breakHours(
  programme: Pick<Programme, "clocks" | "dayTemplates" | "week" | "breakTypes">,
  chosen: readonly string[],
): boolean[] {
  const may = (id: string): boolean => {
    const type = programme.breakTypes[id];
    if (type === undefined || type.archived || type.adSourceId !== null) return false;
    return chosen.length === 0 || chosen.includes(id);
  };
  const withBreak = new Set(
    programme.clocks
      .filter((clock) => clock.elements.some((element) => element.kind === "break" && may(element.breakTypeId)))
      .map((clock) => clock.id),
  );
  const templates = new Map(programme.dayTemplates.map((template) => [template.id, template]));
  return Array.from({ length: WEEK_HOURS }, (_, at) => {
    const templateId = programme.week[Math.floor(at / DAY_HOURS)] ?? null;
    const clockId = templateId === null ? null : (templates.get(templateId)?.hours[at % DAY_HOURS] ?? null);
    return clockId !== null && withBreak.has(clockId);
  });
}

/** The days the rule plays on. While none says so yet, every day may. */
function playingDays(typed: TypedRule): boolean[] {
  if (typed.spread === EVERY_HOUR) return SHORT_DAYS.map(() => true);
  const plays = typed.plays.map((text) => (playsOf(text) ?? 0) > 0);
  return plays.includes(true) ? plays : SHORT_DAYS.map(() => true);
}

/**
 * The hours the form marks as without a break for the rule, day by day. Where one day stands
 * for all, an hour is marked when no day it plays on has a break in it.
 */
export function hoursWithout(typed: TypedRule, has: readonly boolean[]): boolean[][] {
  const plays = playingDays(typed);
  const lacks = (day: number, hour: number): boolean => !(has[day * DAY_HOURS + hour] ?? false);
  const onNoDay = Array.from({ length: DAY_HOURS }, (_, hour) =>
    DAY_NUMBERS.every((day) => !(plays[day] ?? false) || lacks(day, hour)),
  );
  return DAY_NUMBERS.map((day) =>
    typed.sameHours ? onNoDay : Array.from({ length: DAY_HOURS }, (_, hour) => lacks(day, hour)),
  );
}

/**
 * Under the hours: the hours the rule names, on days it plays, in which the week's clocks have
 * no break it may play in. Its plays there find no place. Null when every hour has one.
 */
export function noBreakSaid(typed: TypedRule, has: readonly boolean[]): string | null {
  const plays = playingDays(typed);
  const lacking = SHORT_DAYS.map((_, day) =>
    (plays[day] ?? false)
      ? dayHours(typed, day).flatMap((named, hour) => (named && !(has[day * DAY_HOURS + hour] ?? false) ? [hour] : []))
      : [],
  );
  const named = sum(SHORT_DAYS.map((_, day) => ((plays[day] ?? false) ? (namedADay(typed)[day] ?? 0) : 0)));
  const count = sum(lacking.map((hours) => hours.length));
  if (count === 0) return null;
  if (count === named) {
    return "As the week's clocks stand, none of the hours it names has a break it may play in: its plays would find no place.";
  }
  const days = lacking.flatMap((hours, day) => (hours.length === 0 ? [] : [{ day, said: hourList(hours) }]));
  const [first] = days;
  const everyDay =
    first !== undefined && days.length === plays.filter(Boolean).length && days.every((one) => one.said === first.said);
  const where = everyDay
    ? `${first.said}${days.length === 1 ? "" : " on every day it plays"}`
    : days.map((one) => `${SHORT_DAYS[one.day] ?? ""} ${one.said}`).join(", ");
  return `As the week's clocks stand, ${counted(count, "hour it names has", "hours it names have")} no break it may play in: ${where}.`;
}

// ---------- Who may, and the words of the buttons ----------

interface Rights {
  stations: readonly { id: string; permissions: readonly string[] }[];
}

/** Why somebody who may change the campaign may not give it a rule at this station; null when they may. */
export function addRefused(home: Rights, station: { id: string; name: string }): string | null {
  const here = home.stations.find((one) => one.id === station.id);
  if (here?.permissions.includes(PLAN_ADS) === true) return null;
  return `A rule here takes the right to plan the ads of ${station.name}.`;
}

/** What the form is called: by the number the page gives the rule, or as a new one. */
export const ruleFormName = (nr: number | null): string => (nr === null ? "New rule" : `Change rule ${nr}`);

export const ruleSaveWords = (isNew: boolean, saving: boolean): string =>
  isNew ? (saving ? "Adding the rule…" : "Add the rule") : saving ? "Saving…" : "Save the rule";

/** Said when the rule the form is about is not the campaign's any more. */
export const RULE_GONE =
  "This rule is not the campaign's any more: somebody took it away. Leave the form; the page shows the rules as they are now.";

/** What is asked before a rule is taken away. */
export const dropRuleWords = (nr: number, stationName: string): Asked => ({
  question: `Take rule ${nr} away?`,
  said: `Its plays to come leave the breaks of ${stationName}, and the campaign is planned again. What aired stays in the reports.`,
  yes: "Take it away",
  doing: "Taking it away…",
});
