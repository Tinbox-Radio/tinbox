import { describe, expect, test } from "bun:test";
import type { Campaign, CampaignRule } from "../api/ads.ts";
import type { BreakType, Clock, ClockElement, Programme } from "../api/programme.ts";
import {
  ruleGone,
  addRefused,
  aWeekSaid,
  blankRule,
  breakChoices,
  breakHours,
  dayHours,
  dropRuleWords,
  hasRuleProblems,
  hoursSaid,
  hoursWithout,
  isRuleChanged,
  noBreakSaid,
  placeChoices,
  placeMissing,
  placeSaid,
  playsOf,
  ruleBodyOf,
  ruleFormName,
  ruleProblems,
  ruleSaveWords,
  spreadChoices,
  typedRuleOf,
  weeksAsked,
  weeksSaid,
  withAllHours,
  withBreakType,
  withHour,
  withoutRule,
  withRule,
  withSameHours,
  type TypedRule,
} from "./rule-form-words.ts";

/** The hours of the week as the API takes them: the named hours of each day, Monday first. */
const mask = (days: readonly (readonly number[])[]): string =>
  Array.from({ length: 168 }, (_, at) => ((days[Math.floor(at / 24)] ?? []).includes(at % 24) ? "1" : "0")).join("");

const everyDay = (hours: readonly number[]): string => mask(Array.from({ length: 7 }, () => hours));

const RULE: CampaignRule = {
  id: "crl_dune",
  stationId: "stn_dune",
  playsPerDay: [4, 4, 4, 4, 4, 2, 2],
  hours: everyDay([7, 8, 12, 17]),
  breakTypeIds: null,
  position: "any",
  spread: "even",
  weeks: { kind: "all" },
};

const SPRING: Campaign = {
  id: "cmp_spring",
  advertiserId: "adv_optician",
  name: "Spring collection",
  reference: "O-77",
  startsOn: "2027-01-04",
  endsOn: "2027-03-04",
  status: "planned",
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: [{ itemId: "itm_frames", share: 1, startsOn: null, endsOn: null }],
  rules: [RULE, { ...RULE, id: "crl_polder", stationId: "stn_polder", playsPerDay: [2, 2, 2, 2, 2, 2, 2] }],
};

const follow = { kind: "follow" } as const;
const slot = (): ClockElement => ({ kind: "category", categoryIds: ["hits"], start: follow });
const ads = (breakTypeId: string): ClockElement => ({ kind: "break", breakTypeId, start: follow });
const clock = (id: string, elements: ClockElement[]): Clock => ({
  id,
  name: id,
  archived: false,
  elements,
  updatedAt: "2026-12-09T08:00:00.000Z",
});
const type = (name: string, more: Partial<BreakType> = {}): BreakType => ({
  name,
  expectedMs: 60_000,
  lengthMs: 60_000,
  maxSpots: null,
  maxMs: null,
  positions: ["first", "second", "last"],
  opensWith: null,
  closesWith: null,
  adSourceId: null,
  archived: false,
  ...more,
});

/**
 * A station whose day clock has a break after the news and one mid-hour, whose night plays
 * music only and whose network hour has a break another planner fills. Weekdays play the day
 * clock from six to midnight, the weekend from eight to eight; Sunday at noon is the network's.
 */
const STATION: Pick<Programme, "clocks" | "dayTemplates" | "week" | "breakTypes" | "adSources"> = {
  clocks: [
    clock("day", [ads("top"), slot(), ads("mid"), slot()]),
    clock("night", [slot(), slot()]),
    clock("network", [ads("net"), slot()]),
    clock("late", [ads("old"), slot()]),
  ],
  dayTemplates: [
    { id: "weekday", name: "Weekday", hours: Array.from({ length: 24 }, (_, hour) => (hour < 6 ? "night" : "day")) },
    {
      id: "saturday",
      name: "Saturday",
      hours: Array.from({ length: 24 }, (_, hour) => (hour < 8 || hour >= 20 ? "night" : "day")),
    },
    {
      id: "sunday",
      name: "Sunday",
      hours: Array.from({ length: 24 }, (_, hour) =>
        hour === 12 ? "network" : hour === 23 ? "late" : hour < 8 || hour >= 20 ? "night" : "day",
      ),
    },
  ],
  week: ["weekday", "weekday", "weekday", "weekday", "weekday", "saturday", "sunday"],
  breakTypes: {
    top: type("After the news"),
    mid: type("Mid-hour", { positions: ["last"] }),
    net: type("Network", { adSourceId: "feed" }),
    old: type("Late night", { archived: true }),
  },
  adSources: { feed: { name: "Network ads", format: "onair_spots" } },
};

