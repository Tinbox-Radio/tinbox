/**
 * Takes every picture and clip of the app that the website shows (`MEDIA` of src/media.ts),
 * from the real app against the real API, with the same small organisation the browser tests
 * use (apps/web/e2e/serve.ts: Radio horizon, its stations Radio Dune and Radio Polder, made-up
 * songs). Each is taken in every language the website needs (`APP_LANGS`) and in light and
 * dark, into `public/media/<lang>/<name>-<theme>.png` (and `.webm` for a clip).
 *
 * Run it with `bun run --filter @tinbox/www media` after a screen changes. The order matters:
 * the steps of the story (`/__test/...`) move the API's clock and give the station more, as in
 * the browser tests, so a screen is taken once the story has what it shows.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { APP_LANGS, type AppLang } from "../src/locales/index.ts";
import { clipPath, picturePath, THEMES, type MediaName, type Theme } from "../src/media.ts";
import { filmClip } from "./film.ts";

// Playwright runs this file in Node, not Bun.
const PUBLIC = fileURLToPath(new URL("../public", import.meta.url));
/** The window the pictures are taken in, as wide as the browser tests' pictures. */
const VIEWPORT = { width: 1440, height: 900 };
/** The schedule's hour needs more room beside the sidebar for its titles and buttons. */
const WIDE = { width: 1680, height: 1050 };

const Scene = z.object({
  org: z.object({ slug: z.string() }),
  password: z.string(),
  owner: z.string(),
});
const Told = z.object({ now: z.iso.datetime() });

