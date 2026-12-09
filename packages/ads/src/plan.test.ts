import { describe, expect, test } from "bun:test";
import { addDays } from "@tinbox/scheduler";
import { breakKey, type BreakSlot, type DayInput, type DayPlan, type PlannedSpot } from "./model.ts";
import { planDay } from "./plan.ts";
import {
  breakAt,
  campaign,
  dayOf,
  hourAt,
  hoursMask,
  hoursPlayed,
  itemsIn,
  kept,
  MONDAY,
  rule,
  SECOND,
  spot,
} from "./testing.ts";

/** One "mid" break in each hour from 7 to 19, like a small station's daytime. */
const daytime = (day: string, options: Partial<BreakSlot> = {}): BreakSlot[] =>
  Array.from({ length: 13 }, (_, index) => breakAt(day, 7 + index, options));

const DAYTIME = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

/** What each spot of a plan gave up, as text, sorted: "" for a spot that gave up nothing. */
const gaveUp = (plan: DayPlan): string[] => plan.spots.map((placed) => placed.dropped.join("+")).toSorted();

/** A "top" break, the one after the news. */
const top = (hour: number): BreakSlot => breakAt(MONDAY, hour, { breakTypeId: "top" });

/** One campaign per id, each with a play in the hour. */
const each = (ids: string[], hour: number) =>
  ids.map((id) => campaign(id, { rules: [rule(`r-${id}`, { spread: "every_hour", hours: hoursMask([hour]) })] }));

/** A campaign in the opticians' sector with a play in the hour. */
const optician = (id: string, hour: number, options = {}) =>
  campaign(id, {
    sectorId: "opticians",
    rules: [rule(`r-${id}`, { spread: "every_hour", hours: hoursMask([hour]) })],
    ...options,
  });

/** A campaign that asks for voice separation, spoken by the same voice as the others. */
const voiced = (id: string) =>
  campaign(id, {
    separation: { advertiser: true, sector: true, voice: true },
    spots: [spot(`spot of ${id}`, { voice: "an" })],
    rules: [rule(`r-${id}`, { spread: "every_hour", hours: hoursMask([8]) })],
  });

/** A campaign with a play at 8 that asks for a position. */
const at8 = (id: string, position: "any" | "first" | "second" | "last") =>
  campaign(id, { rules: [rule(`r-${id}`, { spread: "every_hour", hours: hoursMask([8]), position })] });

/** A day at a station with a break after the news and two in the hour, and four campaigns. */
const station = (day: string): DayInput => {
  const breaks = DAYTIME.flatMap((hour) => [
    breakAt(day, hour, { breakTypeId: "top", maxSpots: 3, maxMs: 120 * SECOND }),
    breakAt(day, hour, { maxSpots: 10, maxMs: 300 * SECOND }),
    breakAt(day, hour, { ordinal: 1, maxSpots: 10, maxMs: 300 * SECOND }),
  ]);
  const campaigns = [
    campaign("lantern", {
      sectorId: "opticians",
      rules: [rule("p", { spread: "every_hour", breakTypeIds: ["top"], hours: hoursMask([10, 13, 15, 18]) })],
    }),
    campaign("harbour", {
      sectorId: "bikes",
      rules: [rule("j", { breakTypeIds: ["top"], playsPerDay: [6, 6, 6, 6, 6, 6, 6] })],
    }),
    campaign("anchor", {
      sectorId: "bars",
      rules: [rule("g", { breakTypeIds: ["mid"], playsPerDay: [8, 8, 8, 8, 8, 8, 8] })],
    }),
    campaign("seaside", {
      sectorId: "hotels",
      rules: [rule("f", { breakTypeIds: ["mid"], spread: "random", playsPerDay: [5, 5, 5, 5, 5, 5, 5] })],
    }),
  ];
  return dayOf(day, { breaks, campaigns, seed: 7 });
};

/** The same day once the hours before `hour` have started: what was planned in them stands. */
const laterThatDay = (input: DayInput, hour: number, planned: DayPlan): DayInput => ({
  ...input,
  breaks: input.breaks.map((slot) => (slot.hour < hour ? { ...slot, closed: true } : slot)),
  kept: planned.spots
    .filter((placed) => placed.hourStartsAt < hourAt(input.day, hour))
    .map((placed, index) =>
      kept(`stood ${index}`, placed, {
        position: placed.position,
        itemId: placed.itemId,
        durationMs: placed.durationMs,
        campaignId: placed.campaignId,
        ruleId: placed.ruleId,
      }),
    ),
});

