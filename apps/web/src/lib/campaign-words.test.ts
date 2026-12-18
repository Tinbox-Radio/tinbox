import { describe, expect, test } from "bun:test";
import type { AdBreak, AdsBook, Campaign, CampaignRule, PlacedSpot } from "../api/ads.ts";
import {
  apartWords,
  bookStats,
  breaksWords,
  campaignLine,
  campaignNotes,
  campaignRows,
  campaignsAt,
  clientWords,
  dateWords,
  daysFromTo,
  elsewhereWords,
  endsSoonWords,
  hourList,
  hoursOf,
  hoursWords,
  mondayOf,
  namesOf,
  oftenWords,
  playCounts,
  playsOf,
  ruleDetail,
  ruleWords,
  runsWords,
  showAsked,
  showCounts,
  shownCampaigns,
  spotRows,
  spotsWords,
  stateOf,
  weekAsked,
  weekDayWords,
  weekGrid,
  weekHeading,
  weekInAddress,
  weekNearWords,
  weekWords,
  weeksWords,
} from "./campaign-words.ts";

const TODAY = "2026-12-14";

/** The hours of the day (0 to 23) on these days of the week (0 = Monday), as a rule names them. */
const mask = (hours: readonly number[], days: readonly number[] = [0, 1, 2, 3, 4, 5, 6]): string =>
  Array.from({ length: 168 }, (_, index) =>
    days.includes(Math.floor(index / 24)) && hours.includes(index % 24) ? "1" : "0",
  ).join("");

const rule = (more: Partial<CampaignRule> = {}): CampaignRule => ({
  id: "rule",
  stationId: "dune",
  playsPerDay: [4, 4, 4, 4, 4, 4, 4],
  hours: mask([10, 13, 15, 18]),
  breakTypeIds: ["top"],
  position: "any",
  spread: "even",
  weeks: { kind: "all" },
  ...more,
});

const campaign = (id: string, more: Partial<Campaign> = {}): Campaign => ({
  id,
  advertiserId: "lens",
  name: `Campaign ${id}`,
  reference: null,
  startsOn: "2026-01-01",
  endsOn: "2026-12-31",
  status: "running",
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: [{ itemId: "winter", share: 1, startsOn: null, endsOn: null }],
  rules: [rule()],
  ...more,
});

const book: AdsBook = {
  campaigns: [],
  advertisers: [
    {
      id: "lens",
      name: "Clearview Opticians",
      sectorId: "optics",
      reference: null,
      contactName: null,
      email: null,
      phone: null,
      address: null,
      vatNumber: null,
      accountManager: null,
      notes: null,
      archived: false,
    },
    {
      id: "old",
      name: "Harbour Fish",
      sectorId: null,
      reference: null,
      contactName: null,
      email: null,
      phone: null,
      address: null,
      vatNumber: null,
      accountManager: null,
      notes: null,
      archived: true,
    },
  ],
  sectors: [{ id: "optics", name: "Opticians" }],
  spots: [
    {
      itemId: "winter",
      advertiserId: "lens",
      voice: null,
      title: "Clearview winter",
      code: "CP1",
      durationMs: 30_000,
      hasAudio: true,
      archived: false,
    },
    {
      itemId: "spring",
      advertiserId: "lens",
      voice: null,
      title: "Clearview spring",
      code: null,
      durationMs: null,
      hasAudio: false,
      archived: false,
    },
    {
      itemId: "dusty",
      advertiserId: "lens",
      voice: null,
      title: "Clearview 2019",
      code: "CP0",
      durationMs: 20_000,
      hasAudio: true,
      archived: true,
    },
  ],
};
const names = namesOf(book);
const breakTypes = { top: { name: "After the news" }, mid: { name: "Mid-hour" } };

