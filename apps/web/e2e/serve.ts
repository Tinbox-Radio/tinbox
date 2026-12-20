/**
 * The browser tests' server: the real API, which hands out the built web app at its own address
 * as it does when deployed, on a test database, with a small organisation to look at (`src/testing/scene.ts`). Mail is kept in
 * memory, and the API's clock stands still until a test moves it.
 *
 * `/__test/...` lets a test do what a person cannot: read a mail, read the API's clock, let time
 * pass, have a box play an hour, have a machine enrol with a code, say what the streams sound
 * like and what a feed's source has, give the station break types more and the library a day
 * part and an attribute, have the watch look at the bulletins, and have the box play again
 * after an hour off the air, and have the box send what it plays to who listens. Those paths exist in
 * this file only; nothing that is deployed has them.
 */
import { createTestApp, TEST_PASSWORD } from "@tinbox/api/testing";
import { join } from "node:path";
import {
  addAds,
  addBreakSetup,
  addBulletins,
  addLibraryChoices,
  addProgramme,
  addStudio,
  boxComesBack,
  boxGoesLive,
  boxPlaysAfterAnOutage,
  boxFallsSilent,
  boxPlaysTo,
  boxGetsItsAudio,
  boxTells,
  look,
  lookAtFeeds,
  machineEnrols,
  mailGoesOut,
  makeScene,
  sourceGives,
  streamIsHeard,
  streamsSound,
  studioRunsFor,
  untilMinute,
  type Ads,
  type Feeds,
  type Programme,
  type Studio,
} from "../src/testing/scene.ts";

const port = Number(process.env["TINBOX_E2E_PORT"] ?? "4173");
const origin = `http://127.0.0.1:${port}`;
// The API hands the built app out itself, as it does wherever Tinbox is deployed: the browser
// tests then also see what a browser is allowed to load on a page (the API's headers). It
// refuses to start when the app is not built.
// Uploads go to a stand-in bucket, as they go to Cloud Storage where Tinbox is deployed: the
// browser then sends there itself, past the API, and what the page may reach is tried too.
const app = await createTestApp({
  publicUrl: origin,
  webDist: join(import.meta.dir, "..", "dist"),
  directUploads: true,
});
const scene = await makeScene(app);
await look(app);
/** The stream and the UPS of the first station, once a test has asked for them. */
let studio: Studio | null = null;

/** The hour the first station's box plays, once a test has asked for it. */
let programme: Programme | null = null;

/** The clients and campaigns of the first station, once a test has asked for them. */
let ads: Ads | null = null;

/** Whether the first station has its two break types more, which a test asks for. */
let setUp = false;
let choices = false;

/** The weather feed of the first station, once a test has asked for it. */
let feeds: Feeds | null = null;

/** What stops the first station's box sending its sound to listeners, once a test has asked for it. */
let live: (() => void) | null = null;
/** The tone the box sends as what it plays: a test file of the box's own. */
const TONE = join(import.meta.dir, "..", "..", "..", "box", "crates", "audio", "tests", "fixtures", "tone.mp3");

/** Whether the first station's box has been off the air for an hour, which a test asks for. */
let wasOff = false;

/** Longer than a reading must stay right before its alert is over (five minutes after the first good look). */
const SETTLED_AFTER_MS = 7 * 60 * 1000;

const json = (body: unknown, status = 200): Response => Response.json(body, { status });
/** What every path that may have moved the API's clock answers, so the test can put the browser's clock there. */
const told = (): Response => json({ now: app.now().toISOString() });

