import { describe, expect, test } from "bun:test";
import type { AdBreak, AdsBook, Campaign, PlacedSpot } from "../api/ads.ts";
import { breakColumns, breakRows, type SpotLine } from "./ad-words.ts";
import {
  LAST,
  noCampaign,
  actsOf,
  addressOf,
  blankPlacement,
  breakId,
  campaignsFor,
  hasPlace,
  isOpen,
  moveOf,
  moveProblem,
  moveSaying,
  moveTargets,
  newPlacementOf,
  placeChoices,
  placeWord,
  placedItemOf,
  placementProblem,
  playNote,
  spotSaid,
  takeOutAsked,
  typedMoveOf,
  unlockAsked,
  withItem,
  withTarget,
  type PlacedItem,
} from "./placement-words.ts";

const ZONE = "Europe/Brussels";
const NINE = "2026-12-16T08:00:00.000Z";
const TEN = "2026-12-16T09:00:00.000Z";
const ELEVEN = "2026-12-16T10:00:00.000Z";

let made = 0;

const spot = (more: Partial<PlacedSpot> = {}): PlacedSpot => ({
  id: `apl_${++made}`,
  hourStartsAt: NINE,
  breakTypeId: "top",
  ordinal: 0,
  position: 0,
  itemId: "itm_spring",
  origin: "planner",
  campaignId: "cmp_fresh",
  ruleId: "rul_1",
  sourceId: null,
  locked: false,
  dropped: [],
  standsFor: null,
  durationMs: 20_000,
  ...more,
});

const breakAt = (hourStartsAt: string, hour: number, more: Partial<AdBreak> = {}): AdBreak => ({
  hourStartsAt,
  day: "2026-12-16",
  hour,
  breakTypeId: "top",
  ordinal: 0,
  sourceId: null,
  waiting: false,
  started: false,
  scheduled: true,
  plannedAt: null,
  lengthMs: 0,
  maxSpots: 3,
  maxMs: 90_000,
  spots: [],
  ...more,
});

const TYPES = {
  top: { name: "After the news", opensWith: null, closesWith: null, archived: false },
  mid: { name: "After the ident", opensWith: null, closesWith: null, archived: false },
  net: { name: "Network", opensWith: null, closesWith: null, archived: false },
};

const item = (more: Partial<PlacedItem> = {}): PlacedItem => ({
  id: "itm_promo",
  title: "Radio Dune in your pocket",
  kind: "promo",
  lengthMs: 15_000,
  problem: null,
  ...more,
});

const line = (place: number, client: string | null, title: string): SpotLine => ({
  id: `apl_line_${place}`,
  place,
  title,
  code: null,
  client,
  sector: null,
  campaign: null,
  lengthMs: 20_000,
  checks: [],
});

/** A campaign that plays the spot "itm_spring" at Radio Dune all December. */
const campaign = (more: Partial<Campaign> = {}): Campaign => ({
  id: "cmp_fresh",
  advertiserId: "adv_crumb",
  name: "Fresh every morning",
  reference: null,
  startsOn: "2026-12-01",
  endsOn: "2026-12-31",
  status: "running",
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: [{ itemId: "itm_spring", share: 1, startsOn: null, endsOn: null }],
  rules: [
    {
      id: "rul_1",
      stationId: "stn_dune",
      playsPerDay: [1, 1, 1, 1, 1, 1, 1],
      hours: "1".repeat(168),
      breakTypeIds: null,
      position: "any",
      spread: "even",
      weeks: { kind: "all" },
    },
  ],
  ...more,
});

describe("what a break takes", () => {
  test("changes while its hour has not started and Tinbox plans it", () => {
    expect(isOpen(breakAt(NINE, 9))).toBe(true);
    expect(isOpen(breakAt(NINE, 9, { started: true }))).toBe(false);
    expect(isOpen(breakAt(NINE, 9, { sourceId: "src_1" }))).toBe(false);
  });

  test("one more spot while a place is free, and always where its type sets no number", () => {
    expect(hasPlace(breakAt(NINE, 9, { spots: [spot(), spot()] }))).toBe(true);
    expect(hasPlace(breakAt(NINE, 9, { spots: [spot(), spot(), spot()] }))).toBe(false);
    expect(hasPlace(breakAt(NINE, 9, { maxSpots: null, spots: [spot(), spot(), spot(), spot()] }))).toBe(true);
  });
});

