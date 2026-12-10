/**
 * The first screens in a real browser, against the real API: signing in and out, an invitation,
 * a forgotten password, the stations overview, a station's alerts and devices, its schedule,
 * the library, what it has on air, the station switcher and the look. One organisation is shared by all tests (`serve.ts`),
 * so they run in this order.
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

test.beforeEach(async ({ page }) => {
  broken = [];
  page.on("pageerror", (error) => broken.push(error.message));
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

  await whichAlerts(page).getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts/history`);
  await expect(page.getByText("Nothing has been wrong here yet")).toBeVisible();
  await whichAlerts(page).getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(`/o/${scene.org.slug}/s/dune/alerts`);

  await happens(page, "back");
  // No reload here either.
  await expect(page.getByText("Nothing is wrong at Radio Dune.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("No open alerts")).toBeVisible();

  await whichAlerts(page).getByRole("link", { name: "History" }).click();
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
  const told = ["182 GB free of 256 GB", "5.2 GB free of 8.0 GB", "48 °C", "0.42", "0.3 s ahead", "2027.1.0"];
  await Promise.all(told.map((words) => expect(box.getByText(words, { exact: true })).toBeVisible()));
  await expect(box.getByText(/^Its own numbers as of \d\d:\d\d$/)).toBeVisible();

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
  await page.setViewportSize({ width: 1440, height: 1240 });
  await shot(page, "schedule-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "schedule-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // On a phone the hours are a short list that scrolls, with the open hour in sight.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(planRow(page, "Harbour Wall")).toBeVisible();
  await expect(hoursOfDay(page).filter({ hasText: `${next.hh}:00` })).toBeInViewport();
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
  await expect(hour).toContainText("What is locked or was placed by hand stays.");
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

test("schedule: a viewer reads the plan and changes nothing", async ({ page }) => {
  const arranged = await programmeIsMade(page);
  const next = inBrussels(arranged);
  await page.goto(`/o/${scene.org.slug}/s/dune/schedule?day=${next.day}&hour=${next.hour}`);
  await signIn(page, scene.viewer, viewerPassword);
  await expect(planRow(page, "Harbour Wall")).toBeVisible();
  await expect(page.getByRole("button", { name: "Regenerate hour" })).toHaveCount(0);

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
  await shot(page, "library-item-light");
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
  await expect(clocks.nth(2)).toContainText("Put away");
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
  await expect(old).toContainText("This clock is put away.");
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

test("nothing became a 500", async ({ request }) => {
  const reply = await request.get("/__test/errors");
  expect(await reply.json()).toEqual({ errors: 0 });
});
