import { describe, expect, test } from "bun:test";
import { fitCost, generate, retime } from "./generate.ts";
import { HOUR_MS, type LibraryItem } from "./model.ts";
import {
  adBreak,
  aired,
  bulletin,
  clockOf,
  fixedAt,
  fixedItem,
  follow,
  hourAt,
  inputOf,
  MINUTE,
  MONDAY,
  NO_RULES,
  offsets,
  reserves,
  slot,
  softAt,
  song,
} from "./testing.ts";

const five = ["a", "b", "c", "d", "e"].map((id) => song(id));
const restedInOrder = new Map(five.map((item, index) => [item.id, MONDAY - (10 - index) * HOUR_MS]));
const threeSlots = clockOf(slot(), slot(), slot());
const byAnna = (id: string, extra: Partial<LibraryItem> = {}): LibraryItem =>
  song(id, { artistIds: ["anna"], ...extra });

describe("rotation", () => {
  test("a slot plays the item of its category that has rested longest", () => {
    const [hour] = generate(inputOf(five, [hourAt(0, threeSlots)], { lastPlayed: restedInOrder }));
    expect(aired(hour)).toEqual(["a", "b", "c"]);
  });

  test("every item comes round before any repeats", () => {
    const hours = generate(
      inputOf(five, [hourAt(0, threeSlots), hourAt(1, threeSlots), hourAt(2, threeSlots), hourAt(3, threeSlots)], {
        lastPlayed: restedInOrder,
      }),
    );
    expect(hours.flatMap(aired)).toEqual(["a", "b", "c", "d", "e", "a", "b", "c", "d", "e", "a", "b"]);
  });

  test("an item that never played goes first", () => {
    const played = new Map(restedInOrder);
    played.delete("d");
    const [hour] = generate(inputOf(five, [hourAt(0, threeSlots)], { lastPlayed: played }));
    expect(aired(hour)).toEqual(["d", "a", "b"]);
    expect(hour?.entries[0]?.why).toMatchObject({ pool: 5, rank: 0, lastPlayedAt: null, broken: [] });
    expect(hour?.entries[1]?.why?.lastPlayedAt).toBe(MONDAY - 10 * HOUR_MS);
  });

  test("the pick says who was next in line", () => {
    const [hour] = generate(inputOf(five, [hourAt(0, clockOf(slot()))], { lastPlayed: restedInOrder }));
    expect(hour?.entries[0]?.why?.nextInLine).toEqual(["b", "c", "d"]);
  });

  test("a slot for a category also draws from the categories below it", () => {
    const items = [
      song("old", { categoryIds: ["seventies"] }),
      song("older", { categoryIds: ["seventies-dutch"] }),
      song("other", { categoryIds: ["eighties"] }),
    ];
    const categories = [
      { id: "seventies", parentId: null },
      { id: "seventies-dutch", parentId: "seventies" },
      { id: "eighties", parentId: null },
    ];
    const clock = clockOf(slot("seventies"), slot("seventies"), slot("seventies-dutch"));
    const [hour] = generate(inputOf(items, [hourAt(0, clock)], { categories }));
    expect(new Set(aired(hour).slice(0, 2))).toEqual(new Set(["old", "older"]));
    expect(hour?.entries[2]?.why?.pool).toBe(1);
  });

  test("a slot for several categories draws from all of them, once per item", () => {
    const items = [song("x", { categoryIds: ["one", "two"] }), song("y", { categoryIds: ["two"] })];
    const [hour] = generate(inputOf(items, [hourAt(0, clockOf(slot(["one", "two"])))]));
    expect(hour?.entries[0]?.why?.pool).toBe(2);
  });

  test("categories that loop do not hang the generator", () => {
    const categories = [
      { id: "music", parentId: "loop" },
      { id: "loop", parentId: "music" },
    ];
    const [hour] = generate(inputOf(five, [hourAt(0, threeSlots)], { categories }));
    expect(aired(hour)).toHaveLength(3);
  });

  test("with a spread, the pick comes from the longest-rested share, and the seed decides", () => {
    const many = Array.from({ length: 40 }, (_, index) => song(`s${String(index).padStart(2, "0")}`));
    const lastPlayed = new Map(many.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const picks = new Set<string | null>();
    for (let seed = 0; seed < 40; seed++) {
      const [hour] = generate(
        inputOf(many, [hourAt(0, clockOf(slot()))], {
          lastPlayed,
          seed,
          rules: { ...NO_RULES, rotationSpreadPct: 25 },
        }),
      );
      const entry = hour?.entries[0];
      expect(entry?.why?.rank).toBeLessThan(10);
      picks.add(entry?.itemId ?? null);
    }
    expect(picks.size).toBeGreaterThan(3);
  });
});

describe("time in the hour", () => {
  const twentyMinutes = Array.from({ length: 12 }, (_, index) => song(`long${index}`, { durationMs: 20 * MINUTE }));

  test("elements follow each other from the start of the hour", () => {
    const clock = clockOf(fixedItem("long0"), bulletin(3), adBreak(2), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    expect(offsets(hour)).toEqual([0, 20, 23, 25]);
    expect(hour?.entries.map((entry) => entry.kind)).toEqual(["item", "bulletin", "break", "item"]);
    expect(hour?.entries[1]).toMatchObject({ feedId: "news", durationMs: 3 * MINUTE, origin: "fixed" });
    expect(hour?.entries[2]).toMatchObject({ breakTypeId: "ads", itemId: null });
  });

  test("what would start after the hour is full stands in reserve", () => {
    const clock = clockOf(slot(), slot(), slot(), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    expect(offsets(hour)).toEqual([0, 20, 40, null, null]);
    expect(hour?.entries.map((entry) => entry.reserve)).toEqual([false, false, false, true, true]);
    expect(hour?.warnings).toEqual([]);
  });

  test("a reserve entry does not count as a play and is not the item due next", () => {
    const lastPlayed = new Map(twentyMinutes.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const clock = clockOf(slot(), slot(), slot(), slot());
    const hours = generate(inputOf(twentyMinutes, [hourAt(0, clock), hourAt(1, clock)], { lastPlayed }));
    expect(aired(hours[0])).toEqual(["long0", "long1", "long2"]);
    // The next hour carries on with the rotation: the reserve did not take long3's turn.
    expect(aired(hours[1])).toEqual(["long3", "long4", "long5"]);
    const reserve = reserves(hours[0])[0];
    expect(reserve).not.toBe("long3");
    expect(["long0", "long1", "long2"]).not.toContain(reserve);
    // And the same item is not the reserve of every hour.
    expect(reserves(hours[1])[0]).not.toBe(reserve);
  });

  test("an hour that is not full says how much is missing", () => {
    const [hour] = generate(inputOf(five, [hourAt(0, threeSlots)]));
    expect(hour?.warnings).toEqual([{ kind: "short", before: "hour_end", shortMs: 51 * MINUTE }]);
  });

  test("a fixed element starts on time and cuts what is on air", () => {
    const clock = clockOf(slot(), slot(), slot(), bulletin(3, fixedAt(30)), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    // The second song starts at 20 and is cut at 30; the third never starts.
    expect(offsets(hour)).toEqual([0, 20, null, 30, 33, 53]);
    expect(hour?.entries[2]?.reserve).toBe(true);
    expect(hour?.warnings).toEqual([]);
  });

  test("too little before a fixed element is a warning: it cannot start early", () => {
    const clock = clockOf(slot(), bulletin(3, fixedAt(30)), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    expect(offsets(hour)).toEqual([0, 30, 33, 53]);
    expect(hour?.warnings).toEqual([{ kind: "short", before: 1, shortMs: 10 * MINUTE }]);
  });

  test("a soft element waits for the item on air to end", () => {
    const clock = clockOf(slot(), slot(), slot(), adBreak(2, softAt(30)), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    // The second song runs from 20 to 40; the break follows it and the third song is skipped.
    expect(offsets(hour)).toEqual([0, 20, null, 40, 42]);
    expect(hour?.entries[2]?.reserve).toBe(true);
    expect(hour?.warnings).toEqual([]);
  });

  test("a soft element starts early when everything before it has played", () => {
    const clock = clockOf(slot(), adBreak(2, softAt(30)), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    expect(offsets(hour)).toEqual([0, 20, 22, 42]);
    expect(hour?.warnings).toEqual([{ kind: "early", element: 1, earlyMs: 10 * MINUTE }]);
  });

  test("a soft element that has not started when a fixed one takes over is skipped too", () => {
    const clock = clockOf(slot(), slot(), adBreak(2, softAt(25)), bulletin(3, fixedAt(30)), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    // The second song runs past 30, so the break never gets its turn.
    expect(offsets(hour)).toEqual([0, 20, null, 30, 33, 53]);
  });

  test("a break without spots does not play: it cuts nothing and holds no place", () => {
    const withSpots = clockOf(slot(), slot(), adBreak(2, fixedAt(30)), slot(), slot());
    const [cut] = generate(inputOf(twentyMinutes, [hourAt(0, withSpots)]));
    expect(offsets(cut)).toEqual([0, 20, 30, 32, 52]);

    const empty = clockOf(slot(), slot(), adBreak(0, fixedAt(30)), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, empty)]));
    // The second song plays out to 40, where a break with spots would have cut it at 30.
    expect(offsets(hour)).toEqual([0, 20, null, 40, null]);
    expect(hour?.entries[2]).toMatchObject({ kind: "break", breakTypeId: "ads", reserve: true, durationMs: 0 });
    expect(hour?.warnings).toEqual([]);
  });

  test("a fixed item that cannot be scheduled takes nothing over either", () => {
    const clock = clockOf(slot(), slot(), fixedItem("gone", fixedAt(30)), slot(), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    expect(offsets(hour)).toEqual([0, 20, 40, null]);
    expect(hour?.warnings).toEqual([{ kind: "item_unavailable", element: 2, itemId: "gone" }]);
    // Laying the hour out again from its entries gives the same times.
    expect(retime(hour?.entries ?? [], 0, "cut").offsets).toEqual((hour?.entries ?? []).map((entry) => entry.offsetMs));
  });

  test("an empty soft break skips nothing either", () => {
    const clock = clockOf(slot(), slot(), slot(), adBreak(0, softAt(30)), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)]));
    // With spots, the third song would stand in reserve behind the break.
    expect(offsets(hour)).toEqual([0, 20, 40, null, null]);
  });

  test("an hour that ends with a cut hands nothing on; one that overruns hands on the rest", () => {
    const clock = clockOf(slot(), slot(), slot(), slot());
    const fifty = twentyMinutes.map((item) => ({ ...item, durationMs: 25 * MINUTE }));
    const cut = generate(inputOf(fifty, [hourAt(0, clock), hourAt(1, clock)]));
    expect(cut[0]?.carryOutMs).toBe(0);
    expect(offsets(cut[1])).toEqual([0, 25, 50, null]);

    const overrun = generate(
      inputOf(fifty, [hourAt(0, clock, { endsWith: "overrun" }), hourAt(1, clock, { endsWith: "overrun" })]),
    );
    expect(overrun[0]?.carryOutMs).toBe(15 * MINUTE);
    expect(overrun[1]?.carryInMs).toBe(15 * MINUTE);
    expect(offsets(overrun[1])).toEqual([15, 40, null, null]);
  });

  test("what runs over is forgotten when the next hour does not follow directly", () => {
    const clock = clockOf(slot(), slot(), slot());
    const fifty = twentyMinutes.map((item) => ({ ...item, durationMs: 25 * MINUTE }));
    const hours = generate(inputOf(fifty, [hourAt(0, clock, { endsWith: "overrun" }), hourAt(5, clock)]));
    expect(hours[0]?.carryOutMs).toBe(15 * MINUTE);
    expect(hours[1]?.carryInMs).toBe(0);
  });

  test("the first hour starts where the hour before it runs out", () => {
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clockOf(slot(), slot()))], { carryInMs: 4 * MINUTE }));
    expect(offsets(hour)).toEqual([4, 24]);
  });

  test("a fixed element at the top of the hour ignores what runs over", () => {
    const clock = clockOf(fixedItem("long0", fixedAt(0)), slot());
    const [hour] = generate(inputOf(twentyMinutes, [hourAt(0, clock)], { carryInMs: 4 * MINUTE }));
    expect(offsets(hour)).toEqual([0, 20]);
  });
});

