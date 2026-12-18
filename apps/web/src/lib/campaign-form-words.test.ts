import { describe, expect, test } from "bun:test";
import type { Advertiser, Campaign, CampaignRule, Spot } from "../api/ads.ts";
import {
  MOST,
  blankCampaign,
  bodyOfCampaign,
  campaignBodyOf,
  campaignProblems,
  campaignSaveWords,
  cancelButton,
  cancelWords,
  canRemove,
  changeRefused,
  clientChoices,
  hasCampaignProblems,
  isCampaignChanged,
  planningWords,
  removeWords,
  runSaid,
  shareOf,
  sharesOf,
  spotsFor,
  spotsSaid,
  typedCampaignOf,
  withClient,
  withSpot,
} from "./campaign-form-words.ts";

const client = (id: string, name: string, archived = false): Advertiser => ({
  id,
  name,
  sectorId: null,
  reference: null,
  contactName: null,
  email: null,
  phone: null,
  address: null,
  vatNumber: null,
  accountManager: null,
  notes: null,
  archived,
});
const OPTICIAN = client("adv_optician", "Clearview Opticians");
const CAFE = client("adv_cafe", "Café Luna");
const HOTEL = client("adv_hotel", "Harbour Lights Hotel", true);

const spot = (itemId: string, title: string, advertiserId: string, archived = false): Spot => ({
  itemId,
  advertiserId,
  voice: null,
  title,
  code: null,
  durationMs: 20_000,
  hasAudio: true,
  archived,
});

const BOOK = {
  advertisers: [OPTICIAN, CAFE, HOTEL],
  spots: [
    spot("itm_two", "Two for one", OPTICIAN.id),
    spot("itm_frames", "New frames", OPTICIAN.id),
    spot("itm_old", "Old frames", OPTICIAN.id, true),
    spot("itm_brunch", "Brunch at Luna", CAFE.id),
  ],
};

const RULE: CampaignRule = {
  id: "crl_dune",
  stationId: "stn_dune",
  playsPerDay: [4, 4, 4, 4, 4, 2, 2],
  hours: "1".repeat(168),
  breakTypeIds: null,
  position: "any",
  spread: "even",
  weeks: { kind: "all" },
};

const ruleAt = (stationId: string): CampaignRule => ({ ...RULE, id: `crl_${stationId}`, stationId });

const SPRING: Campaign = {
  id: "cmp_spring",
  advertiserId: OPTICIAN.id,
  name: "Spring collection",
  reference: "O-77",
  startsOn: "2027-01-04",
  endsOn: "2027-03-04",
  status: "planned",
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: [
    { itemId: "itm_frames", share: 2, startsOn: null, endsOn: null },
    { itemId: "itm_two", share: 1, startsOn: "2027-01-18", endsOn: null },
  ],
  rules: [RULE],
};

