import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp, type TestApp } from "./testing.ts";
import { createWebPages, isPagePath, WebPagesError } from "./web-pages.ts";

const PAGE = '<!doctype html><html><head><title>Tinbox</title></head><body><div id="root"></div></body></html>';

describe("the web app behind the API's own address", () => {
  let folder: string;
  let dist: string;
  let app: TestApp;

  const get = (path: string, method = "GET"): Promise<Response> => Promise.resolve(app.app.request(path, { method }));

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "tinbox-web-pages-"));
    dist = join(folder, "dist");
    await mkdir(join(dist, "assets"), { recursive: true });
    await writeFile(join(dist, "index.html"), PAGE);
    await writeFile(join(dist, "assets", "index-5lwsf5c8.js"), "console.log('tinbox');");
    await writeFile(join(dist, "assets", "index-Bq_hLxzt.css"), "body { margin: 0 }");
    await writeFile(join(dist, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
    // What must never be handed out: a file beside the folder, and a link out of it.
    await writeFile(join(folder, "secret.txt"), "not for anyone");
    await symlink(join(folder, "secret.txt"), join(dist, "assets", "link.txt"));
    app = await createTestApp({ webDist: dist, revision: "0a1b2c3" });
  });

  afterAll(async () => {
    await app.dispose();
    await rm(folder, { recursive: true, force: true });
  });

  test("an address that is a screen answers with the app's page, asked for anew every time", async () => {
    for (const path of ["/", "/sign-in", "/o/tide/s/radio-dune/schedule?day=2026-12-14&hour=9", "/invite/abc"]) {
      // oxlint-disable-next-line no-await-in-loop
      const reply = await get(path);
      expect(reply.status).toBe(200);
      expect(reply.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(reply.headers.get("cache-control")).toBe("no-cache");
      // oxlint-disable-next-line no-await-in-loop
      expect(await reply.text()).toBe(PAGE);
    }
  });

  test("a hashed file is itself, with its kind, and a browser may keep it for good", async () => {
    const script = await get("/assets/index-5lwsf5c8.js");
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toStartWith("text/javascript");
    expect(script.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(script.headers.get("content-length")).toBe("22");
    expect(await script.text()).toBe("console.log('tinbox');");
    const style = await get("/assets/index-Bq_hLxzt.css");
    expect(style.headers.get("content-type")).toStartWith("text/css");
  });

  test("a file outside the hashed folder is asked for anew", async () => {
    const icon = await get("/favicon.svg");
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toStartWith("image/svg+xml");
    expect(icon.headers.get("cache-control")).toBe("no-cache");
  });

  test("a file that is not there is not found, and never the page in its place", async () => {
    for (const path of ["/assets/index-old.js", "/robots.txt", "/assets/", "/assets"]) {
      // oxlint-disable-next-line no-await-in-loop
      const reply = await get(path);
      if (path === "/assets" || path === "/assets/") {
        // No file's ending: a screen's address, which the app's router calls unknown.
        expect(reply.status).toBe(200);
      } else {
        expect(reply.status).toBe(404);
        // oxlint-disable-next-line no-await-in-loop
        expect(await reply.json()).toEqual({ error: { code: "not_found", message: "Not found." } });
      }
    }
  });

  test("nothing outside the folder is handed out, however the address spells it", async () => {
    const tries = [
      "/../secret.txt",
      "/assets/../../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/%2e%2e%2f%2e%2e%2fsecret.txt",
      "/..%2fsecret.txt",
      "/assets/..%5c..%5csecret.txt",
      "/assets/%00.js",
      "/%E0%A4%A.js",
    ];
    for (const path of tries) {
      // oxlint-disable-next-line no-await-in-loop
      const reply = await get(path);
      // oxlint-disable-next-line no-await-in-loop
      expect([path, reply.status, (await reply.text()).includes("not for anyone")]).toEqual([path, 404, false]);
    }
  });

  test("a link inside the folder that leads out of it is not followed", async () => {
    const reply = await get("/assets/link.txt");
    expect(reply.status).toBe(404);
    expect(await reply.text()).not.toContain("not for anyone");
  });

  test("the API's own paths stay the API's: an unknown one is its not found, never the page", async () => {
    for (const path of ["/api/nothing", "/api", "/box/v1/nothing", "/box/v9/manifest", "/health/more"]) {
      // oxlint-disable-next-line no-await-in-loop
      const reply = await get(path);
      expect([path, reply.status]).toEqual([path, 404]);
      expect(reply.headers.get("content-type")).toStartWith("application/json");
    }
    expect((await get("/health")).status).toBe(200);
    expect((await get("/api/me")).status).toBe(401);
  });

  test("the health path says which commit answers, where a build said so", async () => {
    expect(await (await get("/health")).json()).toEqual({ ok: true, revision: "0a1b2c3" });
  });

  test("only reading: a page is not posted to, and HEAD answers without a body", async () => {
    expect((await get("/sign-in", "POST")).status).toBe(404);
    expect((await get("/assets/index-5lwsf5c8.js", "DELETE")).status).toBe(404);
    const head = await get("/assets/index-5lwsf5c8.js", "HEAD");
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("22");
    expect(await head.text()).toBe("");
    const page = await get("/", "HEAD");
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("");
  });

  test("a page says what a browser may load on it, and that no other site may frame it", async () => {
    const reply = await get("/sign-in");
    const policy = reply.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain("script-src 'self' 'unsafe");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(reply.headers.get("x-frame-options")).toBe("DENY");
    expect(reply.headers.get("x-content-type-options")).toBe("nosniff");
    // The API's own answers carry the same.
    expect((await get("/api/me")).headers.get("content-security-policy")).toBe(policy);
  });

  test("without a built app in the folder nothing starts", async () => {
    const refused = await createWebPages(join(folder, "nothing-here")).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(WebPagesError);
  });

  test("nothing became a 500", () => {
    expect(app.errors).toEqual([]);
  });
});

describe("an API without the web app", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.dispose();
  });

  test("every address outside its own is not found", async () => {
    for (const path of ["/", "/sign-in", "/assets/index.js"]) {
      // oxlint-disable-next-line no-await-in-loop
      const reply = await app.app.request(path);
      expect(reply.status).toBe(404);
    }
    expect(await (await app.app.request("/health")).json()).toEqual({ ok: true });
    expect(app.errors).toEqual([]);
  });
});

describe("whose an address is", () => {
  test("the API's first parts are its own, everything else the web app's", () => {
    for (const path of ["/api", "/api/me", "/api/orgs/x", "/box/v1/manifest", "/box", "/health"]) {
      expect([path, isPagePath(path)]).toEqual([path, false]);
    }
    for (const path of ["/", "/sign-in", "/o/tide", "/apiary", "/boxes", "/healthy", "/assets/a.js"]) {
      expect([path, isPagePath(path)]).toEqual([path, true]);
    }
  });
});
