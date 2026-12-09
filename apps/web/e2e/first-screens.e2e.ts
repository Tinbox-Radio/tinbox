/**
 * The first screens in a real browser, against the real API: signing in and out, an invitation,
 * a forgotten password, the stations overview, a station's alerts, the station switcher and the
 * look. One organisation is shared by all tests (`serve.ts`), so they run in this order.
 *
 * Every screen is also kept as a picture, in light and in dark, under `e2e/shots/`.
 */
import { expect, test, type Page } from "@playwright/test";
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

test.beforeEach(({ page }) => {
  broken = [];
  page.on("pageerror", (error) => broken.push(error.message));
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

/** What is wrong at the station now, one item each. */
const openAlerts = (page: Page) => page.getByRole("list", { name: "Open alerts" }).getByRole("listitem");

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

  expect((await page.request.post("/__test/silent")).ok()).toBe(true);
  // No reload: the screen asks again by itself every ten seconds.
  await expect(dune.getByText("Error", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(dune).toContainText('Tinbox does not hear from the box on air "Studio rack"');
  await expect(page.getByRole("row", { name: /Radio Polder/ }).getByText("OK", { exact: true })).toBeVisible();
  await shot(page, "stations-error-light");

  await dune.getByRole("link", { name: "Radio Dune" }).click();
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

  // A station's bare address opens its first screen.
  await page.goto(`/o/${scene.org.slug}/s/dune`);
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts`);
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

test("the screens fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/o/${scene.org.slug}/s/dune/alerts`);
  await signIn(page, scene.owner, scene.password);
  await expect(heading(page, "Alerts")).toBeVisible();
  await expect(openAlerts(page)).toHaveCount(1);
  // Nothing sticks out at the side.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "alerts-phone-light");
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

  await page.getByRole("radio", { name: "History" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts/history`);
  await expect(page.getByText("Nothing has been wrong here yet")).toBeVisible();
  await page.getByRole("radio", { name: "Open" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts`);

  expect((await page.request.post("/__test/back")).ok()).toBe(true);
  // No reload here either.
  await expect(page.getByText("Nothing is wrong at Radio Dune.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("No open alerts")).toBeVisible();

  await page.getByRole("radio", { name: "History" }).click();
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

test("nothing became a 500", async ({ request }) => {
  const reply = await request.get("/__test/errors");
  expect(await reply.json()).toEqual({ errors: 0 });
});