describe("the form as it opens", () => {
  test("a new campaign starts empty, for the client it was opened for", () => {
    expect(blankCampaign(null, BOOK)).toEqual({
      client: "",
      name: "",
      reference: "",
      from: "",
      to: "",
      apart: { advertiser: true, sector: true, voice: false },
      notes: "",
      spots: [],
    });
    const typed = blankCampaign(OPTICIAN.id, BOOK);
    expect(typed.client).toBe(OPTICIAN.id);
    // Their spots that are not put away, by title; none is chosen where there is a choice.
    expect(typed.spots.map((one) => [one.title, one.plays, one.share])).toEqual([
      ["New frames", false, "1"],
      ["Two for one", false, "1"],
    ]);
    // A client that is put away, or that the book does not know, is not booked for.
    expect(blankCampaign(HOTEL.id, BOOK).client).toBe("");
    expect(blankCampaign("adv_nobody", BOOK).client).toBe("");
  });

  test("a client with one spot has it chosen; another client brings their own spots", () => {
    const typed = blankCampaign(CAFE.id, BOOK);
    expect(typed.spots).toEqual([
      { itemId: "itm_brunch", title: "Brunch at Luna", plays: true, share: "1", from: "", to: "" },
    ]);
    const moved = withClient(typed, OPTICIAN.id, BOOK);
    expect(moved.client).toBe(OPTICIAN.id);
    expect(moved.spots.map((one) => one.title)).toEqual(["New frames", "Two for one"]);
    expect(withClient(typed, "", BOOK).spots).toEqual([]);
  });

  test("a campaign opens with what it says, its spots among the client's", () => {
    expect(typedCampaignOf(SPRING, BOOK)).toEqual({
      client: OPTICIAN.id,
      name: "Spring collection",
      reference: "O-77",
      from: "2027-01-04",
      to: "2027-03-04",
      apart: { advertiser: true, sector: true, voice: false },
      notes: "",
      spots: [
        { itemId: "itm_frames", title: "New frames", plays: true, share: "2", from: "", to: "" },
        { itemId: "itm_two", title: "Two for one", plays: true, share: "1", from: "2027-01-18", to: "" },
      ],
    });
    // A spot it plays stays in the form when it is put away, and when the book has lost it.
    const held = [
      { itemId: "itm_old", share: 1, startsOn: null, endsOn: null },
      { itemId: "itm_gone", share: 3, startsOn: null, endsOn: null },
    ];
    expect(spotsFor(OPTICIAN.id, held, BOOK).map((one) => [one.title, one.plays, one.share])).toEqual([
      ["A spot that is gone", true, "3"],
      ["New frames", false, "1"],
      ["Old frames", true, "1"],
      ["Two for one", false, "1"],
    ]);
  });

  test("the clients to book for are those not put away, by name", () => {
    expect(clientChoices(BOOK)).toEqual([
      { id: CAFE.id, name: "Café Luna" },
      { id: OPTICIAN.id, name: "Clearview Opticians" },
    ]);
  });
});