let scene: z.infer<typeof Scene>;
let origin = "";
/** The owner's session, signed in once. */
let signedIn: Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser, baseURL }) => {
  origin = baseURL ?? "";
  const context = await browser.newContext();
  const page = await context.newPage();
  scene = Scene.parse(await (await page.request.get("/__test/scene")).json());
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(scene.owner);
  await page.getByLabel("Password").fill(scene.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${scene.org.slug}`));
  signedIn = await context.storageState();
  await context.close();
});

/** A step of the story (`serve.ts`); answers the API's clock after it. */
async function happens(browser: Browser, what: string): Promise<Date> {
  const context = await browser.newContext({ baseURL: origin });
  const reply = await context.request.post(`/__test/${what}`);
  expect(reply.ok(), what).toBe(true);
  const now = new Date(Told.parse(await reply.json()).now);
  await context.close();
  return now;
}

async function apiNow(page: Page): Promise<Date> {
  return new Date(Told.parse(await (await page.request.get("/__test/now")).json()).now);
}

const station = (screen: string) => `/o/${scene.org.slug}/s/dune/${screen}`;

/**
 * A page signed in as the owner, who reads Tinbox in `lang`, in `theme`, with the browser's
 * clock where the API's is and running on from there.
 */
async function open(
  browser: Browser,
  lang: AppLang,
  theme: Theme,
  viewport = VIEWPORT,
): Promise<{ page: Page; done: () => Promise<void> }> {
  const context = await browser.newContext({
    baseURL: origin,
    storageState: signedIn,
    viewport,
    deviceScaleFactor: 2,
    colorScheme: theme,
    locale: lang === "nl" ? "nl-BE" : "en-GB",
  });
  const page = await context.newPage();
  const said = await page.request.put("/api/me/language", { data: { language: lang }, headers: { origin } });
  expect(said.ok()).toBe(true);
  await page.clock.install({ time: await apiNow(page) });
  return { page, done: () => context.close() };
}

/** The page is there: its one heading shows and nothing is still being asked. */
async function settled(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Fonts and the waveforms' drawing.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(400);
}

async function picture(page: Page, lang: AppLang, name: MediaName, theme: Theme): Promise<void> {
  const path = join(PUBLIC, picturePath(lang, name, theme));
  await page.screenshot({ path });
}

/** A screen taken as a picture in every language and look. */
async function shot(browser: Browser, name: MediaName, go: (page: Page) => Promise<void>): Promise<void> {
  for (const lang of APP_LANGS) {
    for (const theme of THEMES) {
      const { page, done } = await open(browser, lang, theme);
      await go(page);
      await settled(page);
      await picture(page, lang, name, theme);
      await done();
    }
  }
}

/**
 * A screen filmed in every language and look: `go` brings it on screen, `act` is what is
 * filmed, and its first frame is the clip's picture.
 */
async function clip(
  browser: Browser,
  name: MediaName,
  go: (page: Page) => Promise<void>,
  act: (page: Page) => Promise<void>,
  viewport = VIEWPORT,
): Promise<void> {
  for (const lang of APP_LANGS) {
    for (const theme of THEMES) {
      const { page, done } = await open(browser, lang, theme, viewport);
      await go(page);
      await settled(page);
      await picture(page, lang, name, theme);
      await filmClip(page, join(PUBLIC, clipPath(lang, name, theme)), () => act(page));
      await done();
    }
  }
}

/** Real time on the API's clock too, second by second, while a screen that counts down is filmed. */
async function timePasses(page: Page, seconds: number): Promise<void> {
  for (let n = 0; n < seconds; n += 1) {
    await page.waitForTimeout(1000);
    expect((await page.request.post("/__test/advance?ms=1000")).ok()).toBe(true);
  }
}

test.beforeAll(async () => {
  for (const lang of APP_LANGS) await mkdir(join(PUBLIC, "media", lang), { recursive: true });
});

test("on air and the wall, while a song plays", async ({ browser }) => {
  // The box plays the hour that starts next, up to 23:07 into it: a song with an intro.
  await happens(browser, `on-air?at=${23 * 60 + 7}`);
  // Then the station gets a stream and a UPS, the box tells how it is and the watch looks:
  // the wall and the devices show a station that is heard and well, as it is just now.
  await happens(browser, "studio");
  await shot(browser, "box", async (page) => {
    await page.goto(station("devices"));
  });
  await clip(
    browser,
    "onAir",
    async (page) => {
      await page.goto(station("on-air"));
    },
    (page) => timePasses(page, 6),
  );
  await clip(
    browser,
    "wall",
    async (page) => {
      await page.goto(station("wall"));
    },
    (page) => timePasses(page, 6),
  );
});

test("an hour of the log", async ({ browser }) => {
  await shot(browser, "log", async (page) => {
    await page.goto(station("log"));
  });
});

test("why the planner picked a song", async ({ browser }) => {
  await clip(
    browser,
    "schedule",
    async (page) => {
      // An hour the planner filled itself: the story arranged the hour on air by hand.
      await page.goto(station("schedule?hour=13"));
      await expect(page.getByRole("button", { name: /^(Why|Waarom) / }).first()).toBeVisible();
    },
    async (page) => {
      await page.waitForTimeout(800);
      const why = page.getByRole("button", { name: /^(Why|Waarom) / }).first();
      await why.scrollIntoViewIfNeeded();
      await why.hover();
      await page.waitForTimeout(500);
      await why.click();
      await page.waitForTimeout(1200);
      // The record opens under the song: bring it into sight, as a person would.
      await page.mouse.wheel(0, 360);
      await page.waitForTimeout(2500);
    },
    WIDE,
  );
});

test("an item of the library with its sound", async ({ browser }) => {
  await shot(browser, "library", async (page) => {
    await page.goto(station("library"));
    await page.getByRole("link", { name: "Harbour Wall" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: /Harbour Wall/ })).toBeVisible();
  });
});

test("the ad breaks of a day", async ({ browser }) => {
  await happens(browser, "ads");
  await shot(browser, "ads", async (page) => {
    await page.goto(station("ads"));
  });
});

test("the news and the weather", async ({ browser }) => {
  // A weather feed that Tinbox reads itself; it is five to the hour.
  await happens(browser, "bulletins");
  await shot(browser, "bulletins", async (page) => {
    await page.goto(station("bulletins"));
  });
});
