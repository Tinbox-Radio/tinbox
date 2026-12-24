/**
 * The first screens in a real browser, against the real API: signing in and out, an invitation,
 * a forgotten password, the stations overview, a station's alerts and devices, its schedule,
 * the library, what it has on air (also as a wall screen), its ad breaks and campaigns, its
 * settings and the organisation's people, its bulletins, its ads' reports, the station switcher
 * and the look. One organisation is shared by all tests (`serve.ts`), so they run in this order.
 *
 * Every screen is also kept as a picture, in light and in dark, under `e2e/shots/`.
 */
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { z } from "zod";

/** What `serve.ts` says about the organisation it made. */
const Scene = z.object({
  org: z.object({ slug: z.string(), name: z.string() }),
  password: z.string(),
  owner: z.string(),
  viewer: z.string(),
  stations: z.array(z.object({ slug: z.string(), name: z.string() })),
});
type Scene = z.infer<typeof Scene>;

const Mail = z.object({ subject: z.string(), text: z.string() });

let scene: Scene;
/** The viewer's password: a test below has them choose another. */
let viewerPassword = "";
/** What broke inside a page: an exception nobody caught. A refusal by the API is not one. */
let broken: string[] = [];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const reply = await request.get("/__test/scene");
  expect(reply.ok()).toBe(true);
  scene = Scene.parse(await reply.json());
  viewerPassword = scene.password;
});

const Told = z.object({ now: z.iso.datetime() });

/**
 * The browser's clock stands at this moment of the API's. The API's clock is the tests' own: it
 * starts in the morning at Radio Dune and moves only when a test says so, so the real clock of
 * the browser would be hours away from it, and on another day around midnight.
 */
async function clockStandsAt(page: Page, reply: { ok(): boolean; json(): Promise<unknown> }): Promise<Date> {
  expect(reply.ok()).toBe(true);
  const now = new Date(Told.parse(await reply.json()).now);
  await page.clock.setFixedTime(now);
  return now;
}

/** Something a person cannot do happens (`serve.ts`), and the browser's clock goes where the API's went. */
const happens = async (page: Page, what: string): Promise<Date> =>
  clockStandsAt(page, await page.request.post(`/__test/${what}`));

/**
 * What breaks on a page: an error of the app's own, and anything the browser refused to load
 * or run because the API's policy for its pages forbids it (`serve.ts` hands the app out as the
 * deployed API does), which a browser only writes to its console.
 */
function watchForBreaks(page: Page): void {
  page.on("pageerror", (error) => broken.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("Content Security Policy")) broken.push(message.text());
  });
}

test.beforeEach(async ({ page }) => {
  broken = [];
  watchForBreaks(page);
  await clockStandsAt(page, await page.request.get("/__test/now"));
});

test.afterEach(() => {
  expect(broken).toEqual([]);
});

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/shots/${name}.png`, fullPage: true });

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
/** A field by its whole label: "Name" is not "Name to sign in with". */
const field = (within: Locator, label: string) => within.getByLabel(label, { exact: true });

/** What is wrong at the station now, one item each. */
const openAlerts = (page: Page) => page.getByRole("list", { name: "Open alerts" }).getByRole("listitem");

/** The two pages of a station's alerts: what is open, and what is over. */
const whichAlerts = (page: Page) => page.getByRole("navigation", { name: "Which alerts" });

async function mailTo(page: Page, to: string): Promise<string> {
  const reply = await page.request.get(`/__test/mail?to=${encodeURIComponent(to)}`);
  expect(reply.ok()).toBe(true);
  return Mail.parse(await reply.json()).text;
}

const linkIn = (text: string): string => {
  const link = /https?:\/\/\S+/.exec(text)?.[0];
  if (link === undefined) throw new Error("the mail has no link");
  return link;
};

test("nobody signed in is sent to sign in, and a wrong password says so without saying which part was wrong", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in\?next=%2F$/);
  await expect(heading(page, "Sign in")).toBeVisible();
  await shot(page, "sign-in-light");

  await signIn(page, scene.owner, "not the password");
  await expect(page.getByRole("alert")).toHaveText("That address and password do not go together.");
  await signIn(page, "nobody@horizon.test", scene.password);
  await expect(page.getByRole("alert")).toHaveText("That address and password do not go together.");
  await expect(page).toHaveURL(/\/sign-in/);
});

test("signing in leads on to where one was going", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/alerts`);
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await signIn(page, scene.owner, scene.password);
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/alerts`);
  await expect(heading(page, "Alerts")).toBeVisible();
  await expect(page.getByText("Nothing is wrong at Radio Polder.")).toBeVisible();
});

test("an address of another site in the way back is not followed", async ({ page }) => {
  await page.goto("/sign-in?next=https%3A%2F%2Fexample.com%2F");
  await signIn(page, scene.owner, scene.password);
  await expect(page).toHaveURL(`/o/${scene.org.slug}`);

  // Signed in already: the sign-in screen has nothing to offer and leads on as well.
  await page.goto("/sign-in?next=%2F%2Fexample.com");
  await expect(page).toHaveURL(`/o/${scene.org.slug}`);
});

test("the stations of an organisation on one screen, each with how it stands", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Stations")).toBeVisible();

  const dune = page.getByRole("row", { name: /Radio Dune/ });
  const polder = page.getByRole("row", { name: /Radio Polder/ });
  await expect(dune.getByText("OK", { exact: true })).toBeVisible();
  await expect(polder.getByText("OK", { exact: true })).toBeVisible();
  await expect(dune.getByText("None")).toBeVisible();
  await expect(page.getByRole("button", { name: /choose a station/ })).toContainText("2 stations");
  await shot(page, "stations-light");
});

test("a box falls silent: the overview shows it without being asked, and the station's alerts say what it means", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await signIn(page, scene.owner, scene.password);
  const dune = page.getByRole("row", { name: /Radio Dune/ });
  await expect(dune.getByText("OK", { exact: true })).toBeVisible();

  await happens(page, "silent");
  // No reload: the screen asks again by itself every ten seconds.
  await expect(dune.getByText("Error", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(dune).toContainText('Tinbox does not hear from the box on air "Studio rack"');
  await expect(page.getByRole("row", { name: /Radio Polder/ }).getByText("OK", { exact: true })).toBeVisible();
  await shot(page, "stations-error-light");

  // What is wrong is itself the way to the station's alerts.
  await dune.getByRole("link", { name: /Tinbox does not hear from the box on air/ }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts`);
  await expect(heading(page, "Alerts")).toBeVisible();
  await expect(page.getByText("1 thing is wrong at Radio Dune.")).toBeVisible();
  const alert = openAlerts(page);
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText('Tinbox does not hear from the box on air "Studio rack"');
  await expect(alert).toContainText("this does not say the station is off the air");
  await shot(page, "alerts-light");
});

test("the station switcher changes the station and keeps the screen", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Alerts")).toBeVisible();

  await page.getByRole("button", { name: "Radio Dune: choose another station" }).click();
  await expect(page.getByRole("menuitem", { name: "Radio Dune" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("menuitem", { name: "Radio Polder" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/alerts`);
  await expect(page.getByText("No open alerts")).toBeVisible();

  await page.getByRole("button", { name: "Radio Polder: choose another station" }).click();
  await page.getByRole("menuitem", { name: "All stations" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}`);
  await expect(heading(page, "Stations")).toBeVisible();

  // A station's bare address opens its first screen, and so does its name on the overview.
  await page.goto(`/o/${scene.org.slug}/s/dune`);
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/on-air`);
  await expect(heading(page, "On air")).toBeVisible();
  await page.goto(`/o/${scene.org.slug}`);
  await page
    .getByRole("row", { name: /Radio Polder/ })
    .getByRole("link", { name: "Radio Polder" })
    .click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/on-air`);
});

test("the look: dark, kept after a reload, and back to the device's own", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Alerts")).toBeVisible();
  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-theme");

  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(openAlerts(page)).toHaveCount(1);
  await shot(page, "alerts-dark");

  await page.goto(`/o/${scene.org.slug}`);
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("row", { name: /Radio Dune/ }).getByText("Error", { exact: true })).toBeVisible();
  await shot(page, "stations-error-dark");

  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitemradio", { name: "As the device" }).click();
  await expect(html).not.toHaveAttribute("data-theme");
});

test("signing out closes the way back", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Stations")).toBeVisible();

  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(heading(page, "Sign in")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto(`/o/${scene.org.slug}`);
  await expect(page).toHaveURL(/\/sign-in\?next=/);
});

test("a session that ends while a screen is open asks to sign in, and leads back", async ({ page, context }) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Alerts")).toBeVisible();

  // What the end of a session looks like from here: the browser no longer holds it.
  await context.clearCookies();
  // The screen asks how the station stands every ten seconds; the next answer is a refusal.
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fo%2Fhorizon%2Fs%2Fpolder%2Falerts$/, { timeout: 20_000 });
  await expect(heading(page, "Sign in")).toBeVisible();

  await signIn(page, scene.owner, scene.password);
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/alerts`);
  await expect(heading(page, "Alerts")).toBeVisible();
});

test("a viewer sees the one station they have a role at; the other does not exist for them", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, scene.viewer, scene.password);
  await expect(heading(page, "Stations")).toBeVisible();
  await expect(page.getByRole("row", { name: /Radio Dune/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Radio Polder/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /choose a station/ })).toContainText("1 station");

  await page.goto(`/o/${scene.org.slug}/s/polder/alerts`);
  await expect(heading(page, "This page does not exist")).toBeVisible();
  await page.goto("/o/somebody-else");
  await expect(heading(page, "This page does not exist")).toBeVisible();
  await page.goto("/no/such/screen");
  await expect(heading(page, "This page does not exist")).toBeVisible();
  await shot(page, "not-found-light");
  await page.getByRole("link", { name: "Go to the start" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}`);
});

test("an invitation: make an account, and be inside the organisation", async ({ page }) => {
  const email = "noor@horizon.test";
  expect((await page.request.post(`/__test/invite?email=${encodeURIComponent(email)}`)).ok()).toBe(true);
  const link = linkIn(await mailTo(page, email));

  await page.goto(link);
  await expect(heading(page, "Join Radio horizon on Tinbox")).toBeVisible();
  await expect(page.getByText(`You were invited as ${email}.`)).toBeVisible();
  await shot(page, "invitation-light");
  await page.getByLabel("Your name").fill("Noor");
  await page.getByLabel("Password").fill("a password of my own");
  await page.getByRole("button", { name: "Make my account and join" }).click();

  await expect(page).toHaveURL(`/o/${scene.org.slug}`);
  await expect(page.getByRole("button", { name: "Noor: your account" })).toBeVisible();
  // A member without a role at a station sees none, and is told why.
  await expect(page.getByText("No stations to show")).toBeVisible();

  // The link worked once.
  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.goto(link);
  await expect(heading(page, "This invitation no longer works")).toBeVisible();
});

test("a forgotten password: the mail's link leads to choosing a new one, and the old one is over", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(heading(page, "Forgot your password?")).toBeVisible();
  await page.getByLabel("Email").fill(scene.viewer);
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByText("Look at your mail")).toBeVisible();
  await shot(page, "forgot-password-light");

  await page.goto(linkIn(await mailTo(page, scene.viewer)));
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await expect(heading(page, "Choose a new password")).toBeVisible();
  const chosen = "another and longer password";
  await page.getByLabel("New password").fill(chosen);
  await page.getByRole("button", { name: "Choose this password" }).click();

  await expect(page).toHaveURL(/\/sign-in\?note=password-changed/);
  await expect(page.getByText("Your password is changed")).toBeVisible();
  await signIn(page, scene.viewer, scene.password);
  await expect(page.getByRole("alert")).toHaveText("That address and password do not go together.");
  await signIn(page, scene.viewer, chosen);
  await expect(heading(page, "Stations")).toBeVisible();
  viewerPassword = chosen;
});

test("a link to choose a password that is used up says so, and offers a new one", async ({ page }) => {
  await page.goto("/reset-password?error=INVALID_TOKEN");
  await expect(heading(page, "This link no longer works")).toBeVisible();
  await page.goto("/reset-password");
  await expect(heading(page, "This link no longer works")).toBeVisible();
  await page.getByRole("link", { name: "Ask for a new link" }).click();
  await expect(heading(page, "Forgot your password?")).toBeVisible();
});

test("the screens fit a phone, where the menu is folded away behind a button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Alerts")).toBeVisible();
  await expect(openAlerts(page)).toHaveCount(1);
  // Nothing sticks out at the side.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // The menu is folded away, so the screen starts right under the brand.
  const opens = page.getByRole("button", { name: "Menu" });
  await expect(opens).toHaveAttribute("aria-expanded", "false");
  await expect(menu(page)).toBeHidden();
  const startsAt = await page.getByRole("main").evaluate((main) => main.getBoundingClientRect().top);
  expect(startsAt).toBeLessThan(140);
  await shot(page, "alerts-phone-light");

  // The button opens it under the brand, with the station, the screens and who is signed in.
  await opens.click();
  await expect(opens).toHaveAttribute("aria-expanded", "true");
  await expect(menu(page).getByRole("link", { name: "Alerts" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Radio Dune: choose another station" })).toBeVisible();
  await expect(page.getByRole("button", { name: "owner: your account" })).toBeVisible();
  await shot(page, "menu-phone-light");

  // A link of it leads on, and the menu is folded again on the screen it led to.
  await menu(page).getByRole("link", { name: "Devices" }).click();
  await expect(heading(page, "Devices")).toBeVisible();
  await expect(opens).toHaveAttribute("aria-expanded", "false");
  await expect(menu(page)).toBeHidden();

  // So does the link to the screen that is open already, and the button itself.
  await opens.click();
  await menu(page).getByRole("link", { name: "Devices" }).click();
  await expect(menu(page)).toBeHidden();
  await opens.click();
  await expect(menu(page)).toBeVisible();
  await opens.click();
  await expect(menu(page)).toBeHidden();

  // Going back with the menu open leaves it behind.
  await opens.click();
  await expect(menu(page)).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Alerts")).toBeVisible();
  await expect(menu(page)).toBeHidden();

  // Another station is chosen in the menu too, and that folds it as well.
  await opens.click();
  await page.getByRole("button", { name: "Radio Dune: choose another station" }).click();
  await page.getByRole("menuitem", { name: "All stations" }).click();
  await expect(heading(page, "Stations")).toBeVisible();
  await expect(menu(page)).toBeHidden();

  // Beside the page, on a wide screen, the menu is always there and has no button.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(menu(page)).toBeVisible();
  await expect(opens).toBeHidden();
});

test("a viewer reads an alert and who was told, but cannot say they have seen it", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(openAlerts(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "I have seen it" })).toHaveCount(0);

  await page.getByRole("link", { name: "Who was told" }).click();
  await expect(page).toHaveURL(/\/s\/dune\/alerts\/alr_[0-9a-z]+$/);
  await expect(heading(page, /Tinbox does not hear from the box on air/)).toBeVisible();
  await expect(page.getByText("Nobody", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /owner It started Sent/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "I have seen it" })).toHaveCount(0);
});

test("who may say 'I have seen it' says so, and it stays said", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(openAlerts(page)).toHaveCount(1);

  await page.getByRole("button", { name: "I have seen it" }).click();
  await expect(page.getByText(/^Seen by owner, \d\d:\d\d$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "I have seen it" })).toHaveCount(0);
  // Seen is not over: it is still what is wrong at the station.
  await expect(page.getByText("1 thing is wrong at Radio Dune.")).toBeVisible();
  await shot(page, "alerts-seen-light");

  await page.reload();
  await expect(page.getByText(/^Seen by owner, \d\d:\d\d$/)).toBeVisible();
  await page.getByRole("link", { name: "Who was told" }).click();
  await expect(page.getByText(/^owner, \d\d:\d\d$/)).toBeVisible();
  await expect(page.getByText("Going on for")).toBeVisible();
  await shot(page, "alert-open-light");

  // The way back is in the line that says where you are.
  await page.getByRole("navigation", { name: "You are here" }).getByRole("link", { name: "Alerts" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts`);
});

test("the box is back: the alert is over, and in the history with who saw it and who was told", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(openAlerts(page)).toHaveCount(1);

  await whichAlerts(page).getByRole("link", { name: "Past" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts/history`);
  await expect(page.getByText("Nothing has been wrong here yet")).toBeVisible();
  await whichAlerts(page).getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts`);

  await happens(page, "back");
  // No reload here either.
  await expect(page.getByText("Nothing is wrong at Radio Dune.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("No open alerts")).toBeVisible();

  await whichAlerts(page).getByRole("link", { name: "Past" }).click();
  const row = page.getByRole("row", { name: /Studio rack/ });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Error");
  // From the look that found the box silent to the one that called it over.
  await expect(row).toContainText("3 min");
  await expect(row).toContainText("owner");
  await shot(page, "alert-history-light");

  await row.getByRole("link").click();
  await expect(page.getByText("Over: it came right again")).toBeVisible();
  await expect(page.getByText(/^owner, \d\d:\d\d$/)).toBeVisible();
  await expect(page.getByRole("row", { name: /owner It started Sent/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /owner It was over Sent/ })).toBeVisible();
  await shot(page, "alert-over-light");

  // An alert that is not this station's, or not at all, does not exist.
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts/alr_00000000000000000000000000`);
  await expect(page.getByText("This alert does not exist")).toBeVisible();
});

/** The boxes, streams or studio devices of the station, one item each. */
const things = (page: Page, kind: "Boxes" | "Streams" | "Studio devices") =>
  page.getByRole("list", { name: kind }).getByRole("listitem");

test("a station with no box, stream or device says so", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/devices`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Devices")).toBeVisible();
  await expect(page.getByText("No box yet")).toBeVisible();
  await expect(page.getByText("No stream is listened to")).toBeVisible();
  await expect(page.getByText("No studio device is read")).toBeVisible();
  await shot(page, "devices-empty-light");
});

test("what a station runs on: its box with what it measures, the stream as it was heard, a UPS as the box read it", async ({
  page,
}) => {
  await happens(page, "studio");
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Devices" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/devices`);
  await expect(heading(page, "Devices")).toBeVisible();

  const box = things(page, "Boxes");
  await expect(box).toHaveCount(1);
  await expect(box.getByRole("heading", { name: "Studio rack" })).toContainText("On air");
  await expect(box.getByText("OK", { exact: true })).toBeVisible();
  const told = [
    "On USB",
    "All 840 files here",
    "7 days",
    "182 GB free of 256 GB",
    "5.2 GB free of 8.0 GB",
    "48 °C",
    "0.42",
    "0.3 s ahead",
    "2027.1.0",
  ];
  await Promise.all(told.map((words) => expect(box.getByText(words, { exact: true })).toBeVisible()));
  await expect(box.getByText(/^Its own numbers as of \d\d:\d\d$/)).toBeVisible();
  // A box that is getting its audio says how far it is: until a day's files are all there it is silent.
  await happens(page, "getting?missing=528");
  await page.reload();
  await expect(box.getByText("312 of 840 files here", { exact: true })).toBeVisible();
  await happens(page, "getting?missing=0");

  const stream = things(page, "Streams");
  await expect(stream).toHaveCount(1);
  await expect(stream.getByRole("heading", { name: "Radio Dune 128" })).toBeVisible();
  await expect(stream.getByText("Sound", { exact: true })).toBeVisible();
  await expect(stream.getByText("−12.2 dBFS")).toBeVisible();
  await expect(stream.getByText("MP3, 98 kbps, 44.1 kHz, stereo")).toBeVisible();

  const ups = things(page, "Studio devices");
  await expect(ups).toHaveCount(1);
  await expect(ups.getByRole("heading", { name: "UPS in the rack" })).toBeVisible();
  await expect(ups.getByText("Answers", { exact: true })).toBeVisible();
  await expect(ups.getByText("Power source")).toBeVisible();
  await expect(ups.getByText("mains", { exact: true })).toBeVisible();
  await expect(ups.getByText("48 min")).toBeVisible();
  // All is well, so nothing here points at an alert.
  await expect(page.getByRole("main").getByRole("link", { name: /UPS/ })).toHaveCount(0);
  await shot(page, "devices-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "devices-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // The station's alerts cannot be read: the screen says what is missing, and calls no box fine.
  await page.route("**/monitoring", (route) => route.abort());
  await page.reload();
  await expect(page.getByText("The station's alerts could not be read")).toBeVisible({ timeout: 20_000 });
  await expect(box.getByText("182 GB free of 256 GB")).toBeVisible();
  await expect(box.getByText("OK", { exact: true })).toHaveCount(0);
  await page.unroute("**/monitoring");
});

test("the power goes: the UPS says so on the Devices screen, with the way to its alerts", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/devices`);
  await signIn(page, scene.owner, scene.password);
  const ups = things(page, "Studio devices");
  await expect(ups.getByText("mains", { exact: true })).toBeVisible();

  await happens(page, "power?is=out");
  // Nobody reloads: the screen asks again by itself.
  await expect(ups.getByText("battery", { exact: true })).toBeVisible({ timeout: 20_000 });
  const about = ups.getByRole("link", { name: 'UPS "UPS in the rack": power source is battery' });
  await expect(about).toBeVisible({ timeout: 20_000 });
  await expect(ups.getByRole("link")).toHaveCount(2);
  // The box itself is fine: the alerts are the UPS's.
  await expect(things(page, "Boxes").getByText("OK", { exact: true })).toBeVisible();
  await shot(page, "devices-warning-light");

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "devices-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  await about.click();
  await expect(page).toHaveURL(/\/s\/dune\/alerts\/alr_[0-9a-z]+$/);
  await expect(heading(page, /power source is battery/)).toBeVisible();

  await happens(page, "power?is=back");
  await page.goto(`/o/${scene.org.slug}/s/dune/devices`);
  await expect(ups.getByText("mains", { exact: true })).toBeVisible();
  await expect(ups.getByRole("link")).toHaveCount(0);
  await expect(things(page, "Streams").getByText("Sound", { exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Alerts" }).click();
  await expect(page.getByText("Nothing is wrong at Radio Dune.")).toBeVisible();
});

/** A moment on the clock of a station in Brussels, as the Schedule screen names it. */
function inBrussels(at: Date): { day: string; hour: number; hh: string } {
  const parts: Record<string, string> = {};
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
  });
  for (const part of format.formatToParts(at)) parts[part.type] = part.value;
  const hh = parts["hour"] ?? "";
  return { day: `${parts["year"] ?? ""}-${parts["month"] ?? ""}-${parts["day"] ?? ""}`, hour: Number(hh), hh };
}

/** A row of a list that scrolls by itself lies within what the list shows of itself. */
const showsInItsList = (row: Locator): Promise<boolean> =>
  row.evaluate((element) => {
    const list = element.closest("nav")?.parentElement;
    if (!list) return false;
    const shown = list.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    return own.top >= shown.top - 1 && own.bottom <= shown.bottom + 1;
  });

const hoursOfDay = (page: Page) => page.getByRole("navigation", { name: "Hours of the day" }).getByRole("link");
/** The hour that is open beside the list. */
const openHour = (page: Page) => page.getByRole("region", { name: /^The hour \d\d:00–\d\d:00$/ });
/** The row of the open hour's plan with this title. */
const planRow = (page: Page, title: string) =>
  openHour(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell").getByText(title, { exact: true }) });

test("library: before anything is brought in, it says so", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/library`);
  await expect(heading(page, "Library")).toBeVisible();
  await expect(page.getByText("The library is empty")).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  // Who may change the library adds its first item from here.
  await expect(page.getByRole("link", { name: "New item" })).toBeVisible();
  await shot(page, "library-empty-light");
});

test("schedule: a day with nothing planned says so, and who programmes the station generates it", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/on-air`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Schedule" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/schedule`);
  await expect(heading(page, "Schedule")).toBeVisible();
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Nothing is planned for \w{3} \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await shot(page, "schedule-empty-light");

  // Tomorrow, so that the hour on air at this station stays without a plan for the tests after this one.
  await page.getByRole("link", { name: "The day after" }).click();
  await expect(page.getByText("Tomorrow", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/schedule\?day=\d{4}-\d\d-\d\d$/);
  await page.getByRole("button", { name: "Generate this day" }).click();
  // The station has no clocks yet: every hour is there, empty, and says why.
  await expect(hoursOfDay(page)).toHaveCount(24);
  await expect(hoursOfDay(page).first()).toContainText("00:00");
  await expect(hoursOfDay(page).first()).toContainText("No clock");
  await expect(hoursOfDay(page).first()).toContainText("1 to look at");
  await expect(page.getByText("24 hours · 24 hours to look at")).toBeVisible();
  await expect(openHour(page)).toContainText("00:00–01:00");
  await expect(openHour(page)).toContainText("No clock is set for this hour, so nothing is planned in it.");
  await expect(openHour(page).getByText("Nothing is planned in this hour")).toBeVisible();
  // Tall enough for the whole day: the sidebar stands beside all of it in the picture.
  await page.setViewportSize({ width: 1440, height: 1140 });
  await shot(page, "schedule-no-clock-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/schedule`);
  await expect(page.getByText(/^Nothing is planned for/)).toBeVisible();
  // A day that is over can no longer be planned.
  await page.getByRole("link", { name: "The day before" }).click();
  await expect(page.getByText("Yesterday", { exact: true })).toBeVisible();
  await expect(page.getByText("This day is over, and no schedule was made for it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate this day" })).toHaveCount(0);
});

const Programme = z.object({ now: z.iso.datetime(), hour: z.iso.datetime() });

/** Radio Dune has a library and a schedule; answers the hour that starts next, which a programmer arranged. */
async function programmeIsMade(page: Page): Promise<Date> {
  const reply = await page.request.post("/__test/programme");
  expect(reply.ok()).toBe(true);
  const told = Programme.parse(await reply.json());
  await page.clock.setFixedTime(new Date(told.now));
  return new Date(told.hour);
}

test("schedule: the hours of a day, and one hour as it is planned, entry by entry", async ({ page }) => {
  const next = inBrussels(await programmeIsMade(page));
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Schedule")).toBeVisible();
  // Today opens on the hour that is on air: it has a plan like every hour after it, and stays as it is.
  await expect(hoursOfDay(page).filter({ hasText: "Now" })).toHaveCount(1);
  await expect(hoursOfDay(page).filter({ hasText: "Now" })).toHaveAttribute("aria-current", "true");
  await expect(openHour(page)).toContainText("This hour is on air and stays as it is planned.");
  await expect(openHour(page).getByRole("button", { name: "Regenerate hour" })).toHaveCount(0);

  // The hour that starts next, which may be tomorrow's first: the address names the day and the hour.
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${next.day}&hour=${next.hour}`);
  const hour = openHour(page);
  await expect(hour).toContainText(`${next.hh}:00–`);
  await expect(hour).toContainText("Clock Daytime");
  await expect(hoursOfDay(page).filter({ hasText: `${next.hh}:00` })).toHaveAttribute("aria-current", /.+/);
  await expect(hoursOfDay(page).first()).toContainText("Daytime");

  await expect(hour.getByRole("row")).toHaveCount(22);
  await expect(planRow(page, "Time signal")).toContainText(`${next.hh}:00:00`);
  await expect(planRow(page, "Time signal").getByText("Fixed start", { exact: true })).toBeVisible();
  await expect(planRow(page, "News")).toContainText(`${next.hh}:00:05`);
  await expect(planRow(page, "News")).toContainText("3:05");
  await expect(planRow(page, "News").getByText("From clock", { exact: true })).toBeVisible();
  await expect(planRow(page, "After the news")).toContainText("Ads");
  await expect(planRow(page, "After the news")).toContainText("0:48");
  await expect(planRow(page, "Low Tide")).toContainText(`${next.hh}:03:58`);
  await expect(planRow(page, "Low Tide")).toContainText("The Breakwaters");
  await expect(planRow(page, "Low Tide")).toContainText("Hits");
  await expect(planRow(page, "Harbour Wall")).toContainText(`${next.hh}:20:34`);
  await expect(planRow(page, "Harbour Wall")).toContainText("4:14");
  // A song without audio can be put in an hour by hand: the plan has it and says the box will pass it over.
  await expect(planRow(page, "Paper Boats")).toContainText(`${next.hh}:24:48`);
  await expect(planRow(page, "Paper Boats").getByText("No audio", { exact: true })).toBeVisible();
  await expect(hour.getByText("No audio", { exact: true })).toHaveCount(1);
  // The ident keeps its time: the song before it is cut, the one after that stands in reserve.
  await expect(planRow(page, "Glass Kites").getByText("Cut by 1:39", { exact: true })).toBeVisible();
  await expect(planRow(page, "Ferris Wheel Summer").getByText("Reserve", { exact: true })).toBeVisible();
  await expect(planRow(page, "Ferris Wheel Summer")).not.toContainText(`${next.hh}:`);
  await expect(planRow(page, "Station ident")).toContainText(`${next.hh}:30:00`);
  await expect(hour.getByText("Placed by hand", { exact: true }).first()).toBeVisible();
  await expect(hour.getByText("1 entry stands in reserve")).toBeVisible();

  // The hour's figures, and what to look at before it plays.
  await expect(hour.getByText("the whole hour")).toBeVisible();
  await expect(hour.getByText("55:57")).toBeVisible();
  await expect(hour.getByText("16 songs")).toBeVisible();
  await expect(hour.getByText("2 things to look at in this hour")).toBeVisible();
  await expect(hour.getByRole("list", { name: "To look at in this hour" }).getByRole("listitem")).toHaveText([
    `“Paper Boats” at ${next.hh}:24:48 will not play: no audio is stored for it. The box goes on with what follows.`,
    `“Tin Roof Rain” at ${next.hh}:59:30 plays only 0:30 of its 3:40: the next hour cuts it.`,
  ]);

  // Tall enough for the whole day: the sidebar stands beside all of it in the picture.
  await page.setViewportSize({ width: 1440, height: 1480 });
  await shot(page, "schedule-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "schedule-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the hours are a short list that scrolls, with the open hour in sight.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(planRow(page, "Harbour Wall")).toBeVisible();
  // On a phone the page is longer than the screen, so it is the list's own box that counts.
  await expect.poll(() => showsInItsList(hoursOfDay(page).filter({ hasText: `${next.hh}:00` }))).toBe(true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "schedule-phone-light");
});

test("schedule: an hour that has not started is generated again by who may, after being asked", async ({ page }) => {
  const arranged = await programmeIsMade(page);
  // The hour after the one arranged by hand: the generator filled it, and it has not started.
  const after = inBrussels(new Date(arranged.getTime() + 60 * 60 * 1000));
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${after.day}&hour=${after.hour}`);
  await signIn(page, scene.owner, scene.password);
  const hour = openHour(page);
  await expect(hour).toContainText(`${after.hh}:00–`);
  await expect(hour.getByText("Rules met", { exact: true }).first()).toBeVisible();
  await expect(hour.getByText(/^\d+ \/ \d+$/)).toBeVisible();
  // Nobody booked a spot in this hour: its break keeps its place and takes no time.
  await expect(planRow(page, "After the news").getByText("Nothing booked", { exact: true })).toBeVisible();

  await hour.getByRole("button", { name: "Regenerate hour" }).click();
  await expect(hour).toContainText(`Regenerate ${after.hh}:00–`);
  await expect(hour).toContainText("What is locked stays.");
  await hour.getByRole("button", { name: "Keep it as it is" }).click();
  await expect(hour.getByRole("button", { name: "Regenerate", exact: true })).toHaveCount(0);

  await hour.getByRole("button", { name: "Regenerate hour" }).click();
  const [answer] = await Promise.all([
    page.waitForResponse((reply) => reply.url().endsWith("/regenerate")),
    hour.getByRole("button", { name: "Regenerate", exact: true }).click(),
  ]);
  expect(answer.status()).toBe(200);
  await expect(hour.getByRole("button", { name: "Regenerate hour" })).toBeVisible();
  await expect(hour.getByText("Rules met", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

/** Opens the "More" menu of an entry of the open hour's plan, and chooses from it. */
const fromMore = async (page: Page, said: string, what: string): Promise<void> => {
  await openHour(page)
    .getByRole("button", { name: `More for ${said}`, exact: true })
    .click();
  await page.getByRole("menu").getByRole("menuitem", { name: what, exact: true }).click();
};

/** Has the open hour generated again, after the question. */
const regenerateOpenHour = async (page: Page): Promise<void> => {
  const hour = openHour(page);
  await hour.getByRole("button", { name: "Regenerate hour" }).click();
  await expect(hour).toContainText("every pick is made anew");
  await expect(hour).toContainText("What is locked stays.");
  const [answer] = await Promise.all([
    page.waitForResponse((reply) => reply.url().endsWith("/regenerate")),
    hour.getByRole("button", { name: "Regenerate", exact: true }).click(),
  ]);
  expect(answer.status()).toBe(200);
  await expect(hour.getByRole("button", { name: "Regenerate hour" })).toBeVisible();
};

test("schedule: another item of the library is put in an entry's place, locked and let go, by who programmes the station", async ({
  page,
}) => {
  const arranged = await programmeIsMade(page);
  // An hour the generator filled, well after the ones a box plays in this story.
  const later = inBrussels(new Date(arranged.getTime() + 3 * 60 * 60 * 1000));
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${later.day}&hour=${later.hour}`);
  await signIn(page, scene.owner, scene.password);
  const hour = openHour(page);
  await expect(hour).toContainText(`${later.hh}:00–`);

  // An item's place is a person's to change. A bulletin and a break are filled by their own
  // pages, and the clock's own time signal comes back with every generating: it has no lock.
  await expect(planRow(page, "News").getByRole("button")).toHaveCount(0);
  await expect(planRow(page, "After the news").getByRole("button")).toHaveCount(0);
  await expect(planRow(page, "Time signal").getByRole("button")).toHaveText(["Replace"]);
  await expect(hour).toContainText("An entry that is locked stays when its hour is generated again.");
  // The first song of the hour, whichever the generator picked: after the signal, the news and the break.
  const song = hour.getByRole("row").nth(4);
  // "Replace" is a button of its own; the rest is behind "More". A pick also says why it is there.
  await expect(song.getByRole("button")).toHaveText(["Why", "Replace", "More"]);
  const title = ((await song.getByRole("button", { name: /^Replace / }).getAttribute("aria-label")) ?? "").slice(
    "Replace ".length,
  );
  expect(title).not.toBe("");
  await expect(planRow(page, "Paper Boats")).toHaveCount(0);
  await song.getByRole("button", { name: `More for ${title}`, exact: true }).click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Move", "Lock", "Take out"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // The form opens under the entry it is about, and nothing is sent before an item is chosen.
  await song.getByRole("button", { name: `Replace ${title}` }).click();
  const form = hour.getByRole("form", { name: `Replace ${title}` });
  const put = form.getByRole("button", { name: "Put it there" });
  await expect(song.getByRole("button", { name: /^Replace / })).toHaveCount(0);
  // What is typed next is the search.
  await expect(search(form, "Item")).toBeFocused();
  await put.click();
  await expect(form.getByRole("alert")).toHaveText(["Choose the item that plays here."]);
  // A song whose audio is not stored yet may be planned by a person, and the form says what that means.
  await search(form, "Item").fill("paper boats");
  const found = form.getByRole("list", { name: "Item: what the search found" }).getByRole("button");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(form).toContainText("Juno Hale · Song · 3:20");
  await expect(form).toContainText(
    "It will not play as it is: no audio is stored for it. It keeps its place in the hour until it can.",
  );
  await expect(form).toContainText("It is locked in its place: it stays when the hour is generated again");
  await page.setViewportSize({ width: 1440, height: 1640 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "schedule-replace-light");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await form.scrollIntoViewIfNeeded();
  await shot(page, "schedule-replace-phone-light");
  // Beside the sidebar and the hours a window of this width leaves the plan a narrow box: the
  // buttons stand under the titles there too, and the plan does not scroll sideways.
  await page.setViewportSize({ width: 1040, height: 900 });
  await expect(planRow(page, "Time signal").getByRole("button")).toHaveText(["Replace"]);
  const plan = hour.getByRole("table");
  expect(
    await plan.evaluate((table) => table.scrollWidth - (table.parentElement?.clientWidth ?? 0)),
  ).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1440, height: 1640 });

  const [swapped] = await Promise.all([
    page.waitForResponse((reply) => reply.request().method() === "PATCH" && reply.url().includes("/schedule/entries/")),
    put.click(),
  ]);
  expect(swapped.status()).toBe(200);
  await expect(form).toHaveCount(0);
  const boats = planRow(page, "Paper Boats");
  await expect(boats).toContainText(`${later.hh}:`);
  await expect(boats.getByText("No audio", { exact: true })).toBeVisible();
  await expect(boats.getByText("Placed by hand", { exact: true })).toBeVisible();
  await expect(boats.getByText("Locked", { exact: true })).toBeVisible();
  await expect(boats.getByRole("button")).toHaveText(["Replace", "More"]);
  await expect(hour.getByRole("list", { name: "To look at in this hour" })).toContainText(
    "will not play: no audio is stored for it. The box goes on with what follows.",
  );

  // Let go and held again, at once.
  await fromMore(page, "Paper Boats", "Unlock");
  await expect(boats.getByText("Locked", { exact: true })).toHaveCount(0);
  await expect(boats.getByText("Placed by hand", { exact: true })).toBeVisible();
  await fromMore(page, "Paper Boats", "Lock");
  await expect(boats.getByText("Locked", { exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "schedule-held-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // What is locked stays when the hour is generated again.
  await regenerateOpenHour(page);
  await expect(boats.getByText("Locked", { exact: true })).toBeVisible();
  // Let go, the generator picks for its place again: the hour is as the story found it.
  await fromMore(page, "Paper Boats", "Unlock");
  await expect(boats.getByText("Locked", { exact: true })).toHaveCount(0);
  await regenerateOpenHour(page);
  await expect(boats).toHaveCount(0);
  await expect(hour.getByText("Placed by hand", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("schedule: an item of the library is added to an hour, moved in it and taken out, by who programmes the station", async ({
  page,
}) => {
  const arranged = await programmeIsMade(page);
  // The hour the test before this one left as the generator made it.
  const later = inBrussels(new Date(arranged.getTime() + 3 * 60 * 60 * 1000));
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${later.day}&hour=${later.hour}`);
  await signIn(page, scene.owner, scene.password);
  const hour = openHour(page);
  await expect(hour).toContainText(`${later.hh}:00–`);
  // The head of the table, and the clock's twenty-one entries.
  const rows = hour.getByRole("table").getByRole("row");
  await expect(rows).toHaveCount(22);
  // The first song of the hour, whichever the generator picked: after the signal, the news and the break.
  const title = (
    (await rows
      .nth(4)
      .getByRole("button", { name: /^Replace / })
      .getAttribute("aria-label")) ?? ""
  ).slice("Replace ".length);
  expect(title).not.toBe("");
  const boats = planRow(page, "Paper Boats");
  await expect(boats).toHaveCount(0);

  // The form opens at the top of the hour, and nothing is sent before an item and its place are chosen.
  await hour.getByRole("button", { name: "Add item" }).click();
  const form = hour.getByRole("form", { name: /^Add an item to \d\d:00–\d\d:00$/ });
  await expect(hour.getByRole("button", { name: "Add item" })).toHaveCount(0);
  // What is typed next is the search.
  await expect(search(form, "Item")).toBeFocused();
  const add = form.getByRole("button", { name: "Add it" });
  await add.click();
  await expect(form.getByRole("alert")).toHaveText(["Choose the item to add.", "Choose what it comes after."]);
  await search(form, "Item").fill("paper boats");
  const found = form.getByRole("list", { name: "Item: what the search found" }).getByRole("button");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(form).toContainText("Juno Hale · Song · 3:20");
  await expect(form).toContainText(
    "It will not play as it is: no audio is stored for it. It keeps its place in the hour until it can.",
  );
  // A place is the entry the item comes after: every entry of the hour, by its title and its
  // time. The hour opens on the time signal, so nothing can stand before that.
  const place = form.getByLabel("Comes after", { exact: true });
  await expect(place.getByRole("option")).toHaveCount(22);
  await expect(place.getByRole("option").nth(0)).toHaveText("Choose an entry");
  await expect(place.getByRole("option").nth(1)).toHaveText(`Time signal (${later.hh}:00:00)`);
  await expect(place.getByRole("option").nth(3)).toHaveText("After the news (empty)");
  await expect(place.getByRole("option").nth(4)).toHaveText(`${title} (${later.hh}:03:10)`);
  await place.selectOption({ index: 4 });
  await expect(form.getByRole("alert")).toHaveCount(0);
  // The form says what the place comes to before anything is sent.
  await expect(form).toContainText(new RegExp(`It would start at ${later.hh}:0\\d:\\d\\d\\.`));
  await expect(form).toContainText("It is locked: it stays when the hour is generated again");
  await page.setViewportSize({ width: 1440, height: 1640 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "schedule-add-light");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await form.scrollIntoViewIfNeeded();
  await shot(page, "schedule-add-phone-light");
  await page.setViewportSize({ width: 1440, height: 1640 });

  const [added] = await Promise.all([
    page.waitForResponse((reply) => reply.request().method() === "POST" && reply.url().endsWith("/entries")),
    add.click(),
  ]);
  expect(added.status()).toBe(201);
  await expect(form).toHaveCount(0);
  await expect(hour.getByRole("button", { name: "Add item" })).toBeVisible();
  // One entry more, after the song that was chosen, held by who added it.
  await expect(rows).toHaveCount(23);
  await expect(rows.nth(5)).toContainText("Paper Boats");
  await expect(boats.getByText("No audio", { exact: true })).toBeVisible();
  await expect(boats.getByText("Placed by hand", { exact: true })).toBeVisible();
  await expect(boats.getByText("Locked", { exact: true })).toBeVisible();
  await expect(boats.getByRole("button")).toHaveText(["Replace", "More"]);

  // A move opens on the place the entry has, which is no move: nothing is sent.
  await fromMore(page, "Paper Boats", "Move");
  const move = hour.getByRole("form", { name: "Move Paper Boats" });
  const to = move.getByLabel("Comes after", { exact: true });
  // The places among the other entries of the hour: twenty-one, now that it has twenty-two.
  await expect(to.getByRole("option")).toHaveCount(21);
  await expect(to.locator("option:checked")).toHaveText(new RegExp(` \\(${later.hh}:03:10\\) · where it stands now$`));
  await move.getByRole("button", { name: "Move it" }).click();
  await expect(move).toHaveCount(0);
  await expect(rows.nth(5)).toContainText("Paper Boats");
  // To right after the news: three minutes and ten seconds into the hour.
  await fromMore(page, "Paper Boats", "Move");
  await to.selectOption({ index: 1 });
  await expect(to.locator("option:checked")).toHaveText(`News (${later.hh}:00:05)`);
  await expect(move).toContainText(`It would start at ${later.hh}:03:10.`);
  await expect(move).toContainText("Only its place changes, and the hour is laid out again.");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "schedule-move-light");
  const [moved] = await Promise.all([
    page.waitForResponse((reply) => reply.request().method() === "PATCH" && reply.url().includes("/schedule/entries/")),
    move.getByRole("button", { name: "Move it" }).click(),
  ]);
  expect(moved.status()).toBe(200);
  await expect(move).toHaveCount(0);
  await expect(rows.nth(3)).toContainText("Paper Boats");
  await expect(rows.nth(3)).toContainText(`${later.hh}:03:10`);
  await expect(boats.getByText("Locked", { exact: true })).toBeVisible();

  // Taken out after a question that says what it does.
  await fromMore(page, "Paper Boats", "Take out");
  const asked = hour.getByRole("region", { name: "Take Paper Boats out of this hour?" });
  await expect(asked).toContainText("A person added it to the hour, so nothing brings it back.");
  await expect(asked).toContainText("What follows it moves up, to the next fixed start.");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "schedule-out-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await asked.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(asked).toHaveCount(0);
  await expect(boats).toBeVisible();
  await fromMore(page, "Paper Boats", "Take out");
  const [out] = await Promise.all([
    page.waitForResponse(
      (reply) => reply.request().method() === "DELETE" && reply.url().includes("/schedule/entries/"),
    ),
    asked.getByRole("button", { name: "Take it out" }).click(),
  ]);
  expect(out.status()).toBe(200);
  await expect(boats).toHaveCount(0);
  await expect(rows).toHaveCount(22);
  await expect(rows.nth(4)).toContainText(title);
  await expect(rows.nth(4)).toContainText(`${later.hh}:03:10`);

  // An entry of the clock: its place stays empty until the hour is generated again.
  await fromMore(page, title, "Take out");
  const gone = hour.getByRole("region", { name: `Take ${title} out of this hour?` });
  await expect(gone).toContainText("Its place in the clock stays empty until the hour is generated again.");
  await gone.getByRole("button", { name: "Take it out" }).click();
  await expect(rows).toHaveCount(21);
  await regenerateOpenHour(page);
  await expect(rows).toHaveCount(22);
  await expect(hour.getByText("Placed by hand", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("schedule: a viewer reads the plan and changes nothing", async ({ page }) => {
  const arranged = await programmeIsMade(page);
  const next = inBrussels(arranged);
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${next.day}&hour=${next.hour}`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(planRow(page, "Harbour Wall")).toBeVisible();
  await expect(page.getByRole("button", { name: "Regenerate hour" })).toHaveCount(0);
  // Nothing of the hour is theirs to change, and nothing says how it would be.
  await expect(openHour(page).getByRole("button")).toHaveCount(0);
  await expect(openHour(page)).not.toContainText("An entry that is locked stays");

  // A day nobody has generated, well after the ones that have a plan.
  const far = new Date(arranged.getTime() + 9 * 24 * 60 * 60 * 1000);
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${inBrussels(far).day}`);
  await expect(page.getByText(/^Nothing is planned for/)).toBeVisible();
  await expect(page.getByText("Somebody who programmes the station can generate it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate this day" })).toHaveCount(0);
  // An address that names no real day or hour opens today, on the hour on air.
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=2026-02-30&hour=77`);
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(openHour(page)).toContainText("This hour is on air and stays as it is planned.");
});

/** What a button of the open hour's plan is about: its name without the word it starts with. */
const saidOn = async (button: Locator, word: string): Promise<string> => {
  const name = (await button.getAttribute("aria-label")) ?? "";
  expect(name.startsWith(`${word} `)).toBe(true);
  return name.slice(word.length + 1);
};
/** Why a pick of the open hour is there, as its panel says it under its row. */
const whyOf = (page: Page, said: string) => openHour(page).getByRole("region", { name: `Why ${said}`, exact: true });
/** How far a title stays from itself at Radio Dune, said on its Rules page. */
const titlesApart = async (page: Page, minutes: number): Promise<void> => {
  await page.goto(`/o/${scene.org.slug}/s/dune/rules`);
  await page.getByRole("button", { name: "Change the rules" }).click();
  const form = page.getByRole("form", { name: "Change the rules" });
  await form.getByLabel("Same title, minutes apart").fill(String(minutes));
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
};

test("schedule: why a song was picked: its turn in the rotation, who would have played otherwise, and the song a rule passed over", async ({
  page,
}) => {
  const arranged = await programmeIsMade(page);
  // Two hours the generator filled, well after the ones the story plays and changes.
  const fifth = inBrussels(new Date(arranged.getTime() + 5 * 60 * 60 * 1000));
  const sixth = inBrussels(new Date(arranged.getTime() + 6 * 60 * 60 * 1000));
  const planOf = (one: { day: string; hour: number }): string =>
    `/o/${scene.org.slug}/s/dune/schedule?day=${one.day}&hour=${one.hour}`;
  await page.goto(planOf(fifth));
  await signIn(page, scene.owner, scene.password);
  const hour = openHour(page);
  await expect(hour).toContainText(`${fifth.hh}:00–`);

  // From here on a title stays 65 minutes away from itself. The hour is generated with that
  // rule, so every pick of it goes by the rotation as it stands now.
  await titlesApart(page, 65);
  await page.goto(planOf(fifth));
  await regenerateOpenHour(page);
  // The first song of the hour, whichever it is: after the signal, the news and the break.
  const song = hour.getByRole("row").nth(4);
  const why = song.getByRole("button", { name: /^Why / });
  const title = await saidOn(why, "Why");
  // What the clock names, the news and the break were not picked from a rotation.
  await expect(planRow(page, "Time signal").getByRole("button", { name: /^Why / })).toHaveCount(0);
  await expect(planRow(page, "News").getByRole("button")).toHaveCount(0);
  await expect(planRow(page, "After the news").getByRole("button")).toHaveCount(0);
  await expect(why).toHaveAttribute("aria-expanded", "false");
  await why.click();
  await expect(why).toHaveAttribute("aria-expanded", "true");
  const panel = whyOf(page, title);
  await expect(panel.getByRole("heading", { name: "Why this song" })).toBeVisible();
  await expect(panel.getByRole("term")).toHaveText(["Picked from", "Its turn", "Before this", "Rules"]);
  await expect(panel.getByRole("definition")).toHaveText([
    /^Hits and Gold: \d+ items$/,
    "First in line: it had rested the longest.",
    /^Its last turn was on \w+ \d+ \w+ \d{4} at \d\d:\d\d\.$/,
    "It broke none.",
  ]);
  // Nothing stood in its way; three others were next in line.
  await expect(panel.getByRole("list", { name: "Passed over" })).toHaveCount(0);
  await expect(panel.getByRole("list", { name: "Next in line" }).getByRole("listitem")).toHaveCount(3);
  await expect(panel).toContainText("As the generator recorded it when it made this pick.");
  await expect(panel.getByRole("link", { name: "Rules" })).toHaveAttribute("href", `/o/${scene.org.slug}/s/dune/rules`);
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  await expect(why).toHaveAttribute("aria-expanded", "false");

  // The same song is put by hand at the start of the hour after: an hour later, so within the 65 minutes.
  await page.goto(planOf(sixth));
  await expect(hour).toContainText(`${sixth.hh}:00–`);
  const opening = hour.getByRole("row").nth(4);
  const there = await saidOn(opening.getByRole("button", { name: /^Replace / }), "Replace");
  expect(there).not.toBe(title);
  await opening.getByRole("button", { name: `Replace ${there}`, exact: true }).click();
  const swap = hour.getByRole("form", { name: `Replace ${there}` });
  await search(swap, "Item").fill(title.toLowerCase());
  await swap
    .getByRole("list", { name: "Item: what the search found" })
    .getByRole("button")
    .filter({ has: page.getByText(title, { exact: true }) })
    .click();
  const [swapped] = await Promise.all([
    page.waitForResponse((reply) => reply.request().method() === "PATCH" && reply.url().includes("/schedule/entries/")),
    swap.getByRole("button", { name: "Put it there" }).click(),
  ]);
  expect(swapped.status()).toBe(200);
  await expect(swap).toHaveCount(0);
  await expect(opening).toContainText(title);
  await expect(opening.getByText("Placed by hand", { exact: true })).toBeVisible();
  // What a person put there says nothing about a rotation.
  await expect(opening.getByRole("button", { name: /^Why / })).toHaveCount(0);

  // Generated again, the hour before passes that song over and says which rule stopped it.
  await page.goto(planOf(fifth));
  await regenerateOpenHour(page);
  const other = await saidOn(why, "Why");
  expect(other).not.toBe(title);
  await why.click();
  const told = whyOf(page, other);
  await expect(told.getByRole("definition").nth(1)).toHaveText("Number 2 in line: 1 item had rested longer.");
  await expect(told.getByRole("definition").nth(3)).toHaveText("It broke none.");
  const passed = told.getByRole("list", { name: "Passed over" }).getByRole("listitem");
  await expect(passed).toHaveCount(1);
  await expect(passed).toContainText(title);
  await expect(passed).toContainText("Too close to the same title");
  await expect(told).toContainText("These had rested longer. A rule stopped each of them.");
  await expect(told.getByRole("list", { name: "Next in line" }).getByRole("listitem")).toHaveCount(3);
  await expect(told).toContainText("These would have played otherwise.");
  // The pick itself met the rules, as its badge says.
  await expect(song.getByText("Rules met", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1640 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "schedule-why-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "schedule-why-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // One thing is open under the plan at a time: the form that replaces the song takes the panel's place, and back.
  await song.getByRole("button", { name: `Replace ${other}`, exact: true }).click();
  await expect(told).toHaveCount(0);
  await expect(hour.getByRole("form", { name: `Replace ${other}` })).toBeVisible();
  await why.click();
  await expect(hour.getByRole("form")).toHaveCount(0);
  await expect(told).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // The station gets back the rules it had: no rule stands in the way of what the story plans next.
  await titlesApart(page, 0);
});

test("schedule: a viewer reads why a song was picked, on a phone too, and in an hour that is on air", async ({
  page,
}) => {
  const arranged = await programmeIsMade(page);
  const fifth = inBrussels(new Date(arranged.getTime() + 5 * 60 * 60 * 1000));
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${fifth.day}&hour=${fifth.hour}`);
  await signIn(page, scene.viewer, viewerPassword);
  const hour = openHour(page);
  await expect(hour).toContainText(`${fifth.hh}:00–`);
  // Nothing of the hour is theirs to change; why a pick is there is theirs to read.
  await expect(hour.getByRole("button", { name: /^(Replace|More for) / })).toHaveCount(0);
  await expect(hour.getByRole("button", { name: "Regenerate hour" })).toHaveCount(0);
  const why = hour.getByRole("row").nth(4).getByRole("button", { name: /^Why / });
  const said = await saidOn(why, "Why");
  await why.click();
  const panel = whyOf(page, said);
  await expect(panel.getByRole("list", { name: "Passed over" }).getByRole("listitem")).toHaveText([
    /Too close to the same title$/,
  ]);
  await expect(panel.getByRole("list", { name: "Next in line" }).getByRole("listitem")).toHaveCount(3);

  // On a phone the panel is as wide as the screen, and nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  await noOverflow(page);
  await panel.scrollIntoViewIfNeeded();
  await shot(page, "schedule-why-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // An hour on air stays as it is, and its picks still say why they are there.
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule`);
  await expect(hour).toContainText("This hour is on air and stays as it is planned.");
  const first = hour.getByRole("button", { name: /^Why / }).first();
  const playing = await saidOn(first, "Why");
  await first.click();
  await expect(whyOf(page, playing).getByRole("term")).toHaveText(["Picked from", "Its turn", "Before this", "Rules"]);
});

/** The rows of the library's list, without the row of headings. */
const itemRows = (page: Page) => page.getByRole("main").getByRole("table").locator("tbody").getByRole("row");
const itemRow = (page: Page, title: string) =>
  itemRows(page).filter({ has: page.getByRole("link", { name: title, exact: true }) });
const noOverflow = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
};

test("library: the items, found by words and narrowed by kind, category and what is wrong", async ({ page }) => {
  await programmeIsMade(page);
  // The library is the organisation's: the station that plays nothing yet shows the same one.
  await page.goto(`/o/${scene.org.slug}/s/polder/library`);
  await signIn(page, scene.owner, scene.password);
  const figures = page.getByRole("region", { name: "The library's audio" });
  await expect(figures.getByText("30", { exact: true })).toBeVisible();
  await expect(itemRows(page)).toHaveCount(30);
  await expect(page.getByText("1–30 of 30")).toBeVisible();
  await expect(itemRow(page, "Harbour Wall")).toContainText("The Tidelines");
  await expect(itemRow(page, "Harbour Wall")).toContainText("Gold");
  await expect(itemRow(page, "Harbour Wall")).toContainText("4:14");
  // A file with nothing wrong says so quietly; what is wrong stands out.
  await expect(itemRow(page, "Harbour Wall").getByText("Clean")).toBeVisible();
  await expect(itemRow(page, "Paper Boats").getByText("No audio")).toBeVisible();
  await expect(itemRow(page, "Windbreak").getByText("One side flipped")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1700 });
  await shot(page, "library-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "library-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Typing asks, a moment after the last key; nobody presses Enter.
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.fill("tidelines");
  await expect(itemRows(page)).toHaveCount(3);
  await expect(page).toHaveURL(/[?&]q=tidelines/);
  await expect(page.getByText("1–3 of 3")).toBeVisible();
  // The address says what is asked: a reload asks the same.
  await page.reload();
  await expect(search).toHaveValue("tidelines");
  await expect(itemRows(page)).toHaveCount(3);

  await page.getByRole("radio", { name: "Jingles" }).click();
  await expect(page.getByText("No item is like that")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Show everything" }).first().click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/library`);
  await expect(search).toHaveValue("");
  await expect(itemRows(page)).toHaveCount(30);

  await page.getByRole("radio", { name: "Jingles" }).click();
  await expect(itemRows(page)).toHaveCount(4);
  await expect(itemRow(page, "Time signal")).toContainText("0:05");
  await page.getByRole("radio", { name: "All" }).click();

  // A category is its own items and those of what lies below it.
  const categories = page.getByRole("navigation", { name: "Categories" });
  await categories.getByRole("link", { name: /^Music/ }).click();
  await expect(itemRows(page)).toHaveCount(24);
  await categories.getByRole("link", { name: /^Gold/ }).click();
  // One category is the open one, and only that one.
  await expect(categories.getByRole("link", { name: /^Gold/ })).toHaveAttribute("aria-current", /^(page|true)$/);
  await expect(categories.locator("[aria-current]")).toHaveCount(1);
  await expect(page.getByRole("table", { name: "Gold" })).toBeVisible();
  await expect(itemRows(page)).toHaveCount(9);

  // What is wrong, within what is asked for already.
  await page.getByRole("button", { name: "Which items show: Everything" }).click();
  await page.getByRole("menuitemradio", { name: "With a fault" }).click();
  await expect(itemRows(page)).toHaveCount(1);
  await expect(itemRow(page, "Deck Chairs").getByText("Low bit rate")).toBeVisible();
  await expect(itemRow(page, "Deck Chairs").getByText("Clipping")).toBeVisible();
  // A figure leads to the items it counts, in the whole library.
  await figures.getByRole("link", { name: "Show" }).first().click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/library?show=no-audio`);
  await expect(itemRows(page)).toHaveCount(1);
  await expect(itemRow(page, "Paper Boats")).toBeVisible();

  // On a phone the list keeps its titles and what is wrong; nothing sticks out at the side.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/o/${scene.org.slug}/s/polder/library`);
  await expect(itemRows(page)).toHaveCount(30);
  await noOverflow(page);
  await shot(page, "library-phone-light");
});

test("library: one item with its file, what is wrong with it and its cue points", async ({ page }) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/library?q=harbour`);
  await signIn(page, scene.viewer, viewerPassword);
  await itemRow(page, "Harbour Wall").getByRole("link", { name: "Harbour Wall" }).click();
  await expect(heading(page, "Harbour Wall")).toBeVisible();
  const about = page.getByRole("region", { name: "Harbour Wall" });
  await expect(about).toContainText("The Tidelines");
  await expect(about).toContainText("1980");
  await expect(about).toContainText("4:14");
  const file = page.getByRole("region", { name: "Audio file" });
  await expect(file.getByText("Clean")).toBeVisible();
  await expect(file).toContainText("MP3, 192 kbps, 44.1 kHz, stereo");
  await expect(file).toContainText("−11.0 LUFS");
  await expect(file).toContainText("6.2 MB");
  const cues = page.getByRole("table", { name: "Cue points" });
  await expect(cues.getByRole("row", { name: /^0:12\.3 Intro ends/ })).toBeVisible();
  await expect(cues.getByRole("row", { name: /^4:14\.3 Next starts/ })).toBeVisible();
  await expect(page.getByText("Somebody set them by hand.")).toBeVisible();
  // The sound of the file with a flag on each cue point; who only reads cannot move them.
  const sound = page.getByRole("group", { name: "The sound of Harbour Wall", exact: true });
  await expect(sound).toBeVisible();
  await expect(sound.getByText("Intro", { exact: true })).toBeVisible();
  await expect(sound.getByRole("slider")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Listen to Harbour Wall" })).toBeVisible();
  await expect(cues.getByRole("button", { name: /^Listen/ })).toHaveCount(4);
  await shot(page, "library-item-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "library-item-dark");
  await page.emulateMedia({ colorScheme: "light" });
  // Its category leads to the list of that category, and the trail back to the whole library.
  await about.getByRole("link", { name: "Gold" }).click();
  await expect(page).toHaveURL(/\/s\/dune\/library\?category=/);
  await expect(itemRows(page)).toHaveCount(9);

  // A file that plays and is heard to be wrong: each fault in a sentence.
  await itemRow(page, "Deck Chairs").getByRole("link", { name: "Deck Chairs" }).click();
  const wrong = page.getByRole("list", { name: "What is wrong with the file" });
  await expect(wrong.getByRole("listitem")).toHaveCount(2);
  await expect(wrong).toContainText("It is coded with few bits");
  await expect(page.getByRole("region", { name: "Audio file" })).toContainText("MP3, 96 kbps, 44.1 kHz, stereo");
  await expect(page.getByText("This item cannot go on air")).toHaveCount(0);
  await shot(page, "library-item-fault-light");

  // An item without a file cannot go on air, and says so.
  await page.getByRole("navigation", { name: "You are here" }).getByRole("link", { name: "Library" }).click();
  await page.getByRole("searchbox", { name: "Search the library" }).fill("paper boats");
  await itemRow(page, "Paper Boats").getByRole("link", { name: "Paper Boats" }).click();
  await expect(page.getByText("This item cannot go on air")).toBeVisible();
  await expect(page.getByText("No audio is stored for this item")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "library-item-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // An address that names no item of this library.
  await page.goto(`/o/${scene.org.slug}/s/dune/library/itm_00000000000000000000000000`);
  await expect(page.getByText("This item does not exist")).toBeVisible();
});

/** A key pressed several times, one after the other: each press moves what has the keyboard. */
async function pressTimes(page: Page, key: string, times: number): Promise<void> {
  for (let press = 0; press < times; press += 1) {
    // One after the other, as a person presses them.
    // oxlint-disable-next-line no-await-in-loop
    await page.keyboard.press(key);
  }
}

test("library: a cue point is moved on the sound of the file and saved, then moved back", async ({ page }) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/library?q=harbour`);
  await signIn(page, scene.owner, scene.password);
  await itemRow(page, "Harbour Wall").getByRole("link", { name: "Harbour Wall" }).click();
  const sound = page.getByRole("group", { name: "The sound of Harbour Wall", exact: true });
  const intro = sound.getByRole("slider", { name: "Intro ends", exact: true });
  await expect(intro).toHaveAttribute("aria-valuetext", "0:12.3");
  // Taken with the keyboard: a second later, ten steps of a tenth.
  await intro.focus();
  await pressTimes(page, "Shift+ArrowRight", 10);
  await expect(intro).toHaveAttribute("aria-valuetext", "0:13.3");
  await expect(page.getByText("Close up: six seconds around “Intro ends”")).toBeVisible();
  await expect(page.getByText(/^Moved: intro ends from 0:12\.3 to 0:13\.3/i)).toBeVisible();
  await shot(page, "library-item-cue-moved-light");
  await page.getByRole("button", { name: "Save the cue points" }).click();
  const cues = page.getByRole("table", { name: "Cue points" });
  await expect(cues.getByRole("row", { name: /^0:13\.3 Intro ends/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save the cue points" })).toHaveCount(0);

  // Back where it was, so that what plays later in these tests is as before.
  await page.reload();
  await expect(intro).toHaveAttribute("aria-valuetext", "0:13.3");
  await intro.focus();
  await pressTimes(page, "Shift+ArrowLeft", 10);
  await page.getByRole("button", { name: "Save the cue points" }).click();
  await expect(cues.getByRole("row", { name: /^0:12\.3 Intro ends/ })).toBeVisible();
  await expect(sound.getByRole("slider")).toHaveCount(4);

  // A flag stops at its neighbour: the start cannot pass the end of the intro.
  const start = sound.getByRole("slider", { name: "Start", exact: true });
  // On a page that was opened afresh, so that nothing read again after the save takes the keyboard away.
  await page.reload();
  await expect(start).toHaveAttribute("aria-valuetext", "0:00.3");
  await start.focus();
  await expect(page.getByText("Close up: six seconds around “Start”")).toBeVisible();
  await page.keyboard.press("PageUp");
  await expect(start).toHaveAttribute("aria-valuetext", "0:01.3");
  await pressTimes(page, "PageUp", 20);
  await expect(start).toHaveAttribute("aria-valuetext", "0:12.3");
  await page.getByRole("button", { name: "Put them back" }).click();
  await expect(page.getByRole("button", { name: "Save the cue points" })).toHaveCount(0);
});

/** What an item's page says of it: a fact by its label. */
const factOf = (page: Page, item: string, label: string) =>
  page
    .getByRole("region", { name: item, exact: true })
    .locator("dt")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("+ dd");

test("library: an item is added, changed, given cue points and put away, by who programmes a station", async ({
  page,
}) => {
  const arranged = await programmeIsMade(page);
  await happens(page, "library");
  await page.goto(`/o/${scene.org.slug}/s/dune/library`);
  await signIn(page, scene.owner, scene.password);
  await expect(itemRows(page)).toHaveCount(30);

  // A new item: what shows to be wrong is said before anything is sent.
  await page.getByRole("link", { name: "New item" }).click();
  await expect(heading(page, "New item")).toBeVisible();
  const form = page.getByRole("form", { name: "New item" });
  await form.getByRole("button", { name: "Add the item" }).click();
  await expect(form.getByRole("alert")).toHaveText("Give it a title.");
  await form.getByLabel("Title").fill("Lantern Street");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(form.getByLabel("Kind")).toHaveValue("song");
  // Each artist has a field of their own, first-named first. Another spelling of an artist the
  // library has is that artist; a name it does not have becomes a new one.
  await form.getByLabel("Artist", { exact: true }).fill("the tidelines");
  await form.getByRole("button", { name: "Add an artist" }).click();
  await form.getByRole("textbox", { name: "Artist 2" }).fill("Nora Quay");
  await form.getByRole("button", { name: "Add an artist" }).click();
  await form.getByRole("textbox", { name: "Artist 3" }).fill("Somebody else");
  await form.getByRole("button", { name: "Remove artist 3" }).click();
  await expect(form.getByRole("textbox", { name: "Artist 3" })).toHaveCount(0);
  await form.getByLabel("Year").fill("87");
  await form.getByLabel("Album").fill("Night Ferry");
  await form.getByRole("checkbox", { name: "Gold" }).check();
  await form.getByLabel("Plays in").selectOption({ label: "Evenings" });
  await form.getByLabel("Mood").selectOption({ label: "Calm" });
  await form.getByRole("button", { name: "Add the item" }).click();
  await expect(form.getByRole("alert")).toHaveText("A year is four digits, such as 1987.");
  await form.getByLabel("Year").fill("1987");
  await shot(page, "library-new-light");
  await form.getByRole("button", { name: "Add the item" }).click();

  // It opens as the item it became, without audio: it cannot go on air yet.
  await expect(heading(page, "Lantern Street")).toBeVisible();
  await expect(page).toHaveURL(/\/s\/dune\/library\/itm_/);
  await expect(factOf(page, "Lantern Street", "Artists")).toHaveText("The Tidelines, Nora Quay");
  await expect(factOf(page, "Lantern Street", "Category")).toHaveText("Gold");
  await expect(factOf(page, "Lantern Street", "Year")).toHaveText("1987");
  await expect(factOf(page, "Lantern Street", "Album")).toHaveText("Night Ferry");
  await expect(factOf(page, "Lantern Street", "Plays in")).toHaveText("Evenings");
  await expect(factOf(page, "Lantern Street", "Mood")).toHaveText("Calm");
  await expect(page.getByText("This item cannot go on air")).toBeVisible();
  await expect(page.getByText("No audio is stored for this item")).toBeVisible();

  // Changing it: the form starts from the item, and one thing is open at a time.
  const about = page.getByRole("region", { name: "Lantern Street", exact: true });
  await about.getByRole("button", { name: "Change" }).click();
  await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change the cue points" })).toHaveCount(0);
  const change = page.getByRole("form", { name: "Change Lantern Street" });
  await expect(change.getByLabel("Title")).toHaveValue("Lantern Street");
  await expect(change.getByRole("textbox", { name: "Artist 1" })).toHaveValue("The Tidelines");
  await expect(change.getByRole("textbox", { name: "Artist 2" })).toHaveValue("Nora Quay");
  await expect(change.getByRole("checkbox", { name: "Gold" })).toBeChecked();
  await expect(change.getByLabel("Plays in")).toHaveValue(/^dpt_/);
  await shot(page, "library-item-change-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "library-item-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "library-item-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  // Left as it is, nothing changes.
  await change.getByLabel("Title").fill("Something else");
  await change.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(heading(page, "Lantern Street")).toBeVisible();

  await about.getByRole("button", { name: "Change" }).click();
  await change.getByLabel("Title").fill("Lantern Row");
  await change.getByRole("button", { name: "Remove artist 2" }).click();
  await change.getByLabel("Kind").selectOption({ label: "Promo" });
  await change.getByLabel("Code").fill("LS-1");
  await change.getByRole("checkbox", { name: "Gold" }).uncheck();
  await change.getByRole("checkbox", { name: "Hits" }).check();
  await change.getByLabel("Plays in").selectOption({ label: "Any hour" });
  await change.getByLabel("Mood").selectOption({ label: "Bright" });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(heading(page, "Lantern Row")).toBeVisible();
  const row = page.getByRole("region", { name: "Lantern Row", exact: true });
  await expect(row.getByText("Promo", { exact: true })).toBeVisible();
  await expect(factOf(page, "Lantern Row", "Artist")).toHaveText("The Tidelines");
  await expect(factOf(page, "Lantern Row", "Category")).toHaveText("Hits");
  await expect(factOf(page, "Lantern Row", "Code")).toHaveText("LS-1");
  await expect(factOf(page, "Lantern Row", "Mood")).toHaveText("Bright");
  await expect(factOf(page, "Lantern Row", "Plays in")).toHaveCount(0);
  // What was not touched stays.
  await expect(factOf(page, "Lantern Row", "Album")).toHaveText("Night Ferry");

  // Cue points are places in the file, typed as minutes and seconds.
  await page.getByRole("button", { name: "Change the cue points" }).click();
  const cues = page.getByRole("form", { name: "Cue points of Lantern Row" });
  await expect(cues).toContainText("How long the file is, is not known.");
  await cues.getByLabel("Start", { exact: true }).fill("0:01");
  await cues.getByLabel("Intro ends").fill("soon");
  await cues.getByLabel("Next starts").fill("3:45");
  await cues.getByLabel("End", { exact: true }).fill("3:40");
  await cues.getByRole("button", { name: "Save" }).click();
  await expect(cues.getByRole("alert")).toHaveText([
    "Write a place in the file, such as 3:25 or 3:25.4.",
    "This lies after the end.",
  ]);
  await shot(page, "library-item-cues-light");
  await cues.getByLabel("Intro ends").fill("0:12,5");
  await cues.getByLabel("Next starts").fill("3:38");
  await cues.getByRole("button", { name: "Save" }).click();
  const points = page.getByRole("table", { name: "Cue points" });
  await expect(points.locator("tbody").getByRole("row")).toHaveText([
    /^0:01\.0Start/,
    /^0:12\.5Intro ends/,
    /^3:38\.0Next starts/,
    /^3:40\.0End/,
  ]);
  await expect(page.getByText("Somebody set them by hand.")).toBeVisible();
  // From where it starts to where the next item takes over.
  await expect(factOf(page, "Lantern Row", "On air for")).toHaveText("3:37");

  // Put away, it plays nowhere and leaves the list; it is brought back from the same page.
  await row.getByRole("button", { name: "Archive" }).click();
  const asked = page.getByRole("region", { name: 'Archive "Lantern Row"?' });
  await expect(asked).toContainText("It keeps its file and can be brought back.");
  await asked.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(asked).toHaveCount(0);
  await row.getByRole("button", { name: "Archive" }).click();
  await asked.getByRole("button", { name: "Archive it" }).click();
  await expect(page.getByText("This item is archived")).toBeVisible();
  await expect(row.getByRole("button", { name: "Bring back" })).toBeVisible();
  await page.getByRole("navigation", { name: "You are here" }).getByRole("link", { name: "Library" }).click();
  await expect(itemRows(page)).toHaveCount(30);
  await page.getByRole("searchbox", { name: "Search the library" }).fill("lantern");
  await expect(page.getByText("No item is like that")).toBeVisible();

  // A file's length is the limit of its cue points, where it is known.
  await page.getByRole("searchbox", { name: "Search the library" }).fill("harbour wall");
  await itemRow(page, "Harbour Wall").getByRole("link", { name: "Harbour Wall" }).click();
  await page.getByRole("button", { name: "Change the cue points" }).click();
  const wall = page.getByRole("form", { name: "Cue points of Harbour Wall" });
  await expect(wall).toContainText("The file is 4:17.3 long.");
  await expect(wall.getByLabel("Intro ends")).toHaveValue("0:12.3");
  await wall.getByLabel("End", { exact: true }).fill("5:00");
  await wall.getByRole("button", { name: "Save" }).click();
  await expect(wall.getByRole("alert")).toHaveText("The file ends at 4:17.3.");
  await wall.getByRole("button", { name: "Leave them as they are" }).click();
  await expect(
    page.getByRole("table", { name: "Cue points" }).getByRole("row", { name: /^4:17\.3 End/ }),
  ).toBeVisible();

  // A song that an hour has planned is put away: the hour says it will not play, and has it
  // again once the song is brought back.
  const next = inBrussels(arranged);
  const hourOfTheSong = `/o/${scene.org.slug}/s/dune/schedule?day=${next.day}&hour=${next.hour}`;
  const itsPage = page.url();
  const song = page.getByRole("region", { name: "Harbour Wall", exact: true });
  await song.getByRole("button", { name: "Archive" }).click();
  const away = page.getByRole("region", { name: 'Archive "Harbour Wall"?' });
  await expect(away).toContainText("an hour or an ad break that already has it goes on without it");
  await away.getByRole("button", { name: "Archive it" }).click();
  await expect(page.getByText("This item is archived")).toBeVisible();
  await page.goto(hourOfTheSong);
  await expect(planRow(page, "Harbour Wall").getByText("Archived", { exact: true })).toBeVisible();
  await expect(
    openHour(page)
      .getByRole("list", { name: "To look at in this hour" })
      .getByRole("listitem")
      .filter({ hasText: "Harbour Wall" }),
  ).toHaveText(
    `“Harbour Wall” at ${next.hh}:20:34 will not play: it is archived in the library. The box goes on with what follows.`,
  );
  await shot(page, "schedule-put-away-light");
  await page.goto(itsPage);
  await song.getByRole("button", { name: "Bring back" }).click();
  await page
    .getByRole("region", { name: 'Bring "Harbour Wall" back?' })
    .getByRole("button", { name: "Bring it back" })
    .click();
  await expect(page.getByText("This item is archived")).toHaveCount(0);
  await expect(song.getByRole("button", { name: "Archive" })).toBeVisible();
  await page.goto(hourOfTheSong);
  await expect(planRow(page, "Harbour Wall")).toContainText(`${next.hh}:20:34`);
  await expect(openHour(page).getByText("Archived", { exact: true })).toHaveCount(0);
});

test("library: an item's audio is sent in from this computer, and replaced after saying what becomes of its cue points", async ({
  page,
}) => {
  await programmeIsMade(page);
  // The item of the test before this one: put away, with cue points set by hand and no file.
  await page.goto(`/o/${scene.org.slug}/s/dune/library?show=archived`);
  await signIn(page, scene.owner, scene.password);
  await itemRow(page, "Lantern Row").getByRole("link", { name: "Lantern Row" }).click();
  await expect(heading(page, "Lantern Row")).toBeVisible();
  const file = page.getByRole("region", { name: "Audio file" });
  const points = page.getByRole("region", { name: "Cue points" });
  await expect(file.getByText("No audio is stored for this item")).toBeVisible();

  // A first file. Nothing is sent without one, and one thing is open at a time.
  await file.getByRole("button", { name: "Upload a file" }).click();
  await expect(page.getByRole("button", { name: "Change the cue points" })).toHaveCount(0);
  const form = page.getByRole("form", { name: "Audio for Lantern Row" });
  const audio = form.getByLabel("Audio file for Lantern Row");
  await expect(form).toContainText("The cue points it has stay as they are.");
  await form.getByRole("button", { name: "Send it in" }).click();
  await expect(form.getByRole("alert")).toHaveText("Choose the audio file to upload.");
  // A page saved under a song's name: what is in a file only the API can tell, and it says so.
  await audio.setInputFiles(fileOf("lantern row.mp3", "audio/mpeg", "<html><body>Sign in to download</body></html>"));
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "Send it in" }).click();
  await expect(form.getByRole("alert")).toHaveText("The file holds no audio that Tinbox can play.");
  await shot(page, "library-item-audio-light");
  await form.getByRole("button", { name: "Not now" }).click();
  await expect(file.getByText("No audio is stored for this item")).toBeVisible();

  // The file is measured and stored, and the item plays it. Its cue points were set for a
  // recording of three minutes forty and the file is two seconds long: the page says so, and
  // the item is on air for no longer than a box will play it.
  // The file goes to the bucket itself, past the API, as where Tinbox is deployed (a stand-in
  // here): the page may send there, and the bucket answers the page.
  const sent: string[] = [];
  const noteSent = (request: Request): void => {
    if (request.method() === "PUT") sent.push(new URL(request.url()).origin);
  };
  page.on("request", noteSent);
  const take = fileOf("lantern row.mp3", "audio/mpeg", "audio: lantern row");
  await file.getByRole("button", { name: "Upload a file" }).click();
  await audio.setInputFiles(take);
  await form.getByRole("button", { name: "Send it in" }).click();
  await expect(file.getByText("The file is stored, and the item plays it from now on: 0:01 on air.")).toBeVisible();
  page.off("request", noteSent);
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toBe(new URL(page.url()).origin);
  await expect(factOf(page, "Audio file", "Length")).toHaveText("0:02");
  await expect(factOf(page, "Lantern Row", "On air for")).toHaveText("0:01");
  await expect(page.getByText("This item cannot go on air")).toHaveCount(0);
  await expect(points.getByText("These do not fit the file")).toBeVisible();
  await expect(points).toContainText(
    "The file is 0:02.0 long and 3 of them lie past its end, so they were set for another recording.",
  );
  await expect(points.getByText("Somebody set them by hand.")).toBeVisible();
  await shot(page, "library-item-audio-sent-light");

  // Another file for an item whose cue points a person set: what becomes of them is asked.
  await file.getByRole("button", { name: "Replace the file" }).click();
  await expect(file.getByText("The file is stored")).toHaveCount(0);
  const choice = form.getByLabel("Its cue points");
  await expect(choice).toHaveValue("");
  await audio.setInputFiles(take);
  await form.getByRole("button", { name: "Send it in" }).click();
  await expect(form.getByRole("alert")).toHaveText("Say what happens to the cue points.");
  // The very file it has, with its cue points kept: nothing changes.
  await choice.selectOption({ label: "Keep them: it is the same recording" });
  await form.getByRole("button", { name: "Send it in" }).click();
  await expect(file.getByText("The item plays this very file already, so nothing changed.")).toBeVisible();
  await expect(points.getByText("Somebody set them by hand.")).toBeVisible();

  await file.getByRole("button", { name: "Replace the file" }).click();
  await audio.setInputFiles(fileOf("lantern row (single).mp3", "audio/mpeg", "audio: lantern row, the single"));
  await choice.selectOption({ label: "Measure them from the new file" });
  await shot(page, "library-item-audio-replace-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "library-item-audio-replace-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "library-item-audio-replace-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await form.getByRole("button", { name: "Send it in" }).click();
  await expect(file.getByText("The file is stored, and the item plays it from now on: 0:01 on air.")).toBeVisible();
  await expect(points.getByText("These do not fit the file")).toHaveCount(0);
  await expect(points.getByText("Tinbox measured them from the file.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Cue points" }).locator("tbody").getByRole("row")).toHaveText([
    /^0:00\.2Start/,
    /^0:01\.6Next starts/,
    /^0:01\.8End/,
  ]);

  // What Tinbox measured it measures again from the next file: nothing is asked.
  await file.getByRole("button", { name: "Replace the file" }).click();
  await expect(choice).toHaveCount(0);
  await expect(form).toContainText("Its cue points were measured, and are measured again from this file.");
  await form.getByRole("button", { name: "Leave the file as it is" }).click();
  await expect(factOf(page, "Audio file", "Length")).toHaveText("0:02");
});

test("library: who does not programme a station reads the library and changes nothing", async ({ page }) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/library?q=harbour`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(itemRows(page)).toHaveCount(1);
  await expect(page.getByRole("link", { name: "New item" })).toHaveCount(0);
  await itemRow(page, "Harbour Wall").getByRole("link", { name: "Harbour Wall" }).click();
  await expect(heading(page, "Harbour Wall")).toBeVisible();
  await expect(page.getByRole("table", { name: "Cue points" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Change/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replace the file" })).toHaveCount(0);
  // The address of the form says whose it is.
  await page.goto(`/o/${scene.org.slug}/s/dune/library/new`);
  await expect(heading(page, "New item")).toBeVisible();
  await expect(page.getByText("Adding to the library is not yours")).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  await shot(page, "library-new-viewer-light");
  await page.getByRole("link", { name: "Open the library" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/library`);
});

/** The rows of a table by its name, without the row of headings. */
const rowsOf = (page: Page, table: string | RegExp) =>
  page.getByRole("table", { name: table }).locator("tbody").getByRole("row");
const menu = (page: Page) => page.getByRole("navigation", { name: "Main" });
const clocksAndWeek = (page: Page) => page.getByRole("navigation", { name: "Clocks and the week" });

test("clocks: the station's clocks, and one clock place by place as it lies in the hour", async ({ page }) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/on-air`);
  await signIn(page, scene.viewer, viewerPassword);
  await menu(page).getByRole("link", { name: "Clocks" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/clocks`);
  await expect(heading(page, "Clocks")).toBeVisible();
  await expect(clocksAndWeek(page).getByRole("link", { name: /^Clocks/ })).toHaveAttribute("aria-current", "page");
  await expect(clocksAndWeek(page).getByRole("link", { name: "Week" })).not.toHaveAttribute("aria-current");

  // The clocks, each with where it plays; the first that is in use is open.
  const clocks = page.getByRole("navigation", { name: "Clocks of the station" }).getByRole("link");
  await expect(clocks).toHaveCount(3);
  await expect(clocks.nth(0)).toContainText("Daytime");
  await expect(clocks.nth(0)).toContainText("144 hours a week");
  await expect(clocks.nth(0)).toHaveAttribute("aria-current", "true");
  await expect(clocks.nth(1)).toContainText("24 hours a week");
  await expect(clocks.nth(2)).toContainText("Archived");
  await expect(clocks.nth(2)).toContainText("1 to look at");

  const daytime = page.getByRole("region", { name: "The clock Daytime" });
  await expect(daytime).toContainText("144 hours a week · 21 places");
  await expect(daytime).toContainText("the whole hour");
  await expect(daytime).toContainText("19 / 21");
  const places = rowsOf(page, "The places of Daytime");
  await expect(places).toHaveCount(21);
  await expect(places.nth(0)).toContainText("00:00");
  await expect(places.nth(0)).toContainText("Time signal");
  await expect(places.nth(0)).toContainText("Fixed at 00:00");
  await expect(places.nth(1)).toContainText("News");
  await expect(places.nth(1)).toContainText("3:05");
  await expect(places.nth(2)).toContainText("After the news");
  // A slot says what it picks from, how much there is, and how long one usually is.
  await expect(places.nth(3)).toContainText("04:13");
  await expect(places.nth(3)).toContainText("Pick from Gold or Hits");
  await expect(places.nth(3)).toContainText("23 songs to pick from");
  await expect(places.nth(3)).toContainText("~3:49");
  // Eight songs are listed before the ident on the half hour; the eighth waits in reserve.
  await expect(places.nth(10).getByText("Reserve")).toBeVisible();
  await expect(places.nth(11)).toContainText("30:00");
  await expect(places.nth(11)).toContainText("Station ident");
  await expect(daytime).toContainText("2 places stand in reserve");
  await expect(daytime.getByText(/to look at in this clock/)).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1300 });
  await shot(page, "clocks-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "clocks-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Another clock: the address names it, so it can be sent to somebody.
  await clocks.nth(1).click();
  await expect(page).toHaveURL(/\/s\/dune\/clocks\?clock=clk_/);
  const night = page.getByRole("region", { name: "The clock Night" });
  await expect(night).toContainText("24 hours a week · 19 places");
  await expect(clocks.nth(1)).toHaveAttribute("aria-current", /^(page|true)$/);
  await expect(page.getByRole("navigation", { name: "Clocks of the station" }).locator("[aria-current]")).toHaveCount(
    1,
  );
  // Its ident waits for the song on air at the half hour.
  const ident = rowsOf(page, "The places of Night").filter({ hasText: "Station ident" });
  await expect(ident).toContainText("30:56");
  await expect(ident.getByText("Soft at 30:00")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "The clock Night" })).toBeVisible();
  // The tab stays the page that shows, whichever clock is open.
  await expect(clocksAndWeek(page).getByRole("link", { name: /^Clocks/ })).toHaveAttribute("aria-current", "page");

  // A clock that is put away says so, and what is wrong with it.
  await clocks.nth(2).click();
  const old = page.getByRole("region", { name: "The clock Old breakfast" });
  await expect(old).toContainText("This clock is archived.");
  await expect(old.getByRole("list", { name: "To look at in this clock" }).getByRole("listitem")).toHaveText([
    "The places end about 33:56 before the hour does, at 26:04.",
  ]);
  await shot(page, "clocks-short-light");

  // On a phone the list is a few rows high and the table keeps what matters; nothing sticks out at the side.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks`);
  await expect(rowsOf(page, "The places of Daytime")).toHaveCount(21);
  await noOverflow(page);
  await shot(page, "clocks-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // An address that names no clock of this station opens the first one.
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks?clock=clk_00000000000000000000000000`);
  await expect(page.getByRole("region", { name: "The clock Daytime" })).toBeVisible();

  // Who does not programme the station reads the clocks and changes nothing; the form's address says whose it is.
  await expect(page.getByRole("link", { name: "New clock" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(0);
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks/new`);
  await expect(heading(page, "New clock")).toBeVisible();
  await expect(page.getByText("Making clocks is not yours")).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  await shot(page, "clock-new-viewer-light");
  await page.getByRole("link", { name: "Open the clocks" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/clocks`);

  // The week is theirs to read as well: the days are counted, and nothing offers to change them.
  await clocksAndWeek(page).getByRole("link", { name: "Week" }).click();
  await expect(rowsOf(page, "The days a week is made of")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Days" }).getByText("2", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Change|Remove|Take|New day|Add a special day)/ })).toHaveCount(0);

  // So are the rules: nothing offers to change them.
  await menu(page).getByRole("link", { name: "Rules" }).click();
  await expect(rowsOf(page, "The rules Radio Dune picks its songs by")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Change the rules" })).toHaveCount(0);
  await expect(rowsOf(page, "How Radio Dune's box plays")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Change how it plays" })).toHaveCount(0);
});

test("clocks: the week hour by hour, the days it is made of and the special days", async ({ page }) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks`);
  await signIn(page, scene.owner, scene.password);
  await clocksAndWeek(page).getByRole("link", { name: "Week" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/clocks/week`);
  await expect(heading(page, "Week")).toBeVisible();
  await expect(clocksAndWeek(page).getByRole("link", { name: "Week" })).toHaveAttribute("aria-current", "page");
  await expect(clocksAndWeek(page).getByRole("link", { name: /^Clocks/ })).not.toHaveAttribute("aria-current");

  // Monday to Sunday beside each other, each with its day; the hours below each other.
  const week = page.getByRole("table", { name: "Which clock plays in which hour of the week" });
  const days = week.getByRole("columnheader");
  await expect(days).toHaveCount(8);
  await expect(days.nth(1)).toContainText("Monday");
  await expect(days.nth(1)).toContainText("Weekday");
  await expect(days.nth(6)).toContainText("Saturday");
  await expect(days.nth(6)).toContainText("Weekend");
  await expect(rowsOf(page, "Which clock plays in which hour of the week")).toHaveCount(24);
  // A weekday is one clock all day; a weekend day is the night, the day and the night again.
  const midnight = rowsOf(page, "Which clock plays in which hour of the week").first();
  await expect(midnight.getByRole("cell")).toHaveCount(8);
  await expect(midnight.getByRole("cell").nth(1)).toContainText("Daytime");
  await expect(midnight.getByRole("cell").nth(1)).toContainText("00 to 24");
  await expect(midnight.getByRole("cell").nth(6)).toContainText("Night");
  await expect(midnight.getByRole("cell").nth(6)).toContainText("00 to 07");
  const seven = rowsOf(page, "Which clock plays in which hour of the week").nth(7);
  await expect(seven.getByRole("cell")).toHaveCount(3);
  await expect(seven.getByRole("cell").nth(1)).toContainText("07 to 19");
  await expect(page.getByText(/of the week ha(s|ve) no clock/)).toHaveCount(0);

  const made = rowsOf(page, "The days a week is made of");
  await expect(made).toHaveCount(2);
  await expect(made.nth(0)).toContainText("Weekday");
  await expect(made.nth(0)).toContainText("Monday to Friday");
  await expect(made.nth(1)).toContainText("Saturday and Sunday, and 1 special day");
  await expect(made.nth(1)).toContainText("Night 00 to 07 · Daytime 07 to 19 · Night 19 to 24");
  // The story starts on a Monday: the special day is the Friday of the week after.
  const special = rowsOf(page, "Days that play another day than their weekday's");
  await expect(special).toHaveCount(1);
  await expect(special).toContainText(/^Fri \d{1,2} \w{3} \d{4}/);
  await expect(special).toContainText("Weekend");
  await page.setViewportSize({ width: 1440, height: 1500 });
  await shot(page, "week-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A clock in the timetable leads to that clock.
  await midnight.getByRole("cell").nth(6).getByRole("link", { name: "Night" }).click();
  await expect(page).toHaveURL(/\/s\/dune\/clocks\?clock=clk_/);
  await expect(page.getByRole("region", { name: "The clock Night" })).toBeVisible();

  // On a phone the timetable scrolls inside its panel; the page does not.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks/week`);
  await expect(rowsOf(page, "Which clock plays in which hour of the week")).toHaveCount(24);
  await noOverflow(page);
  await shot(page, "week-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A station that has nothing yet says so on both pages.
  await page.goto(`/o/${scene.org.slug}/s/polder/clocks`);
  await expect(page.getByText("This station has no clocks yet")).toBeVisible();
  await shot(page, "clocks-empty-light");
  await clocksAndWeek(page).getByRole("link", { name: "Week" }).click();
  await expect(page.getByText("No day is set up yet")).toBeVisible();
});

/** One place of a clock's form, by its number. */
const placeOf = (within: Locator, number: number) =>
  within.getByRole("group", { name: `Place ${number}`, exact: true });

/** The field that searches the library for an item. What it found is named after it, so it is asked for by what it is. */
const search = (within: Locator, name: string) => within.getByRole("searchbox", { name, exact: true });

/** What a clock's sketch says there is to look at, one item each. */
const toLookAt = (within: Locator) =>
  within.getByRole("list", { name: "To look at in this clock" }).getByRole("listitem");

test("clocks: a clock is made place by place with its hour sketched as it grows, changed and put away, by who programmes the station", async ({
  page,
}) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("link", { name: "New clock" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/clocks/new`);
  await expect(heading(page, "New clock")).toBeVisible();
  const form = page.getByRole("form", { name: "New clock" });
  const place = placeOf;

  // Nothing yet: the sketch says so, and what is missing is said before anything is sent.
  await expect(toLookAt(form)).toHaveText(["This clock has no places yet, so an hour with it stays empty."]);
  await form.getByRole("button", { name: "Make the clock" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "Give the clock a name." })).toBeVisible();
  await form.getByLabel("Name").fill("Daytime");

  // The news on the hour: a place is not in the sketch until everything of it is chosen.
  await form.getByRole("button", { name: "A bulletin" }).click();
  await expect(place(form, 1)).toContainText("Not in the sketch yet");
  await place(form, 1).getByLabel("Feed").selectOption({ label: "News" });
  await place(form, 1).getByLabel("Starts").selectOption({ label: "At a fixed time" });
  await place(form, 1).getByLabel("At").fill("0");
  await expect(place(form, 1)).toContainText("00:00");
  await expect(place(form, 1)).toContainText("3:05");
  await expect(place(form, 1).getByText("Fixed at 00:00")).toBeVisible();

  // The break after it, and a slot for the hits alone: no clock picks from them yet, so the API counts them.
  await form.getByRole("button", { name: "An ad break" }).click();
  await place(form, 2).getByLabel("Break type").selectOption({ label: "After the news" });
  await expect(place(form, 2)).toContainText("03:05");
  await form.getByRole("button", { name: "A slot" }).click();
  // A category is said with what it lies under.
  await place(form, 3).getByLabel("Picks from").selectOption({ label: "Music / Hits" });
  await expect(place(form, 3)).toContainText("04:08");
  await expect(place(form, 3)).toContainText("~3:44");
  await expect(place(form, 3)).toContainText("14 songs to pick from");
  // From Gold as well: what it picks from grows, and a song is usually a little longer.
  await place(form, 3).getByRole("button", { name: "Pick from another category as well" }).click();
  await place(form, 3).getByLabel("Or from").selectOption({ label: "Music / Gold" });
  await expect(place(form, 3)).toContainText("23 songs to pick from");
  await expect(place(form, 3)).toContainText("~3:49");

  // The ident on the half hour is found by searching the library.
  await form.getByRole("button", { name: "An item" }).click();
  await search(place(form, 4), "Item").fill("ident");
  const found = place(form, 4).getByRole("list", { name: "Item: what the search found" }).getByRole("button");
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("Station ident");
  await found.click();
  await expect(place(form, 4)).toContainText("Station ident");
  await expect(place(form, 4)).toContainText("Jingle · 0:05");
  await place(form, 4).getByLabel("Starts").selectOption({ label: "At a fixed time" });
  // A time that cannot be read is said when the clock is sent, and nothing is sent.
  await place(form, 4).getByLabel("At").fill("half past");
  await form.getByRole("button", { name: "Make the clock" }).click();
  await expect(place(form, 4).getByRole("alert")).toHaveText("Write a place in the hour, such as 30:00.");
  await expect(form.getByText("Not saved yet")).toBeVisible();
  await place(form, 4).getByLabel("At").fill("30:00");
  await expect(form.getByText("Not saved yet")).toHaveCount(0);
  await expect(place(form, 4).getByText("Fixed at 30:00")).toBeVisible();

  // The hour as this clock would lie: what it fills, and what is left open.
  await expect(form).toContainText("4 / 4");
  await expect(toLookAt(form)).toHaveText([
    "About 22:03 is open before “Station ident” at 30:00: nothing is listed to play there.",
    "The places end about 29:55 before the hour does, at 30:05.",
  ]);

  // A place is moved, and one too many is taken away again.
  await form.getByRole("button", { name: "Move place 3 up" }).click();
  await expect(place(form, 2).getByLabel("Picks from")).toBeVisible();
  await expect(place(form, 2)).toContainText("03:05");
  await expect(place(form, 3).getByLabel("Break type")).toHaveValue(/^brk_/);
  await expect(place(form, 3)).toContainText("06:54");
  await expect(form.getByRole("button", { name: "Move place 1 up" })).toBeDisabled();
  await expect(form.getByRole("button", { name: "Move place 4 down" })).toBeDisabled();
  await form.getByRole("button", { name: "A slot" }).click();
  await expect(place(form, 5)).toContainText("Not in the sketch yet");
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "clock-new-light");
  await form.getByRole("button", { name: "Remove place 5" }).click();
  await expect(place(form, 5)).toHaveCount(0);

  // A name another clock has is the API's to refuse, and is said at the name.
  await form.getByRole("button", { name: "Make the clock" }).click();
  await expect(form.getByRole("alert")).toHaveText("This name is in use already at this station.");
  await form.getByLabel("Name").fill("Sunday morning");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "Make the clock" }).click();

  // It opens as the clock it became, in no day yet.
  await expect(page).toHaveURL(/\/s\/dune\/clocks\?clock=clk_/);
  const made = page.getByRole("region", { name: "The clock Sunday morning" });
  await expect(made).toContainText("In no day · 4 places");
  const places = rowsOf(page, "The places of Sunday morning");
  await expect(places).toHaveCount(4);
  await expect(places.nth(1)).toContainText("Pick from Gold or Hits");
  await expect(places.nth(2)).toContainText("06:54");
  await expect(places.nth(3)).toContainText("Fixed at 30:00");
  const clocks = page.getByRole("navigation", { name: "Clocks of the station" }).getByRole("link");
  await expect(clocks).toHaveCount(4);
  await expect(clocks.filter({ hasText: "Sunday morning" })).toHaveAttribute("aria-current", /^(page|true)$/);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Changed: the form opens on the clock as it is, in its own panel.
  await made.getByRole("button", { name: "Change" }).click();
  const change = page.getByRole("form", { name: "Change Sunday morning" });
  await expect(change.getByLabel("Name")).toHaveValue("Sunday morning");
  await expect(change).toContainText("No day of the week plays this clock, so no hour changes with it.");
  await expect(place(change, 4).getByLabel("At")).toHaveValue("30:00");
  await expect(made.getByRole("button", { name: "Archive" })).toHaveCount(0);
  // The slot picks from Gold alone, the ident waits for the song on air, and another item is chosen and let go.
  await place(change, 2).getByRole("button", { name: "Do not pick from Hits" }).click();
  await expect(place(change, 2)).toContainText("9 songs to pick from");
  await place(change, 4).getByLabel("Starts").selectOption({ label: "At a soft time" });
  await expect(place(change, 4).getByText("Soft at 30:00")).toBeVisible();
  await place(change, 4).getByRole("button", { name: "Choose another" }).click();
  await search(place(change, 4), "Item: choose another").fill("no such thing");
  await expect(place(change, 4)).toContainText("Nothing in the library matches “no such thing”.");
  await place(change, 4).getByRole("button", { name: "Keep “Station ident”" }).click();
  await expect(search(place(change, 4), "Item: choose another")).toHaveCount(0);
  // Enter in the search never sends the form around it: with several items found it does nothing,
  // with one it takes that one.
  await place(change, 4).getByRole("button", { name: "Choose another" }).click();
  const others = place(change, 4).getByRole("list", { name: "Item: what the search found" }).getByRole("button");
  await search(place(change, 4), "Item: choose another").fill("tidelines");
  await expect(others).toHaveCount(3);
  await search(place(change, 4), "Item: choose another").press("Enter");
  await expect(others).toHaveCount(3);
  await expect(change.getByRole("button", { name: "Save" })).toBeEnabled();
  await search(place(change, 4), "Item: choose another").fill("time signal");
  await expect(others).toHaveCount(1);
  await expect(others).toContainText("Time signal");
  await search(place(change, 4), "Item: choose another").press("Enter");
  await expect(place(change, 4)).toContainText("Time signal");
  await expect(search(place(change, 4), "Item: choose another")).toHaveCount(0);
  // A fixed start before another must come first in the hour: said here, before the API would.
  await change.getByRole("button", { name: "An ad break" }).click();
  await place(change, 5).getByLabel("Break type").selectOption({ label: "After the news" });
  await place(change, 5).getByLabel("Starts").selectOption({ label: "At a fixed time" });
  await place(change, 5).getByLabel("At").fill("15");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(place(change, 5).getByRole("alert")).toHaveText(
    "This must be later than 30:00, the start that is set before it.",
  );
  await place(change, 5).getByLabel("At").fill("45:00");
  await expect(place(change, 5)).toContainText("45:00");
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "clock-change-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "clock-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  // On a phone the fields of a place stand below each other, and nothing sticks out at the side.
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "clock-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);
  await expect(made).toContainText("In no day · 5 places");
  await expect(places.nth(1)).toContainText("Pick from Gold");
  await expect(places.nth(1)).not.toContainText("Hits");
  await expect(places.nth(3).getByText("Soft at 30:00")).toBeVisible();
  await expect(places.nth(3)).toContainText("Time signal");
  await expect(places.nth(4)).toContainText("After the news");
  await expect(places.nth(4).getByText("Fixed at 45:00")).toBeVisible();

  // A form that is left changes nothing.
  await made.getByRole("button", { name: "Change" }).click();
  await change.getByLabel("Name").fill("Something else");
  await change.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(change).toHaveCount(0);
  await expect(page.getByRole("region", { name: "The clock Sunday morning" })).toBeVisible();

  // Put away, after being asked; it says so in the list and can be brought back.
  await made.getByRole("button", { name: "Archive" }).click();
  const asked = page.getByRole("region", { name: 'Archive "Sunday morning"?' });
  await expect(asked).toContainText("No day of the week plays it.");
  await shot(page, "clock-away-light");
  await asked.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(asked).toHaveCount(0);
  await made.getByRole("button", { name: "Archive" }).click();
  await asked.getByRole("button", { name: "Archive it" }).click();
  await expect(made).toContainText("This clock is archived.");
  await expect(made.getByRole("button", { name: "Bring back" })).toBeVisible();
  await expect(clocks.filter({ hasText: "Sunday morning" })).toContainText("Archived");
  // The clocks the week plays are as they were; the form of one says what saving it would do.
  await expect(clocks.nth(0)).toContainText("144 hours a week");
  await expect(clocks.nth(1)).toContainText("24 hours a week");
  await clocks.nth(0).click();
  await page.getByRole("region", { name: "The clock Daytime" }).getByRole("button", { name: "Change" }).click();
  const daytime = page.getByRole("form", { name: "Change Daytime" });
  await expect(daytime).toContainText("The week plays this clock in 144 hours.");
  await expect(daytime.getByRole("group", { name: /^Place \d+$/ })).toHaveCount(21);
  // Saving a form that says what the clock says sends nothing, and closes it.
  await daytime.getByRole("button", { name: "Save" }).click();
  await expect(daytime).toHaveCount(0);

  // A station without feeds or kinds of break says so where one would be chosen.
  await page.goto(`/o/${scene.org.slug}/s/polder/clocks`);
  await page.getByRole("link", { name: "New clock" }).click();
  const bare = page.getByRole("form", { name: "New clock" });
  await bare.getByRole("button", { name: "A bulletin" }).click();
  await bare.getByRole("button", { name: "An ad break" }).click();
  await expect(place(bare, 1)).toContainText("This station has no feeds yet.");
  await expect(place(bare, 2)).toContainText("This station has no break types yet.");
  await bare.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/clocks`);
  await expect(page.getByText("This station has no clocks yet")).toBeVisible();
});

/** One stretch of a day's form, by its place in the day. */
const stretchOf = (within: Locator, number: number) =>
  within.getByRole("group", { name: `Stretch ${number}`, exact: true });

/** A day as the Week page's tables name it: "Wed 16 Dec 2026". */
const fullDaySaid = (day: string): string => `${weekDaySaid(day)} ${dateParts(day)["year"] ?? ""}`;

test("clocks: a day is made stretch by stretch, the week is said anew, and a special day is added, changed and taken out, by who programmes the station", async ({
  page,
}) => {
  const today = inBrussels(await programmeIsMade(page)).day;
  await page.goto(`/o/${scene.org.slug}/s/dune/clocks/week`);
  await signIn(page, scene.owner, scene.password);
  const weekPanel = page.getByRole("region", { name: "The week" });
  const daysPanel = page.getByRole("region", { name: "Days" });
  const specialPanel = page.getByRole("region", { name: "Special days" });
  const timetable = rowsOf(page, "Which clock plays in which hour of the week");
  const headers = page
    .getByRole("table", { name: "Which clock plays in which hour of the week" })
    .getByRole("columnheader");
  const days = rowsOf(page, "The days a week is made of");
  const special = rowsOf(page, "Days that play another day than their weekday's");
  await expect(days).toHaveCount(2);

  // A new day: one stretch over all of it, and no clock yet, which it says.
  await daysPanel.getByRole("button", { name: "New day" }).click();
  const form = page.getByRole("form", { name: "New day" });
  await expect(form.getByRole("group", { name: /^Stretch \d+$/ })).toHaveCount(1);
  await expect(stretchOf(form, 1)).toContainText("00:00");
  await expect(stretchOf(form, 1)).toContainText("until midnight · 24 hours");
  await expect(form.getByText("24 hours of this day have no clock")).toBeVisible();
  await form.getByRole("button", { name: "Make the day" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "Give the day a name." })).toBeVisible();
  await form.getByLabel("Name").fill("Holiday");
  // The clocks that are put away are not offered.
  await expect(stretchOf(form, 1).getByLabel("Plays").getByRole("option")).toHaveText(["No clock", "Daytime", "Night"]);
  await stretchOf(form, 1).getByLabel("Plays").selectOption({ label: "Night" });
  await expect(form.getByText(/of this day ha(s|ve) no clock/)).toHaveCount(0);

  // A stretch more starts an hour after the last; its hour and its clock are chosen.
  await form.getByRole("button", { name: "Add a stretch" }).click();
  await expect(stretchOf(form, 2).getByLabel("From", { exact: true })).toHaveValue("1");
  await stretchOf(form, 2).getByLabel("From", { exact: true }).selectOption({ label: "09:00" });
  await stretchOf(form, 2).getByLabel("Plays").selectOption({ label: "Daytime" });
  await expect(stretchOf(form, 1)).toContainText("until 09:00 · 9 hours");
  await expect(stretchOf(form, 2)).toContainText("until midnight · 15 hours");

  // A stretch whose hour lies before another's moves to its place in the day, and the keyboard stays with it.
  await form.getByRole("button", { name: "Add a stretch" }).click();
  await expect(stretchOf(form, 3).getByLabel("From", { exact: true })).toHaveValue("10");
  await expect(form.getByText("14 hours of this day have no clock")).toBeVisible();
  // An hour another stretch starts at is not offered.
  await expect(
    stretchOf(form, 3).getByLabel("From", { exact: true }).getByRole("option", { name: "09:00" }),
  ).toHaveCount(0);
  await stretchOf(form, 3).getByLabel("From", { exact: true }).focus();
  await stretchOf(form, 3).getByLabel("From", { exact: true }).selectOption({ label: "05:00" });
  await expect(stretchOf(form, 2).getByLabel("From", { exact: true })).toHaveValue("5");
  await expect(stretchOf(form, 2).getByLabel("From", { exact: true })).toBeFocused();
  await expect(stretchOf(form, 2)).toContainText("until 09:00 · 4 hours");
  await expect(stretchOf(form, 3).getByLabel("From", { exact: true })).toHaveValue("9");
  await expect(form.getByText("4 hours of this day have no clock")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "day-new-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await form.getByRole("button", { name: "Remove the stretch from 05:00" }).click();
  await expect(form.getByRole("group", { name: /^Stretch \d+$/ })).toHaveCount(2);
  await expect(form.getByText(/of this day ha(s|ve) no clock/)).toHaveCount(0);
  await expect(form).toContainText("Once it is made, the week or a special day can name it");
  await form.getByRole("button", { name: "Make the day" }).click();
  await expect(form).toHaveCount(0);

  // The day is listed, in no use yet: only such a day can be removed.
  await expect(days).toHaveCount(3);
  const holiday = days.filter({ hasText: "Holiday" });
  await expect(holiday).toContainText("Not in use");
  await expect(holiday).toContainText("Night 00 to 09 · Daytime 09 to 24");
  await expect(holiday.getByRole("button", { name: "Remove Holiday" })).toBeVisible();
  await expect(days.filter({ hasText: "Weekday" }).getByRole("button", { name: /^Remove/ })).toHaveCount(0);

  // A name another day has is the API's to refuse, at the name.
  await daysPanel.getByRole("button", { name: "New day" }).click();
  await form.getByLabel("Name").fill("weekend");
  await form.getByRole("button", { name: "Make the day" }).click();
  await expect(
    form.getByRole("alert").filter({ hasText: "This name is in use already at this station." }),
  ).toBeVisible();
  await form.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(days).toHaveCount(3);

  // The week said anew: the table shows it as the form has it, before anything is saved.
  await weekPanel.getByRole("button", { name: "Change the week" }).click();
  const week = page.getByRole("form", { name: "Change the week" });
  await expect(week.getByLabel("Monday").locator("option:checked")).toHaveText("Weekday");
  await expect(week.getByLabel("Sunday").locator("option:checked")).toHaveText("Weekend");
  await week.getByLabel("Sunday").selectOption({ label: "Holiday" });
  await expect(headers.nth(7)).toContainText("Holiday");
  await expect(timetable.first().getByRole("cell").nth(7)).toContainText("00 to 09");
  await week.getByLabel("Saturday").selectOption({ label: "No day" });
  await expect(headers.nth(6)).toContainText("No day");
  await expect(page.getByText("24 hours of the week have no clock")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "week-change-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  // Nothing is saved yet: the days are used as they were.
  await expect(holiday).toContainText("Not in use");
  await week.getByLabel("Saturday").selectOption({ label: "Weekend" });
  await expect(page.getByText(/of the week ha(s|ve) no clock/)).toHaveCount(0);
  await week.getByRole("button", { name: "Save" }).click();
  await expect(week).toHaveCount(0);
  await expect(headers.nth(7)).toContainText("Holiday");
  await expect(holiday).toContainText("Sunday");
  await expect(holiday.getByRole("button", { name: "Remove Holiday" })).toHaveCount(0);
  await expect(days.filter({ hasText: "Weekend" })).toContainText("Saturday, and 1 special day");

  // The day is changed: its form says who plays it, and the week follows.
  await holiday.getByRole("button", { name: "Change Holiday" }).click();
  const change = page.getByRole("form", { name: "Change Holiday" });
  await expect(change).toContainText("Sunday plays this day. Hours that are planned already keep their plan");
  await expect(change.getByLabel("Name")).toHaveValue("Holiday");
  await stretchOf(change, 2).getByLabel("From", { exact: true }).selectOption({ label: "08:00" });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);
  await expect(holiday).toContainText("Night 00 to 08 · Daytime 08 to 24");
  await expect(timetable.first().getByRole("cell").nth(7)).toContainText("00 to 08");

  // A special day: what the date plays as things stand is said while it is chosen.
  const wednesday = dayPlus(today, 2);
  const friday = dayPlus(today, 11);
  await expect(special).toHaveCount(1);
  await specialPanel.getByRole("button", { name: "Add a special day" }).click();
  const add = page.getByRole("form", { name: "Add a special day" });
  await add.getByRole("button", { name: "Add the special day" }).click();
  await expect(add.getByRole("alert").filter({ hasText: "Choose a date." })).toBeVisible();
  await expect(add.getByRole("alert").filter({ hasText: "Choose the day it plays." })).toBeVisible();
  await add.getByLabel("Date").fill(dayPlus(today, -1));
  await expect(add.getByRole("alert").filter({ hasText: "That day is over." })).toBeVisible();
  await add.getByLabel("Date").fill(friday);
  await expect(add).toContainText('A special day already, playing "Weekend": saving changes it.');
  await add.getByLabel("Date").fill(wednesday);
  await expect(add).toContainText('A Wednesday, which plays "Weekday" in the week.');
  await add.getByLabel("Plays the day").selectOption({ label: "Weekday" });
  await expect(add).toContainText("That is what a Wednesday plays anyway.");
  await add.getByLabel("Plays the day").selectOption({ label: "Holiday" });
  await expect(add.getByText("That is what a Wednesday plays anyway.")).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "special-day-add-light");
  await add.getByRole("button", { name: "Add the special day" }).click();
  await expect(add).toHaveCount(0);
  await expect(special).toHaveCount(2);
  await expect(special.nth(0)).toContainText(fullDaySaid(wednesday));
  await expect(special.nth(0)).toContainText("Holiday");
  await expect(holiday).toContainText("Sunday, and 1 special day");

  // It plays another day after all, and is taken out again after being asked.
  await special
    .nth(0)
    .getByRole("button", { name: `Change ${fullDaySaid(wednesday)}` })
    .click();
  const other = page.getByRole("form", { name: `Change ${fullDaySaid(wednesday)}` });
  await expect(other.getByLabel("Date")).toHaveCount(0);
  await other.getByLabel("Plays the day").selectOption({ label: "Weekend" });
  await other.getByRole("button", { name: "Save" }).click();
  await expect(other).toHaveCount(0);
  await expect(special.nth(0)).toContainText("Weekend");
  await special
    .nth(0)
    .getByRole("button", { name: `Take ${fullDaySaid(wednesday)} out` })
    .click();
  const taken = page.getByRole("region", { name: `Take ${fullDaySaid(wednesday)} out of the special days?` });
  await expect(taken).toContainText('It plays "Weekday" again, as every Wednesday.');
  await taken.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(taken).toHaveCount(0);
  await special
    .nth(0)
    .getByRole("button", { name: `Take ${fullDaySaid(wednesday)} out` })
    .click();
  await taken.getByRole("button", { name: "Take it out" }).click();
  await expect(special).toHaveCount(1);
  await expect(special).toContainText(fullDaySaid(friday));

  // On a phone and in the dark the day's form keeps to the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await days.filter({ hasText: "Weekend" }).getByRole("button", { name: "Change Weekend" }).click();
  const weekend = page.getByRole("form", { name: "Change Weekend" });
  await expect(weekend.getByRole("group", { name: /^Stretch \d+$/ })).toHaveCount(3);
  await expect(weekend).toContainText("Saturday plays this day, and so does 1 special day.");
  await noOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "day-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "day-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  // Saving a form that says what the day says sends nothing, and closes it.
  await weekend.getByRole("button", { name: "Save" }).click();
  await expect(weekend).toHaveCount(0);

  // The week as it was, and the day nothing plays any more is removed after being asked.
  await weekPanel.getByRole("button", { name: "Change the week" }).click();
  await week.getByLabel("Sunday").selectOption({ label: "Weekend" });
  await week.getByRole("button", { name: "Save" }).click();
  await expect(week).toHaveCount(0);
  await expect(days.filter({ hasText: "Weekend" })).toContainText("Saturday and Sunday, and 1 special day");
  await expect(holiday).toContainText("Not in use");
  await holiday.getByRole("button", { name: "Remove Holiday" }).click();
  const gone = page.getByRole("region", { name: 'Remove "Holiday"?' });
  await expect(gone).toContainText("Nothing plays this day, so no hour changes.");
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "day-remove-light");
  await gone.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(days).toHaveCount(2);
  await expect(page.getByText(/of the week ha(s|ve) no clock/)).toHaveCount(0);

  // A station without a clock is led to making one first: a day names clocks.
  await page.goto(`/o/${scene.org.slug}/s/polder/clocks/week`);
  await expect(page.getByText("No day is set up yet")).toBeVisible();
  await expect(page.getByText("A day names clocks, so the station needs a clock first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "New day" })).toHaveCount(0);
  await page.getByRole("link", { name: "New clock" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/clocks/new`);
});

test("rules: what a station's rotation goes by, and what is always so", async ({ page }) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/polder/on-air`);
  await signIn(page, scene.owner, scene.password);
  await menu(page).getByRole("link", { name: "Rules" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/rules`);
  await expect(heading(page, "Rules")).toBeVisible();
  // A station starts with these.
  const rules = rowsOf(page, "The rules Radio Polder picks its songs by");
  await expect(rules).toHaveCount(4);
  await expect(rules.nth(0)).toContainText("Same artist");
  await expect(rules.nth(0)).toContainText("1 hour apart");
  await expect(rules.nth(0)).toContainText("Two songs that share an artist start at least 1 hour apart.");
  await expect(rules.nth(1)).toContainText("2 hours apart");
  await expect(rules.nth(2)).toContainText("Kept");
  await expect(rules.nth(3)).toContainText("Among the first 10 %");
  await expect(page.getByRole("list", { name: "What the generator always does" }).getByRole("listitem")).toHaveCount(4);
  await shot(page, "rules-light");

  // Radio Dune switched them off: each says what that lets through.
  await page.goto(`/o/${scene.org.slug}/s/dune/rules`);
  const off = rowsOf(page, "The rules Radio Dune picks its songs by");
  await expect(off.nth(0)).toContainText("Off");
  await expect(off.nth(0)).toContainText("Songs of the same artist may follow each other.");
  await expect(off.nth(2)).toContainText("Not looked at");
  await expect(off.nth(3)).toContainText("Longest rested first");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "rules-phone-light");
});

test("rules: the rotation's rules are changed by who programmes the station, and the table shows them before they are saved", async ({
  page,
}) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/polder/rules`);
  await signIn(page, scene.owner, scene.password);
  const rules = rowsOf(page, "The rules Radio Polder picks its songs by");
  await expect(rules.nth(0)).toContainText("1 hour apart");
  await page.getByRole("button", { name: "Change the rules" }).click();
  const form = page.getByRole("form", { name: "Change the rules" });
  const artist = form.getByLabel("Same artist, minutes apart");
  const title = form.getByLabel("Same title, minutes apart");
  const spread = form.getByLabel("Rotation spread, percent");
  const dayParts = form.getByLabel("Keep the day parts");
  // The form opens with what is set, and says what the minutes come to.
  await expect(artist).toHaveValue("60");
  await expect(title).toHaveValue("120");
  await expect(spread).toHaveValue("10");
  await expect(dayParts).toBeChecked();
  await expect(form).toContainText("1 hour. 0 switches the rule off.");
  await expect(form).toContainText("Hours that are planned already keep their songs");

  // What is typed shows in the table at once, with what it does to what plays.
  await artist.fill("180");
  await expect(form).toContainText("3 hours. 0 switches the rule off.");
  await expect(rules.nth(0)).toContainText("3 hours apart");
  await expect(rules.nth(0)).toContainText("Two songs that share an artist start at least 3 hours apart.");
  await dayParts.uncheck();
  await expect(rules.nth(2)).toContainText("Not looked at");
  await spread.fill("0");
  await expect(rules.nth(3)).toContainText("Longest rested first");

  // What is not whole minutes is said at its field, and nothing is sent; the table keeps what is set there.
  await title.fill("two hours");
  await expect(rules.nth(1)).toContainText("2 hours apart");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(title).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByRole("alert")).toHaveText(
    "Give whole minutes, from 0 to 10,080 (a week). 0 switches the rule off.",
  );
  await shot(page, "rules-change-light");
  await title.fill("0");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(form).toContainText("Off.");
  await expect(rules.nth(1)).toContainText("Two versions of the same song may follow each other.");

  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "rules-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "rules-change-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Saved: the form closes and the rules stand, also for who opens the page anew.
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(rules.nth(0)).toContainText("3 hours apart");
  await expect(rules.nth(1)).toContainText("Off");
  await page.reload();
  await expect(rules.nth(0)).toContainText("3 hours apart");
  await expect(rules.nth(2)).toContainText("Not looked at");
  await expect(rules.nth(3)).toContainText("Longest rested first");

  // Leaving the form keeps what is set, whatever was typed.
  await page.getByRole("button", { name: "Change the rules" }).click();
  await artist.fill("5");
  await expect(rules.nth(0)).toContainText("5 minutes apart");
  await form.getByRole("button", { name: "Leave them as they are" }).click();
  await expect(form).toHaveCount(0);
  await expect(rules.nth(0)).toContainText("3 hours apart");

  // The station gets back the rules it started with.
  await page.getByRole("button", { name: "Change the rules" }).click();
  await artist.fill("60");
  await title.fill("120");
  await spread.fill("10");
  await dayParts.check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(rules.nth(0)).toContainText("1 hour apart");
  await expect(rules.nth(1)).toContainText("2 hours apart");
  await expect(rules.nth(2)).toContainText("Kept");
  await expect(rules.nth(3)).toContainText("Among the first 10 %");
});

test("rules: how the box plays is changed by who programmes the station, and said with what it does", async ({
  page,
}) => {
  await programmeIsMade(page);
  await page.goto(`/o/${scene.org.slug}/s/polder/rules`);
  await signIn(page, scene.owner, scene.password);
  const settings = rowsOf(page, "How Radio Polder's box plays");
  // A station starts at the level most stations start at, its emergency list from the whole library.
  await expect(settings).toHaveCount(3);
  await expect(settings.nth(0)).toContainText("−18 LUFS");
  await expect(settings.nth(1)).toContainText("−1 dBTP");
  await expect(settings.nth(2)).toContainText("The whole library");
  await expect(settings.nth(2)).toContainText(
    "60 songs are drawn anew every Monday from all the songs of the library.",
  );
  const panel = page.getByRole("region", { name: "How the box plays" });
  await panel.scrollIntoViewIfNeeded();
  await shot(page, "rules-playout-light");

  await page.getByRole("button", { name: "Change how it plays" }).click();
  const form = page.getByRole("form", { name: "Change how the box plays" });
  const loudness = form.getByLabel("Loudness, LUFS");
  const ceiling = form.getByLabel("Peak ceiling, dBTP");
  const from = form.getByLabel("Emergency list from");
  await expect(loudness).toHaveValue("−18");
  await expect(ceiling).toHaveValue("−1");
  await expect(from).toHaveValue("");
  await expect(form).toContainText("The station's box takes it up within a minute");

  // What is not a level is said at its field, and nothing is sent.
  await loudness.fill("18");
  await ceiling.fill("-1,5");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(loudness).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByRole("alert")).toHaveText("Give a level from −40 to −5 LUFS, to a tenth, such as −18.");
  // The categories are said with what they lie under, and what the one chosen holds.
  await from.selectOption({ label: "Music / Gold" });
  await expect(form).toContainText(/Music \/ Gold holds \d+ items with what lies below it\./);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "rules-playout-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "rules-playout-change-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Saved: the form closes and the settings stand, also for who opens the page anew.
  await loudness.fill("-23");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(settings.nth(0)).toContainText("−23 LUFS");
  await expect(settings.nth(1)).toContainText("−1.5 dBTP");
  await expect(settings.nth(2)).toContainText("Music / Gold");
  await expect(settings.nth(2)).toContainText("from Music / Gold and the categories below it.");
  await page.reload();
  await expect(settings.nth(0)).toContainText("−23 LUFS");
  await expect(settings.nth(2)).toContainText("Music / Gold");

  // The station gets back what every station starts with.
  await page.getByRole("button", { name: "Change how it plays" }).click();
  await loudness.fill("−18");
  await ceiling.fill("−1");
  await from.selectOption({ label: "The whole library" });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(settings.nth(0)).toContainText("−18 LUFS");
  await expect(settings.nth(1)).toContainText("−1 dBTP");
  await expect(settings.nth(2)).toContainText("The whole library");
});

test("on air at a station with no box and nothing planned says so", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/on-air`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "On air")).toBeVisible();
  await expect(page.getByText("No box plays this station yet")).toBeVisible();
  await expect(page.getByText("Nothing is planned for this hour")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Hour \d\d:00–\d\d:00$/ })).toBeVisible();
  await shot(page, "on-air-empty-light");
});

// From here on the clock is in the hour that Radio Dune's box plays: these tests come last.

/** Radio Dune's box plays its hour up to so far into it, and says so. */
const hourPlaysTo = (page: Page, minutes: number, seconds: number): Promise<Date> =>
  happens(page, `on-air?at=${minutes * 60 + seconds}`);

/** The hour on Radio Dune's clock, as two digits. */
const hourOf = (at: Date): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", hourCycle: "h23" }).format(at);

const playing = (page: Page) => page.getByRole("region", { name: "Now playing" });
const upNext = (page: Page) => page.getByRole("list", { name: "Up next" }).getByRole("listitem");
/** The row of the hour with this title. */
const hourRow = (page: Page, title: string) =>
  page.getByRole("row").filter({ has: page.getByRole("cell").getByText(title, { exact: true }) });

test("on air: the clip that plays and the time it has left, what comes next, and the hour as the box played it", async ({
  page,
}) => {
  const hh = hourOf(await hourPlaysTo(page, 23, 7));
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "On air" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/on-air`);
  await expect(heading(page, "On air")).toBeVisible();

  const now = playing(page);
  await expect(now.getByRole("heading", { name: "Harbour Wall" })).toBeVisible();
  await expect(now.getByText("LIVE", { exact: true })).toBeVisible();
  await expect(now.getByText("The Tidelines")).toBeVisible();
  await expect(now.getByText("Music · Gold")).toBeVisible();
  await expect(now).toContainText(`Started ${hh}:20:26 · ends ${hh}:24:40`);
  // Two minutes forty-one of four fourteen: a minute thirty-three to go, on the API's clock.
  await expect(now.getByText("−1:33", { exact: true })).toBeVisible();
  await expect(now.getByText("2:41", { exact: true })).toBeVisible();
  await expect(now.getByText("4:14", { exact: true })).toBeVisible();
  await expect(now).toContainText("Intro 0:12");
  // The sound of the song, played so far in colour, with the end of its intro flagged.
  const sound = now.getByRole("group", { name: "The sound of Harbour Wall, played so far in colour" });
  await expect(sound).toBeVisible();
  await expect(sound.getByText("Intro", { exact: true })).toBeVisible();

  // The song without audio and the one in reserve are not what comes next.
  await expect(upNext(page)).toHaveCount(3);
  await expect(upNext(page).nth(0)).toContainText(`${hh}:24`);
  await expect(upNext(page).nth(0)).toContainText("Glass Kites");
  await expect(upNext(page).nth(0)).toContainText("Juno Hale · 3:31");
  await expect(upNext(page).nth(1)).toContainText(`${hh}:30`);
  await expect(upNext(page).nth(1)).toContainText("Station ident");
  await expect(upNext(page).nth(1).getByText("Fixed", { exact: true })).toBeVisible();
  await expect(upNext(page).nth(2)).toContainText("Second Wind");

  await expect(page.getByRole("heading", { name: new RegExp(`^Hour ${hh}:00–\\d\\d:00$`) })).toBeVisible();
  await expect(page.getByText("21 items")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(22);
  await expect(hourRow(page, "Time signal")).toContainText(`${hh}:00:00`);
  await expect(hourRow(page, "Time signal")).toContainText("Played");
  // A bulletin and a break say how long all their clips were on air.
  await expect(hourRow(page, "News")).toContainText("2:57");
  await expect(hourRow(page, "After the news")).toContainText("Ads");
  await expect(hourRow(page, "After the news")).toContainText("0:48");
  await expect(hourRow(page, "Low Tide")).toContainText("The Breakwaters");
  await expect(hourRow(page, "Low Tide")).toContainText("3:58");
  await expect(hourRow(page, "Harbour Wall")).toContainText(`${hh}:20:26`);
  await expect(hourRow(page, "Harbour Wall").getByText("LIVE", { exact: true })).toBeVisible();
  // What will not play has no time: only the song after it is expected.
  await expect(hourRow(page, "Paper Boats").getByText("No audio", { exact: true })).toBeVisible();
  await expect(hourRow(page, "Paper Boats")).not.toContainText(`${hh}:`);
  await expect(hourRow(page, "Glass Kites")).toContainText(`${hh}:24:40`);
  await expect(hourRow(page, "Glass Kites").getByText("Queued", { exact: true })).toBeVisible();
  await expect(hourRow(page, "Ferris Wheel Summer").getByText("Reserve", { exact: true })).toBeVisible();
  await expect(hourRow(page, "Station ident")).toContainText(`${hh}:30:00`);
  await expect(hourRow(page, "Station ident").getByText("Fixed", { exact: true })).toBeVisible();
  // The clock in the top bar is the station's.
  await expect(page.getByText(`${hh}:23:07`, { exact: true })).toBeVisible();
  // Tall enough for the whole hour: the sidebar stands beside all of it in the picture.
  await page.setViewportSize({ width: 1440, height: 1240 });
  await shot(page, "on-air-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "on-air-dark");
  await page.emulateMedia({ colorScheme: "light" });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(now.getByRole("heading", { name: "Harbour Wall" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "on-air-phone-light");
});

/** The mini player at the foot of the sidebar, on every screen of the organisation. */
const livePlayer = (page: Page) => page.getByRole("region", { name: "Listening live" });
/** How far the page's one `<audio>` has played, in seconds. */
const heardFor = (page: Page): Promise<number> =>
  page.evaluate(() => document.querySelector("audio")?.currentTime ?? 0);

test("live: the mini player plays what the box on air plays, keeps playing from screen to screen, and stops", async ({
  page,
}) => {
  await hourPlaysTo(page, 23, 7);
  // From here on the box sends what it plays (a tone) whenever somebody listens.
  expect((await page.request.post("/__test/live")).ok()).toBe(true);
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);

  const player = livePlayer(page);
  await expect(player).toContainText("Radio Dune");
  await expect(player).toContainText("Listen live");
  await player.getByRole("button", { name: "Listen to Radio Dune live" }).click();
  // What plays on air, under the station: the box's own sound, so with the red dot of live.
  await expect(player.getByText("Harbour Wall", { exact: true })).toBeVisible();
  await expect(player.getByText("The Tidelines", { exact: true })).toBeVisible();
  await expect(player.getByRole("button", { name: "Stop listening" })).toBeVisible();
  await expect.poll(() => heardFor(page)).toBeGreaterThan(0.3);
  await shot(page, "live-player-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "live-player-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Another screen: the same sound goes on, it does not start again.
  const before = await heardFor(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "On air" }).click();
  await expect(heading(page, "On air")).toBeVisible();
  await expect(player.getByRole("button", { name: "Stop listening" })).toBeVisible();
  await expect.poll(() => heardFor(page)).toBeGreaterThan(before + 0.3);
  // The screen follows what is heard, which the box played a moment ago, and says so.
  await expect(playing(page)).toContainText(/As you hear it, [1-6] s behind/);
  await expect(playing(page).getByRole("heading", { name: "Harbour Wall" })).toBeVisible();

  // The line hiccups: two asks get no answer and the cloud fails a third. What is in hand plays
  // on, and the sound goes on from where it was: it does not stop or start again.
  let hiccups = 0;
  await page.route("**/live/parts**", async (route) => {
    hiccups += 1;
    if (hiccups <= 2) await route.abort("connectionreset");
    else if (hiccups === 3) await route.fulfill({ status: 503 });
    else await route.continue();
  });
  const beforeHiccups = await heardFor(page);
  // An ask every second after the one before has been played in: five can take more than the
  // five seconds a poll waits on a busy machine (this failed now and then, in CI too).
  await expect.poll(() => hiccups, { timeout: 15_000 }).toBeGreaterThan(4);
  await page.unroute("**/live/parts**");
  // Sound comes no faster than real time, and the player may first fill its buffer again: three
  // seconds more heard can take longer than the five seconds a poll waits (seen in CI, 21 Dec).
  await expect.poll(() => heardFor(page), { timeout: 15_000 }).toBeGreaterThan(beforeHiccups + 3);
  await expect(player.getByRole("button", { name: "Stop listening" })).toBeVisible();

  // On a phone the player is folded with the menu, but not while it plays: it can be stopped.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(player.getByRole("button", { name: "Stop listening" })).toBeVisible();
  await shot(page, "live-player-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  await player.getByRole("button", { name: "Stop listening" }).click();
  await expect(player).toContainText("Listen live");
  await expect(player.getByRole("button", { name: "Listen to Radio Dune live" })).toBeVisible();
  expect(await page.evaluate(() => document.querySelector("audio")?.paused)).toBe(true);
});

test("on air: the next clip takes over on the screen by itself", async ({ page }) => {
  await hourPlaysTo(page, 23, 7);
  await page.goto(`/o/${scene.org.slug}/s/dune/on-air`);
  await signIn(page, scene.viewer, viewerPassword);
  const now = playing(page);
  await expect(now.getByRole("heading", { name: "Harbour Wall" })).toBeVisible();

  const hh = hourOf(await hourPlaysTo(page, 24, 45));
  // Nobody reloads: the screen asks again every few seconds.
  await expect(now.getByRole("heading", { name: "Glass Kites" })).toBeVisible({ timeout: 20_000 });
  await expect(now.getByText("Juno Hale")).toBeVisible();
  await expect(now).toContainText(`Started ${hh}:24:40 · ends ${hh}:28:11`);
  await expect(now.getByText("−3:26", { exact: true })).toBeVisible();
  await expect(hourRow(page, "Harbour Wall").getByText("Played", { exact: true })).toBeVisible();
  await expect(hourRow(page, "Harbour Wall")).toContainText("4:14");
  // The song without audio was passed over, and still says why.
  await expect(hourRow(page, "Paper Boats").getByText("No audio", { exact: true })).toBeVisible();
  await expect(hourRow(page, "Glass Kites").getByText("LIVE", { exact: true })).toBeVisible();
  await expect(upNext(page).nth(0)).toContainText("Station ident");
});

// The wall screen: the same hour for a screen that hangs in the studio, read from across the room.

/** A part of the wall, by its title. */
const wallPart = (page: Page, name: string | RegExp) => page.getByRole("region", { name, exact: true });
const wallComing = (page: Page) => page.getByRole("list", { name: "Coming up" }).getByRole("listitem");
const runsOn = (page: Page) => page.getByRole("list", { name: "What the station runs on" }).getByRole("listitem");
/** How far the page reaches past the window, down and sideways: a wall is all on its screen. */
const pastTheWindow = (page: Page): Promise<{ down: number; sideways: number }> =>
  page.evaluate(() => ({
    down: document.documentElement.scrollHeight - window.innerHeight,
    sideways: document.documentElement.scrollWidth - window.innerWidth,
  }));

test("the wall screen: the station's clock, the clip on air with the time it has left, the next fixed start, what comes up and how the station stands, all on one screen", async ({
  page,
}) => {
  // The wall only reads: it leaves the station as the tests after it expect to find it.
  const hh = hourOf(await hourPlaysTo(page, 24, 45));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/o/${scene.org.slug}/s/dune/on-air`);
  // Whoever sees the station may hang it on a wall.
  await signIn(page, scene.viewer, viewerPassword);
  await page.getByRole("link", { name: "Wall screen" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/wall`);

  // The wall is the whole screen: the station's name, no menu and no top bar.
  await expect(heading(page, "Radio Dune")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await expect(page.getByText(`${hh}:24:45`, { exact: true })).toBeVisible();
  await expect(page.getByText("ON AIR", { exact: true })).toBeVisible();
  // The watch last looked at the station more than an hour ago: that is not called "No alerts".
  await expect(page.getByText("Not looked at lately", { exact: true })).toBeVisible();

  const now = wallPart(page, "Now");
  await expect(now.getByRole("heading", { name: "Glass Kites" })).toBeVisible();
  await expect(now.getByText("Juno Hale")).toBeVisible();
  await expect(now.getByText("Music · Hits")).toBeVisible();
  // Five seconds of three thirty-one: the same countdown as the On air screen's, on the API's clock.
  await expect(now.getByText("Remaining")).toBeVisible();
  await expect(now.getByText("−3:26", { exact: true })).toBeVisible();
  await expect(now.getByText("0:05", { exact: true })).toBeVisible();
  await expect(now.getByText("3:31", { exact: true })).toBeVisible();
  await expect(now).toContainText("Intro 0:08");

  // Besides the clip, the wall counts down to what starts on the clock whatever plays.
  const hour = wallPart(page, new RegExp(`^Hour ${hh}:00–\\d\\d:00$`));
  await expect(hour).toContainText("Next fixed start");
  await expect(hour).toContainText("Station ident");
  await expect(hour.getByText(`${hh}:30:00`, { exact: true })).toBeVisible();
  await expect(hour.getByText("5:15", { exact: true })).toBeVisible();

  // What comes up, the soonest first; the song without audio and the one in reserve are not in it.
  await expect(wallComing(page)).toHaveCount(5);
  await expect(wallComing(page).nth(0)).toContainText(`${hh}:30:00`);
  await expect(wallComing(page).nth(0)).toContainText("Station ident");
  await expect(wallComing(page).nth(0).getByText("Fixed", { exact: true })).toBeVisible();
  await expect(wallComing(page).nth(0)).toContainText("0:05");
  await expect(wallComing(page).nth(1)).toContainText(`${hh}:30:05`);
  await expect(wallComing(page).nth(1)).toContainText("Second Wind");
  await expect(wallComing(page).nth(1)).toContainText("Callum Reyes");
  await expect(wallComing(page).nth(1)).toContainText("3:36");
  await expect(page.getByRole("list", { name: "Coming up" })).not.toContainText("Paper Boats");
  await expect(page.getByRole("list", { name: "Coming up" })).not.toContainText("Ferris Wheel Summer");

  // How the station stands starts with its box, which has just spoken.
  await expect(runsOn(page).nth(0)).toContainText("Studio rack");
  await expect(runsOn(page).nth(0)).toContainText("Box on air");
  await expect(runsOn(page).nth(0).getByText("Heard", { exact: true })).toBeVisible();

  // Nobody scrolls a screen on a wall: all of it is on a television, in full HD and in HD.
  expect(await pastTheWindow(page)).toEqual({ down: 0, sideways: 0 });
  await shot(page, "wall-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "wall-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(now.getByRole("heading", { name: "Glass Kites" })).toBeVisible();
  expect(await pastTheWindow(page)).toEqual({ down: 0, sideways: 0 });

  // On a phone it is a page to scroll down, never sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(now.getByRole("heading", { name: "Glass Kites" })).toBeVisible();
  expect((await pastTheWindow(page)).sideways).toBeLessThanOrEqual(0);
  await shot(page, "wall-phone-light");

  // The way back is on the wall itself.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("link", { name: "Leave the wall screen" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/on-air`);
  await expect(heading(page, "On air")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("on air: a box that is not heard is not called live", async ({ page }) => {
  await hourPlaysTo(page, 24, 45);
  await page.goto(`/o/${scene.org.slug}/s/dune/on-air`);
  await signIn(page, scene.owner, scene.password);
  const now = playing(page);
  await expect(now.getByText("LIVE", { exact: true })).toBeVisible();

  const hh = hourOf(await happens(page, "quiet"));
  await expect(page.getByText(`Studio rack was last heard ${hh}:24`)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("A box plays on from its own disk when it cannot reach Tinbox.")).toBeVisible();
  // What it said last still shows, without a countdown and without what would come next.
  await expect(now.getByRole("heading", { name: "Glass Kites" })).toBeVisible();
  await expect(now.getByText("Last heard", { exact: true })).toBeVisible();
  await expect(page.getByText("LIVE", { exact: true })).toHaveCount(0);
  await expect(now.getByText("Remaining")).toHaveCount(0);
  await expect(upNext(page)).toHaveCount(0);
  await expect(hourRow(page, "Glass Kites").getByText("Last heard", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1240 });
  await shot(page, "on-air-unheard-light");
});

test("the wall screen: a box that is not heard is not called on air, and a station without a box says so", async ({
  page,
}) => {
  // The test before this one left the box a minute without a word.
  const hh = hourOf(await clockStandsAt(page, await page.request.get("/__test/now")));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/o/${scene.org.slug}/s/dune/wall`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Radio Dune")).toBeVisible();
  await expect(page.getByText("Box not heard", { exact: true })).toBeVisible();
  await expect(page.getByText("ON AIR", { exact: true })).toHaveCount(0);

  // What it said last still shows, as what it was: no countdown, and nothing named as coming up.
  const last = wallPart(page, "On air when the box last spoke");
  await expect(last.getByRole("heading", { name: "Glass Kites" })).toBeVisible();
  await expect(last).toContainText(`Studio rack was last heard ${hh}:24`);
  await expect(last).toContainText(`Started ${hh}:24:40`);
  await expect(page.getByText("Remaining")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Coming up" })).toHaveCount(0);
  await expect(wallPart(page, "Coming up")).toContainText("What comes next is not known while the box is not heard.");
  // No start is counted down to either: only the hour's end is certain.
  const hour = wallPart(page, new RegExp(`^Hour ${hh}:00–\\d\\d:00$`));
  await expect(hour).toContainText("The hour ends");
  await expect(hour).not.toContainText("Next fixed start");
  await expect(runsOn(page).nth(0)).toContainText("Studio rack");
  await expect(runsOn(page).nth(0)).toContainText(`last heard ${hh}:24`);
  expect(await pastTheWindow(page)).toEqual({ down: 0, sideways: 0 });
  await shot(page, "wall-unheard-light");

  // A station that has nothing yet hangs on a wall as well, and says what it waits for.
  await page.goto(`/o/${scene.org.slug}/s/polder/wall`);
  await expect(heading(page, "Radio Polder")).toBeVisible();
  await expect(page.getByText("No box", { exact: true })).toBeVisible();
  await expect(wallPart(page, "Now").getByRole("heading", { name: "No box plays this station yet" })).toBeVisible();
  await expect(wallPart(page, "Coming up")).toContainText("Nothing plays here until the station has a box.");
  await expect(wallPart(page, "The station")).toContainText(
    "This station has no box, no stream and no studio device yet.",
  );
  await expect(wallPart(page, /^Hour \d\d:00–\d\d:00$/)).toContainText("The hour ends");
  await shot(page, "wall-empty-light");

  // No station by that name: the wall says so like every screen, with a way on.
  await page.goto(`/o/${scene.org.slug}/s/nowhere/wall`);
  await expect(heading(page, "This page does not exist")).toBeVisible();
});

// What the box said it played is the station's log. These tests read what the on-air tests left.

/** The hour of the log that is open beside the list. */
const logHour = (page: Page) => page.getByRole("region", { name: /^The log of \d\d:00–\d\d:00$/ });
/** The row of the open hour's log with this title. */
const logRow = (page: Page, title: string) =>
  logHour(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell").getByText(title, { exact: true }) });
const twoDigits = (hour: number): string => String(hour).padStart(2, "0");
/** What the open hour of the log says there is to look at. */
const logNotes = (page: Page) =>
  logHour(page).getByRole("list", { name: "To look at in this hour" }).getByRole("listitem");
/** The pages of the Log, side by side: the plays of a day, how the station sounded, and looking something up. */
const logPages = (page: Page) => page.getByRole("navigation", { name: "The pages of the Log" });
/** The quality report: its figures, its days one by one, and everything that happened in them. */
const qualityFigures = (page: Page) => page.getByRole("region", { name: "The days in figures" });
const qualityDays = (page: Page) =>
  page.getByRole("table", { name: "The days one by one" }).locator("tbody").getByRole("row");
const whatHappened = (page: Page) => page.getByRole("region", { name: "What happened" });
const happened = (page: Page) => whatHappened(page).locator("tbody").getByRole("row");
const howManyDays = (page: Page, days: 7 | 14 | 30) => page.getByRole("radio", { name: `${days} days` });

test("log: the hours of a day that have started, and the hour on air play by play as the box reported it", async ({
  page,
}) => {
  // The hour the box played in the tests before this one, which is still on air.
  const played = inBrussels(await programmeIsMade(page));
  const hh = played.hh;
  const log = `/o/${scene.org.slug}/s/dune/log`;
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Log" }).click();
  await expect(page).toHaveURL(log);
  await expect(heading(page, "Log")).toBeVisible();
  await expect(logPages(page).getByRole("link", { name: "Plays" })).toHaveAttribute("aria-current", "page");
  await expect(logPages(page).getByRole("link", { name: "On-air quality" })).not.toHaveAttribute("aria-current");
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(page.getByText("11 plays · 5 songs · 2 spots · 1 bulletin")).toBeVisible();

  // Only the hours that have started are listed, and the one on air is open.
  await expect(hoursOfDay(page)).toHaveCount(played.hour + 1);
  await expect(hoursOfDay(page).first()).toContainText("00:00");
  await expect(hoursOfDay(page).first()).toContainText("Nothing");
  await expect(hoursOfDay(page).last()).toContainText(`${hh}:00`);
  await expect(hoursOfDay(page).last()).toContainText("11 plays");
  await expect(hoursOfDay(page).filter({ hasText: "Now" })).toHaveCount(1);
  await expect(hoursOfDay(page).last()).toHaveAttribute("aria-current", "true");
  const hour = logHour(page);
  await expect(hour).toContainText(`${hh}:00–`);
  await expect(hour).toContainText("This hour is on air. A clip is in the log once it has ended;");

  // Every clip that left the air is a line: when it started, what it was, how long it played.
  await expect(hour.getByRole("row")).toHaveCount(12);
  await expect(logRow(page, "Time signal")).toContainText(`${hh}:00:00`);
  await expect(logRow(page, "News intro")).toContainText(`${hh}:00:05`);
  // A bulletin goes by its feed's name, a spot by its own title.
  await expect(logRow(page, "News")).toContainText(`${hh}:00:10`);
  await expect(logRow(page, "News")).toContainText("2:52");
  await expect(logRow(page, "News").getByRole("link")).toHaveCount(0);
  await expect(logRow(page, "Bakery spring")).toContainText(`${hh}:03:05`);
  await expect(logRow(page, "Bakery spring")).toContainText("0:20");
  await expect(logRow(page, "Low Tide")).toContainText(`${hh}:03:50`);
  await expect(logRow(page, "Low Tide")).toContainText("The Breakwaters");
  await expect(logRow(page, "Low Tide")).toContainText("3:58");
  await expect(logRow(page, "Harbour Wall")).toContainText(`${hh}:20:26`);
  await expect(logRow(page, "Harbour Wall")).toContainText("4:14");
  // The song on air is not in the log before it has ended.
  await expect(logRow(page, "Glass Kites")).toHaveCount(0);
  // Nothing went wrong in it, so nothing is marked.
  await expect(hour.getByText(/to look at in this hour/)).toHaveCount(0);
  await expect(hour.getByText(/^(Cut|Failed|Emergency list|Fallback|Stale|Imported)$/)).toHaveCount(0);

  // The hour's figures.
  await expect(hour.getByText("24:40", { exact: true })).toBeVisible();
  await expect(hour.getByText("11 plays", { exact: true })).toBeVisible();
  await expect(hour.getByText("20:50", { exact: true })).toBeVisible();
  await expect(hour.getByText("5 songs", { exact: true })).toBeVisible();
  await expect(hour.getByText("2 spots", { exact: true })).toBeVisible();
  await expect(hour.getByText("1 bulletin", { exact: true })).toBeVisible();
  await expect(hour.getByText("3 items", { exact: true })).toBeVisible();

  // Tall enough for the whole hour: the sidebar stands beside all of it in the picture.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await shot(page, "log-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "log-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the hours are a short list that scrolls. The hour on air is its last row: the
  // page opens with it in sight.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(logRow(page, "Harbour Wall")).toBeVisible();
  await expect.poll(() => showsInItsList(hoursOfDay(page).last())).toBe(true);
  await noOverflow(page);
  await shot(page, "log-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A play leads to its item in the library, and the hour to its plan.
  await logRow(page, "Low Tide").getByRole("link", { name: "Low Tide" }).click();
  await expect(heading(page, "Low Tide")).toBeVisible();
  await page.goBack();
  await hour.getByRole("link", { name: "The plan of this hour" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/schedule?hour=${played.hour}`);
  await expect(openHour(page)).toContainText("This hour is on air and stays as it is planned.");
  await page.goBack();

  // An hour by its address; one nothing played in says so.
  await hoursOfDay(page).first().click();
  await expect(page).toHaveURL(`${log}?hour=0`);
  await expect(logHour(page)).toContainText("00:00–01:00");
  await expect(logHour(page).getByText("Nothing is in the log for this hour")).toBeVisible();
  await expect(logHour(page)).toContainText("No box reported a play in this hour, and none was imported.");
  await expect(logHour(page).getByRole("table")).toHaveCount(0);

  // The day before the first play: the log says where it starts, and leads there.
  await page.getByRole("link", { name: "The day before" }).click();
  await expect(page).toHaveURL(`${log}?day=${dayPlus(played.day, -1)}`);
  await expect(page.getByText("Yesterday", { exact: true })).toBeVisible();
  await expect(page.getByText(/^The log starts on /)).toBeVisible();
  await expect(page.getByText("Nothing was written down before that day.")).toBeVisible();
  await expect(hoursOfDay(page)).toHaveCount(0);
  await shot(page, "log-before-light");
  await page.getByRole("link", { name: /^Go to / }).click();
  await expect(page).toHaveURL(log);
  await expect(logRow(page, "Harbour Wall")).toBeVisible();

  // A day to come has no log: the schedule has what is planned.
  await page.getByRole("link", { name: "The day after" }).click();
  await expect(page).toHaveURL(`${log}?day=${dayPlus(played.day, 1)}`);
  await expect(page.getByText("This day is still to come")).toBeVisible();
  await page.getByRole("link", { name: "Open the schedule of this day" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/schedule?day=${dayPlus(played.day, 1)}`);
  await expect(heading(page, "Schedule")).toBeVisible();
});

test("log: a viewer reads the log, and a station where nothing was on air says so", async ({ page }) => {
  const played = inBrussels(await programmeIsMade(page));
  // An address that names no real day or hour opens today, on the hour on air.
  await page.goto(`/o/${scene.org.slug}/s/dune/log?day=2026-02-30&hour=77`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "Log")).toBeVisible();
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(logHour(page)).toContainText(`${played.hh}:00–`);
  await expect(logHour(page).getByRole("row")).toHaveCount(12);
  await expect(logRow(page, "Bike shop open day")).toContainText("0:25");

  // The other station has had no box on air.
  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.goto(`/o/${scene.org.slug}/s/polder/log`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Log")).toBeVisible();
  await expect(page.getByText("Nothing has been on air yet")).toBeVisible();
  await expect(page.getByText("The log fills by itself once a box is on air at the station")).toBeVisible();
  await expect(hoursOfDay(page)).toHaveCount(0);
  await shot(page, "log-empty-light");
});

test("log: how the station sounded over the last days: what the log has of them, and nothing to look at", async ({
  page,
}) => {
  const played = inBrussels(await programmeIsMade(page));
  const hh = played.hh;
  const quality = `/o/${scene.org.slug}/s/dune/log/quality`;
  await page.goto(`/o/${scene.org.slug}/s/dune/log`);
  await signIn(page, scene.owner, scene.password);
  await logPages(page).getByRole("link", { name: "On-air quality" }).click();
  await expect(page).toHaveURL(quality);
  await expect(heading(page, "On-air quality")).toBeVisible();
  await expect(logPages(page).getByRole("link", { name: "On-air quality" })).toHaveAttribute("aria-current", "page");
  await expect(logPages(page).getByRole("link", { name: "Plays" })).not.toHaveAttribute("aria-current");
  await expect(menu(page).getByRole("link", { name: "Log" })).toHaveAttribute("aria-current", "page");

  // The plain address is the last seven days.
  await expect(
    page.getByRole("heading", { level: 2, name: runsSaid(dayPlus(played.day, -6), played.day) }),
  ).toBeVisible();
  await expect(page.getByText("The last 7 days", { exact: true })).toBeVisible();
  await expect(howManyDays(page, 7)).toHaveAttribute("aria-checked", "true");
  // The box has played for twenty-five minutes of them, and nothing went wrong in those.
  await expect(page.getByText("Nothing to look at in these days")).toBeVisible();
  await expect(
    page.getByText(
      "No gap in the log, the emergency list never played, the one bulletin was fresh and no file broke on air.",
    ),
  ).toBeVisible();
  const reach = page.getByText(/^The box's log has these days from /);
  await expect(reach).toContainText(`${hh}:00:00 to`);
  await expect(reach).toContainText(`${hh}:24:40: 24 min.`);
  await expect(reach).toContainText("Nothing before the box's first play is judged, and nothing after its newest.");
  const inFigures = qualityFigures(page);
  await expect(inFigures.getByText("24 min", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("of 7 days", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("no time without a play", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("never on air", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("all fresh", { exact: true })).toBeVisible();
  // The hour is still on air: its plan is held against the log once the log reaches over all of it.
  await expect(inFigures.getByText("none to judge", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("none broke on air", { exact: true })).toBeVisible();

  // Day by day: the log starts today.
  await expect(qualityDays(page)).toHaveCount(7);
  await expect(qualityDays(page).filter({ hasText: "Not in the log" })).toHaveCount(6);
  await expect(qualityDays(page).first()).toContainText(weekDaySaid(dayPlus(played.day, -6)));
  await expect(qualityDays(page).last()).toContainText(weekDaySaid(played.day));
  await expect(qualityDays(page).last()).toContainText("Today");
  await expect(qualityDays(page).last()).toContainText("24 min");
  await expect(qualityDays(page).last()).toContainText("Clean");
  await expect(whatHappened(page).getByText("Nothing happened that needs a look")).toBeVisible();
  await expect(whatHappened(page).getByRole("table")).toHaveCount(0);
  await shot(page, "log-quality-clean-light");

  // Days to come have no log: nothing comes after days that end today.
  await expect(page.getByRole("button", { name: "The 7 days after" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Until today" })).toHaveCount(0);
  // The days before the first play: the report says where the log starts, and leads there.
  await page.getByRole("link", { name: "The 7 days before" }).click();
  await expect(page).toHaveURL(`${quality}?until=${dayPlus(played.day, -7)}`);
  await expect(
    page.getByRole("heading", { level: 2, name: runsSaid(dayPlus(played.day, -13), dayPlus(played.day, -7)) }),
  ).toBeVisible();
  await expect(page.getByText("The last 7 days", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^The log starts on /)).toBeVisible();
  await expect(page.getByText("Nothing was written down before that day, so there is nothing to judge.")).toBeVisible();
  await expect(qualityFigures(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "The 7 days after" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Until today" })).toBeVisible();
  await page.getByRole("link", { name: "Go to the first days of the log" }).click();
  await expect(page).toHaveURL(quality);
  await expect(page.getByText("Nothing to look at in these days")).toBeVisible();

  // Thirty days are in the address, and a day leads to its plays.
  await howManyDays(page, 30).click();
  await expect(page).toHaveURL(`${quality}?days=30`);
  await expect(page.getByText("The last 30 days", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("of 30 days", { exact: true })).toBeVisible();
  await expect(qualityDays(page)).toHaveCount(30);
  await page.getByRole("link", { name: "The 30 days before" }).click();
  await expect(page).toHaveURL(`${quality}?until=${dayPlus(played.day, -30)}&days=30`);
  await page.getByRole("link", { name: "Until today" }).click();
  await expect(page).toHaveURL(`${quality}?days=30`);
  await qualityDays(page)
    .last()
    .getByRole("link", { name: weekDaySaid(played.day) })
    .click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/log`);
  await expect(logRow(page, "Harbour Wall")).toBeVisible();

  // An address that names no real day and no period the page offers is the last seven days.
  await page.goto(`${quality}?until=2026-02-30&days=99`);
  await expect(page.getByText("The last 7 days", { exact: true })).toBeVisible();
  await expect(qualityDays(page)).toHaveCount(7);
  // A day to come is today.
  await page.goto(`${quality}?until=${dayPlus(played.day, 3)}&days=14`);
  await expect(page.getByText("The last 14 days", { exact: true })).toBeVisible();
  await expect(qualityDays(page).last()).toContainText("Today");

  // The other station has had no box on air.
  await page.goto(`/o/${scene.org.slug}/s/polder/log/quality`);
  await expect(heading(page, "On-air quality")).toBeVisible();
  await expect(page.getByText("Nothing has been on air yet")).toBeVisible();
  await expect(page.getByText("The report fills by itself once a box is on air at the station")).toBeVisible();
  await expect(qualityFigures(page)).toHaveCount(0);
});

/** What a search of the log found, and its plays, the newest first. */
const whatWasFound = (page: Page) => page.getByRole("region", { name: "What was found" });
const foundPlays = (page: Page) => whatWasFound(page).locator("tbody").getByRole("row");
const inWhichDays = (page: Page, days: "All the log" | "7 days" | "30 days" | "A year") =>
  page.getByRole("radio", { name: days, exact: true });

test("log: a title, an artist or a bulletin is looked up: every time it aired, each leading to its hour of the log and to its item", async ({
  page,
}) => {
  const played = inBrussels(await programmeIsMade(page));
  const hh = played.hh;
  const today = fullDaySaid(played.day);
  const searching = `/o/${scene.org.slug}/s/dune/log/search`;
  await page.goto(`/o/${scene.org.slug}/s/dune/log`);
  // The log names no client: anyone who sees the station looks things up in it.
  await signIn(page, scene.viewer, viewerPassword);
  await logPages(page).getByRole("link", { name: "Search" }).click();
  await expect(page).toHaveURL(searching);
  await expect(heading(page, "Search")).toBeVisible();
  await expect(logPages(page).getByRole("link", { name: "Search" })).toHaveAttribute("aria-current", "page");
  await expect(logPages(page).getByRole("link", { name: "Plays" })).not.toHaveAttribute("aria-current");
  await expect(menu(page).getByRole("link", { name: "Log" })).toHaveAttribute("aria-current", "page");
  // Nothing is looked for yet, so nothing is asked.
  await expect(page.getByText("Look something up in the log")).toBeVisible();
  await expect(whatWasFound(page)).toHaveCount(0);
  await expect(inWhichDays(page, "All the log")).toHaveAttribute("aria-checked", "true");

  // Typing asks, a moment after the last key: words of the artist and of the title together.
  const words = search(page.getByRole("main"), "Search the log");
  await words.fill("breakwaters low");
  await expect(foundPlays(page)).toHaveCount(1);
  await expect(page).toHaveURL(/[?&]q=breakwaters(\+|%20)low$/);
  await expect(whatWasFound(page).getByText("1 play", { exact: true })).toBeVisible();
  await expect(whatWasFound(page)).toContainText(`It aired on ${today} at ${hh}:03.`);
  const song = foundPlays(page).first();
  await expect(song).toContainText(today);
  await expect(song).toContainText(`${hh}:03:50`);
  await expect(song).toContainText("Low Tide");
  await expect(song).toContainText("The Breakwaters");
  await expect(song).toContainText("3:58");
  await expect(whatWasFound(page).getByText("1–1 of 1")).toBeVisible();
  // The address says what is looked for: a reload asks the same.
  await page.reload();
  await expect(words).toHaveValue("breakwaters low");
  await expect(foundPlays(page)).toHaveCount(1);

  // A bulletin goes by its feed's name, and the jingle that has the word stands beside it, the newest first.
  await words.fill("news");
  await expect(foundPlays(page)).toHaveCount(2);
  await expect(whatWasFound(page).getByText("2 plays", { exact: true })).toBeVisible();
  await expect(whatWasFound(page)).toContainText(
    `The first on ${today} at ${hh}:00, the newest on ${today} at ${hh}:00.`,
  );
  const bulletin = foundPlays(page).first();
  await expect(bulletin).toContainText(`${hh}:00:10`);
  await expect(bulletin).toContainText("2:52");
  // A bulletin is no item of the library: only its time leads somewhere.
  await expect(bulletin.getByRole("link")).toHaveCount(1);
  await expect(foundPlays(page).last()).toContainText(`${hh}:00:05`);
  await expect(foundPlays(page).last().getByRole("link", { name: "News intro" })).toBeVisible();

  // The days it is kept to are in the address and in what is said.
  await inWhichDays(page, "7 days").click();
  await expect(page).toHaveURL(`${searching}?q=news&days=7`);
  await expect(whatWasFound(page).getByText("2 plays in the last 7 days", { exact: true })).toBeVisible();
  // What never aired says so, and leads from the days to all the log.
  await words.fill("zeppelin");
  await expect(whatWasFound(page).getByText("Nothing like that aired in the last 7 days")).toBeVisible();
  await expect(foundPlays(page)).toHaveCount(0);
  await whatWasFound(page).getByRole("link", { name: "Look in all the log" }).click();
  await expect(page).toHaveURL(`${searching}?q=zeppelin`);
  await expect(whatWasFound(page).getByText("Nothing like that aired", { exact: true })).toBeVisible();
  await expect(whatWasFound(page).getByText("0 plays", { exact: true })).toBeVisible();
  await expect(inWhichDays(page, "All the log")).toHaveAttribute("aria-checked", "true");

  // One word that three artists have.
  await words.fill("the");
  await expect(foundPlays(page)).toHaveCount(3);
  await expect(foundPlays(page).nth(0)).toContainText("Harbour Wall");
  await expect(foundPlays(page).nth(1)).toContainText("Rosa and the Regulars");
  await expect(foundPlays(page).nth(2)).toContainText("Low Tide");
  await page.setViewportSize({ width: 1440, height: 700 });
  await shot(page, "log-search-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "log-search-dark");
  await page.emulateMedia({ colorScheme: "light" });
  // On a phone the artist stands under the title, and nothing is wider than the phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(foundPlays(page).nth(0)).toContainText("The Tidelines");
  await noOverflow(page);
  await shot(page, "log-search-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // When it aired leads to that hour of the log.
  await foundPlays(page)
    .nth(0)
    .getByRole("link", { name: new RegExp(`${hh}:20:26$`) })
    .click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/log?hour=${played.hour}`);
  await expect(logRow(page, "Harbour Wall")).toContainText(`${hh}:20:26`);
  await page.goBack();
  // Its title leads to its item, and the item's page back to every time it aired.
  await foundPlays(page).nth(0).getByRole("link", { name: "Harbour Wall" }).click();
  await expect(heading(page, "Harbour Wall")).toBeVisible();
  await page.getByRole("link", { name: "When it aired" }).click();
  await expect(page).toHaveURL(new RegExp(`${searching}\\?item=itm_[0-9a-z]{26}$`));
  await expect(heading(page, "Search")).toBeVisible();
  await expect(page.getByText("Only the plays of")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Harbour Wall by The Tidelines" })).toBeVisible();
  await expect(words).toHaveValue("");
  await expect(foundPlays(page)).toHaveCount(1);
  await expect(foundPlays(page).first()).toContainText(`${hh}:20:26`);
  await shot(page, "log-search-item-light");
  // Words beside it narrow it down further, and words it does not have lead to the words alone.
  await words.fill("rosa");
  await expect(whatWasFound(page).getByText("Nothing like that aired", { exact: true })).toBeVisible();
  await whatWasFound(page).getByRole("link", { name: "Look for the words alone" }).click();
  await expect(page).toHaveURL(`${searching}?q=rosa`);
  await expect(foundPlays(page)).toHaveCount(1);
  await expect(foundPlays(page).first()).toContainText("Dance Hall Sunday");

  // An item that never aired says so: Paper Boats has no audio.
  await page.goto(`/o/${scene.org.slug}/s/dune/library?q=paper+boats`);
  await itemRow(page, "Paper Boats").getByRole("link", { name: "Paper Boats" }).click();
  await page.getByRole("link", { name: "When it aired" }).click();
  await expect(whatWasFound(page).getByText("It has not aired here", { exact: true })).toBeVisible();
  await expect(whatWasFound(page)).toContainText("The log of this station has no play of Paper Boats by Juno Hale.");
  await page.getByRole("link", { name: "Search everything" }).click();
  await expect(page).toHaveURL(searching);
  await expect(page.getByText("Look something up in the log")).toBeVisible();

  // An address that names no item, no period the page offers and no page looks for the words alone.
  await page.goto(`${searching}?q=tide&item=boats&days=14&page=0`);
  await expect(foundPlays(page)).toHaveCount(2);
  await expect(inWhichDays(page, "All the log")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Only the plays of")).toHaveCount(0);
  // A page past the last one leads back to the first.
  await page.goto(`${searching}?q=tide&page=4`);
  await expect(whatWasFound(page).getByText("There is no such page")).toBeVisible();
  await whatWasFound(page).getByRole("link", { name: "To the first page" }).click();
  await expect(page).toHaveURL(`${searching}?q=tide`);
  await expect(foundPlays(page)).toHaveCount(2);

  // The other station has had no box on air: the same words find nothing there.
  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.goto(`/o/${scene.org.slug}/s/polder/log/search?q=tide`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Search")).toBeVisible();
  await expect(whatWasFound(page).getByText("Nothing like that aired", { exact: true })).toBeVisible();
});

// From here on Radio Dune has clients and campaigns, and every screen of its hours shows spots.

const Ads = z.object({ now: z.iso.datetime(), day: z.string() });

/** Radio Dune has clients, campaigns and a second break in its clock; answers the first day without a schedule. */
async function adsAreBooked(page: Page): Promise<string> {
  const reply = await page.request.post("/__test/ads");
  expect(reply.ok()).toBe(true);
  const told = Ads.parse(await reply.json());
  await page.clock.setFixedTime(new Date(told.now));
  return told.day;
}

const figures = (page: Page) => page.getByRole("region", { name: "The day in figures" });
/** The grid of the day: a row for every hour, a cell for every break. */
const breaksOfDay = (page: Page) => page.getByRole("table", { name: /^The ad breaks of / });
/** A break in the grid, by its hour and what it is called. */
const breakAt = (page: Page, hour: string, name: string) =>
  breaksOfDay(page).getByRole("link", { name: new RegExp(`^${hour}, ${name}: \\d+ spots?$`) });
/** A break of the grid lies within what the grid's box shows of itself, top to bottom. */
const showsInItsBox = (cell: Locator): Promise<boolean> =>
  cell.evaluate((element) => {
    const box = element.closest("table")?.parentElement;
    if (!box) return false;
    const shown = box.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    return own.top >= shown.top - 1 && own.bottom <= shown.bottom + 1;
  });

/** The break that is open beside the grid. */
const openBreak = (page: Page) => page.getByRole("region", { name: /^The ad break of \d\d:00 · / });
/** The row of the open break with this spot or tune. */
const spotRow = (page: Page, name: string) =>
  openBreak(page)
    .getByRole("row")
    .filter({ has: page.getByText(name, { exact: true }) });

test("ads: a day's breaks hour by hour with whose spots stand in them, and one break spot by spot", async ({
  page,
}) => {
  const day = await adsAreBooked(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await menu(page).getByRole("link", { name: "Ads", exact: true }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads`);
  await expect(heading(page, "Ads")).toBeVisible();

  // Today: the hour on air is marked, and the next break that holds a spot is open.
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  const live = breaksOfDay(page).getByRole("row").filter({ hasText: "Now" });
  await expect(live).toHaveCount(1);
  await expect(live).toContainText("Crumb and Crust");
  await expect(live).toContainText("Wheelhouse Cycles");
  await expect(openBreak(page)).toContainText("After the news");
  await expect(openBreak(page)).toContainText(/Planned at \d\d:03:10/);
  await expect(openBreak(page)).toContainText("1 of 3 spots · 0:25 of 1:30 · 2 places and 1:05 free");
  await expect(openBreak(page)).toContainText("On air for 0:28, with the tunes around its spots");
  await expect(spotRow(page, "Ads open")).toContainText("Opens the ad break");
  await expect(spotRow(page, "Wheelhouse Cycles")).toContainText("Bike shops");
  await expect(spotRow(page, "Wheelhouse Cycles")).toContainText("Bike shop open day · CP2 · Open day");
  await expect(figures(page)).toContainText("Still to come");
  await expect(figures(page)).toContainText("in hours that have not started");
  // The hours before the station's first schedule played nothing of Tinbox's: they are not listed.
  await expect(breaksOfDay(page).getByRole("columnheader")).toHaveText(["Hour", /^After the news/]);
  await expect(breaksOfDay(page).locator("tbody").getByRole("row").first()).toContainText("09:00");
  await page.mouse.move(0, 0);
  await shot(page, "ads-today-light");

  // Tomorrow was generated when the clock had one break: it keeps that one.
  await page.getByRole("link", { name: "The day after" }).click();
  await expect(page.getByText("Tomorrow", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/ads\?day=\d{4}-\d\d-\d\d$/);
  await expect(breaksOfDay(page).getByRole("columnheader")).toHaveText(["Hour", /^After the news/]);
  await expect(breaksOfDay(page).locator("tbody").getByRole("row")).toHaveCount(24);
  await expect(figures(page)).not.toContainText("Still to come");

  // The day after has no schedule yet: its hours take the clock's two breaks.
  await page.getByRole("link", { name: "The day after" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads?day=${day}`);
  await expect(breaksOfDay(page).getByRole("columnheader")).toHaveText([
    "Hour",
    "After the newsUp to 3 spots, 1:30",
    "After the identUp to 4 spots, 2:00",
  ]);
  await expect(breaksOfDay(page).locator("tbody").getByRole("row")).toHaveCount(24);
  await expect(figures(page)).toContainText("28");
  await expect(figures(page)).toContainText("5 advertisers and 1 of the station's own");
  await expect(figures(page)).toContainText("10:10");
  await expect(figures(page)).toContainText("of 1:24:00 at most");
  await expect(figures(page)).toContainText("21 / 48");
  await expect(figures(page)).toContainText("27 empty");
  await expect(figures(page)).toContainText("To look at4ad breaks");

  // Nothing is asked for: the first break that holds a spot is open.
  await expect(openBreak(page)).toContainText("07:00 · After the news");
  await expect(breakAt(page, "07:00", "After the news")).toHaveAttribute("aria-current", "true");
  await expect(openBreak(page)).toContainText(
    "The hour has no schedule yet: the ad break plays where the hour's clock puts it",
  );
  await expect(spotRow(page, "Crumb and Crust")).toContainText("Bakeries");
  await expect(spotRow(page, "Crumb and Crust")).toContainText("Bakery spring · CP1 · Fresh every morning");
  await expect(spotRow(page, "Crumb and Crust")).toContainText("0:20");

  // Two bike shops in one break: the grid flags it, and the break says which spot gave way.
  const noon = breakAt(page, "12:00", "After the news");
  await expect(noon).toContainText("Wheelhouse Cycles");
  await expect(noon).toContainText("Spoke and Saddle");
  await expect(noon).toContainText("1 to look at");
  await expect(noon).toContainText("2/3");
  await noon.click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads?day=${day}&hour=12&nr=1`);
  await expect(openBreak(page)).toContainText("12:00 · After the news");
  await expect(openBreak(page).getByText("1 thing to look at in this ad break")).toBeVisible();
  await expect(
    openBreak(page).getByRole("list", { name: "To look at in this ad break" }).getByRole("listitem"),
  ).toHaveText(["Spoke and Saddle shares the ad break with a spot of the same sector."]);
  await expect(spotRow(page, "Spoke and Saddle").getByText("Same sector twice", { exact: true })).toBeVisible();
  await expect(spotRow(page, "Spoke and Saddle")).toContainText("Winter service · CP3 · Winter service");
  await expect(openBreak(page).getByRole("row")).toHaveCount(4);

  // A spot booked before its audio arrived stands in the plan, and says it will not play.
  await breakAt(page, "16:00", "After the ident").click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads?day=${day}&hour=16&nr=2`);
  await expect(openBreak(page)).toContainText("16:00 · After the ident");
  await expect(openBreak(page).getByRole("listitem")).toHaveText([
    "Clearview Opticians will not play: no audio is stored for it.",
  ]);
  await expect(spotRow(page, "Clearview Opticians").getByText("No audio", { exact: true })).toBeVisible();
  await expect(spotRow(page, "Clearview Opticians")).toContainText("Two for one · CP5 · Two for one");
  // This break has no tune around its spots.
  await expect(openBreak(page).getByText("Opens the ad break")).toHaveCount(0);
  await expect(openBreak(page).getByRole("row")).toHaveCount(3);

  // The station's own promo, placed by hand and locked: nobody's spot.
  await breakAt(page, "10:00", "After the ident").click();
  const promo = spotRow(page, "Radio Dune in your pocket");
  await expect(promo).toContainText("the station's own");
  await expect(promo.getByText("Placed by hand", { exact: true })).toBeVisible();
  await expect(promo.getByText("Locked", { exact: true })).toBeVisible();
  await expect(openBreak(page)).toContainText("2 of 4 spots · 0:25 of 2:00 · 2 places and 1:35 free");

  // Tall enough for the whole day: the sidebar stands beside all of it in the picture.
  await noon.click();
  await expect(openBreak(page)).toContainText("12:00 · After the news");
  await page.setViewportSize({ width: 1440, height: 1440 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await breakAt(page, "16:00", "After the ident").click();
  await expect(openBreak(page)).toContainText("16:00 · After the ident");
  await page.mouse.move(0, 0);
  await shot(page, "ads-no-audio-light");

  // A break nobody booked does not play.
  await breakAt(page, "03:00", "After the news").click();
  await expect(openBreak(page)).toContainText("Empty: it will not play");
  await expect(openBreak(page)).toContainText("0 of 3 spots · 0:00 of 1:30 · 3 places and 1:30 free");
  await expect(
    openBreak(page).getByText("No spot stands in this ad break, so it does not play: the music goes on."),
  ).toBeVisible();
  await expect(openBreak(page).getByRole("table")).toHaveCount(0);

  // On a phone the grid is a box that scrolls both ways, the open break shows below it with its
  // hour in sight, and the page stays as wide as the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await breakAt(page, "23:00", "After the news").click();
  await expect(openBreak(page)).toContainText("23:00 · After the news");
  await page.goto(`/o/${scene.org.slug}/s/dune/ads?day=${day}&hour=12&nr=1`);
  await expect(openBreak(page)).toContainText("12:00 · After the news");
  await expect.poll(() => showsInItsBox(breakAt(page, "12:00", "After the news"))).toBe(true);
  await expect.poll(() => showsInItsBox(breakAt(page, "23:00", "After the news"))).toBe(false);
  await noOverflow(page);
  await shot(page, "ads-phone-light");
});

test("ads: who has no part in the ads reads the spots by their titles, never whose they are", async ({ page }) => {
  const day = await adsAreBooked(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads?day=${day}&hour=12&nr=1`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "Ads")).toBeVisible();
  await expect(openBreak(page)).toContainText("12:00 · After the news");
  await expect(spotRow(page, "Bike shop open day")).toContainText("CP2");
  await expect(spotRow(page, "Winter service").getByText("Same sector twice", { exact: true })).toBeVisible();
  await expect(openBreak(page).getByRole("listitem")).toHaveText([
    "Winter service shares the ad break with a spot of the same sector.",
  ]);
  await expect(breakAt(page, "12:00", "After the news")).toContainText("Bike shop open day");
  await expect(breakAt(page, "10:00", "After the ident")).toContainText("Radio Dune in your pocket");
  await expect(figures(page)).toContainText("28");
  await expect(figures(page)).not.toContainText("advertiser");
  // No client and no sector anywhere on the page.
  await expect(page.getByText(/Wheelhouse Cycles|Spoke and Saddle|Crumb and Crust|Café Luna|Bike shops/)).toHaveCount(
    0,
  );
  await expect(page.getByText("the station's own")).toHaveCount(0);
  // Placing and moving spots is for who plans the station's ads: nothing is offered here.
  await expect(openBreak(page).getByRole("button")).toHaveCount(0);
  await expect(openBreak(page)).not.toContainText("stays where it is when the ads are planned again");
  await page.setViewportSize({ width: 1440, height: 1440 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-viewer-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // An address that names no real day or break opens today, on the next break that holds a spot.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads?day=2026-02-30&hour=77&nr=9`);
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(openBreak(page)).toContainText(/Planned at \d\d:03:10/);
  await expect(spotRow(page, "Bike shop open day")).toBeVisible();
});

test("ads: a station whose hours have no break says so", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/ads`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Ads")).toBeVisible();
  await expect(page.getByText(/^No ad breaks on \w{3} \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await expect(breaksOfDay(page)).toHaveCount(0);
  await shot(page, "ads-empty-light");
});

/** The pages of the Ads screen, for who may see what is booked. */
const adsPages = (page: Page) => page.getByRole("navigation", { name: "The pages of Ads" });
/** The list of campaigns, and the names in it from top to bottom. */
const campaignsTable = (page: Page) => page.getByRole("table", { name: /^Campaigns: / });
const campaignNames = (page: Page) => campaignsTable(page).locator("tbody").getByRole("row").getByRole("link");
const campaignRow = (page: Page, name: string) =>
  campaignsTable(page)
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name, exact: true }) });
/** The week's plays of the campaign that is open: a row per day, a link per play. */
const playsOfWeek = (page: Page) => page.getByRole("table", { name: /^The plays of the week of / });

/** The date so many days from a day. The story starts on whichever Monday comes next, so its dates are told from today. */
const dayPlus = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
function dateParts(day: string): Record<string, string> {
  const parts: Record<string, string> = {};
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  for (const part of format.formatToParts(new Date(`${day}T12:00:00Z`))) parts[part.type] = part.value;
  return parts;
}
/** A date as a line of the Ads screens has it: "14 Dec", with its year when that is not today's. */
function dateSaid(day: string, today: string): string {
  const at = dateParts(day);
  const short = `${at["day"] ?? ""} ${at["month"] ?? ""}`;
  return at["year"] === dateParts(today)["year"] ? short : `${short} ${at["year"] ?? ""}`;
}
/** First to last day, as a campaign's line has it: "14 Dec 2026 – 12 Feb 2027", "1 Jan – 31 Dec 2026". */
function runsSaid(from: string, to: string): string {
  const last = dateParts(to);
  return `${dateSaid(from, to)} – ${last["day"] ?? ""} ${last["month"] ?? ""} ${last["year"] ?? ""}`;
}
/** A day of a week: "Wed 16 Dec". */
const weekDaySaid = (day: string): string => {
  const at = dateParts(day);
  return `${at["weekday"] ?? ""} ${at["day"] ?? ""} ${at["month"] ?? ""}`;
};

test("ads: what is booked: the campaigns with whose they are, what they ask and how they stand", async ({ page }) => {
  const today = dayPlus(await adsAreBooked(page), -2);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await signIn(page, scene.owner, scene.password);
  await expect(adsPages(page).getByRole("link", { name: "Ad breaks" })).toHaveAttribute("aria-current", "page");
  // The page of the campaigns says how many run or are still to come.
  const campaigns = adsPages(page).getByRole("link", { name: /^Campaigns/ });
  await expect(campaigns).toHaveText(/^Campaigns\s*8$/);
  await campaigns.click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/campaigns`);
  await expect(heading(page, "Campaigns")).toBeVisible();
  await expect(campaigns).toHaveAttribute("aria-current", "page");
  await expect(adsPages(page).getByRole("link", { name: "Ad breaks" })).not.toHaveAttribute("aria-current");
  await expect(menu(page).getByRole("link", { name: "Ads", exact: true })).toHaveAttribute("aria-current", "page");

  const numbers = page.getByRole("region", { name: "The campaigns in figures" });
  await expect(numbers).toHaveText(/Running\s*6\s*2 still to start/);
  await expect(numbers).toHaveText(new RegExp(`Plays this week\\s*\\d+\\s*in the week of ${dateSaid(today, today)}`));
  await expect(numbers).toHaveText(
    new RegExp(`Ending soon\\s*1\\s*the first on ${dateSaid(dayPlus(today, 6), today)}`),
  );
  await expect(numbers).toHaveText(/To look at\s*3\s*campaigns/);

  // What runs first, the soonest to end on top; then what is still to come.
  await expect(campaignNames(page)).toHaveText([
    "Weekend rides",
    "Brunch",
    "Fresh every morning",
    "Open day",
    "Two for one",
    "Winter service",
    "Spring collection",
    "Back to school",
  ]);
  const rides = campaignRow(page, "Weekend rides");
  await expect(rides).toContainText("Spoke and Saddle · Bike shops");
  await expect(rides).toContainText("Winter service · 0:30");
  await expect(rides).toContainText("3 at the weekend · After the ident");
  await expect(rides).toContainText("10 11 14");
  await expect(rides.getByText("Running", { exact: true })).toBeVisible();
  await expect(rides.getByText("Ends in 6 days", { exact: true })).toBeVisible();
  await expect(campaignRow(page, "Open day")).toContainText("11 a day · After the news");
  await expect(campaignRow(page, "Open day")).toContainText("08–18");
  await expect(campaignRow(page, "Open day").getByText(/^Ends /)).toHaveCount(0);
  // What stands in a campaign's way shows in its line.
  await expect(campaignRow(page, "Two for one").getByText("No audio", { exact: true })).toBeVisible();
  const spring = campaignRow(page, "Spring collection");
  await expect(spring).toContainText("Clearview Opticians");
  await expect(spring).toContainText("New frames · 0:20 and 1 more");
  await expect(spring).toContainText("4 on weekdays, 2 at the weekend · Any ad break");
  await expect(spring.getByText(`Starts ${dateSaid(dayPlus(today, 21), today)}`, { exact: true })).toBeVisible();
  const unfinished = campaignRow(page, "Back to school");
  await expect(unfinished).toContainText("No spot yet");
  await expect(unfinished).toContainText("Nothing yet");
  await expect(unfinished.getByText("No spot", { exact: true })).toBeVisible();
  await expect(unfinished.getByText("No airing plan", { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-campaigns-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-campaigns-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Which campaigns show is in the address.
  await page.getByRole("radio", { name: /^Ending soon/ }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/campaigns?show=ending`);
  await expect(campaignNames(page)).toHaveText(["Weekend rides"]);
  await page.getByRole("radio", { name: /^Over/ }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/campaigns?show=over`);
  await expect(campaignNames(page)).toHaveText(["Harvest loaf", "Summer terrace"]);
  await expect(campaignRow(page, "Harvest loaf").getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(
    campaignRow(page, "Summer terrace").getByText(`Ended ${dateSaid(dayPlus(today, -44), today)}`, { exact: true }),
  ).toBeVisible();
  await page.getByRole("radio", { name: /^All/ }).click();
  await expect(campaignNames(page)).toHaveCount(10);
  await page.reload();
  await expect(page.getByRole("radio", { name: /^All/ })).toBeChecked();
  await expect(campaignNames(page)).toHaveCount(10);
  // An address that asks for nothing this page knows shows what runs and is to come.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/campaigns?show=everything`);
  await expect(page.getByRole("radio", { name: /^Running and to come/ })).toBeChecked();
  await expect(campaignNames(page)).toHaveCount(8);

  // On a phone the list keeps to the screen: a campaign, this week's plays and how it stands.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rides.getByText("Ends in 6 days", { exact: true })).toBeVisible();
  await expect(rides.getByText("3 at the weekend · After the ident")).toBeHidden();
  await noOverflow(page);
  await shot(page, "ads-campaigns-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // The other station lists what is asked of it, and what is asked of no station yet.
  await page.goto(`/o/${scene.org.slug}/s/polder/ads/campaigns`);
  await expect(campaignNames(page)).toHaveText([
    "Reading week",
    "Polder mornings",
    "Spring collection",
    "Back to school",
  ]);
  await expect(adsPages(page).getByRole("link", { name: /^Campaigns/ })).toHaveText(/^Campaigns\s*4$/);
  await expect(campaignRow(page, "Spring collection")).toContainText("2 a day · Any ad break");
  await expect(campaignRow(page, "Spring collection")).toContainText("08–17");
});

test("ads: one campaign: its spots, what it asks hour by hour, and where its plays stand in a week", async ({
  page,
}) => {
  const day = await adsAreBooked(page);
  const today = dayPlus(day, -2);
  const runs = runsSaid(today, dayPlus(today, 60));
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/campaigns`);
  await signIn(page, scene.owner, scene.password);
  await campaignsTable(page).getByRole("link", { name: "Winter service", exact: true }).click();
  await expect(page).toHaveURL(/\/s\/dune\/ads\/campaigns\/[a-z]+_[0-9a-z]+$/);
  await expect(heading(page, "Winter service")).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: /^Campaigns/ })).toHaveAttribute("aria-current", "page");

  // Whose it is and how it stands.
  const about = page.getByRole("region", { name: "Winter service", exact: true });
  await expect(about.getByText("Running", { exact: true })).toBeVisible();
  await expect(about).toContainText(`Bike shops · ${runs} · 1 spot · 1 airing plan at this station`);
  await expect(about).toContainText("Spoke and Saddle");
  await expect(about).toContainText("No second spot of the same advertiser in an ad break");
  await expect(about).toContainText("No spot of another advertiser in the same sector in an ad break");
  await expect(rowsOf(page, "The spots of Winter service")).toHaveText([/Winter service\s*CP3\s*0:30\s*100%/]);

  // What it asks of this station: how, and in which hours of each day.
  const rule = page.getByRole("region", { name: "Airing plan 1 · 2 a day · After the news" });
  await expect(rule).toContainText("14 a week");
  await expect(rule).toContainText("Any place in the ad break");
  await expect(rule).toContainText("Once in every hour it names");
  await expect(rule).toContainText("Every week");
  await expect(rule.getByRole("list", { name: "Its hours and plays, day by day" }).getByRole("listitem")).toHaveText(
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => new RegExp(`^${name}\\s*12 13:\\s*2$`)),
  );

  // Where its plays stand this week: two a day, and each gave up standing apart from the other bike shop.
  const plays = page.getByRole("region", { name: "Plays" });
  await expect(plays.getByRole("heading", { name: `Week of ${dateSaid(today, today)}` })).toBeVisible();
  await expect(plays.getByText("This week", { exact: true })).toBeVisible();
  await expect(plays).toContainText("14 plays · 14 gave up a wish to get a place");
  await expect(playsOfWeek(page).locator("tbody").getByRole("row")).toHaveCount(7);
  await expect(playsOfWeek(page).getByRole("link")).toHaveCount(14);
  await expect(playsOfWeek(page).getByRole("row").filter({ hasText: "Today" })).toContainText(weekDaySaid(today));
  await expect(plays).toContainText("It gave up a wish of the campaign to get its place");
  await page.setViewportSize({ width: 1440, height: 1340 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-campaign-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-campaign-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // A play opens the break it stands in, on the Breaks page.
  await playsOfWeek(page)
    .getByRole("link", { name: `${weekDaySaid(day)}, 12:00, gave up a wish: open the ad break` })
    .click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads?day=${day}&hour=12&nr=1`);
  await expect(openBreak(page)).toContainText("12:00 · After the news");
  await expect(spotRow(page, "Spoke and Saddle").getByText("Same sector twice", { exact: true })).toBeVisible();

  // A campaign that is still to come: what is in its way, its two spots, and no play this week.
  await adsPages(page)
    .getByRole("link", { name: /^Campaigns/ })
    .click();
  await campaignsTable(page).getByRole("link", { name: "Spring collection", exact: true }).click();
  await expect(heading(page, "Spring collection")).toBeVisible();
  const coming = page.getByRole("region", { name: "Spring collection", exact: true });
  const starts = dayPlus(today, 21);
  await expect(coming.getByText(`Starts ${dateSaid(starts, today)}`, { exact: true })).toBeVisible();
  await expect(coming.getByText("1 thing is in the way of this campaign")).toBeVisible();
  await expect(coming.getByRole("list", { name: "In the way of this campaign" }).getByRole("listitem")).toHaveText([
    "Two for one has no audio yet: its plays are planned, and an ad break plays on without it until the audio is there.",
  ]);
  await expect(coming).toContainText("Clearview Opticians");
  await expect(coming).toContainText("None, so it is kept apart from no other advertiser");
  await expect(coming).toContainText("No spot with the same voice in an ad break");
  await expect(coming).toContainText("Also plays at Radio Polder");
  // The spot that plays most comes first.
  await expect(rowsOf(page, "The spots of Spring collection")).toHaveText([
    /New frames\s*CP6\s*0:20\s*67%/,
    new RegExp(`Two for one\\s*CP5 · from ${dateSaid(dayPlus(today, 35), today)}\\s*No audio\\s*0:35\\s*33%`),
  ]);
  const springRule = page.getByRole("region", {
    name: "Airing plan 1 · 4 on weekdays, 2 at the weekend · Any ad break",
  });
  await expect(springRule).toContainText("24 a week");
  await expect(springRule).toContainText("First in the ad break");
  await expect(springRule.getByRole("listitem")).toHaveText([
    /^Mon\s*07–18:\s*4$/,
    /^Tue\s*07–18:\s*4$/,
    /^Wed\s*07–18:\s*4$/,
    /^Thu\s*07–18:\s*4$/,
    /^Fri\s*07–18:\s*4$/,
    /^Sat\s*07–18:\s*2$/,
    /^Sun\s*07–18:\s*2$/,
  ]);
  await expect(page.getByRole("region", { name: /^Rule 2/ })).toHaveCount(0);
  await expect(plays.getByText("No plays in this week", { exact: true })).toBeVisible();
  await expect(plays).toContainText("The campaign has not started by then.");
  await expect(playsOfWeek(page)).toHaveCount(0);

  // Its first week is three weeks on, and is written in the address.
  await plays.getByRole("link", { name: "The week after" }).click();
  await expect(plays.getByText("Next week", { exact: true })).toBeVisible();
  await plays.getByRole("link", { name: "The week after" }).click();
  await plays.getByRole("link", { name: "The week after" }).click();
  await expect(page).toHaveURL(new RegExp(`/ads/campaigns/[a-z]+_[0-9a-z]+\\?week=${starts}$`));
  await expect(plays.getByRole("heading", { name: `Week of ${dateSaid(starts, today)}` })).toBeVisible();
  await expect(plays).toContainText("24 plays");
  await expect(playsOfWeek(page).getByRole("link")).toHaveCount(24);
  await expect(playsOfWeek(page).locator("tbody").getByRole("row").first()).toContainText(weekDaySaid(starts));
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-campaign-to-come-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await plays.getByRole("link", { name: "This week" }).click();
  await expect(page).toHaveURL(/\/ads\/campaigns\/[a-z]+_[0-9a-z]+$/);
  await expect(plays.getByText("No plays in this week", { exact: true })).toBeVisible();

  // On a phone the week's grid scrolls in its own box, and the page stays as wide as the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await adsPages(page)
    .getByRole("link", { name: /^Campaigns/ })
    .click();
  await campaignsTable(page).getByRole("link", { name: "Open day", exact: true }).click();
  await expect(heading(page, "Open day")).toBeVisible();
  await expect(playsOfWeek(page).locator("tbody").getByRole("row")).toHaveCount(7);
  await noOverflow(page);
  await shot(page, "ads-campaign-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A campaign that is not this organisation's does not exist.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/campaigns/cmp_00000000000000000000000000`);
  await expect(page.getByText("This campaign does not exist")).toBeVisible();
});

/** The list of clients, the names in it from top to bottom, and one client's line. */
const advertisersTable = (page: Page) => page.getByRole("table", { name: /^Advertisers: / });
const advertiserNames = (page: Page) => advertisersTable(page).locator("tbody tr > td:first-child").getByRole("link");
const advertiserRow = (page: Page, name: string) =>
  advertisersTable(page)
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name, exact: true }) });

test("ads: who the station sells to: the clients with what they have booked, and who has nothing booked", async ({
  page,
}) => {
  const today = dayPlus(await adsAreBooked(page), -2);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await signIn(page, scene.owner, scene.password);
  // The page of the advertisers says how many there are, without who is put away.
  const advertisers = adsPages(page).getByRole("link", { name: /^Advertisers/ });
  await expect(advertisers).toHaveText(/^Advertisers\s*8$/);
  await advertisers.click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/advertisers`);
  await expect(heading(page, "Advertisers")).toBeVisible();
  await expect(advertisers).toHaveAttribute("aria-current", "page");
  await expect(adsPages(page).getByRole("link", { name: /^Campaigns/ })).not.toHaveAttribute("aria-current");
  await expect(menu(page).getByRole("link", { name: "Ads", exact: true })).toHaveAttribute("aria-current", "page");

  const numbers = page.getByRole("region", { name: "The advertisers in figures" });
  await expect(numbers).toHaveText(/Advertisers\s*8\s*in 5 sectors/);
  await expect(numbers).toHaveText(/Booked\s*6\s*6 on air now/);
  const lastDay = dateSaid(dayPlus(today, 12), today);
  await expect(numbers).toHaveText(new RegExp(`Ending soon\\s*1\\s*the first on ${lastDay}`));
  await expect(numbers).toHaveText(/Nothing booked\s*2\s*1 never booked/);

  // Who is on air first, whose booking ends soonest on top.
  await expect(page.getByRole("radio", { name: /^Booked/ })).toBeChecked();
  await expect(advertiserNames(page)).toHaveText([
    "Tidewater Books",
    "Café Luna",
    "Crumb and Crust",
    "Spoke and Saddle",
    "Wheelhouse Cycles",
    "Clearview Opticians",
  ]);
  // A client of the organisation that is heard at the other station alone: it runs, with no play here.
  const books = advertiserRow(page, "Tidewater Books");
  await expect(books).toContainText("Bookshops");
  await expect(books).toContainText("Ilse Maes");
  await expect(books).toContainText("059 55 01 77");
  await expect(books.getByRole("link", { name: "Reading week", exact: true })).toBeVisible();
  await expect(books.getByRole("cell").nth(3)).toHaveText("0");
  await expect(books.getByRole("cell").nth(4)).toHaveText(lastDay);
  await expect(books.getByText("Running", { exact: true })).toBeVisible();
  await expect(books.getByText("Ends in 12 days", { exact: true })).toBeVisible();
  const bakery = advertiserRow(page, "Crumb and Crust");
  await expect(bakery).toContainText("Mila Claes");
  await expect(bakery.getByRole("link", { name: "Fresh every morning", exact: true })).toBeVisible();
  await expect(bakery).toContainText("and 1 more");
  // One of its campaigns ends on Sunday, but the other runs on: nobody needs calling.
  const saddle = advertiserRow(page, "Spoke and Saddle");
  await expect(saddle).toContainText("Bike shops");
  await expect(saddle.getByRole("link", { name: "Weekend rides", exact: true })).toBeVisible();
  await expect(saddle.getByRole("cell").nth(3)).toHaveText("20");
  await expect(saddle.getByRole("cell").nth(4)).toHaveText(dateSaid(dayPlus(today, 60), today));
  await expect(saddle.getByText(/^Ends /)).toHaveCount(0);
  // What stands in the way of a client's campaigns shows in its line.
  const optician = advertiserRow(page, "Clearview Opticians");
  await expect(optician).toContainText("No sector");
  await expect(optician.getByText("2 campaigns to look at", { exact: true })).toBeVisible();
  await expect(
    advertiserRow(page, "Wheelhouse Cycles").getByText("1 campaign to look at", { exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-advertisers-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-advertisers-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Which clients show is in the address.
  await page.getByRole("radio", { name: /^Ending soon/ }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/advertisers?show=ending`);
  await expect(advertiserNames(page)).toHaveText(["Tidewater Books"]);
  await page.getByRole("radio", { name: /^Nothing booked/ }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/advertisers?show=idle`);
  // Who was booked before, with the last day they were on air; then who never was.
  await expect(advertiserNames(page)).toHaveText(["Seaside Minigolf", "Petal and Stem"]);
  const minigolf = advertiserRow(page, "Seaside Minigolf");
  await expect(minigolf).toContainText("Last: Summer season");
  await expect(minigolf.getByRole("cell").nth(4)).toHaveText(dateSaid(dayPlus(today, -100), today));
  await expect(minigolf.getByText("Nothing booked", { exact: true })).toBeVisible();
  const florist = advertiserRow(page, "Petal and Stem");
  await expect(florist).toContainText("Florists");
  await expect(florist).toContainText("Ada Vos");
  await expect(florist).toContainText("ada@petalandstem.test");
  await expect(florist).toContainText("Never booked");
  await shot(page, "ads-advertisers-idle-light");
  await page.getByRole("radio", { name: /^All/ }).click();
  await expect(advertiserNames(page)).toHaveCount(9);
  // Who is put away comes last, and says so.
  await expect(advertiserNames(page).last()).toHaveText("Harbour Lights Hotel");
  await expect(advertiserRow(page, "Harbour Lights Hotel").getByText("Archived", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: /^All/ })).toBeChecked();
  await expect(advertiserNames(page)).toHaveCount(9);
  // An address that asks for nothing this page knows shows who has something booked.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers?show=everything`);
  await expect(page.getByRole("radio", { name: /^Booked/ })).toBeChecked();
  await expect(advertiserNames(page)).toHaveCount(6);

  // On a phone the list keeps to the screen: a client, this week's plays and how it stands.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(books.getByText("Ends in 12 days", { exact: true })).toBeVisible();
  await expect(books.getByText("Ilse Maes")).toBeHidden();
  await noOverflow(page);
  await shot(page, "ads-advertisers-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A client's campaign opens the campaign, which says where it plays.
  await books.getByRole("link", { name: "Reading week", exact: true }).click();
  await expect(heading(page, "Reading week")).toBeVisible();
  await expect(page.getByText("It does not play at this station yet")).toBeVisible();
  await expect(page.getByRole("region", { name: "Airing plans" })).toContainText("Plays at Radio Polder.");

  // The clients are the organisation's: the other station lists the same ones, with its own plays.
  await page.goto(`/o/${scene.org.slug}/s/polder/ads/advertisers`);
  await expect(adsPages(page).getByRole("link", { name: /^Advertisers/ })).toHaveText(/^Advertisers\s*8$/);
  await expect(advertiserNames(page)).toHaveCount(6);
  await expect(advertiserNames(page).first()).toHaveText("Tidewater Books");
});

test("ads: one client: how to reach them, their campaigns wherever they play, and their spots", async ({ page }) => {
  const today = dayPlus(await adsAreBooked(page), -2);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers`);
  await signIn(page, scene.owner, scene.password);
  await advertisersTable(page).getByRole("link", { name: "Crumb and Crust", exact: true }).click();
  await expect(page).toHaveURL(/\/s\/dune\/ads\/advertisers\/[a-z]+_[0-9a-z]+$/);
  await expect(heading(page, "Crumb and Crust")).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: /^Advertisers/ })).toHaveAttribute("aria-current", "page");

  // Who they are and how to reach them.
  const about = page.getByRole("region", { name: "Crumb and Crust", exact: true });
  await expect(about.getByText("Running", { exact: true })).toBeVisible();
  await expect(about).toContainText("Bakeries · 2 running · 1 over · 1 spot");
  await expect(about).toContainText("Mila Claes");
  await expect(about).toContainText("059 55 01 23");
  await expect(about.getByRole("link", { name: "mila@crumbandcrust.test" })).toHaveAttribute(
    "href",
    "mailto:mila@crumbandcrust.test",
  );
  await expect(about).toContainText("Havenstraat 12");
  await expect(about).toContainText("8400 Duinstad");
  await expect(about).toContainText("BE 0000.000.097");
  await expect(about).toContainText("C-1001");
  await expect(about).toContainText("Jonas");
  await expect(about).toContainText("Bakes through the night: call after ten.");

  // Their campaigns wherever they play: what runs first, then what is over.
  const theirs = rowsOf(page, "The campaigns of Crumb and Crust");
  await expect(theirs.getByRole("link")).toHaveText(["Fresh every morning", "Polder mornings", "Harvest loaf"]);
  await expect(theirs.nth(0)).toContainText("Bakery spring · 0:20");
  await expect(theirs.nth(0)).toContainText("3 a day · After the news");
  await expect(theirs.nth(0)).toContainText(runsSaid(today, dayPlus(today, 60)));
  // A list of one client's campaigns does not say the client again.
  await expect(theirs.nth(0)).not.toContainText("Crumb and Crust");
  await expect(theirs.nth(1)).toContainText("Plays at Radio Polder");
  await expect(theirs.nth(1).getByRole("cell").nth(3)).toHaveText("0");
  await expect(theirs.nth(2).getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(rowsOf(page, "The spots of Crumb and Crust")).toHaveText([
    /Bakery spring\s*CP1\s*0:20\s*In 2 campaigns/,
  ]);

  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-advertiser-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-advertiser-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // A campaign opens from there, and its client's name leads back.
  await theirs.getByRole("link", { name: "Polder mornings", exact: true }).click();
  await expect(heading(page, "Polder mornings")).toBeVisible();
  await expect(page.getByText("It does not play at this station yet")).toBeVisible();
  await page
    .getByRole("region", { name: "Polder mornings", exact: true })
    .getByRole("link", { name: "Crumb and Crust", exact: true })
    .click();
  await expect(heading(page, "Crumb and Crust")).toBeVisible();

  // A client of whom little is known, with a spot nobody sent the audio of.
  await adsPages(page)
    .getByRole("link", { name: /^Advertisers/ })
    .click();
  await advertisersTable(page).getByRole("link", { name: "Clearview Opticians", exact: true }).click();
  await expect(heading(page, "Clearview Opticians")).toBeVisible();
  const optician = page.getByRole("region", { name: "Clearview Opticians", exact: true });
  await expect(optician).toContainText("1 running · 1 to come · 2 spots");
  await expect(optician).toContainText("None, so it is kept apart from no other advertiser");
  await expect(optician).toContainText("Nobody is named");
  const booked = rowsOf(page, "The campaigns of Clearview Opticians");
  await expect(booked.getByRole("link")).toHaveText(["Two for one", "Spring collection"]);
  await expect(booked.nth(0).getByText("No audio", { exact: true })).toBeVisible();
  await expect(booked.nth(1).getByText(`Starts ${dateSaid(dayPlus(today, 21), today)}`, { exact: true })).toBeVisible();
  // The spots a campaign plays, by their titles.
  await expect(rowsOf(page, "The spots of Clearview Opticians")).toHaveText([
    /New frames\s*CP6\s*0:20\s*In 1 campaign/,
    /Two for one\s*CP5\s*No audio\s*0:35\s*In 2 campaigns/,
  ]);

  // A client that never had a campaign.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers?show=idle`);
  await advertisersTable(page).getByRole("link", { name: "Petal and Stem", exact: true }).click();
  const florist = page.getByRole("region", { name: "Petal and Stem", exact: true });
  await expect(florist.getByText("Nothing booked", { exact: true })).toBeVisible();
  await expect(florist).toContainText("Florists · No campaign yet · 0 spots");
  await expect(florist).toContainText("Ada Vos");
  await expect(page.getByText("No campaign yet", { exact: true })).toBeVisible();
  await expect(page.getByText("No spot yet", { exact: true })).toBeVisible();

  // On a phone the lists keep to the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers`);
  await advertisersTable(page).getByRole("link", { name: "Crumb and Crust", exact: true }).click();
  await expect(heading(page, "Crumb and Crust")).toBeVisible();
  await expect(theirs).toHaveCount(3);
  await noOverflow(page);
  await shot(page, "ads-advertiser-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A client that is not this organisation's does not exist.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers/adv_00000000000000000000000000`);
  await expect(page.getByText("This advertiser does not exist")).toBeVisible();
});

test("ads: a client is added with a sector of their own, changed, put away and brought back, by who sells the ads", async ({
  page,
}) => {
  await adsAreBooked(page);
  const list = `/o/${scene.org.slug}/s/dune/ads/advertisers`;
  await page.goto(list);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("link", { name: "New advertiser", exact: true }).click();
  await expect(page).toHaveURL(`${list}/new`);
  await expect(heading(page, "New advertiser")).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: /^Advertisers/ })).toHaveAttribute("aria-current", "page");

  // Nothing typed: the form says what it needs, and nothing is sent.
  const form = page.getByRole("form", { name: "New advertiser" });
  const add = form.getByRole("button", { name: "Add the advertiser" });
  await add.click();
  await expect(form.getByRole("alert")).toHaveText(["Give the advertiser a name."]);
  // What shows at a glance is said before anything is sent; that a name is taken, the API says.
  await field(form, "Name").fill("crumb and crust");
  await field(form, "Mail").fill("noor@driftwood");
  await add.click();
  await expect(form.getByRole("alert")).toHaveText(["This does not look like a mail address."]);
  await field(form, "Mail").fill("noor@driftwood.test");
  await add.click();
  await expect(form.getByRole("alert")).toHaveText(["This name is in use already."]);
  await field(form, "Name").fill("Driftwood Gallery");
  await expect(form.getByRole("alert")).toHaveCount(0);

  // A sector the organisation has is joined, in whatever spelling; one it lacks is made with the client.
  const sector = field(form, "Sector");
  await expect(sector.getByRole("option")).toHaveText([
    "No sector",
    "Bakeries",
    "Bike shops",
    "Bookshops",
    "Cafés and restaurants",
    "Florists",
    "A new sector…",
  ]);
  await sector.selectOption({ label: "A new sector…" });
  await add.click();
  await expect(form.getByRole("alert")).toHaveText(["Give the sector a name, or choose another."]);
  await field(form, "Name of the new sector").fill("bakeries");
  await expect(form).toContainText('"Bakeries" is a sector already: the advertiser joins it.');
  await field(form, "Name of the new sector").fill("Galleries");
  await expect(form).toContainText("It is made with the advertiser, for others to join.");
  await field(form, "Contact").fill("Noor Peeters");
  await field(form, "Address").fill("Zeedijk 4\n8400 Duinstad");
  await field(form, "Looked after by").fill("Jonas");
  await page.setViewportSize({ width: 1440, height: 1250 });
  await page.mouse.move(0, 0);
  await shot(page, "advertiser-new-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await add.click();

  // Their page opens, with what was typed and nothing booked.
  await expect(page).toHaveURL(/\/s\/dune\/ads\/advertisers\/adv_[0-9a-z]+$/);
  await expect(heading(page, "Driftwood Gallery")).toBeVisible();
  const about = page.getByRole("region", { name: "Driftwood Gallery", exact: true });
  await expect(about.getByText("Nothing booked", { exact: true })).toBeVisible();
  await expect(about).toContainText("Galleries · No campaign yet · 0 spots");
  await expect(about).toContainText("Noor Peeters");
  await expect(about.getByRole("link", { name: "noor@driftwood.test" })).toBeVisible();
  await expect(about).toContainText("Zeedijk 4");
  await expect(about).toContainText("8400 Duinstad");
  await expect(about).toContainText("Jonas");
  await expect(adsPages(page).getByRole("link", { name: /^Advertisers/ })).toHaveText(/^Advertisers\s*9$/);

  // The form opens on what is known. Saved as it is, it sends nothing and closes.
  await about.getByRole("button", { name: "Change" }).click();
  const change = page.getByRole("form", { name: "Change Driftwood Gallery" });
  await expect(field(change, "Name")).toHaveValue("Driftwood Gallery");
  await expect(field(change, "Sector").locator("option:checked")).toHaveText("Galleries");
  await expect(field(change, "Address")).toHaveValue("Zeedijk 4\n8400 Duinstad");
  // While the form is open nothing else is offered.
  await expect(about.getByRole("button", { name: "Archive" })).toHaveCount(0);
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);
  await expect(about.getByRole("button", { name: "Change" })).toBeVisible();

  // Another name, a phone number, no mail address and no sector: on a phone and in the dark.
  await about.getByRole("button", { name: "Change" }).click();
  await field(change, "Name").fill("Driftwood Galleries");
  await field(change, "Phone").fill("059 55 01 88");
  await field(change, "Mail").fill("");
  await field(change, "Sector").selectOption({ label: "No sector" });
  await field(change, "Notes").fill("Opens a new room in spring.");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "advertiser-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 1250 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "advertiser-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(heading(page, "Driftwood Galleries")).toBeVisible();
  const renamed = page.getByRole("region", { name: "Driftwood Galleries", exact: true });
  await expect(renamed).toContainText("No campaign yet · 0 spots");
  await expect(renamed).toContainText("None, so it is kept apart from no other advertiser");
  await expect(renamed).toContainText("059 55 01 88");
  await expect(renamed).toContainText("Opens a new room in spring.");
  await expect(renamed.getByRole("link", { name: "noor@driftwood.test" })).toHaveCount(0);

  // Put away after a question that says what it means; they then show only under All, last.
  await renamed.getByRole("button", { name: "Archive" }).click();
  const away = page.getByRole("region", { name: 'Archive "Driftwood Galleries"?' });
  await expect(away).toContainText(
    "They leave the advertisers with nothing booked and show only under All. What aired for them stays in the reports.",
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "advertiser-away-light");
  await away.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(away).toHaveCount(0);
  await renamed.getByRole("button", { name: "Archive" }).click();
  await away.getByRole("button", { name: "Archive them" }).click();
  await expect(renamed.getByText("Archived", { exact: true })).toBeVisible();
  await expect(renamed.getByRole("button", { name: "Bring back" })).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: /^Advertisers/ })).toHaveText(/^Advertisers\s*8$/);
  await page.goto(`${list}?show=idle`);
  await expect(advertiserNames(page)).toHaveText(["Seaside Minigolf", "Petal and Stem"]);
  await page.goto(`${list}?show=all`);
  await expect(advertiserNames(page)).toHaveCount(10);
  await expect(advertiserNames(page).nth(8)).toHaveText("Driftwood Galleries");
  await expect(advertiserNames(page).nth(9)).toHaveText("Harbour Lights Hotel");

  // Brought back, they are among who has nothing booked again.
  await advertiserNames(page).nth(8).click();
  await renamed.getByRole("button", { name: "Bring back" }).click();
  const back = page.getByRole("region", { name: 'Bring "Driftwood Galleries" back?' });
  await expect(back).toContainText("They stand among the organisation's advertisers again");
  await back.getByRole("button", { name: "Bring them back" }).click();
  await expect(renamed.getByRole("button", { name: "Archive" })).toBeVisible();
  await expect(renamed.getByText("Archived", { exact: true })).toHaveCount(0);
  await page.goto(`${list}?show=idle`);
  await expect(advertiserNames(page)).toHaveText(["Seaside Minigolf", "Driftwood Galleries", "Petal and Stem"]);

  // A client with something booked: what another sector does is said before it is saved, and
  // what putting them away does not do.
  await page.goto(list);
  await advertiserNames(page).filter({ hasText: "Crumb and Crust" }).click();
  const bakery = page.getByRole("region", { name: "Crumb and Crust", exact: true });
  await bakery.getByRole("button", { name: "Change" }).click();
  const theirs = page.getByRole("form", { name: "Change Crumb and Crust" });
  await expect(theirs).not.toContainText("Another sector plans");
  await field(theirs, "Sector").selectOption({ label: "Florists" });
  await expect(theirs).toContainText(
    "Another sector plans their 2 campaigns again at every station: which spots share an ad break with theirs follows the sector.",
  );
  await theirs.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(bakery).toContainText("Bakeries · 2 running · 1 over · 1 spot");
  await bakery.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("region", { name: 'Archive "Crumb and Crust"?' })).toContainText(
    "Nothing changes on air: their 2 campaigns that run or are to come play on.",
  );
  await page.getByRole("button", { name: "Leave it as it is" }).click();

  // The new client stays put away, so the lists read as they did.
  await page.goto(`${list}?show=idle`);
  await advertiserNames(page).filter({ hasText: "Driftwood Galleries" }).click();
  await renamed.getByRole("button", { name: "Archive" }).click();
  await away.getByRole("button", { name: "Archive them" }).click();
  await expect(renamed.getByRole("button", { name: "Bring back" })).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: /^Advertisers/ })).toHaveText(/^Advertisers\s*8$/);
});

test("ads: a client's spot is added from the library, spoken by another voice and taken away, by who sells the ads", async ({
  page,
}) => {
  await adsAreBooked(page);
  const list = `/o/${scene.org.slug}/s/dune/ads/advertisers`;
  await page.goto(`${list}?show=idle`);
  await signIn(page, scene.owner, scene.password);
  await advertiserNames(page).filter({ hasText: "Petal and Stem" }).click();
  await expect(heading(page, "Petal and Stem")).toBeVisible();
  const about = page.getByRole("region", { name: "Petal and Stem", exact: true });
  await expect(about).toContainText("Florists · No campaign yet · 0 spots");
  const spots = page.getByRole("region", { name: "Spots", exact: true });
  await expect(spots).toContainText("No spot yet");

  // Nothing chosen: the form says what it needs, and nothing is sent.
  await spots.getByRole("button", { name: "Add a spot" }).click();
  const form = page.getByRole("form", { name: "Add a spot to Petal and Stem" });
  const add = form.getByRole("button", { name: "Add the spot" });
  await add.click();
  await expect(form.getByRole("alert")).toHaveText(["Choose the item of the library that is their spot."]);
  // The search finds a song too. That music is not sold is said as soon as it is chosen.
  await search(form, "Spot").fill("paper boats");
  const found = form.getByRole("list", { name: "Spot: what the search found" }).getByRole("button");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(form.getByRole("alert")).toHaveText([
    "Only a spot or a promo of the library can be an advertiser's spot. This is a song.",
  ]);
  await form.getByRole("button", { name: "Choose another" }).click();
  await search(form, "Spot: choose another").fill("flowers for");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(form).toContainText("Spot · 0:20");
  await expect(form.getByRole("alert")).toHaveCount(0);
  // No spot of the organisation names who speaks it yet, so the field names nobody.
  await expect(form).toContainText("Who speaks it. A campaign can keep spots with one voice out of the same ad break.");
  await field(form, "Voice").fill("Ada");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "spot-add-light");
  await add.click();
  await expect(form).toHaveCount(0);

  // It is theirs, in no campaign yet, and can be changed and taken away.
  const theirs = rowsOf(page, "The spots of Petal and Stem");
  await expect(theirs).toHaveText([/Flowers for mum\s*CP8\s*Ada\s*0:20\s*In no campaign\s*Change\s*Take away/]);
  await expect(about).toContainText("Florists · No campaign yet · 1 spot");

  // The form opens on who speaks it. Saved as it is, it sends nothing and closes.
  const change = spots.getByRole("button", { name: "Change who speaks Flowers for mum" });
  await change.click();
  const voice = page.getByRole("form", { name: "Who speaks Flowers for mum" });
  await expect(field(voice, "Voice")).toHaveValue("Ada");
  await expect(voice).toContainText("Who speaks it, spelled as on the other spots (Ada).");
  // While the form is open nothing else is offered.
  await expect(spots.getByRole("button", { name: "Add a spot" })).toHaveCount(0);
  await voice.getByRole("button", { name: "Save" }).click();
  await expect(voice).toHaveCount(0);

  // Another voice: on a phone and in the dark.
  await change.click();
  await field(voice, "Voice").fill("Noor");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "spot-voice-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "spot-voice-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await voice.getByRole("button", { name: "Save" }).click();
  await expect(voice).toHaveCount(0);
  await expect(theirs).toHaveText([/Flowers for mum\s*CP8\s*Noor\s*0:20\s*In no campaign/]);

  // Taken away after a question that says what becomes of it.
  const take = spots.getByRole("button", { name: "Take Flowers for mum away" });
  await take.click();
  const away = page.getByRole("region", { name: 'Take "Flowers for mum" away from Petal and Stem?' });
  await expect(away).toContainText(
    "It stays in the library and is nobody's spot until it is added to an advertiser again. No campaign names it.",
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "spot-away-light");
  await away.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(away).toHaveCount(0);
  await take.click();
  await away.getByRole("button", { name: "Take it away" }).click();
  await expect(spots).toContainText("No spot yet");
  await expect(about).toContainText("Florists · No campaign yet · 0 spots");

  // A spot that a campaign names stays the client's: who speaks it can be said, and that is all.
  await page.goto(list);
  await advertiserNames(page).filter({ hasText: "Crumb and Crust" }).click();
  await expect(heading(page, "Crumb and Crust")).toBeVisible();
  await expect(spots.getByRole("button", { name: "Change who speaks Bakery spring" })).toBeVisible();
  await expect(spots.getByRole("button", { name: /^Take / })).toHaveCount(0);
  await expect(spots).toContainText(
    "A spot that a campaign names stays the advertiser's, also after the campaign is over",
  );
});

test("ads: a campaign is booked for a client, changed, cancelled, started again and removed, by who sells the ads", async ({
  page,
}) => {
  const today = dayPlus(await adsAreBooked(page), -2);
  const from = dayPlus(today, 40);
  const to = dayPlus(today, 70);
  const list = `/o/${scene.org.slug}/s/dune/ads/campaigns`;
  await page.goto(list);
  await signIn(page, scene.owner, scene.password);
  const tab = adsPages(page).getByRole("link", { name: /^Campaigns/ });
  await expect(tab).toHaveText(/^Campaigns\s*8$/);
  await page.getByRole("link", { name: "New campaign", exact: true }).click();
  await expect(page).toHaveURL(`${list}/new`);
  await expect(heading(page, "New campaign")).toBeVisible();
  await expect(tab).toHaveAttribute("aria-current", "page");

  // Nothing typed: the form says what it needs, and nothing is sent.
  const form = page.getByRole("form", { name: "New campaign" });
  const book = form.getByRole("button", { name: "Book the campaign" });
  await expect(form).toContainText("Choose the advertiser first: a campaign plays their spots.");
  await book.click();
  await expect(form.getByRole("alert")).toHaveText([
    "Choose the advertiser the campaign is for.",
    "Give the campaign a name.",
    "Choose its first day on air.",
    "Choose its last day on air.",
  ]);
  // A client that is put away is not booked for. With a client chosen, their spots are offered.
  const client = field(form, "Advertiser");
  await expect(client.getByRole("option")).toHaveText([
    "Choose an advertiser…",
    "Café Luna",
    "Clearview Opticians",
    "Crumb and Crust",
    "Petal and Stem",
    "Seaside Minigolf",
    "Spoke and Saddle",
    "Tidewater Books",
    "Wheelhouse Cycles",
  ]);
  await client.selectOption({ label: "Petal and Stem" });
  await expect(form).toContainText("This advertiser has no spot yet. A spot is added on their page");
  await client.selectOption({ label: "Clearview Opticians" });
  const offered = form.getByRole("list", { name: "The advertiser's spots" }).getByRole("listitem");
  await expect(offered).toHaveCount(2);
  await expect(form).toContainText("No spot is chosen: the campaign plays nothing until it has one.");
  const frames = form.getByRole("group", { name: "New frames" });
  const two = form.getByRole("group", { name: "Two for one" });
  await frames.getByRole("checkbox").check();
  await expect(frames).toContainText("100% of the plays");
  await expect(form).toContainText("One spot takes all of the campaign's plays.");
  await two.getByRole("checkbox").check();
  await expect(form).toContainText("2 spots share the campaign's plays by their share: 2 plays twice as often as 1.");

  // What shows at a glance is said before anything is sent: days out of order, a share that is none.
  await field(form, "Name").fill("Summer sale");
  await field(form, "Reference").fill("SO-3001");
  await field(form, "First day").fill(from);
  await field(form, "Last day").fill(dayPlus(from, -1));
  await field(frames, "Share").fill("0");
  await book.click();
  await expect(form.getByRole("alert")).toHaveText([
    "The last day lies before the first.",
    "A share is a whole number from 1 to 100.",
  ]);
  await field(form, "Last day").fill(to);
  await expect(form).toContainText("31 days on air.");
  await field(frames, "Share").fill("2");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(frames).toContainText("67% of the plays");
  await expect(two).toContainText("33% of the plays");
  // The second spot comes in ten days after the first.
  await field(two, "From").fill(dayPlus(today, 50));
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.mouse.move(0, 0);
  await shot(page, "campaign-new-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await book.click();

  // Its page opens: to come, with both spots by their share, and nothing asked of a station yet.
  await expect(page).toHaveURL(/\/s\/dune\/ads\/campaigns\/[a-z]+_[0-9a-z]+$/);
  await expect(heading(page, "Summer sale")).toBeVisible();
  const about = page.getByRole("region", { name: "Summer sale", exact: true });
  await expect(about.getByText(`Starts ${dateSaid(from, today)}`, { exact: true })).toBeVisible();
  await expect(about).toContainText(`${runsSaid(from, to)} · 2 spots · 0 airing plans at this station`);
  await expect(about).toContainText("SO-3001");
  await expect(about.getByRole("link", { name: "Clearview Opticians" })).toBeVisible();
  const spots = rowsOf(page, "The spots of Summer sale");
  await expect(spots).toHaveText([/New frames\s*CP6[\s\S]*67%/, /Two for one\s*CP5 · from [\s\S]*33%/]);
  await expect(spots.nth(1)).toContainText(`from ${dateSaid(dayPlus(today, 50), today)}`);
  await expect(tab).toHaveText(/^Campaigns\s*9$/);

  // Booking's second step, its first airing plan, waits open; left for later, the campaign asks nothing yet.
  const firstPlan = page.getByRole("form", { name: "New airing plan" });
  await expect(firstPlan).toBeVisible();
  await firstPlan.getByRole("button", { name: "Leave it" }).click();
  await expect(firstPlan).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Airing plans", exact: true })).toContainText(
    "It does not play at this station yet",
  );

  // The form opens on what is known, and the client stays. Saved as it is, it sends nothing and closes.
  await about.getByRole("button", { name: "Change" }).click();
  const change = page.getByRole("form", { name: "Change Summer sale" });
  await expect(field(change, "Name")).toHaveValue("Summer sale");
  await expect(field(change, "First day")).toHaveValue(from);
  await expect(change).toContainText("Clearview Opticians");
  await expect(change.getByRole("combobox")).toHaveCount(0);
  await expect(field(change.getByRole("group", { name: "New frames" }), "Share")).toHaveValue("2");
  await expect(field(change.getByRole("group", { name: "Two for one" }), "From")).toHaveValue(dayPlus(today, 50));
  // While the form is open nothing else is offered, and the spots are the form's to say.
  await expect(about.getByRole("button", { name: "Cancel campaign" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Spots", exact: true })).toHaveCount(0);
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);

  // One spot less, another wish for its breaks, and a note: on a phone and in the dark.
  await about.getByRole("button", { name: "Change" }).click();
  await change.getByRole("group", { name: "Two for one" }).getByRole("checkbox").uncheck();
  await expect(change).toContainText("One spot takes all of the campaign's plays.");
  await change.getByRole("checkbox", { name: "No spot with the same voice" }).check();
  await field(change, "Notes").fill("Starts with the summer window.");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "campaign-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 1250 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "campaign-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);
  await expect(about).toContainText(`${runsSaid(from, to)} · 1 spot · 0 airing plans at this station`);
  await expect(about).toContainText("No spot with the same voice in an ad break");
  await expect(about).toContainText("Starts with the summer window.");
  await expect(spots).toHaveText([/New frames\s*CP6[\s\S]*100%/]);

  // Cancelled after a question that says what becomes of it, and started again.
  await about.getByRole("button", { name: "Cancel campaign" }).click();
  const cancel = page.getByRole("region", { name: 'Cancel "Summer sale"?' });
  await expect(cancel).toContainText("It plays nothing from now on, at any station");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "campaign-cancel-light");
  await cancel.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(cancel).toHaveCount(0);
  await about.getByRole("button", { name: "Cancel campaign" }).click();
  await cancel.getByRole("button", { name: "Cancel it" }).click();
  await expect(about.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(tab).toHaveText(/^Campaigns\s*8$/);
  await about.getByRole("button", { name: "Start again" }).click();
  const again = page.getByRole("region", { name: 'Start "Summer sale" again?' });
  await expect(again).toContainText("It counts as booked again. It has no airing plan yet, so nothing is planned.");
  await again.getByRole("button", { name: "Start it again" }).click();
  await expect(about.getByText(`Starts ${dateSaid(from, today)}`, { exact: true })).toBeVisible();
  await expect(tab).toHaveText(/^Campaigns\s*9$/);

  // It has not started, so it can be removed: the list comes back without it.
  await about.getByRole("button", { name: "Remove" }).click();
  const remove = page.getByRole("region", { name: 'Remove "Summer sale"?' });
  await expect(remove).toContainText("It has not started, so nothing of it aired.");
  await remove.getByRole("button", { name: "Remove it" }).click();
  await expect(page).toHaveURL(list);
  await expect(heading(page, "Campaigns")).toBeVisible();
  await expect(tab).toHaveText(/^Campaigns\s*8$/);
  await expect(campaignNames(page).filter({ hasText: "Summer sale" })).toHaveCount(0);

  // A campaign with rules is planned again by a save, and its page says what stands where.
  await campaignsTable(page).getByRole("link", { name: "Spring collection", exact: true }).click();
  await expect(heading(page, "Spring collection")).toBeVisible();
  const spring = page.getByRole("region", { name: "Spring collection", exact: true });
  await spring.getByRole("button", { name: "Change" }).click();
  const springForm = page.getByRole("form", { name: "Change Spring collection" });
  await expect(springForm).toContainText(
    "Saving plans the campaign again from today on, at every station it has an airing plan at. What aired stays as it was.",
  );
  await field(springForm, "Reference").fill("SO-3002");
  await springForm.getByRole("button", { name: "Save" }).click();
  await expect(springForm).toHaveCount(0);
  await expect(spring).toContainText("The campaign was planned again");
  await expect(spring.getByRole("list", { name: "What planning did" }).getByRole("listitem")).toHaveText([
    /^Radio Dune: \d+ plays stand in the ad breaks from today on\.$/,
    /^Radio Polder: /,
  ]);
  await expect(spring).toContainText("SO-3002");
  // Its rules are as they were: this form says nothing of them.
  await expect(spring).toContainText("2 spots · 1 airing plan at this station");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "campaign-planned-light");
  // What planning said goes when something else is started.
  await spring.getByRole("button", { name: "Change" }).click();
  await springForm.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(spring.getByRole("list", { name: "What planning did" })).toHaveCount(0);

  // A campaign that has started is cancelled, never removed.
  await page.goto(list);
  await campaignsTable(page).getByRole("link", { name: "Winter service", exact: true }).click();
  const winter = page.getByRole("region", { name: "Winter service", exact: true });
  await expect(winter.getByRole("button", { name: "Cancel campaign" })).toBeVisible();
  await expect(winter.getByRole("button", { name: "Remove" })).toHaveCount(0);

  // From a client's page the form opens for them, with their spots.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers`);
  await advertiserNames(page).filter({ hasText: "Clearview Opticians" }).click();
  await expect(heading(page, "Clearview Opticians")).toBeVisible();
  await page
    .getByRole("region", { name: "Campaigns", exact: true })
    .getByRole("link", { name: "New campaign", exact: true })
    .click();
  await expect(page).toHaveURL(/\/s\/dune\/ads\/campaigns\/new\?client=[a-z]+_[0-9a-z]+$/);
  await expect(field(form, "Advertiser").locator("option:checked")).toHaveText("Clearview Opticians");
  await expect(offered).toHaveCount(2);
});

test("ads: what a campaign asks of a station is said rule by rule: added, changed and taken away, by who plans the ads", async ({
  page,
}) => {
  const today = dayPlus(await adsAreBooked(page), -2);
  // One week, six weeks from now: a Saturday to a Friday, long after the scene's special day.
  const from = dayPlus(today, 40);
  const to = dayPlus(today, 46);
  const list = `/o/${scene.org.slug}/s/dune/ads/campaigns`;
  await page.goto(`${list}/new`);
  await signIn(page, scene.owner, scene.password);
  const tab = adsPages(page).getByRole("link", { name: /^Campaigns/ });
  const booking = page.getByRole("form", { name: "New campaign" });
  await field(booking, "Advertiser").selectOption({ label: "Clearview Opticians" });
  await booking.getByRole("group", { name: "New frames" }).getByRole("checkbox").check();
  await field(booking, "Name").fill("Autumn eyes");
  await field(booking, "First day").fill(from);
  await field(booking, "Last day").fill(to);
  await booking.getByRole("button", { name: "Book the campaign" }).click();
  await expect(heading(page, "Autumn eyes")).toBeVisible();
  const about = page.getByRole("region", { name: "Autumn eyes", exact: true });
  await expect(about).toContainText(`${runsSaid(from, to)} · 1 spot · 0 airing plans at this station`);
  await expect(tab).toHaveText(/^Campaigns\s*9$/);

  // Booking is two steps: who also plans its ads lands on the form of its first airing plan at once,
  // and the address forgets that it asked for it.
  const none = page.getByRole("region", { name: "Airing plans", exact: true });
  const fresh = page.getByRole("form", { name: "New airing plan" });
  await expect(fresh).toBeVisible();
  await expect(none).toHaveCount(0);
  await expect(page).toHaveURL(/\/ads\/campaigns\/cmp_[0-9a-z]+$/);
  await expect(about.getByRole("button", { name: "Change" })).toHaveCount(0);

  // Nothing typed: the form says what a rule needs, and nothing is sent.
  const add = fresh.getByRole("button", { name: "Add the airing plan" });
  await add.click();
  await expect(fresh.getByRole("alert")).toHaveText([
    "Say how often it plays: no day has a play yet.",
    "Name the hours it may play in.",
  ]);

  // The weekend alone: its nights play music only, so those hours are set apart, and naming one says so.
  await field(fresh, "Saturday").fill("2");
  await field(fresh, "Sunday").fill("2");
  await expect(fresh).toContainText("4 plays a week.");
  const everyDay = fresh.getByRole("toolbar", { name: "Every day" });
  await expect(everyDay.getByRole("button")).toHaveCount(24);
  await expect(everyDay.getByRole("button", { name: /, no ad break$/ })).toHaveCount(12);
  await everyDay.getByRole("button", { name: "Every day 06, no ad break" }).click();
  await everyDay.getByRole("button", { name: "Every day 20, no ad break" }).click();
  await expect(fresh.getByRole("alert")).toHaveCount(0);
  await expect(fresh).toContainText("2 hours a day.");
  await expect(fresh).toContainText(
    "As the week's clocks stand, none of the hours it names has an ad break it may play in: its plays would find no place.",
  );
  // The weekdays play the day's clock around the clock: with them, only the weekend's two hours are left over.
  await field(fresh, "Monday").fill("2");
  await field(fresh, "Tuesday").fill("2");
  await field(fresh, "Wednesday").fill("2");
  await field(fresh, "Thursday").fill("2");
  await field(fresh, "Friday").fill("2");
  await expect(fresh).toContainText("14 plays a week.");
  await expect(everyDay.getByRole("button", { name: /, no ad break$/ })).toHaveCount(0);
  await expect(everyDay.getByRole("button", { name: "Every day 06", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(fresh).toContainText(
    "As the week's clocks stand, 4 hours it names have no ad break it may play in: Sat 06 20, Sun 06 20.",
  );

  // Once in every hour it names: the hours say how often, and the plays a day are not asked.
  await field(fresh, "Spread").selectOption({ label: "Once in every hour it names" });
  await expect(fresh).toContainText("Once in every hour it names: 14 plays a week.");
  await expect(field(fresh, "Monday")).toBeDisabled();
  // The breaks Tinbox plans at the station are offered; none ticked is any of them.
  const breaks = fresh.getByRole("group", { name: "Ad breaks" });
  await expect(breaks.getByRole("checkbox")).toHaveCount(2);
  await expect(breaks).toContainText("None is ticked: it may play in any ad break Tinbox plans.");
  await breaks.getByRole("checkbox", { name: "After the news" }).check();
  await expect(breaks).toContainText("It plays only in ad breaks of what is ticked.");
  await field(fresh, "Place in the ad break").selectOption({ label: "First in the ad break" });
  await expect(breaks).toContainText("An ad break has one first place.");
  // A cycle is two weeks or more.
  await field(fresh, "Weeks").selectOption({ label: "One week of a cycle" });
  await expect(fresh).toContainText("Counted from the week the campaign starts in.");
  await field(fresh, "Weeks in the cycle").fill("1");
  await add.click();
  await expect(fresh.getByRole("alert")).toHaveText(["A cycle is 2 to 52 weeks long."]);
  await field(fresh, "Weeks").selectOption({ label: "Every week" });
  await expect(fresh.getByRole("alert")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1900 });
  await page.mouse.move(0, 0);
  await shot(page, "rule-new-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await add.click();
  await expect(fresh).toHaveCount(0);

  // The answer says what planning did: the weekdays' plays stand, the weekend's found no break.
  const planned = page.getByRole("list", { name: "What planning did" }).getByRole("listitem");
  await expect(planned).toHaveText([
    "Radio Dune: 10 plays stand in the ad breaks from today on. 4 plays found no place, because the station has no ad break in the hours it asks for.",
  ]);
  await expect(about).toContainText(`${runsSaid(from, to)} · 1 spot · 1 airing plan at this station`);
  const rule = page.getByRole("region", { name: "Airing plan 1 · 2 a day · After the news", exact: true });
  await expect(rule).toContainText("14 a week");
  await expect(rule).toContainText("First in the ad break");
  await expect(rule).toContainText("Once in every hour it names");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "rule-planned-light");

  // The form opens on the rule as it is, in its panel; saved as it is, it sends nothing and closes.
  await rule.getByRole("button", { name: "Change airing plan 1" }).click();
  await expect(planned).toHaveCount(0);
  const change = page.getByRole("form", { name: "Change airing plan 1" });
  await expect(field(change, "Spread").locator("option:checked")).toHaveText("Once in every hour it names");
  await expect(change.getByRole("checkbox", { name: "After the news" })).toBeChecked();
  await expect(change.getByRole("checkbox", { name: "The same hours every day" })).toBeChecked();
  await expect(change.getByRole("toolbar", { name: "Every day" }).getByRole("button", { pressed: true })).toHaveText([
    "06",
    "20",
  ]);
  // While a form is open nothing else is offered.
  await expect(page.getByRole("button", { name: "Add an airing plan" })).toHaveCount(0);
  await expect(about.getByRole("button", { name: "Change" })).toHaveCount(0);
  await change.getByRole("button", { name: "Save the airing plan" }).click();
  await expect(change).toHaveCount(0);
  await expect(planned).toHaveCount(0);

  // Each day its own hours: the weekend gives up the two that have no break. On a phone and in the dark.
  await rule.getByRole("button", { name: "Change airing plan 1" }).click();
  await change.getByRole("checkbox", { name: "The same hours every day" }).uncheck();
  const days = change.getByRole("list", { name: "Its hours, day by day" });
  await expect(days.getByRole("toolbar")).toHaveCount(7);
  await expect(change).toContainText("14 hours of the week.");
  const givesUp = async (day: string) => {
    const hours = days.getByRole("toolbar", { name: day });
    await expect(hours.getByRole("button", { name: /, no ad break$/ })).toHaveCount(12);
    await hours.getByRole("button", { name: `${day} 06, no ad break` }).click();
    await hours.getByRole("button", { name: `${day} 20, no ad break` }).click();
  };
  await givesUp("Saturday");
  await givesUp("Sunday");
  await expect(change).toContainText("10 hours of the week.");
  await expect(change).toContainText("Once in every hour it names: 10 plays a week.");
  await expect(change).not.toContainText("As the week's clocks stand");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "rule-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 1900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "rule-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await change.getByRole("button", { name: "Save the airing plan" }).click();
  await expect(change).toHaveCount(0);
  await expect(planned).toHaveText(["Radio Dune: 10 plays stand in the ad breaks from today on."]);
  const weekdays = page.getByRole("region", { name: "Airing plan 1 · 2 on weekdays · After the news", exact: true });
  await expect(weekdays).toContainText("10 a week");

  // A second rule: once on Mondays, at nine in the evening, in any break.
  await page.getByRole("button", { name: "Add an airing plan" }).click();
  await field(fresh, "Monday").fill("1");
  await fresh.getByRole("toolbar", { name: "Every day" }).getByRole("button", { name: "Every day 21" }).click();
  await expect(fresh).toContainText("1 play a week.");
  await expect(fresh).not.toContainText("As the week's clocks stand");
  await add.click();
  await expect(fresh).toHaveCount(0);
  await expect(planned).toHaveText(["Radio Dune: 11 plays stand in the ad breaks from today on."]);
  await expect(about).toContainText("1 spot · 2 airing plans at this station");
  const second = page.getByRole("region", { name: "Airing plan 2 · 1 a week · Any ad break", exact: true });
  await expect(second).toContainText("Any place in the ad break");

  // Taken away after a question that says what becomes of its plays.
  await second.getByRole("button", { name: "Take airing plan 2 away" }).click();
  const away = page.getByRole("region", { name: "Take airing plan 2 away?" });
  await expect(away).toContainText(
    "Its plays to come leave the ad breaks of Radio Dune, and the campaign is planned again. What aired stays in the reports.",
  );
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "rule-away-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await away.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(away).toHaveCount(0);
  await second.getByRole("button", { name: "Take airing plan 2 away" }).click();
  await away.getByRole("button", { name: "Take it away" }).click();
  await expect(second).toHaveCount(0);
  await expect(planned).toHaveText(["Radio Dune: 10 plays stand in the ad breaks from today on."]);
  await expect(about).toContainText("1 spot · 1 airing plan at this station");
  await expect(weekdays).toBeVisible();

  // The campaign has not started: removed, it leaves the station's breaks as they were.
  await about.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("region", { name: 'Remove "Autumn eyes"?' }).getByRole("button", { name: "Remove it" }).click();
  await expect(page).toHaveURL(list);
  await expect(tab).toHaveText(/^Campaigns\s*8$/);
  await expect(campaignNames(page).filter({ hasText: "Autumn eyes" })).toHaveCount(0);
});

test("ads: a spot is put in a break by hand, moved to another place and another break and taken out, and a campaign's play is locked and let go, by who plans the ads", async ({
  page,
}) => {
  const day = await adsAreBooked(page);
  const breaks = `/o/${scene.org.slug}/s/dune/ads?day=${day}`;
  await page.goto(`${breaks}&hour=6&nr=1`);
  await signIn(page, scene.owner, scene.password);
  await expect(openBreak(page)).toContainText("06:00 · After the news");
  await expect(openBreak(page)).toContainText("0 of 3 spots · 0:00 of 1:30 · 3 places and 1:30 free");
  await expect(figures(page)).toContainText("21 / 48");
  const spots = openBreak(page).locator("tbody").getByRole("row");

  // Nothing chosen: the form says what it needs, and nothing is sent.
  await openBreak(page).getByRole("button", { name: "Add a spot" }).click();
  const adding = page.getByRole("form", { name: "Add a spot to 06:00 · After the news" });
  const add = adding.getByRole("button", { name: "Add the spot" });
  await expect(openBreak(page).getByRole("button", { name: "Add a spot" })).toHaveCount(0);
  await add.click();
  await expect(adding.getByRole("alert")).toHaveText(["Choose the spot it plays."]);
  // The search finds a song too. That music does not go in a break is said as soon as it is chosen.
  const found = adding.getByRole("list", { name: "Spot: what the search found" }).getByRole("button");
  await search(adding, "Spot").fill("paper boats");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(adding.getByRole("alert")).toHaveText([
    "Only a spot or a promo of the library goes in an ad break. This is a song.",
  ]);
  // The station's own promo plays for no campaign, and is the only spot of the break: nothing else is asked.
  await adding.getByRole("button", { name: "Choose another" }).click();
  await search(adding, "Spot: choose another").fill("in your pocket");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(adding.getByRole("alert")).toHaveCount(0);
  await expect(field(adding, "Plays for")).toHaveCount(0);
  await expect(field(adding, "Place in the ad break")).toHaveCount(0);
  await expect(adding).toContainText("A spot placed by hand stays in this ad break when the ads are planned again");
  await add.click();
  await expect(adding).toHaveCount(0);
  const promo = spotRow(page, "Radio Dune in your pocket");
  await expect(promo.getByText("Placed by hand", { exact: true })).toBeVisible();
  await expect(promo.getByText("Locked", { exact: true })).toBeVisible();
  // What a person placed is moved and taken out; it has no lock of its own.
  await expect(promo.getByRole("button")).toHaveText(["Move", "Take out"]);
  await expect(openBreak(page)).toContainText("1 of 3 spots · 0:10 of 1:30 · 2 places and 1:20 free");
  await expect(breakAt(page, "06:00", "After the news")).toContainText("Radio Dune in your pocket");
  await expect(figures(page)).toContainText("22 / 48");

  // A client's spot plays for the campaign that plays it here that day, and is put first.
  await openBreak(page).getByRole("button", { name: "Add a spot" }).click();
  await search(adding, "Spot").fill("bakery spring");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(field(adding, "Plays for").getByRole("option")).toHaveText([
    "No campaign",
    "Fresh every morning · Crumb and Crust",
  ]);
  await expect(field(adding, "Plays for").locator("option:checked")).toHaveText(
    "Fresh every morning · Crumb and Crust",
  );
  await expect(adding).toContainText("It comes on top of what the campaign's airing plan asks for.");
  await expect(field(adding, "Place in the ad break").getByRole("option")).toHaveText([
    "First, before Radio Dune in your pocket",
    "Last, after Radio Dune in your pocket",
  ]);
  await field(adding, "Place in the ad break").selectOption({ label: "First, before Radio Dune in your pocket" });
  await page.setViewportSize({ width: 1440, height: 1560 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "break-add-light");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await adding.scrollIntoViewIfNeeded();
  await shot(page, "break-add-phone-light");
  await page.setViewportSize({ width: 1440, height: 1560 });
  await add.click();
  await expect(adding).toHaveCount(0);
  await expect(spots).toHaveText([/^Ads open/, /^Crumb and Crust/, /^Radio Dune in your pocket/]);
  await expect(spotRow(page, "Crumb and Crust")).toContainText("Bakery spring · CP1 · Fresh every morning");
  await expect(spotRow(page, "Crumb and Crust").getByText("Placed by hand", { exact: true })).toBeVisible();
  // The campaign's own play of seven stands as it was planned.
  await expect(breakAt(page, "07:00", "After the news")).toContainText("Crumb and Crust");

  // The form that moves a spot opens on where it stands. Saved like that, it sends nothing and closes.
  const movePromo = openBreak(page).getByRole("button", { name: "Move Radio Dune in your pocket" });
  await movePromo.click();
  const moving = page.getByRole("form", { name: "Move Radio Dune in your pocket" });
  await expect(field(moving, "Ad break").locator("option:checked")).toHaveText(
    "06:00 · After the news · where it stands",
  );
  await expect(field(moving, "Place in the ad break").getByRole("option")).toHaveText([
    "First, before Crumb and Crust",
    "Last, after Crumb and Crust (where it stands)",
  ]);
  await moving.getByRole("button", { name: "Move it" }).click();
  await expect(moving).toHaveCount(0);
  await expect(spots).toHaveText([/^Ads open/, /^Crumb and Crust/, /^Radio Dune in your pocket/]);
  // To the first place of its break.
  await movePromo.click();
  await field(moving, "Place in the ad break").selectOption({ label: "First, before Crumb and Crust" });
  await moving.getByRole("button", { name: "Move it" }).click();
  await expect(moving).toHaveCount(0);
  await expect(spots).toHaveText([/^Ads open/, /^Radio Dune in your pocket/, /^Crumb and Crust/]);

  // To another break of the day: the page goes with it.
  await movePromo.click();
  await field(moving, "Ad break").selectOption({ label: "19:00 · After the news · 0 of 3 spots" });
  await expect(field(moving, "Place in the ad break")).toHaveCount(0);
  await moving.getByRole("button", { name: "Move it" }).click();
  await expect(page).toHaveURL(`${breaks}&hour=19&nr=1`);
  await expect(openBreak(page)).toContainText("19:00 · After the news");
  await expect(spots).toHaveText([/^Ads open/, /^Radio Dune in your pocket/]);
  await expect(breakAt(page, "06:00", "After the news")).not.toContainText("Radio Dune in your pocket");

  // A campaign's own play is locked where it stands, and let go again without a question.
  await breakAt(page, "07:00", "After the news").click();
  await expect(openBreak(page)).toContainText("07:00 · After the news");
  const bakery = spotRow(page, "Crumb and Crust");
  await expect(bakery.getByRole("button")).toHaveText(["Move", "Lock"]);
  await bakery.getByRole("button", { name: "Lock Crumb and Crust" }).click();
  await expect(bakery.getByText("Locked", { exact: true })).toBeVisible();
  await expect(bakery.getByRole("button")).toHaveText(["Move", "Unlock"]);
  await bakery.getByRole("button", { name: "Unlock Crumb and Crust" }).click();
  await expect(bakery.getByText("Locked", { exact: true })).toHaveCount(0);
  await expect(bakery.getByRole("button")).toHaveText(["Move", "Lock"]);

  // Moved to another hour, it still is the play of the hour it was planned in, and the form says so.
  await bakery.getByRole("button", { name: "Move Crumb and Crust" }).click();
  const shifting = page.getByRole("form", { name: "Move Crumb and Crust" });
  await expect(shifting).toContainText("It stays where you put it when the ads are planned again.");
  await field(shifting, "Ad break").selectOption({ label: "19:00 · After the news · 1 of 3 spots" });
  await expect(shifting).toContainText(
    "still counts as its campaign's play of 07:00: that hour gets no other in its place.",
  );
  await field(shifting, "Place in the ad break").selectOption({ label: "First, before Radio Dune in your pocket" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await shot(page, "break-move-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "break-move-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await shifting.getByRole("button", { name: "Move it" }).click();
  await expect(page).toHaveURL(`${breaks}&hour=19&nr=1`);
  await expect(spots).toHaveText([/^Ads open/, /^Crumb and Crust/, /^Radio Dune in your pocket/]);
  await expect(spotRow(page, "Crumb and Crust").getByText("Moved from 07:00", { exact: true })).toBeVisible();
  await expect(breakAt(page, "07:00", "After the news")).toContainText("Empty");

  // Letting it go is asked first: the planner then puts it back where its campaign asks for it.
  const unlock = openBreak(page).getByRole("button", { name: "Unlock Crumb and Crust" });
  await unlock.click();
  const letGo = page.getByRole("region", { name: "Unlock Crumb and Crust?" });
  await expect(letGo).toContainText(
    "This play was moved here from 07:00. Unlocked, it is the planner's again, which puts it back in the hour its campaign asks for.",
  );
  await page.mouse.move(0, 0);
  await shot(page, "break-unlock-light");
  await letGo.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(letGo).toHaveCount(0);
  await unlock.click();
  await letGo.getByRole("button", { name: "Unlock it" }).click();
  await expect(spots).toHaveText([/^Ads open/, /^Radio Dune in your pocket/]);
  await expect(breakAt(page, "07:00", "After the news")).toContainText("Crumb and Crust");

  // Taken out after a question, the two spots leave the day as it was.
  await openBreak(page).getByRole("button", { name: "Take Radio Dune in your pocket out" }).click();
  const out = page.getByRole("region", { name: "Take Radio Dune in your pocket out of this ad break?" });
  await expect(out).toContainText("It was placed by hand, so nothing puts it back.");
  await out.getByRole("button", { name: "Take it out" }).click();
  await expect(openBreak(page)).toContainText("No spot stands in this ad break");
  await breakAt(page, "06:00", "After the news").click();
  await expect(openBreak(page)).toContainText("06:00 · After the news");
  await openBreak(page).getByRole("button", { name: "Take Crumb and Crust out" }).click();
  await page
    .getByRole("region", { name: "Take Crumb and Crust out of this ad break?" })
    .getByRole("button", { name: "Take it out" })
    .click();
  await expect(openBreak(page)).toContainText("0 of 3 spots · 0:00 of 1:30 · 3 places and 1:30 free");
  await expect(figures(page)).toContainText("21 / 48");
  await expect(figures(page)).toContainText("5 advertisers and 1 of the station's own");

  // An hour that is on air keeps its breaks as they are: nothing is offered there.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await breaksOfDay(page).getByRole("row").filter({ hasText: "Now" }).getByRole("link").first().click();
  await expect(openBreak(page)).toContainText(/On air or over|Over: it was empty and did not play/);
  await expect(openBreak(page).getByRole("button")).toHaveCount(0);
  await expect(openBreak(page)).not.toContainText("stays where it is when the ads are planned again");
});

test("ads: who has no part in the ads has the breaks, and no campaigns to read", async ({ page }) => {
  await adsAreBooked(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "Ads")).toBeVisible();
  // The breaks and how they are set up are theirs to read; what is booked has no page for them.
  await expect(adsPages(page).getByRole("link")).toHaveText(["Ad breaks", "Break setup", "Sources", "Reports"]);

  // The address of the campaigns says whose they are to see, and leads back to the breaks.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/campaigns`);
  await expect(heading(page, "Campaigns")).toBeVisible();
  await expect(page.getByText("Campaigns are not yours to see")).toBeVisible();
  await expect(campaignsTable(page)).toHaveCount(0);
  await expect(page.getByText(/Wheelhouse Cycles|Spoke and Saddle|Crumb and Crust|Café Luna|Clearview/)).toHaveCount(0);
  await shot(page, "ads-campaigns-viewer-light");
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/campaigns/cmp_00000000000000000000000000`);
  await expect(page.getByText("Campaigns are not yours to see")).toBeVisible();
  // Nor is booking one: the address of the form says the same, and shows no form.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/campaigns/new`);
  await expect(page.getByText("Campaigns are not yours to see")).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  // Nor are the clients, in a list or one by one.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers`);
  await expect(heading(page, "Advertisers")).toBeVisible();
  await expect(page.getByText("Advertisers are not yours to see")).toBeVisible();
  await expect(advertisersTable(page)).toHaveCount(0);
  await expect(page.getByText(/Wheelhouse Cycles|Crumb and Crust|Tidewater Books|Mila Claes|059 55/)).toHaveCount(0);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers/adv_00000000000000000000000000`);
  await expect(page.getByText("Advertisers are not yours to see")).toBeVisible();
  // Nor is adding one: the address of the form says the same, and shows no form.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/advertisers/new`);
  await expect(page.getByText("Advertisers are not yours to see")).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  await page.getByRole("link", { name: "Open the ad breaks" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads`);
  await expect(breaksOfDay(page)).toBeVisible();
});

/** The break types of the station, a row each. */
const breakTypes = (page: Page) => page.getByRole("table", { name: "The break types of the station" });
const breakType = (page: Page, name: string) =>
  breakTypes(page)
    .locator("tbody")
    .getByRole("row")
    .filter({ hasText: new RegExp(`^${name}`) });
const setupFigures = (page: Page) => page.getByRole("region", { name: "The break setup in figures" });
const breaksLie = (page: Page) => page.getByRole("region", { name: "Where the ad breaks lie" });
const spotsComeFrom = (page: Page) => page.getByRole("region", { name: "Where spots come from" });
const setupNotes = (page: Page) => page.getByRole("list", { name: "To look at in the break setup" });

test("ads: how the breaks are set up: what a break may hold, where the breaks lie and who fills them", async ({
  page,
}) => {
  await adsAreBooked(page);
  await happens(page, "setup");
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await signIn(page, scene.owner, scene.password);
  await adsPages(page).getByRole("link", { name: "Break setup" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/setup`);
  await expect(heading(page, "Break setup")).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: "Break setup" })).toHaveAttribute("aria-current", "page");
  await expect(adsPages(page).getByRole("link", { name: "Ad breaks" })).not.toHaveAttribute("aria-current");

  // The week plays the day's clock around the clock on weekdays and from seven to seven at the
  // weekend, with two breaks an hour; the night's clock has none.
  await expect(setupFigures(page)).toContainText("Break types31 archived");
  await expect(setupFigures(page)).toContainText("Ad breaks a day24 to 48288 a week");
  await expect(setupFigures(page)).toContainText("Clocks with an ad break1 of 2of the clocks in use");
  await expect(setupNotes(page).getByRole("listitem")).toHaveText([
    "No clock has the break type “Network”, so nothing plays in it.",
    "“Ads close” closes the break type “Network” but will not play: no audio is stored for it.",
  ]);

  // The types in use by name, then the one that is put away.
  await expect(breakTypes(page).locator("tbody").getByRole("row")).toHaveCount(4);
  const cells = (name: string) => breakType(page, name).getByRole("cell");
  await expect(cells("After the ident")).toHaveText([
    "After the ident",
    "4",
    "2:00",
    "1:00",
    "No tune",
    "AnyFirstSecondLast",
    "12 to 24",
    // Three campaigns name it, and one takes any break.
    "4",
    // Who programmes the station may change it and put it away.
    "ChangeArchive",
  ]);
  await expect(cells("After the news")).toHaveText([
    "After the news",
    "3",
    "1:30",
    "1:03",
    "Opens withAds open0:03",
    "AnyFirstSecondLast",
    "12 to 24",
    "4",
    "ChangeArchive",
  ]);
  // What another planner fills is no break of a campaign that takes any break.
  await expect(cells("Network")).toHaveText([
    "NetworkFilled by Network adsIn no clock",
    "No limit",
    "No limit",
    "1:03",
    "Closes withAds close0:03No audio",
    "AnyFirstSecondLast",
    "None",
    "0",
    "ChangeArchive",
  ]);
  await expect(cells("Late night")).toHaveText([
    "Late nightArchived",
    "2",
    "No limit",
    "2:00",
    "No tune",
    "AnyFirstLast",
    "None",
    "0",
    "ChangeBring back",
  ]);

  // Where the breaks lie: the day's clock with its two breaks, and the night by name.
  const clocks = breaksLie(page).getByRole("listitem", { name: /^The clock / });
  await expect(clocks).toHaveCount(1);
  const daytime = breaksLie(page).getByRole("listitem", { name: "The clock Daytime" });
  await expect(daytime).toContainText("2 ad breaks an hour · 144 hours a week");
  await expect(daytime.getByRole("list", { name: "The ad breaks of Daytime" }).getByRole("listitem")).toHaveText([
    "03:10After the newsAfter “News”",
    "30:05After the identAfter “Station ident”",
  ]);
  await expect(breaksLie(page)).toContainText("The clock Night has no ad break: its hours play without ads.");

  const sources = spotsComeFrom(page).getByRole("listitem");
  await expect(sources).toHaveText([
    "Tinbox plannerPlaces the campaigns by their airing plansFills After the ident and After the news",
    "Network adsAnother planner: its file of the day, as OnAir Spots writes itFills Network",
  ]);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-setup-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-setup-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the table keeps what a break may hold and how often it plays.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(breakType(page, "After the news")).toContainText("1:30");
  await noOverflow(page);
  await shot(page, "ads-setup-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A clock opens in Clocks, where its places are.
  await daytime.getByRole("link", { name: "Open in Clocks" }).click();
  await expect(page).toHaveURL(/\/s\/dune\/clocks\?clock=clk_/);
  await expect(page.getByRole("region", { name: "The clock Daytime" })).toBeVisible();

  // A station that has named no break type says what one is.
  await page.goto(`/o/${scene.org.slug}/s/polder/ads/setup`);
  await expect(page.getByText("This station has no break types yet")).toBeVisible();
  await expect(breakTypes(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New break type" })).toBeVisible();
  await shot(page, "ads-setup-empty-light");
});

test("ads: who has no part in the ads reads how the breaks are set up, without what is booked", async ({ page }) => {
  await happens(page, "setup");
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/setup`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "Break setup")).toBeVisible();
  await expect(adsPages(page).getByRole("link")).toHaveText(["Ad breaks", "Break setup", "Sources", "Reports"]);
  await expect(breakTypes(page).locator("tbody").getByRole("row")).toHaveCount(4);
  // The campaigns of a break type are what is booked: not counted for them.
  await expect(breakTypes(page).getByRole("columnheader")).toHaveText([
    "Break type",
    "Most spots",
    "Most time",
    "Usual length",
    "Opens and closes with",
    "An airing plan may ask for",
    "A day",
  ]);
  await expect(breakType(page, "After the news").getByRole("cell")).toHaveCount(7);
  // Nothing offers to change a break type.
  await expect(page.getByRole("button", { name: /^(Change|Archive|Bring|New break type)/ })).toHaveCount(0);
  await expect(setupNotes(page).getByRole("listitem")).toHaveCount(2);
  await expect(breaksLie(page).getByRole("listitem", { name: "The clock Daytime" })).toBeVisible();
  await expect(spotsComeFrom(page).getByRole("listitem")).toHaveCount(2);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await shot(page, "ads-setup-viewer-light");
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("ads: a break type is made with its limits and its tune, changed, put away and brought back, by who programmes the station", async ({
  page,
}) => {
  await happens(page, "setup");
  await page.goto(`/o/${scene.org.slug}/s/polder/ads/setup`);
  await signIn(page, scene.owner, scene.password);
  await expect(page.getByText("This station has no break types yet")).toBeVisible();
  await page.getByRole("button", { name: "New break type" }).click();
  const form = page.getByRole("form", { name: "New break type" });
  const make = form.getByRole("button", { name: "Make the break type" });
  const usual = form.getByLabel("Its spots usually take");
  const mostSpots = form.getByLabel("Most spots");
  const mostTime = form.getByLabel("Most time of its spots");

  // Sent empty, the form says what it lacks at its fields, and nothing is made.
  await make.click();
  await expect(form.getByRole("alert")).toHaveText([
    "Give the break type a name.",
    "Give a length as minutes and seconds, such as 2:00, or minutes alone. At most an hour.",
  ]);
  await form.getByLabel("Name").fill("Top of the hour");
  await usual.fill("1:30");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await mostSpots.fill("five");
  await mostTime.fill("1:00");
  await make.click();
  await expect(form.getByRole("alert")).toHaveText([
    "Give a whole number from 1 to 100, or leave it empty for no limit.",
  ]);
  await mostSpots.fill("5");
  // A break that usually holds more than it may says so, and may still be saved.
  await expect(form).toContainText("Its spots usually take 1:30, which is more than the 1:00 they may");
  await mostTime.fill("2:00");
  await expect(form).not.toContainText("which is more than");

  // The tune it opens with is found by searching the library; it closes without one.
  await search(form, "Opens with").fill("ads open");
  const found = form.getByRole("list", { name: "Opens with: what the search found" }).getByRole("button");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(form).toContainText("Jingle · 0:03");
  await expect(form.getByRole("button", { name: "Open without a tune" })).toBeVisible();
  await expect(search(form, "Closes with")).toBeVisible();
  // A rule may ask to be first or last in it, not second.
  await expect(form.getByLabel("First")).toBeChecked();
  await form.getByLabel("Second").uncheck();
  await expect(form).toContainText("Saving plans the campaigns again from today on");
  await shot(page, "break-type-new-light");
  await make.click();
  await expect(form).toHaveCount(0);

  // It stands among the station's break types, in no clock yet, and the page says so.
  const cells = (name: string) => breakType(page, name).getByRole("cell");
  await expect(cells("Top of the hour")).toHaveText([
    "Top of the hourIn no clock",
    "5",
    "2:00",
    // Its spots' usual time and its tune's.
    "1:33",
    "Opens withAds open0:03",
    "AnyFirstLast",
    "None",
    // Three campaigns play at this station and take any break.
    "3",
    "ChangeArchive",
  ]);
  await expect(setupNotes(page).getByRole("listitem")).toHaveText([
    "No clock has the break type “Top of the hour”, so nothing plays in it.",
  ]);
  await expect(setupFigures(page)).toContainText("Break types1none archived");

  // A name the station has already is the API's to say, at the name.
  await page.getByRole("button", { name: "New break type" }).click();
  await form.getByLabel("Name").fill("top of the hour");
  await usual.fill("1");
  await make.click();
  await expect(form.getByRole("alert")).toHaveText(["This name is in use already at this station."]);
  await form.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(form).toHaveCount(0);
  await expect(breakTypes(page).locator("tbody").getByRole("row")).toHaveCount(1);

  // The form to change it opens with what it says; saved as it is, it sends nothing and closes.
  await page.getByRole("button", { name: "Change Top of the hour" }).click();
  const change = page.getByRole("form", { name: "Change Top of the hour" });
  await expect(change.getByLabel("Name")).toHaveValue("Top of the hour");
  await expect(change.getByLabel("Its spots usually take")).toHaveValue("1:30");
  await expect(change.getByLabel("Most spots")).toHaveValue("5");
  await expect(change.getByLabel("Most time of its spots")).toHaveValue("2:00");
  await expect(change).toContainText("Ads open");
  await expect(change.getByLabel("First")).toBeChecked();
  await expect(change.getByLabel("Second")).not.toBeChecked();
  await expect(change.getByLabel("Last")).toBeChecked();
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);

  // Changed: no limit on its spots, it opens without a tune and closes with one nobody sent the audio of.
  await page.getByRole("button", { name: "Change Top of the hour" }).click();
  await change.getByLabel("Most spots").fill("");
  await change.getByRole("button", { name: "Open without a tune" }).click();
  await expect(search(change, "Opens with")).toBeVisible();
  await search(change, "Closes with").fill("ads close");
  const closing = change.getByRole("list", { name: "Closes with: what the search found" }).getByRole("button");
  await expect(closing).toHaveCount(1);
  await expect(closing).toContainText("No audio");
  await closing.click();
  await expect(change.getByRole("button", { name: "Close without a tune" })).toBeVisible();
  // The form says at once that this tune will not play, as the page will after saving.
  await expect(change).toContainText(
    "It will not play as it is: no audio is stored for it. An ad break then plays without it.",
  );
  await change.getByLabel("Second").check();
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "break-type-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "break-type-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);
  await expect(cells("Top of the hour")).toHaveText([
    "Top of the hourIn no clock",
    "No limit",
    "2:00",
    "1:33",
    "Closes withAds close0:03No audio",
    "AnyFirstSecondLast",
    "None",
    "3",
    "ChangeArchive",
  ]);
  await expect(setupNotes(page).getByRole("listitem")).toHaveText([
    "No clock has the break type “Top of the hour”, so nothing plays in it.",
    "“Ads close” closes the break type “Top of the hour” but will not play: no audio is stored for it.",
  ]);

  // Put away after a question that says what becomes of its breaks; left alone, nothing happens.
  await page.getByRole("button", { name: "Archive Top of the hour" }).click();
  const asked = page.getByRole("region", { name: 'Archive "Top of the hour"?' });
  await expect(asked).toContainText(
    "No clock of the week has an ad break of it. No campaign is planned into it while it is archived.",
  );
  await shot(page, "break-type-away-light");
  await asked.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(asked).toHaveCount(0);
  await expect(cells("Top of the hour").first()).toHaveText("Top of the hourIn no clock");
  await page.getByRole("button", { name: "Archive Top of the hour" }).click();
  await asked.getByRole("button", { name: "Archive it" }).click();
  await expect(asked).toHaveCount(0);
  await expect(cells("Top of the hour").first()).toHaveText("Top of the hourArchived");
  await expect(setupFigures(page)).toContainText("Break types01 archived");
  await expect(setupNotes(page)).toHaveCount(0);

  // Brought back, and put away again: the station ends with no break type in use.
  await page.getByRole("button", { name: "Bring Top of the hour back" }).click();
  const back = page.getByRole("region", { name: 'Bring "Top of the hour" back?' });
  await expect(back).toContainText("Campaigns are planned into its ad breaks again, from today on.");
  await back.getByRole("button", { name: "Bring it back" }).click();
  await expect(back).toHaveCount(0);
  await expect(cells("Top of the hour").first()).toHaveText("Top of the hourIn no clock");
  await page.getByRole("button", { name: "Archive Top of the hour" }).click();
  await asked.getByRole("button", { name: "Archive it" }).click();
  await expect(cells("Top of the hour").first()).toHaveText("Top of the hourArchived");
});

/** A line of an OnAir Spots file: when, the file to play, its title and whose it is, in their columns. */
const spotsLine = (day: string, time: string, code: string, title: string, advertiser: string): string =>
  `${day.replaceAll("-", "")}${time} ${code.padEnd(20)} ${title.padEnd(40)} ${advertiser.padEnd(25)}`;
const sourceDays = (page: Page, name: string) => rowsOf(page, `The days of ${name}`);

test("ads: another planner's file of the day is sent in, and its source is set up by who programmes the station", async ({
  page,
}) => {
  // The station has had the network's planner since the break setup came: it fills a break type no clock has.
  const today = inBrussels(await happens(page, "setup")).day;
  const tomorrow = dayPlus(today, 1);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/setup`);
  await signIn(page, scene.owner, scene.password);
  await adsPages(page).getByRole("link", { name: "Sources" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/sources`);
  await expect(heading(page, "Sources")).toBeVisible();
  const source = page.getByRole("region", { name: "Network ads" });
  await expect(source).toContainText("OnAir Spots: a text file for each day. It fills Network");
  await expect(rowsOf(page, "The ad breaks of Network ads's file")).toHaveText([/^15Network, the first of the hour$/]);
  const days = sourceDays(page, "Network ads");
  await expect(days).toHaveCount(7);
  await expect(days.nth(0)).toContainText(fullDaySaid(today));
  await expect(days.nth(0)).toContainText("Waited for");

  // A file for tomorrow: a break the source names, which no clock has, and one it does not name.
  const sendIn = page.getByRole("form", { name: "Upload a day's file of Network ads" });
  await expect(sendIn.getByLabel("For the day")).toHaveValue(today);
  await sendIn.getByLabel("For the day").fill(tomorrow);
  await sendIn.getByRole("button", { name: "Upload" }).click();
  await expect(sendIn.getByRole("alert")).toHaveText("Choose the day's file to upload.");
  const file = [
    [spotsLine(tomorrow, "0815", "NW00000001", "Made up spot", "Somebody made up")].join("\r\n"),
    [spotsLine(tomorrow, "0842", "NW00000002", "Another made up spot", "Somebody made up")].join("\r\n"),
  ].join("\r\n\r\n");
  await sendIn.getByLabel("The day's file").setInputFiles(fileOf("network.asc", "text/plain", `${file}\r\n`));
  await sendIn.getByRole("button", { name: "Upload" }).click();
  await expect(sendIn.getByRole("status")).toContainText(
    `The file for ${fullDaySaid(tomorrow)} is in: 2 ad breaks, 2 spots.`,
  );
  await expect(days.nth(1)).toContainText("In, 2 things to look at");
  await expect(days.nth(1)).toContainText("network.asc");
  const toLook = page.getByRole("region", { name: `What to look at on ${fullDaySaid(tomorrow)}` });
  await expect(toLook.getByRole("listitem")).toHaveCount(2);
  await expect(toLook.getByRole("listitem")).toHaveText([
    "08:15: the clock of that hour has no Network, the first of the hour, so its spot has nowhere to play.",
    "08:42: the source's break “42” stands for none of the station's ad breaks, so its spot does not play. Add the name to the source.",
  ]);
  await shot(page, "ads-sources-light");

  // Another name for a break: the source's days to come wait for its file again.
  await source.getByRole("button", { name: "Change" }).click();
  const form = page.getByRole("form", { name: "Change Network ads" });
  await expect(form.getByRole("group", { name: "Break 1" }).getByLabel("Name in the file")).toHaveValue("15");
  await form.getByRole("button", { name: "Add an ad break" }).click();
  const second = form.getByRole("group", { name: "Break 2" });
  // It starts in the break type of the break above it.
  await expect(second.getByLabel("Break type").locator("option:checked")).toHaveText("Network");
  await second.getByLabel("Name in the file").fill("15");
  await form.getByRole("button", { name: "Save" }).click();
  // The same name twice, and the very break the first stands for: both are said at the break.
  await expect(second.getByRole("alert")).toHaveText([
    "This name is listed twice.",
    "Two names stand for the same ad break.",
  ]);
  await second.getByLabel("Name in the file").fill("42");
  await second.getByLabel("Which of the hour").fill("2");
  await expect(form).toContainText("Other break names forget what the source placed in the hours to come");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, "ads-sources-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(rowsOf(page, "The ad breaks of Network ads's file")).toHaveText([
    /^15Network, the first of the hour$/,
    /^42Network, the second of the hour$/,
  ]);
  await expect(days.nth(1)).toContainText("Waited for");

  // A second source by the same name is the API's to refuse, at the name.
  await page.getByRole("button", { name: "Add a source" }).click();
  const added = page.getByRole("form", { name: "A new ad source" });
  await added.getByLabel("Name").fill("network ADS");
  await added.getByRole("button", { name: "Add the source" }).click();
  await expect(added.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-sources-new-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await added.getByRole("button", { name: "Leave it" }).click();

  // The source gets back the one break it had.
  await source.getByRole("button", { name: "Change" }).click();
  await form.getByRole("group", { name: "Break 2" }).getByRole("button", { name: "Take out" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(rowsOf(page, "The ad breaks of Network ads's file")).toHaveCount(1);

  // Removing is asked first; leaving it keeps the source.
  await source.getByRole("button", { name: "Remove" }).click();
  await expect(source.getByRole("region", { name: "Remove Network ads?" })).toContainText(
    "Network goes back to Tinbox's planner",
  );
  await source.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(source.getByRole("region", { name: "Remove Network ads?" })).toHaveCount(0);

  // Who only looks reads the sources and their days, and changes nothing.
  await page.getByRole("button", { name: /your account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/sources`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(sourceDays(page, "Network ads")).toHaveCount(7);
  await expect(page.getByRole("button", { name: /^(Change|Remove|Add a source|Upload)$/ })).toHaveCount(0);
});

/** A station's boxes as its settings list them, one item each. */
const boxesSetUp = (page: Page) => page.getByRole("list", { name: "The station's boxes" }).getByRole("listitem");
const boxSetUp = (page: Page, name: string) =>
  page.getByRole("list", { name: "The station's boxes" }).getByRole("listitem", { name, exact: true });
/** The code that was just made, while the screen shows it. */
const theCode = (page: Page) => page.getByRole("region", { name: "The code" });
const A_CODE = /^[BCDFGHJKLNPRSTVX]{5} [BCDFGHJKLNPRSTVX]{5} [BCDFGHJKLNPRSTVX]{5}$/;

const Enrolled = z.object({ enrolled: z.boolean() });

/** A machine at the station is given a code (`serve.ts`), as a person types it at the box's own screen. */
async function machineEnrols(page: Page, code: string): Promise<boolean> {
  const reply = await page.request.post(`/__test/enrol?code=${encodeURIComponent(code)}`);
  expect(reply.ok()).toBe(true);
  return Enrolled.parse(await reply.json()).enrolled;
}

test("settings: a box is added, its code shows once, and a machine enrols with it", async ({ page }) => {
  // A station without a box: its devices lead who may set one up to the settings, which say
  // what a box is and what becomes of the first one.
  await page.goto(`/o/${scene.org.slug}/s/polder/devices`);
  await signIn(page, scene.owner, scene.password);
  await page.getByRole("link", { name: "Add a box" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/settings`);
  await expect(heading(page, "Settings")).toBeVisible();
  await expect(page.getByText("No box yet", { exact: true })).toBeVisible();
  await expect(page.getByText("The station has no box on air, so the new one is on air")).toBeVisible();
  await shot(page, "settings-boxes-empty-light");

  // The settings are in the menu of who may set a station up.
  await page.goto(`/o/${scene.org.slug}/s/dune/devices`);
  await menu(page).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/settings`);
  await expect(menu(page).getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");
  const list = page.getByRole("region", { name: "Boxes" });
  await expect(list).toContainText("1 box · Studio rack is on air");
  await expect(boxesSetUp(page)).toHaveCount(1);
  const rack = boxSetUp(page, "Studio rack");
  await expect(rack.getByText("On air", { exact: true })).toBeVisible();
  await expect(rack.getByText("Enrolled", { exact: true })).toBeVisible();
  await expect(rack.getByText("2027.1.0", { exact: true })).toBeVisible();

  // A box needs a name.
  const adding = page.getByRole("region", { name: "Add a box" });
  await expect(adding).toContainText("Studio rack is on air, so a new box stands by until it is put on air");
  await adding.getByRole("button", { name: "Add the box" }).click();
  await expect(adding.getByText("Give the box a name.")).toBeVisible();
  await expect(theCode(page)).toHaveCount(0);
  await expect(boxesSetUp(page)).toHaveCount(1);

  // Added: the code that enrols a machine as it, with what to type where.
  await adding.getByLabel("Name").fill("Spare rack");
  await adding.getByRole("button", { name: "Add the box" }).click();
  await expect(theCode(page).getByRole("heading", { name: "The code for Spare rack" })).toBeVisible();
  const shown = theCode(page).getByLabel("Enrolment code");
  await expect(shown).toHaveText(A_CODE);
  const code = await shown.innerText();
  const steps = theCode(page).getByRole("list", { name: "What to do with the code" }).getByRole("listitem");
  await expect(steps).toHaveText([
    /^At the screen of the machine that is to be Spare rack, press Enter\./,
    "Type the code and press Enter. Capitals and spaces do not matter.",
  ]);
  await expect(theCode(page)).toContainText("A machine that asks where its Tinbox is wants this address:");
  await expect(theCode(page).getByText(new URL(page.url()).origin, { exact: true })).toBeVisible();
  await expect(theCode(page)).toContainText(/It works once, until \d+ \w+ \d\d:\d\d, and it shows only now/);
  await expect(adding.getByLabel("Name")).toHaveValue("");
  await expect(list).toContainText("2 boxes · Studio rack is on air");
  const spare = boxSetUp(page, "Spare rack");
  await expect(spare.getByText("Standby", { exact: true })).toBeVisible();
  await expect(spare.getByText("Waiting for its machine", { exact: true })).toBeVisible();
  await expect(spare).toContainText(
    /No machine has enrolled as this box yet\. Its code works until \d+ \w+ \d\d:\d\d\./,
  );
  await expect(spare).toContainText("Not yet");
  await shot(page, "settings-boxes-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "settings-boxes-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(shown).toBeVisible();
  await noOverflow(page);
  await shot(page, "settings-boxes-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A machine is given the code, as a person types it. The screen says so by itself, which is
  // how whoever stands at the machine knows it worked; the code is used up.
  expect(await machineEnrols(page, code.toLowerCase().replaceAll(" ", ""))).toBe(true);
  await expect(theCode(page).getByText("A machine has enrolled as Spare rack")).toBeVisible({ timeout: 15_000 });
  await expect(shown).toHaveCount(0);
  await expect(spare.getByText("Enrolled", { exact: true })).toBeVisible();
  await expect(spare.getByText("Waiting for its machine", { exact: true })).toHaveCount(0);
  await expect(spare.getByText("2027.1.0", { exact: true })).toBeVisible();
  await expect(spare.getByText("Standby", { exact: true })).toBeVisible();
  await shot(page, "settings-boxes-enrolled-light");
  expect(await machineEnrols(page, code)).toBe(false);

  // What a code leaves on the screen is on the screen and nowhere else: a reload has lost it.
  await page.reload();
  await expect(boxesSetUp(page)).toHaveCount(2);
  await expect(theCode(page)).toHaveCount(0);
  await expect(spare.getByText("Enrolled", { exact: true })).toBeVisible();
});

test("settings: a box is renamed, given a new code, put on air and shut out, each after being asked", async ({
  page,
}) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.owner, scene.password);
  await expect(boxesSetUp(page)).toHaveCount(2);
  const list = page.getByRole("region", { name: "Boxes" });

  // Another name; one that says nothing is not sent.
  await boxSetUp(page, "Spare rack").getByRole("button", { name: "Rename" }).click();
  const name = page.getByLabel("Another name for Spare rack");
  await expect(name).toHaveValue("Spare rack");
  await name.fill("  ");
  await page.getByRole("button", { name: "Save the name" }).click();
  await expect(page.getByText("Give the box a name.")).toBeVisible();
  await name.fill("Mast");
  await page.getByRole("button", { name: "Save the name" }).click();
  const mast = boxSetUp(page, "Mast");
  await expect(mast).toBeVisible();
  await expect(boxSetUp(page, "Spare rack")).toHaveCount(0);
  await expect(page.getByLabel("Another name for Spare rack")).toHaveCount(0);

  // A new code is asked for first: it tells what becomes of the machine that enrolled.
  await mast.getByRole("button", { name: "New code" }).click();
  const forCode = page.getByRole("region", { name: "Give Mast a new code?" });
  await expect(forCode).toContainText("The machine that enrolled keeps working until another one uses the new code.");
  // One thing is open at a time.
  await expect(mast.getByRole("button", { name: "Rename" })).toHaveCount(0);
  await forCode.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(forCode).toHaveCount(0);
  await expect(theCode(page)).toHaveCount(0);
  await mast.getByRole("button", { name: "New code" }).click();
  await forCode.getByRole("button", { name: "Give a new code" }).click();
  await expect(theCode(page).getByRole("heading", { name: "The code for Mast" })).toBeVisible();
  await expect(theCode(page).getByLabel("Enrolment code")).toHaveText(A_CODE);
  const code = await theCode(page).getByLabel("Enrolment code").innerText();
  await expect(forCode).toHaveCount(0);
  await expect(mast).toContainText(
    /A new code is out until \d+ \w+ \d\d:\d\d\. The machine that uses it takes this box's place/,
  );
  await expect(mast.getByText("Enrolled", { exact: true })).toBeVisible();
  // Put away by who has it.
  await theCode(page).getByRole("button", { name: "I have it" }).click();
  await expect(theCode(page)).toHaveCount(0);
  await expect(page.getByText(code)).toHaveCount(0);

  // On air: the question names who stands by from then on.
  await mast.getByRole("button", { name: "Put on air" }).click();
  const forAir = page.getByRole("region", { name: "Put Mast on air?" });
  await expect(forAir).toContainText("Studio rack is on air now and will stand by.");
  await shot(page, "settings-boxes-asked-light");
  await forAir.getByRole("button", { name: "Put it on air" }).click();
  await expect(list).toContainText("2 boxes · Mast is on air");
  await expect(mast.getByText("On air", { exact: true })).toBeVisible();
  const rack = boxSetUp(page, "Studio rack");
  await expect(rack.getByText("Standby", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Add a box" })).toContainText("Mast is on air, so a new box stands by");
  // And back, as the story has it.
  await rack.getByRole("button", { name: "Put on air" }).click();
  await page
    .getByRole("region", { name: "Put Studio rack on air?" })
    .getByRole("button", { name: "Put it on air" })
    .click();
  await expect(list).toContainText("2 boxes · Studio rack is on air");
  await expect(mast.getByText("Standby", { exact: true })).toBeVisible();

  // Access taken away: said to be for good before it is done; the box stays listed, last, with nothing left to do.
  await mast.getByRole("button", { name: "Take access away" }).click();
  const forGone = page.getByRole("region", { name: "Take Mast's access away?" });
  await expect(forGone).toContainText("This cannot be undone");
  await expect(forGone).not.toContainText("It is the box on air");
  await forGone.getByRole("button", { name: "Take its access away" }).click();
  await expect(mast.getByText("Access taken away", { exact: true })).toBeVisible();
  await expect(list).toContainText("1 box · Studio rack is on air");
  await expect(boxesSetUp(page)).toHaveCount(2);
  await expect(boxesSetUp(page).last()).toContainText("Mast");
  await expect(mast.getByRole("button")).toHaveCount(0);
  await expect(mast.getByText("Standby", { exact: true })).toHaveCount(0);
  await expect(rack.getByRole("button")).toHaveCount(4);
  await shot(page, "settings-boxes-gone-light");
  // The code that was out for it went with it.
  expect(await machineEnrols(page, code)).toBe(false);

  // The Devices screen tells the same story.
  await menu(page).getByRole("link", { name: "Devices", exact: true }).click();
  await expect(heading(page, "Devices")).toBeVisible();
  await expect(things(page, "Boxes")).toHaveCount(1);
  await expect(things(page, "Boxes")).toContainText("Studio rack");
});

/** The pages the settings are made of. */
const settingsPages = (page: Page) => page.getByRole("navigation", { name: "The pages of Settings" });
/** The trail as the Changes page lists it: a row per change, and under an open one a row with what exactly changed. */
const theChanges = (page: Page) => page.getByRole("region", { name: "The changes" });
const changeRows = (page: Page) =>
  theChanges(page).getByRole("table", { name: "Who changed what, the newest first" }).locator("tbody > tr");
const changeOf = (page: Page, what: string) =>
  changeRows(page).filter({ has: page.getByRole("button", { name: `Details: ${what}`, exact: true }) });
const detailsOf = (page: Page, what: string) => page.getByRole("region", { name: `What changed: ${what}` });
const whoseChanges = (page: Page, whose: string) => page.getByRole("radio", { name: whose, exact: true });
/** A cell as a person sees it: without what stands in it only for a narrower box. */
const SEEN = { useInnerText: true } as const;
/** A station's streams as its settings list them, one item each. */
const streamsSetUp = (page: Page) => page.getByRole("list", { name: "The station's streams" }).getByRole("listitem");
const streamSetUp = (page: Page, name: string) =>
  page.getByRole("list", { name: "The station's streams" }).getByRole("listitem", { name, exact: true });

test("settings: a stream is added by its address and listened to at once, changed, and let go after being asked", async ({
  page,
}) => {
  // The settings have pages; the boxes are the first of them.
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.owner, scene.password);
  await expect(settingsPages(page).getByRole("link")).toHaveText([
    "Boxes",
    "Streams",
    "Studio devices",
    "Who is told",
    "People",
    "Changes",
  ]);
  await expect(settingsPages(page).getByRole("link", { name: "Boxes" })).toHaveAttribute("aria-current", "page");
  await settingsPages(page).getByRole("link", { name: "Streams" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/settings/streams`);
  await expect(heading(page, "Streams")).toBeVisible();
  await expect(settingsPages(page).getByRole("link", { name: "Streams" })).toHaveAttribute("aria-current", "page");
  await expect(settingsPages(page).getByRole("link", { name: "Boxes" })).not.toHaveAttribute("aria-current", "page");
  await expect(menu(page).getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");

  // The station's stream was last listened to hours ago, which says nothing of now. Listened to
  // when asked, it is heard; asked again at once, Tinbox says to wait.
  const list = page.getByRole("region", { name: "Streams" });
  await expect(list).toContainText("1 stream");
  await expect(streamsSetUp(page)).toHaveCount(1);
  const main = streamSetUp(page, "Radio Dune 128");
  await expect(main).toContainText("https://stream.radiodune.test/live.mp3");
  await expect(main.getByText("Unknown", { exact: true })).toBeVisible();
  await expect(main).toContainText("Tinbox has not listened to it lately, so nothing can be said of it now.");
  await main.getByRole("button", { name: "Listen now" }).click();
  await expect(main.getByText("Sound", { exact: true })).toBeVisible();
  await expect(main).not.toContainText("Tinbox has not listened to it lately");
  await expect(main).toContainText("MP3, 98 kbps, 44.1 kHz, stereo");
  await main.getByRole("button", { name: "Listen now" }).click();
  await expect(main.getByText("The stream was listened to a moment ago. Try again in a few seconds.")).toBeVisible();

  // A stream needs a name and an address a player can open; what is neither is not sent.
  const adding = page.getByRole("region", { name: "Add a stream" });
  await adding.getByRole("button", { name: "Add the stream" }).click();
  await expect(adding.getByText("Give the stream a name.")).toBeVisible();
  await expect(adding.getByText("Give the address listeners open to hear the stream.")).toBeVisible();
  await adding.getByLabel("Name").fill("Radio Dune 64");
  await adding.getByLabel("Address").fill("stream.radiodune.test/64.mp3");
  await expect(adding.getByText("An address starts with http:// or https://.")).toBeVisible();
  // Where an address lies only the API knows: it says so of the address it was sent.
  await adding.getByLabel("Address").fill("http://192.168.1.20:8000/64.mp3");
  await adding.getByRole("button", { name: "Add the stream" }).click();
  await expect(adding.getByText("This address is not on the public internet.")).toBeVisible();
  await expect(streamsSetUp(page)).toHaveCount(1);
  await adding.getByLabel("Address").fill("https://stream.radiodune.test/64.mp3");
  await expect(adding.getByText("This address is not on the public internet.")).toHaveCount(0);

  // Added, and listened to at once: whoever typed the address sees whether it works. This one does not.
  await happens(page, "stream?is=down");
  await adding.getByRole("button", { name: "Add the stream" }).click();
  const low = streamSetUp(page, "Radio Dune 64");
  await expect(low.getByText("Down", { exact: true })).toBeVisible();
  await expect(low).toContainText("https://stream.radiodune.test/64.mp3");
  await expect(low).toContainText("The stream's server says there is no stream at this address.");
  await expect(low).toContainText("Wrong since");
  await expect(list).toContainText("2 streams · 1 is not well");
  await expect(adding.getByLabel("Name")).toHaveValue("");
  await expect(adding.getByLabel("Address")).toHaveValue("");
  await expect(main.getByText("Sound", { exact: true })).toBeVisible();
  await shot(page, "settings-streams-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "settings-streams-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(low).toBeVisible();
  await noOverflow(page);
  await shot(page, "settings-streams-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Up but without sound, and then as it should be.
  await happens(page, "stream?is=silent");
  await low.getByRole("button", { name: "Listen now" }).click();
  await expect(low.getByText("Silent", { exact: true })).toBeVisible();
  await expect(low).not.toContainText("there is no stream at this address");
  await happens(page, "stream?is=sound");
  await low.getByRole("button", { name: "Listen now" }).click();
  await expect(low.getByText("Sound", { exact: true })).toBeVisible();
  await expect(low).not.toContainText("Wrong since");
  await expect(list).not.toContainText("not well");

  // Changed: one thing is open at a time, and what the API refuses is said where it belongs.
  await low.getByRole("button", { name: "Change" }).click();
  await expect(low.getByRole("button", { name: "Listen now" })).toHaveCount(0);
  const name = page.getByLabel("Name of Radio Dune 64");
  const address = page.getByLabel("Address of Radio Dune 64");
  await expect(name).toHaveValue("Radio Dune 64");
  await expect(address).toHaveValue("https://stream.radiodune.test/64.mp3");
  await name.fill("Radio Dune 128");
  await low.getByRole("button", { name: "Save", exact: true }).click();
  await expect(low.getByText("Another stream of this station has this name.")).toBeVisible();
  await name.fill("Radio Dune low");
  await expect(low.getByText("Another stream of this station has this name.")).toHaveCount(0);
  await address.fill("https://dj:secret@stream.radiodune.test/low.mp3");
  await low.getByRole("button", { name: "Save", exact: true }).click();
  await expect(low.getByText("Leave the name and password out: a public stream has none.")).toBeVisible();
  await address.fill("http://10.0.0.7/low.mp3");
  await low.getByRole("button", { name: "Save", exact: true }).click();
  await expect(low.getByText("This address is not on the public internet.")).toBeVisible();
  await shot(page, "settings-streams-change-light");
  // Another address is another stream to the ear: it is listened to at once, however lately the old one was.
  await address.fill("https://stream.radiodune.test/low.mp3");
  await low.getByRole("button", { name: "Save", exact: true }).click();
  const renamed = streamSetUp(page, "Radio Dune low");
  await expect(renamed).toContainText("https://stream.radiodune.test/low.mp3");
  await expect(renamed.getByText("Sound", { exact: true })).toBeVisible();
  await expect(streamSetUp(page, "Radio Dune 64")).toHaveCount(0);
  await expect(page.getByLabel("Name of Radio Dune 64")).toHaveCount(0);
  await expect(renamed.getByRole("button", { name: "Listen now" })).toBeVisible();

  // Let go, after being asked what that means.
  await renamed.getByRole("button", { name: "Stop listening" }).click();
  const forStop = page.getByRole("region", { name: "Stop listening to Radio Dune low?" });
  await expect(forStop).toContainText("it leaves the Devices screen");
  await forStop.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(forStop).toHaveCount(0);
  await expect(streamsSetUp(page)).toHaveCount(2);
  await renamed.getByRole("button", { name: "Stop listening" }).click();
  await forStop.getByRole("button", { name: "Stop listening" }).click();
  await expect(streamsSetUp(page)).toHaveCount(1);
  await expect(list).toContainText("1 stream");
  await expect(list).not.toContainText("streams");

  // The Devices screen tells the same story.
  await menu(page).getByRole("link", { name: "Devices", exact: true }).click();
  await expect(heading(page, "Devices")).toBeVisible();
  await expect(things(page, "Streams")).toHaveCount(1);
  await expect(things(page, "Streams")).toContainText("Radio Dune 128");
  await expect(things(page, "Streams").getByText("Sound", { exact: true })).toBeVisible();

  // A station that is not listened to leads who may change that from its devices to this page,
  // which says what listening is for.
  await page.goto(`/o/${scene.org.slug}/s/polder/devices`);
  await page.getByRole("link", { name: "Add a stream" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/settings/streams`);
  await expect(heading(page, "Streams")).toBeVisible();
  await expect(page.getByText("No stream is listened to")).toBeVisible();
  await expect(page.getByRole("list", { name: "The station's streams" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Add a stream" })).toBeVisible();
  await shot(page, "settings-streams-empty-light");
});

/** A station's studio devices as its settings list them, one item each. */
const devicesSetUp = (page: Page) =>
  page.getByRole("list", { name: "The station's studio devices" }).getByRole("listitem");
const deviceSetUp = (page: Page, name: string) =>
  page.getByRole("list", { name: "The station's studio devices" }).getByRole("listitem", { name, exact: true });

test("settings: a studio device is added by its model, address and community, changed, and let go after being asked", async ({
  page,
}) => {
  // The box tells about the station's UPS again: what it said hours ago says nothing of now.
  await happens(page, "studio");
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.owner, scene.password);
  await settingsPages(page).getByRole("link", { name: "Studio devices" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/settings/devices`);
  await expect(heading(page, "Studio devices")).toBeVisible();
  await expect(settingsPages(page).getByRole("link", { name: "Studio devices" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // The device that is read: where the box finds it and how it asks, and nothing of its community.
  const list = page.getByRole("region", { name: "Studio devices" });
  await expect(list).toContainText("1 device");
  await expect(devicesSetUp(page)).toHaveCount(1);
  const ups = deviceSetUp(page, "UPS in the rack");
  await expect(ups.getByText("Answers", { exact: true })).toBeVisible();
  await expect(ups).toContainText("UPS (standard UPS-MIB), at 192.168.1.104");
  await expect(ups).toContainText("every 30 seconds, over SNMP v2c");
  await expect(page.getByText("made-up-for-tests")).toHaveCount(0);

  // A device needs a name, a model, an address and a community: what is missing is said, and nothing is sent.
  const adding = page.getByRole("region", { name: "Add a device" });
  await adding.getByRole("button", { name: "Add the device" }).click();
  await expect(adding.getByText("Give the device a name.")).toBeVisible();
  await expect(adding.getByText("Pick the model of the device.")).toBeVisible();
  await expect(adding.getByText("Give the device's IP address, such as 192.168.1.101.")).toBeVisible();
  await expect(adding.getByText("Give the community the device answers to.")).toBeVisible();

  // The model says what to switch on at the device, and what the box reads of it.
  await adding.getByLabel("Name").fill("Transmitter");
  await adding.getByLabel("Model").selectOption({ label: "Any SNMP device" });
  await expect(adding.getByText("Pick the model of the device.")).toHaveCount(0);
  await expect(adding).toContainText("Switch on the device's SNMP agent (version 1 or 2c)");
  await expect(adding).toContainText(
    "The box reads its time since its SNMP agent started. An alert is raised when the device stops answering.",
  );
  // A name is no address: the box must find the device when the line is down.
  await adding.getByLabel("Address").fill("transmitter.radiodune.test");
  await expect(adding.getByText("Give the device's IP address, such as 192.168.1.101.")).toBeVisible();
  await adding.getByLabel("Port").fill("0");
  await expect(adding.getByText("A port is a number from 1 to 65535.")).toBeVisible();
  await adding.getByLabel("Port").fill("1161");
  await adding.getByLabel("Seconds between looks").fill("2");
  await expect(adding.getByText("From 5 to 300 seconds.")).toBeVisible();
  await adding.getByLabel("Seconds between looks").fill("60");

  // Which address a device can have, and what a community may look like, the API says for each field.
  await adding.getByLabel("Address").fill("127.0.0.1");
  await adding.getByLabel("Community").fill(" made-up-too");
  await adding.getByRole("button", { name: "Add the device" }).click();
  await expect(adding.getByText("This address is the box itself.")).toBeVisible();
  await expect(adding.getByText("There is a space at the start or the end.")).toBeVisible();
  await expect(devicesSetUp(page)).toHaveCount(1);
  await adding.getByLabel("Address").fill("192.168.1.110");
  await expect(adding.getByText("This address is the box itself.")).toHaveCount(0);
  await adding.getByLabel("Community").fill("made-up-too");

  // Added: nothing is known of it until the box on air has asked it, and its community is gone from the page.
  await adding.getByRole("button", { name: "Add the device" }).click();
  const transmitter = deviceSetUp(page, "Transmitter");
  await expect(transmitter.getByText("Unknown", { exact: true })).toBeVisible();
  await expect(transmitter).toContainText("Any SNMP device, at 192.168.1.110:1161");
  await expect(transmitter).toContainText("every minute, over SNMP v2c");
  await expect(transmitter).toContainText("Studio rack has not asked it yet.");
  await expect(list).toContainText("2 devices");
  await expect(adding.getByLabel("Name")).toHaveValue("");
  await expect(adding.getByLabel("Community")).toHaveValue("");
  await expect(adding.getByLabel("Model")).toHaveValue("");
  await expect(adding.getByLabel("Port")).toHaveValue("161");
  await shot(page, "settings-devices-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "settings-devices-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(transmitter).toBeVisible();
  await noOverflow(page);
  await shot(page, "settings-devices-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Changed: the form starts as the device stands, but for its community, which is never given out.
  await transmitter.getByRole("button", { name: "Change" }).click();
  await expect(transmitter.getByRole("button", { name: "Stop reading" })).toHaveCount(0);
  const name = page.getByLabel("Name of Transmitter");
  await expect(name).toHaveValue("Transmitter");
  await expect(page.getByLabel("Model of Transmitter")).toHaveValue("snmp-generic");
  await expect(page.getByLabel("Address of Transmitter")).toHaveValue("192.168.1.110");
  await expect(page.getByLabel("Port of Transmitter")).toHaveValue("1161");
  await expect(page.getByLabel("Community of Transmitter")).toHaveValue("");
  await expect(transmitter).toContainText("Leave it empty to keep the one that is stored.");
  await name.fill("UPS in the rack");
  await transmitter.getByRole("button", { name: "Save", exact: true }).click();
  await expect(transmitter.getByText("Another device of this station has this name.")).toBeVisible();
  await name.fill("Transmitter at the mast");
  await expect(transmitter.getByText("Another device of this station has this name.")).toHaveCount(0);
  // Another port is another place to ask: the box starts over, and the form says so first.
  await expect(transmitter).not.toContainText("The box starts over with this device");
  await page.getByLabel("Port of Transmitter").fill("161");
  await expect(transmitter).toContainText("The box starts over with this device");
  await shot(page, "settings-devices-change-light");
  await transmitter.getByRole("button", { name: "Save", exact: true }).click();
  const moved = deviceSetUp(page, "Transmitter at the mast");
  await expect(moved).toContainText("Any SNMP device, at 192.168.1.110");
  await expect(moved).not.toContainText(":1161");
  await expect(deviceSetUp(page, "Transmitter")).toHaveCount(0);
  await expect(page.getByLabel("Name of Transmitter")).toHaveCount(0);
  await expect(moved.getByRole("button", { name: "Change" })).toBeVisible();

  // Let go, after being asked what that means.
  await moved.getByRole("button", { name: "Stop reading" }).click();
  const forStop = page.getByRole("region", { name: "Stop reading Transmitter at the mast?" });
  await expect(forStop).toContainText("it leaves the Devices screen");
  await forStop.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(forStop).toHaveCount(0);
  await expect(devicesSetUp(page)).toHaveCount(2);
  await moved.getByRole("button", { name: "Stop reading" }).click();
  await forStop.getByRole("button", { name: "Stop reading" }).click();
  await expect(devicesSetUp(page)).toHaveCount(1);
  await expect(list).toContainText("1 device");
  await expect(list).not.toContainText("2 devices");

  // The Devices screen tells the same story.
  await menu(page).getByRole("link", { name: "Devices", exact: true }).click();
  await expect(heading(page, "Devices")).toBeVisible();
  await expect(things(page, "Studio devices")).toHaveCount(1);
  await expect(things(page, "Studio devices")).toContainText("UPS in the rack");

  // A station that reads no device leads who may change that from its devices to this page.
  await page.goto(`/o/${scene.org.slug}/s/polder/devices`);
  await page.getByRole("link", { name: "Add a device" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/polder/settings/devices`);
  await expect(heading(page, "Studio devices")).toBeVisible();
  await expect(page.getByText("No studio device is read")).toBeVisible();
  await expect(page.getByRole("list", { name: "The station's studio devices" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Add a device" })).toBeVisible();
  await shot(page, "settings-devices-empty-light");
});

test("the wall screen: a stream with the level it had when it was last heard, and a studio device as the box read it", async ({
  page,
}) => {
  // The test before this one had the box tell about the UPS and the stream listened to, at this
  // very minute of the story. The wall reads that; it asks for nothing itself.
  const now = await clockStandsAt(page, await page.request.get("/__test/now"));
  const heardAt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/o/${scene.org.slug}/s/dune/wall`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Radio Dune")).toBeVisible();

  // A level is said with when it was measured, since nobody listens all the time.
  const stream = runsOn(page).filter({ hasText: "Radio Dune 128" });
  await expect(stream).toContainText(`Stream · −12.2 dBFS at ${heardAt}`);
  await expect(stream.getByText("Sound", { exact: true })).toBeVisible();
  // The meter beside it is a drawing for the eye (no words of its own): from -40 dBFS, which is
  // the empty track, to 0, so -12.2 fills 69.5% of it.
  const filled = await stream.locator(".tb-meter-fill").evaluate((fill) => {
    const track = fill.parentElement;
    return track === null ? 0 : fill.getBoundingClientRect().width / track.getBoundingClientRect().width;
  });
  expect(filled).toBeCloseTo(0.695, 2);

  // A device that answers and has nothing to say goes by its model, and has no meter.
  const ups = runsOn(page).filter({ hasText: "UPS in the rack" });
  await expect(ups).toContainText("UPS (standard UPS-MIB)");
  await expect(ups.getByText("OK", { exact: true })).toBeVisible();
  await expect(ups.locator(".tb-meter")).toHaveCount(0);
  expect(await pastTheWindow(page)).toEqual({ down: 0, sideways: 0 });
  await shot(page, "wall-levels-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "wall-levels-dark");
  await page.emulateMedia({ colorScheme: "light" });
});

/** Who can be told about a station's alerts, one item each, and one person's choice. */
const whoCanBeTold = (page: Page) => page.getByRole("list", { name: "Who can be told" }).getByRole("listitem");
const told = (page: Page, who: string, what: "Not told" | "Errors" | "Warnings and errors") =>
  page
    .getByRole("radiogroup", { name: `What ${who} is told`, exact: true })
    .getByRole("radio", { name: what, exact: true });

test("settings: who is told about a station's alerts is chosen person by person, and given back to its owners and admins", async ({
  page,
}) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.owner, scene.password);
  await settingsPages(page).getByRole("link", { name: "Who is told" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/settings/alerts`);
  await expect(heading(page, "Who is told")).toBeVisible();
  await expect(settingsPages(page).getByRole("link", { name: "Who is told" })).toHaveAttribute("aria-current", "page");

  // Nobody is chosen: the owners and admins hear of everything, and the page says who that is.
  const panel = page.getByRole("region", { name: "Who is told" });
  const byDefault = "Nobody is chosen for this station, so the organisation's owners and the station's admins hear of";
  await expect(panel).toContainText("1 person is told");
  await expect(panel).toContainText("Tinbox mails these people when an alert at Radio Dune opens");
  await expect(panel).toContainText(byDefault);
  await expect(panel).toContainText("That is owner now.");
  await expect(whoCanBeTold(page)).toHaveCount(2);
  await expect(told(page, "owner", "Warnings and errors")).toHaveAttribute("aria-checked", "true");
  await expect(told(page, "viewer", "Not told")).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByRole("button", { name: "Leave it to the owners and admins" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Undo the changes" })).toHaveCount(0);

  // A choice is a change until it is saved, and can be undone.
  await told(page, "viewer", "Errors").click();
  await expect(told(page, "viewer", "Errors")).toHaveAttribute("aria-checked", "true");
  await panel.getByRole("button", { name: "Undo the changes" }).click();
  await expect(told(page, "viewer", "Not told")).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByRole("button", { name: "Undo the changes" })).toHaveCount(0);
  await told(page, "viewer", "Errors").click();
  await shot(page, "settings-alerts-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "settings-alerts-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(told(page, "viewer", "Errors")).toBeVisible();
  await noOverflow(page);
  await shot(page, "settings-alerts-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Saved: both are chosen from now on, which a reload shows too.
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(panel).toContainText("2 people are told");
  await expect(panel).not.toContainText(byDefault);
  await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await shot(page, "settings-alerts-chosen-light");
  await page.reload();
  await expect(panel).toContainText("2 people are told");
  await expect(told(page, "owner", "Warnings and errors")).toHaveAttribute("aria-checked", "true");
  await expect(told(page, "viewer", "Errors")).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByText("Saved.", { exact: true })).toHaveCount(0);

  // Nobody told at all cannot be: the page says what choosing nobody means before it is saved.
  await told(page, "owner", "Not told").click();
  await told(page, "viewer", "Not told").click();
  await expect(panel).toContainText("With nobody chosen, the organisation's owners and the station's admins are told");
  await panel.getByRole("button", { name: "Undo the changes" }).click();
  await expect(panel).not.toContainText("With nobody chosen");
  await expect(told(page, "viewer", "Errors")).toHaveAttribute("aria-checked", "true");

  // Given back: the owners and admins again, whoever they are.
  await panel.getByRole("button", { name: "Leave it to the owners and admins" }).click();
  await expect(panel).toContainText(byDefault);
  await expect(panel).toContainText("1 person is told");
  await expect(told(page, "owner", "Warnings and errors")).toHaveAttribute("aria-checked", "true");
  await expect(told(page, "viewer", "Not told")).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByRole("button", { name: "Leave it to the owners and admins" })).toHaveCount(0);
});

/** The organisation's people as its settings list them, one item each, and the invitations that are out. */
const peopleSetUp = (page: Page) => page.getByRole("list", { name: "The organisation's people" }).getByRole("listitem");
const personSetUp = (page: Page, name: string) =>
  page.getByRole("list", { name: "The organisation's people" }).getByRole("listitem", { name, exact: true });
const invitedSetUp = (page: Page, email: string) =>
  page.getByRole("list", { name: "The invitations that are out" }).getByRole("listitem", { name: email, exact: true });
/** A role's tick in a form: `roles` names whose roles at which station. */
const roleTick = (form: Locator, roles: string, role: string) =>
  form.getByRole("group", { name: roles, exact: true }).getByRole("checkbox", { name: role, exact: true });

test("settings: the organisation's people: somebody is invited and joins, is given other roles and removed; an invitation is sent again and taken back", async ({
  page,
  browser,
}) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.owner, scene.password);
  await settingsPages(page).getByRole("link", { name: "People" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/settings/people`);
  await expect(heading(page, "People")).toBeVisible();
  await expect(settingsPages(page).getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
  await expect(menu(page).getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");

  // Everyone in the organisation, with what they may do: its owner, the viewer of one station,
  // and who joined without a role. Nobody takes themselves out.
  const people = page.getByRole("region", { name: "People" });
  await expect(people).toContainText("3 people · 1 owner");
  await expect(people).toContainText("Everyone in Radio horizon, with what they may do at its stations.");
  await expect(peopleSetUp(page)).toHaveCount(3);
  const owner = personSetUp(page, "owner");
  await expect(owner).toContainText(scene.owner);
  await expect(owner.getByText("Owner", { exact: true })).toBeVisible();
  await expect(owner.getByText("You", { exact: true })).toBeVisible();
  await expect(owner).toContainText("May do everything at every station.");
  await expect(owner.getByRole("button")).toHaveText(["Change"]);
  const viewer = personSetUp(page, "viewer");
  await expect(viewer).toContainText(scene.viewer);
  await expect(viewer.getByRole("term")).toHaveText(["Radio Dune"]);
  await expect(viewer.getByRole("definition")).toHaveText(["Viewer"]);
  await expect(viewer.getByRole("button")).toHaveText(["Change", "Remove"]);
  await expect(personSetUp(page, "Noor")).toContainText("No role at any station: sees none of them.");
  await expect(page.getByRole("region", { name: "Invited" })).toHaveCount(0);

  // An invitation: what shows to be missing is said before anything is sent.
  const invite = page.getByRole("region", { name: "Invite somebody" });
  const address = invite.getByLabel("Mail address");
  const send = invite.getByRole("button", { name: "Send the invitation" });
  await send.click();
  await expect(invite.getByText("Give the mail address to invite.")).toBeVisible();
  await expect(invite.getByText(/^Tick a role at a station, or invite them as an owner/)).toBeVisible();
  await address.fill("ines at horizon");
  await expect(invite.getByText("This is not a mail address.")).toBeVisible();
  // Who is in already is the API's to say, and it goes when something else is typed.
  await address.fill(scene.viewer);
  await roleTick(invite, "Roles at Radio Dune", "Bulletin editor").check();
  await expect(invite.getByText(/^Tick a role at a station/)).toHaveCount(0);
  await send.click();
  await expect(invite.getByText("This person is a member already.")).toBeVisible();
  await address.fill("ines@horizon.test");
  await expect(invite.getByText("This person is a member already.")).toHaveCount(0);

  // Sent: the form is empty again, and the invitation is out as what was asked.
  await send.click();
  await expect(
    invite.getByText(/^The invitation is on its way to ines@horizon\.test\. Its link works until /),
  ).toBeVisible();
  await expect(address).toHaveValue("");
  await expect(roleTick(invite, "Roles at Radio Dune", "Bulletin editor")).not.toBeChecked();
  const invited = page.getByRole("region", { name: "Invited" });
  await expect(invited).toContainText("1 invitation is out");
  const hers = invitedSetUp(page, "ines@horizon.test");
  await expect(hers).toContainText("works until");
  await expect(hers.getByRole("term")).toHaveText(["Radio Dune"]);
  await expect(hers.getByRole("definition")).toHaveText(["Bulletin editor"]);
  // The picture from the top of the page: the side bar stays where the page was scrolled to.
  await heading(page, "People").scrollIntoViewIfNeeded();
  await shot(page, "settings-people-light");
  // An address with an invitation out gets a new one in its place, and the page says so.
  await address.fill("Ines@horizon.test");
  await expect(invite.getByText(/^This address has an invitation that is out\./)).toBeVisible();
  await address.fill("");

  // Sent again: another mail, and only its link works.
  const firstLink = linkIn(await mailTo(page, "ines@horizon.test"));
  await hers.getByRole("button", { name: "Send again" }).click();
  await expect(hers.getByText("Sent again: only the new link works.")).toBeVisible();
  await expect(invited).toContainText("1 invitation is out");
  const link = linkIn(await mailTo(page, "ines@horizon.test"));
  expect(link).not.toBe(firstLink);

  // She accepts in a browser of her own, and sees the station she has a role at.
  const origin = new URL(link).origin;
  const herContext = await browser.newContext();
  const herPage = await herContext.newPage();
  watchForBreaks(herPage);
  await herPage.clock.setFixedTime(await clockStandsAt(page, await page.request.get("/__test/now")));
  await herPage.goto(firstLink);
  await expect(heading(herPage, "This invitation no longer works")).toBeVisible();
  await herPage.goto(link);
  await expect(heading(herPage, "Join Radio horizon on Tinbox")).toBeVisible();
  await herPage.getByLabel("Your name").fill("Ines");
  await herPage.getByLabel("Password").fill("a password of her own");
  await herPage.getByRole("button", { name: "Make my account and join" }).click();
  await expect(herPage).toHaveURL(`${origin}/o/${scene.org.slug}`);
  await expect(herPage.getByRole("row", { name: /Radio Dune/ })).toBeVisible();
  await expect(herPage.getByRole("row", { name: /Radio Polder/ })).toHaveCount(0);

  // She is one of the people now, and nothing is out any more.
  await page.reload();
  await expect(people).toContainText("4 people · 1 owner");
  const ines = personSetUp(page, "Ines");
  await expect(ines).toContainText("ines@horizon.test");
  await expect(ines.getByRole("definition")).toHaveText(["Bulletin editor"]);
  await expect(page.getByRole("region", { name: "Invited" })).toHaveCount(0);

  // Other roles: every role is a tick, station by station, and what a change means is said first.
  await ines.getByRole("button", { name: "Change" }).click();
  const whatSheIs = ines.getByRole("radiogroup", { name: "What Ines is in the organisation", exact: true });
  await expect(whatSheIs.getByRole("radio", { name: "Member" })).toHaveAttribute("aria-checked", "true");
  await expect(roleTick(ines, "Roles of Ines at Radio Dune", "Bulletin editor")).toBeChecked();
  await expect(roleTick(ines, "Roles of Ines at Radio Polder", "Viewer")).not.toBeChecked();
  await expect(ines).toContainText("Uploads bulletins and has their sources fetched.");
  await roleTick(ines, "Roles of Ines at Radio Dune", "Bulletin editor").uncheck();
  await expect(ines).toContainText("Without a role at a station, Ines sees none of the stations.");
  await roleTick(ines, "Roles of Ines at Radio Dune", "Admin").check();
  await roleTick(ines, "Roles of Ines at Radio Polder", "Viewer").check();
  await expect(ines).not.toContainText("Without a role at a station");
  await whatSheIs.getByRole("radio", { name: "Owner" }).click();
  await expect(ines).toContainText("An owner may do everything at every station, and says who is in the organisation.");
  await expect(ines).toContainText("As an owner Ines may do everything at every station");
  await expect(ines.getByRole("group")).toHaveCount(0);
  await whatSheIs.getByRole("radio", { name: "Member" }).click();
  await expect(roleTick(ines, "Roles of Ines at Radio Dune", "Admin")).toBeChecked();
  await shot(page, "settings-people-change-light");
  await ines.getByRole("button", { name: "Save", exact: true }).click();
  await expect(ines.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(ines.getByRole("term")).toHaveText(["Radio Dune", "Radio Polder"]);
  await expect(ines.getByRole("definition")).toHaveText(["Admin", "Viewer"]);

  // An admin of a station has its settings; the people stay the owners', by whatever address.
  await herPage.goto(`${origin}/o/${scene.org.slug}/s/dune/settings`);
  await expect(settingsPages(herPage).getByRole("link")).toHaveText([
    "Boxes",
    "Streams",
    "Studio devices",
    "Who is told",
    "Changes",
  ]);
  // Who changed what at her station is hers to read; the whole organisation's is not, by
  // whatever address, and neither is anything of what the stations share.
  await herPage.goto(`${origin}/o/${scene.org.slug}/s/dune/settings/changes?of=organisation&kind=people`);
  await expect(theChanges(herPage).getByRole("heading", { name: "Changes at Radio Dune" })).toBeVisible();
  await expect(herPage.getByRole("radio")).toHaveCount(0);
  await expect(herPage.getByLabel("Changes to")).toHaveValue("");
  await expect(herPage.getByLabel("Changes to").getByRole("option", { name: "People" })).toHaveCount(0);
  await expect(theChanges(herPage).getByRole("columnheader", { name: "Where" })).toHaveCount(0);
  await expect(changeRows(herPage).first().getByRole("cell").nth(2)).toHaveText(
    "Changed who is told about alerts",
    SEEN,
  );
  await expect(changeOf(herPage, "Invited ines@horizon.test")).toHaveCount(0);
  await herPage.goto(`${origin}/o/${scene.org.slug}/s/dune/settings/people`);
  await expect(heading(herPage, "People")).toBeVisible();
  await expect(herPage.getByText("The people are the owners'")).toBeVisible();
  await expect(herPage.getByRole("list", { name: "The organisation's people" })).toHaveCount(0);
  await expect(herPage.getByRole("region", { name: "Invite somebody" })).toHaveCount(0);
  await herPage.screenshot({ path: "e2e/shots/settings-people-admin-light.png", fullPage: true });

  // An organisation keeps an owner: its only one cannot give that up.
  await owner.getByRole("button", { name: "Change" }).click();
  await owner.getByRole("radio", { name: "Member" }).click();
  await expect(owner).toContainText("You are the only owner, and an organisation keeps at least one.");
  await expect(owner.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await owner.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(owner.getByRole("radio")).toHaveCount(0);

  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "settings-people-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(ines).toBeVisible();
  await noOverflow(page);
  await shot(page, "settings-people-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Made an owner, the people are hers to say as well.
  await ines.getByRole("button", { name: "Change" }).click();
  await whatSheIs.getByRole("radio", { name: "Owner" }).click();
  await expect(ines).toContainText("The roles they hold at the stations are let go: an owner needs none.");
  await ines.getByRole("button", { name: "Save", exact: true }).click();
  await expect(ines.getByText("Owner", { exact: true })).toBeVisible();
  await expect(ines).toContainText("May do everything at every station.");
  await expect(people).toContainText("4 people · 2 owners");
  await herPage.reload();
  await expect(settingsPages(herPage).getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
  const herself = personSetUp(herPage, "Ines");
  await expect(herself.getByText("You", { exact: true })).toBeVisible();
  await expect(herself.getByRole("button")).toHaveText(["Change"]);

  // She gives it up herself, after being told what that means, and the page is no longer hers.
  await herself.getByRole("button", { name: "Change" }).click();
  await herself.getByRole("radio", { name: "Member" }).click();
  await expect(herself).toContainText("You give up being an owner: once this is saved, the people of the organisation");
  await expect(herself).toContainText("Without a role at a station, you see none of the stations.");
  await roleTick(herself, "Roles of Ines at Radio Dune", "Viewer").check();
  await expect(herself).not.toContainText("Without a role at a station");
  await herself.getByRole("button", { name: "Save", exact: true }).click();
  await expect(herPage.getByText("The people are the owners'")).toBeVisible();
  await expect(herPage.getByRole("list", { name: "The organisation's people" })).toHaveCount(0);
  await expect(settingsPages(herPage)).toHaveCount(0);
  await expect(menu(herPage).getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(people).toContainText("4 people · 1 owner");
  await expect(ines.getByRole("term")).toHaveText(["Radio Dune"]);
  await expect(ines.getByRole("definition")).toHaveText(["Viewer"]);

  // Removed after being asked: out of the organisation, with an account that is in none.
  await ines.getByRole("button", { name: "Remove" }).click();
  const asked = ines.getByRole("region", { name: "Remove Ines from Radio horizon?" });
  await expect(asked).toContainText("Ines no longer sees anything of Radio horizon.");
  await asked.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(asked).toHaveCount(0);
  await ines.getByRole("button", { name: "Remove" }).click();
  await asked.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(peopleSetUp(page)).toHaveCount(3);
  await expect(people).toContainText("3 people · 1 owner");
  await herPage.goto(`${origin}/`);
  await expect(heading(herPage, "No organisation yet")).toBeVisible();

  // An owner is invited without roles; taken back after being asked, the link is over.
  await address.fill("otto@horizon.test");
  await invite.getByRole("radio", { name: "Owner" }).click();
  await expect(invite.getByRole("group")).toHaveCount(0);
  await send.click();
  const his = invitedSetUp(page, "otto@horizon.test");
  await expect(his.getByText("Owner", { exact: true })).toBeVisible();
  await expect(his).toContainText("May do everything at every station.");
  const hisLink = linkIn(await mailTo(page, "otto@horizon.test"));
  await his.getByRole("button", { name: "Take back" }).click();
  const question = his.getByRole("region", { name: "Take the invitation to otto@horizon.test back?" });
  await expect(question).toContainText("The link in their mail stops working.");
  await question.getByRole("button", { name: "Take it back" }).click();
  await expect(page.getByRole("region", { name: "Invited" })).toHaveCount(0);
  await herPage.goto(hisLink);
  await expect(heading(herPage, "This invitation no longer works")).toBeVisible();
  await herContext.close();
});

test("settings: who changed what at a station, kept to a kind of thing, to one thing and to one person; the whole organisation's for its owners", async ({
  page,
}) => {
  const changes = `/o/${scene.org.slug}/s/dune/settings/changes`;
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.owner, scene.password);
  await settingsPages(page).getByRole("link", { name: "Changes" }).click();
  await expect(page).toHaveURL(changes);
  await expect(heading(page, "Changes")).toBeVisible();
  await expect(settingsPages(page).getByRole("link", { name: "Changes" })).toHaveAttribute("aria-current", "page");
  await expect(menu(page).getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");

  // The station's trail, the newest change first: who is told was given back to the owners
  // and admins last. An entry's time is the database's, so no test reads one.
  await expect(theChanges(page).getByRole("heading", { name: "Changes at Radio Dune" })).toBeVisible();
  await expect(whoseChanges(page, "Radio Dune")).toHaveAttribute("aria-checked", "true");
  await expect(theChanges(page).getByRole("columnheader")).toHaveText(["When", "Who", "What", "What exactly"]);
  const newest = changeRows(page).first();
  await expect(newest.getByRole("cell").nth(1)).toHaveText("owner");
  await expect(newest.getByRole("cell").nth(2)).toHaveText("Changed who is told about alerts", SEEN);
  await expect(newest.getByRole("cell").first()).toHaveText(/^\w{3} \d+ \w+ \d{4} at \d\d:\d\d$/);

  // What exactly: a row opens under the change, one at a time.
  const lastChange = "Changed who is told about alerts";
  await changeOf(page, lastChange).first().getByRole("button").click();
  const givenBack = detailsOf(page, lastChange);
  await expect(givenBack.getByRole("heading", { name: "What is different" })).toBeVisible();
  await expect(givenBack.getByRole("term")).toHaveText(["Who is told"]);
  await expect(givenBack.getByRole("definition")).toContainText("none");
  await expect(givenBack.getByRole("definition")).toContainText(
    /was person owner, told from \w+; person viewer, told from error/,
  );
  await expect(
    changeOf(page, lastChange)
      .first()
      .getByRole("button", { name: `Details: ${lastChange}` }),
  ).toHaveAttribute("aria-expanded", "true");
  await shot(page, "settings-changes-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "settings-changes-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await givenBack.getByRole("button", { name: "Close" }).click();
  await expect(givenBack).toHaveCount(0);

  // Kept to a kind of thing: the boxes, with what the settings did to them.
  await page.getByLabel("Changes to").selectOption({ label: "Boxes and playout" });
  await expect(page).toHaveURL(`${changes}?kind=boxes`);
  await expect(changeRows(page).first().getByRole("cell").nth(2)).toHaveText(
    "Took away the access of the box “Mast”",
    SEEN,
  );
  await expect(changeOf(page, "Renamed the box “Spare rack” to “Mast”")).toHaveCount(1);
  await expect(changeOf(page, "Added the box “Spare rack”")).toHaveCount(1);
  await expect(changeOf(page, "Added the box “Studio rack”")).toHaveCount(1);
  // A box that enrolled did so itself, and goes by the name it has now.
  const enrolled = changeOf(page, "Was enrolled by a machine with its code");
  await expect(enrolled).toHaveCount(2);
  await expect(enrolled.first().getByRole("cell").nth(1)).toHaveText("The box “Mast”");
  await expect(enrolled.last().getByRole("cell").nth(1)).toHaveText("The box “Studio rack”");
  await expect(changeOf(page, lastChange)).toHaveCount(0);

  // Something new says what it started with.
  await changeOf(page, "Added the box “Spare rack”").getByRole("button").click();
  const added = detailsOf(page, "Added the box “Spare rack”");
  await expect(added.getByRole("heading", { name: "What it started with" })).toBeVisible();
  await expect(added.getByRole("term")).toHaveText(["Name", "Role", "State"]);
  await expect(added.getByRole("definition")).toHaveText(["Spare rack", "standby", "pending"]);

  // One thing alone: everything that happened to that box, under whatever name.
  await added.getByRole("link", { name: "All changes to “Spare rack”" }).click();
  await expect(page).toHaveURL(/\/settings\/changes\?kind=boxes&thing=box_[0-9a-z]{26}$/);
  await expect(page.getByText("Only the changes to “Mast”.")).toBeVisible();
  await expect(
    changeRows(page)
      .getByRole("cell")
      .filter({ hasText: /box|enrolled/i }),
  ).toHaveText(
    [
      "Took away the access of the box “Mast”",
      "Made the box “Mast” stand by",
      "Put the box “Mast” on air",
      "Gave the box “Mast” a new code",
      "Renamed the box “Spare rack” to “Mast”",
      "The box “Mast”",
      "Was enrolled by a machine with its code",
      "Added the box “Spare rack”",
    ],
    SEEN,
  );
  await expect(theChanges(page)).toContainText("7 changes");
  await expect(theChanges(page).getByRole("navigation", { name: "Pages" })).toHaveCount(0);
  await changeOf(page, "Renamed the box “Spare rack” to “Mast”").getByRole("button").click();
  const renamed = detailsOf(page, "Renamed the box “Spare rack” to “Mast”");
  await expect(renamed.getByRole("term")).toHaveText(["Name"]);
  await expect(renamed.getByRole("definition")).toHaveText(["Mastwas Spare rack"]);
  // What the page is kept to already is not offered again.
  await expect(renamed.getByRole("link")).toHaveText(["Only what owner did"]);

  // One person alone, of those: the box did one thing itself.
  await changeOf(page, "Was enrolled by a machine with its code").getByRole("button").click();
  await expect(renamed).toHaveCount(0);
  await detailsOf(page, "Was enrolled by a machine with its code")
    .getByRole("link", { name: "Only what The box “Mast” did" })
    .click();
  await expect(page).toHaveURL(/\?kind=boxes&by=box_[0-9a-z]{26}&thing=box_[0-9a-z]{26}$/);
  await expect(page.getByText("Only the changes to “Mast”, and of those what The box “Mast” did.")).toBeVisible();
  await expect(changeRows(page)).toHaveCount(1);
  await expect(theChanges(page)).toContainText("1 change");
  await page.getByRole("link", { name: "Show everyone's changes" }).click();
  await expect(page).toHaveURL(`${changes}?kind=boxes`);
  await expect(changeOf(page, "Added the box “Studio rack”")).toHaveCount(1);

  // A kind nothing was done to says so, with the way back to everything.
  await page.goto(`${changes}?kind=schedule&by=nobody`);
  await expect(theChanges(page).getByText("No such change")).toBeVisible();
  await theChanges(page).getByRole("link", { name: "Show every change" }).click();
  await expect(page).toHaveURL(changes);
  await expect(changeRows(page).first().getByRole("cell").nth(2)).toHaveText(lastChange, SEEN);

  // The whole organisation, for its owners: every station's changes and those to what the
  // stations share, each with where it was made. The people's page left its changes last.
  await whoseChanges(page, "All of Radio horizon").click();
  await expect(page).toHaveURL(`${changes}?of=organisation`);
  await expect(theChanges(page).getByRole("heading", { name: "Changes in Radio horizon" })).toBeVisible();
  await expect(theChanges(page).getByRole("columnheader")).toHaveText(["When", "Who", "What", "Where", "What exactly"]);
  await expect(changeRows(page).first().getByRole("cell")).toContainText([
    /at \d\d:\d\d$/,
    "owner",
    "Took back the invitation of otto@horizon.test",
    "The organisation",
  ]);
  await expect(theChanges(page)).toContainText("times on Radio Dune's clock");
  await expect(changeOf(page, lastChange).first().getByRole("cell").nth(3)).toHaveText("Radio Dune");
  await shot(page, "settings-changes-organisation-light");

  // What the stations share has kinds of its own. Who left keeps their name in the trail.
  await page.getByLabel("Changes to").selectOption({ label: "People" });
  await expect(page).toHaveURL(`${changes}?of=organisation&kind=people`);
  await expect(changeOf(page, "Invited otto@horizon.test")).toHaveCount(1);
  await expect(changeOf(page, "Changed what Ines may do")).toHaveCount(3);
  const left = "Removed Ines from the organisation";
  await changeOf(page, left).getByRole("button").click();
  await expect(detailsOf(page, left).getByRole("heading", { name: "What it was" })).toBeVisible();
  await expect(detailsOf(page, left).getByRole("term")).toHaveText(["Name", "Role"]);
  await expect(detailsOf(page, left).getByRole("definition")).toHaveText(["Ines", "member"]);
  const joined = changeOf(page, "Joined the organisation");
  await expect(joined.first().getByRole("cell").nth(1)).toHaveText("Ines");
  await expect(changeRows(page).last().getByRole("cell")).toContainText([
    /at \d\d:\d\d$/,
    "Tinbox",
    "Made the organisation “Radio horizon”",
    "The organisation",
  ]);
  await joined.first().getByRole("button").click();
  await detailsOf(page, "Joined the organisation").getByRole("link", { name: "Only what Ines did" }).click();
  await expect(page.getByText("Only what Ines did.")).toBeVisible();
  // She joined, and gave up being an owner herself.
  await expect(
    changeRows(page)
      .getByRole("cell")
      .filter({ hasText: /Ines may do|Joined/ }),
  ).toHaveText(["Changed what Ines may do", "Joined the organisation"], SEEN);
  await expect(changeRows(page)).toHaveCount(2);

  // Going back to one station leaves out what a station's trail cannot be kept to.
  await whoseChanges(page, "Radio Dune").click();
  await expect(page).toHaveURL(/\/settings\/changes\?by=[\w-]+$/);
  await expect(page.getByLabel("Changes to")).toHaveValue("");
  await expect(page.getByLabel("Changes to").getByRole("option")).toHaveText([
    "Everything",
    "Clocks, days and rules",
    "Schedule",
    "Bulletins",
    "Ad breaks",
    "Boxes and playout",
    "Streams, devices and alerts",
    "The station and who is told",
  ]);

  // Older changes: fifty at a time, and nothing lies before the first.
  await page.goto(`${changes}?of=organisation`);
  await expect(theChanges(page)).toContainText("50 changes, the newest first");
  await expect(changeRows(page)).toHaveCount(50);
  const pages = theChanges(page).getByRole("navigation", { name: "Pages" });
  await expect(pages.getByRole("button", { name: "Newest" })).toBeDisabled();
  await pages.getByRole("link", { name: "Older" }).click();
  await expect(page).toHaveURL(/\?of=organisation&before=\d+$/);
  await expect(changeOf(page, "Took back the invitation of otto@horizon.test")).toHaveCount(0);
  await expect(theChanges(page)).toContainText(/changes?, (older ones|the oldest)/);
  await pages.getByRole("link", { name: "Newest" }).click();
  await expect(page).toHaveURL(`${changes}?of=organisation`);
  await expect(changeOf(page, "Took back the invitation of otto@horizon.test")).toHaveCount(1);
  await page.goto(`${changes}?before=1`);
  await expect(theChanges(page).getByText("Nothing older")).toBeVisible();
  await theChanges(page).getByRole("link", { name: "Back to the newest" }).click();
  await expect(page).toHaveURL(changes);
  await expect(changeRows(page).first().getByRole("cell").nth(2)).toHaveText(lastChange, SEEN);

  // On a phone the list scrolls in its own box, and what a change did stays in sight.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(theChanges(page).getByRole("columnheader")).toHaveText(["What", "What exactly"]);
  await expect(changeRows(page).first().getByRole("cell").first()).toHaveText(
    /^Changed who is told about alerts\s*owner · \w{3} \d+ \w+ \d{4} at \d\d:\d\d$/,
    SEEN,
  );
  await changeRows(page).first().getByRole("button").click();
  await expect(detailsOf(page, lastChange).getByRole("heading", { name: "What is different" })).toBeInViewport();
  await noOverflow(page);
  await shot(page, "settings-changes-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("settings: who is no admin of a station has no settings there", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/settings`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "Settings")).toBeVisible();
  await expect(page.getByText("The settings are an admin's")).toBeVisible();
  await expect(menu(page).getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "The station's boxes" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Add a box" })).toHaveCount(0);
  await shot(page, "settings-viewer-light");
  await page.getByRole("link", { name: "Open the devices" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/devices`);
  await expect(heading(page, "Devices")).toBeVisible();

  // Nor do the other pages of the settings show them anything, by whatever address.
  await page.goto(`/o/${scene.org.slug}/s/dune/settings/streams`);
  await expect(heading(page, "Streams")).toBeVisible();
  await expect(page.getByText("The settings are an admin's")).toBeVisible();
  await expect(settingsPages(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Add a stream" })).toHaveCount(0);
  await page.goto(`/o/${scene.org.slug}/s/dune/settings/devices`);
  await expect(heading(page, "Studio devices")).toBeVisible();
  await expect(page.getByText("The settings are an admin's")).toBeVisible();
  await expect(settingsPages(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Add a device" })).toHaveCount(0);
  await page.goto(`/o/${scene.org.slug}/s/dune/settings/alerts`);
  await expect(heading(page, "Who is told")).toBeVisible();
  await expect(page.getByText("The settings are an admin's")).toBeVisible();
  await expect(settingsPages(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Who can be told" })).toHaveCount(0);
  await page.goto(`/o/${scene.org.slug}/s/dune/settings/people`);
  await expect(heading(page, "People")).toBeVisible();
  await expect(page.getByText("The people are the owners'")).toBeVisible();
  await expect(settingsPages(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "The organisation's people" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Invite somebody" })).toHaveCount(0);
  // Who changed what is the admins' to read: the page asks nothing for anybody else.
  await page.goto(`/o/${scene.org.slug}/s/dune/settings/changes?of=organisation`);
  await expect(heading(page, "Changes")).toBeVisible();
  await expect(page.getByText("The changes are an admin's")).toBeVisible();
  await expect(settingsPages(page)).toHaveCount(0);
  await expect(theChanges(page)).toHaveCount(0);
  await expect(page.getByLabel("Changes to")).toHaveCount(0);
});

/** The station's feeds, one link each, to choose one from. */
const feedsOfStation = (page: Page) => page.getByRole("navigation", { name: "Feeds of the station" }).getByRole("link");
const feedInList = (page: Page, name: string) => feedsOfStation(page).filter({ hasText: new RegExp(`^${name}`) });
const theFeed = (page: Page, name: string) => page.getByRole("region", { name: `The feed ${name}` });
const theSource = (page: Page) => page.getByRole("region", { name: "The source" });
const uploading = (page: Page) => page.getByRole("region", { name: "Upload a bulletin" });

/** A file on this computer, as the browser hands it to a page. */
const fileOf = (name: string, mimeType: string, text: string) => ({ name, mimeType, buffer: Buffer.from(text) });

test("bulletins: how each feed stands, a source fetched when asked, and a bulletin uploaded from this computer", async ({
  page,
}) => {
  // Radio Dune has a weather feed since a moment ago, which Tinbox reads from a web address. It is
  // five to the hour and nothing came in: the weather of the next hour had to be in at seventeen to.
  const now = await happens(page, "bulletins");
  const hh = hourOf(now);
  const next = hourOf(new Date(now.getTime() + 60 * 60 * 1000));
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Alerts")).toBeVisible();
  await menu(page).getByRole("link", { name: "Bulletins", exact: true }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/bulletins`);
  await expect(heading(page, "Bulletins")).toBeVisible();
  await expect(menu(page).getByRole("link", { name: "Bulletins", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // The feeds with how each stands. The page opens on the one that needs somebody.
  await expect(feedsOfStation(page)).toHaveCount(2);
  await expect(feedInList(page, "News")).toContainText(`News · next ${next}:00`);
  await expect(feedInList(page, "News").getByText("Ready", { exact: true })).toBeVisible();
  await expect(feedInList(page, "Weather")).toContainText(`Weather · next ${next}:03`);
  await expect(feedInList(page, "Weather").getByText("Late", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Feeds" })).toContainText("1 to look at");
  await expect(feedInList(page, "Weather")).toHaveAttribute("aria-current", "true");
  const weather = theFeed(page, "Weather");
  await expect(weather.getByText("Late", { exact: true })).toBeVisible();
  await expect(weather.getByText(`${next}:03`, { exact: true })).toBeVisible();
  await expect(weather.getByText("None", { exact: true })).toBeVisible();
  await expect(weather).toContainText(`The next airing has no fresh bulletin, and one had to be in by ${hh}:43`);
  await expect(weather).toContainText(
    "No bulletin has come in. Unless one arrives, nothing plays: the moment is skipped.",
  );
  // What the feed goes by is read here, and never where it is fetched from.
  await expect(weather).toContainText("Tinbox fetches it from a web address");
  await expect(weather).toContainText("What came in at most 2 h before it airs");
  await expect(weather).toContainText("20 min before it airs");
  await expect(weather).toContainText("The last bulletin plays, however old");
  await expect(page.getByText("radiodune.test")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "The newest bulletin" })).toContainText(
    "No bulletin has come in for this feed yet. Tinbox brings one in when it fetches the source.",
  );
  await expect(page.getByRole("region", { name: "What came in" })).toContainText(
    "Nothing has come in for this feed yet.",
  );
  // The day hour by hour: the airing that comes next is the one that is late.
  const comingUp = rowsOf(page, "Today's airings of Weather").filter({ hasText: `${next}:03` });
  await expect(comingUp).toContainText("next");
  await expect(comingUp.getByText("Late", { exact: true })).toBeVisible();
  await expect(comingUp).toContainText("None is in, and it had to be by now.");
  await expect(comingUp).toContainText(`${hh}:43`);
  // The watch has seen it too, and its alert is a step away.
  await expect(weather.getByRole("link", { name: 'No fresh bulletin for "Weather"' })).toHaveAttribute(
    "href",
    /\/s\/dune\/alerts\/alr_[0-9a-z]+$/,
  );
  // Tall enough for the whole day: the sidebar stands beside all of it in the picture.
  await page.setViewportSize({ width: 1440, height: 2000 });
  await shot(page, "bulletins-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "bulletins-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(weather).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "bulletins-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // The source is fetched when asked. It does not answer: the page says so in the fetcher's words,
  // and asked again at once, Tinbox says to wait.
  const source = theSource(page);
  await expect(source).toContainText("The source has not been fetched yet.");
  await happens(page, "source?gives=down");
  await source.getByRole("button", { name: "Fetch it now" }).click();
  await expect(source.getByRole("alert")).toContainText(
    "The source could not be fetched. The server could not be reached.",
  );
  await expect(source).toContainText(`Last fetched at ${hh}:55: it could not be fetched.`);
  await source.getByRole("button", { name: "Fetch it now" }).click();
  await expect(source.getByRole("alert")).toContainText(
    "The source was read a moment ago. Try again in a few seconds.",
  );
  await page.setViewportSize({ width: 1440, height: 2000 });
  await shot(page, "bulletins-source-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Then the weather is there: read, measured, and good for the airing that waited for it.
  await happens(page, "source?gives=new");
  await source.getByRole("button", { name: "Fetch it now" }).click();
  await expect(source.getByText("A new bulletin came in.", { exact: true })).toBeVisible();
  await expect(source).toContainText(`Last fetched at ${hh}:55: a new bulletin came in.`);
  await expect(feedInList(page, "Weather").getByText("Ready", { exact: true })).toBeVisible();
  await expect(weather.getByText("Ready", { exact: true })).toBeVisible();
  await expect(weather).toContainText(`The next airing has its bulletin: the one that came in at ${hh}:55`);
  await expect(weather).toContainText("Fetched from the source");
  await expect(page.getByRole("region", { name: "Feeds" })).not.toContainText("to look at");
  await expect(page.getByRole("region", { name: "The newest bulletin" })).toContainText("today.mp3");
  await expect(rowsOf(page, "What came in for Weather")).toHaveCount(1);
  await expect(rowsOf(page, "What came in for Weather")).toContainText(["Fetched from the source"]);
  await expect(comingUp.getByText("Ready", { exact: true })).toBeVisible();
  await expect(comingUp).toContainText("A fresh bulletin is in.");
  // What the source has is the very file: nothing new. A web page where the audio should be is no bulletin.
  await happens(page, "source?gives=same");
  await source.getByRole("button", { name: "Fetch it now" }).click();
  await expect(
    source.getByText("Nothing new: the source still has the bulletin there is.", { exact: true }),
  ).toBeVisible();
  await happens(page, "source?gives=page");
  await source.getByRole("button", { name: "Fetch it now" }).click();
  await expect(source.getByRole("alert")).toContainText(
    "What the source gave is no bulletin. The file holds no audio that Tinbox can play.",
  );
  await expect(rowsOf(page, "What came in for Weather")).toHaveCount(1);
  // The watch looks again, and its alert is over.
  await happens(page, "watch");
  await page.reload();
  // Nothing needs anybody now, so the page opens on the first feed.
  await expect(theFeed(page, "News")).toBeVisible();
  await feedInList(page, "Weather").click();
  await expect(page).toHaveURL(/\/s\/dune\/bulletins\?feed=fed_[0-9a-z]+$/);
  await expect(weather.getByText("Ready", { exact: true })).toBeVisible();
  await expect(weather.getByRole("link", { name: 'No fresh bulletin for "Weather"' })).toHaveCount(0);

  // The news is sent in by people: one bulletin is in, and there is no source to read.
  await feedInList(page, "News").click();
  await expect(page).toHaveURL(/\/s\/dune\/bulletins\?feed=fed_[0-9a-z]+$/);
  const news = theFeed(page, "News");
  await expect(news.getByText("Ready", { exact: true })).toBeVisible();
  await expect(news).toContainText("The next airing has its bulletin: the one that came in");
  await expect(news).toContainText("Uploaded by owner");
  await expect(news).toContainText("Somebody uploads it here");
  await expect(news).toContainText("Whatever came in last");
  await expect(news).toContainText("15 min before it airs");
  await expect(news).toContainText("Nothing plays: the moment is skipped");
  await expect(theSource(page)).toHaveCount(0);
  await expect(rowsOf(page, "What came in for News")).toHaveCount(1);

  // A file dropped or chosen is uploaded at once, as it is, and is the newest from then on. The
  // box says by when the next airing wants it.
  const sending = uploading(page);
  await expect(sending).toContainText(`The next airing is at ${next}:00.`);
  const audio = sending.getByLabel("Choose a file");
  const eleven = fileOf("news of eleven.mp3", "audio/mpeg", "audio: the news of eleven");
  await audio.setInputFiles(eleven);
  await expect(
    sending.getByText(`Uploaded. It airs at ${next}:00, and after that until a newer one comes in.`),
  ).toBeVisible();
  await expect(rowsOf(page, "What came in for News")).toHaveCount(2);
  await expect(rowsOf(page, "What came in for News").first()).toContainText("news of eleven.mp3");
  await expect(rowsOf(page, "What came in for News").first()).toContainText("Uploaded by owner");
  await expect(rowsOf(page, "What came in for News").first()).toContainText("newest");
  await expect(page.getByRole("region", { name: "The newest bulletin" })).toContainText("news of eleven.mp3");
  await expect(news).toContainText(`The next airing has its bulletin: the one that came in at ${hh}:5`);
  await page.setViewportSize({ width: 1440, height: 2000 });
  await shot(page, "bulletins-news-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // The very file again is not news. What holds no audio is refused in the API's own words.
  await audio.setInputFiles(eleven);
  await expect(sending.getByText("The feed has this very file already, so nothing changed.")).toBeVisible();
  await expect(rowsOf(page, "What came in for News")).toHaveCount(2);
  await audio.setInputFiles(fileOf("news.html", "text/html", "<html><body>The news</body></html>"));
  await expect(sending.getByRole("alert")).toHaveText("The file holds no audio that Tinbox can play.");
  await expect(sending.getByText("The feed has this very file already")).toHaveCount(0);
  await audio.setInputFiles(fileOf("empty.mp3", "audio/mpeg", ""));
  await expect(sending.getByRole("alert")).toHaveText("This file is empty.");
  await expect(rowsOf(page, "What came in for News")).toHaveCount(2);

  // A station without feeds says what a feed is.
  await page.goto(`/o/${scene.org.slug}/s/polder/bulletins`);
  await expect(heading(page, "Bulletins")).toBeVisible();
  await expect(page.getByText("This station has no feeds yet")).toBeVisible();
  await expect(feedsOfStation(page)).toHaveCount(0);
  // Who programmes the station makes its first feed from here.
  await expect(page.getByRole("button", { name: "New feed" })).toBeVisible();
  await shot(page, "bulletins-empty-light");
});

test("bulletins: who does not edit them reads how the feeds stand, and uploads nothing", async ({ page }) => {
  await page.goto(`/o/${scene.org.slug}/s/dune/bulletins`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "Bulletins")).toBeVisible();
  // Nothing needs anybody now: the page opens on the first feed.
  await expect(feedsOfStation(page)).toHaveCount(2);
  await expect(theFeed(page, "News")).toBeVisible();
  await expect(theFeed(page, "News")).toContainText("Uploaded by owner");
  await expect(rowsOf(page, "What came in for News")).toHaveCount(2);
  await expect(uploading(page)).toHaveCount(0);

  await feedInList(page, "Weather").click();
  await expect(theFeed(page, "Weather")).toBeVisible();
  await expect(theSource(page)).toContainText("what it gave is no bulletin.");
  await expect(theSource(page)).toContainText("The file holds no audio that Tinbox can play.");
  await expect(theSource(page).getByRole("button", { name: "Fetch it now" })).toHaveCount(0);
  await expect(uploading(page)).toHaveCount(0);
  await expect(page.getByLabel("Choose a file")).toHaveCount(0);
  // A feed is not theirs to make, change or archive either.
  await expect(page.getByRole("button", { name: /^(New feed|Change|Archive|Bring)/ })).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1800 });
  await shot(page, "bulletins-viewer-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A feed the station does not have is not found by its address either: the first one shows.
  await page.goto(`/o/${scene.org.slug}/s/dune/bulletins?feed=fed_00000000000000000000000000`);
  await expect(theFeed(page, "News")).toBeVisible();
});

test("language: Tinbox speaks Dutch to who chooses it, before signing in and on their account", async ({
  page,
  browser,
}) => {
  // Before signing in, the page offers the other language.
  await page.goto(`/o/${scene.org.slug}/s/dune/bulletins`);
  await page.getByRole("button", { name: "Nederlands" }).click();
  await expect(heading(page, "Aanmelden")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "nl-BE");
  await page.getByLabel("E-mail").fill(scene.viewer);
  await page.getByLabel("Wachtwoord").fill(viewerPassword);
  await page.getByRole("button", { name: "Aanmelden" }).click();
  await expect(heading(page, "Bulletins")).toBeVisible();
  // The screen stays in the language chosen; choosing it in the account menu keeps it on the account.
  await page.getByRole("button", { name: /your account|je account/ }).click();
  await page.getByRole("menuitemradio", { name: "Nederlands" }).click();
  await page.keyboard.press("Escape");
  const main = page.getByRole("navigation", { name: "Hoofdmenu" });
  await expect(main.getByRole("link", { name: "Op antenne" })).toBeVisible();
  await expect(main).toContainText("Reclame en nieuws");
  await expect(page.getByRole("region", { name: "Rubrieken" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Het nieuwste bulletin" })).toContainText("Geüpload door owner");
  await expect(page.getByRole("region", { name: "Vandaag" })).toBeVisible();
  await shot(page, "bulletins-dutch-light");

  // Another browser, signed in as the same person, opens in Dutch: the account keeps it.
  const other = await browser.newPage();
  await clockStandsAt(other, await other.request.get("/__test/now"));
  await other.goto(`/o/${scene.org.slug}/s/dune/bulletins`);
  await signIn(other, scene.viewer, viewerPassword);
  await expect(other.getByRole("navigation", { name: "Hoofdmenu" })).toBeVisible();
  await expect(other.locator("html")).toHaveAttribute("lang", "nl-BE");
  await other.close();

  // The wall says its date in Dutch too, as the station's clock has it.
  await page.goto(`/o/${scene.org.slug}/s/dune/wall`);
  await expect(heading(page, "Radio Dune")).toBeVisible();
  await expect(page.getByText(/^(ma|di|wo|do|vr|za|zo) \d{1,2} \S+$/)).toBeVisible();
  await expect(page.getByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/)).toHaveCount(0);

  // The ads speak Dutch too, in the glossary's words.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await expect(heading(page, "Reclame")).toBeVisible();
  const adsTabs = page.getByRole("navigation", { name: "De pagina's van Reclame" });
  await expect(adsTabs.getByRole("link", { name: "Reclameblokken" })).toHaveAttribute("aria-current", "page");
  await expect(adsTabs.getByRole("link", { name: "Blokinstellingen" })).toBeVisible();
  await shot(page, "ads-dutch-light");
  await adsTabs.getByRole("link", { name: "Rapporten" }).click();
  await expect(heading(page, "Rapporten")).toBeVisible();
  await expect(page.getByRole("link", { name: "De week ervoor" })).toBeVisible();

  // Back to English, for the tests that follow.
  await page.getByRole("button", { name: /je account/ }).click();
  await page.getByRole("menuitemradio", { name: "English" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "On air" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
});

test("bulletins: a feed is made with where its bulletins come from, changed, archived and brought back, by who programmes the station", async ({
  page,
}) => {
  await page.goto(`/o/${scene.org.slug}/s/polder/bulletins`);
  await signIn(page, scene.owner, scene.password);
  await expect(page.getByText("This station has no feeds yet")).toBeVisible();
  await page.getByRole("button", { name: "New feed" }).click();
  const form = page.getByRole("form", { name: "New feed" });
  const make = form.getByRole("button", { name: "Make the feed" });

  // Sent empty, the form says what it lacks at its fields, and nothing is made.
  await make.click();
  await expect(form.getByRole("alert")).toHaveText([
    "Give the feed a name.",
    "Give a length as minutes and seconds, such as 3:00, or minutes alone. At most an hour.",
  ]);
  await field(form, "Name").fill("Traffic");
  await field(form, "Kind").selectOption({ label: "Other" });
  await field(form, "A bulletin usually takes").fill("1:00");
  await expect(form.getByRole("alert")).toHaveCount(0);
  // The tune a bulletin opens with is found by searching the library.
  await search(form, "Opens with").fill("ads open");
  const found = form.getByRole("list", { name: "Opens with: what the search found" }).getByRole("button");
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(form).toContainText("Jingle · 0:03");

  // People send a feed's bulletins in unless the form says where Tinbox reads them. A source
  // has fields of its own, and what shows to be wrong with them is said before anything is sent.
  await expect(field(form, "Comes from")).toHaveValue("upload");
  await expect(field(form, "Server")).toHaveCount(0);
  await field(form, "Comes from").selectOption({ label: "Tinbox fetches it from an FTP server" });
  await field(form, "Server").fill("ftp://traffic.test/radio");
  await make.click();
  await expect(form.getByRole("alert")).toHaveText([
    "Give the server's name, such as ftp.example.com, without ftp:// and without a path.",
    "Give the file on the server, such as news/latest.mp3.",
  ]);
  await field(form, "Server").fill("ftp.traffic.test");
  await expect(field(form, "Port")).toHaveValue("21");
  await field(form, "File on the server").fill("radio/traffic.mp3");
  await field(form, "Name to sign in with").fill("polder");
  // A password is typed unseen.
  await expect(field(form, "Password")).toHaveAttribute("type", "password");
  await field(form, "Password").fill("not a real one");
  await field(form, "Fetch every, in minutes").fill("90");
  await expect(form).toContainText("1 h 30 min. Tinbox takes a bulletin in when the file has changed.");
  await field(form, "Fetch every, in minutes").fill("10");

  // When a bulletin is good to air, and what plays without one: an item, which has to be chosen.
  await field(form, "Counts as fresh").selectOption({ label: "What came in not too long before it airs" });
  await field(form, "Fresh for, in minutes").fill("45");
  await field(form, "Has to be in, minutes before it airs").fill("5");
  await field(form, "Without a fresh one").selectOption({ label: "An item of the library plays instead" });
  await make.click();
  await expect(form.getByRole("alert")).toHaveText(["Choose the item that plays instead."]);
  await search(form, "Plays instead").fill("ads close");
  const instead = form.getByRole("list", { name: "Plays instead: what the search found" }).getByRole("button");
  await expect(instead).toHaveCount(1);
  await instead.click();
  // Nobody sent the audio of that one: the form says what follows.
  await expect(form).toContainText(
    "It will not play as it is: no audio is stored for it. Nothing plays then: the moment is skipped.",
  );
  await page.setViewportSize({ width: 1440, height: 1500 });
  await shot(page, "feed-new-light");
  await page.setViewportSize({ width: 1440, height: 900 });
  await make.click();
  await expect(form).toHaveCount(0);

  // The page opens on the feed that was made. It says what the feed goes by, never where from.
  await expect(page).toHaveURL(/\/s\/polder\/bulletins\?feed=fed_[0-9a-z]+$/);
  const traffic = theFeed(page, "Traffic");
  await expect(feedInList(page, "Traffic")).toContainText("Other · not planned");
  await expect(traffic).toContainText("Tinbox fetches it from an FTP server");
  await expect(traffic).toContainText("What came in at most 45 min before it airs");
  await expect(traffic).toContainText("5 min before it airs");
  await expect(traffic).toContainText("An item of the library plays instead: Ads close");
  await expect(page.getByText("ftp.traffic.test")).toHaveCount(0);
  await expect(theSource(page)).toContainText("The source has not been fetched yet.");

  // The form to change it opens with what was saved, and without the password: Tinbox keeps it
  // and never shows it. Saved as it is, it sends nothing and closes.
  await traffic.getByRole("button", { name: "Change", exact: true }).click();
  const change = page.getByRole("form", { name: "Change Traffic" });
  await expect(field(change, "Name")).toHaveValue("Traffic");
  await expect(field(change, "Kind")).toHaveValue("other");
  await expect(field(change, "A bulletin usually takes")).toHaveValue("1:00");
  await expect(field(change, "Comes from")).toHaveValue("ftp");
  await expect(field(change, "Server")).toHaveValue("ftp.traffic.test");
  await expect(field(change, "File on the server")).toHaveValue("radio/traffic.mp3");
  await expect(field(change, "Name to sign in with")).toHaveValue("polder");
  await expect(field(change, "Password")).toHaveValue("");
  await expect(change).toContainText("A password is kept. Leave this empty to keep it. Tinbox never shows it.");
  await expect(field(change, "Fetch every, in minutes")).toHaveValue("10");
  await expect(field(change, "Fresh for, in minutes")).toHaveValue("45");
  await expect(change).toContainText("Ads open");
  await expect(change).toContainText("Ads close");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);

  // Another server is another place: the password that is kept is not sent there, and the form
  // says so before anything is saved. Back at its own server it is kept, and can be forgotten.
  await traffic.getByRole("button", { name: "Change", exact: true }).click();
  await field(change, "Server").fill("ftp.other.test");
  await expect(change).toContainText(
    "The password that is kept was given for another server or name and is not sent to this one.",
  );
  await expect(change).toContainText("Tinbox starts over with this source");
  await expect(field(change, "Forget the password that is kept")).toHaveCount(0);
  await field(change, "Server").fill("ftp.traffic.test");
  await expect(change).not.toContainText("Tinbox starts over with this source");
  await expect(field(change, "Forget the password that is kept")).not.toBeChecked();
  // Another name, a longer bulletin, and the last bulletin instead of an item.
  await field(change, "Name").fill("Traffic news");
  await field(change, "A bulletin usually takes").fill("1:30");
  await field(change, "Without a fresh one").selectOption({ label: "The last bulletin plays, however old" });
  await expect(change).not.toContainText("Ads close");
  await expect(change).toContainText("A bulletin's place in the hours to come takes the feed's length as it is saved");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "feed-change-phone-light");
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "feed-change-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toHaveCount(0);
  const news = theFeed(page, "Traffic news");
  await expect(feedInList(page, "Traffic news")).toBeVisible();
  await expect(news).toContainText("The last bulletin plays, however old");
  await expect(news).not.toContainText("Ads close");

  // Archived after a question that says what stops; left alone, nothing happens.
  await news.getByRole("button", { name: "Archive" }).click();
  const asked = page.getByRole("region", { name: 'Archive "Traffic news"?' });
  await expect(asked).toContainText(
    "Tinbox stops fetching its source, and its bulletins no longer go to the box. No clock has it.",
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "feed-away-light");
  await asked.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(asked).toHaveCount(0);
  await expect(news).toBeVisible();
  await news.getByRole("button", { name: "Archive" }).click();
  await asked.getByRole("button", { name: "Archive it" }).click();
  // It leaves the page, and stands among the archived feeds for who may bring it back.
  await expect(page.getByText("This station has no feeds yet")).toBeVisible();
  const away = page.getByRole("region", { name: "Archived feeds" });
  await expect(away.getByRole("listitem")).toHaveText([/^Traffic newsOther/]);
  await away.getByRole("button", { name: "Bring Traffic news back" }).click();
  const back = page.getByRole("region", { name: 'Bring "Traffic news" back?' });
  await expect(back).toContainText("Tinbox fetches its source again, and its bulletins go to the box again.");
  await back.getByRole("button", { name: "Bring it back" }).click();
  await expect(feedInList(page, "Traffic news")).toBeVisible();
  await expect(away).toHaveCount(0);
  // Archived again: the station ends as it began, with no feed in use.
  await news.getByRole("button", { name: "Archive" }).click();
  await asked.getByRole("button", { name: "Archive it" }).click();
  await expect(away.getByRole("listitem")).toHaveCount(1);

  // At Radio Dune a clock has the weather: the question names it. Nothing is archived there.
  await page.goto(`/o/${scene.org.slug}/s/dune/bulletins`);
  await feedInList(page, "Weather").click();
  const weather = theFeed(page, "Weather");
  await weather.getByRole("button", { name: "Archive" }).click();
  const weatherAway = page.getByRole("region", { name: 'Archive "Weather"?' });
  await expect(weatherAway).toContainText(
    '"Daytime" still has it: its place in an hour is planned all the same and plays nothing. Take it out of the clock as well.',
  );
  await weatherAway.getByRole("button", { name: "Leave it as it is" }).click();
  await expect(weatherAway).toHaveCount(0);
  // Who programmes the station is shown where the weather is fetched from, in the form that changes it.
  await weather.getByRole("button", { name: "Change", exact: true }).click();
  const changeWeather = page.getByRole("form", { name: "Change Weather" });
  await expect(field(changeWeather, "Web address")).toHaveValue("https://weather.radiodune.test/today.mp3");
  await expect(field(changeWeather, "Name to sign in with")).toHaveValue("");
  // An open address asks for no password.
  await expect(field(changeWeather, "Password")).toHaveCount(0);
  await expect(field(changeWeather, "Fresh for, in minutes")).toHaveValue("120");
  await expect(changeWeather).toContainText("2 h. Counted from when Tinbox had it until it airs.");
  // Choosing another feed leaves the form, and nothing is changed.
  await feedInList(page, "News").click();
  await expect(changeWeather).toHaveCount(0);
  await expect(theFeed(page, "News")).toBeVisible();
});

// From here on Radio Dune's box has been off the air for an hour, and the day is two hours on.

/** Radio Dune's box was off the air for an hour and plays again; answers the story's today. */
async function boxWasOffTheAir(page: Page): Promise<string> {
  await adsAreBooked(page);
  return inBrussels(await happens(page, "reports")).day;
}

/** A month so many months from a month, and a month as the proof of play heads it: "December 2026". */
function monthPlus(month: string, months: number): string {
  const count = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + months;
  return `${String(Math.floor(count / 12)).padStart(4, "0")}-${String((count % 12) + 1).padStart(2, "0")}`;
}
const monthSaid = (month: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${month}-01T12:00:00Z`),
  );

const weekFigures = (page: Page) => page.getByRole("region", { name: "The week's ad breaks in figures" });
const fillTable = (page: Page, by: "break type" | "hour of the day" | "day") =>
  page.getByRole("table", { name: `The week's ad breaks by ${by}` });
const fillRow = (page: Page, by: "break type" | "hour of the day" | "day", starts: string) =>
  fillTable(page, by)
    .locator("tbody")
    .getByRole("row")
    .filter({ hasText: new RegExp(`^${starts}`) });
/** The week or month a report shows, as the bar above it says it. */
const period = (page: Page, said: string) => page.getByRole("heading", { level: 2, name: said, exact: true });
const whichReport = (page: Page, name: "Break fill" | "Proof of play") => page.getByRole("radio", { name });
const proofFigures = (page: Page) => page.getByRole("region", { name: "Proof of play in figures" });
const proofTable = (page: Page) => page.getByRole("table", { name: /^Proof of play for / });
const proofLines = (page: Page) => proofTable(page).locator("tbody").getByRole("row");
const proofLine = (page: Page, starts: string) => proofLines(page).filter({ hasText: new RegExp(`^${starts}`) });
/** A count of a line of the proof: its third and fourth cell. */
const count = (line: Locator, column: "Aired" | "Missed") => line.getByRole("cell").nth(column === "Aired" ? 2 : 3);

test("ads: how full the breaks of a week are: by break type, by hour of the day and by day", async ({ page }) => {
  const today = await boxWasOffTheAir(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await signIn(page, scene.owner, scene.password);
  await adsPages(page).getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/reports`);
  await expect(heading(page, "Reports")).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: "Reports" })).toHaveAttribute("aria-current", "page");
  await expect(whichReport(page, "Break fill")).toHaveAttribute("aria-checked", "true");

  // The week of the story: it began on its Monday.
  await expect(period(page, `Week of ${dateSaid(today, today)}`)).toBeVisible();
  await expect(page.getByText("This week", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "This week" })).toHaveCount(0);
  await expect(weekFigures(page)).toContainText("Ad breaks286142 hold a spot");
  await expect(weekFigures(page)).toContainText("Spots1901:11:10 of spots");
  await expect(weekFigures(page)).toContainText("Free places8107:08:50 free");
  await expect(weekFigures(page)).toContainText("Filled19%of what the ad breaks may hold");

  // Each break type against its own limits.
  await expect(fillTable(page, "break type").locator("tbody").getByRole("row")).toHaveCount(2);
  await expect(fillRow(page, "break type", "After the ident").getByRole("cell")).toHaveText([
    "After the ident",
    "142",
    "61",
    "82",
    "26:35",
    "486",
    "4:17:25",
    "14%",
  ]);
  await expect(fillRow(page, "break type", "After the news").getByRole("cell")).toHaveText([
    "After the news",
    "144",
    "81",
    "108",
    "44:35",
    "324",
    "2:51:25",
    "25%",
  ]);

  // The hours of the day over the week: where there is room. The night's clock has no break,
  // but the nights before a schedule was made take theirs from the day's clock.
  await expect(fillTable(page, "hour of the day").getByRole("columnheader")).toHaveText([
    "Hour",
    "After the ident",
    "After the news",
  ]);
  await expect(fillTable(page, "hour of the day").locator("tbody").getByRole("row")).toHaveCount(24);
  await expect(fillRow(page, "hour of the day", "08:00").getByRole("cell")).toHaveText([
    "08:00",
    "0 of 28",
    "12 of 21",
  ]);
  await expect(fillRow(page, "hour of the day", "16:00").getByRole("cell")).toHaveText([
    "16:00",
    "14 of 28",
    "7 of 21",
  ]);

  // Day by day; today is marked.
  const days = fillTable(page, "day").locator("tbody").getByRole("row");
  await expect(days).toHaveCount(7);
  await expect(days.nth(0).getByRole("cell")).toHaveText([
    `${weekDaySaid(today)}Today`,
    "46",
    "16",
    "21",
    "8:00",
    "139",
    "1:12:00",
    "13%",
  ]);
  await expect(days.nth(5).getByRole("cell")).toHaveText([
    weekDaySaid(dayPlus(today, 5)),
    "24",
    "21",
    "30",
    "11:30",
    "54",
    "30:30",
    "36%",
  ]);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-reports-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-reports-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the tables keep the spots, what is free and how full.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(fillRow(page, "break type", "After the news")).toContainText("324");
  await expect(days.nth(0)).toContainText("13%");
  await noOverflow(page);
  await shot(page, "ads-reports-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // The week after is in the address, and the way back to this one shows.
  await page.getByRole("link", { name: "The week after" }).click();
  const next = dayPlus(today, 7);
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/reports?week=${next}`);
  await expect(period(page, `Week of ${dateSaid(next, today)}`)).toBeVisible();
  await expect(page.getByText("Next week", { exact: true })).toBeVisible();
  await expect(fillTable(page, "day").locator("tbody").getByRole("row")).toHaveCount(7);
  await expect(page.getByText("Today", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "This week" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/reports`);
  await expect(period(page, `Week of ${dateSaid(today, today)}`)).toBeVisible();
  // An address that names no real date opens this week.
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/reports?week=soon`);
  await expect(period(page, `Week of ${dateSaid(today, today)}`)).toBeVisible();

  // A day leads to its breaks.
  const wednesday = dayPlus(today, 2);
  await fillTable(page, "day")
    .getByRole("link", { name: weekDaySaid(wednesday) })
    .click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads?day=${wednesday}`);
  await expect(breaksOfDay(page)).toBeVisible();

  // A station whose hours have no break has nothing to fill.
  await page.goto(`/o/${scene.org.slug}/s/polder/ads/reports`);
  await expect(page.getByText("No ad breaks in this week")).toBeVisible();
  await expect(weekFigures(page)).toHaveCount(0);
  await shot(page, "ads-reports-empty-light");
});

test("ads: proof of play for a month: what aired and what was missed, one client's alone, and as a file", async ({
  page,
}) => {
  const today = await boxWasOffTheAir(page);
  const month = today.slice(0, 7);
  const proof = `/o/${scene.org.slug}/s/dune/ads/reports/proof`;
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/reports`);
  await signIn(page, scene.owner, scene.password);
  await whichReport(page, "Proof of play").click();
  await expect(page).toHaveURL(proof);
  await expect(heading(page, "Reports")).toBeVisible();
  await expect(adsPages(page).getByRole("link", { name: "Reports" })).toHaveAttribute("aria-current", "page");
  await expect(whichReport(page, "Proof of play")).toHaveAttribute("aria-checked", "true");
  await expect(period(page, monthSaid(month))).toBeVisible();
  await expect(page.getByText("This month", { exact: true })).toBeVisible();

  // The box played the two spots booked by hand into its hour, was off the air for the hour
  // after it, and has played since: that hour's two spots were missed. How much is planned for
  // the rest of the month depends on the month.
  await expect(proofFigures(page)).toContainText(/Planned\d+for 5 advertisers/);
  await expect(proofFigures(page)).toContainText("Aired250% of what was due");
  await expect(proofFigures(page)).toContainText("Missed2planned, and not on air");
  await expect(proofFigures(page)).toContainText("Not planned0on air without a plan");
  await expect(proofFigures(page)).toContainText(/Still to come\d+the box has not said yet/);
  await expect(
    page.getByText("What went on air is known up to 12:10. A spot planned after that is still to come."),
  ).toBeVisible();
  // Clients by name, the station's own spots last; a missed spot shows at every level.
  await expect(proofLines(page).first()).toContainText("Café Luna");
  await expect(proofLines(page).last()).toContainText("Radio Dune in your pocket");
  await expect(count(proofLine(page, "Café Luna"), "Missed")).toHaveText("1");
  await expect(count(proofLine(page, "Brunch at Luna"), "Missed")).toHaveText("1");
  await expect(count(proofLine(page, "Crumb and Crust"), "Aired")).toHaveText("1");
  await expect(count(proofLine(page, "Crumb and Crust"), "Missed")).toHaveText("0");
  await expect(count(proofLine(page, "Wheelhouse Cycles"), "Aired")).toHaveText("1");
  await expect(count(proofLine(page, "Wheelhouse Cycles"), "Missed")).toHaveText("1");
  await expect(proofLine(page, "Spots of no advertiser")).toHaveCount(1);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.mouse.move(0, 0);
  await shot(page, "ads-proof-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "ads-proof-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the table keeps what was planned, what aired and what was missed.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(count(proofLine(page, "Café Luna"), "Missed")).toBeVisible();
  await noOverflow(page);
  await shot(page, "ads-proof-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // One client's spots alone: in the address, and the figures are theirs.
  const whose = page.getByLabel("Advertiser");
  await expect(whose).toHaveValue("");
  await whose.selectOption({ label: "Wheelhouse Cycles" });
  await expect(page).toHaveURL(/\/ads\/reports\/proof\?advertiser=adv_[0-9a-z]+$/);
  const narrowed = page.url();
  await expect(proofFigures(page)).toContainText(/Planned\d+Wheelhouse Cycles/);
  await expect(proofFigures(page)).toContainText("Aired150% of what was due");
  await expect(proofFigures(page)).toContainText("Missed1planned, and not on air");
  await expect(proofLines(page).locator("td:first-child")).toHaveText([
    "Wheelhouse Cycles",
    "Open day",
    "Bike shop open dayCP2",
    "Outside a campaign",
    "Bike shop open dayCP2",
  ]);
  // The spot booked by hand stands outside any campaign: planned once, and aired.
  await expect(proofLine(page, "Outside a campaign").getByRole("cell")).toHaveText([
    "Outside a campaign",
    "1",
    "1",
    "0",
    "0",
    "0",
  ]);
  await expect(count(proofLine(page, "Open day"), "Missed")).toHaveText("1");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot(page, "ads-proof-one-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // The same as a file for a spreadsheet: the month and the client in its name and its lines.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download as CSV" }).click(),
  ]);
  const lastDay = dayPlus(`${monthPlus(month, 1)}-01`, -1);
  expect(download.suggestedFilename()).toBe(`proof-of-play-${month}-01-${lastDay}.csv`);
  const lines = (await readFile(await download.path(), "utf8")).split("\r\n");
  expect(lines[0]).toContain('"Day","Hour","State","Advertiser","Campaign","Spot","Code","On air at","Seconds on air"');
  expect(lines.filter((line) => line.includes('"missed"'))).toEqual([
    `"${today}",11,"missed","Wheelhouse Cycles","Open day","Bike shop open day","CP2",,`,
  ]);
  const aired = lines.filter((line) => line.includes('"aired"'));
  expect(aired).toHaveLength(1);
  expect(aired[0]).toMatch(
    new RegExp(`^"${today}",10,"aired","Wheelhouse Cycles",,"Bike shop open day","CP2","${today} 10:0\\d:\\d\\d",25$`),
  );
  expect(lines.every((line) => line === "" || line === lines[0] || line.includes('"Wheelhouse Cycles"'))).toBe(true);

  // The month before the story began holds nothing of them, and offers no file. The client stays chosen.
  await page.getByRole("link", { name: "The month before" }).click();
  const before = monthPlus(month, -1);
  await expect(page).toHaveURL(new RegExp(`/ads/reports/proof\\?month=${before}&advertiser=adv_[0-9a-z]+$`));
  await expect(period(page, monthSaid(before))).toBeVisible();
  await expect(page.getByText("Last month", { exact: true })).toBeVisible();
  await expect(
    page.getByText(`Nothing of this advertiser was planned or on air in ${monthSaid(before)}`),
  ).toBeVisible();
  await expect(whose).toHaveValue(/^adv_/);
  await expect(page.getByRole("link", { name: "Download as CSV" })).toHaveCount(0);
  await expect(proofTable(page)).toHaveCount(0);
  await shot(page, "ads-proof-empty-light");
  await page.getByRole("link", { name: "This month" }).click();
  await expect(page).toHaveURL(narrowed);
  await expect(period(page, monthSaid(month))).toBeVisible();

  // A campaign leads to its own page; back on the report, everybody shows again when asked.
  await proofTable(page).getByRole("link", { name: "Open day" }).click();
  await expect(page).toHaveURL(/\/s\/dune\/ads\/campaigns\/cmp_[0-9a-z]+$/);
  await expect(heading(page, "Open day")).toBeVisible();
  await page.goBack();
  await expect(proofLines(page)).toHaveCount(5);
  await whose.selectOption({ label: "All advertisers" });
  await expect(page).toHaveURL(proof);
  await expect(proofLines(page).first()).toContainText("Café Luna");

  // A client leads to their own page, and that page back to the proof of their spots alone.
  await proofTable(page).getByRole("link", { name: "Café Luna" }).click();
  await expect(page).toHaveURL(/\/s\/dune\/ads\/advertisers\/adv_[0-9a-z]+$/);
  await page.getByRole("link", { name: "Proof of play this month" }).click();
  await expect(page).toHaveURL(/\/ads\/reports\/proof\?advertiser=adv_[0-9a-z]+$/);
  await expect(proofFigures(page)).toContainText(/Planned\d+Café Luna/);
  await expect(proofLines(page).locator("td:first-child")).toHaveText(["Café Luna", "Brunch", "Brunch at LunaCP4"]);

  // Somebody the organisation does not know is nobody: the report is everybody's.
  await page.goto(`${proof}?advertiser=adv_00000000000000000000000000&month=never`);
  await expect(period(page, monthSaid(month))).toBeVisible();
  await expect(whose).toHaveValue("");
  await expect(proofFigures(page)).toContainText("Aired250% of what was due");
});

test("ads: who has no part in the ads reads how full the breaks are, and no proof of play", async ({ page }) => {
  const today = await boxWasOffTheAir(page);
  await page.goto(`/o/${scene.org.slug}/s/dune/ads`);
  await signIn(page, scene.viewer, viewerPassword);
  await adsPages(page).getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/reports`);
  // The break fill names no client: it is theirs as it is the owner's. There is no other report to choose.
  await expect(period(page, `Week of ${dateSaid(today, today)}`)).toBeVisible();
  await expect(weekFigures(page)).toContainText("Ad breaks286142 hold a spot");
  await expect(fillTable(page, "break type").locator("tbody").getByRole("row")).toHaveCount(2);
  await expect(fillTable(page, "day").locator("tbody").getByRole("row")).toHaveCount(7);
  await expect(whichReport(page, "Proof of play")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await shot(page, "ads-reports-viewer-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // By its address the proof of play says whose it is, and asks the API nothing.
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/ads/reports/proof?")) asked.push(request.url());
  });
  await page.goto(`/o/${scene.org.slug}/s/dune/ads/reports/proof`);
  await expect(page.getByText("Proof of play is not yours to see")).toBeVisible();
  await expect(proofFigures(page)).toHaveCount(0);
  await expect(page.getByLabel("Advertiser")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download as CSV" })).toHaveCount(0);
  expect(asked).toEqual([]);
  await shot(page, "ads-proof-viewer-light");
  await page.getByRole("link", { name: "Open the break fill" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/ads/reports`);
  await expect(weekFigures(page)).toBeVisible();
});

test("log: after the box was off the air the log says where it has nothing, and the plan of an hour that is over leads to it", async ({
  page,
}) => {
  const played = inBrussels(await programmeIsMade(page));
  await boxWasOffTheAir(page);
  const [first, silent, last] = [played.hour, played.hour + 1, played.hour + 2].map(twoDigits);
  const log = `/o/${scene.org.slug}/s/dune/log`;
  await page.goto(log);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Log")).toBeVisible();
  // The box played again two hours on, with a song of its emergency list.
  await expect(page.getByText("12 plays · 6 songs · 2 spots · 1 bulletin · 1 gap")).toBeVisible();
  await expect(hoursOfDay(page)).toHaveCount(played.hour + 3);
  await expect(hoursOfDay(page).filter({ hasText: "to look at" })).toHaveCount(3);

  // The hour on air: where the gap ended, then what played.
  const nothing = `Nothing is in the log from ${first}:24:40 to ${last}:10:30 (1:45:50).`;
  await expect(logHour(page)).toContainText(`${last}:00–`);
  await expect(logHour(page).getByText("1 thing to look at in this hour")).toBeVisible();
  await expect(logNotes(page)).toHaveText([nothing]);
  await expect(logHour(page)).toContainText(
    "The box reported nothing for that time. What it plays while it cannot reach Tinbox comes in once it can again.",
  );
  await expect(logHour(page).getByRole("row")).toHaveCount(3);
  await expect(logHour(page).getByRole("row").nth(1)).toContainText(`${first}:24:40`);
  await expect(logHour(page).getByRole("row").nth(1)).toContainText(`Nothing in the log until ${last}:10:30 (1:45:50)`);
  await expect(logRow(page, "Ferris Wheel Summer")).toContainText(`${last}:10:30`);
  await expect(logRow(page, "Ferris Wheel Summer")).toContainText("1:30");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot(page, "log-gap-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // The hour the box was silent for is in the list, and holds the gap alone.
  await hoursOfDay(page)
    .filter({ hasText: `${silent}:00` })
    .click();
  await expect(page).toHaveURL(`${log}?hour=${played.hour + 1}`);
  await expect(logHour(page)).toContainText(`${silent}:00–`);
  await expect(logNotes(page)).toHaveText([nothing]);
  await expect(logHour(page).getByRole("row")).toHaveCount(2);
  await expect(logHour(page).getByText("0 plays", { exact: true })).toBeVisible();

  // The plan of the hour that played says it is the plan, and leads to what was played.
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?hour=${played.hour}`);
  await expect(openHour(page)).toContainText("This hour is over. This is how it was planned, not what was played:");
  await openHour(page).getByRole("link", { name: "the log" }).click();
  await expect(page).toHaveURL(`${log}?hour=${played.hour}`);
  await expect(logHour(page)).toContainText(`${first}:00–`);
  // Eleven plays, and the gap after the last of them.
  await expect(logHour(page).getByRole("row")).toHaveCount(13);
  await expect(logRow(page, "Harbour Wall")).toContainText(`${first}:20:26`);
  await expect(logHour(page).getByRole("row").last()).toContainText(`Nothing in the log until ${last}:10:30`);
});

test("log: after the box was off the air the report counts the gap, what did not start and the bulletin that is missing, and each leads to its hour", async ({
  page,
}) => {
  const played = inBrussels(await programmeIsMade(page));
  await boxWasOffTheAir(page);
  const [first, silent, last] = [played.hour, played.hour + 1, played.hour + 2].map(twoDigits);
  const quality = `/o/${scene.org.slug}/s/dune/log/quality`;
  await page.goto(quality);
  // The report names no client: anyone who sees the station reads it.
  await signIn(page, scene.viewer, viewerPassword);
  await expect(heading(page, "On-air quality")).toBeVisible();

  // The log now reaches over two whole hours, so their plan is held against it. How many
  // bulletins the silent hour had planned goes by the tests that ran before: the news, and the
  // weather once the station has that feed.
  await expect(page.getByText(/^[56] things to look at in these days$/)).toBeVisible();
  const verdict = page.getByText(/^1 gap in the log \(1:45:50 without a play\), /);
  await expect(verdict).toContainText(/[12] bulletins? missing and 3 timed starts that did not come\.$/);
  const reach = page.getByText(/^The box's log has these days from /);
  await expect(reach).toContainText(`${first}:00:00 to`);
  await expect(reach).toContainText(`${last}:12:00: 2 h 12 min.`);
  const inFigures = qualityFigures(page);
  await expect(inFigures.getByText("2 h 12 min", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("1:45:50 without a play", { exact: true })).toBeVisible();
  await expect(inFigures.getByText("never on air", { exact: true })).toBeVisible();
  await expect(inFigures.getByText(/^[12] missing$/)).toBeVisible();
  await expect(inFigures.getByText("3 did not come", { exact: true })).toBeVisible();

  // The day it happened on says so.
  const today = qualityDays(page).last();
  await expect(today).toContainText("Today");
  await expect(today).toContainText("2 h 12 min");
  await expect(today).toContainText("1 gap · 1:45:50");
  await expect(today).toContainText(/[12] missing/);
  await expect(today).toContainText("3 did not come");
  await expect(today).toContainText("To look at");
  await expect(qualityDays(page).filter({ hasText: "Not in the log" })).toHaveCount(6);

  // Everything that happened, the newest first: the ident and the time signal that did not
  // start, the news that is missing, and the gap itself.
  const notStarted = happened(page).filter({ hasText: "Did not start" });
  await expect(notStarted).toHaveCount(3);
  await expect(happened(page).first()).toContainText(`${silent}:30:00`);
  await expect(happened(page).first()).toContainText(
    "Station ident did not start, and nothing took its time (a fixed start)",
  );
  await expect(notStarted.nth(1)).toContainText(`${silent}:00:00`);
  await expect(notStarted.nth(1)).toContainText("Time signal did not start, and nothing took its time (a fixed start)");
  await expect(notStarted.nth(2)).toContainText(`${first}:30:00`);
  const news = happened(page).filter({
    hasText: "News was planned, and neither it nor anything in its place is in the log",
  });
  await expect(news).toHaveCount(1);
  await expect(news).toContainText("Missing");
  await expect(news).toContainText(`${silent}:00:05`);
  const gap = happened(page).last();
  await expect(gap).toContainText("Gap");
  await expect(gap).toContainText(`${first}:24:40`);
  await expect(gap).toContainText(`Nothing in the log until ${last}:10:30 (1:45:50)`);
  await page.setViewportSize({ width: 1440, height: 1250 });
  await shot(page, "log-quality-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "log-quality-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the day table keeps the gaps and how the day went, and nothing is wider than the phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(gap).toContainText(`Nothing in the log until ${last}:10:30 (1:45:50)`);
  await noOverflow(page);
  await shot(page, "log-quality-phone-light");
  await page.setViewportSize({ width: 1440, height: 900 });

  // What happened leads to its hour of the log.
  await gap.getByRole("link").click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/log?hour=${played.hour}`);
  await expect(logHour(page)).toContainText(`${first}:00–`);
  await expect(logHour(page).getByRole("row").last()).toContainText(`Nothing in the log until ${last}:10:30`);
  await page.goBack();
  await happened(page).first().getByRole("link").click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/log?hour=${played.hour + 1}`);
  await expect(logHour(page)).toContainText(`${silent}:00–`);
});

test("nothing became a 500", async ({ request }) => {
  const reply = await request.get("/__test/errors");
  expect(await reply.json()).toEqual({ errors: 0 });
});
