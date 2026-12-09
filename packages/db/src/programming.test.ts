import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { newId } from "./ids.ts";
import {
  breakType,
  category,
  clock,
  clockElement,
  clockElementCategory,
  dayTemplate,
  dayTemplateHour,
  feed,
  item,
  org,
  play,
  scheduleEntry,
  scheduleHour,
  schedulingRules,
  specialDay,
  station,
  weekDay,
} from "./schema/index.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";

interface Side {
  org: string;
  station: string;
  item: string;
  category: string;
  feed: string;
  breakType: string;
  clock: string;
  template: string;
}

const side = (): Side => ({
  org: newId("org"),
  station: newId("station"),
  item: newId("item"),
  category: newId("category"),
  feed: newId("feed"),
  breakType: newId("breakType"),
  clock: newId("clock"),
  template: newId("dayTemplate"),
});

const NOON = new Date("2027-01-11T11:00:00Z");

const element = (s: Side, position: number) => ({
  id: newId("clockElement"),
  orgId: s.org,
  stationId: s.station,
  clockId: s.clock,
  position,
});

const hour = (s: Side, startsAt: Date) => ({
  id: newId("scheduleHour"),
  orgId: s.org,
  stationId: s.station,
  startsAt,
  day: startsAt.toISOString().slice(0, 10),
  hour: startsAt.getUTCHours(),
  seed: 1,
  carryInMs: 0,
  carryOutMs: 0,
  endsWith: "cut" as const,
  generatedAt: NOON,
});

const entry = (s: Side, hourId: string, position: number) => ({
  id: newId("scheduleEntry"),
  orgId: s.org,
  hourId,
  position,
  element: position,
  kind: "item" as const,
  origin: "category" as const,
  itemId: s.item,
  startKind: "follow" as const,
  offsetMs: position * 180_000,
  durationMs: 180_000,
  reserve: false,
});

/**
 * Two organisations with the same small programme, and a second station in the first. Can a row
 * lean on a row of another organisation, or of another station?
 */
