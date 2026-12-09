import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { breakType, clock, feed, org, schedulingRules, station } from "@tinbox/db/schema";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import { eq } from "drizzle-orm";
import { FIXTURE_SCHEMA, FIXTURE_SQL, PROGRAMMING_FIXTURE_SQL } from "./fixture.ts";
import { describeProgrammingReport, importProgramming, type ProgrammingReport } from "./load-programming.ts";
import { importLibrary } from "./load.ts";
import type { CaliopeLibrary, CaliopePlay, CaliopeProgramming } from "./model.ts";
import { readCaliopeLibrary, readCaliopePlays, readCaliopeProgramming } from "./source.ts";

const DAY_ONE = new Date("2026-12-09T08:00:00Z");
const DAY_TWO = new Date("2026-12-10T08:00:00Z");
const MINUTE = 60_000;

const NEW = { updated: 0, unchanged: 0 };
const SAME = { created: 0, updated: 0 };

const tallies = (report: ProgrammingReport) => ({
  feeds: report.feeds,
  breakTypes: report.breakTypes,
  clocks: report.clocks,
  dayTemplates: report.dayTemplates,
  week: report.week,
  rules: report.rules,
  plays: report.plays,
});

/** The play log as the reader hands it over: page by page. */
async function* inPages<T>(pages: readonly T[][]): AsyncGenerator<T[]> {
  yield* pages;
}

const slotOn = (...categories: string[]) => ({ kind: "category", start: "follow", at: null, categories });

const failure = async (attempt: Promise<unknown>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    return String(error);
  }
  return "";
};

