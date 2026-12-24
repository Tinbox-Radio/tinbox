import { describe, expect, test } from "bun:test";
import {
  ON_AIR_HEARD_MS,
  onAirView,
  type OnAirInput,
  type OnAirRow,
  type PlannedRow,
  type ToldEnd,
  type ToldStart,
} from "./on-air.ts";
import { at, HOUR } from "./testing.ts";

const S = 1000;
const MIN = 60 * S;
/** Two o'clock in the afternoon at the station: the hour these tests look at. */
const H = at(14);

type Over = Partial<Omit<PlannedRow, "id" | "kind">>;

const entry = (id: string, kind: PlannedRow["kind"], over: Over = {}): PlannedRow => ({
  id,
  kind,
  start: { kind: "follow" },
  reserve: false,
  offsetMs: 0,
  durationMs: 3 * MIN,
  leftOut: false,
  ...over,
});

/** Songs of three minutes, one after the other from the top of the hour: `e0`, `e1`, ... */
const songs = (count: number, prefix = "e"): PlannedRow[] =>
  Array.from({ length: count }, (_, index) =>
    entry(`${prefix}${String(index)}`, "item", { offsetMs: index * 3 * MIN }),
  );

const started = (entryId: string | null, ms: number, over: Partial<ToldStart> = {}): ToldStart => ({
  at: ms,
  entryId,
  part: "clip",
  itemId: `itm_${entryId ?? "spare"}`,
  editionId: null,
  ...over,
});

const ended = (entryId: string | null, ms: number, playedMs = 3 * MIN, over: Partial<ToldEnd> = {}): ToldEnd => ({
  ...started(entryId, ms),
  playedMs,
  ending: "complete",
  ...over,
});

const view = (over: Partial<OnAirInput> & { now: number }) =>
  onAirView({
    hourStartsAt: H,
    hourEndsAt: H + HOUR,
    hour: null,
    nextHour: null,
    started: null,
    startedLengthMs: null,
    ended: [],
    heardAt: over.now,
    ...over,
  });

/** A row as a line: its entry (or the item of a row that was not planned), its state, and what it says. */
const line = (row: OnAirRow): string =>
  [row.planned?.id ?? `(${row.emergency ? "emergency " : ""}${row.itemId ?? "?"})`, row.state, row.note]
    .filter((word) => word !== null)
    .join(" ");
const lines = (rows: readonly OnAirRow[]): string[] => rows.map(line);
/** Minutes and seconds into the hour, as `m:ss`. */
const clock = (ms: number | null): string | null => {
  if (ms === null) return null;
  const seconds = Math.round((ms - H) / S);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;
};
const expected = (rows: readonly OnAirRow[]): string[] =>
  rows.map((row) => `${row.planned?.id ?? "?"} ${clock(row.expectedAt) ?? "-"}`);