describe("days", () => {
  test("the days between two dates, and the Monday of a week", () => {
    expect(daysFromTo("2026-12-14", "2026-12-31")).toBe(17);
    expect(daysFromTo("2026-12-14", "2026-12-14")).toBe(0);
    expect(daysFromTo("2026-12-14", "2026-12-01")).toBe(-13);
    // Over the night the clocks go back, a day is still a day.
    expect(daysFromTo("2026-10-24", "2026-10-26")).toBe(2);
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(mondayOf("2026-12-16")).toBe("2026-12-14");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });

  test("a date in a line, with its year only when that is another", () => {
    expect(dateWords("2026-12-11", TODAY)).toBe("11 Dec");
    expect(dateWords("2027-02-12", TODAY)).toBe("12 Feb 2027");
    expect(runsWords("2026-01-01", "2026-12-31")).toBe("1 Jan – 31 Dec 2026");
    expect(runsWords("2026-12-14", "2027-02-12")).toBe("14 Dec 2026 – 12 Feb 2027");
    expect(runsWords("2026-12-24", "2026-12-24")).toBe("24 Dec 2026");
    expect(weekDayWords("2026-12-14")).toBe("Mon 14 Dec");
    expect(weekDayWords("2027-01-03")).toBe("Sun 3 Jan");
  });
});

describe("whose a campaign is and how it stands", () => {
  test("the client with its sector, also one that is put away or gone", () => {
    expect(clientWords(campaign("a"), names, "en")).toEqual({
      name: "Clearview Opticians",
      sector: "Opticians",
      archived: false,
    });
    expect(clientWords(campaign("a", { advertiserId: "old" }), names, "en")).toEqual({
      name: "Harbour Fish",
      sector: null,
      archived: true,
    });
    expect(clientWords(campaign("a", { advertiserId: "nobody" }), names, "en").name).toBe("An advertiser that is gone");
  });

  test("how it stands: running, ending soon, to come, over", () => {
    expect(stateOf(campaign("a", { endsOn: "2027-06-30" }), TODAY, "en")).toEqual({
      word: "Running",
      tone: "ok",
      ends: null,
    });
    expect(stateOf(campaign("a"), TODAY, "en")).toEqual({ word: "Running", tone: "ok", ends: "Ends in 17 days" });
    expect(stateOf(campaign("a", { endsOn: "2026-12-15" }), TODAY, "en").ends).toBe("Ends tomorrow");
    expect(stateOf(campaign("a", { endsOn: TODAY }), TODAY, "en").ends).toBe("Ends today");
    // Thirty days is still soon; thirty-one is not.
    expect(stateOf(campaign("a", { endsOn: "2027-01-13" }), TODAY, "en").ends).toBe("Ends in 30 days");
    expect(stateOf(campaign("a", { endsOn: "2027-01-14" }), TODAY, "en").ends).toBeNull();
    expect(stateOf(campaign("a", { status: "planned", startsOn: "2027-01-04" }), TODAY, "en")).toEqual({
      word: "Starts 4 Jan 2027",
      tone: "neutral",
      ends: null,
    });
    expect(stateOf(campaign("a", { status: "finished", endsOn: "2026-11-30" }), TODAY, "en").word).toBe("Ended 30 Nov");
    expect(stateOf(campaign("a", { status: "cancelled" }), TODAY, "en").word).toBe("Cancelled");
    expect(endsSoonWords("2026-12-31", TODAY, "en")).toBe("Ends in 17 days");
    expect(endsSoonWords("2027-01-14", TODAY, "en")).toBeNull();
  });
});

