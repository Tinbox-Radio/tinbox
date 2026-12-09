import { describe, expect, test } from "bun:test";
import { SPOTS_FIXTURE } from "./spots-fixture.ts";
import { blocksOf, mapSpots, type MappedSpots } from "./spots-map.ts";
import type { SpotsCampaign, SpotsExport, SpotsRule, SpotsRuleCommercial } from "./spots-model.ts";
import { spotsExportOf } from "./spots-source.ts";

const FOUR = "000000000010010100100000";
const DAYTIME = "000000011111111111110000";

const campaign = (id: number, more: Partial<SpotsCampaign> = {}): SpotsCampaign => ({
  id,
  name: `Campaign ${id}`,
  accountIds: [1],
  startsOn: "2027-03-01",
  endsOn: "2027-03-31",
  status: 4,
  branchSeparation: false,
  voiceSeparation: false,
  ...more,
});

const rule = (id: number, campaignId: number, more: Partial<SpotsRule> = {}): SpotsRule => ({
  id,
  campaignId,
  blockPosition: 2,
  event: 4,
  position: null,
  startsOn: "2027-03-01",
  endsOn: "2027-03-31",
  per: 2,
  dayParts: [{ weeks: 9, days: Array.from({ length: 7 }, () => ({ hours: FOUR, plays: 4 })) }],
  ...more,
});

const plays = (id: number, ruleId: number, commercialId: number, more: Partial<SpotsRuleCommercial> = {}) => ({
  id,
  ruleId,
  commercialId,
  percentage: 100,
  inactiveFrom: null,
  replaces: null,
  ...more,
});

/** One client with one campaign, one rule and one commercial, unless given others. */
const tiny = (more: Partial<SpotsExport> = {}): SpotsExport => ({
  branches: [{ id: 1, name: "Optiek" }],
  accounts: [{ id: 1, number: "AC00000001", name: "Optiek Zeezicht", branchId: 1 }],
  commercials: [
    { id: 1, name: "Spot one", code: "CP00000001" },
    { id: 2, name: "Spot two", code: "CP00000002" },
    { id: 3, name: "Spot three", code: "CP00000003" },
  ],
  campaigns: [campaign(1)],
  rules: [rule(1, 1)],
  ruleCommercials: [plays(1, 1, 1)],
  blocks: [
    { minute: 3, name: "After the news", blockPosition: 1, event: 4, maxSpots: 3, maxMs: 120_000 },
    { minute: 14, name: "Block at 14", blockPosition: 2, event: 4, maxSpots: 10, maxMs: 300_000 },
    { minute: 42, name: "Block at 42", blockPosition: 2, event: 4, maxSpots: 10, maxMs: 300_000 },
  ],
  tunes: { before: null, after: null },
  ...more,
});

const codes = (mapped: MappedSpots): string[] => mapped.notes.map((note) => note.code);

/** The place Tinbox gives a rule that asks for Spots' place, and what the import noted. */
const placeOf = (position: number | null) => {
  const mapped = mapSpots(tiny({ rules: [rule(1, 1, { position })] }));
  return [mapped.campaigns[0]?.rules[0]?.position, codes(mapped)];
};

/** The shares of a campaign's commercials with these percentages. */
const sharesOf = (...percentages: number[]) =>
  mapSpots(
    tiny({ ruleCommercials: percentages.map((percentage, index) => plays(index + 1, 1, index + 1, { percentage })) }),
  ).campaigns[0]?.spots.map((spot) => spot.share);