describe("what is on air", () => {
  const hour = { startsAt: H, entries: songs(4) };

  test("is the newest clip the box said went on air, until the box says it has left it", () => {
    const now = H + 4 * MIN;
    const playing = view({
      now,
      hour,
      started: started("e1", H + 3 * MIN),
      startedLengthMs: 3 * MIN,
      ended: [ended("e0", H)],
    });
    expect(playing.current).toEqual({
      ...started("e1", H + 3 * MIN),
      planned: hour.entries[1] ?? null,
      endsAt: H + 6 * MIN,
      cut: false,
    });
    expect(lines(playing.rows)).toEqual(["e0 played", "e1 on_air", "e2 queued", "e3 queued"]);
    expect(playing.rows[0]).toMatchObject({ startedAt: H, playedMs: 3 * MIN, plannedAt: H });
    expect(playing.rows[1]).toMatchObject({ startedAt: H + 3 * MIN, playedMs: null, plannedAt: H + 3 * MIN });

    // It handed over and the box has not said what to: nothing is on air as far as anyone knows.
    const over = view({
      now: H + 6 * MIN,
      hour,
      started: started("e1", H + 3 * MIN),
      startedLengthMs: 3 * MIN,
      ended: [ended("e0", H), ended("e1", H + 3 * MIN)],
    });
    expect(over.current).toBeNull();
    expect(lines(over.rows)).toEqual(["e0 played", "e1 played", "e2 queued", "e3 queued"]);
  });

  test("is not a start that a later clip's end has made old", () => {
    // The word that e2 went on air never came (it was dropped for want of room); its end did.
    const now = H + 9 * MIN;
    const seen = view({
      now,
      hour,
      started: started("e1", H + 3 * MIN),
      ended: [ended("e0", H), ended("e2", H + 6 * MIN)],
    });
    expect(seen.current).toBeNull();
    // And e1, whose end never came either, is not called played: nothing says it was.
    expect(lines(seen.rows)).toEqual(["e0 played", "e1 skipped", "e2 played", "e3 queued"]);
  });

  test("is not ended by a clip that broke at the very instant it started", () => {
    // The file of e1 broke on the box: it played nothing, and e2 started where e1 would have.
    const seen = view({
      now: H + 4 * MIN,
      hour,
      started: started("e2", H + 3 * MIN),
      ended: [ended("e0", H), ended("e1", H + 3 * MIN, 0, { ending: "failed" })],
    });
    expect(seen.current).toMatchObject({ entryId: "e2" });
    expect(lines(seen.rows)).toEqual(["e0 played", "e1 failed", "e2 on_air", "e3 queued"]);
    // Its own end at that instant does end it.
    const broke = view({
      now: H + 4 * MIN,
      hour,
      started: started("e1", H + 3 * MIN),
      ended: [ended("e0", H), ended("e1", H + 3 * MIN, 0, { ending: "failed" })],
    });
    expect(broke.current).toBeNull();
  });

  test("has no end when nobody knows how long it is, and the plan's length when the library does not say", () => {
    const now = H + MIN;
    const planned = view({ now, hour, started: started("e0", H) });
    expect(planned.current?.endsAt).toBe(H + 3 * MIN);
    const stranger = view({ now, hour, started: started("x9", H) });
    expect(stranger.current).toMatchObject({ planned: null, endsAt: null, cut: false });
  });

  test("is still shown when the box has gone quiet: heard says how far to believe it", () => {
    const now = H + 20 * MIN;
    const told = { hour, started: started("e1", H + 3 * MIN), startedLengthMs: 3 * MIN };
    expect(view({ now, ...told, heardAt: now - ON_AIR_HEARD_MS }).heard).toBe(true);
    const quiet = view({ now, ...told, heardAt: now - ON_AIR_HEARD_MS - 1 });
    expect(quiet.heard).toBe(false);
    expect(quiet.current?.entryId).toBe("e1");
    expect(view({ now, ...told, heardAt: null }).heard).toBe(false);
  });
});

