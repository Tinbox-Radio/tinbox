import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { addDays, HOUR_MS, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Cues = z.object({
  inMs: z.number().nullable(),
  introMs: z.number().nullable(),
  outroMs: z.number().nullable(),
  segueMs: z.number().nullable(),
  outMs: z.number().nullable(),
  source: z.enum(["import", "analysis", "manual"]).nullable(),
});
const Item = z.object({
  id: z.string(),
  title: z.string(),
  cues: Cues.nullable(),
  lengthMs: z.number().nullable(),
  audio: z
    .object({
      id: z.string(),
      sha256: z.string(),
      bytes: z.number(),
      analysed: z.boolean(),
      durationMs: z.number().nullable(),
      faults: z.array(z.string()),
    })
    .nullable(),
  archived: z.boolean(),
});
const Given = z.object({ changed: z.boolean(), item: Item });
const Refused = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const Entry = z.object({
  id: z.string(),
  kind: z.enum(["item", "bulletin", "break"]),
  itemId: z.string().nullable(),
  offsetMs: z.number().nullable(),
  durationMs: z.number(),
  reserve: z.boolean(),
});
const Hour = z.object({ day: z.string(), hour: z.number(), revision: z.number(), entries: z.array(Entry) });
const Schedule = z.object({ hours: z.array(Hour) });
const Break = z.object({
  day: z.string(),
  hour: z.number(),
  lengthMs: z.number(),
  spots: z.array(z.object({ itemId: z.string(), durationMs: z.number().nullable() })),
});
const Breaks = z.object({ breaks: z.array(Break) });
const Saved = z.object({ id: z.string(), planning: z.array(z.object({ stationId: z.string(), planned: z.number() })) });

type HourOf = z.output<typeof Hour>;

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SONG_MS = 3 * MINUTE;
const SIGNAL_MS = 10 * SECOND;
const OPEN_MS = 5 * SECOND;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
/** What the pretend analyser measures in every file it takes for audio: 2 s, with these cue points. */
const MEASURED = { inMs: 199, introMs: null, outroMs: null, segueMs: 1640, outMs: 1798, source: "analysis" } as const;
const MEASURED_MS = 1640 - 199;

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

const ok = <T extends z.ZodType>(schema: T, reply: Reply): z.output<T> => {
  if (reply.status !== 200) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The hours of the day (0 to 23) allowed on every day of the week. */
const mask = (hours: readonly number[]): string =>
  Array.from({ length: 168 }, (_, index) => (hours.includes(index % 24) ? "1" : "0")).join("");

/** The entries that go on air follow each other without a gap, from the top of the hour. */
const laidOutWithoutGaps = (hour: HourOf): boolean => {
  let at = 0;
  for (const entry of hour.entries) {
    if (entry.reserve) continue;
    if (entry.offsetMs !== at) return false;
    at += entry.durationMs;
  }
  return true;
};

describe("audio sent in for an item of the library", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let programmer: Person;
  let viewer: Person;
  let stranger: Person;
  let today: string;
  let songs: string[];
  let adsOpen: string;
  let ready: string;
  let second: string;
  let waiting: string;
  let loose: string;
  let inTheHour: string;
  let hits: string;

  const library = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/library${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/library${path}`, { cookie: person.cookie, body }),
  });
  const station = (person: Person) => ({
    get: (path: string) => api.call("GET", `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: person.cookie, body }),
  });
  const ads = (method: string, path: string, body?: unknown) =>
    api.call(method, `/api/orgs/${org.orgId}/ads${path}`, { cookie: org.owner.cookie, body });

  /** Sends a file in as the item's audio, as the web app does. */
  const sendAudio = (
    itemId: string,
    content: string,
    options: { as?: Person; cues?: string; name?: string; headers?: Record<string, string> } = {},
  ) =>
    api.call(
      "PUT",
      `/api/orgs/${org.orgId}/library/items/${itemId}/audio${options.cues ? `?cues=${options.cues}` : ""}`,
      {
        cookie: (options.as ?? programmer).cookie,
        bytes: bytesOf(content),
        headers: { "x-file-name": encodeURIComponent(options.name ?? "audio.mp3"), ...options.headers },
      },
    );

  const newItem = async (body: Record<string, unknown>): Promise<string> =>
    made(await library(org.owner).send("POST", "/items", body));
  const itemOf = async (itemId: string) => ok(Item, await library(viewer).get(`/items/${itemId}`));
  const day = (offset: number): string => addDays(today, offset);
  const hourOf = async (of: string, hour: number): Promise<HourOf> => {
    const schedule = ok(Schedule, await station(viewer).get(`/schedule?from=${of}`));
    const found = schedule.hours.find((entry) => entry.hour === hour);
    if (!found) throw new Error(`no hour ${hour} on ${of}`);
    return found;
  };
  const breakOf = async (of: string, hour: number) => {
    const found = ok(Breaks, await station(org.owner).get(`/ads/breaks?from=${of}`)).breaks.find(
      (entry) => entry.hour === hour,
    );
    if (!found) throw new Error(`no break at ${hour} on ${of}`);
    return found;
  };
  /** How long the break of an hour is in the stored schedule. */
  const plannedBreakMs = async (of: string, hour: number): Promise<number | undefined> =>
    (await hourOf(of, hour)).entries.find((entry) => entry.kind === "break")?.durationMs;
  const audits = (itemId: string) =>
    api.t.admin("select before, after from audit_log where action = 'item.audio' and entity_id = $1 order by at", [
      itemId,
    ]);

  beforeAll(async () => {
    api = await createTestApp();
    // The tests count on today staying today: in the day's last two hours, the next day begins first.
    const midnight = hoursOfDay(addDays(wallTime(api.now().getTime(), ZONE).day, 1), ZONE)[0]?.startsAt ?? 0;
    const untilMidnight = midnight - api.now().getTime();
    if (untilMidnight < 2 * HOUR_MS) api.advance(untilMidnight + MINUTE);
    today = wallTime(api.now().getTime(), ZONE).day;

    org = await api.newOrg("quay");
    main = made(
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "main", slug: "main", timezone: ZONE },
      }),
    );
    programmer = await api.newMember(org, "programmer@quay.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@quay.test", [{ stationId: main, role: "viewer" }]);
    stranger = (await api.newOrg("elsewhere")).owner;

    hits = made(await library(org.owner).send("POST", "/categories", { name: "Hits" }));
    songs = [];
    for (let index = 0; index < 6; index++) {
      songs.push(
        await newItem({
          kind: "song",
          title: `Song ${index}`,
          artists: [`Artist ${index}`],
          categoryIds: [hits],
          cues: { outMs: SONG_MS },
        }),
      );
    }
    const signal = await newItem({ kind: "jingle", title: "Time signal", cues: { outMs: SIGNAL_MS } });
    adsOpen = await newItem({ kind: "jingle", title: "Ads open", cues: { outMs: OPEN_MS } });
    ready = await newItem({ kind: "spot", title: "Bakery spring", code: "CP1", cues: { outMs: 20 * SECOND } });
    second = await newItem({ kind: "spot", title: "Bakery summer", code: "CP2", cues: { outMs: 30 * SECOND } });
    // Booked before its audio came in: nothing says how long it is.
    waiting = await newItem({ kind: "spot", title: "Bike shop open day", code: "CP3" });
    loose = await newItem({ kind: "spot", title: "Station promo", code: "CP4", cues: { outMs: 15 * SECOND } });

    const programming = async (path: string, body: unknown): Promise<string> =>
      made(await station(org.owner).send("POST", path, body));
    inTheHour = await programming("/break-types", {
      name: "In the hour",
      expectedMs: 30 * SECOND,
      maxSpots: 3,
      openItemId: adsOpen,
    });
    const clock = await programming("/clocks", {
      name: "Day",
      elements: [
        { kind: "item", itemId: signal, start: { kind: "fixed", offsetMs: 0 } },
        { kind: "break", breakTypeId: inTheHour },
        ...Array.from({ length: 25 }, () => ({ kind: "category", categoryIds: [hits] })),
      ],
    });
    const template = await programming("/day-templates", {
      name: "Every day",
      hours: Array.from({ length: 24 }, () => clock),
    });
    const week = await station(org.owner).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);
    expect((await station(org.owner).send("PUT", "/rules", NO_RULES)).status).toBe(200);

    const bakery = made(await ads("POST", "/advertisers", { name: "Crumb and Crust", sectorId: null }));
    const bikes = made(await ads("POST", "/advertisers", { name: "Spoke and Saddle", sectorId: null }));
    for (const [itemId, advertiserId] of [
      [ready, bakery],
      [second, bakery],
      [waiting, bikes],
    ]) {
      expect((await ads("PUT", `/spots/${itemId}`, { advertiserId })).status).toBe(200);
    }
    const campaign = (name: string, advertiserId: string, itemIds: string[], hours: number[]) =>
      ads("POST", "/campaigns", {
        advertiserId,
        name,
        startsOn: day(1),
        endsOn: day(1),
        spots: itemIds.map((itemId) => ({ itemId })),
        rules: [{ stationId: main, spread: "every_hour", hours: mask(hours), breakTypeIds: null }],
      });
    // Tomorrow the bakery plays at eight and nine, the bike shop at ten and eleven.
    expect(Saved.parse((await campaign("Spring", bakery, [ready, second], [8, 9])).body).planning).toEqual([
      { stationId: main, planned: 2 },
    ]);
    // Its only spot has no length yet, so nothing of it is planned.
    expect(Saved.parse((await campaign("Open day", bikes, [waiting], [10, 11])).body).planning).toEqual([
      { stationId: main, planned: 0 },
    ]);
    // A spot nobody booked, put in tomorrow's break of two by hand.
    made(
      await station(org.owner).send("POST", "/ads/placements", {
        hourStartsAt: new Date((hoursOfDay(day(1), ZONE)[0]?.startsAt ?? 0) + 14 * HOUR_MS).toISOString(),
        breakTypeId: inTheHour,
        ordinal: 0,
        itemId: loose,
      }),
    );
    const generated = await station(org.owner).send("POST", "/schedule/generate", {
      from: day(0),
      days: 2,
      allowMissingAudio: true,
    });
    expect(generated.status).toBe(200);
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("the file", () => {
    test("becomes the item's audio: stored, measured, and an item without cue points gets the file's", async () => {
      const song = await newItem({ kind: "song", title: "Low Tide" });
      expect(await itemOf(song)).toMatchObject({ audio: null, cues: null, lengthMs: null });

      const reply = await sendAudio(song, "audio of low tide", { name: "Low Tide (radio edit).mp3" });
      const given = ok(Given, reply);
      expect(given.changed).toBe(true);
      const sha256 = given.item.audio?.sha256 ?? "";
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(given.item).toMatchObject({
        id: song,
        audio: { sha256, bytes: 17, analysed: true, durationMs: 2000 },
        cues: MEASURED,
        lengthMs: MEASURED_MS,
      });
      expect(await itemOf(song)).toEqual(given.item);
      // The file is in the organisation's store under its hash, for a box to fetch.
      expect(await api.store.size(org.orgId, sha256)).toBe(17);
      // Who gave it which file is in the audit trail, with the name the file had.
      expect(await audits(song)).toEqual([
        {
          before: { audio: null, cues: null, lengthMs: null },
          after: {
            audio: { id: given.item.audio?.id, sha256, bytes: 17 },
            cues: MEASURED,
            lengthMs: MEASURED_MS,
            fileName: "Low Tide (radio edit).mp3",
          },
        },
      ]);
    });

    test("sent again changes nothing, and is not measured again", async () => {
      const song = await newItem({ kind: "song", title: "Northbound" });
      const first = ok(Given, await sendAudio(song, "audio of northbound"));
      const measured = api.analysed.length;
      const again = ok(Given, await sendAudio(song, "audio of northbound"));
      expect(again).toEqual({ changed: false, item: first.item });
      expect(api.analysed).toHaveLength(measured);
      expect(await audits(song)).toHaveLength(1);
    });

    test("replaces the file the item had; cue points a person set stay unless the file's are asked for", async () => {
      const byHand = { inMs: 0, introMs: 300, outroMs: null, segueMs: null, outMs: 1500 };
      const song = await newItem({ kind: "song", title: "Salt and Neon", cues: byHand });
      const first = ok(Given, await sendAudio(song, "audio of salt and neon"));
      expect(first.item.cues).toEqual({ ...byHand, source: "manual" });
      expect(first.item.lengthMs).toBe(1500);

      const other = ok(Given, await sendAudio(song, "another recording of it"));
      expect(other.changed).toBe(true);
      expect(other.item.audio?.sha256).not.toBe(first.item.audio?.sha256);
      expect(other.item.cues).toEqual({ ...byHand, source: "manual" });

      // The same file once more, now with its own cue points: the marks made for the other recording go.
      const measured = ok(Given, await sendAudio(song, "another recording of it", { cues: "measure" }));
      expect(measured.changed).toBe(true);
      expect(measured.item.audio?.sha256).toBe(other.item.audio?.sha256);
      expect(measured.item.cues).toEqual(MEASURED);
      expect(measured.item.lengthMs).toBe(MEASURED_MS);
      expect(await audits(song)).toHaveLength(3);
    });

    test("with cue points made for a longer recording: the item is on air no longer than its file", async () => {
      const song = await newItem({ kind: "song", title: "Nora Quay", cues: { inMs: 500, outMs: 3 * MINUTE } });
      expect((await itemOf(song)).lengthMs).toBe(3 * MINUTE - 500);
      // The cue points stay as they were set, and the plan counts what a box will play.
      const given = ok(Given, await sendAudio(song, "a two second file")).item;
      expect(given.cues).toMatchObject({ inMs: 500, outMs: 3 * MINUTE, source: "manual" });
      expect(given.audio?.durationMs).toBe(2000);
      expect(given.lengthMs).toBe(1500);
    });

    test("that holds no audio, or nothing to hear, is refused and the item stays as it was", async () => {
      const song = await newItem({ kind: "song", title: "Glass Kites" });
      const page = await sendAudio(song, "<html><body>Not found</body></html>");
      expect(page.status).toBe(400);
      expect(Refused.parse(page.body).error).toEqual({
        code: "not_audio",
        message: "The file holds no audio that Tinbox can play.",
      });
      const quiet = await sendAudio(song, "silence, two minutes of it");
      expect(quiet.status).toBe(400);
      expect(Refused.parse(quiet.body).error).toEqual({
        code: "not_audio",
        message: "There is nothing to hear in the file.",
      });
      const empty = await sendAudio(song, "");
      expect(empty.status).toBe(400);
      expect(Refused.parse(empty.body).error.code).toBe("invalid_request");
      // Larger than any item's audio, by what the request says of itself: not read at all.
      const huge = await sendAudio(song, "audio", { headers: { "content-length": String(1025 * 1024 * 1024) } });
      expect(huge.status).toBe(400);
      expect(huge.body).toMatchObject({
        error: { issues: [{ message: "The file is larger than an item's audio can be (1 GB)." }] },
      });
      expect((await sendAudio(song, "audio", { cues: "guess" })).status).toBe(400);

      expect(await itemOf(song)).toMatchObject({ audio: null, cues: null });
      expect(await audits(song)).toEqual([]);
    });

    test("is taken from who may change the library, in their own organisation", async () => {
      const song = await newItem({ kind: "song", title: "Evening Tram" });
      expect((await sendAudio(song, "audio", { as: viewer })).status).toBe(403);
      expect((await sendAudio(song, "audio", { as: stranger })).status).toBe(404);
      expect((await sendAudio("itm_00000000000000000000000000", "audio")).status).toBe(404);
      expect((await sendAudio("not-an-item", "audio")).status).toBe(404);
      const nobody = await api.call("PUT", `/api/orgs/${org.orgId}/library/items/${song}/audio`, {
        bytes: bytesOf("audio"),
      });
      expect(nobody.status).toBe(401);
      expect((await itemOf(song)).audio).toBeNull();
      // An item that is put away takes a file all the same, and stays put away.
      expect((await library(programmer).send("PATCH", `/items/${song}`, { archived: true })).status).toBe(200);
      expect(ok(Given, await sendAudio(song, "audio of the evening tram")).item).toMatchObject({
        archived: true,
        lengthMs: MEASURED_MS,
      });
    });
  });

  describe("what the stations planned with the item follows", () => {
    test("a song with another length: the hours to come take it and are laid out again, a started hour stays", async () => {
      const [song] = songs;
      if (song === undefined) throw new Error("no song");
      const now = wallTime(api.now().getTime(), ZONE);
      const before = { started: await hourOf(day(0), now.hour), tomorrow: await hourOf(day(1), 12) };
      const playsOf = (hour: HourOf) => hour.entries.filter((entry) => entry.itemId === song);
      expect(playsOf(before.started).length).toBeGreaterThan(0);
      expect(playsOf(before.tomorrow).every((entry) => entry.durationMs === SONG_MS)).toBe(true);

      expect(ok(Given, await sendAudio(song, "a shorter edit of song 0", { cues: "measure" })).item.lengthMs).toBe(
        MEASURED_MS,
      );
      const after = { started: await hourOf(day(0), now.hour), tomorrow: await hourOf(day(1), 12) };
      expect(playsOf(after.tomorrow).length).toBe(playsOf(before.tomorrow).length);
      expect(playsOf(after.tomorrow).every((entry) => entry.durationMs === MEASURED_MS)).toBe(true);
      expect(laidOutWithoutGaps(after.tomorrow)).toBe(true);
      // A box fetches the hour again.
      expect(after.tomorrow.revision).toBeGreaterThan(before.tomorrow.revision);
      // What is on air was planned with the length the song had: it is not touched.
      expect(after.started).toEqual(before.started);
    });

    test("a booked spot that gets its file is planned at last, and its breaks play", async () => {
      expect((await breakOf(day(1), 10)).spots).toEqual([]);
      expect(await plannedBreakMs(day(1), 10)).toBe(0);

      expect(ok(Given, await sendAudio(waiting, "the bike shop's spot")).item.lengthMs).toBe(MEASURED_MS);
      for (const hour of [10, 11]) {
        // oxlint-disable-next-line no-await-in-loop
        expect(await breakOf(day(1), hour)).toMatchObject({
          lengthMs: OPEN_MS + MEASURED_MS,
          spots: [{ itemId: waiting, durationMs: MEASURED_MS }],
        });
        // oxlint-disable-next-line no-await-in-loop
        expect(await plannedBreakMs(day(1), hour)).toBe(OPEN_MS + MEASURED_MS);
        // oxlint-disable-next-line no-await-in-loop
        expect(laidOutWithoutGaps(await hourOf(day(1), hour))).toBe(true);
      }
      expect((await breakOf(day(1), 12)).spots).toEqual([]);
    });

    test("other cue points for a spot: the breaks that hold it take its length, booked or placed by hand", async () => {
      const spotsAt = async (hour: number) => (await breakOf(day(1), hour)).spots.map((spot) => spot.itemId);
      const lengthOf = (itemId: string) => (itemId === ready ? 25 * SECOND : 30 * SECOND);
      const cues = { outMs: 25 * SECOND };
      expect((await library(programmer).send("PATCH", `/items/${ready}`, { cues })).status).toBe(200);
      for (const hour of [8, 9]) {
        // oxlint-disable-next-line no-await-in-loop
        const [spot] = await spotsAt(hour);
        if (spot === undefined) throw new Error(`nothing planned at ${hour}`);
        // oxlint-disable-next-line no-await-in-loop
        expect((await breakOf(day(1), hour)).lengthMs).toBe(OPEN_MS + lengthOf(spot));
        // oxlint-disable-next-line no-await-in-loop
        expect(await plannedBreakMs(day(1), hour)).toBe(OPEN_MS + lengthOf(spot));
      }
      expect(new Set([...(await spotsAt(8)), ...(await spotsAt(9))])).toContain(ready);

      // No campaign plays this one: it stands where a person put it, and its break follows it too.
      expect(await plannedBreakMs(day(1), 14)).toBe(OPEN_MS + 15 * SECOND);
      const longer = { cues: { outMs: 40 * SECOND } };
      expect((await library(programmer).send("PATCH", `/items/${loose}`, longer)).status).toBe(200);
      expect((await breakOf(day(1), 14)).lengthMs).toBe(OPEN_MS + 40 * SECOND);
      expect(await plannedBreakMs(day(1), 14)).toBe(OPEN_MS + 40 * SECOND);
      expect(laidOutWithoutGaps(await hourOf(day(1), 14))).toBe(true);
    });

    test("a spot that is put away gives its plays to the campaign's other spot, and takes them back", async () => {
      const spotsAt = async (hour: number) => (await breakOf(day(1), hour)).spots.map((spot) => spot.itemId);
      const before = [await spotsAt(8), await spotsAt(9)];
      expect(before.flat()).toContain(ready);

      expect((await library(programmer).send("PATCH", `/items/${ready}`, { archived: true })).status).toBe(200);
      expect([await spotsAt(8), await spotsAt(9)]).toEqual([[second], [second]]);
      expect(await plannedBreakMs(day(1), 8)).toBe(OPEN_MS + 30 * SECOND);

      expect((await library(programmer).send("PATCH", `/items/${ready}`, { archived: false })).status).toBe(200);
      expect([await spotsAt(8), await spotsAt(9)]).toEqual(before);
    });

    test("other cue points for the tune that opens the breaks: every break that plays takes its length", async () => {
      const cues = { outMs: 8 * SECOND };
      expect((await library(programmer).send("PATCH", `/items/${adsOpen}`, { cues })).status).toBe(200);
      expect(await plannedBreakMs(day(1), 10)).toBe(8 * SECOND + MEASURED_MS);
      expect(await plannedBreakMs(day(1), 14)).toBe(8 * SECOND + 40 * SECOND);
      // A break without spots does not play, tune or not.
      expect(await plannedBreakMs(day(1), 12)).toBe(0);
      expect(laidOutWithoutGaps(await hourOf(day(1), 10))).toBe(true);
    });

    test("other cue points for the tune that opens a bulletin: the hours to come take the feed's length", async () => {
      const programming = async (path: string, body: unknown): Promise<string> =>
        made(await station(org.owner).send("POST", path, body));
      const news = await programming("/feeds", {
        name: "News",
        kind: "news",
        expectedMs: MINUTE,
        introItemId: adsOpen,
      });
      const clock = await programming("/clocks", {
        name: "With the news",
        elements: [
          { kind: "bulletin", feedId: news, start: { kind: "fixed", offsetMs: 0 } },
          ...Array.from({ length: 25 }, () => ({ kind: "category", categoryIds: [hits] })),
        ],
      });
      const template = await programming("/day-templates", {
        name: "News day",
        hours: Array.from({ length: 24 }, () => clock),
      });
      const special = await station(org.owner).send("PUT", `/special-days/${day(3)}`, { templateId: template });
      expect(special.status).toBe(200);
      const generated = await station(org.owner).send("POST", "/schedule/generate", {
        from: day(3),
        allowMissingAudio: true,
      });
      expect(generated.status).toBe(200);
      const bulletinMs = async (): Promise<number | undefined> =>
        (await hourOf(day(3), 12)).entries.find((entry) => entry.kind === "bulletin")?.durationMs;
      expect(await bulletinMs()).toBe(8 * SECOND + MINUTE);

      const cues = { outMs: 6 * SECOND };
      expect((await library(programmer).send("PATCH", `/items/${adsOpen}`, { cues })).status).toBe(200);
      expect(await bulletinMs()).toBe(6 * SECOND + MINUTE);
      expect(laidOutWithoutGaps(await hourOf(day(3), 12))).toBe(true);
    });

    test("a change that leaves the item's time on air as it was touches no hour", async () => {
      const before = await hourOf(day(1), 12);
      expect((await library(programmer).send("PATCH", `/items/${songs[1]}`, { year: 1999 })).status).toBe(200);
      expect(await hourOf(day(1), 12)).toEqual(before);
    });
  });

  test("nothing became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
