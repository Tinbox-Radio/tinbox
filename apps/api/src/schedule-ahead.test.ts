import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { newId } from "@tinbox/db";
import { addDays, HOUR_MS, hoursOfDay, wallTime } from "@tinbox/scheduler";
import { z } from "zod";
import {
  AHEAD_ACTOR,
  AHEAD_DAYS,
  describeAhead,
  runScheduleAheadLoop,
  scheduleAheadOnce,
  type AheadDeps,
} from "./schedule-ahead.ts";
import { createTestApp, type Person, type Reply, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Hour = z.object({
  id: z.string(),
  startsAt: z.iso.datetime(),
  day: z.string(),
  hour: z.number(),
  clockId: z.string().nullable(),
  revision: z.number(),
  entries: z.array(z.object({ id: z.string(), itemId: z.string().nullable(), locked: z.boolean() })),
});
const Schedule = z.object({ hours: z.array(Hour) });

const ZONE = "Europe/Brussels";
const MINUTE = 60_000;
const SONGS = 24;
const NO_RULES = { artistSeparationMin: 0, titleSeparationMin: 0, rotationSpreadPct: 0, enforceDayParts: false };

const all = (clockId: string | null): (string | null)[] => Array.from({ length: 24 }, () => clockId);

const made = (reply: Reply): string => {
  if (reply.status !== 201) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return Id.parse(reply.body).id;
};

describe("keeping stations scheduled ahead", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let deps: AheadDeps;
  const broke: string[] = [];
  let today: string;
  let main: string;
  let bare: string;
  let songs: string[];
  let hits: string;
  /** Each station's one clock, by station. */
  const flows = new Map<string, string>();

  const at = (station: string) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: org.owner.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: org.owner.cookie, body }),
  });

  const hoursOf = async (station: string, from: string, days: number) => {
    const reply = await at(station).get(`/schedule?from=${from}&days=${days}`);
    if (reply.status !== 200) throw new Error(`answered ${reply.status}`);
    return Schedule.parse(reply.body).hours;
  };

  /** The hours from the one on air to the end of the last day kept ahead. */
  const wanted = (day: string): number => {
    const now = api.now().getTime();
    let count = 0;
    for (let offset = 0; offset <= AHEAD_DAYS; offset++) {
      count += hoursOfDay(addDays(day, offset), ZONE).filter((hour) => hour.startsAt + HOUR_MS > now).length;
    }
    return count;
  };

  /** A clock of songs only, every hour of every day. */
  const giveWeek = async (station: string): Promise<void> => {
    const slot = { kind: "category", categoryIds: [hits] };
    const flow = made(
      await at(station).send("POST", "/clocks", { name: "Flow", elements: Array.from({ length: 22 }, () => slot) }),
    );
    flows.set(station, flow);
    const template = made(await at(station).send("POST", "/day-templates", { name: "Every day", hours: all(flow) }));
    const week = await at(station).send("PUT", "/week", { days: Array.from({ length: 7 }, () => template) });
    expect(week.status).toBe(200);
  };

  beforeAll(async () => {
    api = await createTestApp();
    deps = {
      db: api.t.db,
      now: () => api.now(),
      onError: (error, what) => {
        broke.push(what);
        api.errors.push(error);
      },
    };
    // Twenty past ten tomorrow on the station's clock: far from any midnight, whenever this runs.
    const tomorrow = addDays(wallTime(api.now().getTime(), ZONE).day, 1);
    const ten = hoursOfDay(tomorrow, ZONE)[10];
    if (!ten) throw new Error("no ten o'clock");
    api.advance(ten.startsAt + 20 * MINUTE - api.now().getTime());
    today = tomorrow;

    org = await api.newOrg("ahead");
    const station = async (slug: string): Promise<string> =>
      made(
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name: slug, slug, timezone: ZONE },
        }),
      );
    main = await station("main");
    bare = await station("bare");

    const library = async (path: string, body: unknown): Promise<string> =>
      made(await api.call("POST", `/api/orgs/${org.orgId}/library${path}`, { cookie: org.owner.cookie, body }));
    hits = await library("/categories", { name: "Hits" });
    songs = [];
    for (let index = 0; index < SONGS; index++) {
      const id = await library("/items", {
        kind: "song",
        title: `Song ${index}`,
        artists: [`Artist ${index}`],
        categoryIds: [hits],
        cues: { outMs: 3 * MINUTE },
      });
      const file = newId("media");
      await api.t.admin(
        `insert into media_file (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, faults)
         values ($1, $2, $3, 1000, '{}'::jsonb, 1, now(), '{}')`,
        [file, org.orgId, index.toString(16).padStart(64, "0")],
      );
      await api.t.admin("update item set media_file_id = $1 where id = $2", [file, id]);
      songs.push(id);
    }
    for (const one of [main, bare]) {
      expect((await at(one).send("PUT", "/rules", NO_RULES)).status).toBe(200);
    }
    await giveWeek(main);
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("a round gives the hour on air and every hour of the week ahead a schedule", async () => {
    // A person planned the day after tomorrow already and put a song of their own in one hour.
    const planned = await at(main).send("POST", "/schedule/generate", { from: addDays(today, 2) });
    expect(planned.status).toBe(200);
    const [first] = await hoursOf(main, addDays(today, 2), 1);
    const entry = first?.entries[0];
    if (!first || !entry) throw new Error("no planned hour");
    const own = songs.find((song) => !first.entries.some((one) => one.itemId === song));
    expect((await at(main).send("PATCH", `/schedule/entries/${entry.id}`, { itemId: own })).status).toBe(200);
    const before = await hoursOf(main, addDays(today, 2), 1);

    const round = await scheduleAheadOnce(deps);
    expect(round).toMatchObject({ stations: 2, filled: 1, generated: wanted(today) - 24, broken: 0 });

    const hours = await hoursOf(main, today, AHEAD_DAYS + 1);
    expect(hours).toHaveLength(wanted(today));
    // The hour on air is the first, and nothing before it was made.
    expect(hours[0]).toMatchObject({ day: today, hour: 10 });
    expect(hours.every((hour) => hour.clockId === flows.get(main) && hour.entries.length > 0)).toBe(true);
    // Nothing after the last day kept ahead.
    expect(await hoursOf(main, addDays(today, AHEAD_DAYS + 1), 1)).toEqual([]);
    // What a person planned and changed stays as it was.
    expect(await hoursOf(main, addDays(today, 2), 1)).toEqual(before);

    // The audit trail says Tinbox did it.
    const trail = await api.t.admin(
      "select actor_kind, actor_id, action from audit_log where station_id = $1 and actor_kind = 'system'",
      [main],
    );
    expect(trail).toEqual([{ actor_kind: "system", actor_id: AHEAD_ACTOR, action: "schedule.generate" }]);
  });

  test("the next round finds nothing to do, until a new hour comes into the week", async () => {
    expect(await scheduleAheadOnce(deps)).toMatchObject({ generated: 0, filled: 0 });
    api.advance(HOUR_MS);
    expect(await scheduleAheadOnce(deps)).toMatchObject({ generated: 0 });
    // Past midnight a new day comes into the week: its hours, and only those, are made.
    api.advance(14 * HOUR_MS);
    const day = wallTime(api.now().getTime(), ZONE).day;
    expect(day).toBe(addDays(today, 1));
    const round = await scheduleAheadOnce(deps);
    expect(round.generated).toBe(hoursOfDay(addDays(day, AHEAD_DAYS), ZONE).length);
    expect(await hoursOf(main, addDays(day, AHEAD_DAYS), 1)).toHaveLength(round.generated);
  });

  test("a station without a week waits for one, and an hour planned without a clock is filled once it has one", async () => {
    const day = wallTime(api.now().getTime(), ZONE).day;
    expect(await hoursOf(bare, day, AHEAD_DAYS + 1)).toEqual([]);
    // A person generated a day before the week was there: hours without a clock.
    expect((await at(bare).send("POST", "/schedule/generate", { from: addDays(day, 3) })).status).toBe(200);
    const empty = await hoursOf(bare, addDays(day, 3), 1);
    expect(empty.every((hour) => hour.clockId === null && hour.entries.length === 0)).toBe(true);

    expect(await scheduleAheadOnce(deps)).toMatchObject({ generated: 0, broken: 0 });
    expect(await hoursOf(bare, day, 1)).toEqual([]);

    await giveWeek(bare);
    const round = await scheduleAheadOnce(deps);
    expect(round.filled).toBe(1);
    expect(round.generated).toBe(wanted(day));
    const filled = await hoursOf(bare, addDays(day, 3), 1);
    expect(filled.map((hour) => hour.id)).toEqual(empty.map((hour) => hour.id));
    expect(filled.every((hour) => hour.clockId === flows.get(bare) && hour.entries.length > 0)).toBe(true);
  });

  test("an archived station is left alone", async () => {
    const gone = made(
      await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
        cookie: org.owner.cookie,
        body: { name: "gone", slug: "gone", timezone: ZONE },
      }),
    );
    await giveWeek(gone);
    await api.t.admin("update station set archived_at = now() where id = $1", [gone]);
    expect(await scheduleAheadOnce(deps)).toMatchObject({ stations: 2, generated: 0 });
    expect(await hoursOf(gone, wallTime(api.now().getTime(), ZONE).day, 1)).toEqual([]);
  });

  test("the loop makes rounds until it is stopped, and tells only a round that did something", async () => {
    api.advance(24 * HOUR_MS);
    const stop = new AbortController();
    const told: string[] = [];
    let rests = 0;
    const rounds = await runScheduleAheadLoop(deps, {
      signal: stop.signal,
      restMs: 60_000,
      onRound: (report) => told.push(describeAhead(report)),
      rest: () => {
        rests += 1;
        if (rests === 3) stop.abort();
        return Promise.resolve();
      },
    });
    expect(rounds).toBe(3);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^schedule: 2 stations, \d+ hours generated at 2, \d+ entries/);
  });

  test("nothing broke", () => {
    expect(broke).toEqual([]);
    expect(api.errors).toEqual([]);
  });
});