describe("what shows to be wrong", () => {
  const good = { ...typedCampaignOf(SPRING, BOOK) };

  test("a form that says a whole campaign has no problem", () => {
    expect(campaignProblems(good, "en")).toEqual({});
    expect(hasCampaignProblems({})).toBe(false);
  });

  test("a client, a name and both days are needed", () => {
    expect(campaignProblems(blankCampaign(null, BOOK), "en")).toEqual({
      client: "Choose the advertiser the campaign is for.",
      name: "Give the campaign a name.",
      from: "Choose its first day on air.",
      to: "Choose its last day on air.",
    });
    expect(campaignProblems({ ...good, name: " \u0301 " }, "en").name).toBe("Give the campaign a name.");
    expect(hasCampaignProblems(campaignProblems({ ...good, name: "" }, "en"))).toBe(true);
  });

  test("the last day is not before the first; one day is a campaign", () => {
    // Said once, of the campaign: its spots, which run on its days, are not each told the same.
    expect(campaignProblems({ ...good, to: "2027-01-03" }, "en")).toEqual({
      to: "The last day lies before the first.",
    });
    const oneDay = { ...good, to: "2027-01-04", spots: [] };
    expect(campaignProblems(oneDay, "en")).toEqual({});
    expect(campaignProblems({ ...good, from: "4 January" }, "en").from).toBe("Choose its first day on air.");
  });

  test("texts keep to what the API takes", () => {
    expect(campaignProblems({ ...good, reference: "x".repeat(MOST.reference + 1) }, "en").reference).toBe(
      "This takes 60 characters at most.",
    );
    expect(campaignProblems({ ...good, notes: "x".repeat(MOST.notes + 1) }, "en").notes).toBe(
      "This takes 4000 characters at most.",
    );
    expect(campaignProblems({ ...good, name: "x".repeat(MOST.name + 1) }, "en").name).toBe(
      "This takes 200 characters at most.",
    );
  });

  test("a share is a whole number from 1 to 100, for the spots that play", () => {
    expect(shareOf("1")).toBe(1);
    expect(shareOf(" 100 ")).toBe(100);
    for (const typed of ["0", "101", "1.5", "", "two", "-1"]) expect(shareOf(typed)).toBeNull();
    expect(campaignProblems(withSpot(good, "itm_frames", { share: "0" }), "en").spots).toEqual({
      itm_frames: { share: "A share is a whole number from 1 to 100." },
    });
    // What does not play is not judged.
    expect(campaignProblems(withSpot(good, "itm_frames", { share: "0", plays: false }), "en")).toEqual({});
  });

  test("a spot's own days are in order, counted with the campaign's where it has none", () => {
    expect(campaignProblems(withSpot(good, "itm_two", { from: "2027-02-01", to: "2027-01-20" }), "en").spots).toEqual({
      itm_two: { days: "The spot ends before it starts." },
    });
    // It starts after the campaign has ended.
    expect(campaignProblems(withSpot(good, "itm_two", { from: "2027-03-05", to: "" }), "en").spots).toEqual({
      itm_two: { days: "The spot ends before it starts." },
    });
    // Both can be wrong at once.
    expect(campaignProblems(withSpot(good, "itm_two", { from: "soon", share: "" }), "en").spots).toEqual({
      itm_two: { share: "A share is a whole number from 1 to 100.", days: "Its days are dates, or left empty." },
    });
    expect(campaignProblems(withSpot(good, "itm_two", { from: "", to: "2027-01-04" }), "en")).toEqual({});
  });

  test("the days say how long it is on air, and that days gone by play nothing", () => {
    expect(runSaid({ from: "2027-01-04", to: "2027-03-04" }, "2026-12-14", "en")).toBe("60 days on air.");
    expect(runSaid({ from: "2027-01-04", to: "2027-01-04" }, "2026-12-14", "en")).toBe("1 day on air.");
    expect(runSaid({ from: "2026-12-01", to: "2026-12-31" }, "2026-12-14", "en")).toBe(
      "31 days on air, and it has started: it is planned from today on.",
    );
    expect(runSaid({ from: "2026-11-01", to: "2026-11-30" }, "2026-12-14", "en")).toBe(
      "30 days, all of them past: it plays nothing.",
    );
    expect(runSaid({ from: "2027-01-04", to: "" }, "2026-12-14", "en")).toBeNull();
    expect(runSaid({ from: "2027-01-04", to: "2027-01-03" }, "2026-12-14", "en")).toBeNull();
  });
});

