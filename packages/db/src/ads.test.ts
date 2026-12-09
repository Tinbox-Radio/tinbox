import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { newId } from "./ids.ts";
import {
  adPlacement,
  adSource,
  adSourceBreak,
  adSourceDay,
  advertiser,
  breakType,
  campaign,
  campaignRule,
  campaignRuleBreakType,
  campaignSpot,
  item,
  org,
  sector,
  spot,
  station,
} from "./schema/index.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";

interface Side {
  org: string;
  station: string;
  item: string;
  sector: string;
  advertiser: string;
  campaign: string;
  rule: string;
  /** A break type Tinbox plans itself, and one fed by the ad source. */
  breakType: string;
  fedType: string;
  source: string;
}

const side = (): Side => ({
  org: newId("org"),
  station: newId("station"),
  item: newId("item"),
  sector: newId("sector"),
  advertiser: newId("advertiser"),
  campaign: newId("campaign"),
  rule: newId("campaignRule"),
  breakType: newId("breakType"),
  fedType: newId("breakType"),
  source: newId("adSource"),
});

const ALL_HOURS = "1".repeat(168);
const NOON = new Date("2027-01-11T11:00:00Z");
const SHA = "ab".repeat(32);

const rule = (s: Side, values: Partial<typeof campaignRule.$inferInsert> = {}): typeof campaignRule.$inferInsert => ({
  id: newId("campaignRule"),
  orgId: s.org,
  campaignId: s.campaign,
  stationId: s.station,
  playsPerDay: [4, 4, 4, 4, 4, 4, 4],
  hours: ALL_HOURS,
  ...values,
});

const placement = (
  s: Side,
  values: Partial<typeof adPlacement.$inferInsert> = {},
): typeof adPlacement.$inferInsert => ({
  id: newId("adPlacement"),
  orgId: s.org,
  stationId: s.station,
  hourStartsAt: NOON,
  day: "2027-01-11",
  breakTypeId: s.breakType,
  ordinal: 0,
  position: 0,
  itemId: s.item,
  origin: "planner",
  campaignId: s.campaign,
  ruleId: s.rule,
  ...values,
});

/**
 * Two organisations with the same advertiser, campaign and breaks, and a second station in the
 * first. Can a row lean on a row of another organisation, or of another station?
 */
