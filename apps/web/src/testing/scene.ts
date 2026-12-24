/**
 * Test support: a small organisation to look at, made the way real ones are, through the API.
 * Used by this app's tests and by the browser tests' server (`e2e/serve.ts`). All names are made up.
 */
import { giveAudio, newBoxKey, type Person, type TestApp } from "@tinbox/api/testing";
import { sendDueNotices, watchOnce } from "@tinbox/api/watch";
import { addDays, hoursOfDay, wallTime, weekdayOf } from "@tinbox/scheduler";
import { z } from "zod";

const Made = z.object({ id: z.string() });
const MadeBox = z.object({ box: Made, code: z.string() });
const Challenge = z.object({ nonce: z.string() });
const Token = z.object({ token: z.string() });
const LiveAsk = z.object({ send: z.boolean() });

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

/**
 * A machine enrols with a code, as `tinbox-agent enrol` does with what a person types into it.
 * True when the code worked: it then is the box the code was made for.
 */
export async function machineEnrols(app: TestApp, code: string): Promise<boolean> {
  const reply = await app.box("POST", "/enrol", {
    body: { code, publicKey: newBoxKey().publicKey, agentVersion: AGENT },
  });
  return reply.status === 200;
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

/** The scene's story starts on a Monday, at this hour on the first station's wall clock. */
const STORY_STARTS_AT = 9;
const MONDAY = 1;
const FIRST_ZONE = "Europe/Brussels";

/**
 * How long it is until the next Monday, nine in the morning, on this clock; nothing on a Monday
 * at nine sharp.
 *
 * The scene's story starts there, whenever the tests run. Nine, because the story moves the
 * API's clock on by an hour or two, and one that crosses a midnight changes what a screen calls
 * today halfway: a time of two minutes ago is then written with its date. That broke the browser
 * tests when they ran at 23:58 at the station. A Monday, because a station's week names a day
 * for every weekday: the same hours get the same clocks, and the pictures the same dates' names,
 * on whatever day the tests run.
 */
export function untilTheStory(nowMs: number, timeZone: string): number {
  const today = wallTime(nowMs, timeZone).day;
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = addDays(today, ahead);
    if (weekdayOf(day) !== MONDAY) continue;
    const morning = hoursOfDay(day, timeZone).find((hour) => hour.hour === STORY_STARTS_AT);
    if (morning !== undefined && morning.startsAt >= nowMs) return morning.startsAt - nowMs;
  }
  return 0;
}

/**
 * The organisation every test looks at. Making it moves the API's clock to a Monday morning at
 * the first station (`untilTheStory`), so make it before anything that reads the clock.
 */