describe("what is sent", () => {
  test("the campaign whole, with the rules it has and only the spots that play", () => {
    const typed = {
      ...withSpot(typedCampaignOf(SPRING, BOOK), "itm_two", { plays: false }),
      name: "  Spring collection 2027 ",
      reference: " ",
      notes: " Call before it starts. ",
      apart: { advertiser: true, sector: false, voice: true },
    };
    expect(campaignBodyOf(typed, SPRING.rules, false)).toEqual({
      advertiserId: OPTICIAN.id,
      name: "Spring collection 2027",
      reference: null,
      startsOn: "2027-01-04",
      endsOn: "2027-03-04",
      cancelled: false,
      separation: { advertiser: true, sector: false, voice: true },
      notes: "Call before it starts.",
      spots: [{ itemId: "itm_frames", share: 2, startsOn: null, endsOn: null }],
      rules: [RULE],
    });
  });

  test("a form that says what the campaign says is no change; the order of the spots says nothing", () => {
    const typed = typedCampaignOf(SPRING, BOOK);
    expect(isCampaignChanged(SPRING, typed)).toBe(false);
    expect(isCampaignChanged(SPRING, { ...typed, spots: typed.spots.toReversed() })).toBe(false);
    expect(isCampaignChanged(SPRING, { ...typed, name: "Spring" })).toBe(true);
    expect(isCampaignChanged(SPRING, { ...typed, to: "2027-03-05" })).toBe(true);
    expect(isCampaignChanged(SPRING, { ...typed, apart: { ...typed.apart, voice: true } })).toBe(true);
    expect(isCampaignChanged(SPRING, withSpot(typed, "itm_two", { share: "3" }))).toBe(true);
    expect(isCampaignChanged(SPRING, withSpot(typed, "itm_two", { from: "" }))).toBe(true);
    expect(isCampaignChanged(SPRING, withSpot(typed, "itm_two", { plays: false }))).toBe(true);
  });

  test("a campaign is sent back as it is to be cancelled or started again", () => {
    expect(bodyOfCampaign(SPRING, true)).toEqual({
      advertiserId: OPTICIAN.id,
      name: "Spring collection",
      reference: "O-77",
      startsOn: "2027-01-04",
      endsOn: "2027-03-04",
      cancelled: true,
      separation: { advertiser: true, sector: true, voice: false },
      notes: null,
      spots: SPRING.spots,
      rules: [RULE],
    });
  });

  test("the spots share the plays by their share", () => {
    const typed = typedCampaignOf(SPRING, BOOK);
    expect([...sharesOf(typed)]).toEqual([
      ["itm_frames", 67],
      ["itm_two", 33],
    ]);
    expect([...sharesOf(withSpot(typed, "itm_two", { plays: false }))]).toEqual([["itm_frames", 100]]);
    // While a share cannot be read nothing is said.
    expect(sharesOf(withSpot(typed, "itm_two", { share: "" })).size).toBe(0);
    expect(spotsSaid(typed, "en")).toBe(
      "2 spots share the campaign's plays by their share: 2 plays twice as often as 1.",
    );
    expect(spotsSaid(withSpot(typed, "itm_two", { plays: false }), "en")).toBe(
      "One spot takes all of the campaign's plays.",
    );
    expect(spotsSaid({ client: OPTICIAN.id, spots: typed.spots.map((one) => ({ ...one, plays: false })) }, "en")).toBe(
      "No spot is chosen: the campaign plays nothing until it has one.",
    );
    expect(spotsSaid({ client: OPTICIAN.id, spots: [] }, "en")).toBe(
      "This advertiser has no spot yet. A spot is added on their page; the campaign can be booked now and given its spot later.",
    );
    expect(spotsSaid({ client: "", spots: [] }, "en")).toBe(
      "Choose the advertiser first: a campaign plays their spots.",
    );
  });

  test("the button says what it does", () => {
    expect(campaignSaveWords(true, false, "en")).toBe("Book the campaign");
    expect(campaignSaveWords(true, true, "en")).toBe("The campaign is being booked…");
    expect(campaignSaveWords(false, false, "en")).toBe("Save");
    expect(campaignSaveWords(false, true, "en")).toBe("Saving…");
  });
});

describe("what planning said", () => {
  const stations = [
    { id: "stn_dune", name: "Radio Dune" },
    { id: "stn_polder", name: "Radio Polder" },
  ];

  test("a line per station in the organisation's order, with what found no place and why", () => {
    expect(
      planningWords(
        [
          {
            stationId: "stn_gone",
            planned: 0,
            unplaced: [
              { day: "2027-01-04", reason: "no_spot", count: 1 },
              { day: "2027-01-05", reason: "no_spot", count: 1 },
            ],
            unplacedPlays: 2,
          },
          { stationId: "stn_dune", planned: 46, unplaced: [], unplacedPlays: 0 },
          {
            stationId: "stn_polder",
            planned: 1,
            unplaced: [
              { day: "2027-01-04", reason: "full", count: 2 },
              { day: "2027-01-05", reason: "full", count: 1 },
              { day: "2027-01-05", reason: "no_break", count: 1 },
              { day: "2027-01-06", reason: "something new", count: 1 },
            ],
            unplacedPlays: 5,
          },
        ],
        stations,
        "en",
      ),
    ).toEqual([
      { said: "Radio Dune: 46 plays stand in the ad breaks from today on.", short: false },
      {
        said: "Radio Polder: 1 play stands in the ad breaks from today on. 5 plays found no place: 3 because the ad breaks it may play in were full, 1 because the station has no ad break in the hours it asks for, 1 for a reason this page does not know.",
        short: true,
      },
      {
        said: "Another station: nothing of it stands in the ad breaks from today on. 2 plays found no place, because none of its spots runs on that day.",
        short: true,
      },
    ]);
    // A long list comes cut short: its lines do not add up, so no reason is given a count.
    expect(
      planningWords(
        [
          {
            stationId: "stn_dune",
            planned: 10,
            unplaced: [
              { day: "2027-01-04", reason: "full", count: 3 },
              { day: "2027-01-04", reason: "no_break", count: 1 },
            ],
            unplacedPlays: 300,
          },
        ],
        stations,
        "en",
      ),
    ).toEqual([
      {
        said: "Radio Dune: 10 plays stand in the ad breaks from today on. 300 plays found no place, many of them because the ad breaks it may play in were full.",
        short: true,
      },
    ]);
    expect(planningWords([], stations, "en")).toEqual([]);
  });
});