describe("how the hour went", () => {
  test("an entry nothing was heard of is skipped once a later one went on air, and queued before that", () => {
    const hour = { startsAt: H, entries: songs(5) };
    const seen = view({
      now: H + 7 * MIN,
      hour,
      started: started("e3", H + 6 * MIN),
      ended: [ended("e0", H), ended("e1", H + 3 * MIN)],
    });
    expect(lines(seen.rows)).toEqual(["e0 played", "e1 played", "e2 skipped", "e3 on_air", "e4 queued"]);
    expect(seen.rows[2]).toMatchObject({ startedAt: null, playedMs: null, expectedAt: null });
  });

  test("a clip that was cut says so, and one that broke without a sound is failed", () => {
    const hour = { startsAt: H, entries: songs(3) };
    const seen = view({
      now: H + 5 * MIN,
      hour,
      started: started("e2", H + 2 * MIN),
      ended: [ended("e0", H, 2 * MIN, { ending: "trimmed" }), ended("e1", H + 2 * MIN - 1, 0, { ending: "failed" })],
    });
    expect(lines(seen.rows)).toEqual(["e0 played cut", "e1 failed", "e2 on_air"]);
    expect(seen.rows[0]?.playedMs).toBe(2 * MIN);
  });

  test("a break is its clips: on air from the first of them, played when the last has ended", () => {
    const hour = {
      startsAt: H,
      entries: [entry("e0", "item"), entry("b1", "break", { offsetMs: 3 * MIN, durationMs: 70 * S }), ...songs(2, "f")],
    };
    const first = [
      ended("e0", H),
      ended("b1:open", H + 3 * MIN, 5 * S),
      ended("b1:plc_1", H + 3 * MIN + 5 * S, 30 * S),
    ];
    const during = view({
      now: H + 3 * MIN + 40 * S,
      hour,
      started: started("b1:plc_2", H + 3 * MIN + 35 * S),
      startedLengthMs: 30 * S,
      ended: first,
    });
    expect(lines(during.rows)).toEqual(["e0 played", "b1 on_air", "f0 queued", "f1 queued"]);
    expect(during.rows[1]).toMatchObject({ startedAt: H + 3 * MIN, playedMs: null });
    // The spot on air ends when the spot does; what comes next waits for the whole break.
    expect(during.current).toMatchObject({ entryId: "b1:plc_2", endsAt: H + 3 * MIN + 65 * S });
    expect(during.current?.planned?.id).toBe("b1");
    expect(expected(during.next)).toEqual(["f0 4:10", "f1 7:10"]);

    const after = view({
      now: H + 5 * MIN,
      hour,
      started: started("f0", H + 4 * MIN + 10 * S),
      ended: [...first, ended("b1:plc_2", H + 3 * MIN + 35 * S, 30 * S), ended("b1:close", H + 4 * MIN + 5 * S, 5 * S)],
    });
    expect(lines(after.rows)).toEqual(["e0 played", "b1 played", "f0 on_air", "f1 queued"]);
    expect(after.rows[1]).toMatchObject({ startedAt: H + 3 * MIN, playedMs: 70 * S });
    // An entry whose id only starts like the break's is not the break.
    expect(view({ now: H, hour, started: started("b10", H) }).current?.planned).toBeNull();
  });

  test("a bulletin says when its fallback played, or an edition older than the feed allows", () => {
    const hour = { startsAt: H, entries: [entry("n0", "bulletin"), entry("n1", "bulletin"), entry("n2", "bulletin")] };
    const seen = view({
      now: H + 7 * MIN,
      hour,
      started: started("n2", H + 6 * MIN, { part: "stale_bulletin" }),
      ended: [
        ended("n0", H, 5 * S, { part: "intro" }),
        ended("n0", H + 5 * S, 2 * MIN, { part: "bulletin", editionId: "edn_1" }),
        ended("n0", H + 2 * MIN + 5 * S, 4 * S, { part: "outro" }),
        ended("n1", H + 3 * MIN, 45 * S, { part: "fallback" }),
      ],
    });
    expect(lines(seen.rows)).toEqual(["n0 played", "n1 played fallback", "n2 on_air stale"]);
    expect(seen.rows[0]).toMatchObject({ startedAt: H, playedMs: 2 * MIN + 9 * S });
  });

  test("a bulletin's intro waits for the length the plan gave the slot; the bulletin itself ends it where it ends", () => {
    const hour = { startsAt: H, entries: [entry("news", "bulletin", { durationMs: 3 * MIN }), ...songs(1)] };
    const intro = started("news", H, { part: "intro" });
    const opening = view({ now: H + 2 * S, hour, started: intro, startedLengthMs: 5 * S });
    expect(opening.current).toMatchObject({ endsAt: H + 5 * S });
    expect(expected(opening.next)).toEqual(["e0 3:00"]);
    // The bulletin that arrived is shorter than the slot: the song comes when it has been read.
    const told = {
      now: H + 10 * S,
      hour,
      started: started("news", H + 5 * S, { part: "bulletin", editionId: "edn_1" }),
      ended: [{ ...intro, playedMs: 5 * S, ending: "complete" as const }],
    };
    const read = view({ ...told, startedLengthMs: 100 * S });
    expect(read.rows[0]).toMatchObject({ state: "on_air", startedAt: H });
    expect(expected(read.next)).toEqual(["e0 1:45"]);
    // Nobody knows how long this one is: the plan's length stands, from the intro on.
    expect(expected(view(told).next)).toEqual(["e0 3:00"]);
  });

  test("what aired without being planned in the hour is a row of its own, where it aired", () => {
    const hour = { startsAt: H, entries: songs(4) };
    const spare = (ms: number): ToldEnd => ended(null, ms, 40 * S, { part: "filler", ending: "trimmed" });
    const seen = view({
      now: H + 12 * MIN,
      hour,
      started: started(null, H + 11 * MIN, { part: "filler" }),
      ended: [
        ended("e0", H),
        // The box could not play e1 and filled the hole from the emergency list.
        spare(H + 3 * MIN),
        ended("old_7", H + 4 * MIN, 2 * MIN),
        ended("e2", H + 6 * MIN, 5 * MIN),
        // Before the hour: not a row of it.
        spare(H - MIN),
      ],
    });
    expect(lines(seen.rows)).toEqual([
      "e0 played",
      "e1 skipped",
      "(emergency itm_spare) played cut",
      "(itm_old_7) played",
      "e2 played",
      "(emergency itm_spare) on_air",
      "e3 queued",
    ]);
    expect(seen.rows[2]).toMatchObject({ entryId: null, startedAt: H + 3 * MIN, playedMs: 40 * S, plannedAt: null });
    expect(seen.current).toMatchObject({ part: "filler", planned: null });
  });

  test("an hour without a plan still shows what aired in it", () => {
    const seen = view({
      now: H + 2 * MIN,
      started: started(null, H + MIN, { part: "filler" }),
      ended: [ended(null, H, MIN, { part: "filler" })],
    });
    expect(lines(seen.rows)).toEqual(["(emergency itm_spare) played", "(emergency itm_spare) on_air"]);
    expect(seen.next).toEqual([]);
  });

  test("a clip carried in from the hour before is on air and no row; the hour waits for it", () => {
    const hour = { startsAt: H, entries: songs(3) };
    const seen = view({ now: H + 30 * S, hour, started: started("p9", H - 2 * MIN), startedLengthMs: 4 * MIN });
    expect(seen.current).toMatchObject({ entryId: "p9", planned: null, endsAt: H + 2 * MIN });
    expect(lines(seen.rows)).toEqual(["e0 queued", "e1 queued", "e2 queued"]);
    expect(expected(seen.next)).toEqual(["e0 2:00", "e1 5:00", "e2 8:00"]);
  });
});