describe("what may be done to a spot", () => {
  const planned = spot();
  const byHand = spot({ origin: "manual", locked: true, campaignId: null, ruleId: null });
  const here = breakAt(NINE, 9, { spots: [planned, byHand] });
  const view = { breaks: [here, breakAt(TEN, 10)] };

  test("a campaign's play is moved and locked; locked, it is let go; it comes out through its campaign", () => {
    expect(actsOf(planned, here, view)).toEqual({ move: true, lock: "lock", out: false });
    expect(actsOf({ ...planned, locked: true }, here, view)).toEqual({ move: true, lock: "unlock", out: false });
  });

  test("a spot a person placed is moved and taken out, and has no lock: it stays anyway", () => {
    expect(actsOf(byHand, here, view)).toEqual({ move: true, lock: null, out: true });
  });

  test("nothing to another planner's spot, and nothing in a break that takes no changes", () => {
    const nothing = { move: false, lock: null, out: false };
    expect(actsOf(spot({ origin: "source", sourceId: "src_1" }), here, view)).toEqual(nothing);
    expect(actsOf(planned, { ...here, started: true }, view)).toEqual(nothing);
    expect(actsOf(byHand, { ...here, sourceId: "src_1" }, view)).toEqual(nothing);
  });

  test("a spot alone in the day's only open break has nowhere to move to", () => {
    const alone = breakAt(NINE, 9, { spots: [byHand] });
    const over = breakAt(TEN, 10, { started: true });
    expect(actsOf(byHand, alone, { breaks: [alone, over] }).move).toBe(false);
    expect(actsOf(byHand, alone, { breaks: [alone, breakAt(TEN, 10)] }).move).toBe(true);
  });

  test("a spot goes by what its line shows first, with its place where two lines show the same", () => {
    const lines = [
      line(1, "Crumb and Crust", "Bakery spring"),
      line(2, null, "Flowers for mum"),
      line(3, "Crumb and Crust", "Harvest loaf"),
    ];
    expect(lines.map((one) => spotSaid(one, lines, "en"))).toEqual([
      "Crumb and Crust, first in the ad break",
      "Flowers for mum",
      "Crumb and Crust, 3rd in the ad break",
    ]);
  });
});

describe("a place in a break", () => {
  test("places are said as people count them", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map((place) => placeWord(place, "en"))).toEqual([
      "First",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
      "101st",
    ]);
  });

  test("a spot goes before each of the others, or last", () => {
    expect(placeChoices(["Crumb and Crust", "Café Luna"], "en")).toEqual([
      { value: "0", label: "First, before Crumb and Crust" },
      { value: "1", label: "2nd, before Café Luna" },
      { value: LAST, label: "Last, after Café Luna" },
    ]);
    expect(placeChoices([], "en")).toEqual([{ value: LAST, label: "The only spot of the ad break" }]);
  });

  test("the place it has is said to be the one", () => {
    expect(placeChoices(["Crumb and Crust", "Café Luna"], "en", "1").map((choice) => choice.label)).toEqual([
      "First, before Crumb and Crust",
      "2nd, before Café Luna (where it stands)",
      "Last, after Café Luna",
    ]);
    expect(placeChoices(["Crumb and Crust"], "en", LAST).at(-1)?.label).toBe(
      "Last, after Crumb and Crust (where it stands)",
    );
  });
});

