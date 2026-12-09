/**
 * Test support: a small organisation to look at, made the way real ones are, through the API.
 * Used by this app's tests and by the browser tests' server (`e2e/serve.ts`). All names are made up.
 */
import { newBoxKey, type Person, type TestApp } from "@tinbox/api/testing";
import { sendDueNotices, watchOnce } from "@tinbox/api/watch";
import { z } from "zod";

const Made = z.object({ id: z.string() });
const MadeBox = z.object({ box: Made, code: z.string() });
const Challenge = z.object({ nonce: z.string() });

type BoxKey = ReturnType<typeof newBoxKey>;

export interface Scene {
  orgId: string;
  orgSlug: string;
  owner: Person;
  /** Sees only the first station, and may change nothing there. */
  viewer: Person;
  /** The first station has a box on air; the second has nothing yet. */
  stations: { id: string; slug: string; name: string; timezone: string }[];
  boxId: string;
  /** The box's own key, to sign in as the box. */
  boxKey: BoxKey;
}

/** Longer than a box may stay unheard before it counts as silent (two minutes). */
export const SILENT_AFTER_MS = 2 * 60 * 1000 + 1000;
/** Longer than a box must be heard again before its alert is over (three minutes), in two steps. */
const SETTLE_STEP_MS = 91 * 1000;
const AGENT = "2027.1.0";

export async function makeScene(app: TestApp, slug = "horizon"): Promise<Scene> {
  const org = await app.newOrg(slug);
  const asOwner = { cookie: org.owner.cookie };
  const stations: Scene["stations"] = [];
  for (const wanted of [
    { name: "Radio Dune", slug: "dune", timezone: "Europe/Brussels" },
    { name: "Radio Polder", slug: "polder", timezone: "Europe/Lisbon" },
  ]) {
    const reply = await app.call("POST", `/api/orgs/${org.orgId}/stations`, { ...asOwner, body: wanted });
    if (reply.status !== 201) throw new Error(`making the station ${wanted.slug} answered ${reply.status}`);
    stations.push({ id: Made.parse(reply.body).id, ...wanted });
  }
  const [first] = stations;
  if (first === undefined) throw new Error("no station was made");

  const made = await app.call("POST", `/api/orgs/${org.orgId}/stations/${first.id}/boxes`, {
    ...asOwner,
    body: { name: "Studio rack" },
  });
  if (made.status !== 201) throw new Error(`making a box answered ${made.status}`);
  const { box, code } = MadeBox.parse(made.body);
  const boxKey = newBoxKey();
  const enrolled = await app.box("POST", "/enrol", {
    body: { code, publicKey: boxKey.publicKey, agentVersion: AGENT },
  });
  if (enrolled.status !== 200) throw new Error(`enrolling the box answered ${enrolled.status}`);

  const viewer = await app.newMember(org, `viewer@${slug}.test`, [{ stationId: first.id, role: "viewer" }]);
  return { orgId: org.orgId, orgSlug: slug, owner: org.owner, viewer, stations, boxId: box.id, boxKey };
}

/** The watch looks at every station once, as it does every few seconds where Tinbox runs. */
export async function look(app: TestApp): Promise<void> {
  await watchOnce(app.watch, { feeds: "never" });
}

/** Time passes without a word from the box, and the watch notices: the first station has an error. */
export async function boxFallsSilent(app: TestApp): Promise<void> {
  app.advance(SILENT_AFTER_MS);
  await look(app);
}

/** The box signs in: the cloud has heard from it at this moment. */
export async function boxIsHeard(app: TestApp, scene: Scene): Promise<void> {
  const asked = await app.box("POST", "/challenge", { body: { boxId: scene.boxId } });
  const { nonce } = Challenge.parse(await asked.json());
  const reply = await app.box("POST", "/token", {
    body: { boxId: scene.boxId, nonce, signature: scene.boxKey.sign(scene.boxId, nonce), agentVersion: AGENT },
  });
  if (reply.status !== 200) throw new Error(`the box signing in answered ${reply.status}`);
}

/** The box is heard again and stays so until the watch calls its alert over. */
export async function boxComesBack(app: TestApp, scene: Scene): Promise<void> {
  await boxIsHeard(app, scene);
  await look(app);
  for (let step = 0; step < 2; step += 1) {
    app.advance(SETTLE_STEP_MS);
    await boxIsHeard(app, scene);
    await look(app);
  }
}

/** The mails the watch wrote go out (into the test app's memory). */
export async function mailGoesOut(app: TestApp): Promise<void> {
  await sendDueNotices(app.watch);
}