describe("rules", () => {
  test("two songs of one artist keep their distance; the pick says who was passed over", () => {
    const items = [byAnna("anna1"), byAnna("anna2"), song("other1"), song("other2")];
    const lastPlayed = new Map(items.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const [hour] = generate(
      inputOf(items, [hourAt(0, clockOf(slot(), slot(), slot()))], {
        lastPlayed,
        rules: { ...NO_RULES, artistSeparationMs: 60 * MINUTE },
      }),
    );
    expect(aired(hour)).toEqual(["anna1", "other1", "other2"]);
    expect(hour?.entries[1]?.why).toMatchObject({
      rank: 1,
      passedOver: [{ itemId: "anna2", rule: "artist_separation" }],
      passedOverMore: 0,
      broken: [],
    });
    expect(hour?.warnings.filter((warning) => warning.kind === "rule_broken")).toEqual([]);
  });

  test("an item with two artists is held back by either", () => {
    const items = [byAnna("anna1"), song("duet", { artistIds: ["bob", "anna"] }), song("other")];
    const lastPlayed = new Map(items.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const [hour] = generate(
      inputOf(items, [hourAt(0, clockOf(slot(), slot()))], {
        lastPlayed,
        rules: { ...NO_RULES, artistSeparationMs: 60 * MINUTE },
      }),
    );
    expect(aired(hour)).toEqual(["anna1", "other"]);
  });

  test("when every candidate breaks a rule, the mildest break plays and the hour says so", () => {
    const items = [byAnna("anna1"), byAnna("anna2")];
    const [hour] = generate(
      inputOf(items, [hourAt(0, clockOf(slot(), slot()))], {
        rules: { ...NO_RULES, artistSeparationMs: 60 * MINUTE },
      }),
    );
    expect(aired(hour)).toHaveLength(2);
    expect(new Set(aired(hour)).size).toBe(2);
    expect(hour?.entries[1]?.why?.broken).toEqual(["artist_separation"]);
    expect(hour?.warnings).toContainEqual({ kind: "rule_broken", element: 1, rules: ["artist_separation"] });
  });

  test("breaking title separation is milder than breaking artist separation", () => {
    const items = [
      song("first", { artistIds: ["anna"], titleKey: "angie" }),
      song("same-artist", { artistIds: ["anna"], titleKey: "other" }),
      song("same-title", { artistIds: ["bob"], titleKey: "angie" }),
    ];
    const lastPlayed = new Map(items.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const [hour] = generate(
      inputOf(items, [hourAt(0, clockOf(slot(), slot()))], {
        lastPlayed,
        rules: { ...NO_RULES, artistSeparationMs: 60 * MINUTE, titleSeparationMs: 60 * MINUTE },
      }),
    );
    expect(aired(hour)).toEqual(["first", "same-title"]);
    expect(hour?.entries[1]?.why?.broken).toEqual(["title_separation"]);
  });

  test("two songs with one title keep their distance", () => {
    const items = [
      song("angie-stones", { titleKey: "angie" }),
      song("angie-cover", { titleKey: "angie" }),
      song("other"),
    ];
    const lastPlayed = new Map(items.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const [hour] = generate(
      inputOf(items, [hourAt(0, clockOf(slot(), slot()))], {
        lastPlayed,
        rules: { ...NO_RULES, titleSeparationMs: 60 * MINUTE },
      }),
    );
    expect(aired(hour)).toEqual(["angie-stones", "other"]);
    expect(hour?.entries[1]?.why?.passedOver).toEqual([{ itemId: "angie-cover", rule: "title_separation" }]);
  });

  test("separation is for songs: jingles of one package follow each other", () => {
    const jingles = ["j1", "j2", "j3"].map((id) =>
      song(id, { kind: "jingle", artistIds: ["package"], titleKey: "station id" }),
    );
    const [hour] = generate(
      inputOf(jingles, [hourAt(0, threeSlots)], {
        rules: { ...NO_RULES, artistSeparationMs: 60 * MINUTE, titleSeparationMs: 60 * MINUTE },
      }),
    );
    expect(hour?.warnings.filter((warning) => warning.kind === "rule_broken")).toEqual([]);
    expect(new Set(aired(hour)).size).toBe(3);
  });

  test("separation looks both ways: a play that stands after the hour counts", () => {
    const items = [byAnna("anna1"), byAnna("anna2"), song("other")];
    const lastPlayed = new Map(items.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const [hour] = generate(
      inputOf(items, [hourAt(0, clockOf(slot()))], {
        lastPlayed,
        around: [{ itemId: "anna2", at: MONDAY + 20 * MINUTE }],
        rules: { ...NO_RULES, artistSeparationMs: 60 * MINUTE },
      }),
    );
    expect(aired(hour)).toEqual(["other"]);
    expect(hour?.entries[0]?.why?.passedOverMore).toBe(0);
    expect(hour?.entries[0]?.why?.passedOver).toHaveLength(2);
  });

  test("an item keeps to its own hours when the station enforces them", () => {
    const nightOnly = `${"1".repeat(6)}${"0".repeat(18)}`.repeat(7);
    const items = [song("night", { hours: nightOnly }), song("any")];
    const lastPlayed = new Map([
      ["night", MONDAY - 100 * HOUR_MS],
      ["any", MONDAY - 50 * HOUR_MS],
    ]);
    const clock = clockOf(slot());
    const enforced = generate(
      inputOf(items, [hourAt(3, clock), hourAt(12, clock)], {
        lastPlayed,
        rules: { ...NO_RULES, enforceDayParts: true },
      }),
    );
    expect(aired(enforced[0])).toEqual(["night"]);
    expect(aired(enforced[1])).toEqual(["any"]);

    const [noon] = generate(inputOf(items, [hourAt(12, clock)], { lastPlayed }));
    expect(aired(noon)).toEqual(["night"]);
  });

  test("an item is not planned twice in an hour unless the category is too small", () => {
    const two = [song("one", { kind: "jingle" }), song("two", { kind: "jingle" })];
    const [hour] = generate(inputOf(two, [hourAt(0, threeSlots)]));
    expect(new Set(aired(hour).slice(0, 2))).toEqual(new Set(["one", "two"]));
    expect(hour?.entries[2]?.why?.broken).toEqual(["same_hour"]);
    expect(hour?.warnings).toContainEqual({ kind: "rule_broken", element: 2, rules: ["same_hour"] });
  });
});

describe("what a person fixed and what is missing", () => {
  test("a pinned item fills its slot and takes its turn in the rotation", () => {
    const pins = new Map([[1, "e"]]);
    const hours = generate(
      inputOf(five, [hourAt(0, threeSlots, { pins }), hourAt(1, threeSlots)], { lastPlayed: restedInOrder }),
    );
    expect(aired(hours[0])).toEqual(["a", "e", "b"]);
    expect(hours[0]?.entries[1]).toMatchObject({ origin: "pinned", why: null });
    expect(aired(hours[1])).toEqual(["c", "d", "a"]);
  });

  test("a pinned item that can no longer be scheduled gives way to a pick, with a warning", () => {
    const pins = new Map([[0, "gone"]]);
    const [hour] = generate(inputOf(five, [hourAt(0, threeSlots, { pins })], { lastPlayed: restedInOrder }));
    expect(aired(hour)).toEqual(["a", "b", "c"]);
    expect(hour?.warnings).toContainEqual({ kind: "item_unavailable", element: 0, itemId: "gone" });
  });

  test("a fixed item the library no longer offers is left out, with a warning", () => {
    const [hour] = generate(inputOf(five, [hourAt(0, clockOf(fixedItem("gone"), slot()))]));
    expect(hour?.entries.map((entry) => entry.element)).toEqual([1]);
    expect(hour?.warnings).toContainEqual({ kind: "item_unavailable", element: 0, itemId: "gone" });
  });

  test("a slot with nothing to draw from is left out, with a warning", () => {
    const [hour] = generate(inputOf(five, [hourAt(0, clockOf(slot("empty"), slot()))]));
    expect(hour?.entries.map((entry) => entry.element)).toEqual([1]);
    expect(hour?.warnings).toContainEqual({ kind: "empty_pool", element: 0 });
  });

  test("an hour without a clock is empty and says so", () => {
    const [hour] = generate(inputOf(five, [hourAt(0, null)]));
    expect(hour).toMatchObject({ clockId: null, entries: [], warnings: [{ kind: "no_clock" }], carryOutMs: 0 });
  });
});

/** Each entry by the place of the clock it fills, or by which added item it is. */
const placed = (hour: ReturnType<typeof generate>[number] | undefined): string[] =>
  (hour?.entries ?? []).map((entry) => (entry.element === null ? `added ${entry.added}` : `place ${entry.element}`));

describe("what a person added to an hour", () => {
  const promo = song("promo", { kind: "promo", categoryIds: [], durationMs: MINUTE });
  const tune = song("tune", { kind: "jingle", categoryIds: [], durationMs: MINUTE / 2 });
  const withExtras = [...five, promo, tune];
  test("an added item stands after the place of the clock it followed, as a person's own", () => {
    const added = [{ after: 0, itemId: "promo" }];
    const hours = generate(
      inputOf(withExtras, [hourAt(0, threeSlots, { added }), hourAt(1, threeSlots)], { lastPlayed: restedInOrder }),
    );
    expect(aired(hours[0])).toEqual(["a", "promo", "b", "c"]);
    expect(placed(hours[0])).toEqual(["place 0", "added 0", "place 1", "place 2"]);
    expect(offsets(hours[0])).toEqual([0, 3, 4, 7]);
    expect(hours[0]?.entries[1]).toMatchObject({ origin: "pinned", why: null, categoryIds: null, start: follow });
    // The picks around it are the ones the rotation makes without it.
    expect(aired(hours[1])).toEqual(["d", "e", "a"]);
  });

  test("added items keep their order: first in the hour, several after one place, and past the clock's end", () => {
    const added = [
      { after: 1, itemId: "promo" },
      { after: -1, itemId: "tune" },
      { after: 1, itemId: "tune" },
      { after: 7, itemId: "promo" },
    ];
    const [hour] = generate(inputOf(withExtras, [hourAt(0, threeSlots, { added })], { lastPlayed: restedInOrder }));
    expect(aired(hour)).toEqual(["tune", "a", "b", "promo", "tune", "c", "promo"]);
    expect(placed(hour)).toEqual(["added 1", "place 0", "place 1", "added 0", "added 2", "place 2", "added 3"]);
  });

  test("an added item counts as a play: the rotation and the rules see it", () => {
    const added = [{ after: 0, itemId: "b" }];
    const [hour] = generate(inputOf(five, [hourAt(0, threeSlots, { added })], { lastPlayed: restedInOrder }));
    // "b" plays as the added item, so the slots go on with the songs that have not played this hour.
    expect(aired(hour)).toEqual(["a", "b", "c", "d"]);
  });

  test("a fixed start takes over from an added item as from any other", () => {
    const clock = clockOf(slot(), bulletin(3, fixedAt(3)), slot());
    const added = [
      { after: 0, itemId: "promo" },
      { after: 1, itemId: "tune" },
    ];
    const [hour] = generate(inputOf(withExtras, [hourAt(0, clock, { added })], { lastPlayed: restedInOrder }));
    // The song fills the three minutes, so the promo has no time left before the news.
    expect(aired(hour)).toEqual(["a", "bulletin", "tune", "b"]);
    expect(reserves(hour)).toEqual(["promo"]);
    expect(offsets(hour)).toEqual([0, null, 3, 6, 6.5]);
  });

  test("a pick before an added item leaves it its time before a fixed start", () => {
    // Seven minutes before the news, and a promo of one minute after the second song: three for
    // the first song leave three for the second, not four.
    const clock = clockOf(slot(), slot(), bulletin(3, fixedAt(7)));
    const added = [{ after: 1, itemId: "promo" }];
    const songs = [...songsOf({ 1: 4, ...SOME_OF_FOUR }), promo];
    const [hour] = generate(inputOf(songs, [hourAt(0, clock, { added })], { lastPlayed: inTurn }));
    expect(aired(hour)).toEqual(["s0", "s2", "promo", "bulletin"]);
    expect(offsets(hour)).toEqual([0, 3, 6, 7]);
  });

  test("an hour without a clock holds what was added to it, and still says it has no clock", () => {
    const added = [
      { after: 3, itemId: "a" },
      { after: -1, itemId: "promo" },
    ];
    const [hour] = generate(inputOf(withExtras, [hourAt(0, null, { added })]));
    expect(hour?.clockId).toBeNull();
    expect(aired(hour)).toEqual(["a", "promo"]);
    expect(placed(hour)).toEqual(["added 0", "added 1"]);
    expect(hour?.warnings).toContainEqual({ kind: "no_clock" });
  });

  test("an added item that is gone is left out, and a warning still names the clock's own place", () => {
    const clock = clockOf(slot(), slot("empty"), slot());
    const added = [
      { after: 0, itemId: "gone" },
      { after: 0, itemId: "promo" },
    ];
    const [hour] = generate(inputOf(withExtras, [hourAt(0, clock, { added })], { lastPlayed: restedInOrder }));
    expect(aired(hour)).toEqual(["a", "promo", "b"]);
    expect(placed(hour)).toEqual(["place 0", "added 1", "place 2"]);
    expect(hour?.warnings.filter((warning) => warning.kind !== "short")).toEqual([{ kind: "empty_pool", element: 1 }]);
  });

  test("what was added moves no pick's dice: the same seed picks the same songs", () => {
    const spread = { ...NO_RULES, rotationSpreadPct: 50 };
    const plain = generate(inputOf(songsOf(), [hourAt(0, threeSlots)], { rules: spread, seed: 7 }));
    const added = [{ after: -1, itemId: "promo" }];
    const more = generate(
      inputOf([...songsOf(), promo], [hourAt(0, threeSlots, { added })], { rules: spread, seed: 7 }),
    );
    expect(aired(more[0]).slice(1)).toEqual(aired(plain[0]));
  });
});

/**
 * Forty songs of three minutes that rested in the order of their numbers, some with another
 * length (in minutes). A pick may come from the first tenth of its pool for its length: four here.
 */
const songsOf = (lengths: Record<number, number> = {}): LibraryItem[] =>
  Array.from({ length: 40 }, (_, index) => song(`s${index}`, { durationMs: (lengths[index] ?? 3) * MINUTE }));
const inTurn = new Map(Array.from({ length: 40 }, (_, index) => [`s${index}`, MONDAY - (100 - index) * HOUR_MS]));
/** Songs of four minutes far down the rotation: enough of them that four minutes is an ordinary length. */
const SOME_OF_FOUR = { 30: 4, 31: 4, 32: 4, 33: 4, 34: 4 };
const fittedAt = (hour: ReturnType<typeof generate>[number] | undefined): boolean[] =>
  (hour?.entries ?? []).map((entry) => entry.why?.fitted === true);

describe("a pick that fits the time before the next start", () => {
  test("the last song before a fixed start is the one whose length fits, from the first tenth of the rotation", () => {
    // Seven minutes before the news: three for the first song, so four are left for the second.
    const clock = clockOf(slot(), slot(), bulletin(3, fixedAt(7)), slot());
    const [hour] = generate(inputOf(songsOf({ 2: 4, ...SOME_OF_FOUR }), [hourAt(0, clock)], { lastPlayed: inTurn }));
    expect(aired(hour).slice(0, 3)).toEqual(["s0", "s2", "bulletin"]);
    expect(offsets(hour).slice(0, 3)).toEqual([0, 3, 7]);
    expect(fittedAt(hour).slice(0, 2)).toEqual([false, true]);
    // The song that had rested longer was passed for its length, not for a rule: it is still next in line.
    expect(hour?.entries[1]?.why).toMatchObject({
      rank: 1,
      broken: [],
      passedOver: [],
      nextInLine: ["s1", "s3", "s4"],
    });
    expect(aired(hour)[3]).toBe("s1");
    expect(hour?.warnings.filter((warning) => warning.kind !== "short")).toEqual([]);
  });

  test("a song is not left to start for a minute: a pick before it makes the room come out", () => {
    // Five minutes before the news and every song takes three, but for one of two minutes.
    const clock = clockOf(slot(), slot(), slot(), bulletin(3, fixedAt(5)));
    const [hour] = generate(inputOf(songsOf({ 3: 2 }), [hourAt(0, clock)], { lastPlayed: inTurn }));
    expect(aired(hour)).toEqual(["s3", "s0", "bulletin"]);
    expect(offsets(hour)).toEqual([0, 2, null, 5]);
    expect(fittedAt(hour)).toEqual([true, false, false, false]);
  });

  test("a few seconds lost at the end of a song are not worth leaving the rotation for", () => {
    const eightSeconds = 8 / 60;
    const clock = clockOf(slot(), slot(), bulletin(3, fixedAt(6)));
    const [hour] = generate(inputOf(songsOf({ 1: 3 + eightSeconds }), [hourAt(0, clock)], { lastPlayed: inTurn }));
    expect(aired(hour)).toEqual(["s0", "s1", "bulletin"]);
    expect(fittedAt(hour)).toEqual([false, false, false]);
  });

  test("a song further down the rotation than its first tenth is not taken for its length", () => {
    const clock = clockOf(slot(), slot(), bulletin(3, fixedAt(7)));
    // The only song of four minutes is the seventh in line: a minute stays open before the news instead.
    const [hour] = generate(inputOf(songsOf({ 6: 4 }), [hourAt(0, clock)], { lastPlayed: inTurn }));
    expect(aired(hour)).toEqual(["s0", "s1", "bulletin"]);
    expect(fittedAt(hour)).toEqual([false, false, false]);
    expect(hour?.warnings[0]).toEqual({ kind: "short", before: 2, shortMs: MINUTE });
  });

  test("what follows a pick before the start keeps its time: a break is not pushed out of the hour", () => {
    const clock = clockOf(slot(), slot(), adBreak(1), bulletin(3, fixedAt(8)));
    const [hour] = generate(
      inputOf(songsOf({ 2: 4, 3: 4, ...SOME_OF_FOUR }), [hourAt(0, clock)], { lastPlayed: inTurn }),
    );
    // Four and three minutes of music, the break from seven to eight, the news on time.
    expect(aired(hour)).toEqual(["s2", "s0", "break", "bulletin"]);
    expect(offsets(hour)).toEqual([0, 4, 7, 8]);
    expect(hour?.warnings).toEqual([{ kind: "short", before: "hour_end", shortMs: 49 * MINUTE }]);
  });

  test("a soft start is kept on time the same way", () => {
    const clock = clockOf(slot(), slot(), bulletin(3, softAt(7)));
    const [hour] = generate(inputOf(songsOf({ 2: 4, ...SOME_OF_FOUR }), [hourAt(0, clock)], { lastPlayed: inTurn }));
    expect(aired(hour)).toEqual(["s0", "s2", "bulletin"]);
    expect(offsets(hour)).toEqual([0, 3, 7]);
    // Without the fit the news would have started a minute early.
    expect(hour?.warnings.some((warning) => warning.kind === "early")).toBe(false);
  });

  test("the end of an hour that ends with a cut is a start like any other; one that runs over is left alone", () => {
    const long = Array.from({ length: 12 }, (_, index) =>
      song(`long${index}`, { durationMs: (index === 2 ? 25 : 20) * MINUTE }),
    );
    const rested = new Map(long.map((item, index) => [item.id, MONDAY - (100 - index) * HOUR_MS]));
    const clock = clockOf(slot(), slot(), slot());
    const [cut] = generate(inputOf(long, [hourAt(0, clock)], { lastPlayed: rested }));
    expect(aired(cut)).toEqual(["long0", "long1", "long3"]);
    expect(fittedAt(cut)).toEqual([false, false, true]);
    const [over] = generate(inputOf(long, [hourAt(0, clock, { endsWith: "overrun" })], { lastPlayed: rested }));
    expect(aired(over)).toEqual(["long0", "long1", "long2"]);
    expect(over?.carryOutMs).toBe(5 * MINUTE);
    expect(fittedAt(over)).toEqual([false, false, false]);
  });

  test("songs of one length are picked as the rotation has them, wherever the next start is", () => {
    const clock = clockOf(slot(), slot(), slot(), bulletin(3, fixedAt(7)), slot());
    const [hour] = generate(inputOf(songsOf(), [hourAt(0, clock)], { lastPlayed: inTurn }));
    expect(aired(hour)).toEqual(["s0", "s1", "s2", "bulletin", "s3"]);
    expect(fittedAt(hour).some(Boolean)).toBe(false);
  });

  test("what a length costs: what goes past the start, or what a later pick will lose", () => {
    const short = 3 * MINUTE;
    const long = 4.5 * MINUTE;
    const cost = (minutes: number, leftMinutes: number, last = false): number =>
      fitCost(minutes * MINUTE, { targetMs: leftMinutes * MINUTE, last }, short, long) / MINUTE;
    // It reaches the start: what goes past it is cut.
    expect(cost(4, 3.5)).toBe(0.5);
    expect(cost(4, 4)).toBe(0);
    // It leaves room for one more song, or for two.
    expect(cost(3, 7)).toBe(0);
    expect(cost(3, 9)).toBe(0);
    // It leaves a minute: the next song, three minutes at least, loses two.
    expect(cost(3, 4)).toBe(2);
    // It leaves five: too long for one song, a minute too short for two.
    expect(cost(3, 8)).toBe(1);
    // Nothing follows: what is left stays open.
    expect(cost(3, 4, true)).toBe(1);
  });
});

const twenty = (start = follow) => ({ start, durationMs: 20 * MINUTE });

/** Four items of twenty minutes with a break fixed at half past. */
const aroundBreak = (breakMs: number) => [
  twenty(),
  twenty(),
  { start: fixedAt(30), durationMs: breakMs },
  twenty(),
  twenty(),
];

const inMinutes = (at: (number | null)[]) => at.map((offset) => (offset === null ? null : offset / MINUTE));

describe("laying out an hour again", () => {
  test("entries follow each other and the surplus stands in reserve", () => {
    const { offsets: at, carryOutMs } = retime([twenty(), twenty(), twenty(), twenty()], 0, "cut");
    expect(at.map((offset) => (offset === null ? null : offset / MINUTE))).toEqual([0, 20, 40, null]);
    expect(carryOutMs).toBe(0);
  });

  test("a longer item pushes the last entry into reserve; an overrun is handed on", () => {
    const entries = [{ start: follow, durationMs: 45 * MINUTE }, twenty(), twenty()];
    const { offsets: at, carryOutMs } = retime(entries, 0, "overrun");
    expect(at.map((offset) => (offset === null ? null : offset / MINUTE))).toEqual([0, 45, null]);
    expect(carryOutMs).toBe(5 * MINUTE);
  });

  test("fixed and soft entries keep their places", () => {
    const entries = [twenty(), twenty(), twenty(), twenty(fixedAt(30)), twenty(softAt(45)), twenty()];
    const { offsets: at } = retime(entries, 5 * MINUTE, "cut");
    expect(at.map((offset) => (offset === null ? null : offset / MINUTE))).toEqual([5, 25, null, 30, 50, null]);
  });

  test("a break takes its place when it gets its spots, and stands aside when it has none", () => {
    expect(inMinutes(retime(aroundBreak(2 * MINUTE), 0, "cut").offsets)).toEqual([0, 20, 30, 32, 52]);
    expect(inMinutes(retime(aroundBreak(0), 0, "cut").offsets)).toEqual([0, 20, null, 40, null]);
  });

  test("it gives a generated hour the times it was generated with", () => {
    const items = Array.from({ length: 30 }, (_, index) =>
      song(`s${index}`, { durationMs: (2 + (index % 5)) * MINUTE }),
    );
    const clock = clockOf(
      fixedItem("s0", fixedAt(0)),
      bulletin(3),
      ...Array.from({ length: 6 }, () => slot()),
      adBreak(2, softAt(20)),
      ...Array.from({ length: 5 }, () => slot()),
      bulletin(2, fixedAt(40)),
      ...Array.from({ length: 3 }, () => slot()),
      adBreak(0, fixedAt(50)),
      ...Array.from({ length: 9 }, () => slot()),
    );
    for (const endsWith of ["cut", "overrun"] as const) {
      const [hour] = generate(inputOf(items, [hourAt(0, clock, { endsWith })], { carryInMs: 90_000 }));
      const again = retime(hour?.entries ?? [], 90_000, endsWith);
      expect(again.offsets).toEqual((hour?.entries ?? []).map((entry) => entry.offsetMs));
      expect(again.carryOutMs).toBe(hour?.carryOutMs ?? -1);
    }
  });
});