describe("a spot added by hand", () => {
  const advertisers: AdsBook["advertisers"] = [
    {
      id: "adv_crumb",
      name: "Crumb and Crust",
      sectorId: null,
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
  ];
  const book = (campaigns: Campaign[]) => ({ campaigns, advertisers });
  const asked = (campaigns: Campaign[], day = "2026-12-16", station = "stn_dune") =>
    campaignsFor("itm_spring", day, station, book(campaigns));

  test("it may play for a campaign that plays it at this station that day", () => {
    expect(asked([campaign()])).toEqual([{ value: "cmp_fresh", label: "Fresh every morning · Crumb and Crust" }]);
    expect(asked([campaign({ advertiserId: "adv_gone" })])).toEqual([
      { value: "cmp_fresh", label: "Fresh every morning" },
    ]);
  });

  test("not for one that is cancelled, runs on other days, plays at another station or has another spot", () => {
    expect(asked([campaign({ cancelledAt: "2026-12-10T08:00:00.000Z" })])).toEqual([]);
    expect(asked([campaign()], "2027-01-01")).toEqual([]);
    expect(asked([campaign()], "2026-11-30")).toEqual([]);
    expect(asked([campaign()], "2026-12-16", "stn_polder")).toEqual([]);
    expect(asked([campaign({ rules: [] })])).toEqual([]);
    expect(asked([campaign({ spots: [{ itemId: "itm_other", share: 1, startsOn: null, endsOn: null }] })])).toEqual([]);
  });

  test("a spot with days of its own plays for the campaign only on those", () => {
    const fromTheTwentieth = campaign({
      spots: [{ itemId: "itm_spring", share: 1, startsOn: "2026-12-20", endsOn: null }],
    });
    expect(asked([fromTheTwentieth])).toEqual([]);
    expect(asked([fromTheTwentieth], "2026-12-20")).toHaveLength(1);
    const untilTheTenth = campaign({
      spots: [{ itemId: "itm_spring", share: 1, startsOn: null, endsOn: "2026-12-10" }],
    });
    expect(asked([untilTheTenth])).toEqual([]);
    expect(asked([untilTheTenth], "2026-12-10")).toHaveLength(1);
  });

  test("the campaigns are offered by name", () => {
    const other = campaign({ id: "cmp_harvest", name: "Harvest loaf" });
    expect(asked([other, campaign()]).map((choice) => choice.label)).toEqual([
      "Fresh every morning · Crumb and Crust",
      "Harvest loaf · Crumb and Crust",
    ]);
  });

  test("a chosen item plays for the campaign that has it when that is one alone, else for none until one is chosen", () => {
    const one = [{ value: "cmp_fresh", label: "Fresh every morning" }];
    const two = [...one, { value: "cmp_harvest", label: "Harvest loaf" }];
    expect(withItem(blankPlacement(), item(), one).campaign).toBe("cmp_fresh");
    expect(withItem(blankPlacement(), item(), two).campaign).toBe(noCampaign("en").value);
    expect(withItem({ ...blankPlacement(), campaign: "cmp_old", place: "1" }, item(), [])).toEqual({
      item: item(),
      campaign: "",
      place: "1",
    });
  });

  test("an item of the library is taken with why it would not play", () => {
    const found = {
      id: "itm_two",
      title: "Two for one",
      kind: "spot" as const,
      lengthMs: null,
      archived: false,
      audio: null,
    };
    expect(placedItemOf(found)).toEqual({
      id: "itm_two",
      title: "Two for one",
      kind: "spot",
      lengthMs: null,
      problem: "no_audio",
    });
    expect(playNote(placedItemOf(found), "en")).toBe(
      "It will not play as it is: no audio is stored for it. It keeps its place in the ad break until it can.",
    );
    expect(playNote(item(), "en")).toBeNull();
    expect(playNote(null, "en")).toBeNull();
  });

  test("what keeps it out shows before it is sent: no spot, another kind, more time than is left", () => {
    const here = breakAt(NINE, 9, { spots: [spot({ durationMs: 40_000 }), spot({ durationMs: 40_000 })] });
    expect(placementProblem(blankPlacement(), here, "en")).toBe("Choose the spot it plays.");
    expect(placementProblem({ ...blankPlacement(), item: item({ kind: "song" }) }, here, "en")).toBe(
      "Only a spot or a promo of the library goes in an ad break. This is a song.",
    );
    expect(placementProblem({ ...blankPlacement(), item: item({ lengthMs: 15_000 }) }, here, "en")).toBe(
      "This spot takes 0:15 and the ad break has 0:10 left.",
    );
    expect(placementProblem({ ...blankPlacement(), item: item({ lengthMs: 10_000 }) }, here, "en")).toBeNull();
    // A length that is not known is the API's to judge, and so is a break without a limit.
    expect(placementProblem({ ...blankPlacement(), item: item({ lengthMs: null }) }, here, "en")).toBeNull();
    expect(placementProblem({ ...blankPlacement(), item: item() }, { ...here, maxMs: null }, "en")).toBeNull();
  });

  test("it is sent with its break, its campaign and its place; last is the API's own choice", () => {
    const here = breakAt(NINE, 9, { ordinal: 1 });
    expect(newPlacementOf(blankPlacement(), here)).toBeNull();
    expect(newPlacementOf({ item: item(), campaign: "", place: LAST }, here)).toEqual({
      hourStartsAt: NINE,
      breakTypeId: "top",
      ordinal: 1,
      itemId: "itm_promo",
      campaignId: null,
    });
    expect(newPlacementOf({ item: item(), campaign: "cmp_fresh", place: "0" }, here)).toEqual({
      hourStartsAt: NINE,
      breakTypeId: "top",
      ordinal: 1,
      itemId: "itm_promo",
      campaignId: "cmp_fresh",
      position: 0,
    });
  });
});

describe("a spot moved", () => {
  const first = spot({ position: 0 });
  const second = spot({ position: 1, durationMs: 30_000 });
  const third = spot({ position: 2 });
  const here = breakAt(NINE, 9, { spots: [first, second, third] });
  const empty = breakAt(TEN, 10);
  const mid = breakAt(TEN, 10, {
    breakTypeId: "mid",
    maxSpots: 4,
    maxMs: 120_000,
    spots: [spot({ hourStartsAt: TEN })],
  });
  const full = breakAt(ELEVEN, 11, { spots: [spot(), spot(), spot()] });
  const over = breakAt("2026-12-16T07:00:00.000Z", 8, { started: true });
  const fed = breakAt(ELEVEN, 11, { breakTypeId: "net", sourceId: "src_1", maxSpots: null, maxMs: null });
  const view = { breaks: [over, here, empty, mid, full, fed], breakTypes: TYPES };
  const columns = breakColumns(view, "en");
  const targets = moveTargets(here, view, columns, ZONE, "en");

  test("the form opens on the spot where it stands", () => {
    expect(typedMoveOf(first, here)).toEqual({ to: breakId(here), place: "0" });
    expect(typedMoveOf(second, here)).toEqual({ to: breakId(here), place: "1" });
    expect(typedMoveOf(third, here)).toEqual({ to: breakId(here), place: LAST });
  });

  test("it can go to its own break and to every other that takes changes and has a place free", () => {
    expect(targets.map((target) => target.label)).toEqual([
      "09:00 · After the news · where it stands",
      "10:00 · After the news · 0 of 3 spots",
      "10:00 · After the ident · 1 of 4 spots",
    ]);
    expect(targets.map((target) => target.value)).toEqual([breakId(here), breakId(empty), breakId(mid)]);
  });

  test("a break without a number of places says how many spots it holds", () => {
    const open = breakAt(TEN, 10, { maxSpots: null, spots: [spot()] });
    const shown = moveTargets(here, { breaks: [here, open] }, columns, ZONE, "en");
    expect(shown.at(-1)?.label).toBe("10:00 · After the news · 1 spot");
  });

  test("another break chosen puts it last there; its own break chosen puts it back where it stands", () => {
    expect(withTarget(breakId(mid), second, here)).toEqual({ to: breakId(mid), place: LAST });
    expect(withTarget(breakId(here), second, here)).toEqual({ to: breakId(here), place: "1" });
  });

  test("what keeps it from going there shows before it is sent", () => {
    const tight = breakAt(TEN, 10, { maxMs: 40_000, spots: [spot({ durationMs: 20_000 })] });
    const shown = moveTargets(here, { breaks: [here, tight] }, columns, ZONE, "en");
    expect(moveProblem({ to: breakId(tight), place: LAST }, second, here, shown, "en")).toBe(
      "This spot takes 0:30 and that ad break has 0:20 left.",
    );
    expect(moveProblem({ to: breakId(tight), place: LAST }, first, here, shown, "en")).toBeNull();
    expect(moveProblem({ to: "nowhere", place: LAST }, first, here, shown, "en")).toBe(
      "Choose the ad break it goes to.",
    );
    // Its own break has room for it whatever its length: it stands there.
    expect(moveProblem({ to: breakId(here), place: "0" }, second, { ...here, maxMs: 10_000 }, shown, "en")).toBeNull();
  });

  test("within its break only its place is sent, counted among the others; where it stands sends nothing", () => {
    expect(moveOf({ to: breakId(here), place: "0" }, first, here, here)).toBeNull();
    expect(moveOf({ to: breakId(here), place: LAST }, third, here, here)).toBeNull();
    expect(moveOf({ to: breakId(here), place: "0" }, third, here, here)).toEqual({ position: 0 });
    expect(moveOf({ to: breakId(here), place: "1" }, first, here, here)).toEqual({ position: 1 });
    expect(moveOf({ to: breakId(here), place: LAST }, first, here, here)).toEqual({ position: 2 });
  });

  test("to another break the break is sent, and its place there unless it goes last", () => {
    expect(moveOf({ to: breakId(mid), place: LAST }, first, here, mid)).toEqual({
      hourStartsAt: TEN,
      breakTypeId: "mid",
      ordinal: 0,
    });
    expect(moveOf({ to: breakId(mid), place: "0" }, first, here, mid)).toEqual({
      hourStartsAt: TEN,
      breakTypeId: "mid",
      ordinal: 0,
      position: 0,
    });
  });

  test("a move says what it does besides moving", () => {
    const held = "It stays where you put it when the ads are planned again";
    expect(moveSaying(first, here, ZONE, "en")).toBe(`${held}.`);
    expect(moveSaying(first, null, ZONE, "en")).toBe(`${held}.`);
    expect(moveSaying(first, mid, ZONE, "en")).toBe(
      `${held}, and still counts as its campaign's play of 09:00: that hour gets no other in its place.`,
    );
    // A play that was moved before still is the play of the hour it was planned in.
    const moved = spot({ hourStartsAt: TEN, standsFor: NINE, locked: true });
    expect(moveSaying(moved, full, ZONE, "en")).toContain("its campaign's play of 09:00");
    expect(moveSaying(moved, here, ZONE, "en")).toBe(`${held}.`);
    // A spot a person placed is nobody's planned play.
    expect(moveSaying(spot({ origin: "manual", ruleId: null }), mid, ZONE, "en")).toBe(`${held}.`);
  });

  test("a break is found in the day's grid by its hour and which break of the hour it is", () => {
    const shown = { ...view, sources: {}, items: {}, problems: {}, campaigns: {}, advertisers: {}, sectors: {} };
    const rows = breakRows(shown, columns, "en");
    expect(addressOf(here, rows)).toEqual({ hour: "9", nr: 1 });
    expect(addressOf(mid, rows)).toEqual({ hour: "10", nr: 2 });
    expect(addressOf(breakAt("2026-12-17T09:00:00.000Z", 10), rows)).toBeNull();
  });
});

describe("locked, let go, taken out", () => {
  test("a play that stands in its own hour is let go without a question", () => {
    expect(unlockAsked(spot({ locked: true }), "Crumb and Crust", ZONE, "en")).toBeNull();
    expect(unlockAsked(spot({ locked: true, standsFor: NINE }), "Crumb and Crust", ZONE, "en")).toBeNull();
  });

  test("a play that was moved from another hour is asked about: the planner puts it back", () => {
    expect(
      unlockAsked(spot({ hourStartsAt: TEN, standsFor: NINE, locked: true }), "Crumb and Crust", ZONE, "en"),
    ).toEqual({
      question: "Unlock Crumb and Crust?",
      said: "This play was moved here from 09:00. Unlocked, it is the planner's again, which puts it back in the hour its campaign asks for.",
      yes: "Unlock it",
      doing: "Unlocking…",
    });
  });

  test("taking a spot out is asked first", () => {
    expect(takeOutAsked("Radio Dune in your pocket", "en")).toMatchObject({
      question: "Take Radio Dune in your pocket out of this ad break?",
      yes: "Take it out",
    });
  });
});