describe("a rule's hours", () => {
  test("every hour: one play in each hour the rule names", () => {
    const lantern = campaign("lantern", {
      rules: [rule("r", { spread: "every_hour", hours: hoursMask([10, 13, 15, 18]) })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [lantern] }));
    expect(hoursPlayed(plan.spots, "lantern", MONDAY)).toEqual([10, 13, 15, 18]);
    expect(plan.unplaced).toEqual([]);
  });

  test("every hour: the plays per day do not matter", () => {
    const always = campaign("always", {
      rules: [rule("r", { spread: "every_hour", hours: hoursMask([8, 9]), playsPerDay: [0, 0, 0, 0, 0, 0, 0] })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [always] }));
    expect(hoursPlayed(plan.spots, "always", MONDAY)).toEqual([8, 9]);
  });

  test("even: the plays stand evenly apart", () => {
    const four = campaign("four", { rules: [rule("r", { playsPerDay: [4, 4, 4, 4, 4, 4, 4] })] });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [four] }));
    const hours = hoursPlayed(plan.spots, "four", MONDAY);
    expect(hours).toHaveLength(4);
    const gaps = hours.slice(1).map((hour, index) => hour - (hours[index] ?? 0));
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(3);
  });

  test("even: each day takes other hours, and over a month every hour gets its turn", () => {
    const two = campaign("two", { rules: [rule("r", { playsPerDay: [2, 2, 2, 2, 2, 2, 2] })] });
    const counts = new Map<number, number>();
    const patterns = new Set<string>();
    for (let offset = 0; offset < 26; offset++) {
      const day = addDays(MONDAY, offset);
      const plan = planDay(dayOf(day, { breaks: daytime(day), campaigns: [two] }));
      const hours = hoursPlayed(plan.spots, "two", day);
      expect(hours).toHaveLength(2);
      patterns.add(hours.join(","));
      for (const hour of hours) counts.set(hour, (counts.get(hour) ?? 0) + 1);
    }
    expect(patterns.size).toBeGreaterThan(4);
    // 52 plays over 13 hours: 4 each when perfectly even.
    expect([...counts.keys()].toSorted((a, b) => a - b)).toEqual(DAYTIME);
    for (const count of counts.values()) expect(count).toBeGreaterThanOrEqual(2);
  });

  test("random: the hours are drawn by the seed, each hour once", () => {
    const five = campaign("five", { rules: [rule("r", { spread: "random", playsPerDay: [5, 5, 5, 5, 5, 5, 5] })] });
    const input = dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [five] });
    const first = hoursPlayed(planDay(input).spots, "five", MONDAY);
    expect(first).toHaveLength(5);
    expect(new Set(first).size).toBe(5);
    expect(hoursPlayed(planDay(input).spots, "five", MONDAY)).toEqual(first);
    const others = [2, 3, 4, 5].map((seed) => hoursPlayed(planDay({ ...input, seed }).spots, "five", MONDAY).join(","));
    expect(new Set([first.join(","), ...others]).size).toBeGreaterThan(1);
  });

  test("more plays than hours: every hour gets one before any gets two", () => {
    const many = campaign("many", {
      separation: { advertiser: false, sector: false, voice: false },
      rules: [rule("r", { hours: hoursMask([8, 9, 10]), playsPerDay: [7, 7, 7, 7, 7, 7, 7] })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [many] }));
    const hours = hoursPlayed(plan.spots, "many", MONDAY);
    expect(hours).toHaveLength(7);
    for (const hour of [8, 9, 10]) expect(hours.filter((played) => played === hour).length).toBeGreaterThanOrEqual(2);
  });

  test("the weekday decides how many plays, and which hours", () => {
    const weekend = campaign("weekend", {
      rules: [rule("r", { playsPerDay: [0, 0, 0, 0, 0, 3, 3], hours: hoursMask([9, 10, 11], [6, 7]) })],
    });
    const saturday = addDays(MONDAY, 5);
    expect(planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [weekend] })).spots).toEqual([]);
    const plan = planDay(dayOf(saturday, { breaks: daytime(saturday), campaigns: [weekend] }));
    expect(hoursPlayed(plan.spots, "weekend", saturday)).toEqual([9, 10, 11]);
  });

  test("a campaign plays from its first day to its last, and not outside them", () => {
    const short = campaign("short", { startsOn: addDays(MONDAY, 1), endsOn: addDays(MONDAY, 2) });
    const playsOn = (offset: number): number => {
      const day = addDays(MONDAY, offset);
      return planDay(dayOf(day, { breaks: daytime(day), campaigns: [short] })).spots.length;
    };
    expect([0, 1, 2, 3].map(playsOn)).toEqual([0, 4, 4, 0]);
  });

  test("even and odd weeks go by the ISO week number", () => {
    // Monday 5 January 2026 is in week 2.
    const even = campaign("even", { rules: [rule("r", { weeks: { kind: "even" } })] });
    const odd = campaign("odd", { rules: [rule("r", { weeks: { kind: "odd" } })] });
    const playsIn = (offsetWeeks: number, which: typeof even): number => {
      const day = addDays(MONDAY, offsetWeeks * 7);
      return planDay(dayOf(day, { breaks: daytime(day), campaigns: [which] })).spots.length;
    };
    expect([0, 1, 2].map((week) => playsIn(week, even))).toEqual([4, 0, 4]);
    expect([0, 1, 2].map((week) => playsIn(week, odd))).toEqual([0, 4, 0]);
  });

  test("a week of a cycle counts from the week the campaign starts in", () => {
    // Starts on a Wednesday; its first week is week 1 of 3.
    const third = campaign("third", {
      startsOn: addDays(MONDAY, 2),
      rules: [rule("r", { weeks: { kind: "cycle", length: 3, week: 3 } })],
    });
    const playsOn = (offset: number): number => {
      const day = addDays(MONDAY, offset);
      return planDay(dayOf(day, { breaks: daytime(day), campaigns: [third] })).spots.length;
    };
    expect([3, 10, 14, 20, 21, 35].map(playsOn)).toEqual([0, 0, 4, 4, 0, 4]);
  });
});

