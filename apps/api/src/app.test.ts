import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "./app.ts";

const fixture = readFileSync(join(import.meta.dir, "../../../packages/contract/fixtures/OutboxBatch.json"), "utf8");

describe("api", () => {
  const app = createApp();

  test("GET /health", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("POST /box/v1/outbox acknowledges the highest sequence", async () => {
    const res = await app.request("/box/v1/outbox", { method: "POST", body: fixture });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ highestSeq: 1003 });
  });

  test("POST /box/v1/outbox rejects a batch that breaks the contract", async () => {
    const res = await app.request("/box/v1/outbox", { method: "POST", body: JSON.stringify({ boxId: "nope" }) });
    expect(res.status).toBe(400);
  });
});