const typed = (more: Partial<TypedRule> = {}): TypedRule => ({ ...typedRuleOf(RULE), ...more });

describe("the form as it opens", () => {
  test("a new rule says nothing yet", () => {
    const blank = blankRule();
    expect(blank).toMatchObject({
      plays: ["", "", "", "", "", "", ""],
      sameHours: true,
      breakTypes: [],
      place: "any",
      spread: "even",
      weeks: "all",
    });
    expect(blank.hours).toHaveLength(168);
    expect(blank.hours.includes(true)).toBe(false);
  });

  test("a rule opens as it is, with one day standing for all when every day names the same hours", () => {
    const opened = typedRuleOf(RULE);
    expect(opened.plays).toEqual(["4", "4", "4", "4", "4", "2", "2"]);
    expect(opened.sameHours).toBe(true);
    expect(dayHours(opened, 6).flatMap((named, hour) => (named ? [hour] : []))).toEqual([7, 8, 12, 17]);
    expect(isRuleChanged(RULE, opened)).toBe(false);
  });

  test("a rule whose days differ opens day by day, and a cycle with its numbers", () => {
    const odd: CampaignRule = {
      ...RULE,
      hours: mask([[7], [7], [7], [7], [7], [10, 11], []]),
      breakTypeIds: ["mid", "top"],
      position: "first",
      spread: "random",
      weeks: { kind: "cycle", length: 4, week: 3 },
    };
    const opened = typedRuleOf(odd);
    expect(opened).toMatchObject({
      sameHours: false,
      breakTypes: ["mid", "top"],
      place: "first",
      spread: "random",
      weeks: "cycle",
      cycleLength: "4",
      cycleWeek: "3",
    });
    expect(isRuleChanged(odd, opened)).toBe(false);
    expect(ruleBodyOf(opened, odd.stationId, odd.id)).toEqual(odd);
  });
});

describe("the hours", () => {
  test("a tick is every day's while one day stands for all, and one day's when each has its own", () => {
    const same = withHour(typed(), 2, 9);
    expect(dayHours(same, 0)[9]).toBe(true);
    expect(dayHours(same, 6)[9]).toBe(true);
    expect(dayHours(withHour(same, 5, 9), 3)[9]).toBe(false);

    const own = withHour(withSameHours(typed(), false), 2, 9);
    expect(dayHours(own, 2)[9]).toBe(true);
    expect(dayHours(own, 3)[9]).toBe(false);
    expect(ruleBodyOf(own, "stn_dune").hours).toBe(
      mask([
        [7, 8, 12, 17],
        [7, 8, 12, 17],
        [7, 8, 9, 12, 17],
        [7, 8, 12, 17],
        [7, 8, 12, 17],
        [7, 8, 12, 17],
        [7, 8, 12, 17],
      ]),
    );
  });

  test("going back to the same hours, every day takes those of the first day that names one", () => {
    const own = typedRuleOf({ ...RULE, hours: mask([[], [10, 11], [12], [], [], [], []]) });
    expect(own.sameHours).toBe(false);
    const same = withSameHours(own, true);
    expect(same.sameHours).toBe(true);
    expect(ruleBodyOf(same, "stn_dune").hours).toBe(everyDay([10, 11]));
    expect(withSameHours(blankRule(), true).hours.includes(true)).toBe(false);
  });

  test("every hour or none, and how many are named", () => {
    expect(hoursSaid(typed(), "en")).toBe("4 hours a day.");
    expect(hoursSaid(withAllHours(typed(), true), "en")).toBe("24 hours a day.");
    expect(hoursSaid(withAllHours(typed(), false), "en")).toBe("0 hours a day.");
    expect(hoursSaid(withHour(typed(), 0, 7), "en")).toBe("3 hours a day.");
    expect(hoursSaid(withHour(withSameHours(typed(), false), 0, 7), "en")).toBe("27 hours of the week.");
    expect(hoursSaid(withHour(withSameHours(blankRule(), false), 0, 7), "en")).toBe("1 hour of the week.");
  });
});