describe("break types", () => {
  test("a play only goes in the break types its rule names", () => {
    const breaks = [top(8), breakAt(MONDAY, 8), top(9), breakAt(MONDAY, 9)];
    const afterNews = campaign("news", {
      rules: [rule("r", { breakTypeIds: ["top"], playsPerDay: [2, 2, 2, 2, 2, 2, 2] })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [afterNews] }));
    expect(plan.spots.map((placed) => placed.breakTypeId)).toEqual(["top", "top"]);
  });

  test("a rule without break types plays in any", () => {
    const breaks = [top(8), breakAt(MONDAY, 9)];
    const anywhere = campaign("any", { rules: [rule("r", { playsPerDay: [2, 2, 2, 2, 2, 2, 2] })] });
    const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [anywhere] }));
    expect(plan.spots.map((placed) => placed.breakTypeId).toSorted()).toEqual(["mid", "top"]);
  });

  test("two breaks of one type in an hour share the hour's spots", () => {
    const breaks = [breakAt(MONDAY, 8), breakAt(MONDAY, 8, { ordinal: 1 })];
    const campaigns = ["a", "b", "c", "d"].map((id) =>
      campaign(id, { rules: [rule(`r-${id}`, { spread: "every_hour", hours: hoursMask([8]) })] }),
    );
    const plan = planDay(dayOf(MONDAY, { breaks, campaigns }));
    expect(plan.spots.filter((placed) => placed.ordinal === 0)).toHaveLength(2);
    expect(plan.spots.filter((placed) => placed.ordinal === 1)).toHaveLength(2);
  });

  test("an hour named by an every-hour rule that has no such break is reported", () => {
    const afterNews = campaign("news", {
      rules: [rule("r", { spread: "every_hour", breakTypeIds: ["top"], hours: hoursMask([8, 9]) })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: [top(8), breakAt(MONDAY, 9)], campaigns: [afterNews] }));
    expect(hoursPlayed(plan.spots, "news", MONDAY)).toEqual([8]);
    expect(plan.unplaced).toEqual([
      { campaignId: "news", ruleId: "r", reason: "no_break", hourStartsAt: hourAt(MONDAY, 9), count: 1 },
    ]);
  });

  test("a rule whose hours have no break at all is reported with its plays", () => {
    const night = campaign("night", {
      rules: [rule("r", { hours: hoursMask([2, 3]), playsPerDay: [3, 3, 3, 3, 3, 3, 3] })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [night] }));
    expect(plan.spots).toEqual([]);
    expect(plan.unplaced).toEqual([
      { campaignId: "night", ruleId: "r", reason: "no_break", hourStartsAt: null, count: 3 },
    ]);
  });
});

