import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env["TINBOX_E2E_PORT"] ?? "4174");
const base = `http://127.0.0.1:${port}`;

/**
 * Takes the website's pictures of the app (`media.e2e.ts`) in Chromium, against the built web
 * app and the real API of the browser tests (`apps/web/e2e/serve.ts`). `bun run media` builds
 * the web app first and writes `public/media/media.json` after.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /media\.e2e\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5 * 60_000,
  reporter: [["list"]],
  outputDir: "./results",
  use: { baseURL: base, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "bun ../../web/e2e/serve.ts",
    url: `${base}/__test/scene`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { TINBOX_E2E_PORT: String(port) },
  },
});
