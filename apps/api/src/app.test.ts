import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTestApp, type TestApp } from "./testing.ts";

const fixture = readFileSync(join(import.meta.dir, "../../../packages/contract/fixtures/OutboxBatch.json"), "utf8");

describe("api", () => {
  let api: TestApp;

  beforeAll(async () => {
    api = await createTestApp();
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("GET /health", async () => {
    const res = await api.app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("an unknown path answers 404 in the common error shape", async () => {
    const reply = await api.call("GET", "/api/nope");
    expect(reply).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
  });

  test("a form posted from another site is refused before it reaches a handler", async () => {
    const res = await api.app.request("/api/invitations/some-token/accept", {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" },
      body: "name=x",
    });
    expect(res.status).toBe(403);
  });

  test("a body that is not JSON is refused", async () => {
    const res = await api.app.request("/api/invitations/some-token/accept", {
      method: "POST",
      headers: { origin: "https://app.tinbox.test", "content-type": "text/plain" },
      body: "name=x",
    });
    expect(res.status).toBe(400);
  });

  test("replies carry the standard security headers", async () => {
    const res = await api.app.request("/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  });

  test("POST /box/v1/outbox acknowledges the highest sequence", async () => {
    const res = await api.app.request("/box/v1/outbox", { method: "POST", body: fixture });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ highestSeq: 1003 });
  });

  test("POST /box/v1/outbox rejects a batch that breaks the contract", async () => {
    const res = await api.app.request("/box/v1/outbox", { method: "POST", body: JSON.stringify({ boxId: "nope" }) });
    expect(res.status).toBe(400);
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
