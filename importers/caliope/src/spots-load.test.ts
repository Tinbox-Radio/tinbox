import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { nameKey, newId } from "@tinbox/db";
import { breakType, importLink, item, org, station } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { z } from "zod";
import { SPOTS_FIXTURE } from "./spots-fixture.ts";
import {
  describeSpotsReport,
  importSpots,
  type SpotsOptions,
  type SpotsReplan,
  type SpotsReport,
} from "./spots-load.ts";
import type { SpotsExport } from "./spots-model.ts";
import { spotsExportOf } from "./spots-source.ts";

const DAY_ONE = new Date("2026-12-09T08:00:00Z");
const DAY_TWO = new Date("2026-12-10T08:00:00Z");
const FOUR = "000000000010010100100000";
const DAYTIME = "000000011111111111110000";

const NEW = { updated: 0, unchanged: 0 };
const SAME = { created: 0, updated: 0 };

const failure = async (attempt: Promise<unknown>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    return String(error);
  }
  return "";
};

const tallies = (report: SpotsReport) => ({
  sectors: report.sectors,
  advertisers: report.advertisers,
  spots: report.spots,
  campaigns: report.campaigns,
  breakLimits: report.breakLimits,
});

const codes = (report: SpotsReport): string[] => report.notes.map((note) => note.code).toSorted();

/** A row of the fixture to copy from. */
const second = <Row>(rows: readonly Row[]): Row => {
  const row = rows[1];
  if (row === undefined) throw new Error("the fixture has no second row");
  return row;
};

const Counts = z.object({
  sectors: z.number(),
  advertisers: z.number(),
  spots: z.number(),
  campaigns: z.number(),
  campaign_spots: z.number(),
  rules: z.number(),
  links: z.number(),
  imports: z.number(),
});
const CampaignRow = z.object({
  name: z.string(),
  advertiser: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  cancelled: z.boolean(),
});
const RuleRow = z.object({
  id: z.string(),
  stationId: z.string(),
  playsPerDay: z.array(z.number()),
  hours: z.string(),
  spread: z.string(),
  weeks: z.string(),
  position: z.string(),
  breaks: z.array(z.string()).nullable(),
});

