import { describe, expect, test } from "bun:test";
import { HOUR_MS } from "@tinbox/scheduler";
import { fillFromSource, spotCodeKey, type BreakTarget, type FillInput, type SourceBreak } from "./fill.ts";
import { breakAt, hourAt, MONDAY, SECOND } from "./testing.ts";

/** A station with a break after the news and two in the hour, fed by a planner that names them by minute. */
const MAPPING = new Map<string, BreakTarget>([
  ["03", { breakTypeId: "top", ordinal: 0 }],
  ["14", { breakTypeId: "mid", ordinal: 0 }],
  ["42", { breakTypeId: "mid", ordinal: 1 }],
]);

const breaksOf = (hour: number) => [
  breakAt(MONDAY, hour, { breakTypeId: "top", maxSpots: 3, maxMs: 120 * SECOND }),
  breakAt(MONDAY, hour, { breakTypeId: "mid", ordinal: 0, maxSpots: 10, maxMs: 300 * SECOND }),
  breakAt(MONDAY, hour, { breakTypeId: "mid", ordinal: 1, maxSpots: 10, maxMs: 300 * SECOND }),
];

const SPOTS = new Map(
  ["CP1", "CP2", "CP3", "CP4"].map((code) => [code, { itemId: `item ${code}`, durationMs: 30 * SECOND }]),
);

const sourceBreak = (hour: number, minute: number, codes: string[]): SourceBreak => ({
  hour,
  minute,
  key: String(minute).padStart(2, "0"),
  spots: codes.map((code) => ({ code, title: `title ${code}`, advertiser: `advertiser ${code}` })),
});

const input = (sourceBreaks: SourceBreak[], options: Partial<FillInput> = {}): FillInput => ({
  breaks: [...breaksOf(7), ...breaksOf(8)],
  sourceBreaks,
  mapping: MAPPING,
  spots: SPOTS,
  ...options,
});

describe("a day booked in another planner", () => {
  test("each of its breaks lands on the station's break it is mapped to, spots in order", () => {
    const filled = fillFromSource(
      input([sourceBreak(7, 3, ["CP1", "CP2"]), sourceBreak(7, 42, ["CP3"]), sourceBreak(8, 14, ["CP4", "CP1"])]),
    );
    expect(filled.problems).toEqual([]);
    expect(
      filled.spots.map((spot) => [
        (spot.hourStartsAt - hourAt(MONDAY, 0)) / HOUR_MS,
        spot.breakTypeId,
        spot.ordinal,
        spot.position,
        spot.itemId,
      ]),
    ).toEqual([
      [7, "top", 0, 0, "item CP1"],
      [7, "top", 0, 1, "item CP2"],
      // Nothing at :14 this hour: the :42 break is still the hour's second mid break.
      [7, "mid", 1, 0, "item CP3"],
      [8, "mid", 0, 0, "item CP4"],
      [8, "mid", 0, 1, "item CP1"],
    ]);
    expect(filled.spots.every((spot) => spot.campaignId === null && spot.durationMs === 30 * SECOND)).toBe(true);
  });

  test("codes match whatever their case or padding", () => {
    expect(spotCodeKey(" cp00000310 ")).toBe("CP00000310");
    const filled = fillFromSource(input([sourceBreak(7, 3, [" cp1 "])]));
    expect(filled.spots.map((spot) => spot.itemId)).toEqual(["item CP1"]);
  });

  test("a break name the station has not mapped is reported with its spots", () => {
    const filled = fillFromSource(input([sourceBreak(7, 27, ["CP1", "CP2"])]));
    expect(filled.spots).toEqual([]);
    expect(filled.problems).toEqual([{ kind: "unmapped_break", hour: 7, minute: 27, key: "27", spots: 2 }]);
  });

  test("a break the hour's clock does not have is reported", () => {
    const filled = fillFromSource(input([sourceBreak(9, 3, ["CP1"])]));
    expect(filled.problems).toEqual([
      { kind: "no_break_in_clock", hour: 9, minute: 3, breakTypeId: "top", ordinal: 0, spots: 1 },
    ]);
  });

  test("a spot the library does not know is reported, and the others still play", () => {
    const filled = fillFromSource(input([sourceBreak(7, 3, ["CP1", "CP9", "CP2"])]));
    expect(filled.spots.map((spot) => [spot.itemId, spot.position])).toEqual([
      ["item CP1", 0],
      ["item CP2", 1],
    ]);
    expect(filled.problems).toEqual([
      { kind: "unknown_spot", hour: 7, minute: 3, code: "CP9", title: "title CP9", advertiser: "advertiser CP9" },
    ]);
  });

  test("more than the break type allows is placed and reported: the spots were sold", () => {
    const filled = fillFromSource(input([sourceBreak(7, 3, ["CP1", "CP2", "CP3", "CP4"])]));
    expect(filled.spots).toHaveLength(4);
    expect(filled.problems).toEqual([
      { kind: "over_limit", hour: 7, minute: 3, breakTypeId: "top", limit: "spots", allowed: 3, planned: 4 },
    ]);
    const long = new Map([["CP1", { itemId: "item CP1", durationMs: 130 * SECOND }]]);
    expect(fillFromSource(input([sourceBreak(7, 3, ["CP1"])], { spots: long })).problems).toEqual([
      {
        kind: "over_limit",
        hour: 7,
        minute: 3,
        breakTypeId: "top",
        limit: "length",
        allowed: 120 * SECOND,
        planned: 130 * SECOND,
      },
    ]);
  });

  test("two breaks of the file on one break of the clock: the first stands, the second is reported", () => {
    const filled = fillFromSource(input([sourceBreak(7, 3, ["CP1"]), sourceBreak(7, 3, ["CP2"])]));
    expect(filled.spots.map((spot) => spot.itemId)).toEqual(["item CP1"]);
    expect(filled.problems).toEqual([
      { kind: "break_twice", hour: 7, minute: 3, breakTypeId: "top", ordinal: 0, spots: 1 },
    ]);
  });

  test("on the day the clocks go back, the hour that comes twice takes the file's breaks in order", () => {
    const first = breakAt(MONDAY, 2, { breakTypeId: "top" });
    const second = { ...first, hourStartsAt: first.hourStartsAt + HOUR_MS };
    const filled = fillFromSource(
      input([sourceBreak(2, 3, ["CP1"]), sourceBreak(2, 3, ["CP2"])], { breaks: [first, second] }),
    );
    expect(filled.problems).toEqual([]);
    expect(filled.spots.map((spot) => [spot.hourStartsAt, spot.itemId])).toEqual([
      [first.hourStartsAt, "item CP1"],
      [second.hourStartsAt, "item CP2"],
    ]);
  });
});
