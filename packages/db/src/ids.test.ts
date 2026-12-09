import { describe, expect, test } from "bun:test";
import { ID_PREFIXES, isId, newId, type IdSource } from "./ids.ts";

const fixed = (ms: number, fill: number): IdSource => ({
  now: () => ms,
  random: (bytes) => bytes.fill(fill),
});

describe("ids", () => {
  test("an id is its prefix, an underscore and 26 lower-case base-32 characters", () => {
    const id = newId("station");
    expect(id).toMatch(/^stn_[0-9a-z]{26}$/);
    expect(isId("station", id)).toBe(true);
    expect(isId("org", id)).toBe(false);
  });

  test("the same time and random bytes give the same id", () => {
    expect(newId("org", fixed(1_796_800_000_000, 0))).toBe("org_01m9ct0c000000000000000000");
    expect(newId("org", fixed(1_796_800_000_000, 255))).toBe("org_01m9ct0c00zzzzzzzzzzzzzzzz");
  });

  test("ids sort by creation time", () => {
    const earlier = newId("box", fixed(1_000, 255));
    const later = newId("box", fixed(1_001, 0));
    expect(earlier < later).toBe(true);
  });

  test("box ids match the box contract's pattern", () => {
    expect(newId("box")).toMatch(/^box_[0-9a-z]{20,32}$/);
  });

  test("every prefix is unique", () => {
    const prefixes = Object.values(ID_PREFIXES);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  test("a time outside 48 bits is refused", () => {
    expect(() => newId("org", fixed(-1, 0))).toThrow(RangeError);
    expect(() => newId("org", fixed(2 ** 48, 0))).toThrow(RangeError);
  });

  test("letters the alphabet leaves out (i, l, o, u) are not an id", () => {
    expect(isId("org", "org_01m9ct0c00000000000000000i")).toBe(false);
    expect(isId("org", "org_01m9ct0c0000000000000000")).toBe(false);
  });
});