describe("what is wrong with a rule", () => {
  test("a rule as it is saved has nothing wrong", () => {
    expect(ruleProblems(typed(), "en")).toEqual({});
    expect(hasRuleProblems({})).toBe(false);
  });

  test("a new rule needs plays and hours", () => {
    const problems = ruleProblems(blankRule(), "en");
    expect(problems).toEqual({
      plays: "Say how often it plays: no day has a play yet.",
      hours: "Name the hours it may play in.",
    });
    expect(hasRuleProblems(problems)).toBe(true);
  });

  test("plays a day are whole numbers the API takes; an empty field is a day without a play", () => {
    expect(playsOf("")).toBe(0);
    expect(playsOf(" 12 ")).toBe(12);
    expect(playsOf("500")).toBe(500);
    expect(playsOf("501")).toBeNull();
    expect(playsOf("2.5")).toBeNull();
    expect(playsOf("-1")).toBeNull();
    expect(playsOf("four")).toBeNull();
    expect(ruleProblems(typed({ plays: ["4", "", "", "", "", "", ""] }), "en")).toEqual({});
    expect(ruleProblems(typed({ plays: ["4", "x", "", "", "", "", ""] }), "en")).toEqual({
      plays: "Plays a day are whole numbers from 0 to 500.",
    });
  });

  test("a day that plays names an hour", () => {
    const own = typedRuleOf({ ...RULE, hours: mask([[7], [], [7], [7], [7], [], [7]]) });
    expect(ruleProblems(own, "en")).toEqual({ hours: "Tuesday and Saturday play but name no hour." });
    expect(ruleProblems({ ...own, plays: ["4", "0", "4", "4", "4", "", "2"] }, "en")).toEqual({});
    expect(ruleProblems({ ...own, plays: ["4", "0", "4", "4", "4", "1", "2"] }, "en")).toEqual({
      hours: "Saturday plays but names no hour.",
    });
  });

  test("once in every hour needs hours and no plays", () => {
    expect(ruleProblems({ ...blankRule(), spread: "every_hour" }, "en")).toEqual({
      hours: "Name the hours it plays in.",
    });
    const hourly = { ...withHour(blankRule(), 0, 8), spread: "every_hour", plays: ["x", "", "", "", "", "", ""] };
    expect(ruleProblems(hourly, "en")).toEqual({});
    expect(ruleBodyOf(hourly, "stn_dune").playsPerDay).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  test("a cycle is two weeks or more, and the week that plays is one of them", () => {
    const cycle = (cycleLength: string, cycleWeek: string) =>
      ruleProblems(typed({ weeks: "cycle", cycleLength, cycleWeek }), "en");
    expect(cycle("4", "4")).toEqual({});
    expect(cycle("2", "1")).toEqual({});
    expect(cycle("1", "1")).toEqual({ cycle: "A cycle is 2 to 52 weeks long." });
    expect(cycle("53", "1")).toEqual({ cycle: "A cycle is 2 to 52 weeks long." });
    expect(cycle("", "1")).toEqual({ cycle: "A cycle is 2 to 52 weeks long." });
    expect(cycle("4", "5")).toEqual({ cycle: "The week that plays is one of the cycle's: 1 to 4." });
    expect(cycle("4", "0")).toEqual({ cycle: "The week that plays is one of the cycle's: 1 to 4." });
    // What is typed for a cycle says nothing while the rule runs in every week.
    expect(ruleProblems(typed({ weeks: "even", cycleLength: "x", cycleWeek: "" }), "en")).toEqual({});
  });
});

describe("the rule as it is sent", () => {
  test("a new rule has no id; any break is null; a cycle carries its numbers", () => {
    const body = ruleBodyOf(
      typed({ plays: ["3", "", "1", "", "", "", ""], weeks: "cycle", cycleLength: "3", cycleWeek: "2" }),
      "stn_polder",
    );
    expect(body).toEqual({
      stationId: "stn_polder",
      playsPerDay: [3, 0, 1, 0, 0, 0, 0],
      hours: RULE.hours,
      breakTypeIds: null,
      position: "any",
      spread: "even",
      weeks: { kind: "cycle", length: 3, week: 2 },
    });
    expect("id" in body).toBe(false);
    expect(ruleBodyOf(withBreakType(typed(), "top", true), "stn_dune", "crl_dune")).toMatchObject({
      id: "crl_dune",
      breakTypeIds: ["top"],
      weeks: { kind: "all" },
    });
  });

  test("break types are ticked once and unticked again", () => {
    const one = withBreakType(withBreakType(typed(), "top", true), "top", true);
    expect(one.breakTypes).toEqual(["top"]);
    expect(withBreakType(withBreakType(one, "mid", true), "top", false).breakTypes).toEqual(["mid"]);
  });

  test("a form that says what the rule says has changed nothing", () => {
    const named: CampaignRule = { ...RULE, breakTypeIds: ["top", "mid"] };
    expect(isRuleChanged(named, { ...typedRuleOf(named), breakTypes: ["mid", "top"] })).toBe(false);
    expect(isRuleChanged(named, { ...typedRuleOf(named), breakTypes: ["mid"] })).toBe(true);
    expect(isRuleChanged(RULE, typed({ plays: ["4", "4", "4", "4", "4", "2", "02"] }))).toBe(false);
    expect(isRuleChanged(RULE, typed({ plays: ["4", "4", "4", "4", "4", "2", "3"] }))).toBe(true);
    expect(isRuleChanged(RULE, withHour(typed(), 0, 9))).toBe(true);
    expect(isRuleChanged(RULE, typed({ place: "last" }))).toBe(true);
    expect(isRuleChanged(RULE, typed({ spread: "random" }))).toBe(true);
    expect(isRuleChanged(RULE, typed({ weeks: "odd" }))).toBe(true);
    expect(isRuleChanged(RULE, typed({ cycleLength: "9" }))).toBe(false);
    // The plays a day of a rule that plays once in every hour say nothing.
    const hourly: CampaignRule = { ...RULE, spread: "every_hour" };
    expect(isRuleChanged(hourly, { ...typedRuleOf(hourly), plays: ["", "", "", "", "", "", ""] })).toBe(false);
  });

  test("the campaign is sent whole: with the rule in its place, after the others, or without it", () => {
    const changed = ruleBodyOf(typed({ place: "first" }), "stn_dune", "crl_dune");
    const body = withRule(SPRING, changed);
    expect(body.rules.map((rule) => [rule.id, rule.position])).toEqual([
      ["crl_dune", "first"],
      ["crl_polder", "any"],
    ]);
    expect(body).toMatchObject({ name: "Spring collection", cancelled: false, spots: SPRING.spots });

    const added = withRule(SPRING, ruleBodyOf(typed(), "stn_dune"));
    expect(added.rules.map((rule) => rule.id)).toEqual(["crl_dune", "crl_polder", undefined]);

    const cancelled: Campaign = { ...SPRING, status: "cancelled", cancelledAt: "2026-12-01T08:00:00.000Z" };
    const without = withoutRule(cancelled, "crl_dune");
    expect(without.rules.map((rule) => rule.id)).toEqual(["crl_polder"]);
    expect(without.cancelled).toBe(true);
    expect(withoutRule(SPRING, "crl_gone").rules).toHaveLength(2);
  });
});

describe("what the form offers", () => {
  test("the break types Tinbox plans, by name; one the rule names stays with why nothing plays in it", () => {
    expect(breakChoices(STATION, [], "en")).toEqual([
      { id: "top", name: "After the news", note: null },
      { id: "mid", name: "Mid-hour", note: null },
    ]);
    expect(breakChoices(STATION, ["net", "old", "gone"], "en")).toEqual([
      { id: "top", name: "After the news", note: null },
      { id: "old", name: "Late night", note: "Archived: nothing is planned in it" },
      { id: "mid", name: "Mid-hour", note: null },
      { id: "net", name: "Network", note: "Filled by Network ads: no campaign plays in it" },
      { id: "gone", name: "A break type that is gone", note: null },
    ]);
    expect(breakChoices({ ...STATION, adSources: {} }, ["net"], "en").find((one) => one.id === "net")?.note).toBe(
      "Filled by another planner: no campaign plays in it",
    );
  });

  test("places, spreads and weeks, with whatever the rule has that this page does not know", () => {
    expect(placeChoices("any", "en").map((choice) => choice.value)).toEqual(["any", "first", "second", "last"]);
    expect(placeChoices("middle", "en").at(-1)).toEqual({
      value: "middle",
      label: "A place this page does not know yet",
    });
    expect(spreadChoices("even", "en").map((choice) => choice.label)).toEqual([
      "Spread evenly over its hours",
      "In hours drawn by lot",
      "Once in every hour it names",
    ]);
    expect(spreadChoices("in_waves", "en").at(-1)).toEqual({
      value: "in_waves",
      label: "A way this page does not know yet",
    });
    expect(weeksAsked("odd")).toBe("odd");
    expect(weeksAsked("sometimes")).toBe("all");
    expect(weeksSaid({ weeks: "all" }, "en")).toBeNull();
    expect(weeksSaid({ weeks: "even" }, "en")).toBe("By the number of the week in the year.");
    expect(weeksSaid({ weeks: "cycle" }, "en")).toBe("Counted from the week the campaign starts in.");
  });

  test("a place is said, and which break types have none like it", () => {
    expect(placeSaid({ place: "any" }, "en")).toBe("Where in the ad break its spot stands.");
    expect(placeSaid({ place: "last" }, "en")).toBe(
      "An ad break has one last place. Where another spot has it, this one stands where there is room, and the ad break says so.",
    );
    expect(placeMissing({ place: "any", breakTypes: [] }, STATION, "en")).toBeNull();
    expect(placeMissing({ place: "last", breakTypes: [] }, STATION, "en")).toBeNull();
    expect(placeMissing({ place: "first", breakTypes: [] }, STATION, "en")).toBe(
      "“Mid-hour” has no first place to ask for: there its spot stands where there is room.",
    );
    expect(placeMissing({ place: "first", breakTypes: ["top"] }, STATION, "en")).toBeNull();
    expect(placeMissing({ place: "middle", breakTypes: ["top"] }, STATION, "en")).toBeNull();
    const narrow = {
      ...STATION,
      breakTypes: { ...STATION.breakTypes, top: type("After the news", { positions: [] }) },
    };
    expect(placeMissing({ place: "second", breakTypes: ["mid", "top"] }, narrow, "en")).toBe(
      "“After the news” and “Mid-hour” have no second place to ask for: there its spot stands where there is room.",
    );
  });

  test("what the plays come to in a week", () => {
    expect(aWeekSaid(typed(), "en")).toBe("24 plays a week.");
    expect(aWeekSaid(typed({ plays: ["1", "", "", "", "", "", ""] }), "en")).toBe("1 play a week.");
    expect(aWeekSaid(typed({ plays: ["x", "", "", "", "", "", ""] }), "en")).toBeNull();
    expect(aWeekSaid(typed({ spread: "every_hour" }), "en")).toBe("Once in every hour it names: 28 plays a week.");
  });
});

/** The hours of one day of a week of hours that are so. */
const hoursOn = (has: readonly boolean[], day: number): number[] =>
  has.slice(day * 24, day * 24 + 24).flatMap((one, hour) => (one ? [hour] : []));
const from = (first: number, last: number): number[] => Array.from({ length: last - first + 1 }, (_, at) => first + at);

describe("where the station has a break for it", () => {
  test("an hour has one when its clock has a break Tinbox plans, of the rule's types when it names any", () => {
    const any = breakHours(STATION, []);
    expect(any).toHaveLength(168);
    expect(hoursOn(any, 0)).toEqual(from(6, 23));
    expect(hoursOn(any, 5)).toEqual(from(8, 19));
    // Sunday at noon is another planner's, and its last hour has a break type that is put away.
    expect(hoursOn(any, 6)).toEqual([...from(8, 11), ...from(13, 19)]);
    expect(hoursOn(breakHours(STATION, ["net"]), 6)).toEqual([]);
    expect(hoursOn(breakHours(STATION, ["mid"]), 5)).toEqual(from(8, 19));
    const noMid = { ...STATION, clocks: [clock("day", [ads("top"), slot()]), clock("night", [slot()])] };
    expect(breakHours(noMid, ["mid"]).includes(true)).toBe(false);
    expect(breakHours({ ...STATION, week: [null, "gone", null, null, null, null, null] }, []).includes(true)).toBe(
      false,
    );
  });

  test("nothing is said while every hour it names has a break", () => {
    expect(noBreakSaid(typed(), breakHours(STATION, []), "en")).toBe(
      "As the week's clocks stand, 3 hours it names have no ad break it may play in: Sat 07, Sun 07 12.",
    );
    expect(noBreakSaid(withHour(typed(), 0, 7), breakHours(STATION, []), "en")).toBe(
      "As the week's clocks stand, 1 hour it names has no ad break it may play in: Sun 12.",
    );
    expect(noBreakSaid(withHour(withHour(typed(), 0, 7), 0, 12), breakHours(STATION, []), "en")).toBeNull();
    expect(noBreakSaid(blankRule(), breakHours(STATION, []), "en")).toBeNull();
  });

  test("the hours without one are named by day, or once when every day lacks the same", () => {
    const has = breakHours(STATION, []);
    const early = typedRuleOf({ ...RULE, hours: everyDay([4, 5, 7]) });
    expect(noBreakSaid(early, has, "en")).toBe(
      "As the week's clocks stand, 16 hours it names have no ad break it may play in: Mon 04 05, Tue 04 05, Wed 04 05, Thu 04 05, Fri 04 05, Sat 04 05 07, Sun 04 05 07.",
    );
    const night = typedRuleOf({ ...RULE, hours: everyDay([3, 4, 5, 9]) });
    expect(noBreakSaid(night, has, "en")).toBe(
      "As the week's clocks stand, 21 hours it names have no ad break it may play in: 03–05 on every day it plays.",
    );
    // A day without a play is not looked at.
    expect(noBreakSaid({ ...early, plays: ["4", "0", "0", "0", "0", "0", "0"] }, has, "en")).toBe(
      "As the week's clocks stand, 2 hours it names have no ad break it may play in: 04 05.",
    );
    expect(noBreakSaid(typedRuleOf({ ...RULE, hours: everyDay([2, 3]) }), has, "en")).toBe(
      "As the week's clocks stand, none of the hours it names has an ad break it may play in: its plays would find no place.",
    );
  });

  test("the form marks the hours without one: on no day it plays where one day stands for all", () => {
    const has = breakHours(STATION, []);
    const marked = (rule: TypedRule, day: number): number[] =>
      (hoursWithout(rule, has)[day] ?? []).flatMap((one, hour) => (one ? [hour] : []));
    expect(marked(typed(), 0)).toEqual(from(0, 5));
    expect(marked(withSameHours(typed(), false), 0)).toEqual(from(0, 5));
    expect(marked(withSameHours(typed(), false), 6)).toEqual([...from(0, 7), 12, ...from(20, 23)]);
    // The weekend alone: its hours before eight and from eight in the evening have none.
    expect(marked(typed({ plays: ["", "", "", "", "", "2", "2"] }), 0)).toEqual([...from(0, 7), ...from(20, 23)]);
  });
});

describe("who may, and the words of the buttons", () => {
  const home = {
    stations: [
      { id: "stn_dune", permissions: ["station.view", "ads.plan"] },
      { id: "stn_polder", permissions: ["station.view"] },
    ],
  };

  test("a rule at a station takes the right to plan its ads", () => {
    expect(addRefused(home, { id: "stn_dune", name: "Radio Dune" })).toBeNull();
    expect(addRefused(home, { id: "stn_polder", name: "Radio Polder" })).toBe(
      "An airing plan here takes the right to plan the ads of Radio Polder.",
    );
    expect(addRefused(home, { id: "stn_gone", name: "Radio Gone" })).toBe(
      "An airing plan here takes the right to plan the ads of Radio Gone.",
    );
  });

  test("the form's name, its button and the question before a rule goes", () => {
    expect(ruleFormName(null, "en")).toBe("New airing plan");
    expect(ruleFormName(2, "en")).toBe("Change airing plan 2");
    expect(ruleSaveWords(true, false, "en")).toBe("Add the airing plan");
    expect(ruleSaveWords(true, true, "en")).toBe("Adding the airing plan…");
    expect(ruleSaveWords(false, false, "en")).toBe("Save the airing plan");
    expect(ruleSaveWords(false, true, "en")).toBe("Saving…");
    expect(ruleGone("en")).toContain("somebody took it away");
    expect(dropRuleWords(2, "Radio Dune", "en")).toEqual({
      question: "Take airing plan 2 away?",
      said: "Its plays to come leave the ad breaks of Radio Dune, and the campaign is planned again. What aired stays in the reports.",
      yes: "Take it away",
      doing: "Taking it away…",
    });
  });
});