describe("the fixture, shaped like Radio Beach's export", () => {
  const mapped = mapSpots(spotsExportOf(SPOTS_FIXTURE));

  test("branches become sectors and accounts advertisers, with Spots' number as their reference", () => {
    expect(mapped.sectors).toEqual([
      { ref: 1, name: "Optiek" },
      { ref: 2, name: "Fietsenwinkel" },
      { ref: 3, name: "Bakkerij" },
    ]);
    expect(mapped.advertisers).toEqual([
      { ref: 1, name: "Optiek Zeezicht", reference: "AC00000001", sectorRef: 1 },
      { ref: 2, name: "Fietsen De Duin", reference: "AC00000002", sectorRef: 2 },
      { ref: 3, name: 'Bakkerij "Het Strand", Koksijde', reference: "AC00000003", sectorRef: null },
      { ref: 4, name: "Brillen Noordzee", reference: "AC00000004", sectorRef: 1 },
    ]);
  });

  test("a commercial is the spot of the client whose campaign plays it", () => {
    expect(mapped.spots.map((spot) => [spot.code, spot.advertiserRef])).toEqual([
      ["CP00000001", 1],
      ["CP00000002", 2],
      ["CP00000003", 1],
      ["CP00000004", 3],
      ["CP00000005", 4],
    ]);
  });

  test("named hours: one play in each hour, in the break after the news", () => {
    const [spring] = mapped.campaigns;
    expect(spring).toMatchObject({
      ref: 1,
      advertiserRef: 1,
      name: "Lente 2027",
      startsOn: "2027-03-01",
      endsOn: "2027-06-30",
      cancelled: false,
      voiceSeparation: false,
    });
    expect(spring?.rules).toEqual([
      {
        ref: "1/9",
        blocks: [3],
        playsPerDay: [4, 4, 4, 4, 4, 4, 4],
        hours: FOUR.repeat(7),
        spread: "every_hour",
        weeks: "all",
        position: "any",
      },
    ]);
  });

  test("a replaced commercial ends the day before its successor starts", () => {
    expect(mapped.campaigns[0]?.spots).toEqual([
      { commercialRef: 1, share: 1, startsOn: null, endsOn: "2027-04-30" },
      { commercialRef: 3, share: 1, startsOn: "2027-05-01", endsOn: null },
    ]);
  });

  test("equal spread: so many plays a weekday, spread over the hours, in both mid-hour blocks", () => {
    const sale = mapped.campaigns[1];
    expect(sale).toMatchObject({ ref: 2, advertiserRef: 2, voiceSeparation: true, cancelled: false });
    expect(sale?.rules).toEqual([
      {
        ref: "2/9",
        blocks: [14, 42],
        playsPerDay: [6, 6, 6, 6, 6, 0, 0],
        hours: DAYTIME.repeat(5) + "0".repeat(48),
        spread: "even",
        weeks: "all",
        position: "first",
      },
    ]);
  });

  test("a campaign takes the days its rule ran", () => {
    expect(mapped.campaigns[2]).toMatchObject({ ref: 3, startsOn: "2025-09-01", endsOn: "2025-10-15" });
  });

  test("cancelled stays cancelled; one that was never approved comes in cancelled too", () => {
    expect(mapped.campaigns.map((entry) => [entry.ref, entry.cancelled])).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, true],
      [5, true],
      [6, true],
    ]);
    expect(mapped.campaigns[4]).toMatchObject({ rules: [], spots: [] });
  });

  test("what was odd is noted, once each", () => {
    expect(mapped.notes).toEqual([
      { code: "rule_dates_differ", example: 'campaign 3 "Vers brood"' },
      { code: "campaign_without_rule", example: 'campaign 5 "Nooit gepland"' },
      { code: "campaign_not_active", example: 'campaign 6 "Nog niet goedgekeurd"' },
    ]);
  });
});

describe("the blocks a rule plays in", () => {
  test("those with its block position and event", () => {
    const { blocks } = tiny();
    expect(blocksOf({ blockPosition: 1, event: 4 }, { blocks })).toEqual([3]);
    expect(blocksOf({ blockPosition: 2, event: 4 }, { blocks })).toEqual([14, 42]);
    expect(blocksOf({ blockPosition: 2, event: 5 }, { blocks })).toEqual([]);
  });

  test("a block that two clocks have counts once", () => {
    const [first] = tiny().blocks;
    expect(blocksOf({ blockPosition: 1, event: 4 }, { blocks: first ? [first, first] : [] })).toEqual([3]);
  });

  test("a rule without a block is left out and noted; its campaign still comes in", () => {
    const mapped = mapSpots(tiny({ rules: [rule(1, 1, { blockPosition: 7 })] }));
    expect(mapped.campaigns).toHaveLength(1);
    expect(mapped.campaigns[0]?.rules).toEqual([]);
    expect(mapped.notes).toEqual([{ code: "rule_without_block", example: "rule 1 of campaign 1" }]);
  });
});