export async function makeScene(app: TestApp, slug = "horizon"): Promise<Scene> {
  app.advance(untilTheStory(app.now().getTime(), FIRST_ZONE));
  const org = await app.newOrg(slug);
  const asOwner = { cookie: org.owner.cookie };
  const stations: Scene["stations"] = [];
  for (const wanted of [
    { name: "Radio Dune", slug: "dune", timezone: FIRST_ZONE },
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

/** The watch looks at every station's bulletins too, as it does every minute where Tinbox runs. */
export async function lookAtFeeds(app: TestApp): Promise<void> {
  await watchOnce(app.watch, { feeds: "always" });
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
  usb_sound_cards: 1,
  audio_files_wanted: 840,
  audio_files_missing: 0,
  audio_days_fit: 7,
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

/**
 * The box says how far it is in fetching the audio it plays, as a box's agent does while it
 * fetches: `missing` of the 840 files are still to come (0: all are here).
 */
export async function boxGetsItsAudio(app: TestApp, scene: Scene, missing: number): Promise<void> {
  const token = await boxSignsIn(app, scene);
  const at = app.now().toISOString();
  const entries = [
    { metric: "audio_files_wanted", value: BOX_NUMBERS["audio_files_wanted"] ?? 0 },
    { metric: "audio_files_missing", value: missing },
  ].map((reading) => {
    scene.outbox.seq += 1;
    return { kind: "reading", seq: scene.outbox.seq, at, source: "box", ...reading };
  });
  const reply = await app.box("POST", "/outbox", {
    token,
    body: { boxId: scene.boxId, outboxId: scene.outbox.id, sentAt: at, entries },
  });
  if (reply.status !== 200) throw new Error(`the box telling of its audio answered ${reply.status}`);
}

/**
 * What every stream sounds like at the looks that follow: sound, silence, or a server that says
 * there is no stream at the address. No network is listened to.
 */
export function streamsSound(app: TestApp, like: "sound" | "silent" | "down"): void {
  // The pretend analyser takes anything that does not start with "silence" for sound.
  const heard = new TextEncoder().encode(like === "silent" ? "silence" : "audio: the stream");
  app.streams.sounds.splice(0, Number.POSITIVE_INFINITY, like === "down" ? { down: "not_found" } : { sound: heard });
}

/** Tinbox listens to the stream now and hears sound. Not twice within ten seconds of the app's clock. */
export async function streamIsHeard(app: TestApp, scene: Scene, studio: Studio): Promise<void> {
  streamsSound(app, "sound");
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

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** A song of the scene: all of them made up, like who sings them. */
interface Song {
  title: string;
  artist: string;
  category: "Hits" | "Gold";
  /** How long it is on air, from where it starts to where the next clip takes over. */
  onAirMs: number;
  /** How long before the singing starts. */
  introMs: number;
  /** False for a song whose audio was never copied in: no box can play it. */
  audio?: false;
  /** What is wrong with its file: it plays, and the library says so. */
  faults?: readonly string[];
}

const song = (
  title: string,
  artist: string,
  category: Song["category"],
  minutes: number,
  seconds: number,
  introS: number,
): Song => ({ title, artist, category, onAirMs: minutes * MINUTE + seconds * SECOND, introMs: introS * SECOND });

/**
 * The songs of the hour in the order someone put them: eight before the ident on the half hour
 * and nine after it. The sixth has no audio, and the eighth no longer fits before the ident: it
 * stands in reserve, for when the hour runs short.
 */
const SONGS: readonly Song[] = [
  song("Low Tide", "The Breakwaters", "Hits", 3, 58, 9),
  song("Dance Hall Sunday", "Rosa and the Regulars", "Gold", 4, 21, 14),
  song("Northbound", "Callum Reyes", "Hits", 4, 2, 7),
  song("Salt and Neon", "Mila Verstraete", "Hits", 4, 15, 11),
  song("Harbour Wall", "The Tidelines", "Gold", 4, 14, 12),
  { ...song("Paper Boats", "Juno Hale", "Hits", 3, 20, 6), audio: false },
  song("Glass Kites", "Juno Hale", "Hits", 3, 31, 8),
  song("Ferris Wheel Summer", "The Tidelines", "Gold", 3, 47, 16),
  song("Second Wind", "Callum Reyes", "Hits", 3, 36, 10),
  song("Evening Tram", "Rosa and the Regulars", "Gold", 3, 52, 6),
  song("Kilometre Zero", "The Breakwaters", "Hits", 3, 18, 5),
  song("Static on the Dunes", "Sander Okoro", "Hits", 4, 5, 13),
  song("Postcard from the Pier", "Les Cabines", "Gold", 3, 29, 9),
  song("Borrowed Bicycle", "Mila Verstraete", "Hits", 3, 44, 8),
  song("Morning Ferry", "Juno Hale", "Hits", 3, 12, 4),
  song("Slow Carousel", "The Tidelines", "Gold", 4, 9, 15),
  song("Tin Roof Rain", "Sander Okoro", "Hits", 3, 40, 7),
];
const SONGS_BEFORE_IDENT = 8;
/**
 * The rest of the library. An hour takes seventeen songs, so the generator needs more than that
 * to fill one without playing a song twice in it.
 */
const MORE_SONGS: readonly Song[] = [
  song("Lighthouse Keeper", "Les Cabines", "Gold", 3, 55, 10),
  song("Night Bus Home", "Callum Reyes", "Hits", 3, 26, 6),
  { ...song("Windbreak", "The Breakwaters", "Hits", 4, 11, 12), faults: ["flipped_channel"] },
  { ...song("Deck Chairs", "Rosa and the Regulars", "Gold", 3, 38, 9), faults: ["low_bitrate", "clipping"] },
  song("Sea Glass", "Mila Verstraete", "Hits", 3, 49, 7),
  song("Last Tram to the Coast", "Sander Okoro", "Hits", 4, 3, 11),
  song("Promenade", "Les Cabines", "Gold", 3, 33, 8),
];
/** How the scene's files are coded: the songs as they come from a shop, the jingles as a studio saves them. */
const MP3 = { container: "mp3", codec: "mp3", lossy: true, sampleRate: 44_100, channels: 2, bitrateKbps: 192 };
const THIN_MP3 = { ...MP3, bitrateKbps: 96 };
const WAV = { container: "wave", codec: "pcm_s16le", lossy: false, sampleRate: 48_000, channels: 2, bitrateKbps: 1536 };

/** Where a song starts in its file, and how much of the file is left where the next clip takes over. */
const LEAD_MS = 300;
const TAIL_MS = 3 * SECOND;

/** How long the news was when it was read, and what the plan keeps for it. */
const NEWS_READ_MS = 2 * MINUTE + 52 * SECOND;
const NEWS_SLOT_MS = 3 * MINUTE;
const JINGLE_MS = 5 * SECOND;
const ADS_OPEN_MS = 3 * SECOND;
const SPOTS = [
  { title: "Bakery spring", code: "CP1", lengthMs: 20 * SECOND },
  { title: "Bike shop open day", code: "CP2", lengthMs: 25 * SECOND },
] as const;

/** One clip of the hour as the box plays it. */
interface Clip {
  /** Where in the hour it goes on air. */
  at: number;
  lengthMs: number;
  entryId: string;
  part: "clip" | "intro" | "bulletin";
  itemId: string;
  editionId: string | null;
}

/** An hour at the first station that its box plays: `addProgramme` plans it, `boxPlaysTo` tells of it. */
export interface Programme {
  /** The top of the hour, in milliseconds since 1970. */
  hourStartsAt: number;
  /** What the box plays up to the ident on the half hour, in the order it goes on air. */
  clips: readonly Clip[];
  /** How many of them the box has said went on air, and how many it has said left it. */
  told: { started: number; ended: number };
  /** What `addAds` and `addBulletins` build on: the break after the news, the day's clock, the two spots and the news feed. */
  made: { breakTypeId: string; clockId: string; spotIds: readonly string[]; feedId: string };
}

const Planned = z.object({
  hours: z.array(
    z.object({
      startsAt: z.string(),
      entries: z.array(
        z.object({ id: z.string(), kind: z.enum(["item", "bulletin", "break"]), itemId: z.string().nullable() }),
      ),
    }),
  ),
});
const MadeEdition = z.object({ edition: Made });

/** The day at a station, as the schedule names days. */
const dayAt = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/**
 * The first station gets what it needs to play an hour: a library (songs, jingles, two spots), a
 * news feed with a bulletin that has arrived, a break after the news, a clock for every hour and
 * a schedule. The hour that starts next is then arranged by hand, song by song, as a programmer
 * does, with one song whose audio was never copied in.
 *
 * The hour: the time signal on the hour, the news, the break, eight songs, the ident on the
 * half hour and nine songs more.
 */
export async function addProgramme(app: TestApp, scene: Scene): Promise<Programme> {
  const asOwner = { cookie: scene.owner.cookie };
  const [first] = scene.stations;
  if (first === undefined) throw new Error("the scene has no station");
  const made = async (what: string, method: string, path: string, body: unknown, status = 201): Promise<string> => {
    const reply = await app.call(method, path, { ...asOwner, body });
    if (reply.status !== status) throw new Error(`${what} answered ${reply.status}`);
    return status === 201 ? Made.parse(reply.body).id : "";
  };
  const library = (what: string, path: string, body: unknown): Promise<string> =>
    made(what, "POST", `/api/orgs/${scene.orgId}/library${path}`, body);
  const station = firstStation(scene);

  const music = await library("making a category", "/categories", { name: "Music" });
  const categories = {
    Hits: await library("making a category", "/categories", { name: "Hits", parentId: music }),
    Gold: await library("making a category", "/categories", { name: "Gold", parentId: music }),
  };
  let added = 0;
  const addSong = async (one: Song): Promise<string> => {
    const nth = added;
    added += 1;
    const id = await library(`adding the song ${one.title}`, "/items", {
      kind: "song",
      title: one.title,
      artists: [one.artist],
      categoryIds: [categories[one.category]],
      // Gold is from before the turn of the century, the hits are of the last years.
      year: one.category === "Gold" ? 1979 + ((nth * 5) % 19) : 2019 + (nth % 8),
      cues: {
        inMs: LEAD_MS,
        introMs: LEAD_MS + one.introMs,
        segueMs: LEAD_MS + one.onAirMs,
        outMs: LEAD_MS + one.onAirMs + TAIL_MS,
      },
    });
    if (one.audio !== false) {
      const faults = one.faults ?? [];
      await giveAudio(app, scene.orgId, id, LEAD_MS + one.onAirMs + TAIL_MS, {
        loudnessLufs: -8.2 - (nth % 6) * 0.7,
        format: faults.includes("low_bitrate") ? THIN_MP3 : MP3,
        faults,
      });
    }
    return id;
  };
  const songs: string[] = [];
  for (const one of SONGS) songs.push(await addSong(one));
  for (const one of MORE_SONGS) await addSong(one);
  const short = async (kind: "jingle" | "spot", title: string, lengthMs: number, code?: string): Promise<string> => {
    const id = await library(`adding ${title}`, "/items", { kind, title, cues: { outMs: lengthMs }, code });
    await giveAudio(app, scene.orgId, id, lengthMs, { loudnessLufs: -14.1, format: WAV });
    return id;
  };
  const timeSignal = await short("jingle", "Time signal", JINGLE_MS);
  const ident = await short("jingle", "Station ident", JINGLE_MS);
  const newsIntro = await short("jingle", "News intro", JINGLE_MS);
  const adsOpen = await short("jingle", "Ads open", ADS_OPEN_MS);
  const spots: string[] = [];
  for (const spot of SPOTS) spots.push(await short("spot", spot.title, spot.lengthMs, spot.code));

  const news = await made("adding the news feed", "POST", `${station}/feeds`, {
    name: "News",
    kind: "news",
    expectedMs: NEWS_SLOT_MS,
    introItemId: newsIntro,
  });
  const adBreak = await made("adding the break", "POST", `${station}/break-types`, {
    name: "After the news",
    expectedMs: MINUTE,
    openItemId: adsOpen,
  });
  const slot = { kind: "category", categoryIds: Object.values(categories) };
  const clock = await made("making the clock", "POST", `${station}/clocks`, {
    name: "Daytime",
    elements: [
      { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
      { kind: "bulletin", feedId: news },
      { kind: "break", breakTypeId: adBreak },
      ...Array.from({ length: SONGS_BEFORE_IDENT }, () => slot),
      { kind: "item", itemId: ident, start: { kind: "fixed", offsetMs: 30 * MINUTE } },
      ...Array.from({ length: SONGS.length - SONGS_BEFORE_IDENT }, () => slot),
    ],
  });
  // The night plays music only: Gold up to the ident, which waits for the song on air at the half
  // hour, and anything after it. It lists more than fits, as a clock from an older system does.
  const night = await made("making the night clock", "POST", `${station}/clocks`, {
    name: "Night",
    elements: [
      ...Array.from({ length: 9 }, () => ({ kind: "category", categoryIds: [categories.Gold] })),
      { kind: "item", itemId: ident, start: { kind: "soft", offsetMs: 30 * MINUTE } },
      ...Array.from({ length: 9 }, () => slot),
    ],
  });
  // A clock nobody uses any more: put away, and too short for its hour.
  await made("making the old clock", "POST", `${station}/clocks`, {
    name: "Old breakfast",
    elements: [
      { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
      { kind: "bulletin", feedId: news },
      ...Array.from({ length: 6 }, () => slot),
    ],
    archived: true,
  });
  // The story starts on a Monday and plans that day and the next: both are weekdays, all Daytime.
  const template = await made("making the weekday", "POST", `${station}/day-templates`, {
    name: "Weekday",
    hours: Array.from({ length: 24 }, () => clock),
  });
  const weekend = await made("making the weekend day", "POST", `${station}/day-templates`, {
    name: "Weekend",
    hours: Array.from({ length: 24 }, (_, hour) => (hour < 7 || hour >= 19 ? night : clock)),
  });
  await made(
    "setting the week",
    "PUT",
    `${station}/week`,
    { days: Array.from({ length: 7 }, (_, weekday) => (weekday < 5 ? template : weekend)) },
    200,
  );
  // The Friday of next week plays as a weekend day does.
  const holiday = addDays(dayAt(app.now(), first.timezone), 11);
  await made("setting a special day", "PUT", `${station}/special-days/${holiday}`, { templateId: weekend }, 200);
  // No rule stands in the way of the hour that is arranged by hand below.
  const rules = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
  await made("setting the rules", "PUT", `${station}/rules`, rules, 200);
  const today = dayAt(app.now(), first.timezone);
  await made("making the schedule", "POST", `${station}/schedule/generate`, { from: today, days: 2 }, 200);

  // The hour that starts next: only an hour that has not started can still be arranged. The
  // station's clock is a whole number of hours from UTC, so its hours start where UTC's do.
  const hourStartsAt = Math.floor(app.now().getTime() / HOUR) * HOUR + HOUR;
  const read = await app.call("GET", `${station}/schedule?from=${today}&days=2`, asOwner);
  if (read.status !== 200) throw new Error(`reading the schedule answered ${read.status}`);
  const hour = Planned.parse(read.body).hours.find((one) => Date.parse(one.startsAt) === hourStartsAt);
  if (hour === undefined) throw new Error("the schedule has no hour to play");
  const entryAt = (index: number): (typeof hour.entries)[number] => {
    const found = hour.entries[index];
    if (found === undefined) throw new Error(`the hour has no entry ${index}`);
    return found;
  };
  const entry = (index: number): string => entryAt(index).id;
  /** The place of the nth song: after the time signal, the news and the break, and around the ident. */
  const songPlace = (index: number): number => index + (index < SONGS_BEFORE_IDENT ? 3 : 4);
  const songEntry = (index: number): string => entry(songPlace(index));
  const put = (entryId: string, itemId: string): Promise<string> =>
    made("putting a song in the hour", "PATCH", `${station}/schedule/entries/${entryId}`, { itemId }, 200);
  for (const [index, itemId] of songs.entries()) {
    // The generator may have picked this very song for this very place, and putting an item
    // where it stands already changes nothing: the entry would stay the generator's, unlocked.
    // Every song of this hour is put there by hand, so such a place takes another song first.
    const other = songs[(index + 1) % songs.length];
    if (entryAt(songPlace(index)).itemId === itemId && other !== undefined) await put(songEntry(index), other);
    await put(songEntry(index), itemId);
  }
  const placements: string[] = [];
  for (const itemId of spots) {
    placements.push(
      await made("booking a spot", "POST", `${station}/ads/placements`, {
        hourStartsAt: new Date(hourStartsAt).toISOString(),
        breakTypeId: adBreak,
        // The hour's first break of this kind, which is its only one.
        ordinal: 0,
        itemId,
      }),
    );
  }
  const sent = await app.call("PUT", `${station}/bulletins/${news}/edition`, {
    ...asOwner,
    bytes: new TextEncoder().encode("audio: the news of the hour"),
  });
  if (sent.status !== 201) throw new Error(`sending the bulletin answered ${sent.status}`);
  const edition = MadeEdition.parse(sent.body).edition.id;

  // What the box plays, one clip after the other from the top of the hour.
  const clips: Clip[] = [];
  let at = 0;
  const plays = (entryId: string, itemId: string, lengthMs: number, part: Clip["part"] = "clip"): void => {
    clips.push({ at, lengthMs, entryId, part, itemId, editionId: part === "bulletin" ? itemId : null });
    at += lengthMs;
  };
  plays(entry(0), timeSignal, JINGLE_MS);
  plays(entry(1), newsIntro, JINGLE_MS, "intro");
  plays(entry(1), edition, NEWS_READ_MS, "bulletin");
  plays(`${entry(2)}:open`, adsOpen, ADS_OPEN_MS);
  for (const [index, spot] of SPOTS.entries()) {
    plays(`${entry(2)}:${placements[index] ?? ""}`, spots[index] ?? "", spot.lengthMs);
  }
  for (const [index, one] of SONGS.slice(0, SONGS_BEFORE_IDENT).entries()) {
    // The box was never given the song without audio: it goes on to the next one.
    if (one.audio !== false) plays(songEntry(index), songs[index] ?? "", one.onAirMs);
  }
  return {
    hourStartsAt,
    clips,
    told: { started: 0, ended: 0 },
    made: { breakTypeId: adBreak, clockId: clock, spotIds: spots, feedId: news },
  };
}

/** What `addAds` planned at the first station, for a test to look at. */
export interface Ads {
  /**
   * The first day without a schedule, a Wednesday: its hours take their breaks from the clock,
   * so every hour has the break after the news and the new one after the ident.
   */
  day: string;
}

const StoredClock = z.object({ name: z.string(), elements: z.array(z.looseObject({ kind: z.string() })) });

/** The hours of the day (0 to 23) on every day of the week, as a campaign's rule names them. */
const everyDayAt = (hours: readonly number[]): string =>
  Array.from({ length: 168 }, (_, index) => (hours.includes(index % 24) ? "1" : "0")).join("");
const fromTo = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);
/** The same hours on Saturday and Sunday alone. */
const atTheWeekendAt = (hours: readonly number[]): string =>
  Array.from({ length: 168 }, (_, index) => (index >= 5 * 24 && hours.includes(index % 24) ? "1" : "0")).join("");

/**
 * The first station gets clients and campaigns, after `addProgramme`. All of it is made up.
 *
 * Five clients, two of them bike shops; a second break in the day's clock, after the ident on
 * the half hour; and campaigns that play once an hour in the hours and the break they name, so
 * what lands where does not depend on the planner's dice:
 *
 * - the bakery after the news at 07, 08 and 09;
 * - the first bike shop after the news from 08 to 18;
 * - the second bike shop after the news at 12 and 13, where it meets the first: one sector twice
 *   in a break, the wish the planner gives up first;
 * - the café in the break after the ident from 09 to 17;
 * - the optician there at 16 and 17, with a spot whose audio never arrived;
 * - a promo of the station that somebody put after the ident at 10 on the Wednesday, and locked.
 *
 * The days that have a schedule keep the breaks they were generated with: there the break after
 * the ident starts on the first day without one.
 *
 * And what the list of campaigns is there to tell apart, none of which plays on a weekday of
 * this week, so the days above stay as they are:
 *
 * - the second bike shop again, after the ident at 10, 11 and 14 at the weekend: it started
 *   three weeks ago and ends on Sunday;
 * - the optician's next campaign, three weeks off: two spots that share its plays two to one
 *   (one of them the spot without audio), a rule here and one at the second station;
 * - a campaign of the first bike shop that nobody finished booking: no spot, no rule;
 * - the café's summer campaign, over for six weeks, and one of the bakery that was cancelled;
 * - one that plays at the second station only, which the first station does not list.
 */
export async function addAds(app: TestApp, scene: Scene, programme: Programme): Promise<Ads> {
  const asOwner = { cookie: scene.owner.cookie };
  const [first] = scene.stations;
  if (first === undefined) throw new Error("the scene has no station");
  const station = firstStation(scene);
  const org = `/api/orgs/${scene.orgId}`;
  const send = async (what: string, method: string, path: string, body: unknown, status: number): Promise<unknown> => {
    const reply = await app.call(method, path, { ...asOwner, body });
    if (reply.status !== status) throw new Error(`${what} answered ${reply.status}`);
    return reply.body;
  };
  const made = async (what: string, path: string, body: unknown): Promise<string> =>
    Made.parse(await send(what, "POST", path, body, 201)).id;

  const sectors = {
    bakeries: await made("naming a sector", `${org}/ads/sectors`, { name: "Bakeries" }),
    bikes: await made("naming a sector", `${org}/ads/sectors`, { name: "Bike shops" }),
    eating: await made("naming a sector", `${org}/ads/sectors`, { name: "Cafés and restaurants" }),
    books: await made("naming a sector", `${org}/ads/sectors`, { name: "Bookshops" }),
    flowers: await made("naming a sector", `${org}/ads/sectors`, { name: "Florists" }),
  };
  const client = (name: string, sectorId: string | null, more: Record<string, string> = {}): Promise<string> =>
    made(`adding the client ${name}`, `${org}/ads/advertisers`, { name, sectorId, ...more });
  // The one client of whom everything is known.
  const bakery = await client("Crumb and Crust", sectors.bakeries, {
    reference: "C-1001",
    contactName: "Mila Claes",
    email: "mila@crumbandcrust.test",
    phone: "059 55 01 23",
    address: "Havenstraat 12\n8400 Duinstad",
    vatNumber: "BE 0000.000.097",
    accountManager: "Jonas",
    notes: "Bakes through the night: call after ten.",
  });
  const wheelhouse = await client("Wheelhouse Cycles", sectors.bikes);
  const saddle = await client("Spoke and Saddle", sectors.bikes);
  const cafe = await client("Café Luna", sectors.eating);
  const optician = await client("Clearview Opticians", null);

  const item = async (kind: "spot" | "promo", title: string, lengthMs: number, code: string | null, audio: boolean) => {
    const id = await made(`adding ${title}`, `${org}/library/items`, { kind, title, cues: { outMs: lengthMs }, code });
    if (audio) await giveAudio(app, scene.orgId, id, lengthMs, { loudnessLufs: -14.1, format: WAV });
    return id;
  };
  const [bakerySpot, wheelhouseSpot] = programme.made.spotIds;
  if (bakerySpot === undefined || wheelhouseSpot === undefined) throw new Error("the programme has no spots");
  const saddleSpot = await item("spot", "Winter service", 30 * SECOND, "CP3", true);
  const cafeSpot = await item("spot", "Brunch at Luna", 15 * SECOND, "CP4", true);
  // Booked and planned, but nobody sent the audio yet.
  const opticianSpot = await item("spot", "Two for one", 35 * SECOND, "CP5", false);
  const promo = await item("promo", "Radio Dune in your pocket", 10 * SECOND, null, true);
  for (const [itemId, advertiserId] of [
    [bakerySpot, bakery],
    [wheelhouseSpot, wheelhouse],
    [saddleSpot, saddle],
    [cafeSpot, cafe],
    [opticianSpot, optician],
  ]) {
    await send("saying whose spot it is", "PUT", `${org}/ads/spots/${itemId}`, { advertiserId }, 200);
  }

  const afterNews = programme.made.breakTypeId;
  await send(
    "limiting the break after the news",
    "PATCH",
    `${station}/break-types/${afterNews}`,
    { maxSpots: 3, maxMs: 90 * SECOND },
    200,
  );
  const afterIdent = await made("adding the second break", `${station}/break-types`, {
    name: "After the ident",
    expectedMs: MINUTE,
    maxSpots: 4,
    maxMs: 2 * MINUTE,
  });
  const clockPath = `${station}/clocks/${programme.made.clockId}`;
  const read = await app.call("GET", clockPath, asOwner);
  if (read.status !== 200) throw new Error(`reading the clock answered ${read.status}`);
  const clock = StoredClock.parse(read.body);
  // The ident on the half hour is the clock's second named item, after the time signal.
  const ident = clock.elements.findLastIndex((element) => element.kind === "item");
  await send(
    "putting the second break in the clock",
    "PUT",
    clockPath,
    {
      name: clock.name,
      elements: [
        ...clock.elements.slice(0, ident + 1),
        { kind: "break", breakTypeId: afterIdent },
        ...clock.elements.slice(ident + 1),
      ],
    },
    200,
  );

  const today = dayAt(app.now(), first.timezone);
  const hourly = (
    name: string,
    advertiserId: string,
    itemId: string,
    hours: readonly number[],
    breakTypeId: string,
  ): Promise<string> =>
    made(`booking the campaign ${name}`, `${org}/ads/campaigns`, {
      advertiserId,
      name,
      startsOn: today,
      endsOn: addDays(today, 60),
      spots: [{ itemId }],
      rules: [{ stationId: first.id, spread: "every_hour", hours: everyDayAt(hours), breakTypeIds: [breakTypeId] }],
    });
  await hourly("Fresh every morning", bakery, bakerySpot, fromTo(7, 9), afterNews);
  await hourly("Open day", wheelhouse, wheelhouseSpot, fromTo(8, 18), afterNews);
  await hourly("Winter service", saddle, saddleSpot, [12, 13], afterNews);
  await hourly("Brunch", cafe, cafeSpot, fromTo(9, 17), afterIdent);
  await hourly("Two for one", optician, opticianSpot, [16, 17], afterIdent);

  const [, second] = scene.stations;
  if (second === undefined) throw new Error("the scene has no second station");
  const book = (campaign: { name: string } & Record<string, unknown>): Promise<string> =>
    made(`booking the campaign ${campaign.name}`, `${org}/ads/campaigns`, campaign);
  await book({
    advertiserId: saddle,
    name: "Weekend rides",
    reference: "SO-2041",
    startsOn: addDays(today, -21),
    endsOn: addDays(today, 6),
    notes: "Wants the Saturday morning if a place comes free.",
    spots: [{ itemId: saddleSpot }],
    rules: [
      { stationId: first.id, spread: "every_hour", hours: atTheWeekendAt([10, 11, 14]), breakTypeIds: [afterIdent] },
    ],
  });
  const framesSpot = await item("spot", "New frames", 20 * SECOND, "CP6", true);
  await send("saying whose spot it is", "PUT", `${org}/ads/spots/${framesSpot}`, { advertiserId: optician }, 200);
  await book({
    advertiserId: optician,
    name: "Spring collection",
    startsOn: addDays(today, 21),
    endsOn: addDays(today, 80),
    separation: { advertiser: true, sector: false, voice: true },
    spots: [
      { itemId: framesSpot, share: 2 },
      { itemId: opticianSpot, share: 1, startsOn: addDays(today, 35) },
    ],
    rules: [
      { stationId: first.id, playsPerDay: [4, 4, 4, 4, 4, 2, 2], hours: everyDayAt(fromTo(7, 18)), position: "first" },
      { stationId: second.id, playsPerDay: [2, 2, 2, 2, 2, 2, 2], hours: everyDayAt(fromTo(8, 17)) },
    ],
  });
  await book({
    advertiserId: wheelhouse,
    name: "Back to school",
    startsOn: addDays(today, 45),
    endsOn: addDays(today, 75),
  });
  await book({
    advertiserId: cafe,
    name: "Summer terrace",
    startsOn: addDays(today, -150),
    endsOn: addDays(today, -44),
    spots: [{ itemId: cafeSpot }],
    rules: [{ stationId: first.id, playsPerDay: [3, 3, 3, 3, 3, 3, 3], hours: everyDayAt(fromTo(11, 20)) }],
  });
  await book({
    advertiserId: bakery,
    name: "Harvest loaf",
    startsOn: addDays(today, -10),
    endsOn: addDays(today, 20),
    cancelled: true,
    spots: [{ itemId: bakerySpot }],
    rules: [{ stationId: first.id, playsPerDay: [2, 2, 2, 2, 2, 2, 2], hours: everyDayAt([7, 8]) }],
  });
  await book({
    advertiserId: bakery,
    name: "Polder mornings",
    startsOn: today,
    endsOn: addDays(today, 60),
    spots: [{ itemId: bakerySpot }],
    rules: [{ stationId: second.id, spread: "every_hour", hours: everyDayAt(fromTo(7, 9)) }],
  });

  // Four more clients, none of them heard at the first station: one whose only campaign ends
  // within a fortnight, one whose last campaign is long over, one never booked, one put away.
  const bookshop = await client("Tidewater Books", sectors.books, { contactName: "Ilse Maes", phone: "059 55 01 77" });
  const readingSpot = await item("spot", "Reading week", 20 * SECOND, "CP7", true);
  await send("saying whose spot it is", "PUT", `${org}/ads/spots/${readingSpot}`, { advertiserId: bookshop }, 200);
  await book({
    advertiserId: bookshop,
    name: "Reading week",
    startsOn: addDays(today, -8),
    endsOn: addDays(today, 12),
    spots: [{ itemId: readingSpot }],
    rules: [{ stationId: second.id, playsPerDay: [3, 3, 3, 3, 3, 3, 3], hours: everyDayAt(fromTo(9, 18)) }],
  });
  const minigolf = await client("Seaside Minigolf", null);
  await book({
    advertiserId: minigolf,
    name: "Summer season",
    startsOn: addDays(today, -200),
    endsOn: addDays(today, -100),
    rules: [{ stationId: second.id, playsPerDay: [2, 2, 2, 2, 2, 4, 4], hours: everyDayAt(fromTo(10, 19)) }],
  });
  await client("Petal and Stem", sectors.flowers, { contactName: "Ada Vos", email: "ada@petalandstem.test" });
  // Their spot lies in the library, and nobody has said whose it is.
  await item("spot", "Flowers for mum", 20 * SECOND, "CP8", true);
  const hotel = await client("Harbour Lights Hotel", null);
  await send("putting a client away", "PATCH", `${org}/ads/advertisers/${hotel}`, { archived: true }, 200);

  const day = addDays(today, 2);
  const ten = hoursOfDay(day, first.timezone).find((hour) => hour.hour === 10);
  if (ten === undefined) throw new Error("the day has no ten o'clock");
  const placed = await made("placing the promo", `${station}/ads/placements`, {
    hourStartsAt: new Date(ten.startsAt).toISOString(),
    breakTypeId: afterIdent,
    ordinal: 0,
    itemId: promo,
  });
  await send("locking the promo", "PATCH", `${station}/ads/placements/${placed}`, { locked: true }, 200);
  return { day };
}

/**
 * The first station gets two break types more, after `addAds`: one that another planner fills
 * with its file of the day ("Network", by the ad source "Network ads"), with a closing tune
 * nobody sent the audio of, and one that is put away ("Late night"), where a campaign could ask
 * to be first or last only. Neither is in a clock, so no hour and no break changes.
 */
export async function addBreakSetup(app: TestApp, scene: Scene): Promise<void> {
  const asOwner = { cookie: scene.owner.cookie };
  const station = firstStation(scene);
  const send = async (what: string, method: string, path: string, body: unknown, status: number): Promise<unknown> => {
    const reply = await app.call(method, path, { ...asOwner, body });
    if (reply.status !== status) throw new Error(`${what} answered ${reply.status}`);
    return reply.body;
  };
  const made = async (what: string, path: string, body: unknown): Promise<string> =>
    Made.parse(await send(what, "POST", path, body, 201)).id;

  const adsClose = await made("adding the closing tune", `/api/orgs/${scene.orgId}/library/items`, {
    kind: "jingle",
    title: "Ads close",
    cues: { outMs: 3 * SECOND },
  });
  const network = await made("adding the network's break", `${station}/break-types`, {
    name: "Network",
    expectedMs: MINUTE,
    closeItemId: adsClose,
  });
  await made("adding the network's planner", `${station}/ads/sources`, {
    name: "Network ads",
    format: "onair_spots",
    breaks: [{ key: "15", breakTypeId: network }],
  });
  const late = await made("adding the late break", `${station}/break-types`, {
    name: "Late night",
    expectedMs: 2 * MINUTE,
    maxSpots: 2,
    positions: ["first", "last"],
  });
  await send("putting the late break away", "PATCH", `${station}/break-types/${late}`, { archived: true }, 200);
}

/**
 * The organisation's library gets what a form for an item chooses from besides the categories:
 * a day part ("Evenings", from six to midnight on every day) and an attribute ("Mood": Calm or
 * Bright). No item keeps to the one or has the other, so nothing that is planned changes.
 */
export async function addLibraryChoices(app: TestApp, scene: Scene): Promise<void> {
  const library = `/api/orgs/${scene.orgId}/library`;
  const make = async (what: string, path: string, body: unknown): Promise<void> => {
    const reply = await app.call("POST", `${library}${path}`, { cookie: scene.owner.cookie, body });
    if (reply.status !== 201) throw new Error(`${what} answered ${reply.status}`);
  };
  const evening = `${"0".repeat(18)}${"1".repeat(6)}`;
  await make("making the day part", "/day-parts", { name: "Evenings", hours: evening.repeat(7) });
  await make("making the attribute", "/attributes", { name: "Mood", values: ["Calm", "Bright"] });
}

/** What `addBulletins` made at the first station, for a test to look at. */
export interface Feeds {
  /** The news, which people send in: made by `addProgramme`, with one bulletin in. */
  newsId: string;
  /** The weather, which Tinbox reads from a web address itself. */
  weatherId: string;
}

const WEATHER_SLOT_MS = 45 * SECOND;
/** How long before it airs the weather must be in. */
export const WEATHER_LEAD_MIN = 20;

/**
 * The first station gets a second feed, after `addProgramme`: the weather, which Tinbox reads
 * from a web address, good for two hours, due twenty minutes before it airs, with the last one
 * played when none is good. It gets a place in the day's clock after the news, and the hours of
 * today and tomorrow that have not started are generated again, so the weather airs from the
 * next hour on. Nothing has been read yet; the address is made up, and what is there is what a
 * test says (`sourceGives`).
 *
 * The tests that ask for it come late: every hour from here on is planned anew. Only the tests
 * of the ads' reports come after them, and count the breaks as they are then.
 */
export async function addBulletins(app: TestApp, scene: Scene, programme: Programme): Promise<Feeds> {
  const asOwner = { cookie: scene.owner.cookie };
  const [first] = scene.stations;
  if (first === undefined) throw new Error("the scene has no station");
  const station = firstStation(scene);
  const send = async (what: string, method: string, path: string, body: unknown, status: number): Promise<unknown> => {
    const reply = await app.call(method, path, { ...asOwner, body });
    if (reply.status !== status) throw new Error(`${what} answered ${reply.status}`);
    return reply.body;
  };
  const weather = Made.parse(
    await send(
      "adding the weather feed",
      "POST",
      `${station}/feeds`,
      {
        name: "Weather",
        kind: "weather",
        expectedMs: WEATHER_SLOT_MS,
        source: { kind: "http", url: "https://weather.radiodune.test/today.mp3" },
        checkEveryMin: 10,
        freshRule: "max_age",
        maxAgeMin: 120,
        leadMin: WEATHER_LEAD_MIN,
        fallback: "stale",
      },
      201,
    ),
  ).id;
  const clockPath = `${station}/clocks/${programme.made.clockId}`;
  const read = await app.call("GET", clockPath, asOwner);
  if (read.status !== 200) throw new Error(`reading the clock answered ${read.status}`);
  const clock = StoredClock.parse(read.body);
  // The weather follows the news, which is the clock's one bulletin so far.
  const news = clock.elements.findIndex((element) => element.kind === "bulletin");
  await send(
    "putting the weather in the clock",
    "PUT",
    clockPath,
    {
      name: clock.name,
      elements: [
        ...clock.elements.slice(0, news + 1),
        { kind: "bulletin", feedId: weather },
        ...clock.elements.slice(news + 1),
      ],
    },
    200,
  );
  const today = dayAt(app.now(), first.timezone);
  await send(
    "planning the hours to come again",
    "POST",
    `${station}/schedule/generate`,
    { from: today, days: 2, replace: true },
    200,
  );
  return { newsId: programme.made.feedId, weatherId: weather };
}

/**
 * What every feed's source has for whoever reads it from here on: another bulletin (`new`: its
 * bytes say the moment, so each is another file), the file it had (`same`), no answer at all
 * (`down`) or a web page where the audio should be (`page`).
 */
export function sourceGives(app: TestApp, what: "new" | "same" | "down" | "page"): void {
  const answer: TestApp["sources"]["answers"][number] =
    what === "same"
      ? "unchanged"
      : what === "down"
        ? { fail: "unreachable", message: "The server could not be reached." }
        : {
            bytes: new TextEncoder().encode(
              what === "page"
                ? "<html><body>Sign in</body></html>"
                : `audio: the weather as of ${app.now().toISOString()}`,
            ),
            fileName: what === "page" ? "today.html" : "today.mp3",
          };
  app.sources.answers.splice(0, Number.POSITIVE_INFINITY, answer);
}

/** How long it is until the clock next says this minute past the hour; nothing when it says so now. */
export function untilMinute(nowMs: number, minute: number): number {
  const into = nowMs % HOUR;
  const wanted = minute * MINUTE;
  return into <= wanted ? wanted - into : HOUR - into + wanted;
}

/**
 * Time passes to so far into the programme's hour, and the box says what it played until then:
 * each clip when it goes on air and again when it has left it. Nothing plays past the songs
 * before the ident here, so stay short of the half hour.
 */
export async function boxPlaysTo(app: TestApp, scene: Scene, programme: Programme, intoHourMs: number): Promise<void> {
  const ahead = programme.hourStartsAt + intoHourMs - app.now().getTime();
  if (ahead < 0) throw new Error("the hour is further on than that already");
  app.advance(ahead);
  const { clips, told } = programme;
  const moment = (clip: Clip) => ({
    at: new Date(programme.hourStartsAt + clip.at).toISOString(),
    entryId: clip.entryId,
    part: clip.part,
    itemId: clip.itemId,
    editionId: clip.editionId,
  });
  const entries: object[] = [];
  const numbered = (entry: object): void => {
    scene.outbox.seq += 1;
    entries.push({ ...entry, seq: scene.outbox.seq });
  };
  // In the order a box says it: a clip has left the air, and the next one went on it.
  for (;;) {
    const ending = clips[told.ended];
    const starting = clips[told.started];
    if (ending !== undefined && told.ended < told.started && ending.at + ending.lengthMs <= intoHourMs) {
      numbered({ kind: "as_run", ...moment(ending), playedMs: ending.lengthMs, ending: "complete" });
      told.ended += 1;
    } else if (starting !== undefined && starting.at <= intoHourMs) {
      numbered({ kind: "on_air", ...moment(starting) });
      told.started += 1;
    } else {
      break;
    }
  }
  const token = await boxSignsIn(app, scene);
  if (entries.length === 0) return;
  const reply = await app.box("POST", "/outbox", {
    token,
    body: {
      boxId: scene.boxId,
      outboxId: scene.outbox.id,
      sentAt: new Date(app.now().getTime() + BOX_CLOCK_AHEAD_MS).toISOString(),
      entries,
    },
  });
  if (reply.status !== 200) throw new Error(`the box telling what it played answered ${reply.status}`);
}

/**
 * The box was off the air after what `boxPlaysTo` told of, for more than an hour: nothing of
 * the hour that follows the programme's played. Time passes to twelve minutes into the hour
 * after that one, where the box says it has had a song of its emergency list on air since half
 * past ten past. The station's play log then reaches past a whole hour without one of that
 * hour's spots in it: they were missed, which is what proof of play is there to show.
 */
export async function boxPlaysAfterAnOutage(app: TestApp, scene: Scene, programme: Programme): Promise<void> {
  const played = programme.clips.findLast((clip) => clip.part === "clip");
  if (played === undefined) throw new Error("the programme has no song");
  const startedAt = programme.hourStartsAt + 2 * HOUR + 10 * MINUTE + 30 * SECOND;
  const playedMs = 90 * SECOND;
  const ahead = startedAt + playedMs - app.now().getTime();
  if (ahead < 0) throw new Error("the day is further on than that already");
  app.advance(ahead);
  // The emergency list is no entry of a day's log: the clip names none.
  const moment = {
    at: new Date(startedAt).toISOString(),
    entryId: null,
    part: "clip",
    itemId: played.itemId,
    editionId: null,
  };
  const entries = [
    { kind: "on_air", ...moment },
    { kind: "as_run", ...moment, playedMs, ending: "complete" },
  ].map((entry) => {
    scene.outbox.seq += 1;
    return { ...entry, seq: scene.outbox.seq };
  });
  const token = await boxSignsIn(app, scene);
  const reply = await app.box("POST", "/outbox", {
    token,
    body: {
      boxId: scene.boxId,
      outboxId: scene.outbox.id,
      sentAt: new Date(app.now().getTime() + BOX_CLOCK_AHEAD_MS).toISOString(),
      entries,
    },
  });
  if (reply.status !== 200) throw new Error(`the box telling what it played answered ${reply.status}`);
}

/** How often the box of `boxGoesLive` asks whether to send, and sends a part while it should. */
const LIVE_EVERY_MS = 100;
/** A tenth of a second of the tone (96 kbit/s): the parts come as fast as the sound plays. */
const LIVE_PART_BYTES = 1200;

/** The MPEG frames of an MP3 file, past the ID3 tag in front of them (its size is four 7-bit bytes). */
function framesOf(file: Uint8Array): Uint8Array {
  const tagged = file[0] === 0x49 && file[1] === 0x44 && file[2] === 0x33;
  if (!tagged) return file;
  const size = [6, 7, 8, 9].reduce((sum, at) => sum * 128 + (file[at] ?? 0), 0);
  return file.subarray(10 + size);
}

/**
 * The box sends what it plays while somebody listens, as the agent does (`live.rs`): it asks
 * every tenth of a second and sends a tone over and over, a tenth of a second a part, each with
 * when it played by the box's clock, until the cloud says nobody listens any more. Signs in again when its token ends (the clock moves in
 * later tests). Gives back what stops it.
 */
export async function boxGoesLive(app: TestApp, scene: Scene, mp3: Uint8Array): Promise<() => void> {
  const frames = framesOf(mp3);
  let token = await boxSignsIn(app, scene);
  let sending = false;
  let at = 0;
  let busy = false;
  // The box's clock: the API's, as chrony keeps a real one, going on as the sound plays.
  const began = Date.now();
  const boxNow = (): string => new Date(app.now().getTime() + (Date.now() - began)).toISOString();
  const part = (): Uint8Array<ArrayBuffer> => {
    const out = new Uint8Array(new ArrayBuffer(LIVE_PART_BYTES));
    for (let index = 0; index < out.length; index += 1) {
      out[index] = frames[at] ?? 0;
      at = (at + 1) % frames.length;
    }
    return out;
  };
  const once = async (): Promise<void> => {
    const reply = sending
      ? await app.app.request("/box/v1/live", {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "audio/mpeg",
            // When the part's sound played (the contract's LIVE_PLAYED_AT_HEADER): sent as it plays, so a tenth ago.
            "x-tinbox-played-at": new Date(Date.parse(boxNow()) - LIVE_EVERY_MS).toISOString(),
          },
          body: part(),
        })
      : await app.box("GET", "/live", { token });
    if (reply.status === 401) {
      token = await boxSignsIn(app, scene);
      sending = false;
      return;
    }
    if (reply.status !== 200) throw new Error(`the box going live answered ${reply.status}`);
    sending = LiveAsk.parse(await reply.json()).send;
  };
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    once()
      .catch((error: unknown) => {
        // The test server's own log: a box that cannot reach its cloud keeps asking, as a real one does.
        process.stderr.write(`live: ${String(error)}\n`);
      })
      .finally(() => {
        busy = false;
      });
  }, LIVE_EVERY_MS);
  return () => clearInterval(timer);
}