describe("limits of a break", () => {
  test("a break never holds more spots than its type allows", () => {
    const plan = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8, { maxSpots: 3 })], campaigns: each(["a", "b", "c", "d", "e"], 8) }),
    );
    expect(plan.spots).toHaveLength(3);
    expect(plan.unplaced.map((entry) => entry.reason)).toEqual(["full", "full"]);
    expect(plan.unplaced.every((entry) => entry.hourStartsAt === hourAt(MONDAY, 8))).toBe(true);
  });

  test("in a full break the campaigns booked first have the places, whatever the seed", () => {
    const booked = each(["a", "b", "c", "d"], 8).map((entry, index) => ({
      ...entry,
      bookingOrder: 1000 * (4 - index),
    }));
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = planDay(dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8, { maxSpots: 2 })], campaigns: booked, seed }));
      // "d" and "c" were booked before "b" and "a".
      expect(plan.spots.map((placed) => placed.campaignId ?? "").toSorted()).toEqual(["c", "d"]);
      expect(plan.unplaced.map((entry) => entry.campaignId).toSorted()).toEqual(["a", "b"]);
    }
  });

  test("campaigns booked at the same moment take turns for the last place", () => {
    const winners = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = planDay(
        dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8, { maxSpots: 1 })], campaigns: each(["a", "b"], 8), seed }),
      );
      expect(plan.spots).toHaveLength(1);
      winners.add(plan.spots[0]?.campaignId ?? "");
    }
    expect([...winners].toSorted()).toEqual(["a", "b"]);
  });

  test("a break never runs longer than its type allows", () => {
    // 30 seconds each: four fit in two minutes, the fifth does not.
    const plan = planDay(
      dayOf(MONDAY, {
        breaks: [breakAt(MONDAY, 8, { maxMs: 120 * SECOND })],
        campaigns: each(["a", "b", "c", "d", "e"], 8),
      }),
    );
    expect(plan.spots).toHaveLength(4);
    expect(plan.unplaced).toHaveLength(1);
  });

  test("a short spot still fits where a long one does not", () => {
    const long = campaign("long", {
      spots: [spot("long spot", { durationMs: 50 * SECOND })],
      rules: [rule("r-long", { spread: "every_hour", hours: hoursMask([8]) })],
    });
    const short = campaign("short", {
      spots: [spot("short spot", { durationMs: 10 * SECOND })],
      rules: [rule("r-short", { spread: "every_hour", hours: hoursMask([8]) })],
    });
    const taken = kept("standing", breakAt(MONDAY, 8), { durationMs: 45 * SECOND });
    const plan = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8, { maxMs: 60 * SECOND })], campaigns: [long, short], kept: [taken] }),
    );
    expect(plan.spots.map((placed) => placed.itemId).toSorted()).toEqual(["item of standing", "short spot"]);
    expect(plan.unplaced).toEqual([
      { campaignId: "long", ruleId: "r-long", reason: "full", hourStartsAt: hourAt(MONDAY, 8), count: 1 },
    ]);
  });

  test("an evenly spread play moves to another of its hours when its own is full, and says so", () => {
    const breaks = [breakAt(MONDAY, 8, { maxSpots: 1 }), breakAt(MONDAY, 9, { maxSpots: 1 })];
    const fixed = campaign("fixed", { rules: [rule("r-fixed", { spread: "every_hour", hours: hoursMask([8]) })] });
    const loose = campaign("loose", { rules: [rule("r-loose", { playsPerDay: [1, 1, 1, 1, 1, 1, 1] })] });
    // Whatever hour the loose play was meant for, the fixed one keeps 8 and the loose one takes 9.
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [loose, fixed], seed }));
      expect(hoursPlayed(plan.spots, "fixed", MONDAY)).toEqual([8]);
      expect(hoursPlayed(plan.spots, "loose", MONDAY)).toEqual([9]);
      expect(plan.unplaced).toEqual([]);
    }
  });

  test("a play that names its hour does not move to another", () => {
    const breaks = [breakAt(MONDAY, 8, { maxSpots: 1 }), breakAt(MONDAY, 9, { maxSpots: 1 })];
    const plan = planDay(dayOf(MONDAY, { breaks, campaigns: each(["a", "b"], 8) }));
    expect(plan.spots).toHaveLength(1);
    expect(plan.unplaced.map((entry) => entry.reason)).toEqual(["full"]);
  });
});