describe("who may change it, and cancelling and removing", () => {
  const home = {
    permissions: ["ads.view", "ads.edit"],
    stations: [
      { id: "stn_dune", name: "Radio Dune", permissions: ["station.view", "ads.plan"] },
      { id: "stn_polder", name: "Radio Polder", permissions: ["station.view"] },
    ],
  };

  test("saving takes the right to plan the ads at every station it has a rule at", () => {
    expect(changeRefused(SPRING, home)).toBeNull();
    expect(changeRefused({ rules: [] }, home)).toBeNull();
    expect(changeRefused({ rules: [ruleAt("stn_dune"), ruleAt("stn_polder")] }, home)).toBe(
      "It plays at Radio Polder: changing it takes the right to plan the ads there too.",
    );
    expect(changeRefused({ rules: [ruleAt("stn_polder"), ruleAt("stn_far"), ruleAt("stn_far")] }, home)).toBe(
      "It plays at Radio Polder and a station you have no part in: changing it takes the right to plan the ads there too.",
    );
    expect(changeRefused({ rules: [ruleAt("stn_far"), ruleAt("stn_further")] }, home)).toBe(
      "It plays at 2 stations you have no part in: changing it takes the right to plan the ads there too.",
    );
  });

  test("a campaign is cancelled, and started again", () => {
    expect(cancelButton(SPRING, "en")).toBe("Cancel campaign");
    expect(cancelWords(SPRING, "2026-12-14", "en")).toEqual({
      question: 'Cancel "Spring collection"?',
      said: "It plays nothing from now on, at any station, and its places in the ad breaks to come are given up. What aired stays in the reports. It can be started again.",
      yes: "Cancel it",
      doing: "Cancelling it…",
    });
    const cancelled = { ...SPRING, status: "cancelled" as const };
    expect(cancelButton(cancelled, "en")).toBe("Start again");
    expect(cancelWords(cancelled, "2026-12-14", "en")).toMatchObject({
      question: 'Start "Spring collection" again?',
      said: "It is planned again from today on, at every station it has an airing plan at.",
      yes: "Start it again",
    });
    expect(cancelWords({ ...cancelled, rules: [] }, "2026-12-14", "en").said).toBe(
      "It counts as booked again. It has no airing plan yet, so nothing is planned.",
    );
    expect(cancelWords(cancelled, "2027-03-05", "en").said).toBe(
      "Its last day was 4 Mar, so it plays nothing more; it only stops counting as cancelled.",
    );
  });

  test("only a campaign that has not started is removed, also one that was cancelled before it did", () => {
    const today = "2026-12-14";
    expect(canRemove({ status: "planned", startsOn: "2027-01-04" }, today)).toBe(true);
    expect(canRemove({ status: "cancelled", startsOn: "2027-01-04" }, today)).toBe(true);
    expect(canRemove({ status: "cancelled", startsOn: today }, today)).toBe(false);
    for (const status of ["running", "finished"] as const) {
      expect(canRemove({ status, startsOn: "2026-12-01" }, today)).toBe(false);
    }
    expect(removeWords(SPRING, "en")).toMatchObject({ question: 'Remove "Spring collection"?', yes: "Remove it" });
  });
});