describe("ads stay with their organisation, and their breaks with their station", () => {
  let t: TestDatabase;
  const a = side();
  const b = side();
  /** A second station of organisation A with its own break types and ad source. */
  const other = { ...side(), org: a.org };

  const breaksOf = async (s: Side) => {
    await t.db.withOrg(s.org, async (tx) => {
      await tx
        .insert(station)
        .values({ id: s.station, orgId: s.org, name: "Main", slug: s.station.slice(4), timezone: "UTC" });
      const own = { orgId: s.org, stationId: s.station };
      await tx
        .insert(adSource)
        .values({ ...own, id: s.source, name: "Spots", nameKey: "spots", format: "onair_spots" });
      await tx.insert(breakType).values([
        { ...own, id: s.breakType, name: "Mid-hour", nameKey: "mid-hour", expectedMs: 60_000 },
        { ...own, id: s.fedType, name: "Network", nameKey: "network", expectedMs: 60_000, adSourceId: s.source },
      ]);
    });
  };

  /** A change in organisation A, not yet started: what a test expects to be refused. */
  const inA = (run: Parameters<typeof t.db.withOrg>[1]) => () => t.db.withOrg(a.org, run);
  const insertRule = (values: Partial<typeof campaignRule.$inferInsert>) =>
    inA((tx) => tx.insert(campaignRule).values(rule(a, values)));
  const insertPlacement = (values: Partial<typeof adPlacement.$inferInsert>) =>
    inA((tx) => tx.insert(adPlacement).values(placement(a, values)));
  const insertDay = (values: Partial<typeof adSourceDay.$inferInsert>) => () =>
    t.db.withOrg(a.org, (tx) =>
      tx.insert(adSourceDay).values({
        orgId: a.org,
        stationId: a.station,
        sourceId: a.source,
        day: "2027-01-11",
        receivedAt: NOON,
        sha256: SHA,
        breaks: 30,
        spots: 44,
        ...values,
      }),
    );
  const mapBreak = (values: Partial<typeof adSourceBreak.$inferInsert>) => () =>
    t.db.withOrg(a.org, (tx) =>
      tx.insert(adSourceBreak).values({
        orgId: a.org,
        stationId: a.station,
        sourceId: a.source,
        key: "14",
        breakTypeId: a.fedType,
        ...values,
      }),
    );

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const [s, slug] of [
      [a, "radio-a"],
      [b, "radio-b"],
    ] as const) {
      await t.db.withOrg(s.org, async (tx) => {
        await tx.insert(org).values({ id: s.org, name: slug, slug });
        await tx.insert(item).values({ id: s.item, orgId: s.org, kind: "spot", title: "Optiek", titleKey: "optiek" });
        await tx.insert(sector).values({ id: s.sector, orgId: s.org, name: "Opticians", nameKey: "opticians" });
        await tx
          .insert(advertiser)
          .values({ id: s.advertiser, orgId: s.org, name: "Zeezicht", nameKey: "zeezicht", sectorId: s.sector });
        await tx.insert(spot).values({ orgId: s.org, itemId: s.item, advertiserId: s.advertiser });
        await tx.insert(campaign).values({
          id: s.campaign,
          orgId: s.org,
          advertiserId: s.advertiser,
          name: "Winter",
          startsOn: "2027-01-01",
          endsOn: "2027-03-31",
        });
      });
      await breaksOf(s);
      await t.db.withOrg(s.org, async (tx) => {
        await tx.insert(campaignSpot).values({ orgId: s.org, campaignId: s.campaign, itemId: s.item });
        await tx.insert(campaignRule).values(rule(s, { id: s.rule }));
      });
    }
    await breaksOf(other);
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("each organisation sees only its own advertisers, campaigns and placements", async () => {
    await t.db.withOrg(a.org, (tx) => tx.insert(adPlacement).values(placement(a)));
    const seen = await t.db.withOrg(b.org, async (tx) => ({
      sectors: await tx.select({ id: sector.id }).from(sector),
      advertisers: await tx.select({ id: advertiser.id }).from(advertiser),
      spots: await tx.select({ id: spot.itemId }).from(spot),
      campaigns: await tx.select({ id: campaign.id }).from(campaign),
      rules: await tx.select({ id: campaignRule.id }).from(campaignRule),
      sources: await tx.select({ id: adSource.id }).from(adSource),
      placements: await tx.select({ id: adPlacement.id }).from(adPlacement),
    }));
    expect(seen).toEqual({
      sectors: [{ id: b.sector }],
      advertisers: [{ id: b.advertiser }],
      spots: [{ id: b.item }],
      campaigns: [{ id: b.campaign }],
      rules: [{ id: b.rule }],
      sources: [{ id: b.source }],
      placements: [],
    });
  });

  test("nothing of an advertiser or a campaign points into another organisation", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "advertiser_sector_fk",
        inA((tx) =>
          tx
            .insert(advertiser)
            .values({ id: newId("advertiser"), orgId: a.org, name: "X", nameKey: "x", sectorId: b.sector }),
        ),
      ],
      [
        "spot_advertiser_fk",
        inA((tx) => tx.update(spot).set({ advertiserId: b.advertiser }).where(eq(spot.itemId, a.item))),
      ],
      [
        "campaign_advertiser_fk",
        inA((tx) => tx.update(campaign).set({ advertiserId: b.advertiser }).where(eq(campaign.id, a.campaign))),
      ],
      [
        "campaign_spot_spot_fk",
        inA((tx) => tx.insert(campaignSpot).values({ orgId: a.org, campaignId: a.campaign, itemId: b.item })),
      ],
      ["campaign_rule_campaign_fk", inA((tx) => tx.insert(campaignRule).values(rule(a, { campaignId: b.campaign })))],
      ["campaign_rule_station_fk", inA((tx) => tx.insert(campaignRule).values(rule(a, { stationId: b.station })))],
      ["ad_placement_item_fk", inA((tx) => tx.insert(adPlacement).values(placement(a, { itemId: b.item })))],
      [
        "ad_placement_campaign_fk",
        inA((tx) => tx.insert(adPlacement).values(placement(a, { campaignId: b.campaign }))),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });

  test("a rule and a placement name break types of their own station only", async () => {
    const own = { orgId: a.org, stationId: a.station, ruleId: a.rule };
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "campaign_rule_break_type_type_fk",
        inA((tx) => tx.insert(campaignRuleBreakType).values({ ...own, breakTypeId: other.breakType })),
      ],
      [
        "campaign_rule_break_type_rule_fk",
        inA((tx) =>
          tx
            .insert(campaignRuleBreakType)
            .values({ orgId: a.org, stationId: other.station, ruleId: a.rule, breakTypeId: other.breakType }),
        ),
      ],
      [
        "ad_placement_break_type_fk",
        inA((tx) => tx.insert(adPlacement).values(placement(a, { breakTypeId: other.breakType }))),
      ],
      [
        "ad_placement_source_fk",
        inA((tx) =>
          tx
            .insert(adPlacement)
            .values(placement(a, { origin: "source", campaignId: null, ruleId: null, sourceId: other.source })),
        ),
      ],
      [
        "break_type_ad_source_fk",
        inA((tx) => tx.update(breakType).set({ adSourceId: other.source }).where(eq(breakType.id, a.breakType))),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
    await t.db.withOrg(a.org, (tx) => tx.insert(campaignRuleBreakType).values({ ...own, breakTypeId: a.breakType }));
  });

  test("a campaign ends on or after its first day, and its spots have a share from 1 to 100", async () => {
    const dates = t.db.withOrg(a.org, (tx) =>
      tx.update(campaign).set({ endsOn: "2026-12-31" }).where(eq(campaign.id, a.campaign)),
    );
    expect(await databaseError(dates)).toContain("campaign_ends_after_start");
    const where = and(eq(campaignSpot.campaignId, a.campaign), eq(campaignSpot.itemId, a.item));
    for (const share of [0, 101]) {
      const attempt = t.db.withOrg(a.org, (tx) => tx.update(campaignSpot).set({ share }).where(where));
      expect(await databaseError(attempt)).toContain("campaign_spot_share_range");
    }
    const flight = t.db.withOrg(a.org, (tx) =>
      tx.update(campaignSpot).set({ startsOn: "2027-02-01", endsOn: "2027-01-31" }).where(where),
    );
    expect(await databaseError(flight)).toContain("campaign_spot_ends_after_start");
  });

  test("a rule has seven numbers of plays, a whole week of hours and a whole cycle or none", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      ["campaign_rule_plays_per_weekday", insertRule({ playsPerDay: [1, 1, 1, 1, 1, 1] })],
      ["campaign_rule_plays_per_weekday", insertRule({ playsPerDay: [1, 1, 1, 1, 1, 1, -1] })],
      ["campaign_rule_plays_per_weekday", insertRule({ playsPerDay: [1, 1, 1, 1, 1, 1, 501] })],
      ["campaign_rule_hours_format", insertRule({ hours: "1".repeat(167) })],
      ["campaign_rule_hours_format", insertRule({ hours: `${"1".repeat(167)}X` })],
      ["campaign_rule_cycle_whole", insertRule({ weeks: "cycle" })],
      ["campaign_rule_cycle_whole", insertRule({ weeks: "cycle", cycleLength: 3 })],
      ["campaign_rule_cycle_whole", insertRule({ weeks: "even", cycleLength: 2, cycleWeek: 1 })],
      ["campaign_rule_cycle_range", insertRule({ weeks: "cycle", cycleLength: 3, cycleWeek: 4 })],
      ["campaign_rule_cycle_range", insertRule({ weeks: "cycle", cycleLength: 1, cycleWeek: 1 })],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
    await insertRule({ weeks: "cycle", cycleLength: 3, cycleWeek: 3, spread: "every_hour", position: "last" })();
  });

  test("an ad source's break names map onto break types that it feeds, each break once", async () => {
    await mapBreak({})();
    await mapBreak({ key: "42", ordinal: 1 })();
    const attempts: [string, () => Promise<unknown>][] = [
      // The break type is planned by Tinbox, not fed by this source.
      ["ad_source_break_type_fk", mapBreak({ key: "03", breakTypeId: a.breakType })],
      ["ad_source_break_type_fk", mapBreak({ key: "03", breakTypeId: other.fedType })],
      ["ad_source_break_target_key", mapBreak({ key: "15" })],
      ["ad_source_break_source_id_key_pk", mapBreak({ ordinal: 2 })],
      ["ad_source_break_key_filled", mapBreak({ key: "", ordinal: 3 })],
      ["ad_source_break_ordinal_range", mapBreak({ key: "50", ordinal: 60 })],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
    // While the mapping stands, the break type cannot be handed to Tinbox's own planner.
    const handOver = t.db.withOrg(a.org, (tx) =>
      tx.update(breakType).set({ adSourceId: null }).where(eq(breakType.id, a.fedType)),
    );
    expect(await databaseError(handOver)).toContain("ad_source_break_type_fk");
  });

  test("a break type offers only positions that exist", async () => {
    const attempt = t.admin(`update break_type set positions = '{first,third}' where id = $1`, [a.breakType]);
    expect(await databaseError(attempt)).toContain("break_type_positions_known");
    const [row] = await t.db.withOrg(a.org, (tx) =>
      tx.select({ positions: breakType.positions }).from(breakType).where(eq(breakType.id, a.breakType)),
    );
    expect(row?.positions).toEqual(["first", "second", "last"]);
  });

  test("a placement is on the hour, says where it came from and what it gave up", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      ["ad_placement_on_the_hour", insertPlacement({ hourStartsAt: new Date("2027-01-11T11:00:01Z") })],
      ["ad_placement_places_not_negative", insertPlacement({ position: -1 })],
      ["ad_placement_places_not_negative", insertPlacement({ ordinal: -1 })],
      ["ad_placement_source_whole", insertPlacement({ sourceId: a.source })],
      ["ad_placement_source_whole", insertPlacement({ origin: "source", campaignId: null, ruleId: null })],
      ["ad_placement_planner_has_campaign", insertPlacement({ campaignId: null })],
      ["ad_placement_dropped_known", insertPlacement({ dropped: ["position", "price"] })],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
    await insertPlacement({ origin: "manual", campaignId: null, ruleId: null, locked: true, position: 1 })();
    await insertPlacement({
      origin: "source",
      campaignId: null,
      ruleId: null,
      sourceId: a.source,
      breakTypeId: a.fedType,
    })();
    await insertPlacement({ dropped: ["position", "sector_separation"], position: 2 })();
  });

  test("a day's file is kept once per source and day", async () => {
    await insertDay({})();
    const attempts: [string, () => Promise<unknown>][] = [
      ["ad_source_day_source_id_day_pk", insertDay({})],
      ["ad_source_day_sha256_format", insertDay({ day: "2027-01-12", sha256: "AB".repeat(32) })],
      ["ad_source_day_counts_not_negative", insertDay({ day: "2027-01-12", spots: -1 })],
      ["ad_source_day_source_fk", insertDay({ day: "2027-01-12", stationId: other.station })],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });

  test("a campaign that has placements cannot be removed; one without takes its spots and rules along", async () => {
    const aired = t.db.withOrg(a.org, (tx) => tx.delete(campaign).where(eq(campaign.id, a.campaign)));
    expect(await databaseError(aired)).toContain("ad_placement_campaign_fk");

    const scratch = newId("campaign");
    const scratchRule = newId("campaignRule");
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(campaign).values({
        id: scratch,
        orgId: a.org,
        advertiserId: a.advertiser,
        name: "Draft",
        startsOn: "2027-05-01",
        endsOn: "2027-05-31",
      });
      await tx.insert(campaignSpot).values({ orgId: a.org, campaignId: scratch, itemId: a.item });
      await tx.insert(campaignRule).values(rule(a, { id: scratchRule, campaignId: scratch }));
      await tx
        .insert(campaignRuleBreakType)
        .values({ orgId: a.org, stationId: a.station, ruleId: scratchRule, breakTypeId: a.breakType });
      await tx.delete(campaign).where(eq(campaign.id, scratch));
    });
    const left = await t.admin(
      `select (select count(*)::int from campaign_spot where campaign_id = $1) as spots,
              (select count(*)::int from campaign_rule where campaign_id = $1) as rules,
              (select count(*)::int from campaign_rule_break_type where rule_id = $2) as types`,
      [scratch, scratchRule],
    );
    expect(left).toEqual([{ spots: 0, rules: 0, types: 0 }]);
  });

  test("an advertiser with campaigns or spots, and a sector in use, cannot be removed", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "_advertiser_fk",
        () => t.db.withOrg(a.org, (tx) => tx.delete(advertiser).where(eq(advertiser.id, a.advertiser))),
      ],
      ["advertiser_sector_fk", () => t.db.withOrg(a.org, (tx) => tx.delete(sector).where(eq(sector.id, a.sector)))],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });

  test("names are unique within the organisation, or the station for an ad source", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "sector_org_name_key",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(sector).values({ id: newId("sector"), orgId: a.org, name: "OPTICIANS", nameKey: "opticians" }),
          ),
      ],
      [
        "advertiser_org_name_key",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx
              .insert(advertiser)
              .values({ id: newId("advertiser"), orgId: a.org, name: "Zeezicht", nameKey: "zeezicht" }),
          ),
      ],
      [
        "ad_source_station_name_key",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(adSource).values({
              id: newId("adSource"),
              orgId: a.org,
              stationId: a.station,
              name: "Spots",
              nameKey: "spots",
              format: "onair_spots",
            }),
          ),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });
});