describe("separation", () => {
  test("two advertisers of one sector do not share a break when the hour has another", () => {
    const breaks = [breakAt(MONDAY, 8), breakAt(MONDAY, 8, { ordinal: 1 })];
    for (const seed of [1, 2, 3, 4]) {
      const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [optician("a", 8), optician("b", 8)], seed }));
      expect(plan.spots.map((placed) => placed.ordinal).toSorted((a, b) => a - b)).toEqual([0, 1]);
      expect(plan.spots.every((placed) => placed.dropped.length === 0)).toBe(true);
    }
  });

  test("with one break they share it, and the plan says which rule gave way", () => {
    const plan = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8)], campaigns: [optician("a", 8), optician("b", 8)] }),
    );
    expect(plan.spots).toHaveLength(2);
    expect(gaveUp(plan)).toEqual(["", "sector_separation"]);
  });

  test("the campaign booked last is the one that gives way", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const plan = planDay(
        dayOf(MONDAY, {
          breaks: [breakAt(MONDAY, 8)],
          campaigns: [optician("late", 8, { bookingOrder: 2000 }), optician("early", 8, { bookingOrder: 1000 })],
          seed,
        }),
      );
      const gave = new Map(plan.spots.map((placed) => [placed.campaignId, placed.dropped]));
      expect(gave.get("early")).toEqual([]);
      expect(gave.get("late")).toEqual(["sector_separation"]);
    }
  });

  test("one campaign asking for it is enough", () => {
    const relaxed = { separation: { advertiser: false, sector: false, voice: false } };
    const asks = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8)], campaigns: [optician("a", 8, relaxed), optician("b", 8)] }),
    );
    expect(asks.spots.flatMap((placed) => placed.dropped)).toEqual(["sector_separation"]);
    const neither = planDay(
      dayOf(MONDAY, {
        breaks: [breakAt(MONDAY, 8)],
        campaigns: [optician("a", 8, relaxed), optician("b", 8, relaxed)],
      }),
    );
    expect(neither.spots.flatMap((placed) => placed.dropped)).toEqual([]);
  });

  test("an advertiser is not its own competitor: its two campaigns break advertiser separation only", () => {
    const same = { advertiserId: "lantern" };
    const plan = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8)], campaigns: [optician("a", 8, same), optician("b", 8, same)] }),
    );
    expect(plan.spots.flatMap((placed) => placed.dropped)).toEqual(["advertiser_separation"]);
  });

  test("an evenly spread play goes to another hour before it sits next to a competitor", () => {
    const breaks = [breakAt(MONDAY, 8), breakAt(MONDAY, 9)];
    const fixed = optician("fixed", 8);
    const loose = campaign("loose", {
      sectorId: "opticians",
      rules: [rule("r-loose", { hours: hoursMask([8, 9]), playsPerDay: [1, 1, 1, 1, 1, 1, 1] })],
    });
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [loose, fixed], seed }));
      expect(hoursPlayed(plan.spots, "loose", MONDAY)).toEqual([9]);
    }
  });

  test("the same voice twice in a break is kept apart when a campaign asks for it", () => {
    const two = planDay(
      dayOf(MONDAY, {
        breaks: [breakAt(MONDAY, 8), breakAt(MONDAY, 8, { ordinal: 1 })],
        campaigns: [voiced("a"), voiced("b")],
      }),
    );
    expect(two.spots.map((placed) => placed.ordinal).toSorted((a, b) => a - b)).toEqual([0, 1]);
    const one = planDay(dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8)], campaigns: [voiced("a"), voiced("b")] }));
    expect(one.spots.flatMap((placed) => placed.dropped)).toEqual(["voice_separation"]);
  });

  test("the mildest rule gives way first: a voice before a sector", () => {
    // Break 0 holds the same voice, break 1 a competitor: the newcomer joins the voice.
    const breaks = [breakAt(MONDAY, 8), breakAt(MONDAY, 8, { ordinal: 1 })];
    const standing = [
      kept("voice", breakAt(MONDAY, 8), { voice: "an", advertiserId: "x" }),
      kept("rival", breakAt(MONDAY, 8, { ordinal: 1 }), { sectorId: "opticians", advertiserId: "y" }),
    ];
    const newcomer = campaign("new", {
      sectorId: "opticians",
      separation: { advertiser: true, sector: true, voice: true },
      spots: [spot("new spot", { voice: "an" })],
      rules: [rule("r", { spread: "every_hour", hours: hoursMask([8]) })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [newcomer], kept: standing }));
    const placed = plan.spots.find((entry) => entry.itemId === "new spot");
    expect(placed?.ordinal).toBe(0);
    expect(placed?.dropped).toEqual(["voice_separation"]);
  });
});

