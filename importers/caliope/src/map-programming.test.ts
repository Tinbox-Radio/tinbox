import { describe, expect, test } from "bun:test";
import { mapProgramming, slotCategories } from "./map-programming.ts";
import type { CaliopeCategory, CaliopeClockItem, CaliopeCommand, CaliopeProgramming } from "./model.ts";

const MINUTE = 60_000;
const follow = { kind: "follow" } as const;

const CATEGORIES: CaliopeCategory[] = [
  { id: 2, name: "1970-1979", parentId: null },
  { id: 18, name: "Anderstalig", parentId: 2 },
  { id: 10, name: "Franstalig", parentId: null },
];

const command = (id: number, type: number, value: number, name: string, extra: Partial<CaliopeCommand> = {}) => ({
  id,
  type,
  typeName: `type ${type}`,
  value,
  name,
  avgLengthMs: 0,
  newsFile: null,
  ...extra,
});

/** Radio Beach's commands, and one of each other kind the mapping knows. */
const COMMANDS: CaliopeCommand[] = [
  command(31, 1, 0, "Default Voice track", { typeName: "Voice track" }),
  command(32, 11, 0, "Fixed break tijdsein"),
  command(37, 11, 30, "Fixed break 30 min"),
  command(60, 12, 45, "Floating break 45"),
  command(33, 30, 14, "Start reclame 14", { avgLengthMs: 60_000 }),
  command(34, 30, 42, "Start reclame 42", { avgLengthMs: 60_000 }),
  command(36, 30, 3, "Start reclame na nieuws of tijdsein", { avgLengthMs: 60_000 }),
  command(35, 8, 1, "Belga Nieuws", { avgLengthMs: 180_000, newsFile: "U:\\Nieuws\\Belga\\nieuws.mp3" }),
  command(38, 5, 0, "Weerbericht 1", { avgLengthMs: 45_000, newsFile: "C:\\Weer 1.mp3" }),
  command(61, 6, 0, "Nieuws na jingle"),
  command(62, 7, 0, "Nieuws voor jingle"),
];

const item = (itemId: number): CaliopeClockItem => ({ itemId, categoryId: null, commandId: null });
const slot = (categoryId: number): CaliopeClockItem => ({ itemId: null, categoryId, commandId: null });
const run = (commandId: number): CaliopeClockItem => ({ itemId: null, categoryId: null, commandId });

const TIME_SIGNAL = 20_466;
const BELGA_START = 20_467;
const BELGA_END = 20_468;

const programmingOf = (clocks: CaliopeClockItem[][], extra: Partial<CaliopeProgramming> = {}): CaliopeProgramming => ({
  commands: COMMANDS,
  clocks: clocks.map((items, index) => ({ id: index + 1, name: `Clock ${index + 1}`, items })),
  templates: [],
  week: [],
  artistSeparation: 0,
  titleSeparation: 0,
  ...extra,
});

const mapped = (clocks: CaliopeClockItem[][], extra: Partial<CaliopeProgramming> = {}) =>
  mapProgramming(programmingOf(clocks, extra), CATEGORIES);

