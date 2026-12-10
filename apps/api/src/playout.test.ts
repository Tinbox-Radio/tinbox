import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DayLog } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { addDays, HOUR_MS, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Problem = z.looseObject({ kind: z.string(), entryId: z.string() });
const Settings = z.object({
  loudnessLufs: z.number(),
  peakCeilingDbtp: z.number(),
  emergencyCategoryId: z.string().nullable(),
});
const Overview = z.object({
  settings: Settings,
  days: z.array(
    z.object({
      date: z.string(),
      version: z.number(),
      builtAt: z.string(),
      entries: z.number(),
      files: z.number(),
      problems: z.array(Problem),
    }),
  ),
  emergency: z.object({ clips: z.number(), itemIds: z.array(z.string()) }),
  editions: z.array(z.object({ feedId: z.string(), editionId: z.string(), receivedAt: z.string() })),
  files: z.object({ count: z.number(), bytes: z.number() }),
});
const Published = z.object({
  date: z.string(),
  version: z.number(),
  builtAt: z.string(),
  log: DayLog,
  files: z.array(z.object({ sha256: z.string(), sizeBytes: z.number() })),
  problems: z.array(Problem),
});
const Schedule = z.object({
  hours: z.array(
    z.object({
      hour: z.number(),
      entries: z.array(
        z.object({ id: z.string(), kind: z.string(), itemId: z.string().nullable(), reserve: z.boolean() }),
      ),
    }),
  ),
});

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SONGS = 24;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

/** A made-up SHA-256 that says which file it is. */
const sha = (index: number): string => index.toString(16).padStart(64, "0");
const inOrder = (a: string, b: string): number => a.localeCompare(b);
const hourAt = (date: string, hour: number): number => (hoursOfDay(date, ZONE)[0]?.startsAt ?? 0) + hour * HOUR_MS;

/** The entries of a day's log that play the item. */
const placesOf = (published: z.output<typeof Published>, itemId: string): string[] =>
  published.log.entries.flatMap((entry) => (entry.kind === "clip" && entry.clip.itemId === itemId ? [entry.id] : []));

describe("what a station's boxes are given to play", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let second: string;
  let programmer: Person;
  let viewer: Person;
  let elsewhere: Person;
  let hits: string;
  let oldies: string;
  let songs: string[];
  let oldie: string;
  let loud: string;
  let timeSignal: string;
  let newsIntro: string;
  let adsOpen: string;
  let spot: string;
  let spotWithoutFile: string;
  let news: string;
  let adBreak: string;
  let today: string;

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });

  const day = (offset: number): string => addDays(today, offset);

  const overview = async (person = programmer) => ok(Overview, await at(main, person).get("/playout"));
  const dayLog = async (date: string, person = programmer) =>
    ok(Published, await at(main, person).get(`/playout/days/${date}`));
  const versions = async () => (await overview()).days.map((one) => one.version);

  /** Stores a file for an item the way the ingest does, without the audio. */
  const giveAudio = async (itemId: string, index: number, analysis: unknown = {}, faults: string[] = []) => {
    const id = newId("media");
    await api.t.admin(
      `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, duration_ms, faults)
       values ($1, $2, $3, $4, $5::jsonb, 1, now(), 200000, $6)`,
      [id, org.orgId, sha(index), 1000 + index, JSON.stringify(analysis), faults],
    );
    await api.t.admin("update item set media_file_id = $1 where id = $2", [id, itemId]);
  };

  /** Puts an item away in the library, or brings it back. */
  const putAway = async (itemId: string, archived: boolean) => {
    const reply = await api.call("PATCH", `/api/orgs/${org.orgId}/library/items/${itemId}`, {
      cookie: org.owner.cookie,
      body: { archived },
    });
    expect(reply.status).toBe(200);
  };

  beforeAll(async () => {
    api = await createTestApp();
    // The tests move the clock by up to an hour and count on the day staying the day, so they
    // start well away from the station's midnight: in its last two hours, the next day begins first.
    const midnight = hoursOfDay(addDays(wallTime(api.now().getTime(), ZONE).day, 1), ZONE)[0]?.startsAt ?? 0;
    const untilMidnight = midnight - api.now().getTime();
    if (untilMidnight < 2 * HOUR_MS) api.advance(untilMidnight + MINUTE);
    today = wallTime(api.now().getTime(), ZONE).day;
    org = await api.newOrg("shore");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    second = await station("second");
    programmer = await api.newMember(org, "programmer@shore.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@shore.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@shore.test", [{ stationId: second, role: "programmer" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    hits = await library("/categories", { name: "Hits" });
    oldies = await library("/categories", { name: "Oldies" });
    songs = [];
    for (let index = 0; index < SONGS; index++) {
      const id = await library("/items", {
        kind: "song",
        title: `Song ${index}`,
        artists: [`Artist ${index}`],
        categoryIds: [hits],
        cues: { inMs: 400, segueMs: 3 * MINUTE - 2000, outMs: 3 * MINUTE },
      });
      await giveAudio(id, index);
      songs.push(id);
    }
    // In no clock: it only ever plays from the emergency list.
    oldie = await library("/items", {
      kind: "song",
      title: "Oldie",
      artists: ["Artist 40"],
      categoryIds: [oldies],
      cues: { outMs: 3 * MINUTE },
    });
    await giveAudio(oldie, 40);
    // Mastered loud, with its peaks over full scale.
    loud = await library("/items", {
      kind: "song",
      title: "Loud",
      artists: ["Artist 41"],
      cues: { outMs: 3 * MINUTE },
    });
    await giveAudio(loud, 41, { loudness: { integratedLufs: -9.4, rangeLu: 4, truePeakDbtp: 0.3 } });
    await library("/items", { kind: "song", title: "Not copied yet", artists: ["Artist 42"], cues: { outMs: MINUTE } });

    const jingle = async (title: string, index: number): Promise<string> => {
      const id = await library("/items", { kind: "jingle", title, cues: { outMs: 5 * SECOND } });
      await giveAudio(id, index);
      return id;
    };
    timeSignal = await jingle("Time signal", 50);
    newsIntro = await jingle("News intro", 51);
    adsOpen = await jingle("Ads open", 52);
    spot = await library("/items", { kind: "spot", title: "Bakery spring", code: "CP1", cues: { outMs: 20 * SECOND } });
    await giveAudio(spot, 60);
    spotWithoutFile = await library("/items", {
      kind: "spot",
      title: "Bakery summer",
      code: "CP2",
      cues: { outMs: 20 * SECOND },
    });

    const programming = async (path: string, body: unknown): Promise<string> =>
      made(await at(main, programmer).send("POST", path, body));
    news = await programming("/feeds", {
      name: "News",
      kind: "news",
      expectedMs: 3 * MINUTE,
      introItemId: newsIntro,
      freshRule: "max_age",
      maxAgeMin: 45,
      fallback: "item",
      fallbackItemId: songs[0],
    });
    adBreak = await programming("/break-types", { name: "After the news", expectedMs: MINUTE, openItemId: adsOpen });
    const slot = { kind: "category", categoryIds: [hits] };
    const clock = await programming("/clocks", {
      name: "Day",
      elements: [
        { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
        { kind: "bulletin", feedId: news },
        { kind: "break", breakTypeId: adBreak },
        ...Array.from({ length: 22 }, () => slot),
      ],
    });
    const template = await programming("/day-templates", {
      name: "Every day",
      hours: Array.from({ length: 24 }, () => clock),
    });
    const week = await at(main, programmer).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);
    expect((await at(main, programmer).send("PUT", "/rules", NO_RULES)).status).toBe(200);

    // Tomorrow and the day after have a schedule; two spots stand in tomorrow's break of eight.
    const generated = await at(main, programmer).send("POST", "/schedule/generate", { from: day(1), days: 2 });
    expect(generated.status).toBe(200);
    for (const itemId of [spotWithoutFile, spot]) {
      made(
        await at(main, org.owner).send("POST", "/ads/placements", {
          hourStartsAt: new Date(hourAt(day(1), 8)).toISOString(),
          breakTypeId: adBreak,
          ordinal: 0,
          itemId,
        }),
      );
    }
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("the overview", () => {
    test("lists the seven days a box holds, with what each day's log has and lacks", async () => {
      const view = await overview();
      expect(view.settings).toEqual({ loudnessLufs: -18, peakCeilingDbtp: -1, emergencyCategoryId: null });
      expect(view.days.map((one) => one.date)).toEqual(Array.from({ length: 7 }, (_, offset) => day(offset)));
      expect(view.days.map((one) => one.version)).toEqual([1, 1, 1, 1, 1, 1, 1]);
      // Only tomorrow and the day after have a schedule.
      expect(view.days.map((one) => one.entries > 0)).toEqual([false, true, true, false, false, false, false]);
      // Per hour: the time signal, the news and 22 songs; tomorrow also a jingle and a spot.
      expect(view.days[1]?.entries).toBe(24 * 24 + 2);
      expect(view.days[2]?.entries).toBe(24 * 24);
      expect(view.days[1]?.problems).toEqual([
        {
          kind: "not_playable",
          reason: "no_audio",
          role: "spot",
          entryId: expect.stringMatching(/^sen_/),
          itemId: spotWithoutFile,
        },
      ]);
      expect(view.days[2]?.problems).toEqual([]);
    });

    test("counts every file once, whatever names it", async () => {
      const view = await overview();
      // 24 songs, the oldie and the loud song (emergency list), three jingles and one spot.
      expect(view.files.count).toBe(SONGS + 2 + 3 + 1);
      expect(view.days[2]?.files).toBe(SONGS + 2);
      expect(view.files.bytes).toBeGreaterThan(30 * 1000);
    });

    test("can be read by anyone who sees the station, and by nobody else", async () => {
      expect((await overview(viewer)).days).toHaveLength(7);
      expect((await at(main, elsewhere).get("/playout")).status).toBe(404);
      expect((await at(main, elsewhere).get(`/playout/days/${day(1)}`)).status).toBe(404);
      expect((await at(main, elsewhere).get("/playout/settings")).status).toBe(404);
      expect((await api.call("GET", `/api/orgs/${org.orgId}/stations/${main}/playout`)).status).toBe(401);
    });
  });

  describe("a day's log", () => {
    test("is the day as the contract says a box plays it", async () => {
      const published = await dayLog(day(1));
      const first = hoursOfDay(day(1), ZONE)[0]?.startsAt ?? 0;
      expect(published).toMatchObject({ date: day(1), version: 1 });
      expect(published.log).toMatchObject({
        stationId: main,
        date: day(1),
        version: 1,
        startsAt: new Date(first).toISOString(),
        endsAt: new Date(hourAt(day(2), 0)).toISOString(),
      });

      const [signal, bulletin, song] = published.log.entries;
      // The hour starts on the time signal, to the sample.
      expect(signal).toMatchObject({
        kind: "clip",
        start: { kind: "fixed", at: new Date(first).toISOString() },
        reserve: false,
        clip: { itemId: timeSignal, sha256: sha(50), cueInMs: 0, segueMs: 5000, cueOutMs: 5000, gainDb: 0 },
      });
      // The news may be 45 minutes old when it airs, five seconds into the hour; without a good
      // one the slot plays the station's fallback item, and the intro only goes with a bulletin.
      expect(bulletin).toEqual({
        kind: "bulletin",
        id: expect.stringMatching(/^sen_/),
        start: { kind: "follow" },
        reserve: false,
        feedId: news,
        expectedMs: 3 * MINUTE,
        freshFrom: new Date(first + 5 * SECOND - 45 * MINUTE).toISOString(),
        fallback: { kind: "clip", clip: expect.objectContaining({ itemId: songs[0] }) },
        intro: expect.objectContaining({ itemId: newsIntro, sha256: sha(51) }),
        outro: null,
      });
      // A song with its cue points as the library has them.
      expect(song).toMatchObject({
        kind: "clip",
        start: { kind: "follow" },
        clip: { cueInMs: 400, segueMs: 3 * MINUTE - 2000, cueOutMs: 3 * MINUTE, flipRight: false },
      });
    });

    test("opens a break up into its jingle and its spots, and leaves out a break without spots", async () => {
      const published = await dayLog(day(1));
      const schedule = ok(Schedule, await at(main, programmer).get(`/schedule?from=${day(1)}`));
      const breakOf = (hour: number): string =>
        schedule.hours.find((one) => one.hour === hour)?.entries.find((entry) => entry.kind === "break")?.id ?? "";
      const partsOf = (entryId: string) => published.log.entries.filter((entry) => entry.id.startsWith(`${entryId}:`));

      const eight = partsOf(breakOf(8));
      expect(eight.map((entry) => (entry.kind === "clip" ? entry.clip.itemId : null))).toEqual([adsOpen, spot]);
      expect(eight[0]?.id).toBe(`${breakOf(8)}:open`);
      expect(eight[1]?.id).toMatch(/^sen_[0-9a-z]{26}:apl_[0-9a-z]{26}$/);
      // The spot without a file is the day's one problem, under its break.
      expect(published.problems).toMatchObject([{ kind: "not_playable", role: "spot", entryId: breakOf(8) }]);
      // Nothing is booked at nine: the break is not in the log.
      expect(partsOf(breakOf(9))).toEqual([]);
    });

    test("names every file it needs, with its size", async () => {
      const published = await dayLog(day(1));
      expect(published.files).toContainEqual({ sha256: sha(60), sizeBytes: 1060 });
      expect(published.files).toContainEqual({ sha256: sha(51), sizeBytes: 1051 });
      const named = new Set<string>();
      for (const entry of published.log.entries) {
        if (entry.kind === "clip") {
          named.add(entry.clip.sha256);
          continue;
        }
        if (entry.intro) named.add(entry.intro.sha256);
        if (entry.fallback.kind === "clip") named.add(entry.fallback.clip.sha256);
      }
      expect(published.files.map((file) => file.sha256).toSorted(inOrder)).toEqual([...named].toSorted(inOrder));
    });

    test("keeps its version while nothing changes, however often it is asked for", async () => {
      const before = await dayLog(day(1));
      api.advance(10 * MINUTE);
      const after = await dayLog(day(1));
      expect(after).toEqual(before);
      expect(await versions()).toEqual([1, 1, 1, 1, 1, 1, 1]);
    });

    test("gets the next version when the schedule changes, and only that day does", async () => {
      const schedule = ok(Schedule, await at(main, programmer).get(`/schedule?from=${day(2)}`));
      const ten = schedule.hours.find((one) => one.hour === 10);
      const entry = ten?.entries.find((one) => one.kind === "item" && one.itemId !== timeSignal && !one.reserve);
      if (!entry) throw new Error("no song at ten");
      const swapped = await at(main, programmer).send("PATCH", `/schedule/entries/${entry.id}`, { itemId: loud });
      expect(swapped.status).toBe(200);

      const before = await dayLog(day(1));
      const published = await dayLog(day(2));
      expect(published.version).toBe(2);
      expect(published.log.version).toBe(2);
      expect(Date.parse(published.builtAt)).toBeGreaterThan(Date.parse(before.builtAt));
      // The loud song is turned down to the station's loudness.
      const clip = published.log.entries.find((one) => one.id === entry.id);
      expect(clip).toMatchObject({ kind: "clip", clip: { itemId: loud, sha256: sha(41), gainDb: -8.6 } });
      expect(await versions()).toEqual([1, 1, 2, 1, 1, 1, 1]);
    });

    test("gets the next version when a spot is booked or its file arrives", async () => {
      await giveAudio(spotWithoutFile, 61);
      const published = await dayLog(day(1));
      expect(published.version).toBe(2);
      expect(published.problems).toEqual([]);
      expect(published.files).toContainEqual({ sha256: sha(61), sizeBytes: 1061 });
      expect(await versions()).toEqual([1, 2, 2, 1, 1, 1, 1]);
    });

    test("outside the days a box holds is as it was last made, or not there", async () => {
      expect((await at(main, programmer).get(`/playout/days/${day(30)}`)).status).toBe(404);
      expect((await at(main, programmer).get(`/playout/days/${day(-30)}`)).status).toBe(404);
      expect((await at(main, programmer).get("/playout/days/2026-02-30")).status).toBe(404);
      expect((await at(main, programmer).get("/playout/days/tomorrow")).status).toBe(404);
      // Yesterday is still made: a box that was off overnight may be finishing it.
      expect((await dayLog(day(-1))).log.entries).toEqual([]);

      // Eight days on, what was tomorrow is long past: its log is still there to read, unchanged.
      const before = await dayLog(day(1));
      api.advance(8 * 24 * HOUR_MS);
      expect(await dayLog(before.date)).toEqual(before);
      api.advance(-8 * 24 * HOUR_MS);
    });
  });

  describe("the station's settings", () => {
    test("say how loud it plays: every clip's gain follows, and every day with audio gets a new version", async () => {
      const saved = await at(main, programmer).send("PUT", "/playout/settings", {
        loudnessLufs: -23,
        peakCeilingDbtp: -2,
        emergencyCategoryId: null,
      });
      expect(ok(Settings, saved)).toEqual({ loudnessLufs: -23, peakCeilingDbtp: -2, emergencyCategoryId: null });
      expect(ok(Settings, await at(main, viewer).get("/playout/settings")).loudnessLufs).toBe(-23);

      const published = await dayLog(day(2));
      const clip = published.log.entries.find((one) => one.kind === "clip" && one.clip.itemId === loud);
      expect(clip).toMatchObject({ clip: { gainDb: -13.6 } });
      // The days without a schedule have nothing a gain could change.
      expect(await versions()).toEqual([1, 2, 3, 1, 1, 1, 1]);
    });

    test("are the programmer's to change, and are checked", async () => {
      const body = { loudnessLufs: -18, peakCeilingDbtp: -1, emergencyCategoryId: null };
      expect((await at(main, viewer).send("PUT", "/playout/settings", body)).status).toBe(403);
      expect((await at(main, elsewhere).send("PUT", "/playout/settings", body)).status).toBe(404);
      for (const wrong of [
        { ...body, loudnessLufs: 0 },
        { ...body, peakCeilingDbtp: 3 },
        { ...body, emergencyCategoryId: "cat_00000000000000000000000000" },
        { ...body, emergencyCategoryId: songs[0] },
        { loudnessLufs: -18 },
      ]) {
        // oxlint-disable-next-line no-await-in-loop
        expect((await at(main, programmer).send("PUT", "/playout/settings", wrong)).status).toBe(400);
      }
      expect(ok(Settings, await at(main, programmer).get("/playout/settings")).loudnessLufs).toBe(-23);
    });

    test("every change is in the audit trail", async () => {
      const rows = await api.t.admin(
        "select before, after from audit_log where action = 'station_playout.update' and station_id = $1",
        [main],
      );
      expect(rows).toEqual([
        {
          before: { loudnessLufs: -18, peakCeilingDbtp: -1, emergencyCategoryId: null },
          after: { loudnessLufs: -23, peakCeilingDbtp: -2, emergencyCategoryId: null },
        },
      ]);
    });
  });

  describe("the emergency list", () => {
    test("is drawn from every song with a file that can play, the same all week", async () => {
      const view = await overview();
      expect(view.emergency.clips).toBe(SONGS + 2);
      expect(view.emergency.itemIds.toSorted()).toEqual([...songs, oldie, loud].toSorted());
      // Drawn, not listed: not in the order the songs were made.
      expect(view.emergency.itemIds).not.toEqual([...songs, oldie, loud]);
      expect((await overview()).emergency.itemIds).toEqual(view.emergency.itemIds);
    });

    test("comes from the station's own category when it names one", async () => {
      const saved = await at(main, programmer).send("PUT", "/playout/settings", {
        loudnessLufs: -23,
        peakCeilingDbtp: -2,
        emergencyCategoryId: oldies,
      });
      expect(saved.status).toBe(200);
      expect((await overview()).emergency.itemIds).toEqual([oldie]);
      // The second station still draws from everything.
      const other = ok(Overview, await at(second, elsewhere).get("/playout"));
      expect(other.emergency.clips).toBe(SONGS + 2);
      expect(other.days.map((one) => one.entries)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    });
  });

  describe("bulletins", () => {
    test("the newest of every feed is what a box holds", async () => {
      expect((await overview()).editions).toEqual([]);
      const sendIn = (text: string) =>
        api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
          cookie: programmer.cookie,
          bytes: new TextEncoder().encode(`audio ${text}`),
        });
      const first = await sendIn("news of seven");
      expect(first.status).toBe(201);
      const held = await overview();
      expect(held.editions).toEqual([
        { feedId: news, editionId: expect.stringMatching(/^edn_/), receivedAt: api.now().toISOString() },
      ]);
      const filesBefore = held.files.count;

      api.advance(HOUR_MS);
      expect((await sendIn("news of eight")).status).toBe(201);
      const after = await overview();
      expect(after.editions).toHaveLength(1);
      expect(after.editions[0]?.editionId).not.toBe(held.editions[0]?.editionId);
      expect(after.editions[0]?.receivedAt).toBe(api.now().toISOString());
      // One bulletin's file is swapped for another's.
      expect(after.files.count).toBe(filesBefore);
    });
  });

  describe("an item that is put away", () => {
    test("is not played where it was planned, and plays there again when it is brought back", async () => {
      const song = songs[5] ?? "";
      const before = await dayLog(day(2));
      const planned = placesOf(before, song);
      expect(planned.length).toBeGreaterThan(20);
      expect(before.problems).toEqual([]);

      await putAway(song, true);
      const without = await dayLog(day(2));
      expect(placesOf(without, song)).toEqual([]);
      expect(without.version).toBe(before.version + 1);
      expect(without.log.entries).toHaveLength(before.log.entries.length - planned.length);
      // Every place it stood in is named, and a box is no longer asked to hold its file.
      expect(without.problems).toEqual(
        planned.map((entryId) => ({ kind: "not_playable", reason: "archived", role: "item", entryId, itemId: song })),
      );
      expect(without.files.map((file) => file.sha256)).not.toContain(sha(5));
      // The schedule says the same of it, and no emergency list draws it.
      const schedule = ok(
        Schedule.extend({ problems: z.record(z.string(), z.string()) }),
        await at(main, programmer).get(`/schedule?from=${day(2)}`),
      );
      expect(schedule.problems).toEqual({ [song]: "archived" });
      const other = ok(Overview, await at(second, elsewhere).get("/playout"));
      expect(other.emergency.itemIds).not.toContain(song);
      expect(other.emergency.clips).toBe(SONGS + 1);

      await putAway(song, false);
      const back = await dayLog(day(2));
      expect(placesOf(back, song)).toEqual(planned);
      expect(back.problems).toEqual([]);
      expect(back.log.entries).toEqual(before.log.entries.map((entry) => ({ ...entry })));
      expect(back.version).toBe(before.version + 2);
    });

    test("is not played in a break it was booked in", async () => {
      const before = await dayLog(day(1));
      const [place] = placesOf(before, spot);
      expect(place).toBeDefined();
      const breakId = place?.split(":")[0] ?? "";
      const partsOf = (published: z.output<typeof Published>) =>
        published.log.entries.flatMap((entry) =>
          entry.kind === "clip" && entry.id.startsWith(`${breakId}:`) ? [entry.clip.itemId] : [],
        );
      expect(partsOf(before)).toEqual([adsOpen, spotWithoutFile, spot]);

      await putAway(spot, true);
      const without = await dayLog(day(1));
      expect(partsOf(without)).toEqual([adsOpen, spotWithoutFile]);
      expect(without.problems).toEqual([
        { kind: "not_playable", reason: "archived", role: "spot", entryId: breakId, itemId: spot },
      ]);
      // With its last spot put away, the break does not play at all.
      await putAway(spotWithoutFile, true);
      expect(partsOf(await dayLog(day(1)))).toEqual([]);

      await putAway(spot, false);
      await putAway(spotWithoutFile, false);
      const back = await dayLog(day(1));
      expect(partsOf(back)).toEqual([adsOpen, spotWithoutFile, spot]);
      expect(back.problems).toEqual([]);
    });
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