describe("the list", () => {
  const campaigns = [
    campaign("late", { endsOn: "2027-06-30" }),
    campaign("soon"),
    campaign("next", { status: "planned", startsOn: "2027-01-04", endsOn: "2027-03-01" }),
    campaign("first", { status: "planned", startsOn: "2026-12-20", endsOn: "2027-03-01" }),
    campaign("gone", { status: "finished", startsOn: "2026-01-01", endsOn: "2026-06-30" }),
    campaign("stopped", { status: "cancelled", endsOn: "2026-11-30" }),
    campaign("elsewhere", { rules: [rule({ stationId: "polder" })] }),
    campaign("draft", { rules: [] }),
  ];

  test("a station lists the campaigns that ask something of it, and those that ask nothing of any yet", () => {
    expect(campaignsAt(campaigns, "dune").map((one) => one.id)).not.toContain("elsewhere");
    expect(campaignsAt(campaigns, "dune").map((one) => one.id)).toContain("draft");
    expect(campaignsAt(campaigns, "polder").map((one) => one.id)).toEqual(["elsewhere", "draft"]);
  });

  test("what a choice holds, and in which order", () => {
    const here = campaignsAt(campaigns, "dune");
    expect(showCounts(here, TODAY)).toEqual({ live: 5, ending: 2, over: 2, all: 7 });
    // What runs first, the soonest to end on top; then what is to come; then what is over, the latest first.
    expect(shownCampaigns(here, "all", TODAY).map((one) => one.id)).toEqual([
      "draft",
      "soon",
      "late",
      "first",
      "next",
      "stopped",
      "gone",
    ]);
    expect(shownCampaigns(here, "ending", TODAY).map((one) => one.id)).toEqual(["draft", "soon"]);
    expect(shownCampaigns(here, "over", TODAY).map((one) => one.id)).toEqual(["stopped", "gone"]);
    expect(shownCampaigns(here, "live", TODAY)).toHaveLength(5);
  });

  test("what the address asks to see", () => {
    expect(showAsked("over")).toBe("over");
    expect(showAsked(undefined)).toBe("live");
    expect(showAsked("everything")).toBe("live");
  });
});

describe("a rule", () => {
  test("how often it plays: as it says, or once in every hour it names", () => {
    expect(playsOf(rule())).toEqual([4, 4, 4, 4, 4, 4, 4]);
    const hourly = rule({
      spread: "every_hour",
      playsPerDay: [0, 0, 0, 0, 0, 0, 0],
      hours: mask([8, 9, 10], [0, 1, 2, 3, 4]),
    });
    expect(playsOf(hourly)).toEqual([3, 3, 3, 3, 3, 0, 0]);
    expect(oftenWords(playsOf(hourly), "en")).toBe("3 on weekdays");
    expect(oftenWords([4, 4, 4, 4, 4, 4, 4], "en")).toBe("4 a day");
    expect(oftenWords([4, 4, 4, 4, 4, 2, 2], "en")).toBe("4 on weekdays, 2 at the weekend");
    expect(oftenWords([0, 0, 0, 0, 0, 6, 6], "en")).toBe("6 at the weekend");
    expect(oftenWords([4, 0, 4, 0, 4, 0, 0], "en")).toBe("12 a week");
    expect(oftenWords([0, 0, 0, 0, 0, 0, 0], "en")).toBe("No plays");
  });

  test("its hours in a line: listed, joined when three or more follow each other", () => {
    expect(hourList([10, 13, 15, 18])).toBe("10 13 15 18");
    expect(hourList([7, 8, 9, 10, 11])).toBe("07–11");
    expect(hourList([7, 8, 11, 12, 13, 19])).toBe("07 08 11–13 19");
    expect(hourList([])).toBe("");
    expect(hoursOf(rule())[6]).toEqual([10, 13, 15, 18]);
    expect(hoursWords(rule(), "en")).toBe("10 13 15 18");
    expect(hoursWords(rule({ hours: mask(Array.from({ length: 24 }, (_, hour) => hour)) }), "en")).toBe("All day");
    // Only the days it plays on are compared.
    const weekdays = rule({ playsPerDay: [2, 2, 2, 2, 2, 0, 0], hours: mask([8, 17], [0, 1, 2, 3, 4]) });
    expect(hoursWords(weekdays, "en")).toBe("08 17");
    const weekend = mask([8, 17], [0, 1, 2, 3, 4]).slice(0, 120) + mask([10], [5, 6]).slice(120);
    expect(hoursWords(rule({ hours: weekend }), "en")).toBe("Hours differ by day");
    expect(hoursWords(rule({ hours: mask([]) }), "en")).toBe("No hours");
  });

  test("the breaks it may play in, and the rule in a line", () => {
    expect(breaksWords(rule(), breakTypes, "en")).toBe("After the news");
    expect(breaksWords(rule({ breakTypeIds: ["top", "mid"] }), breakTypes, "en")).toBe("After the news or Mid-hour");
    expect(breaksWords(rule({ breakTypeIds: null }), breakTypes, "en")).toBe("Any ad break");
    expect(breaksWords(rule({ breakTypeIds: ["lost"] }), breakTypes, "en")).toBe("a break type that is gone");
    expect(ruleWords(rule(), breakTypes, "en")).toBe("4 a day · After the news");
  });

  test("a rule in full, with words for what this page does not know yet", () => {
    const detail = ruleDetail(
      rule({ position: "first", weeks: { kind: "cycle", length: 3, week: 2 } }),
      2,
      breakTypes,
      "en",
    );
    expect(detail.heading).toBe("Airing plan 2 · 4 a day · After the news");
    expect(detail.perDay[0]).toMatchObject({ day: "Mon", plays: 4, said: "10 13 15 18" });
    expect(detail.perDay).toHaveLength(7);
    expect(detail.aWeek).toBe(28);
    expect(detail.perDay[0]?.hours.filter(Boolean)).toHaveLength(4);
    expect(detail.perDay[0]?.hours[10]).toBe(true);
    expect(detail.perDay[0]?.hours[11]).toBe(false);
    const weekdays = ruleDetail(rule({ hours: mask([8, 9, 10, 17], [0, 1, 2, 3, 4]) }), 1, breakTypes, "en");
    expect(weekdays.perDay.map((day) => day.said)).toEqual([
      "08–10 17",
      "08–10 17",
      "08–10 17",
      "08–10 17",
      "08–10 17",
      "No hours",
      "No hours",
    ]);
    expect(detail.place).toBe("First in the ad break");
    expect(detail.spread).toBe("Spread evenly over its hours, in other hours each day");
    expect(detail.weeks).toBe("Week 2 of every 3, counted from the campaign's first week");
    expect(weeksWords({ kind: "even" }, "en")).toBe("Even weeks");
    const strange = ruleDetail(rule({ position: "third", spread: "clustered" }), 1, breakTypes, "en");
    expect(strange.place).toBe("A place in the ad break this page does not know yet");
    expect(strange.spread).toBe("In a way this page does not know yet");
  });

  test("which spots a campaign keeps out of its breaks", () => {
    expect(apartWords(campaign("a"), "en")).toEqual([
      "No second spot of the same advertiser in an ad break",
      "No spot of another advertiser in the same sector in an ad break",
    ]);
    expect(apartWords(campaign("a", { separation: { advertiser: false, sector: false, voice: true } }), "en")).toEqual([
      "No spot with the same voice in an ad break",
    ]);
    expect(apartWords(campaign("a", { separation: { advertiser: false, sector: false, voice: false } }), "en")).toEqual(
      ["Shares an ad break with any spot"],
    );
  });
});