describe("a Caliope clock as a Tinbox clock", () => {
  test("a fixed break is not an element: what follows it starts at that minute", () => {
    const { clocks, notes } = mapped([[run(32), item(TIME_SIGNAL), slot(10), run(37), slot(10), slot(10)]]);
    expect(clocks[0]?.elements).toEqual([
      { kind: "item", itemId: TIME_SIGNAL, start: { kind: "fixed", offsetMs: 0 } },
      { kind: "category", categoryIds: [10], start: follow },
      { kind: "category", categoryIds: [10], start: { kind: "fixed", offsetMs: 30 * MINUTE } },
      { kind: "category", categoryIds: [10], start: follow },
    ]);
    expect(notes).toEqual([]);
  });

  test("a floating break lets the item on air end", () => {
    const { clocks } = mapped([[slot(10), run(60), slot(10)]]);
    expect(clocks[0]?.elements[1]?.start).toEqual({ kind: "soft", offsetMs: 45 * MINUTE });
  });

  test("the news between its two jingles becomes one bulletin whose feed carries the jingles", () => {
    const { clocks, feeds } = mapped([
      [run(32), item(TIME_SIGNAL), item(BELGA_START), run(35), item(BELGA_END), run(36), slot(10)],
    ]);
    expect(clocks[0]?.elements).toEqual([
      { kind: "item", itemId: TIME_SIGNAL, start: { kind: "fixed", offsetMs: 0 } },
      { kind: "bulletin", commandId: 35, start: follow },
      { kind: "break", block: 3, start: follow },
      { kind: "category", categoryIds: [10], start: follow },
    ]);
    expect(feeds).toEqual([
      {
        commandId: 35,
        name: "Belga Nieuws",
        kind: "news",
        expectedMs: 180_000,
        sourcePath: "U:\\Nieuws\\Belga\\nieuws.mp3",
        introItemId: BELGA_START,
        outroItemId: BELGA_END,
      },
    ]);
  });

  test("a bulletin takes over the start of the jingle it absorbs", () => {
    const { clocks } = mapped([[run(37), item(BELGA_START), run(35), item(BELGA_END)]]);
    expect(clocks[0]?.elements).toEqual([
      { kind: "bulletin", commandId: 35, start: { kind: "fixed", offsetMs: 30 * MINUTE } },
    ]);
  });

  test("each kind of news track takes only the neighbours its type names", () => {
    const { clocks, feeds } = mapped([
      [item(1), run(38), item(2)],
      [item(1), run(61), item(2)],
      [item(1), run(62), item(2)],
    ]);
    expect(clocks.map((clock) => clock.elements.map((element) => element.kind))).toEqual([
      ["item", "bulletin", "item"],
      ["bulletin", "item"],
      ["item", "bulletin"],
    ]);
    expect(feeds.map((feed) => [feed.name, feed.kind, feed.introItemId, feed.outroItemId])).toEqual([
      ["Weerbericht 1", "weather", null, null],
      ["Nieuws na jingle", "news", 1, null],
      ["Nieuws voor jingle", "news", null, 2],
    ]);
  });

  test("a news track next to a slot takes nothing: only an item goes with it", () => {
    const { clocks, feeds } = mapped([[slot(10), run(35), slot(10)]]);
    expect(clocks[0]?.elements.map((element) => element.kind)).toEqual(["category", "bulletin", "category"]);
    expect(feeds[0]).toMatchObject({ introItemId: null, outroItemId: null });
  });

  test("the same news track between other jingles in a later clock is noted, and the first counts", () => {
    const { feeds, notes } = mapped([
      [item(BELGA_START), run(35), item(BELGA_END)],
      [item(TIME_SIGNAL), run(35), item(BELGA_END)],
    ]);
    expect(feeds).toHaveLength(1);
    expect(feeds[0]).toMatchObject({ introItemId: BELGA_START });
    expect(notes).toEqual([{ code: "feed_wrapped_differently", example: '"Belga Nieuws" in clock 2 "Clock 2"' }]);
  });

  test("the ad player becomes a break of the block's type, named after its command or as told", () => {
    const clocks = [[run(36), slot(10), run(33), slot(10), run(34)]];
    expect(mapped(clocks).breakTypes).toEqual([
      { block: 3, name: "Start reclame na nieuws of tijdsein", expectedMs: 60_000 },
      { block: 14, name: "Start reclame 14", expectedMs: 60_000 },
      { block: 42, name: "Start reclame 42", expectedMs: 60_000 },
    ]);
    const named = mapProgramming(programmingOf(clocks), CATEGORIES, {
      breakNames: new Map([
        [3, "Top of hour"],
        [14, "Mid-hour"],
        [42, "Mid-hour"],
      ]),
    });
    expect(named.breakTypes.map((type) => type.name)).toEqual(["Top of hour", "Mid-hour", "Mid-hour"]);
    expect(named.clocks[0]?.elements.map((element) => (element.kind === "break" ? element.block : null))).toEqual([
      3,
      null,
      14,
      null,
      42,
    ]);
  });

  test("a slot on a category with sub-categories draws from those", () => {
    expect(slotCategories(2, CATEGORIES)).toEqual([18]);
    expect(slotCategories(18, CATEGORIES)).toEqual([18]);
    expect(slotCategories(10, CATEGORIES)).toEqual([10]);
    expect(mapped([[slot(2)]]).clocks[0]?.elements).toEqual([{ kind: "category", categoryIds: [18], start: follow }]);
  });

  test("what Tinbox has nothing for is left out and noted", () => {
    const { clocks, notes } = mapped([
      [slot(10), run(31), run(999), { itemId: null, categoryId: null, commandId: null }, slot(10), run(37)],
    ]);
    expect(clocks[0]?.elements).toHaveLength(2);
    expect(notes).toEqual([
      { code: "command_skipped", example: 'clock 1 "Clock 1": "Default Voice track" (Voice track)' },
      { code: "command_skipped", example: 'clock 1 "Clock 1": command 999 does not exist' },
      { code: "clock_line_empty", example: 'clock 1 "Clock 1", line 4' },
      { code: "break_without_follower", example: 'clock 1 "Clock 1"' },
    ]);
  });

  test("a length beyond the hour is cut to the hour", () => {
    const programming = programmingOf([[run(38)]]);
    programming.commands = [command(38, 5, 0, "Weerbericht 1", { avgLengthMs: 9_000_000 })];
    expect(mapProgramming(programming, CATEGORIES).feeds[0]?.expectedMs).toBe(3_600_000);
  });
});

describe("templates and the week", () => {
  const templates = [
    {
      id: 1,
      name: "MAANDAG",
      slots: [
        { hour: 0, minute: 0, clockId: 2 },
        { hour: 7, minute: 0, clockId: 1 },
        { hour: 7, minute: 30, clockId: 2 },
        { hour: 8, minute: 0, clockId: null },
        { hour: 24, minute: 0, clockId: 1 },
      ],
    },
  ];

  test("a template names the clock of each hour; half hours are noted and left out", () => {
    const { templates: out, notes } = mapped([], { templates });
    expect(out).toEqual([
      { id: 1, name: "Maandag", hours: [2, null, null, null, null, null, null, 1, ...Array<null>(16).fill(null)] },
    ]);
    expect(notes).toEqual([
      { code: "template_minute_ignored", example: 'template 1 "MAANDAG" at 7:30' },
      { code: "template_minute_ignored", example: 'template 1 "MAANDAG" at 24:00' },
    ]);
  });

  test("the week runs from Monday and uses the first licence", () => {
    const week = [
      { licenseId: 2, weekday: 1, templateId: 9 },
      { licenseId: 1, weekday: 1, templateId: 1 },
      { licenseId: 1, weekday: 7, templateId: 2 },
      { licenseId: 1, weekday: 8, templateId: 3 },
    ];
    const out = mapped([], { week });
    expect(out.week).toEqual([1, null, null, null, null, null, 2]);
    expect(out.notes).toEqual([{ code: "several_licenses", example: "used licence 1" }]);
    expect(mapped([]).week).toEqual(Array<null>(7).fill(null));
  });
});