describe("a rule's weeks, place and spread", () => {
  test("even and odd weeks are separate rules of the campaign", () => {
    const days = Array.from({ length: 7 }, () => ({ hours: FOUR, plays: 4 }));
    const mapped = mapSpots(
      tiny({
        rules: [
          rule(1, 1, {
            dayParts: [
              { weeks: 1, days },
              { weeks: 2, days: days.map((day) => ({ ...day, hours: DAYTIME, plays: 13 })) },
            ],
          }),
        ],
      }),
    );
    expect(mapped.campaigns[0]?.rules.map((entry) => [entry.ref, entry.weeks, entry.playsPerDay[0]])).toEqual([
      ["1/1", "even", 4],
      ["1/2", "odd", 13],
    ]);
    expect(mapped.notes).toEqual([]);
  });

  test("a week of the month is not guessed at", () => {
    const days = Array.from({ length: 7 }, () => ({ hours: FOUR, plays: 4 }));
    const mapped = mapSpots(
      tiny({
        rules: [
          rule(1, 1, {
            dayParts: [
              { weeks: 4, days },
              { weeks: 9, days },
            ],
          }),
        ],
      }),
    );
    expect(mapped.campaigns[0]?.rules.map((entry) => entry.ref)).toEqual(["1/9"]);
    expect(codes(mapped)).toEqual(["weeks_not_imported"]);
  });

  test("first, last and second are Tinbox's; third and fourth become any place", () => {
    expect(placeOf(null)).toEqual(["any", []]);
    expect(placeOf(1)).toEqual(["first", []]);
    expect(placeOf(2)).toEqual(["last", []]);
    expect(placeOf(3)).toEqual(["second", []]);
    expect(placeOf(4)).toEqual(["any", ["position_not_imported"]]);
    expect(placeOf(5)).toEqual(["any", ["position_not_imported"]]);
  });

  test("a spread the import does not know is spread evenly, and says so", () => {
    const mapped = mapSpots(tiny({ rules: [rule(1, 1, { per: 3 })] }));
    expect(mapped.campaigns[0]?.rules[0]?.spread).toBe("even");
    expect(codes(mapped)).toEqual(["spread_not_known"]);
  });
});

describe("a campaign's commercials", () => {
  test("shares are the percentages in their smallest whole numbers", () => {
    expect(sharesOf(100, 100)).toEqual([1, 1]);
    expect(sharesOf(50, 25, 25)).toEqual([2, 1, 1]);
    expect(sharesOf(66.6, 33.4)).toEqual([67, 33]);
    expect(sharesOf(0, 100)).toEqual([1, 100]);
  });

  test("a commercial that was replaced before the campaign began, or on the day it came, never ran", () => {
    const mapped = mapSpots(
      tiny({
        ruleCommercials: [
          plays(1, 1, 1, { inactiveFrom: "2027-03-01" }),
          plays(2, 1, 2, { inactiveFrom: "2027-03-01", replaces: 1 }),
          plays(3, 1, 3, { replaces: 2 }),
        ],
      }),
    );
    expect(mapped.campaigns[0]?.spots).toEqual([{ commercialRef: 3, share: 1, startsOn: null, endsOn: null }]);
    expect(codes(mapped)).toEqual(["spot_never_ran", "spot_never_ran"]);
    expect(mapped.spots.map((spot) => spot.ref)).toEqual([3]);
  });

  test("days outside the campaign's own are the campaign's first or last day", () => {
    const mapped = mapSpots(
      tiny({
        ruleCommercials: [
          plays(1, 1, 1, { inactiveFrom: "2027-03-15" }),
          plays(2, 1, 2, { inactiveFrom: "2027-04-20", replaces: 1 }),
        ],
      }),
    );
    expect(mapped.campaigns[0]?.spots).toEqual([
      { commercialRef: 1, share: 1, startsOn: null, endsOn: "2027-03-14" },
      { commercialRef: 2, share: 1, startsOn: "2027-03-15", endsOn: null },
    ]);
  });

  test("a commercial on two rules of a campaign runs whenever either does", () => {
    const mapped = mapSpots(
      tiny({
        rules: [rule(1, 1), rule(2, 1, { blockPosition: 1 })],
        ruleCommercials: [plays(1, 1, 1, { inactiveFrom: "2027-03-15" }), plays(2, 2, 1)],
      }),
    );
    expect(mapped.campaigns[0]?.spots).toEqual([{ commercialRef: 1, share: 1, startsOn: null, endsOn: null }]);
    expect(mapped.campaigns[0]?.rules.map((entry) => entry.blocks)).toEqual([[14, 42], [3]]);
  });

  test("a commercial Spots no longer has is noted and left out", () => {
    const mapped = mapSpots(tiny({ ruleCommercials: [plays(1, 1, 99)] }));
    expect(mapped.campaigns[0]?.spots).toEqual([]);
    expect(mapped.spots).toEqual([]);
    expect(codes(mapped)).toEqual(["unknown_commercial"]);
  });

  test("a commercial that plays for two clients is the first one's spot", () => {
    const mapped = mapSpots(
      tiny({
        accounts: [
          { id: 1, number: null, name: "One", branchId: null },
          { id: 2, number: null, name: "Two", branchId: null },
        ],
        campaigns: [campaign(1), campaign(2, { accountIds: [2] })],
        rules: [rule(1, 1), rule(2, 2)],
        ruleCommercials: [plays(1, 1, 1), plays(2, 2, 1)],
      }),
    );
    expect(mapped.spots).toEqual([{ ref: 1, code: "CP00000001", title: "Spot one", advertiserRef: 1 }]);
    expect(mapped.notes).toEqual([
      { code: "spot_of_several_clients", example: 'commercial 1, campaign 2 "Campaign 2"' },
    ]);
    expect(mapped.campaigns[1]?.spots).toHaveLength(1);
  });
});