describe("its spots", () => {
  test("each with its share of the plays, its own days, and why it will not play", () => {
    const rows = spotRows(
      campaign("a", {
        spots: [
          { itemId: "winter", share: 3, startsOn: null, endsOn: null },
          { itemId: "spring", share: 1, startsOn: "2027-03-01", endsOn: null },
          { itemId: "dusty", share: 1, startsOn: null, endsOn: "2026-12-24" },
          { itemId: "lost", share: 1, startsOn: "2026-12-01", endsOn: "2026-12-24" },
        ],
      }),
      names,
      TODAY,
      "en",
    );
    // The one that plays most comes first; those that play as often stand by their titles.
    expect(rows.map((row) => [row.title, row.share, row.runs, row.problem])).toEqual([
      ["Clearview winter", 50, null, null],
      ["A spot that is gone", 17, "1 Dec – 24 Dec 2026", "Gone"],
      ["Clearview 2019", 17, "until 24 Dec", "Archived"],
      ["Clearview spring", 17, "from 1 Mar 2027", "No audio"],
    ]);
    expect(rows[0]).toMatchObject({ code: "CP1", lengthMs: 30_000 });
    expect(spotRows(campaign("a"), names, TODAY, "en")[0]?.share).toBe(100);
  });

  test("in a line of the list", () => {
    expect(spotsWords(campaign("a"), names, "en")).toBe("Clearview winter · 0:30");
    expect(
      spotsWords(
        campaign("a", {
          spots: [
            { itemId: "spring", share: 1, startsOn: null, endsOn: null },
            { itemId: "winter", share: 2, startsOn: null, endsOn: null },
            { itemId: "dusty", share: 1, startsOn: null, endsOn: null },
          ],
        }),
        names,
        "en",
      ),
    ).toBe("Clearview winter · 0:30 and 2 more");
    expect(
      spotsWords(campaign("a", { spots: [{ itemId: "spring", share: 1, startsOn: null, endsOn: null }] }), names, "en"),
    ).toBe("Clearview spring");
    expect(spotsWords(campaign("a", { spots: [] }), names, "en")).toBe("No spot yet");
  });

  test("a campaign under its name", () => {
    expect(campaignLine(campaign("a"), clientWords(campaign("a"), names, "en"), 1, "en")).toBe(
      "Opticians · 1 Jan – 31 Dec 2026 · 1 spot · 1 airing plan at this station",
    );
    expect(campaignLine(campaign("a", { spots: [] }), { name: "x", sector: null, archived: false }, 0, "en")).toBe(
      "1 Jan – 31 Dec 2026 · 0 spots · 0 airing plans at this station",
    );
  });
});