describe("programming and schedules stay with their station", () => {
  let t: TestDatabase;
  const a = side();
  const b = side();
  /** A second station of organisation A with a feed, a break type, a clock and a template. */
  const other = { ...side(), org: a.org };

  const programme = async (s: Side) => {
    await t.db.withOrg(s.org, async (tx) => {
      await tx
        .insert(station)
        .values({ id: s.station, orgId: s.org, name: "Main", slug: s.station.slice(4), timezone: "UTC" });
      const own = { orgId: s.org, stationId: s.station };
      await tx
        .insert(feed)
        .values({ ...own, id: s.feed, name: "News", nameKey: "news", kind: "news", expectedMs: 180_000 });
      await tx
        .insert(breakType)
        .values({ ...own, id: s.breakType, name: "Mid-hour", nameKey: "mid-hour", expectedMs: 60_000 });
      await tx.insert(clock).values({ ...own, id: s.clock, name: "Day", nameKey: "day" });
      await tx.insert(dayTemplate).values({ ...own, id: s.template, name: "Weekday", nameKey: "weekday" });
    });
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const [s, slug] of [
      [a, "radio-a"],
      [b, "radio-b"],
    ] as const) {
      await t.db.withOrg(s.org, async (tx) => {
        await tx.insert(org).values({ id: s.org, name: slug, slug });
        await tx.insert(item).values({ id: s.item, orgId: s.org, kind: "song", title: "Binnen", titleKey: "binnen" });
        await tx.insert(category).values({ id: s.category, orgId: s.org, name: "Hits", nameKey: "hits" });
      });
      await programme(s);
    }
    await programme(other);
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("each organisation sees only its own programme", async () => {
    const seen = await t.db.withOrg(b.org, async (tx) => ({
      feeds: await tx.select({ id: feed.id }).from(feed),
      breakTypes: await tx.select({ id: breakType.id }).from(breakType),
      clocks: await tx.select({ id: clock.id }).from(clock),
      templates: await tx.select({ id: dayTemplate.id }).from(dayTemplate),
    }));
    expect(seen).toEqual({
      feeds: [{ id: b.feed }],
      breakTypes: [{ id: b.breakType }],
      clocks: [{ id: b.clock }],
      templates: [{ id: b.template }],
    });
  });

  test("a clock element names what its kind needs, in its own organisation and at its own station", async () => {
    const insert = (values: typeof clockElement.$inferInsert) => () =>
      t.db.withOrg(a.org, (tx) => tx.insert(clockElement).values(values));
    const attempts: [string, () => Promise<unknown>][] = [
      ["clock_element_item_fk", insert({ ...element(a, 0), kind: "item", itemId: b.item })],
      ["clock_element_feed_fk", insert({ ...element(a, 0), kind: "bulletin", feedId: other.feed })],
      ["clock_element_break_type_fk", insert({ ...element(a, 0), kind: "break", breakTypeId: other.breakType })],
      ["clock_element_clock_fk", insert({ ...element(a, 0), clockId: other.clock, kind: "category" })],
      ["clock_element_kind_matches", insert({ ...element(a, 0), kind: "item" })],
      ["clock_element_kind_matches", insert({ ...element(a, 0), kind: "category", feedId: a.feed })],
      [
        "clock_element_kind_matches",
        insert({ ...element(a, 0), kind: "break", breakTypeId: a.breakType, itemId: a.item }),
      ],
      ["clock_element_start_whole", insert({ ...element(a, 0), kind: "category", startKind: "fixed" })],
      ["clock_element_start_whole", insert({ ...element(a, 0), kind: "category", startOffsetMs: 0 })],
      [
        "clock_element_start_in_hour",
        insert({ ...element(a, 0), kind: "category", startKind: "soft", startOffsetMs: 3_600_000 }),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
  });

  test("a slot picks from categories of its own organisation, and a clock takes its elements with it", async () => {
    const slot = element(a, 0);
    const scratch = { ...element(a, 0), id: newId("clockElement"), clockId: newId("clock") };
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(clockElement).values([
        { ...slot, kind: "category" },
        { ...element(a, 1), kind: "bulletin", feedId: a.feed, startKind: "soft", startOffsetMs: 1_800_000 },
      ]);
      await tx.insert(clockElementCategory).values({ orgId: a.org, elementId: slot.id, categoryId: a.category });
      await tx
        .insert(clock)
        .values({ id: scratch.clockId, orgId: a.org, stationId: a.station, name: "Scratch", nameKey: "scratch" });
      await tx.insert(clockElement).values({ ...scratch, kind: "category" });
      await tx.insert(clockElementCategory).values({ orgId: a.org, elementId: scratch.id, categoryId: a.category });
    });
    const foreign = t.db.withOrg(a.org, (tx) =>
      tx.insert(clockElementCategory).values({ orgId: a.org, elementId: slot.id, categoryId: b.category }),
    );
    expect(await databaseError(foreign)).toContain("clock_element_category_category_fk");
    const twice = t.db.withOrg(a.org, (tx) => tx.insert(clockElement).values({ ...element(a, 1), kind: "category" }));
    expect(await databaseError(twice)).toContain("clock_element_position_key");

    await t.db.withOrg(a.org, (tx) => tx.delete(clock).where(eq(clock.id, scratch.clockId)));
    const left = await t.admin(
      `select (select count(*)::int from clock_element where clock_id = $1) as elements,
              (select count(*)::int from clock_element_category where element_id = $2) as categories`,
      [scratch.clockId, scratch.id],
    );
    expect(left).toEqual([{ elements: 0, categories: 0 }]);

    // A feed that a clock plays cannot be removed from under it.
    const used = t.db.withOrg(a.org, (tx) => tx.delete(feed).where(eq(feed.id, a.feed)));
    expect(await databaseError(used)).toContain("clock_element_feed_fk");
  });

  test("names are unique per station, not per organisation", async () => {
    const named = { orgId: a.org, stationId: a.station, name: "x", expectedMs: 1000 };
    const feedAgain = t.db.withOrg(a.org, (tx) =>
      tx.insert(feed).values({ ...named, id: newId("feed"), nameKey: "news", kind: "news" }),
    );
    expect(await databaseError(feedAgain)).toContain("feed_station_name_key");
    const breakAgain = t.db.withOrg(a.org, (tx) =>
      tx.insert(breakType).values({ ...named, id: newId("breakType"), nameKey: "mid-hour" }),
    );
    expect(await databaseError(breakAgain)).toContain("break_type_station_name_key");
    const clockAgain = t.db.withOrg(a.org, (tx) =>
      tx.insert(clock).values({ id: newId("clock"), orgId: a.org, stationId: a.station, name: "DAY", nameKey: "day" }),
    );
    expect(await databaseError(clockAgain)).toContain("clock_station_name_key");
    const templateAgain = t.db.withOrg(a.org, (tx) =>
      tx
        .insert(dayTemplate)
        .values({ id: newId("dayTemplate"), orgId: a.org, stationId: a.station, name: "Weekday", nameKey: "weekday" }),
    );
    expect(await databaseError(templateAgain)).toContain("day_template_station_name_key");
    // The other station of the same organisation has a "Day" clock and a "News" feed of its own.
    const rows = await t.admin("select count(*)::int as n from clock where org_id = $1 and name_key = 'day'", [a.org]);
    expect(rows).toEqual([{ n: 2 }]);
  });

  test("a week, a special day and a template's hours use what belongs to the same station", async () => {
    const own = { orgId: a.org, stationId: a.station };
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(dayTemplateHour).values({ ...own, templateId: a.template, hour: 0, clockId: a.clock });
      await tx.insert(weekDay).values({ ...own, weekday: 1, templateId: a.template });
      await tx.insert(specialDay).values({ ...own, day: "2026-12-25", templateId: a.template });
    });
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "day_template_hour_clock_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(dayTemplateHour).values({ ...own, templateId: a.template, hour: 1, clockId: other.clock }),
          ),
      ],
      [
        "day_template_hour_range",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(dayTemplateHour).values({ ...own, templateId: a.template, hour: 24, clockId: a.clock }),
          ),
      ],
      [
        "week_day_template_fk",
        () =>
          t.db.withOrg(a.org, (tx) => tx.insert(weekDay).values({ ...own, weekday: 2, templateId: other.template })),
      ],
      [
        "week_day_range",
        () => t.db.withOrg(a.org, (tx) => tx.insert(weekDay).values({ ...own, weekday: 8, templateId: a.template })),
      ],
      [
        "special_day_template_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(specialDay).values({ ...own, day: "2026-12-26", templateId: other.template }),
          ),
      ],
      [
        "scheduling_rules_separation_range",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(schedulingRules).values({
              ...own,
              artistSeparationMin: 10_081,
              titleSeparationMin: 0,
              rotationSpreadPct: 0,
              enforceDayParts: true,
            }),
          ),
      ],
      [
        "scheduling_rules_spread_range",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(schedulingRules).values({
              ...own,
              artistSeparationMin: 0,
              titleSeparationMin: 0,
              rotationSpreadPct: 51,
              enforceDayParts: true,
            }),
          ),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }
    // A template in use in the week or on a special day cannot be removed.
    const used = t.db.withOrg(a.org, (tx) => tx.delete(dayTemplate).where(eq(dayTemplate.id, a.template)));
    expect(await databaseError(used)).toMatch(/week_day_template_fk|special_day_template_fk/);
  });

  test("a station has one schedule per hour, and an hour takes its entries with it", async () => {
    const first = hour(a, NOON);
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(scheduleHour).values({ ...first, clockId: a.clock });
      await tx.insert(scheduleEntry).values([entry(a, first.id, 0), entry(a, first.id, 1)]);
    });
    const attempts: [string, () => Promise<unknown>][] = [
      [
        "schedule_hour_station_starts_key",
        () => t.db.withOrg(a.org, (tx) => tx.insert(scheduleHour).values(hour(a, NOON))),
      ],
      [
        "schedule_hour_on_the_hour",
        () => t.db.withOrg(a.org, (tx) => tx.insert(scheduleHour).values(hour(a, new Date(NOON.getTime() + 60_000)))),
      ],
      [
        "schedule_hour_clock_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(scheduleHour).values({ ...hour(a, new Date(NOON.getTime() + 3_600_000)), clockId: other.clock }),
          ),
      ],
      [
        "schedule_hour_station_fk",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(scheduleHour).values({ ...hour(a, new Date(NOON.getTime() + 3_600_000)), stationId: b.station }),
          ),
      ],
      [
        "schedule_entry_position_key",
        () => t.db.withOrg(a.org, (tx) => tx.insert(scheduleEntry).values(entry(a, first.id, 1))),
      ],
      [
        "schedule_entry_item_fk",
        () =>
          t.db.withOrg(a.org, (tx) => tx.insert(scheduleEntry).values({ ...entry(a, first.id, 2), itemId: b.item })),
      ],
      [
        "schedule_entry_reserve_has_no_time",
        () => t.db.withOrg(a.org, (tx) => tx.insert(scheduleEntry).values({ ...entry(a, first.id, 2), reserve: true })),
      ],
      [
        "schedule_entry_reserve_has_no_time",
        () =>
          t.db.withOrg(a.org, (tx) => tx.insert(scheduleEntry).values({ ...entry(a, first.id, 2), offsetMs: null })),
      ],
      [
        "schedule_entry_start_whole",
        () =>
          t.db.withOrg(a.org, (tx) =>
            tx.insert(scheduleEntry).values({ ...entry(a, first.id, 2), startKind: "fixed" }),
          ),
      ],
    ];
    for (const [constraint, attempt] of attempts) {
      expect(await databaseError(attempt())).toContain(constraint);
    }

    // The other station has its own hour at the same instant; the other organisation sees neither.
    await t.db.withOrg(a.org, (tx) => tx.insert(scheduleHour).values(hour(other, NOON)));
    const seen = await t.db.withOrg(b.org, async (tx) => ({
      hours: await tx.select({ id: scheduleHour.id }).from(scheduleHour),
      entries: await tx.select({ id: scheduleEntry.id }).from(scheduleEntry),
    }));
    expect(seen).toEqual({ hours: [], entries: [] });

    await t.db.withOrg(a.org, (tx) => tx.delete(scheduleHour).where(eq(scheduleHour.id, first.id)));
    const left = await t.admin("select count(*)::int as n from schedule_entry where hour_id = $1", [first.id]);
    expect(left).toEqual([{ n: 0 }]);
  });

  test("a play from one source is stored once", async () => {
    const heard = {
      orgId: a.org,
      stationId: a.station,
      itemId: a.item,
      startedAt: NOON,
      source: "caliope",
      sourceRef: "4711",
    };
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(play).values({ ...heard, id: newId("play") });
      await tx
        .insert(play)
        .values({ ...heard, id: newId("play") })
        .onConflictDoNothing();
      // Something that is not in the library played too, and a box reports without a source id.
      await tx.insert(play).values({ ...heard, id: newId("play"), itemId: null, source: "box", sourceRef: null });
    });
    const twice = t.db.withOrg(a.org, (tx) => tx.insert(play).values({ ...heard, id: newId("play") }));
    expect(await databaseError(twice)).toContain("play_source_ref_key");
    const backwards = t.db.withOrg(a.org, (tx) =>
      tx.insert(play).values({ ...heard, id: newId("play"), sourceRef: "4712", endedAt: new Date(NOON.getTime() - 1) }),
    );
    expect(await databaseError(backwards)).toContain("play_ends_after_start");
    const foreign = t.db.withOrg(a.org, (tx) =>
      tx.insert(play).values({ ...heard, id: newId("play"), sourceRef: "4713", itemId: b.item }),
    );
    expect(await databaseError(foreign)).toContain("play_item_fk");
    const rows = await t.admin("select count(*)::int as n from play where org_id = $1", [a.org]);
    expect(rows).toEqual([{ n: 2 }]);
    expect(await t.db.withOrg(b.org, (tx) => tx.select({ id: play.id }).from(play))).toEqual([]);
  });
});