describe("clients and campaigns that are out of order", () => {
  test("a campaign for no client, or for one Spots no longer has, is left out", () => {
    const mapped = mapSpots(tiny({ campaigns: [campaign(1, { accountIds: [] }), campaign(2, { accountIds: [77] })] }));
    expect(mapped.campaigns).toEqual([]);
    expect(codes(mapped)).toEqual(["campaign_without_client", "campaign_without_client"]);
  });

  test("a campaign for two clients goes to the first", () => {
    const mapped = mapSpots(
      tiny({
        accounts: [
          { id: 1, number: null, name: "One", branchId: null },
          { id: 2, number: null, name: "Two", branchId: null },
        ],
        campaigns: [campaign(1, { accountIds: [1, 2] })],
      }),
    );
    expect(mapped.campaigns[0]?.advertiserRef).toBe(1);
    expect(codes(mapped)).toEqual(["campaign_of_several_clients"]);
  });

  test("two clients or two branches with one name are told apart; a branch that is gone is no sector", () => {
    const mapped = mapSpots(
      tiny({
        branches: [
          { id: 1, name: "Optiek" },
          { id: 2, name: "optiek " },
        ],
        accounts: [
          { id: 1, number: null, name: "Zeezicht", branchId: 2 },
          { id: 2, number: null, name: "ZEEZICHT", branchId: 9 },
          { id: 3, number: null, name: "  ", branchId: null },
        ],
      }),
    );
    expect(mapped.sectors.map((sector) => sector.name)).toEqual(["Optiek", "optiek (2)"]);
    expect(mapped.advertisers.map((entry) => [entry.name, entry.sectorRef])).toEqual([
      ["Zeezicht", 2],
      ["ZEEZICHT (2)", null],
      ["Unnamed", null],
    ]);
  });

  test("a campaign without a name gets one; names are trimmed", () => {
    const mapped = mapSpots(tiny({ campaigns: [campaign(1, { name: "  " }), campaign(2, { name: " Zomer " })] }));
    expect(mapped.campaigns.map((entry) => entry.name)).toEqual(["Campaign 1", "Zomer"]);
  });

  test("a rule that ran wholly outside its campaign leaves the campaign's days as they are", () => {
    const mapped = mapSpots(tiny({ rules: [rule(1, 1, { startsOn: "2028-01-01", endsOn: "2028-01-31" })] }));
    expect(mapped.campaigns[0]).toMatchObject({ startsOn: "2027-03-01", endsOn: "2027-03-31" });
    expect(codes(mapped)).toEqual(["rule_dates_differ"]);
  });

  test("several rules: the campaign runs from the first rule's first day to the last one's last", () => {
    const mapped = mapSpots(
      tiny({
        rules: [
          rule(1, 1, { startsOn: "2027-03-05", endsOn: "2027-03-10" }),
          rule(2, 1, { startsOn: "2027-03-08", endsOn: "2027-03-20" }),
        ],
      }),
    );
    expect(mapped.campaigns[0]).toMatchObject({ startsOn: "2027-03-05", endsOn: "2027-03-20" });
  });
});