/** A break of a winter's day at the station. */
function aBreak(
  day: string,
  hour: number,
  breakTypeId: string,
  spots: PlacedSpot[],
  more: Partial<AdBreak> = {},
): AdBreak {
  return {
    hourStartsAt: `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`,
    day,
    hour,
    breakTypeId,
    ordinal: 0,
    sourceId: null,
    waiting: false,
    started: false,
    scheduled: true,
    plannedAt: null,
    lengthMs: 0,
    maxSpots: null,
    maxMs: null,
    spots,
    ...more,
  };
}

describe("its plays in a week", () => {
  let made = 0;
  const spot = (campaignId: string | null, more: Partial<PlacedSpot> = {}): PlacedSpot => {
    made += 1;
    return {
      id: `pl_${made}`,
      hourStartsAt: "",
      breakTypeId: "top",
      ordinal: 0,
      position: 0,
      itemId: "winter",
      origin: "planner",
      campaignId,
      ruleId: null,
      sourceId: null,
      locked: false,
      dropped: [],
      standsFor: null,
      durationMs: 30_000,
      ...more,
    };
  };
  const view = {
    breaks: [
      aBreak("2026-12-14", 8, "top", [spot("a"), spot("b")], { started: true }),
      aBreak("2026-12-14", 8, "mid", [spot("a", { dropped: ["sector_separation"] })], { started: true }),
      aBreak("2026-12-14", 17, "top", [spot("a")]),
      aBreak("2026-12-15", 8, "top", [spot(null)]),
      aBreak("2026-12-15", 8, "mid", [spot("a")]),
      aBreak("2026-12-20", 12, "top", [spot("a"), spot("b")]),
    ],
  };

  test("how many spots each campaign has", () => {
    expect([...playCounts(view)]).toEqual([
      ["a", 5],
      ["b", 2],
    ]);
  });

  test("a row per day and a column per hour it plays in, each play with the break the address names", () => {
    const grid = weekGrid(view, "a", "2026-12-14");
    expect(grid.hours).toEqual([8, 12, 17]);
    expect(grid.days.map((day) => [day.day, day.plays])).toEqual([
      ["2026-12-14", 3],
      ["2026-12-15", 1],
      ["2026-12-16", 0],
      ["2026-12-17", 0],
      ["2026-12-18", 0],
      ["2026-12-19", 0],
      ["2026-12-20", 1],
    ]);
    // Two plays in one hour, in its first and its second break.
    expect(grid.days[0]?.cells[0]?.map((play) => [play.hourKey, play.nr, play.started])).toEqual([
      ["8", 1, true],
      ["8", 2, true],
    ]);
    expect(grid.days[0]?.cells[2]?.map((play) => play.hourKey)).toEqual(["17"]);
    expect(grid.days[1]?.cells[0]?.map((play) => play.nr)).toEqual([2]);
    expect(grid.days[2]?.cells).toEqual([[], [], []]);
    expect(grid).toMatchObject({ plays: 5, toCome: 3, gaveUp: 1 });
    expect(weekWords(grid, "en")).toBe("5 plays · 3 still to come · 1 gave up a wish to get a place");
  });

  test("the second 02:00 of the night the clocks go back is 2b", () => {
    const night = {
      breaks: [
        aBreak("2026-10-25", 2, "top", [spot("a")], { hourStartsAt: "2026-10-25T00:00:00.000Z" }),
        aBreak("2026-10-25", 2, "mid", [spot("a")], { hourStartsAt: "2026-10-25T00:00:00.000Z" }),
        aBreak("2026-10-25", 2, "top", [spot("a")], { hourStartsAt: "2026-10-25T01:00:00.000Z" }),
      ],
    };
    const grid = weekGrid(night, "a", "2026-10-19");
    expect(grid.hours).toEqual([2]);
    expect(grid.days[6]?.cells[0]?.map((play) => [play.hourKey, play.nr])).toEqual([
      ["2", 1],
      ["2", 2],
      ["2b", 1],
    ]);
  });

  test("the words under the week", () => {
    expect(weekWords({ plays: 0, toCome: 0, gaveUp: 0 }, "en")).toBe("No plays in this week");
    expect(weekWords({ plays: 28, toCome: 28, gaveUp: 0 }, "en")).toBe("28 plays");
    expect(weekWords({ plays: 28, toCome: 0, gaveUp: 0 }, "en")).toBe("28 plays");
    expect(weekWords({ plays: 1, toCome: 0, gaveUp: 0 }, "en")).toBe("1 play");
    // A campaign nobody else plays in the week grid of.
    expect(weekGrid(view, "nobody", "2026-12-14")).toMatchObject({ hours: [], plays: 0 });
  });
});

