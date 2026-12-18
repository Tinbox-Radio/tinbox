import type { Campaign, CampaignBody, CampaignRule } from "../api/ads.ts";
import type { Programme } from "../api/programme.ts";
import { bodyOfCampaign, PLAN_ADS } from "./campaign-form-words.ts";
import { hourList } from "./campaign-words.ts";
import type { Asked } from "./clock-form-words.ts";
import { listed, say, type Lang, type Said } from "./language.ts";
import { counted } from "./words.ts";

/**
 * The words and rules of the form that says what a campaign asks of a station, its airing plan
 * (`src/routes/ads-rule-form.tsx`): how often it plays on each day of the week, in which hours,
 * in which ad breaks and where in them, how its plays are spread, and in which weeks. The API
 * and the code call an airing plan a rule; a person reads "airing plan" / "uitzendplan".
 *
 * An airing plan is not saved by itself: the campaign is sent whole, with this one in the place
 * of the one it was, or added to the others.
 */

/** A rule as it is sent with its campaign: a new one has no id yet. */
export type RuleBody = CampaignBody["rules"][number];

const DAY_NAMES: Readonly<Record<Lang, readonly string[]>> = {
  en: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  nl: ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"],
};
const SHORT_NAMES: Readonly<Record<Lang, readonly string[]>> = {
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  nl: ["ma", "di", "wo", "do", "vr", "za", "zo"],
};

/** The days of the week, Monday first: by name, and short. */
export const weekDays = (lang: Lang): { name: string; short: string }[] =>
  DAY_NAMES[lang].map((name, day) => ({ name, short: SHORT_NAMES[lang][day] ?? name }));

/** Seven of anything, one per day of the week. */
const SHORT_DAYS = SHORT_NAMES.en;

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

/** An airing plan that says nothing yet: no play, no hour, any ad break, every week. */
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

/**
 * The hours in which the station has an ad break for the plan (`breakHours`). With the same hours
 * every day, an hour that has one on any day is named.
 */
export function withBreakHours(typed: TypedRule, has: readonly boolean[]): TypedRule {
  if (!typed.sameHours) return { ...typed, hours: Array.from({ length: WEEK_HOURS }, (_, at) => has[at] ?? false) };
  const any = Array.from({ length: DAY_HOURS }, (_, hour) => DAY_NUMBERS.some((day) => has[day * DAY_HOURS + hour]));
  return { ...typed, hours: Array.from({ length: WEEK_HOURS }, (_, at) => any[at % DAY_HOURS] ?? false) };
}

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
 * What stops an airing plan from being sent. One that plays once in every hour it names needs
 * no plays a day: its hours say how often.
 */
