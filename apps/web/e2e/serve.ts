/**
 * The browser tests' server: the built web app and the real API behind one address, on a test
 * database, with a small organisation to look at (`src/testing/scene.ts`). Mail is kept in
 * memory, and the API's clock stands still until a test moves it.
 *
 * `/__test/...` lets a test do what a person cannot: read a mail, let time pass. Those paths
 * exist in this file only; nothing that is deployed has them.
 */
import { createTestApp, TEST_PASSWORD } from "@tinbox/api/testing";
import { join, normalize, sep } from "node:path";
import {
  addStudio,
  boxComesBack,
  boxFallsSilent,
  boxTells,
  look,
  mailGoesOut,
  makeScene,
  streamIsHeard,
  studioRunsFor,
  type Studio,
} from "../src/testing/scene.ts";

const port = Number(process.env["TINBOX_E2E_PORT"] ?? "4173");
const origin = `http://127.0.0.1:${port}`;
const dist = join(import.meta.dir, "..", "dist");
const index = Bun.file(join(dist, "index.html"));
if (!(await index.exists())) {
  throw new Error("The web app is not built: run `bun run --filter @tinbox/web build` first.");
}

const app = await createTestApp({ publicUrl: origin });
const scene = await makeScene(app);
await look(app);
/** The stream and the UPS of the first station, once a test has asked for them. */
let studio: Studio | null = null;

/** Longer than a reading must stay right before its alert is over (five minutes after the first good look). */
const SETTLED_AFTER_MS = 7 * 60 * 1000;

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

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
    return json({ ok: true });
  }
  if (what === "POST /__test/back") {
    await boxComesBack(app, scene);
    await mailGoesOut(app);
    return json({ ok: true });
  }
  if (what === "POST /__test/studio") {
    // The first station gets a stream and a UPS; the box reports all is well and the stream is heard.
    studio ??= await addStudio(app, scene);
    await boxTells(app, scene, studio);
    await streamIsHeard(app, scene, studio);
    await look(app);
    return json({ ok: true });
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
    return json({ ok: true });
  }
  if (what === "POST /__test/invite") {
    // What an owner does on the screen for members, which is still to be built.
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

/** A file of the built app, or the app's one page for every address that is a screen. */
async function page(pathname: string): Promise<Response> {
  // Built files carry a dot in their name; an address without one is a screen of the app.
  if (!/\.[a-z0-9]+$/i.test(pathname)) {
    return new Response(index, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const wanted = normalize(join(dist, decodeURIComponent(pathname)));
  const file = wanted.startsWith(dist + sep) ? Bun.file(wanted) : null;
  if (file === null || !(await file.exists())) return new Response("Not found", { status: 404 });
  return new Response(file);
}

const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return app.app.fetch(request);
    if (url.pathname.startsWith("/__test/")) return control(request, url);
    return page(url.pathname);
  },
});
process.stdout.write(`the web app and its API are at ${origin}\n`);

const shutDown = async (): Promise<void> => {
  await server.stop(true);
  await app.dispose();
};
process.once("SIGTERM", () => void shutDown());
process.once("SIGINT", () => void shutDown());