describe("position in the break", () => {
  test("first, second and last are where the rules ask", () => {
    const campaigns = [at8("x", "any"), at8("z", "last"), at8("b", "second"), at8("y", "any"), at8("a", "first")];
    for (const seed of [1, 2, 3]) {
      const plan = planDay(dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8)], campaigns, seed }));
      const order = itemsIn(plan.spots, breakAt(MONDAY, 8));
      expect(order).toHaveLength(5);
      expect(order[0]).toBe("spot of a");
      expect(order[1]).toBe("spot of b");
      expect(order[4]).toBe("spot of z");
      expect(plan.spots.flatMap((placed) => placed.dropped)).toEqual([]);
    }
  });

  test("two that want to be first: one is, the other gives its position up", () => {
    const plan = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8)], campaigns: [at8("a", "first"), at8("b", "first")] }),
    );
    expect(gaveUp(plan)).toEqual(["", "position"]);
    const first = plan.spots.find((placed) => placed.position === 0);
    expect(first?.dropped).toEqual([]);
  });

  test("with a second break in the hour, both are first", () => {
    const breaks = [breakAt(MONDAY, 8), breakAt(MONDAY, 8, { ordinal: 1 })];
    const plan = planDay(dayOf(MONDAY, { breaks, campaigns: [at8("a", "first"), at8("b", "first"), at8("c", "any")] }));
    const firsts = plan.spots.filter((placed) => placed.position === 0).map((placed) => placed.campaignId ?? "");
    expect(firsts.toSorted()).toEqual(["a", "b"]);
    expect(plan.spots.flatMap((placed) => placed.dropped)).toEqual([]);
  });

  test("a position the break type does not offer is given up", () => {
    const plan = planDay(
      dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8, { positions: ["last"] })], campaigns: [at8("a", "first")] }),
    );
    expect(plan.spots.map((placed) => placed.dropped)).toEqual([["position"]]);
  });

  test("spots without a wish change places from break to break", () => {
    const campaigns = ["a", "b", "c"].map((id) => campaign(id, { rules: [rule(`r-${id}`, { spread: "every_hour" })] }));
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns }));
    const orders = new Set(daytime(MONDAY).map((slot) => itemsIn(plan.spots, slot).join(",")));
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("spots a person placed", () => {
  test("a kept spot stays in its break and in its place", () => {
    const slot = breakAt(MONDAY, 8);
    const locked = kept("locked", slot, { position: 1 });
    const campaigns = ["a", "b", "c"].map((id) =>
      campaign(id, { rules: [rule(`r-${id}`, { spread: "every_hour", hours: hoursMask([8]) })] }),
    );
    for (const seed of [1, 2, 3]) {
      const plan = planDay(dayOf(MONDAY, { breaks: [slot], campaigns, kept: [locked], seed }));
      expect(itemsIn(plan.spots, slot)[1]).toBe("item of locked");
      expect(plan.spots.find((placed) => placed.keptRef === "locked")?.position).toBe(1);
    }
  });

  test("a kept spot at the front holds the first place against a rule", () => {
    const slot = breakAt(MONDAY, 8);
    const wantsFirst = campaign("a", {
      rules: [rule("r", { spread: "every_hour", hours: hoursMask([8]), position: "first" })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: [slot], campaigns: [wantsFirst], kept: [kept("locked", slot)] }));
    expect(itemsIn(plan.spots, slot)).toEqual(["item of locked", "spot of a"]);
    expect(plan.spots.find((placed) => placed.campaignId === "a")?.dropped).toEqual(["position"]);
  });

  test("a kept play counts for its rule: the planner places one less", () => {
    const four = campaign("four", { rules: [rule("r", { playsPerDay: [4, 4, 4, 4, 4, 4, 4] })] });
    const locked = kept("locked", breakAt(MONDAY, 12), { campaignId: "four", ruleId: "r", itemId: "spot of four" });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [four], kept: [locked] }));
    const hours = hoursPlayed(plan.spots, "four", MONDAY);
    expect(hours).toHaveLength(4);
    expect(hours).toContain(12);
    expect(new Set(hours).size).toBe(4);
  });

  test("a kept play in an hour an every-hour rule names is that hour's play", () => {
    const hourly = campaign("hourly", { rules: [rule("r", { spread: "every_hour", hours: hoursMask([8, 9]) })] });
    const locked = kept("locked", breakAt(MONDAY, 8), { campaignId: "hourly", ruleId: "r" });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [hourly], kept: [locked] }));
    expect(hoursPlayed(plan.spots, "hourly", MONDAY)).toEqual([8, 9]);
  });

  test("a play a person moved to another hour is not planned again in the hour it came from", () => {
    const hourly = campaign("hourly", { rules: [rule("r", { spread: "every_hour", hours: hoursMask([8, 9, 10]) })] });
    const moved = kept("moved", breakAt(MONDAY, 11), {
      campaignId: "hourly",
      ruleId: "r",
      standsFor: hourAt(MONDAY, 8),
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [hourly], kept: [moved] }));
    expect(hoursPlayed(plan.spots, "hourly", MONDAY)).toEqual([9, 10, 11]);
    expect(plan.unplaced).toEqual([]);
  });

  test("a moved play of a spread rule stands in for the play it was, not for the one nearest to it now", () => {
    const three = campaign("three", { rules: [rule("r", { playsPerDay: [3, 3, 3, 3, 3, 3, 3] })] });
    const planned = hoursPlayed(
      planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [three] })).spots,
      "three",
      MONDAY,
    );
    const [first = 0, second = 0, third = 0] = planned;
    // The first play goes to the hour just before the second: the second and third stay.
    const moved = kept("moved", breakAt(MONDAY, second - 1), {
      campaignId: "three",
      ruleId: "r",
      standsFor: hourAt(MONDAY, first),
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [three], kept: [moved] }));
    expect(hoursPlayed(plan.spots, "three", MONDAY)).toEqual([second - 1, second, third]);
  });

  test("a kept spot whose break left the clock is named, not lost in silence", () => {
    const gone = kept("gone", breakAt(MONDAY, 3));
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), kept: [gone] }));
    expect(plan.orphans).toEqual(["gone"]);
    expect(plan.spots).toEqual([]);
  });

  test("a kept spot's campaign keeps competitors out of its break", () => {
    const slot = breakAt(MONDAY, 8);
    const lantern = campaign("lantern", { sectorId: "opticians", rules: [] });
    const rival = campaign("rival", {
      sectorId: "opticians",
      rules: [rule("r", { hours: hoursMask([8, 9]), playsPerDay: [1, 1, 1, 1, 1, 1, 1] })],
    });
    const locked = kept("locked", slot, { campaignId: "lantern" });
    for (const seed of [1, 2, 3, 4]) {
      const plan = planDay(
        dayOf(MONDAY, { breaks: [slot, breakAt(MONDAY, 9)], campaigns: [lantern, rival], kept: [locked], seed }),
      );
      expect(hoursPlayed(plan.spots, "rival", MONDAY)).toEqual([9]);
    }
  });

  test("nothing is added to an hour that has started, and what stands in it stays", () => {
    const started = breakAt(MONDAY, 8, { closed: true });
    const aired = kept("aired", started, { campaignId: "hourly", ruleId: "r" });
    const hourly = campaign("hourly", { rules: [rule("r", { spread: "every_hour", hours: hoursMask([7, 8, 9]) })] });
    const plan = planDay(
      dayOf(MONDAY, {
        breaks: [breakAt(MONDAY, 7, { closed: true }), started, breakAt(MONDAY, 9)],
        campaigns: [hourly],
        kept: [aired],
      }),
    );
    // 7 has started without it and is past; 8 stands; 9 is planned. Nothing is reported for 7.
    expect(plan.spots.map((placed) => [(placed.hourStartsAt - hourAt(MONDAY, 0)) / 3_600_000, placed.keptRef])).toEqual(
      [
        [8, "aired"],
        [9, null],
      ],
    );
    expect(plan.unplaced).toEqual([]);
  });
});