describe("importing a Caliope station's programming", () => {
  let t: TestDatabase;
  let library: CaliopeLibrary;
  let programming: CaliopeProgramming;
  let plays: CaliopePlay[][];
  const orgId = newId("org");
  const stationId = newId("station");
  const secondStation = newId("station");
  const otherOrg = newId("org");
  const otherStation = newId("station");

  const source = (changed: Partial<CaliopeProgramming> = {}) => ({
    programming: { ...programming, ...changed },
    categories: library.categories,
    plays: inPages(plays),
  });

  /** A clock's elements as a person would read them. */
  const elementsOf = (name: string, forStation = stationId) =>
    t.admin(
      `select e.kind, e.start_kind as start, e.start_offset_ms as at, i.title as item, f.name as feed,
              b.name as break,
              (select array_agg(coalesce(p.name || ' > ', '') || c.name order by c.name)
                 from clock_element_category ec join category c on c.id = ec.category_id
                 left join category p on p.id = c.parent_id where ec.element_id = e.id) as categories
         from clock_element e join clock k on k.id = e.clock_id
         left join item i on i.id = e.item_id left join feed f on f.id = e.feed_id
         left join break_type b on b.id = e.break_type_id
        where k.station_id = $1 and k.name = $2 order by e.position`,
      [forStation, name],
    );

  const counts = async (forStation = stationId) =>
    (
      await t.admin(
        `select (select count(*)::int from feed where station_id = $1) as feeds,
                (select count(*)::int from break_type where station_id = $1) as break_types,
                (select count(*)::int from clock where station_id = $1) as clocks,
                (select count(*)::int from clock_element where station_id = $1) as elements,
                (select count(*)::int from day_template where station_id = $1) as templates,
                (select count(*)::int from week_day where station_id = $1) as week_days,
                (select count(*)::int from scheduling_rules where station_id = $1) as rules,
                (select count(*)::int from play where station_id = $1) as plays,
                (select count(*)::int from audit_log where station_id = $1 and action = 'programming.import') as imports`,
        [forStation],
      )
    )[0];

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const statement of [...FIXTURE_SQL, ...PROGRAMMING_FIXTURE_SQL]) await t.admin(statement);
    const query = (text: string) => t.admin(text);
    library = await readCaliopeLibrary(query, FIXTURE_SCHEMA);
    programming = await readCaliopeProgramming(query, FIXTURE_SCHEMA);
    plays = [];
    for await (const page of readCaliopePlays(query, { timeZone: "Europe/Brussels", days: 90 }, FIXTURE_SCHEMA)) {
      plays.push(page);
    }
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
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("the library comes first, and the station must exist", async () => {
    expect(await failure(importProgramming(t.db, orgId, stationId, source(), { now: DAY_ONE }))).toContain(
      "Import the library first",
    );
    await importLibrary(t.db, orgId, library, { now: DAY_ONE });
    expect(await failure(importProgramming(t.db, orgId, otherStation, source(), { now: DAY_ONE }))).toContain(
      "has no station",
    );
    expect(await counts()).toMatchObject({ clocks: 0, plays: 0, imports: 0 });
  });

  test("a dry run reports and writes nothing", async () => {
    const report = await importProgramming(t.db, orgId, stationId, source(), { now: DAY_ONE, dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.clocks).toEqual({ created: 3, ...NEW, archived: 0 });
    expect(await counts()).toEqual({
      feeds: 0,
      break_types: 0,
      clocks: 0,
      elements: 0,
      templates: 0,
      week_days: 0,
      rules: 0,
      plays: 0,
      imports: 0,
    });
  });

  test("the first run brings in feeds, break types, clocks, templates, the week, rules and plays", async () => {
    const report = await importProgramming(t.db, orgId, stationId, source(), { now: DAY_ONE });
    expect(tallies(report)).toEqual({
      feeds: { created: 2, ...NEW, archived: 0 },
      breakTypes: { created: 2, ...NEW, archived: 0 },
      clocks: { created: 3, ...NEW, archived: 0 },
      dayTemplates: { created: 2, ...NEW },
      week: "set",
      rules: "set",
      plays: { added: 5, known: 0 },
    });
    expect(report.notes.map((note) => [note.code, note.count])).toEqual([
      ["command_skipped", 1],
      ["template_minute_ignored", 1],
      ["unknown_item", 1],
      ["separation_not_imported", 1],
      ["play_of_unknown_item", 1],
    ]);
    expect(await counts()).toEqual({
      feeds: 2,
      break_types: 2,
      clocks: 3,
      elements: 12,
      templates: 2,
      week_days: 7,
      rules: 1,
      plays: 5,
      imports: 1,
    });
  });

  test("a clock reads as it did in Caliope: time signal on the hour, news with its jingles, breaks, slots", async () => {
    expect(await elementsOf("Week 09 Belga")).toMatchObject([
      { kind: "item", start: "fixed", at: 0, item: "TIJDSEIN" },
      { kind: "bulletin", start: "follow", feed: "Belga Nieuws" },
      { kind: "break", start: "follow", break: "Start reclame na nieuws of tijdsein" },
      // A slot on "2000-2009" draws from its sub-category, as Caliope does.
      slotOn("2000-2009 > Anderstalig"),
      slotOn("2000-2009 > Anderstalig"),
      { kind: "break", break: "Start reclame 14" },
      { kind: "bulletin", feed: "Weerbericht 1" },
      slotOn("Jingles > Reclame", "Jingles > Tijdsein"),
    ]);
    const feeds = await t.admin(
      `select f.name, f.kind, f.expected_ms, f.source_path, a.title as intro, z.title as outro
         from feed f left join item a on a.id = f.intro_item_id left join item z on z.id = f.outro_item_id
        where f.station_id = $1 order by f.name`,
      [stationId],
    );
    expect(feeds).toEqual([
      {
        name: "Belga Nieuws",
        kind: "news",
        expected_ms: 180_000,
        source_path: "U:\\Nieuws\\Belga\\nieuws.mp3",
        intro: "belga start",
        outro: "belga einde",
      },
      {
        name: "Weerbericht 1",
        kind: "weather",
        expected_ms: 45_000,
        source_path: "C:\\Users\\Horizon\\Dropbox\\Weerbericht\\Weer 1.mp3",
        intro: null,
        outro: null,
      },
    ]);
  });

  test("an item the library does not have is left out, and its fixed start passes to what follows", async () => {
    expect(await elementsOf("Nacht 01-06")).toMatchObject([
      { kind: "item", start: "fixed", at: 0, item: "TIJDSEIN" },
      { kind: "category", start: "follow", at: null },
      { kind: "category", start: "fixed", at: 30 * MINUTE },
      // Hidden in Caliope, so archived in Tinbox: the clock still names it and the schedule will say so.
      { kind: "item", start: "follow", item: "WALKING ON SUNSHINE" },
    ]);
    expect(await elementsOf("Leeg")).toEqual([]);
  });

  test("templates, the week, the rules and the plays are stored for the station", async () => {
    const hours = await t.admin(
      `select d.name, array_agg(k.name order by h.hour) as clocks, count(*)::int as hours
         from day_template d join day_template_hour h on h.template_id = d.id join clock k on k.id = h.clock_id
        where d.station_id = $1 group by d.name order by d.name`,
      [stationId],
    );
    expect(hours.map((row) => [row["name"], row["hours"]])).toEqual([
      ["Maandag", 24],
      // Noon has no clock in Caliope; the line at 12:30 is not taken over.
      ["Zondag", 23],
    ]);
    expect(hours[0]?.["clocks"]).toEqual([
      ...Array<string>(6).fill("Nacht 01-06"),
      ...Array<string>(18).fill("Week 09 Belga"),
    ]);
    const week = await t.admin(
      `select w.weekday, d.name from week_day w join day_template d on d.id = w.template_id
        where w.station_id = $1 order by w.weekday`,
      [stationId],
    );
    expect(week.map((row) => row["name"])).toEqual([...Array<string>(6).fill("Maandag"), "Zondag"]);

    // Strict rotation and no day parts, as Caliope plays; Tinbox's own separations.
    const rules = await t.db.withOrg(orgId, (tx) => tx.select().from(schedulingRules));
    expect(rules).toMatchObject([
      { stationId, artistSeparationMin: 60, titleSeparationMin: 120, rotationSpreadPct: 0, enforceDayParts: false },
    ]);

    const stored = await t.admin(
      `select i.title, p.started_at, p.ended_at, p.source, p.source_ref from play p join item i on i.id = p.item_id
        where p.station_id = $1 order by p.started_at`,
      [stationId],
    );
    expect(stored.map((row) => [row["title"], row["source_ref"]])).toEqual([
      ["TIJDSEIN", "1"],
      ["BINNEN", "2"],
      ["Seaglass Jewels 031126", "5"],
      ["BLACK VELVET", "4"],
      ["Seaglass Jewels 031126", "7"],
    ]);
    expect(stored[3]).toMatchObject({
      started_at: new Date("2026-12-08T07:00:00.500Z"),
      ended_at: new Date("2026-12-08T07:04:51Z"),
      source: "caliope",
    });
    expect(stored[2]?.["ended_at"]).toBeNull();
  });

  test("running it again changes nothing", async () => {
    const before = await t.admin("select id from clock_element where station_id = $1 order by id", [stationId]);
    const report = await importProgramming(t.db, orgId, stationId, source(), { now: DAY_TWO });
    expect(tallies(report)).toEqual({
      feeds: { ...SAME, unchanged: 2, archived: 0 },
      breakTypes: { ...SAME, unchanged: 2, archived: 0 },
      clocks: { ...SAME, unchanged: 3, archived: 0 },
      dayTemplates: { ...SAME, unchanged: 2 },
      week: "unchanged",
      rules: "kept",
      plays: { added: 0, known: 5 },
    });
    expect(await t.admin("select id from clock_element where station_id = $1 order by id", [stationId])).toEqual(
      before,
    );
    expect(await counts()).toMatchObject({ clocks: 3, elements: 12, plays: 5, imports: 2 });
  });

  test("a change in Caliope changes just that in Tinbox", async () => {
    const night = async () =>
      t.admin("select e.id from clock_element e join clock k on k.id = e.clock_id where k.name = 'Nacht 01-06'");
    const nightBefore = await night();
    const report = await importProgramming(
      t.db,
      orgId,
      stationId,
      source({
        // The day clock is renamed and loses its last slot, the empty clock is gone, the weather
        // is longer, Sunday gets a clock at noon and Saturday becomes a Sunday.
        clocks: programming.clocks.flatMap((entry) =>
          entry.id === 3
            ? []
            : entry.id === 1
              ? [{ ...entry, name: "Week 09", items: entry.items.slice(0, -1) }]
              : [entry],
        ),
        commands: programming.commands.map((entry) => (entry.id === 38 ? { ...entry, avgLengthMs: 50_000 } : entry)),
        templates: programming.templates.map((entry) =>
          entry.id === 2 ? { ...entry, slots: entry.slots.map((slot) => ({ ...slot, minute: 0, clockId: 2 })) } : entry,
        ),
        week: programming.week.map((entry) => (entry.weekday === 6 ? { ...entry, templateId: 2 } : entry)),
      }),
      { now: DAY_TWO },
    );
    expect(tallies(report)).toMatchObject({
      feeds: { created: 0, updated: 1, unchanged: 1, archived: 0 },
      clocks: { created: 0, updated: 1, unchanged: 1, archived: 1 },
      dayTemplates: { created: 0, updated: 1, unchanged: 1 },
      week: "set",
      rules: "kept",
    });
    expect(await elementsOf("Week 09")).toHaveLength(7);
    expect(await elementsOf("Week 09 Belga")).toEqual([]);
    expect(await night()).toEqual(nightBefore);
    const stored = await t.db.withOrg(orgId, async (tx) => ({
      gone: await tx.select({ archivedAt: clock.archivedAt }).from(clock).where(eq(clock.name, "Leeg")),
      weather: await tx.select({ expectedMs: feed.expectedMs }).from(feed).where(eq(feed.name, "Weerbericht 1")),
    }));
    expect(stored).toEqual({ gone: [{ archivedAt: DAY_TWO }], weather: [{ expectedMs: 50_000 }] });
    const sunday = await t.admin(
      `select count(*)::int as hours from day_template_hour h join day_template d on d.id = h.template_id
        where d.station_id = $1 and d.name = 'Zondag'`,
      [stationId],
    );
    expect(sunday).toEqual([{ hours: 24 }]);
    const saturday = await t.admin(
      `select d.name from week_day w join day_template d on d.id = w.template_id
        where w.station_id = $1 and w.weekday = 6`,
      [stationId],
    );
    expect(saturday).toEqual([{ name: "Zondag" }]);

    // And back: what Caliope has again is live again.
    const back = await importProgramming(t.db, orgId, stationId, source(), { now: DAY_TWO });
    expect(back.clocks).toEqual({ created: 0, updated: 2, unchanged: 1, archived: 0 });
    expect(await elementsOf("Week 09 Belga")).toHaveLength(8);
  });

  test("rules the station set itself are kept", async () => {
    await t.db.withOrg(orgId, (tx) =>
      tx.update(schedulingRules).set({ artistSeparationMin: 180, rotationSpreadPct: 20, enforceDayParts: true }),
    );
    const report = await importProgramming(t.db, orgId, stationId, source(), { now: DAY_TWO });
    expect(report.rules).toBe("kept");
    expect(report.notes.map((note) => note.code)).not.toContain("separation_not_imported");
    expect(await t.db.withOrg(orgId, (tx) => tx.select().from(schedulingRules))).toMatchObject([
      { artistSeparationMin: 180, rotationSpreadPct: 20, enforceDayParts: true },
    ]);
  });

  test("one Caliope database programmes one station", async () => {
    const attempt = importProgramming(t.db, orgId, secondStation, source(), { now: DAY_TWO });
    expect(await failure(attempt)).toContain(`was imported into station ${stationId} before`);
    expect(await counts(secondStation)).toMatchObject({ clocks: 0, feeds: 0, plays: 0 });
  });

  test("what the station made under the same name is taken over, and blocks can share a break type", async () => {
    await importLibrary(t.db, otherOrg, library, { now: DAY_ONE });
    const own = { orgId: otherOrg, stationId: otherStation };
    const mine = { clock: newId("clock"), feed: newId("feed"), breakType: newId("breakType") };
    await t.db.withOrg(otherOrg, async (tx) => {
      await tx.insert(clock).values({ ...own, id: mine.clock, name: "NACHT 01-06", nameKey: "nacht 01-06" });
      await tx
        .insert(feed)
        .values({ ...own, id: mine.feed, name: "belga nieuws", nameKey: "belga nieuws", kind: "other", expectedMs: 1 });
      await tx
        .insert(breakType)
        .values({ ...own, id: mine.breakType, name: "Reclame", nameKey: "reclame", expectedMs: 60_000 });
    });
    const report = await importProgramming(t.db, otherOrg, otherStation, source(), {
      now: DAY_ONE,
      breakNames: new Map([
        [3, "Reclame"],
        [14, "Reclame"],
      ]),
    });
    expect(tallies(report)).toMatchObject({
      feeds: { created: 1, updated: 1, unchanged: 0 },
      breakTypes: { created: 0, updated: 0, unchanged: 1 },
      clocks: { created: 2, updated: 1, unchanged: 0 },
    });
    const stored = await t.db.withOrg(otherOrg, async (tx) => ({
      clock: await tx.select({ name: clock.name }).from(clock).where(eq(clock.id, mine.clock)),
      feed: await tx.select({ name: feed.name, kind: feed.kind }).from(feed).where(eq(feed.id, mine.feed)),
      breakTypes: await tx.select({ id: breakType.id }).from(breakType),
    }));
    expect(stored).toEqual({
      clock: [{ name: "Nacht 01-06" }],
      feed: [{ name: "Belga Nieuws", kind: "news" }],
      breakTypes: [{ id: mine.breakType }],
    });
    const breaks = (await elementsOf("Week 09 Belga", otherStation)).filter((element) => element["kind"] === "break");
    expect(breaks.map((element) => element["break"])).toEqual(["Reclame", "Reclame"]);
    expect(await elementsOf("Nacht 01-06", otherStation)).toHaveLength(4);
    // The first organisation's programme is untouched by the second's import.
    expect(await counts()).toMatchObject({ clocks: 3, feeds: 2, break_types: 2 });
  });

  test("the report reads as a few plain lines", async () => {
    const report = await importProgramming(t.db, orgId, stationId, source(), { now: DAY_TWO, dryRun: true });
    expect(describeProgrammingReport(report).split("\n")).toEqual([
      "Dry run: nothing was written.",
      "Feeds: 0 new, 0 changed, 2 unchanged",
      "Break types: 0 new, 0 changed, 2 unchanged",
      "Clocks: 0 new, 0 changed, 3 unchanged",
      "Day templates: 0 new, 0 changed, 2 unchanged",
      "Week: unchanged",
      "Rules: kept as the station has them",
      "Plays: 0 new, 5 known",
      '- 1 clock lines left out: Tinbox has nothing for this command yet (such as clock 1 "Week 09 Belga": "Default Voice track" (Voice track))',
      '- 1 template lines left out: Tinbox plans whole hours (such as template 2 "Zondag" at 12:30)',
      '- 1 places left out: the item is not in the imported library (such as item 30000 in clock 2 "Nacht 01-06")',
      "- 1 plays left out: the item is not in the imported library (such as item 30000)",
    ]);
  });
});
