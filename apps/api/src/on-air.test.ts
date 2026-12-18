import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, TokenReply } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { HOUR_MS, hourStartAt, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Made = z.object({ box: Id, code: z.string() });
const Schedule = z.object({
  hours: z.array(
    z.object({
      startsAt: z.string(),
      entries: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(["item", "bulletin", "break"]),
          itemId: z.string().nullable(),
          reserve: z.boolean(),
          durationMs: z.number(),
        }),
      ),
    }),
  ),
});

const Kind = z.enum(["item", "bulletin", "break", "emergency", "other"]);
const Content = z.enum(["song", "jingle", "spot", "promo", "news", "weather", "other"]).nullable();
const Row = z.strictObject({
  entryId: z.string().nullable(),
  kind: Kind,
  content: Content,
  title: z.string().nullable(),
  artists: z.array(z.string()),
  category: z.string().nullable(),
  start: z.enum(["follow", "fixed", "soft"]).nullable(),
  reserve: z.boolean(),
  lengthMs: z.number().nullable(),
  state: z.enum(["played", "on_air", "queued", "skipped", "failed"]),
  note: z.enum(["fallback", "stale", "cut"]).nullable(),
  problem: z.enum(["archived", "no_audio", "bad_file", "no_length", "unknown_item"]).nullable(),
  plannedAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  playedMs: z.number().nullable(),
  expectedAt: z.string().nullable(),
});
const OnAir = z.strictObject({
  now: z.string(),
  box: z
    .strictObject({
      id: z.string(),
      name: z.string(),
      lastSeenAt: z.string().nullable(),
      heard: z.boolean(),
      audio: z.strictObject({ wanted: z.number(), missing: z.number(), at: z.string() }).nullable(),
    })
    .nullable(),
  current: z
    .strictObject({
      kind: Kind,
      part: z.string(),
      content: Content,
      title: z.string().nullable(),
      artists: z.array(z.string()),
      category: z.string().nullable(),
      of: z.string().nullable(),
      startedAt: z.string(),
      endsAt: z.string().nullable(),
      cut: z.boolean(),
      introMs: z.number().nullable(),
      audio: z.strictObject({ fileId: z.string(), fromMs: z.number(), untilMs: z.number().nullable() }).nullable(),
    })
    .nullable(),
  next: z.array(Row),
  hour: z.strictObject({ startsAt: z.string(), endsAt: z.string(), scheduled: z.boolean(), rows: z.array(Row) }),
});

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SONGS = 26;
/** A song on air: from where it starts to where the next one takes over. */
const SONG = 3 * MINUTE - 2000 - 400;
/** The slot the plan keeps for the news: three minutes of it and five seconds of intro. */
const NEWS = 3 * MINUTE + 5 * SECOND;
/** The bulletin that arrived, as the pretend analyser measures every file: far shorter than its slot. */
const BULLETIN = 1798 - 199;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };
const AGENT = "2027.1.0";
const OUTBOX = "0a1b2c3d4e5f6071";

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};

/** A clip as the box tells it when it goes on air. */
interface Went {
  kind: "on_air";
  at: string;
  entryId: string | null;
  part: string;
  itemId: string;
  editionId: string | null;
}

/** The same clip as the box tells it once it has left the air. */
const left = (clip: Went, playedMs: number, ending = "complete") => ({ ...clip, kind: "as_run", playedMs, ending });

/**
 * One hour at a station, as its box plays it and the cloud is told: the time signal, the news,
 * a break, a song without audio, an hour that runs short before the ident on the half hour, and
 * the last song cut by the hour after it.
 */
