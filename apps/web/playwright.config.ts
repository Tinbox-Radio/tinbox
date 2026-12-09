import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env["TINBOX_E2E_PORT"] ?? "4173");
const base = `http://127.0.0.1:${port}`;

/**
 * The browser tests: Chromium on the built web app, with the real API behind it (`e2e/serve.ts`).
 * Build the app first; `bun run e2e` at the root does both.
 */
export default defineConfig({
  testDir: "./e2e",
  // Not `.test.ts` or `.spec.ts`: `bun test` would take those for its own.
  testMatch: /.*\.e2e\.ts$/,
  // One server and one organisation for all of them, so they run one after the other.
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env["CI"] !== undefined,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./e2e/results",
  use: { baseURL: base, trace: "off", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: "bun e2e/serve.ts",
    url: `${base}/__test/scene`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { TINBOX_E2E_PORT: String(port) },
  },
});