describe("when what is queued is expected", () => {
  test("one after the other from the end of what is on air, three of them named as next", () => {
    const hour = { startsAt: H, entries: songs(6) };
    // Ten seconds behind the plan.
    const seen = view({
      now: H + 4 * MIN,
      hour,
      started: started("e1", H + 3 * MIN + 10 * S),
      startedLengthMs: 3 * MIN,
      ended: [ended("e0", H, 3 * MIN + 10 * S)],
    });
    expect(expected(seen.rows)).toEqual(["e0 -", "e1 -", "e2 6:10", "e3 9:10", "e4 12:10", "e5 15:10"]);
    expect(expected(seen.next)).toEqual(["e2 6:10", "e3 9:10", "e4 12:10"]);
  });

  test("from now when what is on air is overdue, and when nothing is on air", () => {
    const hour = { startsAt: H, entries: songs(3) };
    const overdue = view({
      now: H + 3 * MIN + 20 * S,
      hour,
      started: started("e0", H),
      startedLengthMs: 3 * MIN,
    });
    expect(overdue.current?.endsAt).toBe(H + 3 * MIN);
    expect(expected(overdue.next)).toEqual(["e1 3:20", "e2 6:20"]);
    const silent = view({ now: H + 50 * S, hour });
    expect(expected(silent.next)).toEqual(["e0 0:50", "e1 3:50", "e2 6:50"]);
  });

  test("a fixed start is its own time; what was to start at or after it is not expected", () => {
    const hour = {
      startsAt: H,
      entries: [
        ...songs(3),
        entry("news", "bulletin", {
          start: { kind: "fixed", offsetMs: 5 * MIN },
          offsetMs: 5 * MIN,
          durationMs: 2 * MIN,
        }),
        entry("e4", "item", { offsetMs: 7 * MIN }),
      ],
    };
    const seen = view({ now: H + MIN, hour, started: started("e0", H), startedLengthMs: 3 * MIN });
    // e1 is on air at five past and is cut there; e2 would start after it and does not.
    expect(expected(seen.rows)).toEqual(["e0 -", "e1 3:00", "e2 -", "news 5:00", "e4 7:00"]);
    expect(expected(seen.next)).toEqual(["e1 3:00", "news 5:00", "e4 7:00"]);
    expect(seen.current).toMatchObject({ endsAt: H + 3 * MIN, cut: false });

    // An hour that runs short waits for the fixed start.
    const short = view({
      now: H + 4 * MIN,
      hour: {
        startsAt: H,
        entries: [hour.entries[0], hour.entries[3], hour.entries[4]].filter((row) => row !== undefined),
      },
      started: started("e0", H + MIN),
      startedLengthMs: 3 * MIN,
    });
    expect(expected(short.next)).toEqual(["news 5:00", "e4 7:00"]);
  });

  test("a fixed start cuts what is on air, and its end says so", () => {
    const hour = {
      startsAt: H,
      entries: [
        entry("long", "item", { durationMs: 9 * MIN }),
        entry("e1", "item", { offsetMs: 9 * MIN }),
        entry("news", "bulletin", { start: { kind: "fixed", offsetMs: 5 * MIN }, offsetMs: 5 * MIN }),
      ],
    };
    const seen = view({ now: H + MIN, hour, started: started("long", H), startedLengthMs: 9 * MIN });
    expect(seen.current).toMatchObject({ endsAt: H + 5 * MIN, cut: true });
    expect(expected(seen.rows)).toEqual(["long -", "e1 -", "news 5:00"]);
    // Just after it, the box may not have told of it yet: the cut stands, at its own time.
    const late = view({
      now: H + 5 * MIN + 10 * S,
      heardAt: H + 5 * MIN + 2 * S,
      hour,
      started: started("long", H),
      startedLengthMs: 9 * MIN,
    });
    expect(late.current).toMatchObject({ endsAt: H + 5 * MIN, cut: true });
    expect(expected(late.next)).toEqual(["news 5:10"]);
    // A box that is heard later and says nothing of it did not cut: the clip plays to its own end.
    const passed = view({ now: H + 6 * MIN, hour, started: started("long", H), startedLengthMs: 9 * MIN });
    expect(passed.current).toMatchObject({ endsAt: H + 9 * MIN, cut: false });
  });

  test("a fixed start from before the clip on air does not cut it: the end does not run along with the clock", () => {
    // The emergency list plays: the box has no log, so nothing of the hour started at its time.
    const hour = {
      startsAt: H,
      entries: [
        entry("signal", "item", { start: { kind: "fixed", offsetMs: 0 }, durationMs: 14 * S }),
        ...songs(9).map((song) => ({ ...song, offsetMs: (song.offsetMs ?? 0) + 14 * S })),
        entry("half", "item", { start: { kind: "fixed", offsetMs: 30 * MIN }, offsetMs: 30 * MIN }),
      ],
    };
    const told = { hour, started: started(null, H + 20 * MIN, { part: "filler" }), startedLengthMs: 174 * S };
    for (const into of [1, 56, 152]) {
      const seen = view({ now: H + 20 * MIN + into * S, ...told });
      expect(seen.current).toMatchObject({ endsAt: H + 20 * MIN + 174 * S, cut: false });
    }
    // What the day has gone past does not come any more: a box that gets its log joins it where the day is.
    const seen = view({ now: H + 20 * MIN + 56 * S, ...told });
    expect(expected(seen.next)).toEqual(["e7 22:54", "e8 25:54", "half 30:00"]);
    expect(seen.rows.find((row) => row.planned?.id === "signal")).toMatchObject({ state: "queued", expectedAt: null });
    // A fixed start still to come cuts it as before.
    const near = view({
      now: H + 29 * MIN,
      hour,
      started: started(null, H + 28 * MIN, { part: "filler" }),
      startedLengthMs: 174 * S,
    });
    expect(near.current).toMatchObject({ endsAt: H + 30 * MIN, cut: true });
  });

  test("a soft start waits for the entry on air at its time, and comes earlier when all before it has played", () => {
    const soft = (offsetMs: number): PlannedRow =>
      entry("weather", "bulletin", { start: { kind: "soft", offsetMs }, offsetMs, durationMs: MIN });
    const told = { now: H + MIN, started: started("e0", H), startedLengthMs: 3 * MIN };
    const waits = view({ ...told, hour: { startsAt: H, entries: [...songs(3), soft(5 * MIN), entry("e4", "item")] } });
    // e1 is on air at five past and plays out; e2 is passed over.
    expect(expected(waits.rows)).toEqual(["e0 -", "e1 3:00", "e2 -", "weather 6:00", "e4 7:00"]);
    const early = view({ ...told, hour: { startsAt: H, entries: [...songs(2), soft(10 * MIN), entry("e4", "item")] } });
    expect(expected(early.rows)).toEqual(["e0 -", "e1 3:00", "weather 6:00", "e4 7:00"]);
    // With the clip on air running past its time, it waits for that.
    const long = view({
      now: H + MIN,
      started: started("e0", H),
      startedLengthMs: 8 * MIN,
      hour: { startsAt: H, entries: [...songs(2), soft(5 * MIN)] },
    });
    expect(expected(long.rows)).toEqual(["e0 -", "e1 -", "weather 8:00"]);
    expect(long.current).toMatchObject({ endsAt: H + 8 * MIN, cut: false });
  });

  test("a reserve entry is not expected, and is skipped like any other once it was passed over", () => {
    const hour = {
      startsAt: H,
      entries: [
        entry("e0", "item"),
        entry("spare", "item", { reserve: true, offsetMs: null }),
        entry("top", "item", { start: { kind: "fixed", offsetMs: 10 * MIN }, offsetMs: 10 * MIN }),
      ],
    };
    const before = view({ now: H + MIN, hour, started: started("e0", H), startedLengthMs: 3 * MIN });
    expect(lines(before.rows)).toEqual(["e0 on_air", "spare queued", "top queued"]);
    expect(expected(before.rows)).toEqual(["e0 -", "spare -", "top 10:00"]);
    expect(before.rows[1]?.plannedAt).toBeNull();
    expect(expected(before.next)).toEqual(["top 10:00"]);
    const after = view({ now: H + 11 * MIN, hour, started: started("top", H + 10 * MIN), ended: [ended("e0", H)] });
    expect(lines(after.rows)).toEqual(["e0 played", "spare skipped", "top on_air"]);
  });

  test("an entry the box was not given is not expected, and the start it carried goes to the next that is", () => {
    const hour = {
      startsAt: H,
      entries: [
        entry("e0", "item"),
        entry("gone", "item", { offsetMs: 3 * MIN, leftOut: true }),
        entry("e2", "item", { offsetMs: 6 * MIN }),
        // The time signal has no audio: the song after it starts on the half hour in its place.
        entry("signal", "item", { start: { kind: "fixed", offsetMs: 30 * MIN }, offsetMs: 30 * MIN, leftOut: true }),
        entry("spare", "item", { reserve: true, offsetMs: null }),
        entry("e5", "item", { offsetMs: 30 * MIN }),
        entry("e6", "item", { offsetMs: 33 * MIN }),
      ],
    };
    const seen = view({ now: H + MIN, hour, started: started("e0", H), startedLengthMs: 3 * MIN });
    expect(lines(seen.rows)).toEqual([
      "e0 on_air",
      "gone queued",
      "e2 queued",
      "signal queued",
      "spare queued",
      "e5 queued",
      "e6 queued",
    ]);
    expect(expected(seen.rows)).toEqual(["e0 -", "gone -", "e2 3:00", "signal -", "spare -", "e5 30:00", "e6 33:00"]);
    expect(expected(seen.next)).toEqual(["e2 3:00", "e5 30:00", "e6 33:00"]);
    // Once a later entry is on air it was passed over, like anything else nothing was heard of.
    const later = view({
      now: H + 4 * MIN,
      hour,
      started: started("e2", H + 3 * MIN),
      startedLengthMs: 3 * MIN,
      ended: [ended("e0", H)],
    });
    expect(lines(later.rows).slice(0, 3)).toEqual(["e0 played", "gone skipped", "e2 on_air"]);
    // A song running into the half hour is cut there, by the song that took the time signal's start.
    const cut = view({ now: H + 29 * MIN, hour, started: started("e2", H + 28 * MIN), startedLengthMs: 3 * MIN });
    expect(cut.current).toMatchObject({ endsAt: H + 30 * MIN, cut: true });
  });

  test("the hour after one without a schedule starts at its top, whatever its first entry says", () => {
    const next = {
      startsAt: H + HOUR,
      entries: [
        entry("gone", "item", { leftOut: true }),
        entry("n1", "item"),
        entry("n2", "item", { offsetMs: 3 * MIN }),
      ],
    };
    const seen = view({ now: H + 20 * MIN, nextHour: next });
    expect(seen.rows).toEqual([]);
    expect(expected(seen.next)).toEqual(["n1 60:00", "n2 63:00"]);
    // After a scheduled hour it goes on from it: early when that hour ran short.
    const follows = view({ now: H + 20 * MIN, hour: { startsAt: H, entries: songs(1) }, nextHour: next });
    expect(expected(follows.next)).toEqual(["e0 20:00", "n1 23:00", "n2 26:00"]);
  });

  test("what comes next can be of the hour after", () => {
    const next = {
      startsAt: H + HOUR,
      entries: [
        entry("n0", "item", { start: { kind: "fixed", offsetMs: 0 }, durationMs: 5 * S }),
        entry("n1", "item", { offsetMs: 5 * S }),
        entry("n2", "item", { offsetMs: 3 * MIN + 5 * S }),
        entry("n3", "item", { offsetMs: 6 * MIN + 5 * S }),
      ],
    };
    const seen = view({
      now: H + 58 * MIN,
      hour: { startsAt: H, entries: songs(2) },
      nextHour: next,
      started: started("e1", H + 57 * MIN),
      startedLengthMs: 3 * MIN,
      ended: [ended("e0", H + 54 * MIN)],
    });
    // The rows are the hour shown; the hour after it is only looked into for what is next.
    expect(lines(seen.rows)).toEqual(["e0 played", "e1 on_air"]);
    expect(expected(seen.next)).toEqual(["n0 60:00", "n1 60:05", "n2 63:05"]);
    expect(seen.next[0]?.plannedAt).toBe(H + HOUR);

    // The first clip of the hour after went on air a little early: it is on air, and no row yet.
    const early = view({
      now: H + 59 * MIN + 50 * S,
      hour: { startsAt: H, entries: songs(2) },
      nextHour: { startsAt: H + HOUR, entries: songs(3, "m") },
      started: started("m0", H + 59 * MIN + 40 * S),
      ended: [ended("e0", H + 54 * MIN), ended("e1", H + 57 * MIN, 160 * S)],
    });
    expect(early.current?.planned?.id).toBe("m0");
    expect(lines(early.rows)).toEqual(["e0 played", "e1 played"]);
    expect(expected(early.next)).toEqual(["m1 62:40", "m2 65:40"]);
  });
});