describe("what to look at, and the list as a whole", () => {
  const noAudio = campaign("silent", { spots: [{ itemId: "spring", share: 1, startsOn: null, endsOn: null }] });
  const empty = campaign("empty", {
    status: "planned",
    startsOn: "2027-01-04",
    endsOn: "2027-03-01",
    spots: [],
    rules: [],
  });

  test("what stands in the way of a campaign that runs or is to come", () => {
    expect(campaignNotes(campaign("a"), names, "en")).toEqual([]);
    expect(campaignNotes(empty, names, "en").map((note) => note.badge)).toEqual(["No spot", "No airing plan"]);
    expect(campaignNotes(noAudio, names, "en")).toEqual([
      {
        badge: "No audio",
        said: "Clearview spring has no audio yet: its plays are planned, and an ad break plays on without it until the audio is there.",
      },
    ]);
    const more = campaign("more", {
      spots: [
        { itemId: "dusty", share: 1, startsOn: null, endsOn: null },
        { itemId: "lost", share: 1, startsOn: null, endsOn: null },
      ],
    });
    expect(campaignNotes(more, names, "en").map((note) => note.badge)).toEqual(["Spot archived", "Spot gone"]);
    // What is over has nothing left to go wrong.
    expect(campaignNotes({ ...noAudio, status: "finished" }, names, "en")).toEqual([]);
    expect(campaignNotes({ ...empty, status: "cancelled" }, names, "en")).toEqual([]);
  });

  test("where else a campaign plays", () => {
    const stations = [
      { id: "dune", name: "Radio Dune" },
      { id: "polder", name: "Radio Polder" },
    ];
    const both = campaign("both", { rules: [rule(), rule({ id: "r2", stationId: "polder" })] });
    expect(elsewhereWords(campaign("a"), "dune", stations, "en")).toBeNull();
    expect(elsewhereWords(both, "dune", stations, "en")).toBe("Also plays at Radio Polder");
    // A station the reader has no role at is counted, not named.
    const three = campaign("three", {
      rules: [rule(), rule({ id: "r2", stationId: "polder" }), rule({ id: "r3", stationId: "hidden" })],
    });
    expect(elsewhereWords(three, "dune", stations, "en")).toBe(
      "Also plays at Radio Polder and 1 station you do not see",
    );
    expect(elsewhereWords(three, "dune", [], "en")).toBe("Also plays at 2 stations you do not see");
    // Seen from a station it asks nothing of, it plays there and not "also" there.
    const away = campaign("away", { rules: [rule({ stationId: "polder" })] });
    expect(elsewhereWords(away, "dune", stations, "en")).toBe("Plays at Radio Polder");
    expect(elsewhereWords(campaign("none", { rules: [] }), "dune", stations, "en")).toBeNull();
  });

  test("a line of the list, and the figures above it", () => {
    const running = campaign("run", {
      endsOn: "2027-06-30",
      rules: [rule(), rule({ id: "elsewhere", stationId: "polder" })],
    });
    const over = campaign("over", { status: "finished", endsOn: "2026-11-30" });
    const all = [running, noAudio, empty, over];
    const plays = new Map([
      ["run", 28],
      ["over", 2],
    ]);
    const rows = campaignRows(all, "all", { stationId: "dune", today: TODAY, names, breakTypes, plays }, "en");
    expect(rows.map((row) => [row.name, row.plays, row.notes.map((note) => note.badge)])).toEqual([
      // It runs and has no play in the week: that is a nought, not a blank.
      ["Campaign silent", 0, ["No audio"]],
      ["Campaign run", 28, []],
      ["Campaign empty", null, ["No spot", "No airing plan"]],
      // Over, but its last plays stand in the week.
      ["Campaign over", 2, []],
    ]);
    expect(rows[1]).toMatchObject({
      id: "run",
      client: { name: "Clearview Opticians", sector: "Opticians" },
      spots: "Clearview winter · 0:30",
      // Only what it asks of this station.
      rules: [{ id: "rule", asks: "4 a day · After the news", hours: "10 13 15 18" }],
      runs: "1 Jan 2026 – 30 Jun 2027",
      state: { word: "Running", tone: "ok", ends: null },
      // Nobody said which stations the reader has, so nothing is said of other stations.
      elsewhere: null,
    });
    const stations = [{ id: "polder", name: "Radio Polder" }];
    const told = campaignRows(
      all,
      "live",
      { stationId: "dune", today: TODAY, names, breakTypes, plays, stations },
      "en",
    );
    expect(told.map((row) => row.elsewhere)).toEqual([null, "Also plays at Radio Polder", null]);
    expect(campaignRows(all, "over", { stationId: "dune", today: TODAY, names, breakTypes, plays }, "en")).toHaveLength(
      1,
    );

    expect(bookStats(all, names, plays, TODAY)).toEqual({
      running: 2,
      toCome: 1,
      endingSoon: 1,
      firstEnds: "2026-12-31",
      plays: 30,
      toLookAt: 2,
    });
    expect(bookStats([], names, plays, TODAY)).toEqual({
      running: 0,
      toCome: 0,
      endingSoon: 0,
      firstEnds: null,
      plays: 0,
      toLookAt: 0,
    });
  });
});

describe("the week in the address", () => {
  test("a week is its Monday; this week is not written", () => {
    expect(weekAsked(undefined, "2026-12-16")).toBe("2026-12-14");
    expect(weekAsked("2026-12-23", "2026-12-16")).toBe("2026-12-21");
    expect(weekAsked("next week", "2026-12-16")).toBe("2026-12-14");
    expect(weekInAddress("2026-12-14", "2026-12-16")).toBeUndefined();
    expect(weekInAddress("2026-12-21", "2026-12-16")).toBe("2026-12-21");
  });

  test("its heading, and how it stands to this week", () => {
    expect(weekHeading("2026-12-14", "2026-12-16")).toBe("Week of 14 Dec");
    expect(weekHeading("2027-01-04", "2026-12-16")).toBe("Week of 4 Jan 2027");
    expect(weekNearWords("2026-12-14", "2026-12-16")).toBe("This week");
    expect(weekNearWords("2026-12-21", "2026-12-16")).toBe("Next week");
    expect(weekNearWords("2026-12-07", "2026-12-16")).toBe("Last week");
    expect(weekNearWords("2026-12-28", "2026-12-16")).toBeNull();
  });
});