export function ruleProblems(typed: TypedRule, lang: Lang): RuleProblems {
  const problems: RuleProblems = {};
  const everyHour = typed.spread === EVERY_HOUR;
  const plays = typed.plays.map(playsOf);
  if (!everyHour) {
    if (plays.includes(null)) {
      problems.plays = say(lang, {
        en: `Plays a day are whole numbers from 0 to ${MOST_PLAYS}.`,
        nl: `Uitzendingen per dag zijn gehele getallen van 0 tot ${MOST_PLAYS}.`,
      });
    } else if (plays.every((count) => count === 0)) {
      problems.plays = say(lang, {
        en: "Say how often it plays: no day has a play yet.",
        nl: "Zeg hoe vaak ze speelt: nog geen enkele dag heeft een uitzending.",
      });
    }
  }
  const named = namedADay(typed);
  if (named.every((count) => count === 0)) {
    problems.hours = everyHour
      ? say(lang, { en: "Name the hours it plays in.", nl: "Duid de uren aan waarin ze speelt." })
      : say(lang, { en: "Name the hours it may play in.", nl: "Duid de uren aan waarin ze mag spelen." });
  } else if (!everyHour) {
    const without = DAY_NAMES[lang].filter((_, day) => (plays[day] ?? 0) > 0 && named[day] === 0);
    if (without.length > 0) {
      const days = listed(lang, without);
      problems.hours =
        without.length === 1
          ? say(lang, { en: `${days} plays but names no hour.`, nl: `Op ${days} speelt ze, maar zonder uur.` })
          : say(lang, { en: `${days} play but name no hour.`, nl: `Op ${days} speelt ze, maar zonder uur.` });
    }
  }
  if (typed.weeks === "cycle") {
    const length = wholeOf(typed.cycleLength);
    const week = wholeOf(typed.cycleWeek);
    if (length === null || length < 2 || length > MOST_CYCLE) {
      problems.cycle = say(lang, {
        en: `A cycle is 2 to ${MOST_CYCLE} weeks long.`,
        nl: `Een cyclus duurt 2 tot ${MOST_CYCLE} weken.`,
      });
    } else if (week === null || week < 1 || week > length) {
      problems.cycle = say(lang, {
        en: `The week that plays is one of the cycle's: 1 to ${length}.`,
        nl: `De week die speelt, is een van de cyclus: 1 tot ${length}.`,
      });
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
  /** Why a campaign's spots do not play in it, for one that the airing plan names all the same. */
  note: string | null;
}

/**
 * The break types an airing plan may name: those Tinbox plans from campaigns. One that the plan
 * names already stays on offer with why nothing plays in it: it is archived, or another
 * planner's file fills it.
 */
export function breakChoices(
  programme: Pick<Programme, "breakTypes" | "adSources">,
  chosen: readonly string[],
  lang: Lang,
): BreakChoice[] {
  const known = Object.entries(programme.breakTypes).flatMap(([id, type]): BreakChoice[] => {
    const source =
      type.adSourceId === null
        ? null
        : (programme.adSources[type.adSourceId]?.name ??
          say(lang, { en: "another planner", nl: "een andere planner" }));
    const note = type.archived
      ? say(lang, { en: "Archived: nothing is planned in it", nl: "Gearchiveerd: er wordt niets in ingepland" })
      : source === null
        ? null
        : say(lang, {
            en: `Filled by ${source}: no campaign plays in it`,
            nl: `Gevuld door ${source}: geen campagne speelt erin`,
          });
    return note === null || chosen.includes(id) ? [{ id, name: type.name, note }] : [];
  });
  const gone = chosen
    .filter((id) => programme.breakTypes[id] === undefined)
    .map((id): BreakChoice => ({
      id,
      name: say(lang, { en: "A break type that is gone", nl: "Een bloktype dat er niet meer is" }),
      note: null,
    }));
  return [...known.toSorted((a, b) => a.name.localeCompare(b.name)), ...gone];
}

export interface Choice {
  value: string;
  label: string;
}

const PLACES: readonly { value: string; label: Said }[] = [
  { value: "any", label: { en: "Any place", nl: "Om het even waar" } },
  { value: "first", label: { en: "First in the ad break", nl: "Eerste in het reclameblok" } },
  { value: "second", label: { en: "Second in the ad break", nl: "Tweede in het reclameblok" } },
  { value: "last", label: { en: "Last in the ad break", nl: "Laatste in het reclameblok" } },
];

const SPREADS: readonly { value: string; label: Said }[] = [
  { value: "even", label: { en: "Spread evenly over its hours", nl: "Gelijk gespreid over zijn uren" } },
  { value: "random", label: { en: "In hours drawn by lot", nl: "In uren die bij loting gekozen worden" } },
  { value: EVERY_HOUR, label: { en: "Once in every hour it names", nl: "Eén keer in elk uur dat het noemt" } },
];

/** The choices of a list, with the one the plan has when this page does not know it yet. */
const withUnknown = (
  choices: readonly { value: string; label: Said }[],
  value: string,
  label: Said,
  lang: Lang,
): Choice[] => {
  const said = choices.map((choice) => ({ value: choice.value, label: say(lang, choice.label) }));
  return choices.some((choice) => choice.value === value) ? said : [...said, { value, label: say(lang, label) }];
};

export const placeChoices = (place: string, lang: Lang): Choice[] =>
  withUnknown(
    PLACES,
    place,
    { en: "A place this page does not know yet", nl: "Een plaats die deze pagina nog niet kent" },
    lang,
  );

export const spreadChoices = (spread: string, lang: Lang): Choice[] =>
  withUnknown(
    SPREADS,
    spread,
    { en: "A way this page does not know yet", nl: "Een manier die deze pagina nog niet kent" },
    lang,
  );

const WEEKS: readonly { value: TypedWeeks; label: Said }[] = [
  { value: "all", label: { en: "Every week", nl: "Elke week" } },
  { value: "even", label: { en: "Even weeks", nl: "Even weken" } },
  { value: "odd", label: { en: "Odd weeks", nl: "Oneven weken" } },
  { value: "cycle", label: { en: "One week of a cycle", nl: "Eén week van een cyclus" } },
];

export const weeksChoices = (lang: Lang): { value: TypedWeeks; label: string }[] =>
  WEEKS.map((choice) => ({ value: choice.value, label: say(lang, choice.label) }));

export const weeksAsked = (value: string): TypedWeeks => WEEKS.find((choice) => choice.value === value)?.value ?? "all";

/** Under the weeks: what the choice means. */
export function weeksSaid(typed: Pick<TypedRule, "weeks">, lang: Lang): string | null {
  if (typed.weeks === "even" || typed.weeks === "odd") {
    return say(lang, { en: "By the number of the week in the year.", nl: "Volgens het weeknummer in het jaar." });
  }
  if (typed.weeks === "cycle") {
    return say(lang, {
      en: "Counted from the week the campaign starts in.",
      nl: "Geteld vanaf de week waarin de campagne start.",
    });
  }
  return null;
}

const PLACE_NAMES: Readonly<Record<string, Said>> = {
  first: { en: "first", nl: "eerste" },
  second: { en: "second", nl: "tweede" },
  last: { en: "last", nl: "laatste" },
};

const quoted = (name: string): string => `“${name}”`;

/**
 * Under the place: what asking for one comes to. An ad break has one of each, so the planner
 * looks for one where it is free, and gives the wish up where none is.
 */
export function placeSaid(typed: Pick<TypedRule, "place">, lang: Lang): string {
  const names = PLACE_NAMES[typed.place];
  if (names === undefined) {
    return say(lang, { en: "Where in the ad break its spot stands.", nl: "Waar in het reclameblok de spot staat." });
  }
  const place = say(lang, names);
  return say(lang, {
    en: `An ad break has one ${place} place. Where another spot has it, this one stands where there is room, and the ad break says so.`,
    nl: `Een reclameblok heeft één ${place} plaats. Waar een andere spot die heeft, staat deze waar er ruimte is, en het reclameblok zegt dat.`,
  });
}

/** Which of the plan's break types offer no place like the one it asks for; null when all do. */
export function placeMissing(
  typed: Pick<TypedRule, "place" | "breakTypes">,
  programme: Pick<Programme, "breakTypes">,
  lang: Lang,
): string | null {
  const names = PLACE_NAMES[typed.place];
  if (names === undefined) return null;
  const place = say(lang, names);
  const without = Object.entries(programme.breakTypes)
    .filter(([id, type]) =>
      typed.breakTypes.length === 0 ? !type.archived && type.adSourceId === null : typed.breakTypes.includes(id),
    )
    .filter(([, type]) => !type.positions.includes(typed.place))
    .map(([, type]) => quoted(type.name))
    .toSorted((a, b) => a.localeCompare(b));
  if (without.length === 0) return null;
  const types = listed(lang, without);
  return without.length === 1
    ? say(lang, {
        en: `${types} has no ${place} place to ask for: there its spot stands where there is room.`,
        nl: `${types} heeft geen ${place} plaats om te vragen: daar staat de spot waar er ruimte is.`,
      })
    : say(lang, {
        en: `${types} have no ${place} place to ask for: there its spot stands where there is room.`,
        nl: `${types} hebben geen ${place} plaats om te vragen: daar staat de spot waar er ruimte is.`,
      });
}

// ---------- What it comes to ----------

const sum = (numbers: readonly number[]): number => numbers.reduce((total, one) => total + one, 0);

/** Beside the plays: what they come to in a week it runs in; null while a field cannot be read. */
const playsWords = (count: number, lang: Lang): string =>
  say(lang, { en: counted(count, "play", "plays"), nl: counted(count, "uitzending", "uitzendingen") });

const hoursCounted = (count: number, lang: Lang): string =>
  say(lang, { en: counted(count, "hour", "hours"), nl: counted(count, "uur", "uren") });

export function aWeekSaid(typed: TypedRule, lang: Lang): string | null {
  if (typed.spread === EVERY_HOUR) {
    const plays = playsWords(sum(namedADay(typed)), lang);
    return say(lang, {
      en: `Once in every hour it names: ${plays} a week.`,
      nl: `Eén keer in elk aangeduid uur: ${plays} per week.`,
    });
  }
  const plays = typed.plays.map(playsOf);
  if (plays.includes(null)) return null;
  const week = playsWords(sum(plays.map((count) => count ?? 0)), lang);
  return say(lang, { en: `${week} a week.`, nl: `${week} per week.` });
}

/** Beside the hours: how many are named. */
export function hoursSaid(typed: Pick<TypedRule, "hours" | "sameHours">, lang: Lang): string {
  const named = namedADay(typed);
  if (typed.sameHours) {
    const hours = hoursCounted(named[0] ?? 0, lang);
    return say(lang, { en: `${hours} a day.`, nl: `${hours} per dag.` });
  }
  const hours = hoursCounted(sum(named), lang);
  return say(lang, { en: `${hours} of the week.`, nl: `${hours} van de week.` });
}

// ---------- Where the station has a break for it ----------

/**
 * The hours of the normal week whose clock has an ad break the plan may play in, Monday 00:00
 * first: one of a type that Tinbox plans from campaigns, and one of the plan's own types when it
 * names any. Special days are not looked at.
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
 * Under the hours: the hours the plan names, on days it plays, in which the week's clocks have
 * no ad break it may play in. Its plays there find no place. Null when every hour has one.
 */
export function noBreakSaid(typed: TypedRule, has: readonly boolean[], lang: Lang): string | null {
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
    return say(lang, {
      en: "As the week's clocks stand, none of the hours it names has an ad break it may play in: its plays would find no place.",
      nl: "Zoals de klokken van de week nu staan, heeft geen van de aangeduide uren een reclameblok waarin ze mag spelen: haar uitzendingen vinden geen plaats.",
    });
  }
  const days = lacking.flatMap((hours, day) => (hours.length === 0 ? [] : [{ day, said: hourList(hours) }]));
  const [first] = days;
  const everyDay =
    first !== undefined && days.length === plays.filter(Boolean).length && days.every((one) => one.said === first.said);
  const where = everyDay
    ? `${first.said}${days.length === 1 ? "" : say(lang, { en: " on every day it plays", nl: " op elke dag dat ze speelt" })}`
    : days.map((one) => `${SHORT_NAMES[lang][one.day] ?? ""} ${one.said}`).join(", ");
  return say(lang, {
    en: `As the week's clocks stand, ${counted(count, "hour it names has", "hours it names have")} no ad break it may play in: ${where}.`,
    nl: `Zoals de klokken van de week nu staan, ${counted(count, "aangeduid uur heeft", "aangeduide uren hebben")} geen reclameblok waarin ze mag spelen: ${where}.`,
  });
}

// ---------- Who may, and the words of the buttons ----------

interface Rights {
  stations: readonly { id: string; permissions: readonly string[] }[];
}

/** Why somebody who may change the campaign may not give it an airing plan at this station; null when they may. */
export function addRefused(home: Rights, station: { id: string; name: string }, lang: Lang = "en"): string | null {
  const here = home.stations.find((one) => one.id === station.id);
  if (here?.permissions.includes(PLAN_ADS) === true) return null;
  return say(lang, {
    en: `An airing plan here takes the right to plan the ads of ${station.name}.`,
    nl: `Voor een uitzendplan hier moet je de reclame van ${station.name} mogen plannen.`,
  });
}

/** What the form is called: by the number the page gives the airing plan, or as a new one. */
export const ruleFormName = (nr: number | null, lang: Lang): string =>
  nr === null
    ? say(lang, { en: "New airing plan", nl: "Nieuw uitzendplan" })
    : say(lang, { en: `Change airing plan ${nr}`, nl: `Uitzendplan ${nr} wijzigen` });

export const ruleSaveWords = (isNew: boolean, saving: boolean, lang: Lang): string =>
  isNew
    ? saving
      ? say(lang, { en: "Adding the airing plan…", nl: "Uitzendplan toevoegen…" })
      : say(lang, { en: "Add the airing plan", nl: "Uitzendplan toevoegen" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save the airing plan", nl: "Uitzendplan bewaren" });

/** Said when the airing plan the form is about is not the campaign's any more. */
export const ruleGone = (lang: Lang): string =>
  say(lang, {
    en: "This airing plan is not the campaign's any more: somebody took it away. Leave the form; the page shows the airing plans as they are now.",
    nl: "Dit uitzendplan hoort niet meer bij de campagne: iemand haalde het weg. Verlaat het formulier; de pagina toont de uitzendplannen zoals ze nu zijn.",
  });

/** What is asked before an airing plan is taken away. */
export const dropRuleWords = (nr: number, stationName: string, lang: Lang): Asked => ({
  question: say(lang, { en: `Take airing plan ${nr} away?`, nl: `Uitzendplan ${nr} weghalen?` }),
  said: say(lang, {
    en: `Its plays to come leave the ad breaks of ${stationName}, and the campaign is planned again. What aired stays in the reports.`,
    nl: `De komende uitzendingen verdwijnen uit de reclameblokken van ${stationName}, en de campagne wordt opnieuw ingepland. Wat uitgezonden is, blijft in de rapporten.`,
  }),
  yes: say(lang, { en: "Take it away", nl: "Weghalen" }),
  doing: say(lang, { en: "Taking it away…", nl: "Weghalen…" }),
});