async function control(request: Request, url: URL): Promise<Response> {
  const what = `${request.method} ${url.pathname}`;
  if (what === "GET /__test/scene") {
    return json({
      org: { slug: scene.orgSlug, name: "Radio horizon" },
      password: TEST_PASSWORD,
      owner: scene.owner.email,
      viewer: scene.viewer.email,
      stations: scene.stations.map(({ slug, name }) => ({ slug, name })),
    });
  }
  if (what === "POST /__test/silent") {
    await boxFallsSilent(app);
    await mailGoesOut(app);
    return told();
  }
  if (what === "POST /__test/back") {
    await boxComesBack(app, scene);
    await mailGoesOut(app);
    return told();
  }
  if (what === "POST /__test/studio") {
    // The first station gets a stream and a UPS; the box reports all is well and the stream is heard.
    studio ??= await addStudio(app, scene);
    await boxTells(app, scene, studio);
    await streamIsHeard(app, scene, studio);
    await look(app);
    return told();
  }
  if (what === "POST /__test/power") {
    if (studio === null) return json({ error: "ask for the studio first" }, 400);
    if (url.searchParams.get("is") === "out") {
      await boxTells(app, scene, studio, "battery");
      await look(app);
    } else {
      // Back, and it stays so until the alerts are over; by then the stream is due another listen.
      await studioRunsFor(app, scene, studio, SETTLED_AFTER_MS);
      await streamIsHeard(app, scene, studio);
    }
    await mailGoesOut(app);
    return told();
  }
  if (what === "GET /__test/now") return told();
  if (what === "POST /__test/advance") {
    // Time passes on the API's clock, a minute at most: the website's clips (apps/www/media)
    // keep it in step with the browser's while they film a screen that counts down.
    const ms = Number(url.searchParams.get("ms"));
    if (!Number.isInteger(ms) || ms < 0 || ms > 60_000) return json({ error: "ms: 0 to 60000" }, 400);
    app.advance(ms);
    return told();
  }
  if (what === "POST /__test/programme") {
    // The first station gets a library and a schedule for today and tomorrow, and the hour that
    // starts next is arranged by hand. Nothing plays yet, and the clock stays where it is.
    programme ??= await addProgramme(app, scene);
    return json({ now: app.now().toISOString(), hour: new Date(programme.hourStartsAt).toISOString() });
  }
  if (what === "POST /__test/on-air") {
    // The first station gets a library and a schedule, and its box plays the hour that starts
    // next up to `at` seconds into it. The clock goes there with it, and never back.
    const at = Number(url.searchParams.get("at"));
    if (!Number.isInteger(at) || at < 0 || at >= 30 * 60)
      return json({ error: "at: seconds before the half hour" }, 400);
    programme ??= await addProgramme(app, scene);
    await boxPlaysTo(app, scene, programme, at * 1000);
    return told();
  }
  if (what === "POST /__test/ads") {
    // The first station gets clients, campaigns and a second break in its clock. The tests that
    // ask for it come last: every screen of the station's hours shows spots from here on.
    programme ??= await addProgramme(app, scene);
    ads ??= await addAds(app, scene, programme);
    return json({ now: app.now().toISOString(), day: ads.day });
  }
  if (what === "POST /__test/library") {
    // The library gets a day part and an attribute for a form to choose from, after `programme`.
    // No item has either, so nothing that is planned changes.
    programme ??= await addProgramme(app, scene);
    if (!choices) await addLibraryChoices(app, scene);
    choices = true;
    return told();
  }
  if (what === "POST /__test/setup") {
    // The first station gets a break type another planner fills and one that is put away, after
    // `ads`. Neither is in a clock: no hour changes.
    programme ??= await addProgramme(app, scene);
    ads ??= await addAds(app, scene, programme);
    if (!setUp) await addBreakSetup(app, scene);
    setUp = true;
    return told();
  }
  if (what === "POST /__test/reports") {
    // The first station's box was off the air for the hour after the one it played, and plays
    // again: the spots of that hour were missed. After `ads`. The clock goes two hours on, so
    // the tests that ask for it come last of all.
    programme ??= await addProgramme(app, scene);
    ads ??= await addAds(app, scene, programme);
    if (!wasOff) await boxPlaysAfterAnOutage(app, scene, programme);
    wasOff = true;
    return told();
  }
  if (what === "POST /__test/live") {
    // The first station's box sends what it plays (a tone) whenever somebody listens, as a
    // real box's agent does, from now on.
    live ??= await boxGoesLive(app, scene, await Bun.file(TONE).bytes());
    return told();
  }
  if (what === "POST /__test/getting") {
    // The first station's box says how many of the files it plays it is still to fetch.
    await boxGetsItsAudio(app, scene, Number(url.searchParams.get("missing") ?? "0"));
    return told();
  }
  if (what === "POST /__test/quiet") {
    // A minute and a second pass without a word from the box: it is no longer heard.
    app.advance(61 * 1000);
    return told();
  }
  if (what === "POST /__test/enrol") {
    // A machine at a station is given the code a person read off the settings.
    return json({ enrolled: await machineEnrols(app, url.searchParams.get("code") ?? "") });
  }
  if (what === "POST /__test/stream") {
    // What every stream sounds like to who listens from here on. Eleven seconds pass first: a
    // stream is not listened to twice within ten.
    const is = url.searchParams.get("is");
    if (is !== "sound" && is !== "silent" && is !== "down") return json({ error: "is: sound, silent or down" }, 400);
    app.advance(11 * 1000);
    streamsSound(app, is);
    return told();
  }
  if (what === "POST /__test/bulletins") {
    // The first station gets a weather feed that Tinbox reads itself, with a place in the day's
    // clock; the hours to come are planned anew. Then it is five to the hour: the weather of the
    // next hour had to be in a quarter of an hour ago, and the watch has seen it. The tests that
    // ask for it come late: only `reports` comes after them.
    programme ??= await addProgramme(app, scene);
    feeds ??= await addBulletins(app, scene, programme);
    app.advance(untilMinute(app.now().getTime(), 55));
    await lookAtFeeds(app);
    return told();
  }
  if (what === "POST /__test/source") {
    // What every feed's source has for who reads it from here on. Eleven seconds pass first: a
    // source is not read twice within ten.
    const gives = url.searchParams.get("gives");
    if (gives !== "new" && gives !== "same" && gives !== "down" && gives !== "page") {
      return json({ error: "gives: new, same, down or page" }, 400);
    }
    app.advance(11 * 1000);
    sourceGives(app, gives);
    return told();
  }
  if (what === "POST /__test/watch") {
    // The watch looks at every station's bulletins again, as it does every minute where Tinbox runs.
    await lookAtFeeds(app);
    return told();
  }
  if (what === "POST /__test/invite") {
    // What an owner does on the People page of the settings, for the test of the invitation
    // itself, which comes long before that page's own.
    const email = url.searchParams.get("email") ?? "";
    const invited = await app.call("POST", `/api/orgs/${scene.orgId}/invitations`, {
      cookie: scene.owner.cookie,
      body: { email, role: "member", stationRoles: [] },
    });
    return json({ ok: invited.status === 201 }, invited.status === 201 ? 200 : 400);
  }
  if (what === "GET /__test/mail") {
    const to = url.searchParams.get("to");
    const mail = app.mails.findLast((sent) => sent.to === to);
    return mail ? json({ subject: mail.subject, text: mail.text }) : json({ error: "no mail" }, 404);
  }
  if (what === "GET /__test/errors") return json({ errors: app.errors.length });
  return json({ error: "no such test path" }, 404);
}

const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/__test/")) return control(request, url);
    return app.app.fetch(request);
  },
});
process.stdout.write(`the web app and its API are at ${origin}\n`);

const shutDown = async (): Promise<void> => {
  live?.();
  await server.stop(true);
  await app.dispose();
};
process.once("SIGTERM", () => void shutDown());
process.once("SIGINT", () => void shutDown());