describe("which spot plays", () => {
  const twoSpots = campaign("two", {
    spots: [spot("a", { share: 2 }), spot("b", { share: 1 })],
    rules: [rule("r", { playsPerDay: [4, 4, 4, 4, 4, 4, 4] })],
  });

  test("spots take turns by their share, and the turn carries over the days", () => {
    const counts = { a: 0, b: 0 };
    for (let offset = 0; offset < 9; offset++) {
      const day = addDays(MONDAY, offset);
      const plan = planDay(dayOf(day, { breaks: daytime(day), campaigns: [twoSpots] }));
      for (const placed of plan.spots) {
        if (placed.itemId === "a") counts.a++;
        else counts.b++;
      }
    }
    expect(counts).toEqual({ a: 24, b: 12 });
  });

  test("a spot plays only on its own days within the campaign", () => {
    const flights = campaign("flights", {
      spots: [spot("summer 6", { endsOn: addDays(MONDAY, 1) }), spot("summer 7", { startsOn: addDays(MONDAY, 2) })],
    });
    const itemsOn = (offset: number): string[] => {
      const day = addDays(MONDAY, offset);
      const plan = planDay(dayOf(day, { breaks: daytime(day), campaigns: [flights] }));
      return [...new Set(plan.spots.map((placed) => placed.itemId))];
    };
    expect(itemsOn(1)).toEqual(["summer 6"]);
    expect(itemsOn(2)).toEqual(["summer 7"]);
  });

  test("a campaign without a spot for the day is reported and takes no place", () => {
    const empty = campaign("empty", {
      spots: [],
      rules: [rule("r", { spread: "every_hour", hours: hoursMask([8, 9]) })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: daytime(MONDAY), campaigns: [empty] }));
    expect(plan.spots).toEqual([]);
    expect(plan.unplaced.map((entry) => [entry.reason, entry.count])).toEqual([
      ["no_spot", 1],
      ["no_spot", 1],
    ]);
  });

  test("a spot's own length is what the break's limit counts", () => {
    const long = campaign("long", {
      spots: [spot("long", { durationMs: 45 * SECOND })],
      rules: [rule("r", { spread: "every_hour", hours: hoursMask([8]) })],
    });
    const plan = planDay(dayOf(MONDAY, { breaks: [breakAt(MONDAY, 8, { maxMs: 40 * SECOND })], campaigns: [long] }));
    expect(plan.spots).toEqual([]);
    expect(plan.unplaced[0]?.reason).toBe("full");
  });
});

