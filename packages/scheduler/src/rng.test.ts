import { expect, test } from "bun:test";
import { createRng } from "./rng.ts";

test("same seed gives the same sequence", () => {
  const a = createRng(1981);
  const b = createRng(1981);
  const seqA = Array.from({ length: 100 }, a);
  const seqB = Array.from({ length: 100 }, b);
  expect(seqA).toEqual(seqB);
});

test("values stay in [0, 1)", () => {
  const r = createRng(7);
  for (let i = 0; i < 10_000; i++) {
    const v = r();
    expect(v >= 0 && v < 1).toBe(true);
  }
});
