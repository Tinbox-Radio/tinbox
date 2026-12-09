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
const Token = z.object({ token: z.string() });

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
  /** What the box has reported so far: its outbox, and the number of its last entry. */
  outbox: { id: string; seq: number };
}

/** What stands around the box of the first station, once `addStudio` has put it there. */
export interface Studio {
  streamId: string;
  deviceId: string;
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
  return {
    orgId: org.orgId,
    orgSlug: slug,
    owner: org.owner,
    viewer,
    stations,
    boxId: box.id,
    boxKey,
    outbox: { id: "7a1c93e05b2d4f68", seq: 0 },
  };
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

/** The box signs in, and gets the token its other requests carry. */
async function boxSignsIn(app: TestApp, scene: Scene): Promise<string> {
  const asked = await app.box("POST", "/challenge", { body: { boxId: scene.boxId } });
  const { nonce } = Challenge.parse(await asked.json());
  const reply = await app.box("POST", "/token", {
    body: { boxId: scene.boxId, nonce, signature: scene.boxKey.sign(scene.boxId, nonce), agentVersion: AGENT },
  });
  if (reply.status !== 200) throw new Error(`the box signing in answered ${reply.status}`);
  return Token.parse(await reply.json()).token;
}

/** The box signs in: the cloud has heard from it at this moment. */
export async function boxIsHeard(app: TestApp, scene: Scene): Promise<void> {
  await boxSignsIn(app, scene);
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

const firstStation = (scene: Scene): string => {
  const [first] = scene.stations;
  if (first === undefined) throw new Error("the scene has no station");
  return `/api/orgs/${scene.orgId}/stations/${first.id}`;
};

/**
 * A public stream to listen to and a UPS for the box to read, added at the first station the way
 * its admin adds them. Nothing has been heard of either yet.
 */
export async function addStudio(app: TestApp, scene: Scene): Promise<Studio> {
  const asOwner = { cookie: scene.owner.cookie };
  const stream = await app.call("POST", `${firstStation(scene)}/streams`, {
    ...asOwner,
    body: { name: "Radio Dune 128", url: "https://stream.radiodune.test/live.mp3" },
  });
  if (stream.status !== 201) throw new Error(`adding a stream answered ${stream.status}`);
  const device = await app.call("POST", `${firstStation(scene)}/devices`, {
    ...asOwner,
    // A made-up community: no real device is ever asked.
    body: { name: "UPS in the rack", driver: "ups-rfc1628", host: "192.168.1.104", community: "made-up-for-tests" },
  });
  if (device.status !== 201) throw new Error(`adding a device answered ${device.status}`);
  return { streamId: Made.parse(stream.body).id, deviceId: Made.parse(device.body).id };
}

const GB = 1e9;
const DAY_S = 24 * 60 * 60;

/** What a box in good shape measures about itself. */
const BOX_NUMBERS: Readonly<Record<string, number>> = {
  disk_free_bytes: 182.4 * GB,
  disk_total_bytes: 256 * GB,
  memory_available_bytes: 5.2 * GB,
  memory_total_bytes: 8 * GB,
  temperature_c: 47.5,
  load_1m: 0.42,
  uptime_s: 20 * DAY_S + 0.5,
};

/** What a UPS says on mains power, and when the power is out (the standard UPS-MIB's numbers). */
const UPS_NUMBERS: Readonly<Record<"mains" | "battery", Readonly<Record<string, number>>>> = {
  mains: {
    answers: 1,
    output_source: 3,
    battery_status: 2,
    on_battery_s: 0,
    battery_remaining_min: 48,
    battery_charge_pct: 100,
    battery_temperature_c: 27,
    output_load_pct: 34,
    alarms: 0,
  },
  battery: {
    answers: 1,
    output_source: 5,
    battery_status: 2,
    on_battery_s: 95,
    battery_remaining_min: 44,
    battery_charge_pct: 96,
    battery_temperature_c: 28,
    output_load_pct: 36,
    alarms: 1,
  },
};

/** The box's clock runs this far ahead of Tinbox's: within what a box may be off. */
const BOX_CLOCK_AHEAD_MS = 300;

/**
 * The box reports, as its agent does every few minutes: its own numbers and what it just read
 * from the UPS. The cloud has also heard from it at this moment.
 */
export async function boxTells(
  app: TestApp,
  scene: Scene,
  studio: Studio,
  power: "mains" | "battery" = "mains",
): Promise<void> {
  const token = await boxSignsIn(app, scene);
  const at = app.now().toISOString();
  const entries = [
    ...Object.entries(BOX_NUMBERS).map(([metric, value]) => ({ source: "box", metric, value })),
    ...Object.entries(UPS_NUMBERS[power]).map(([metric, value]) => ({ source: studio.deviceId, metric, value })),
  ].map((reading) => {
    scene.outbox.seq += 1;
    return { kind: "reading", seq: scene.outbox.seq, at, ...reading };
  });
  const reply = await app.box("POST", "/outbox", {
    token,
    body: {
      boxId: scene.boxId,
      outboxId: scene.outbox.id,
      sentAt: new Date(app.now().getTime() + BOX_CLOCK_AHEAD_MS).toISOString(),
      entries,
    },
  });
  if (reply.status !== 200) throw new Error(`the box reporting answered ${reply.status}`);
}

/** Tinbox listens to the stream now and hears sound. Not twice within ten seconds of the app's clock. */
export async function streamIsHeard(app: TestApp, scene: Scene, studio: Studio): Promise<void> {
  // The pretend analyser takes anything that does not start with "silence" for sound.
  app.streams.sounds.splice(0, Number.POSITIVE_INFINITY, { sound: new TextEncoder().encode("audio: the stream") });
  const reply = await app.call("POST", `${firstStation(scene)}/streams/${studio.streamId}/check`, {
    cookie: scene.owner.cookie,
  });
  if (reply.status !== 200) throw new Error(`listening to the stream answered ${reply.status}`);
}

/**
 * Time passes at a studio where all is well: the box keeps reporting (on mains power) and the
 * watch keeps looking, in steps short enough that the box never counts as silent.
 */
export async function studioRunsFor(app: TestApp, scene: Scene, studio: Studio, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= SETTLE_STEP_MS) {
    app.advance(Math.min(left, SETTLE_STEP_MS));
    await boxTells(app, scene, studio);
    await look(app);
  }
}
