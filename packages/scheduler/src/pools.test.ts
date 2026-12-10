import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import type { Library } from "./model.ts";
import { poolKey, poolSizes } from "./pools.ts";
import { MINUTE, song } from "./testing.ts";

const CATEGORIES: Library["categories"] = [
  { id: "music", parentId: null },
  { id: "hits", parentId: "music" },
  { id: "gold", parentId: "music" },
  { id: "eighties", parentId: "gold" },
  { id: "jingles", parentId: null },
];

const library = (items: Library["items"]): Library => ({ items, categories: CATEGORIES });

describe("the pool of a slot", () => {
  test("the same categories have the same pool, in any order", () => {
    expect(poolKey(["hits", "gold"])).toBe(poolKey(["gold", "hits"]));
    expect(poolKey(["hits"])).not.toBe(poolKey(["hits", "gold"]));
  });

  test("it holds the items of its categories and of every category below them", () => {
    const sizes = poolSizes(
      library([
        song("a", { categoryIds: ["hits"], durationMs: 3 * MINUTE }),
        song("b", { categoryIds: ["gold"], durationMs: 4 * MINUTE }),
        song("c", { categoryIds: ["eighties"], durationMs: 5 * MINUTE }),
        song("d", { kind: "jingle", categoryIds: ["jingles"], durationMs: 10_000 }),
      ]),
      [["music"], ["gold"], ["hits"], ["jingles"]],
    );
    expect(sizes.get(poolKey(["music"]))).toEqual({ items: 3, typicalMs: 4 * MINUTE, kind: "song" });
    expect(sizes.get(poolKey(["gold"]))).toEqual({ items: 2, typicalMs: 4 * MINUTE, kind: "song" });
    expect(sizes.get(poolKey(["hits"]))).toEqual({ items: 1, typicalMs: 3 * MINUTE, kind: "song" });
    expect(sizes.get(poolKey(["jingles"]))).toEqual({ items: 1, typicalMs: 10_000, kind: "jingle" });
  });

  test("an item in two of the slot's categories counts once", () => {
    const sizes = poolSizes(
      library([song("a", { categoryIds: ["hits", "gold"] }), song("b", { categoryIds: ["gold"] })]),
      [
        ["hits", "gold"],
        ["gold", "music"],
      ],
    );
    expect(sizes.get(poolKey(["hits", "gold"]))?.items).toBe(2);
    expect(sizes.get(poolKey(["music", "gold"]))?.items).toBe(2);
  });

  test("the usual length is the one in the middle, not pulled along by one long item", () => {
    const sizes = poolSizes(
      library([
        song("a", { categoryIds: ["hits"], durationMs: 3 * MINUTE }),
        song("b", { categoryIds: ["hits"], durationMs: 3 * MINUTE + 20_000 }),
        song("c", { categoryIds: ["hits"], durationMs: 3 * MINUTE + 40_000 }),
        song("d", { categoryIds: ["hits"], durationMs: 4 * MINUTE }),
        song("e", { categoryIds: ["hits"], durationMs: 58 * MINUTE }),
      ]),
      [["hits"]],
    );
    expect(sizes.get(poolKey(["hits"]))).toEqual({ items: 5, typicalMs: 3 * MINUTE + 40_000, kind: "song" });
  });

  test("a pool is called after what most of it is", () => {
    const sizes = poolSizes(
      library([
        song("a", { kind: "jingle", categoryIds: ["jingles"] }),
        song("b", { kind: "jingle", categoryIds: ["jingles"] }),
        song("c", { kind: "promo", categoryIds: ["jingles"] }),
        song("d", { kind: "song", categoryIds: ["hits"] }),
        song("e", { kind: "jingle", categoryIds: ["hits"] }),
      ]),
      [["jingles"], ["hits"]],
    );
    expect(sizes.get(poolKey(["jingles"]))?.kind).toBe("jingle");
    // As many of the one as of the other: music first.
    expect(sizes.get(poolKey(["hits"]))?.kind).toBe("song");
  });

  test("a pool with nothing in it, and a category nobody knows", () => {
    const sizes = poolSizes(library([song("a", { categoryIds: ["hits"] })]), [["gold"], ["gone"]]);
    expect(sizes.get(poolKey(["gold"]))).toEqual({ items: 0, typicalMs: null, kind: null });
    expect(sizes.get(poolKey(["gone"]))).toEqual({ items: 0, typicalMs: null, kind: null });
  });

  test("categories that lie below each other in a circle do not hang it", () => {
    const sizes = poolSizes(
      {
        items: [song("a", { categoryIds: ["one"] }), song("b", { categoryIds: ["two"] })],
        categories: [
          { id: "one", parentId: "two" },
          { id: "two", parentId: "one" },
        ],
      },
      [["one"]],
    );
    expect(sizes.get(poolKey(["one"]))?.items).toBe(2);
  });

  test("whatever the library: a pool is never larger than the library, and its usual length is one of its items'", () => {
    const ids = ["music", "hits", "gold", "eighties", "jingles"];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            categoryIds: fc.uniqueArray(fc.constantFrom(...ids), { maxLength: 3 }),
            durationMs: fc.integer({ min: 1000, max: 10 * MINUTE }),
          }),
          { maxLength: 40 },
        ),
        fc.uniqueArray(fc.constantFrom(...ids), { minLength: 1, maxLength: 3 }),
        (made, asked) => {
          const items = made.map((one, index) => song(`s${index}`, one));
          const size = poolSizes(library(items), [asked]).get(poolKey(asked));
          expect(size).toBeDefined();
          if (size === undefined) return;
          expect(size.items).toBeLessThanOrEqual(items.length);
          expect(size.typicalMs === null).toBe(size.items === 0);
          expect(size.kind === null).toBe(size.items === 0);
          if (size.typicalMs !== null) {
            expect(items.map((item) => item.durationMs)).toContain(size.typicalMs);
          }
          // A parent's pool holds at least what a child's does.
          const whole = poolSizes(library(items), [[...asked, "music"]]).get(poolKey([...asked, "music"]));
          expect(whole?.items ?? 0).toBeGreaterThanOrEqual(size.items);
        },
      ),
    );
  });
});
