import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boxV1Messages } from "./box-v1.ts";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", `${name}.json`), "utf8"));

describe("golden fixtures (also parsed by box/crates/contract)", () => {
  for (const [name, schema] of Object.entries(boxV1Messages)) {
    test(`${name} fixture parses and round-trips unchanged`, () => {
      const input = fixture(name);
      const parsed: unknown = schema.parse(input);
      expect(parsed).toEqual(input);
    });
  }
});

describe("strictness", () => {
  test("unknown keys are rejected", () => {
    const bad = { ...boxV1Messages.OutboxAck.parse(fixture("OutboxAck")), extra: true };
    expect(boxV1Messages.OutboxAck.safeParse(bad).success).toBe(false);
  });

  test("an unknown outbox kind is rejected", () => {
    const batch = boxV1Messages.OutboxBatch.parse(fixture("OutboxBatch"));
    const bad = { ...batch, entries: batch.entries.map((e) => ({ ...e, kind: "mystery" })) };
    expect(boxV1Messages.OutboxBatch.safeParse(bad).success).toBe(false);
  });
});