describe("what a station plays now", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let bare: string;
  let viewer: Person;
  let elsewhere: Person;
  let stranger: Person;
  /** The top of the hour looked at: the first one to start after the scene is made. */
  let H: number;
  let songs: string[];
  let oldie: string;
  let timeSignal: string;
  let ident: string;
  let newsIntro: string;
  let adsOpen: string;
  let spot: string;
  let placement: string;
  let edition: string;
  /** The entries of the hour looked at and of the hour after it, as the schedule has them. */
  let plan: z.output<typeof Schedule>["hours"][number]["entries"];
  let planAfter: typeof plan;
  let rack: string;
  let rackKey: ReturnType<typeof newBoxKey>;
  let token: string;
  let seq = 0;

  /** An instant so many milliseconds into the hour looked at. */
  const t = (ms: number): string => new Date(H + ms).toISOString();
  /** Moves the cloud's clock to so many milliseconds into the hour. */
  const moveTo = (ms: number): void => api.advance(H + ms - api.now().getTime());
  const entry = (index: number, of = plan): string => of[index]?.id ?? "";
  const itemOf = (index: number, of = plan): string => of[index]?.itemId ?? "";
  /** What the library calls a song of the scene. */
  /** Where a clip lies in the file it plays, as the On air answer says it. */
  const fileOf = async (table: "item" | "feed_edition", id: string, fromMs: number, untilMs: number) => {
    const [row] = await api.t.admin(`select media_file_id from ${table} where id = $1`, [id]);
    return { fileId: String(row?.["media_file_id"]), fromMs, untilMs };
  };

  const song = (itemId: string) => {
    const index = songs.indexOf(itemId);
    return { title: `Song ${String(index)}`, artists: [`Artist ${String(index)}`] };
  };

  const look = async (person: Person = viewer, station: string = main) => {
    const reply = await api.call("GET", `/api/orgs/${org.orgId}/stations/${station}/on-air`, { cookie: person.cookie });
    expect(reply.status).toBe(200);
    return OnAir.parse(reply.body);
  };

  const went = (
    ms: number,
    entryId: string | null,
    itemId: string,
    part = "clip",
    editionId: string | null = null,
  ): Went => ({ kind: "on_air", at: t(ms), entryId, part, itemId, editionId });
  /** A clip that played to its end: the two things a box says of it. */
  const played = (ms: number, entryId: string | null, itemId: string, playedMs: number, part = "clip") => {
    const clip = went(ms, entryId, itemId, part);
    return [clip, left(clip, playedMs)];
  };
  /** Sends what the box says, numbered the way its outbox numbers. */
  const tell = async (as: string, boxId: string, entries: readonly object[]): Promise<void> => {
    const numbered = entries.map((told) => {
      seq += 1;
      return { ...told, seq };
    });
    const reply = await api.box("POST", "/outbox", {
      token: as,
      body: { boxId, outboxId: OUTBOX, sentAt: api.now().toISOString(), entries: numbered },
    });
    expect(reply.status).toBe(200);
  };
  const says = (...entries: object[]): Promise<void> => tell(token, rack, entries);

  /** Signs in as a box, the way it does again before its token runs out. */
  const signIn = async (boxId: string, key: ReturnType<typeof newBoxKey>): Promise<string> => {
    const { nonce } = Challenge.parse(await (await api.box("POST", "/challenge", { body: { boxId } })).json());
    const reply = await api.box("POST", "/token", {
      body: { boxId, nonce, signature: key.sign(boxId, nonce), agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  /** Makes a box at the main station and signs in as it. */
  const newBox = async (name: string) => {
    const reply = await api.call("POST", `/api/orgs/${org.orgId}/stations/${main}/boxes`, {
      cookie: org.owner.cookie,
      body: { name },
    });
    expect(reply.status).toBe(201);
    const { box, code } = Made.parse(reply.body);
    const key = newBoxKey();
    const enrolled = await api.box("POST", "/enrol", { body: { code, publicKey: key.publicKey, agentVersion: AGENT } });
    expect(enrolled.status).toBe(200);
    return { id: box.id, key, token: await signIn(box.id, key) };
  };

  beforeAll(async () => {
    api = await createTestApp();
    // Everything is planned before the hour starts: an hour that has started is not planned again.
    H = hourStartAt(api.now().getTime(), ZONE) + HOUR_MS;
    org = await api.newOrg("tide");
    stranger = (await api.newOrg("reef")).owner;
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    bare = await station("bare");
    viewer = await api.newMember(org, "viewer@tide.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = await api.newMember(org, "elsewhere@tide.test", [{ stationId: bare, role: "admin" }]);

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    /** Audio for an item, as the ingest leaves it. */
    const giveAudio = async (itemId: string, index: number): Promise<void> => {
      const id = newId("media");
      await api.t.admin(
        `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, duration_ms, faults)
         values ($1, $2, $3, $4, '{}'::jsonb, 1, now(), 200000, '{}')`,
        [id, org.orgId, index.toString(16).padStart(64, "0"), 1000 + index],
      );
      await api.t.admin("update item set media_file_id = $1 where id = $2", [id, itemId]);
    };
    const withAudio = async (index: number, body: unknown): Promise<string> => {
      const id = await library("/items", body);
      await giveAudio(id, index);
      return id;
    };
    const hits = await library("/categories", { name: "Hits" });
    // Every song is gold too: a slot that asks for hits still says "Hits".
    const gold = await library("/categories", { name: "Gold" });
    const oldies = await library("/categories", { name: "Oldies" });
    songs = [];
    for (let index = 0; index < SONGS; index++) {
      songs.push(
        await withAudio(index + 1, {
          kind: "song",
          title: `Song ${String(index)}`,
          artists: [`Artist ${String(index)}`],
          categoryIds: [gold, hits],
          cues: { inMs: 400, introMs: 12_400, segueMs: 3 * MINUTE - 2000, outMs: 3 * MINUTE },
        }),
      );
    }
    const notCopied = await library("/items", {
      kind: "song",
      title: "Not copied yet",
      artists: ["Artist 90"],
      categoryIds: [hits],
      cues: { outMs: MINUTE },
    });
    // In no clock: it plays only from the emergency list.
    oldie = await withAudio(40, {
      kind: "song",
      title: "Oldie",
      artists: ["Artist 40"],
      categoryIds: [oldies],
      cues: { outMs: 3 * MINUTE },
    });
    const jingle = (title: string, index: number): Promise<string> =>
      withAudio(index, { kind: "jingle", title, cues: { outMs: 5 * SECOND } });
    timeSignal = await jingle("Time signal", 50);
    ident = await jingle("Station ident", 51);
    newsIntro = await jingle("News intro", 52);
    adsOpen = await jingle("Ads open", 53);
    spot = await withAudio(60, { kind: "spot", title: "Bakery spring", code: "CP1", cues: { outMs: 20 * SECOND } });

    const atMain = (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${main}${path}`, { cookie: org.owner.cookie, body });
    const news = made(
      await atMain("POST", "/feeds", { name: "News", kind: "news", expectedMs: 3 * MINUTE, introItemId: newsIntro }),
    );
    const adBreak = made(
      await atMain("POST", "/break-types", { name: "After the news", expectedMs: MINUTE, openItemId: adsOpen }),
    );
    const slot = { kind: "category", categoryIds: [hits] };
    const clock = made(
      await atMain("POST", "/clocks", {
        name: "Day",
        elements: [
          { kind: "item", itemId: timeSignal, start: { kind: "fixed", offsetMs: 0 } },
          { kind: "bulletin", feedId: news },
          { kind: "break", breakTypeId: adBreak },
          ...Array.from({ length: 10 }, () => slot),
          { kind: "item", itemId: ident, start: { kind: "fixed", offsetMs: 30 * MINUTE } },
          ...Array.from({ length: 12 }, () => slot),
        ],
      }),
    );
    const template = made(
      await atMain("POST", "/day-templates", { name: "Every day", hours: Array.from({ length: 24 }, () => clock) }),
    );
    expect((await atMain("PUT", "/week", { days: Array.from({ length: 7 }, () => template) })).status).toBe(200);
    expect((await atMain("PUT", "/rules", NO_RULES)).status).toBe(200);
    const today = wallTime(api.now().getTime(), ZONE).day;
    expect((await atMain("POST", "/schedule/generate", { from: today, days: 2 })).status).toBe(200);
    const entriesAt = async (startsAt: number) => {
      const read = await atMain("GET", `/schedule?from=${today}&days=2`);
      expect(read.status).toBe(200);
      return Schedule.parse(read.body).hours.find((hour) => Date.parse(hour.startsAt) === startsAt)?.entries ?? [];
    };
    // Someone puts a song in the hour whose audio has not been copied in: no box can play it.
    const second = (await entriesAt(H))[4]?.id ?? "";
    expect((await atMain("PATCH", `/schedule/entries/${second}`, { itemId: notCopied })).status).toBe(200);
    // One spot in the hour's break, and a bulletin that has arrived.
    placement = made(
      await atMain("POST", "/ads/placements", {
        hourStartsAt: new Date(H).toISOString(),
        breakTypeId: adBreak,
        ordinal: 0,
        itemId: spot,
      }),
    );
    const sent = await api.call("PUT", `/api/orgs/${org.orgId}/stations/${main}/bulletins/${news}/edition`, {
      cookie: org.owner.cookie,
      bytes: new TextEncoder().encode("audio news of the hour"),
    });
    expect(sent.status).toBe(201);
    edition = z.object({ edition: Id }).parse(sent.body).edition.id;

    plan = await entriesAt(H);
    planAfter = await entriesAt(H + HOUR_MS);

    moveTo(0);
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("the scene is the hour these tests tell of", () => {
    const kinds = [
      "item" as const,
      "bulletin" as const,
      "break" as const,
      ...Array.from({ length: 10 }, () => "item" as const),
      // The ident, and the twelve songs after it.
      ...Array.from({ length: 13 }, () => "item" as const),
    ];
    expect(plan.map((one) => one.kind)).toEqual(kinds);
    expect(planAfter.map((one) => one.kind)).toEqual(kinds);
    // The last song would start after the hour has ended: it stands in reserve.
    expect(plan.flatMap((one, index) => (one.reserve ? [index] : []))).toEqual([25]);
    // The hour after has no spots: its break stands in reserve too.
    expect(planAfter.flatMap((one, index) => (one.reserve ? [index] : []))).toEqual([2, 25]);
    expect(plan.slice(0, 5).map((one) => one.durationMs)).toEqual([5 * SECOND, NEWS, 25 * SECOND, SONG, MINUTE]);
    expect(itemOf(13)).toBe(ident);
  });

  test("an hour without a schedule, at a station without a box, is empty and says so", async () => {
    expect(await look(elsewhere, bare)).toEqual({
      now: t(0),
      box: null,
      current: null,
      next: [],
      hour: { startsAt: t(0), endsAt: t(HOUR_MS), scheduled: false, rows: [] },
    });
  });

  test("the hour's plan is what is expected, as long as no box says otherwise", async () => {
    const seen = await look();
    expect(seen).toMatchObject({ now: t(0), box: null, current: null });
    expect(seen.hour).toMatchObject({ startsAt: t(0), endsAt: t(HOUR_MS), scheduled: true });
    expect(seen.hour.rows.map((row) => row.entryId)).toEqual(plan.map((one) => one.id));
    expect(new Set(seen.hour.rows.map((row) => row.state))).toEqual(new Set(["queued"]));
    const queued = {
      state: "queued" as const,
      note: null,
      problem: null,
      startedAt: null,
      playedMs: null,
      reserve: false,
    };
    expect(seen.hour.rows[0]).toEqual({
      ...queued,
      entryId: entry(0),
      kind: "item",
      content: "jingle",
      title: "Time signal",
      artists: [],
      category: null,
      start: "fixed",
      lengthMs: 5 * SECOND,
      plannedAt: t(0),
      expectedAt: t(0),
    });
    expect(seen.hour.rows[1]).toEqual({
      ...queued,
      entryId: entry(1),
      kind: "bulletin",
      content: "news",
      title: "News",
      artists: [],
      category: null,
      start: "follow",
      lengthMs: NEWS,
      plannedAt: t(5 * SECOND),
      expectedAt: t(5 * SECOND),
    });
    const afterNews = 5 * SECOND + NEWS;
    expect(seen.hour.rows[2]).toEqual({
      ...queued,
      entryId: entry(2),
      kind: "break",
      content: "spot",
      title: "After the news",
      artists: [],
      category: null,
      start: "follow",
      lengthMs: 25 * SECOND,
      plannedAt: t(afterNews),
      expectedAt: t(afterNews),
    });
    // A song says who sings it, and its category is the one the clock asked for.
    expect(seen.hour.rows[3]).toEqual({
      ...queued,
      ...song(itemOf(3)),
      entryId: entry(3),
      kind: "item",
      content: "song",
      category: "Hits",
      start: "follow",
      lengthMs: SONG,
      plannedAt: t(afterNews + 25 * SECOND),
      expectedAt: t(afterNews + 25 * SECOND),
    });
    // The song without audio is planned, and not expected: no box is given it.
    expect(seen.hour.rows[4]).toEqual({
      ...queued,
      entryId: entry(4),
      kind: "item",
      content: "song",
      title: "Not copied yet",
      artists: ["Artist 90"],
      category: "Hits",
      start: "follow",
      lengthMs: MINUTE,
      problem: "no_audio",
      plannedAt: t(afterNews + 25 * SECOND + SONG),
      expectedAt: null,
    });
    // So the song after it comes a minute before the plan has it.
    expect(seen.hour.rows[5]).toMatchObject({
      plannedAt: t(afterNews + 25 * SECOND + SONG + MINUTE),
      expectedAt: t(afterNews + 25 * SECOND + SONG),
    });
    expect(seen.hour.rows[13]).toMatchObject({
      title: "Station ident",
      start: "fixed",
      plannedAt: t(30 * MINUTE),
      expectedAt: t(30 * MINUTE),
    });
    expect(seen.hour.rows[25]).toMatchObject({ reserve: true, plannedAt: null, expectedAt: null, state: "queued" });
    expect(seen.next).toEqual(seen.hour.rows.slice(0, 3));
  });

  test("a box that has said nothing yet is heard, and nothing is on air", async () => {
    const box = await newBox("Rack at the mast");
    rack = box.id;
    rackKey = box.key;
    token = box.token;
    const seen = await look();
    expect(seen.box).toEqual({ id: rack, name: "Rack at the mast", lastSeenAt: t(0), heard: true, audio: null });
    expect(seen.current).toBeNull();
    expect(new Set(seen.hour.rows.map((row) => row.state))).toEqual(new Set(["queued"]));
  });

  test("a new box says how far it is in fetching what it plays, which is why it is silent", async () => {
    const reading = (metric: string, value: number) => ({ kind: "reading", at: t(500), source: "box", metric, value });
    await says(reading("audio_files_wanted", 840), reading("audio_files_missing", 528));
    expect((await look()).box?.audio).toEqual({ wanted: 840, missing: 528, at: t(500) });
  });

  test("the clip the box says went on air is on air, with its end and what comes after it", async () => {
    moveTo(2 * SECOND);
    // The box's "at" is the clip's first frame, seven tenths of a second into the hour.
    await says(went(700, entry(0), timeSignal));
    const seen = await look();
    expect(seen.now).toBe(t(2 * SECOND));
    expect(seen.box).toMatchObject({ lastSeenAt: t(2 * SECOND), heard: true });
    expect(seen.current).toEqual({
      kind: "item",
      part: "clip",
      content: "jingle",
      title: "Time signal",
      artists: [],
      category: null,
      of: null,
      startedAt: t(700),
      endsAt: t(5700),
      cut: false,
      introMs: null,
      audio: await fileOf("item", timeSignal, 0, 5 * SECOND),
    });
    expect(seen.hour.rows[0]).toMatchObject({ state: "on_air", startedAt: t(700), playedMs: null, expectedAt: null });
    expect(seen.next.map((row) => [row.title, row.expectedAt])).toEqual([
      ["News", t(5700)],
      ["After the news", t(5700 + NEWS)],
      [song(itemOf(3)).title, t(5700 + NEWS + 25 * SECOND)],
    ]);
  });

  test("a bulletin is on air from its intro; the bulletin itself goes by its feed's name", async () => {
    moveTo(6 * SECOND);
    const intro = went(5700, entry(1), newsIntro, "intro");
    await says(left(went(700, entry(0), timeSignal), 5 * SECOND), intro);
    const opening = await look();
    expect(opening.hour.rows[0]).toMatchObject({ state: "played", startedAt: t(700), playedMs: 5 * SECOND });
    expect(opening.current).toEqual({
      kind: "bulletin",
      part: "intro",
      content: "jingle",
      title: "News intro",
      artists: [],
      category: null,
      of: "News",
      startedAt: t(5700),
      endsAt: t(10_700),
      cut: false,
      introMs: null,
      audio: await fileOf("item", newsIntro, 0, 5 * SECOND),
    });
    expect(opening.hour.rows[1]).toMatchObject({
      kind: "bulletin",
      title: "News",
      state: "on_air",
      startedAt: t(5700),
    });
    // What follows waits for the length the plan gave the news.
    expect(opening.next[0]).toMatchObject({ title: "After the news", expectedAt: t(5700 + NEWS) });

    moveTo(11 * SECOND);
    await says(left(intro, 5 * SECOND), went(10_700, entry(1), edition, "bulletin", edition));
    const reading = await look();
    expect(reading.current).toEqual({
      kind: "bulletin",
      part: "bulletin",
      content: "news",
      title: "News",
      artists: [],
      category: null,
      of: null,
      startedAt: t(10_700),
      endsAt: t(10_700 + BULLETIN),
      cut: false,
      introMs: null,
      // The pretend analyser hears the bulletin start at 0.199 s.
      audio: await fileOf("feed_edition", edition, 199, 199 + BULLETIN),
    });
    expect(reading.hour.rows[1]).toMatchObject({ state: "on_air", startedAt: t(5700), playedMs: null });
    // The bulletin that arrived is short: the break comes when it has been read.
    expect(reading.next[0]).toMatchObject({ title: "After the news", expectedAt: t(10_700 + BULLETIN) });
  });

  test("a break is on air by its clips, each under the break's name", async () => {
    const opensAt = 10_700 + BULLETIN;
    moveTo(13 * SECOND);
    const open = went(opensAt, `${entry(2)}:open`, adsOpen);
    await says(left(went(10_700, entry(1), edition, "bulletin", edition), BULLETIN), open);
    const opening = await look();
    expect(opening.hour.rows[1]).toMatchObject({
      state: "played",
      note: null,
      startedAt: t(5700),
      playedMs: 5 * SECOND + BULLETIN,
    });
    expect(opening.current).toMatchObject({
      kind: "break",
      part: "clip",
      title: "Ads open",
      of: "After the news",
      startedAt: t(opensAt),
      endsAt: t(opensAt + 5 * SECOND),
    });
    expect(opening.hour.rows[2]).toMatchObject({ kind: "break", title: "After the news", state: "on_air" });
    // The song after the break waits for all of it, not for the tune that opens it.
    expect(opening.next[0]).toMatchObject({ ...song(itemOf(3)), expectedAt: t(opensAt + 25 * SECOND) });

    moveTo(18 * SECOND);
    await says(left(open, 5 * SECOND), went(opensAt + 5 * SECOND, `${entry(2)}:${placement}`, spot));
    // Anyone who sees the station sees which spot plays: its title, never whose it is.
    expect((await look()).current).toEqual({
      kind: "break",
      part: "clip",
      content: "spot",
      title: "Bakery spring",
      artists: [],
      category: null,
      of: "After the news",
      startedAt: t(opensAt + 5 * SECOND),
      endsAt: t(opensAt + 25 * SECOND),
      cut: false,
      introMs: null,
      audio: await fileOf("item", spot, 0, 20 * SECOND),
    });
  });

  /** When the first song of the hour went on air. */
  const firstSong = 10_700 + BULLETIN + 25 * SECOND;

  test("a song on air says who sings it, its category and how long its intro is", async () => {
    moveTo(40 * SECOND);
    await says(
      left(went(firstSong - 20 * SECOND, `${entry(2)}:${placement}`, spot), 20 * SECOND),
      went(firstSong, entry(3), itemOf(3)),
    );
    const seen = await look();
    expect(seen.hour.rows[2]).toMatchObject({
      state: "played",
      startedAt: t(10_700 + BULLETIN),
      playedMs: 25 * SECOND,
    });
    expect(seen.current).toEqual({
      ...song(itemOf(3)),
      kind: "item",
      part: "clip",
      content: "song",
      category: "Hits",
      of: null,
      startedAt: t(firstSong),
      endsAt: t(firstSong + SONG),
      cut: false,
      introMs: 12 * SECOND,
      // From its cue in to where the next takes over.
      audio: await fileOf("item", itemOf(3), 400, 400 + SONG),
    });
    // The song without audio is not what comes next.
    expect(seen.hour.rows[4]).toMatchObject({ state: "queued", problem: "no_audio", expectedAt: null });
    expect(seen.next[0]).toMatchObject({ entryId: entry(5), expectedAt: t(firstSong + SONG) });
  });

  test("a box that was silent for more than a minute is not heard; what it last said still shows", async () => {
    moveTo(100 * SECOND);
    expect((await look()).box).toMatchObject({ lastSeenAt: t(40 * SECOND), heard: true });
    moveTo(100 * SECOND + 1);
    const seen = await look();
    expect(seen.box).toMatchObject({ lastSeenAt: t(40 * SECOND), heard: false });
    expect(seen.current).toMatchObject({ ...song(itemOf(3)), startedAt: t(firstSong) });
  });

  test("an entry the box was not given is passed over, and a clip that broke without a sound has failed", async () => {
    const second = firstSong + SONG;
    moveTo(second + 3 * SECOND);
    await says(
      left(went(firstSong, entry(3), itemOf(3)), SONG),
      // The file of the next song broke on the box: it says so and goes on.
      left(went(second, entry(5), itemOf(5)), 0, "failed"),
      went(second, entry(6), itemOf(6)),
    );
    const seen = await look();
    expect(seen.box?.heard).toBe(true);
    expect(seen.hour.rows.slice(3, 7).map((row) => [row.state, row.problem, row.playedMs])).toEqual([
      ["played", null, SONG],
      ["skipped", "no_audio", null],
      ["failed", null, 0],
      ["on_air", null, null],
    ]);
    expect(seen.current).toMatchObject({ ...song(itemOf(6)), startedAt: t(second), endsAt: t(second + SONG) });
  });

  /** When the songs before the ident had played out: the six after the one that broke. */
  const ranShort = firstSong + SONG + 7 * SONG;

  test("an hour that runs short plays the emergency list: a row for every clip of it", async () => {
    const second = firstSong + SONG;
    moveTo(ranShort + 3 * MINUTE + 2 * SECOND);
    await says(
      left(went(second, entry(6), itemOf(6)), SONG),
      ...Array.from({ length: 6 }, (_, index) =>
        played(second + (index + 1) * SONG, entry(7 + index), itemOf(7 + index), SONG),
      ).flat(),
      ...played(ranShort, null, oldie, 3 * MINUTE, "filler"),
      went(ranShort + 3 * MINUTE, null, oldie, "filler"),
    );
    const seen = await look();
    expect(seen.hour.rows.slice(6, 13).map((row) => row.state)).toEqual(Array.from({ length: 7 }, () => "played"));
    // What the plan did not hold stands where it aired: after the last song, before the ident.
    const spare = {
      entryId: null,
      kind: "emergency",
      content: "song",
      title: "Oldie",
      artists: ["Artist 40"],
      category: "Oldies",
      start: null,
      reserve: false,
      lengthMs: null,
      note: null,
      problem: null,
      plannedAt: null,
      expectedAt: null,
    };
    expect(seen.hour.rows.slice(13, 16)).toEqual([
      { ...spare, state: "played", startedAt: t(ranShort), playedMs: 3 * MINUTE },
      { ...spare, state: "on_air", startedAt: t(ranShort + 3 * MINUTE), playedMs: null },
      expect.objectContaining({
        entryId: entry(13),
        title: "Station ident",
        state: "queued",
        expectedAt: t(30 * MINUTE),
      }),
    ]);
    expect(seen.hour.rows).toHaveLength(plan.length + 2);
    // The ident is fixed on the half hour: it cuts the clip on air, and the screen can say so.
    expect(seen.current).toEqual({
      kind: "emergency",
      part: "filler",
      content: "song",
      title: "Oldie",
      artists: ["Artist 40"],
      category: "Oldies",
      of: null,
      startedAt: t(ranShort + 3 * MINUTE),
      endsAt: t(30 * MINUTE),
      cut: true,
      introMs: null,
      // The file as the clip would play it whole: the fixed start cuts it, not its file.
      audio: await fileOf("item", oldie, 0, 3 * MINUTE),
    });
    expect(seen.next.map((row) => [row.entryId, row.expectedAt])).toEqual([
      [entry(13), t(30 * MINUTE)],
      [entry(14), t(30 * MINUTE + 5 * SECOND)],
      [entry(15), t(30 * MINUTE + 5 * SECOND + SONG)],
    ]);
  });

  test("only the box on air is believed", async () => {
    const spare = await newBox("Spare");
    await tell(spare.token, spare.id, [went(ranShort + 3 * MINUTE + SECOND, entry(20), itemOf(20))]);
    const seen = await look();
    expect(seen.box).toMatchObject({ id: rack, name: "Rack at the mast" });
    expect(seen.current).toMatchObject({ kind: "emergency", title: "Oldie" });
    expect(seen.hour.rows[22]).toMatchObject({ entryId: entry(20), state: "queued" });
  });

  /** When the last song of the hour that is not in reserve went on air. */
  const lastSong = 30 * MINUTE + 5 * SECOND + 10 * SONG;

  test("the hour's last song is cut by the hour after it, which is what comes next", async () => {
    moveTo(lastSong + 4 * SECOND);
    // A token lasts fifty minutes: the box has signed in again since.
    token = await signIn(rack, rackKey);
    await says(
      left(went(ranShort + 3 * MINUTE, null, oldie, "filler"), 30 * MINUTE - (ranShort + 3 * MINUTE), "trimmed"),
      ...played(30 * MINUTE, entry(13), ident, 5 * SECOND),
      ...Array.from({ length: 10 }, (_, index) =>
        played(30 * MINUTE + 5 * SECOND + index * SONG, entry(14 + index), itemOf(14 + index), SONG),
      ).flat(),
      went(lastSong, entry(24), itemOf(24)),
    );
    const seen = await look();
    // The second clip of the emergency list was cut by the ident.
    expect(seen.hour.rows[14]).toMatchObject({
      kind: "emergency",
      state: "played",
      note: "cut",
      playedMs: 30 * MINUTE - (ranShort + 3 * MINUTE),
    });
    expect(seen.hour.rows[15]).toMatchObject({ title: "Station ident", state: "played", startedAt: t(30 * MINUTE) });
    expect(seen.current).toMatchObject({
      ...song(itemOf(24)),
      startedAt: t(lastSong),
      endsAt: t(HOUR_MS),
      cut: true,
    });
    expect(seen.hour.rows.at(-1)).toMatchObject({
      entryId: entry(25),
      reserve: true,
      state: "queued",
      expectedAt: null,
    });
    // The hour after: its time signal on the hour, the news, and a song. Its break has no spots.
    expect(seen.next.map((row) => [row.entryId, row.title, row.plannedAt, row.expectedAt])).toEqual([
      [entry(0, planAfter), "Time signal", t(HOUR_MS), t(HOUR_MS)],
      [entry(1, planAfter), "News", t(HOUR_MS + 5 * SECOND), t(HOUR_MS + 5 * SECOND)],
      [
        entry(3, planAfter),
        song(itemOf(3, planAfter)).title,
        t(HOUR_MS + 5 * SECOND + NEWS),
        t(HOUR_MS + 5 * SECOND + NEWS),
      ],
    ]);
  });

  test("when the hour turns, the hour after is the one shown", async () => {
    moveTo(HOUR_MS + 2 * SECOND);
    await says(
      left(went(lastSong, entry(24), itemOf(24)), HOUR_MS - lastSong, "trimmed"),
      went(HOUR_MS, entry(0, planAfter), timeSignal),
    );
    const seen = await look();
    expect(seen.hour).toMatchObject({ startsAt: t(HOUR_MS), endsAt: t(2 * HOUR_MS), scheduled: true });
    // What ended in the hour before is no row of this one.
    expect(seen.hour.rows.map((row) => row.entryId)).toEqual(planAfter.map((one) => one.id));
    expect(seen.hour.rows.map((row) => row.state)).toEqual([
      "on_air" as const,
      ...Array.from({ length: 25 }, () => "queued" as const),
    ]);
    expect(seen.current).toMatchObject({
      title: "Time signal",
      startedAt: t(HOUR_MS),
      endsAt: t(HOUR_MS + 5 * SECOND),
    });
    expect(seen.next.map((row) => row.title)).toEqual([
      "News",
      song(itemOf(3, planAfter)).title,
      song(itemOf(4, planAfter)).title,
    ]);
  });

  test("anyone who sees the station may read it, and nobody else learns that it is there", async () => {
    const path = `/api/orgs/${org.orgId}/stations/${main}/on-air`;
    expect((await api.call("GET", path, { cookie: org.owner.cookie })).status).toBe(200);
    expect((await api.call("GET", path, { cookie: elsewhere.cookie })).status).toBe(404);
    expect((await api.call("GET", path, { cookie: stranger.cookie })).status).toBe(404);
    expect((await api.call("GET", path)).status).toBe(401);
    // Reading is all there is.
    expect((await api.call("POST", path, { cookie: org.owner.cookie, body: {} })).status).toBe(404);
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
