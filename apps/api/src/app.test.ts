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

  test("a refusal is in Dutch for who asks for Dutch, in English otherwise", async () => {
    const asked = (language: string) =>
      api.app.request("/api/me/language", {
        method: "PUT",
        headers: { "accept-language": language, "content-type": "application/json" },
        body: "{}",
      });
    const dutch = await asked("nl-BE, nl;q=0.9, en;q=0.5");
    expect(dutch.status).toBe(401);
    expect(await dutch.json()).toEqual({ error: { code: "unauthenticated", message: "Meld je eerst aan." } });
    const english = await asked("fr, en;q=0.8");
    expect(await english.json()).toEqual({ error: { code: "unauthenticated", message: "Sign in first." } });
    const unknown = await api.app.request("/api/nope", { headers: { "accept-language": "nl" } });
    expect(await unknown.json()).toEqual({ error: { code: "not_found", message: "Niet gevonden." } });
  });

  test("replies carry the standard security headers", async () => {
    const res = await api.app.request("/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    // No page of Tinbox is shown inside another page, not even one of its own.
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  test("what a box asks for needs a box's token; a stranger learns nothing more", async () => {
    for (const [method, path] of [
      ["GET", "/manifest"],
      ["GET", "/days/2027-01-11"],
      ["GET", `/files/${"0".repeat(64)}`],
      ["POST", "/outbox"],
    ] as const) {
      const bare = await api.box(method, path, method === "POST" ? { body: JSON.parse(fixture) } : {});
      expect(bare.status).toBe(401);
      const wrong = await api.box(method, path, { token: "t1.e30.AAAA" });
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).toEqual(await bare.json());
    }
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