describe("the plan as a whole", () => {
  test("the same day, campaigns and seed give the same plan", () => {
    expect(planDay(station(MONDAY))).toEqual(planDay(station(MONDAY)));
  });

  test("every play is placed, in break order, with places counted from 0", () => {
    const plan = planDay(station(MONDAY));
    expect(plan.unplaced).toEqual([]);
    expect(plan.spots).toHaveLength(4 + 6 + 8 + 5);
    const perBreak = new Map<string, number[]>();
    for (const placed of plan.spots) {
      const list = perBreak.get(breakKey(placed)) ?? [];
      list.push(placed.position);
      perBreak.set(breakKey(placed), list);
    }
    for (const positions of perBreak.values()) {
      expect(positions).toEqual(positions.map((_, index) => index));
    }
    const hours = plan.spots.map((placed) => placed.hourStartsAt);
    expect(hours).toEqual(hours.toSorted((a, b) => a - b));
  });

  test("planning again during the day leaves the hours to come as they were", () => {
    const morning = planDay(station(MONDAY));
    const again = planDay(laterThatDay(station(MONDAY), 13, morning));
    expect(again.spots.map((placed): PlannedSpot => ({ ...placed, keptRef: null }))).toEqual(morning.spots);
    expect(again.unplaced).toEqual([]);
  });

  test("a campaign booked during the day gets the plays of the hours to come, not the whole day's", () => {
    const day = station(MONDAY);
    const late = campaign("late", { rules: [rule("l", { playsPerDay: [13, 13, 13, 13, 13, 13, 13] })] });
    const plan = planDay(laterThatDay({ ...day, campaigns: [...day.campaigns, late] }, 13, planDay(day)));
    // One play in each hour of the day: the seven hours from 13 on are still to come.
    expect(hoursPlayed(plan.spots, "late", MONDAY)).toEqual([13, 14, 15, 16, 17, 18, 19]);
    expect(plan.unplaced).toEqual([]);
  });

  test("a campaign that changes leaves the other days as they were", () => {
    const tuesday = addDays(MONDAY, 1);
    const before = planDay(station(tuesday));
    const changed = station(MONDAY);
    planDay({ ...changed, campaigns: changed.campaigns.slice(1) });
    expect(planDay(station(tuesday))).toEqual(before);
  });
});
