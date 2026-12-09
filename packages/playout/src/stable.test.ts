import { describe, expect, test } from "bun:test";
import { stableJson } from "./stable.ts";

describe("one spelling for a value", () => {
  test("keys in order, at every depth, without spaces", () => {
    expect(stableJson({ b: 1, a: { d: [3, { z: null, y: "é" }], c: true } })).toBe(
      '{"a":{"c":true,"d":[3,{"y":"é","z":null}]},"b":1}',
    );
  });

  test("the same for the same value, however it was written", () => {
    const one = { kind: "clip", id: "e1", clip: { gainDb: -1.5, itemId: "a" } };
    const other = { clip: { itemId: "a", gainDb: -1.5 }, id: "e1", kind: "clip" };
    expect(stableJson(one)).toBe(stableJson(other));
    expect(stableJson(one)).not.toBe(stableJson({ ...one, id: "e2" }));
  });

  test("reads back as the value", () => {
    const value = { list: [1, 2.5, "x", null, false], nested: { empty: {}, none: [] } };
    expect(JSON.parse(stableJson(value))).toEqual(value);
  });

  test("a key without a value is left out, as JSON does; a bare one is refused", () => {
    expect(stableJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(() => stableJson(undefined)).toThrow(TypeError);
  });
});