describe("importing OnAir Spots' clients and campaigns", () => {
  let t: TestDatabase;
  let source: SpotsExport;
  const orgId = newId("org");
  const stationId = newId("station");
  const secondStation = newId("station");
  const otherOrg = newId("org");
  const otherStation = newId("station");
  const top = newId("breakType");
  const mid = newId("breakType");
  const tuneIn = newId("item");
  const ownOpen = newId("item");

  /** What the import asked to plan, and what the caller's planning said. */
  let planned: SpotsReplan[] = [];
  const options = (now: Date, more: Partial<SpotsOptions> = {}): SpotsOptions => ({
    now,
    replan: (_tx, range) => {
      planned.push(range);
      return Promise.resolve({ placed: 40, unplacedPlays: 2 });
    },
    ...more,
  });
  const run = async (now: Date, from: SpotsExport = source, more: Partial<SpotsOptions> = {}) => {
    planned = [];
    return importSpots(t.db, orgId, stationId, from, options(now, more));
  };
  /** The same for the other organisation, whose station has no clocks from Caliope. */
  const runOther = (more: Partial<SpotsOptions> = {}) => {
    planned = [];
    return importSpots(t.db, otherOrg, otherStation, source, options(DAY_ONE, more));
  };
  const counts = async (of = orgId) => {
    const rows = await t.admin(
      `select (select count(*)::int from sector where org_id = $1) as sectors,
                (select count(*)::int from advertiser where org_id = $1) as advertisers,
                (select count(*)::int from spot where org_id = $1) as spots,
                (select count(*)::int from campaign where org_id = $1) as campaigns,
                (select count(*)::int from campaign_spot where org_id = $1) as campaign_spots,
                (select count(*)::int from campaign_rule where org_id = $1) as rules,
                (select count(*)::int from import_link where org_id = $1 and source = 'onair-spots') as links,
                (select count(*)::int from audit_log where org_id = $1 and action = 'ads.import') as imports`,
      [of],
    );
    return Counts.parse(rows[0]);
  };

  const campaigns = async (of = orgId) =>
    z.array(CampaignRow).parse(
      await t.admin(
        `select c.name, a.name as advertiser, c.starts_on::text as "startsOn", c.ends_on::text as "endsOn",
              c.cancelled_at is not null as cancelled
         from campaign c join advertiser a on a.id = c.advertiser_id
        where c.org_id = $1 order by c.starts_on, c.name`,
        [of],
      ),
    );

  const rulesOf = async (name: string, of = orgId) =>
    z.array(RuleRow).parse(
      await t.admin(
        `select r.id, r.station_id as "stationId", r.plays_per_day as "playsPerDay", r.hours, r.spread, r.weeks,
              r.position,
              (select array_agg(b.name order by b.name) from campaign_rule_break_type rb
                 join break_type b on b.id = rb.break_type_id where rb.rule_id = r.id) as breaks
         from campaign_rule r join campaign c on c.id = r.campaign_id
        where c.org_id = $1 and c.name = $2 order by r.created_at, r.id`,
        [of, name],
      ),
    );

  const spotsOf = (name: string) =>
    t.admin(
      `select i.code, cs.share, cs.starts_on::text as "startsOn", cs.ends_on::text as "endsOn"
         from campaign_spot cs join campaign c on c.id = cs.campaign_id join item i on i.id = cs.item_id
        where c.org_id = $1 and c.name = $2 order by i.code`,
      [orgId, name],
    );

  beforeAll(async () => {
    t = await createTestDatabase();
    source = spotsExportOf(SPOTS_FIXTURE);
    for (const [id, slug, stations] of [
      [orgId, "radio-beach", [stationId, secondStation]],
      [otherOrg, "radio-other", [otherStation]],
    ] as const) {
      await t.db.withOrg(id, async (tx) => {
        await tx.insert(org).values({ id, name: slug, slug });
        await tx.insert(station).values(
          stations.map((stationRow, index) => ({
            id: stationRow,
            orgId: id,
            name: `Station ${index}`,
            slug: `station-${index}`,
            timezone: "Europe/Brussels",
          })),
        );
      });
    }
    await t.db.withOrg(orgId, async (tx) => {
      // The library and the clocks came from Caliope before: the spots by their codes, and one
      // break type for the block after the news and one for the two blocks in the hour.
      const spot = (code: string, title: string, more: Partial<typeof item.$inferInsert> = {}) => ({
        id: newId("item"),
        orgId,
        kind: "spot" as const,
        title,
        titleKey: nameKey(title),
        code,
        ...more,
      });
      await tx.insert(item).values([
        spot("CP00000001", "Zeezicht lente"),
        spot("CP00000002", "De Duin koopjes (old)", { archivedAt: DAY_ONE }),
        spot("cp00000002 ", "De Duin koopjes"),
        spot("CP00000003", "Zeezicht lente V2"),
        spot("CP00000004", "Het Strand vers brood"),
        spot("CP00000009", "Nobody's spot"),
        // The tune before every ad block, as Caliope has it; the tune after is not in the library.
        spot("Tune In", "Ads open", { id: tuneIn, kind: "jingle" }),
        spot("OWN", "Our own opening", { id: ownOpen, kind: "jingle" }),
      ]);
      await tx.insert(breakType).values([
        { id: top, orgId, stationId, name: "After the news", nameKey: nameKey("After the news"), expectedMs: 60_000 },
        {
          id: mid,
          orgId,
          stationId,
          name: "Mid-hour",
          nameKey: nameKey("Mid-hour"),
          expectedMs: 90_000,
          maxSpots: 4,
          openItemId: ownOpen,
        },
      ]);
      await tx.insert(importLink).values(
        [
          [3, top],
          [14, mid],
          [42, mid],
        ].map(([block, entityId]) => ({
          orgId,
          source: "caliope",
          kind: "break_type",
          ref: String(block),
          entityId: String(entityId),
        })),
      );
    });
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("the station must exist in the organisation", async () => {
    expect(await failure(importSpots(t.db, orgId, otherStation, source, options(DAY_ONE)))).toContain("has no station");
    expect(await counts()).toMatchObject({ sectors: 0, campaigns: 0, imports: 0 });
  });

  test("a dry run says what would happen, with the planning, and writes nothing", async () => {
    const report = await run(DAY_ONE, source, { dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(tallies(report)).toEqual({
      sectors: { created: 3, ...NEW },
      advertisers: { created: 4, ...NEW, archived: 0 },
      spots: { created: 4, ...NEW, missing: 1 },
      campaigns: { created: 6, ...NEW, cancelled: 0 },
      breakLimits: 2,
    });
    expect(report.planning).toEqual({ from: "2026-12-07", to: "2027-06-30", placed: 40, unplacedPlays: 2 });
    expect(report.breakJingles).toBe(1);
    expect(planned).toEqual([{ from: "2026-12-07", to: "2027-06-30", jingles: true }]);
    expect(await counts()).toEqual({
      sectors: 0,
      advertisers: 0,
      spots: 0,
      campaigns: 0,
      campaign_spots: 0,
      rules: 0,
      links: 0,
      imports: 0,
    });
    expect(await t.admin(`select max_spots from break_type where id = $1`, [top])).toEqual([{ max_spots: null }]);
  });

  test("the first run brings in sectors, advertisers, spots and campaigns", async () => {
    const report = await run(DAY_ONE);
    expect(report.dryRun).toBe(false);
    expect(tallies(report)).toEqual({
      sectors: { created: 3, ...NEW },
      advertisers: { created: 4, ...NEW, archived: 0 },
      spots: { created: 4, ...NEW, missing: 1 },
      campaigns: { created: 6, ...NEW, cancelled: 0 },
      breakLimits: 2,
    });
    expect(await counts()).toEqual({
      sectors: 3,
      advertisers: 4,
      spots: 4,
      campaigns: 6,
      campaign_spots: 5,
      rules: 5,
      // 3 sectors, 4 advertisers, 6 campaigns and 5 rules.
      links: 18,
      imports: 1,
    });
    expect(
      await t.admin(
        `select a.name, a.reference, s.name as sector from advertiser a left join sector s on s.id = a.sector_id
          where a.org_id = $1 order by a.reference`,
        [orgId],
      ),
    ).toEqual([
      { name: "Optiek Zeezicht", reference: "AC00000001", sector: "Optiek" },
      { name: "Fietsen De Duin", reference: "AC00000002", sector: "Fietsenwinkel" },
      { name: 'Bakkerij "Het Strand", Koksijde', reference: "AC00000003", sector: null },
      { name: "Brillen Noordzee", reference: "AC00000004", sector: "Optiek" },
    ]);
  });

  test("a break type without jingles takes the tune Spots plays around every block", async () => {
    // The first run said so to the planning: breaks with a jingle are longer.
    const report = await run(DAY_ONE, source, { dryRun: true });
    expect(report.breakJingles).toBe(0);
    expect(
      await t.admin(
        `select name, open_item_id as open, close_item_id as close from break_type where station_id = $1 order by name`,
        [stationId],
      ),
    ).toEqual([
      { name: "After the news", open: tuneIn, close: null },
      // Its own opening jingle stays.
      { name: "Mid-hour", open: ownOpen, close: null },
    ]);
    expect(report.notes.find((note) => note.code === "tune_not_in_library")).toEqual({
      code: "tune_not_in_library",
      count: 1,
      examples: ["tune out"],
    });
  });

  test("a commercial is the client's spot when the library has its code, whatever its case", async () => {
    expect(
      await t.admin(
        `select i.title, a.name as advertiser from spot s join item i on i.id = s.item_id
           join advertiser a on a.id = s.advertiser_id where s.org_id = $1 order by i.title`,
        [orgId],
      ),
    ).toEqual([
      // Of the two items with the code, the one that is not archived.
      { title: "De Duin koopjes", advertiser: "Fietsen De Duin" },
      { title: "Het Strand vers brood", advertiser: 'Bakkerij "Het Strand", Koksijde' },
      { title: "Zeezicht lente", advertiser: "Optiek Zeezicht" },
      { title: "Zeezicht lente V2", advertiser: "Optiek Zeezicht" },
    ]);
  });

  test("campaigns with their days; cancelled and never approved ones do not play", async () => {
    expect(await campaigns()).toEqual([
      {
        name: "Vers brood",
        advertiser: 'Bakkerij "Het Strand", Koksijde',
        startsOn: "2025-09-01",
        endsOn: "2025-10-15",
        cancelled: false,
      },
      {
        name: "Nieuwe collectie",
        advertiser: "Brillen Noordzee",
        startsOn: "2026-01-01",
        endsOn: "2026-12-31",
        cancelled: true,
      },
      {
        name: "Koopjes",
        advertiser: "Fietsen De Duin",
        startsOn: "2026-12-15",
        endsOn: "2027-01-31",
        cancelled: false,
      },
      {
        name: "Nooit gepland",
        advertiser: "Optiek Zeezicht",
        startsOn: "2027-02-01",
        endsOn: "2027-02-28",
        cancelled: true,
      },
      {
        name: "Lente 2027",
        advertiser: "Optiek Zeezicht",
        startsOn: "2027-03-01",
        endsOn: "2027-06-30",
        cancelled: false,
      },
      {
        name: "Nog niet goedgekeurd",
        advertiser: "Fietsen De Duin",
        startsOn: "2027-04-01",
        endsOn: "2027-04-30",
        cancelled: true,
      },
    ]);
    expect(
      await t.admin(
        `select name, separate_advertiser as advertiser, separate_sector as sector, separate_voice as voice
           from campaign where org_id = $1 and name in ('Koopjes', 'Lente 2027') order by name`,
        [orgId],
      ),
    ).toEqual([
      { name: "Koopjes", advertiser: true, sector: true, voice: true },
      { name: "Lente 2027", advertiser: true, sector: true, voice: false },
    ]);
  });

  test("a campaign's spots with the days each runs; a commercial that is not in the library is left out", async () => {
    expect(await spotsOf("Lente 2027")).toEqual([
      { code: "CP00000001", share: 1, startsOn: null, endsOn: "2027-04-30" },
      { code: "CP00000003", share: 1, startsOn: "2027-05-01", endsOn: null },
    ]);
    expect(await spotsOf("Koopjes")).toEqual([{ code: "cp00000002 ", share: 1, startsOn: null, endsOn: null }]);
    expect(await spotsOf("Nieuwe collectie")).toEqual([]);
  });

  test("rules at the station, in the break types the clocks' ad blocks became", async () => {
    expect(await rulesOf("Lente 2027")).toMatchObject([
      {
        stationId,
        playsPerDay: [4, 4, 4, 4, 4, 4, 4],
        hours: FOUR.repeat(7),
        spread: "every_hour",
        weeks: "all",
        position: "any",
        breaks: ["After the news"],
      },
    ]);
    // The blocks at :14 and :42 are one break type here.
    expect(await rulesOf("Koopjes")).toMatchObject([
      {
        playsPerDay: [6, 6, 6, 6, 6, 0, 0],
        hours: DAYTIME.repeat(5) + "0".repeat(48),
        spread: "even",
        position: "first",
        breaks: ["Mid-hour"],
      },
    ]);
    expect(await rulesOf("Nooit gepland")).toEqual([]);
  });

  test("break types take what a block may hold from Spots", async () => {
    expect(
      await t.admin(
        `select name, max_spots as "maxSpots", max_ms as "maxMs" from break_type where org_id = $1 order by name`,
        [orgId],
      ),
    ).toEqual([
      { name: "After the news", maxSpots: 3, maxMs: 120_000 },
      { name: "Mid-hour", maxSpots: 10, maxMs: 300_000 },
    ]);
  });

  test("the days to come whose ads changed are planned, in the import's own transaction", async () => {
    const report = await run(DAY_TWO, { ...source, campaigns: source.campaigns.filter((entry) => entry.id !== 1) });
    // "Lente 2027" left Spots: it is cancelled, and its days are planned again.
    expect(report.campaigns).toEqual({ created: 0, updated: 0, unchanged: 5, cancelled: 1 });
    expect(planned).toEqual([{ from: "2027-03-01", to: "2027-06-30", jingles: false }]);
    expect(report.planning).toEqual({ from: "2027-03-01", to: "2027-06-30", placed: 40, unplacedPlays: 2 });
    expect((await campaigns()).find((entry) => entry.name === "Lente 2027")).toMatchObject({ cancelled: true });

    // Back in Spots: it plays again, with the same rule as before.
    const [before] = await rulesOf("Lente 2027");
    const back = await run(DAY_TWO);
    expect(back.campaigns).toEqual({ created: 0, updated: 1, unchanged: 5, cancelled: 0 });
    expect((await campaigns()).find((entry) => entry.name === "Lente 2027")).toMatchObject({ cancelled: false });
    expect((await rulesOf("Lente 2027"))[0]?.id).toBe(before?.id);
  });

  test("what was odd is in the report, with examples", async () => {
    const report = await run(DAY_TWO);
    expect(codes(report)).toEqual([
      "campaign_not_active",
      "campaign_without_rule",
      "code_on_several_items",
      "rule_dates_differ",
      "spot_not_in_library",
      "tune_not_in_library",
    ]);
    expect(report.notes.find((note) => note.code === "spot_not_in_library")).toEqual({
      code: "spot_not_in_library",
      count: 1,
      examples: ['CP00000005 "Noordzee collectie"'],
    });
    expect(report.notes.find((note) => note.code === "code_on_several_items")?.examples).toEqual(["CP00000002"]);
  });

  test("running it again changes nothing and plans nothing", async () => {
    const before = await counts();
    const report = await run(DAY_TWO);
    expect(tallies(report)).toEqual({
      sectors: { ...SAME, unchanged: 3 },
      advertisers: { ...SAME, unchanged: 4, archived: 0 },
      spots: { ...SAME, unchanged: 4, missing: 1 },
      campaigns: { ...SAME, unchanged: 6, cancelled: 0 },
      breakLimits: 0,
    });
    expect(report.planning).toBeNull();
    expect(planned).toEqual([]);
    expect(await counts()).toEqual({ ...before, imports: before.imports + 1 });
    expect(
      await t.admin(`select count(*)::int as n from campaign where org_id = $1 and updated_at > $2`, [orgId, DAY_ONE]),
    ).toEqual([{ n: 1 }]);
  });

  test("what changed in Spots changes in Tinbox, and the rule keeps its id", async () => {
    const [ruleBefore] = await rulesOf("Lente 2027");
    const changed: SpotsExport = {
      ...source,
      accounts: source.accounts
        .filter((entry) => entry.id !== 4)
        .map((entry) => (entry.id === 1 ? { ...entry, name: "Optiek Zeezicht Koksijde", branchId: 3 } : entry)),
      campaigns: [
        ...source.campaigns
          .filter((entry) => entry.id !== 4)
          .map((entry) => (entry.id === 1 ? { ...entry, name: "Lente en zomer 2027", endsOn: "2027-07-31" } : entry)),
        { ...second(source.campaigns), id: 7, name: "Koopjes II", startsOn: "2027-02-01", endsOn: "2027-02-14" },
      ],
      rules: [
        ...source.rules
          .filter((entry) => entry.campaignId !== 4)
          .map((entry) =>
            entry.id === 1
              ? {
                  ...entry,
                  endsOn: "2027-07-31",
                  blockPosition: 2,
                  per: 1,
                  dayParts: [{ weeks: 9, days: Array.from({ length: 7 }, () => ({ hours: DAYTIME, plays: 8 })) }],
                }
              : entry,
          ),
        { ...second(source.rules), id: 7, campaignId: 7, startsOn: "2027-02-01", endsOn: "2027-02-14" },
      ],
      ruleCommercials: [
        ...source.ruleCommercials.filter((entry) => entry.ruleId !== 4 && entry.commercialId !== 1),
        { id: 7, ruleId: 7, commercialId: 2, percentage: 100, inactiveFrom: null, replaces: null },
      ],
    };
    const report = await run(DAY_TWO, changed);
    expect(tallies(report)).toEqual({
      sectors: { ...SAME, unchanged: 3 },
      // Renamed and moved to another sector; "Brillen Noordzee" left Spots.
      advertisers: { created: 0, updated: 1, unchanged: 2, archived: 1 },
      spots: { ...SAME, unchanged: 3, missing: 0 },
      // The spring campaign changed, "Koopjes II" is new, "Nieuwe collectie" left Spots.
      campaigns: { created: 1, updated: 1, unchanged: 4, cancelled: 0 },
      breakLimits: 0,
    });
    expect(planned).toEqual([{ from: "2027-02-01", to: "2027-07-31", jingles: false }]);

    expect(
      await t.admin(
        `select a.name, s.name as sector, a.archived_at is not null as archived from advertiser a
           left join sector s on s.id = a.sector_id where a.org_id = $1 and a.reference in ('AC00000001', 'AC00000004')
          order by a.reference`,
        [orgId],
      ),
    ).toEqual([
      { name: "Optiek Zeezicht Koksijde", sector: "Bakkerij", archived: false },
      { name: "Brillen Noordzee", sector: "Optiek", archived: true },
    ]);
    expect((await campaigns()).filter((entry) => entry.startsOn >= "2027-02-01" && !entry.cancelled)).toEqual([
      {
        name: "Koopjes II",
        advertiser: "Fietsen De Duin",
        startsOn: "2027-02-01",
        endsOn: "2027-02-14",
        cancelled: false,
      },
      {
        name: "Lente en zomer 2027",
        advertiser: "Optiek Zeezicht Koksijde",
        startsOn: "2027-03-01",
        endsOn: "2027-07-31",
        cancelled: false,
      },
    ]);
    // "Nieuwe collectie" was cancelled already: it stays as it is, with its client archived.
    expect((await campaigns()).find((entry) => entry.name === "Nieuwe collectie")).toMatchObject({ cancelled: true });

    const [ruleAfter] = await rulesOf("Lente en zomer 2027");
    expect(ruleAfter).toMatchObject({
      id: ruleBefore?.id,
      playsPerDay: [8, 8, 8, 8, 8, 8, 8],
      hours: DAYTIME.repeat(7),
      spread: "even",
      breaks: ["Mid-hour"],
    });
    // The first commercial is gone from the campaign; its successor keeps its own first day.
    expect(await spotsOf("Lente en zomer 2027")).toEqual([
      { code: "CP00000003", share: 1, startsOn: null, endsOn: null },
    ]);
    expect(await rulesOf("Koopjes II")).toHaveLength(1);
  });

  test("what the station decided itself is left alone", async () => {
    await t.admin(
      `update advertiser set email = 'ads@example.test', notes = 'Pays late', contact_name = 'An' where org_id = $1 and reference = 'AC00000002'`,
      [orgId],
    );
    await t.admin(
      `update campaign set notes = 'Asked for mornings', separate_sector = false where org_id = $1 and name = 'Koopjes'`,
      [orgId],
    );
    await t.admin(
      `update spot set voice = 'An', voice_key = 'an' where item_id = (select id from item where org_id = $1 and code = 'CP00000004')`,
      [orgId],
    );
    // A rule a person added for the second station.
    await t.admin(
      `insert into campaign_rule (id, org_id, campaign_id, station_id, plays_per_day, hours)
       select $2, org_id, id, $3, '{2,2,2,2,2,2,2}', repeat('1', 168) from campaign where org_id = $1 and name = 'Koopjes'`,
      [orgId, newId("campaignRule"), secondStation],
    );

    const report = await run(DAY_TWO, source);
    // Back to the first export: the changes of the test before are undone, nothing more.
    expect(report.campaigns).toMatchObject({ created: 0, updated: 1, cancelled: 1 });
    expect(
      await t.admin(
        `select email, notes, contact_name as "contactName" from advertiser where org_id = $1 and reference = 'AC00000002'`,
        [orgId],
      ),
    ).toEqual([{ email: "ads@example.test", notes: "Pays late", contactName: "An" }]);
    expect(
      await t.admin(`select notes, separate_sector as sector from campaign where org_id = $1 and name = 'Koopjes'`, [
        orgId,
      ]),
    ).toEqual([{ notes: "Asked for mornings", sector: false }]);
    expect(
      await t.admin(
        `select voice from spot where item_id = (select id from item where org_id = $1 and code = 'CP00000004')`,
        [orgId],
      ),
    ).toEqual([{ voice: "An" }]);
    expect((await rulesOf("Koopjes")).map((rule) => rule.stationId).toSorted()).toEqual(
      [stationId, secondStation].toSorted(),
    );
    // "Koopjes II" left Spots again: cancelled, not deleted.
    expect((await campaigns()).find((entry) => entry.name === "Koopjes II")).toMatchObject({ cancelled: true });
  });

  test("a commercial that moved to another client is that client's spot from then on", async () => {
    const moved: SpotsExport = {
      ...source,
      campaigns: source.campaigns.map((entry) => (entry.id === 3 ? { ...entry, accountIds: [2] } : entry)),
    };
    const report = await run(DAY_TWO, moved);
    expect(report.spots).toEqual({ created: 0, updated: 1, unchanged: 3, missing: 1 });
    expect(
      await t.admin(
        `select a.name from spot s join item i on i.id = s.item_id join advertiser a on a.id = s.advertiser_id
          where s.org_id = $1 and i.code = 'CP00000004'`,
        [orgId],
      ),
    ).toEqual([{ name: "Fietsen De Duin" }]);
    await run(DAY_TWO);
  });

  test("one Spots database plans one station", async () => {
    expect(await failure(importSpots(t.db, orgId, secondStation, source, options(DAY_TWO)))).toContain(
      `was imported into station ${stationId} before`,
    );
  });

  describe("a station that did not get its clocks from Caliope", () => {
    const handTop = newId("breakType");
    const handMid = newId("breakType");
    beforeAll(async () => {
      await t.db.withOrg(otherOrg, async (tx) => {
        await tx.insert(breakType).values([
          {
            id: handTop,
            orgId: otherOrg,
            stationId: otherStation,
            name: "Top of the hour",
            nameKey: nameKey("Top of the hour"),
            expectedMs: 60_000,
          },
          {
            id: handMid,
            orgId: otherOrg,
            stationId: otherStation,
            name: "Quarter past",
            nameKey: nameKey("Quarter past"),
            expectedMs: 60_000,
          },
        ]);
      });
      // What the station entered itself before the import: a sector, a client and a campaign.
      await t.admin(`insert into sector (id, org_id, name, name_key) values ($1, $2, 'optiek', 'optiek')`, [
        newId("sector"),
        otherOrg,
      ]);
      const advertiserId = newId("advertiser");
      await t.admin(
        `insert into advertiser (id, org_id, name, name_key, phone) values ($1, $2, 'OPTIEK ZEEZICHT', $3, '058 00 00 00')`,
        [advertiserId, otherOrg, nameKey("Optiek Zeezicht")],
      );
      await t.admin(
        `insert into campaign (id, org_id, advertiser_id, name, starts_on, ends_on, notes)
         values ($1, $2, $3, 'lente 2027', '2027-03-01', '2027-06-30', 'Entered by hand')`,
        [newId("campaign"), otherOrg, advertiserId],
      );
    });

    test("without break types for the blocks, campaigns come in without rules, and the report says why", async () => {
      const report = await runOther({ dryRun: true });
      expect(report.notes.find((note) => note.code === "block_without_break_type")).toEqual({
        code: "block_without_break_type",
        count: 3,
        examples: ["the block at :03", "the block at :14", "the block at :42"],
      });
      expect(report.breakLimits).toBe(0);
      // No library either: no commercial is a spot.
      expect(report.spots).toEqual({ created: 0, updated: 0, unchanged: 0, missing: 5 });
    });

    test("blocks can be given the station's own break types by name; what it entered itself is taken over", async () => {
      const report = await runOther({
        breakTypeNames: new Map([
          [3, "top of the hour"],
          [14, "Quarter past"],
          [42, "No such break"],
        ]),
      });
      expect(tallies(report)).toMatchObject({
        sectors: { created: 2, updated: 1, unchanged: 0 },
        advertisers: { created: 3, updated: 1, unchanged: 0 },
        campaigns: { created: 5, updated: 1, unchanged: 0 },
        breakLimits: 2,
      });
      expect(await counts(otherOrg)).toMatchObject({ sectors: 3, advertisers: 4, campaigns: 6, rules: 5 });
      expect(report.notes.find((note) => note.code === "block_without_break_type")?.examples).toEqual([
        "the block at :42",
      ]);
      expect((await rulesOf("Lente 2027", otherOrg))[0]).toMatchObject({ breaks: ["Top of the hour"] });
      expect((await rulesOf("Koopjes", otherOrg))[0]).toMatchObject({ breaks: ["Quarter past"] });
      expect(
        await t.admin(
          `select a.name, a.phone, a.reference, c.name as campaign, c.notes from advertiser a
                         join campaign c on c.advertiser_id = a.id where a.org_id = $1 and c.starts_on = '2027-03-01'`,
          [otherOrg],
        ),
      ).toEqual([
        {
          name: "Optiek Zeezicht",
          phone: "058 00 00 00",
          reference: "AC00000001",
          campaign: "Lente 2027",
          notes: "Entered by hand",
        },
      ]);
      // The other organisation's import touched nothing of the first.
      expect(await counts()).toMatchObject({ sectors: 3, advertisers: 4, campaigns: 7 });
    });
  });

  test("the report reads as a few lines", async () => {
    const report = await run(DAY_TWO, {
      ...source,
      campaigns: source.campaigns.map((entry) => (entry.id === 2 ? { ...entry, endsOn: "2027-02-05" } : entry)),
      rules: source.rules.map((entry) => (entry.id === 2 ? { ...entry, endsOn: "2027-02-05" } : entry)),
    });
    const text = describeSpotsReport(report);
    expect(text).toContain("Imported.");
    expect(text).toContain("Advertisers: 0 new, 0 changed, 4 as they were");
    expect(text).toContain("Spots: 0 new, 0 changed, 4 as they were, 1 not in the library");
    expect(text).toContain("Campaigns: 0 new, 1 changed, 5 as they were");
    expect(text).toContain("Planned 2026-12-15 to 2027-02-05: 40 spots in the breaks, 2 plays without a place.");
    expect(text).toContain(
      'Note: 1 commercials are not in the library: their campaigns come in without them (CP00000005 "Noordzee collectie").',
    );

    // Without a planner the report says which days to plan.
    const dry = describeSpotsReport(await importSpots(t.db, orgId, stationId, source, { now: DAY_TWO, dryRun: true }));
    expect(dry).toContain("Dry run: nothing was written.");
    expect(dry).toContain("Ads changed from 2026-12-15 to 2027-02-05: plan those days.");
    await run(DAY_TWO);
    expect(describeSpotsReport(await run(DAY_TWO))).toContain("No day's ads changed.");
  });
});
