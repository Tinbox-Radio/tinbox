import { describe, expect, test } from "bun:test";
import type { OnAir } from "../api/on-air.ts";
import type { Stream } from "../api/system.ts";
import { FEED, feedMoves, playerWords, sameSource, sourceAfter, sourcesOf, type LiveSource } from "./live-words.ts";

const stream = (over: Partial<Stream> = {}): Stream => ({
  id: "str_01",
  name: "Main",
  url: "https://stream.example/main.mp3",
  state: "ok",
  checkedAt: null,
  trouble: null,
  badSince: null,
  levelDbfs: null,
  format: null,
  hearsSilence: true,
  ...over,
});

const heard = { box: { id: "box_01", name: "Rack", heard: true }, sending: false };
const box: LiveSource = { kind: "box" };

const onAir = (current: OnAir["current"]): OnAir => ({
  now: "2026-12-08T13:23:07.000Z",
  box: { id: "box_01", name: "Rack", lastSeenAt: "2026-12-08T13:23:00.000Z", heard: true },
  current,
  next: [],
  hour: { startsAt: "2026-12-08T13:00:00.000Z", endsAt: "2026-12-08T14:00:00.000Z", scheduled: true, rows: [] },
});

const harbour: OnAir["current"] = {
  kind: "item",
  part: "clip",
  content: "song",
  title: "Harbour Wall",
  artists: ["The Tidelines"],
  category: "Hits",
  of: null,
  startedAt: "2026-12-08T13:20:26.000Z",
  endsAt: "2026-12-08T13:24:40.000Z",
  cut: false,
  introMs: 12_000,
  audio: null,
};

describe("what can be listened to", () => {
  test("the box on air first while it is heard, then the public streams a page can play, the good ones first", () => {
    const streams = [
      stream({ id: "a", name: "Silent one", url: "https://s.example/a", state: "silent" }),
      stream({ id: "b", name: "Plain", url: "http://s.example/b" }),
      stream({ id: "c", name: "Down", url: "https://s.example/c", state: "down" }),
      stream({ id: "d", name: "Main", url: "https://s.example/d" }),
    ];
    expect(sourcesOf(heard, streams, true)).toEqual([
      box,
      { kind: "stream", name: "Main", url: "https://s.example/d" },
      { kind: "stream", name: "Silent one", url: "https://s.example/a" },
    ]);
  });

  test("a box that is not heard, or no box, leaves the streams; nothing at all is nothing", () => {
    const unheard = { box: { id: "box_01", name: "Rack", heard: false }, sending: false };
    expect(sourcesOf(unheard, [stream()], true)).toEqual([{ kind: "stream", name: "Main", url: stream().url }]);
    expect(sourcesOf({ box: null, sending: false }, [], true)).toEqual([]);
    expect(sourcesOf(null, [], true)).toEqual([]);
  });

  test("a browser that cannot be fed the box's sound part by part goes to the streams", () => {
    expect(sourcesOf(heard, [stream()], false)).toEqual([{ kind: "stream", name: "Main", url: stream().url }]);
  });

  test("after a source that failed comes the next, and none after the last", () => {
    const main: LiveSource = { kind: "stream", name: "Main", url: "https://s.example/d" };
    expect(sourceAfter([box, main], box)).toEqual(main);
    expect(sourceAfter([box, main], main)).toBeNull();
    expect(sameSource(main, { ...main, name: "Renamed" })).toBe(true);
    expect(sameSource(box, main)).toBe(false);
  });
});

describe("what the player says", () => {
  test("still, it offers to listen to the station", () => {
    expect(playerWords({ stage: "idle" }, "Radio Beach", null)).toEqual({
      title: "Listen live",
      detail: null,
      toggle: "Listen to Radio Beach live",
      live: false,
      state: "idle",
    });
  });

  test("while it tunes in it says from where", () => {
    expect(playerWords({ stage: "asking" }, "Radio Beach", null)).toMatchObject({
      title: "Tuning in…",
      state: "starting",
    });
    expect(playerWords({ stage: "starting", source: box }, "Radio Beach", null)).toMatchObject({
      detail: "From the box on air",
      toggle: "Stop listening",
    });
  });

  test("from the box it names what is on air, live", () => {
    expect(playerWords({ stage: "playing", source: box }, "Radio Beach", onAir(harbour))).toEqual({
      title: "Harbour Wall",
      detail: "The Tidelines",
      toggle: "Stop listening",
      live: true,
      state: "playing",
    });
    // Without an artist it says what the clip is; with nothing on air it is simply live.
    const jingle = { ...harbour, title: "Station ident", artists: [], content: "jingle" as const, category: null };
    expect(playerWords({ stage: "playing", source: box }, "Radio Beach", onAir(jingle)).detail).toBe("Jingle");
    expect(playerWords({ stage: "playing", source: box }, "Radio Beach", onAir(null)).title).toBe("Live");
  });

  test("from a public stream it says so, and is not called live", () => {
    const words = playerWords(
      { stage: "playing", source: { kind: "stream", name: "Main", url: "https://s.example/d" } },
      "Radio Beach",
      onAir(harbour),
    );
    expect(words).toMatchObject({ title: "Harbour Wall", detail: "From the public stream Main", live: false });
  });

  test("when nothing plays it says why and offers to try again", () => {
    expect(playerWords({ stage: "trouble", why: "none" }, "Radio Beach", null)).toEqual({
      title: "Nothing to listen to",
      detail: "No box on air is heard, and no public stream can play here",
      toggle: "Try Radio Beach again",
      live: false,
      state: "trouble",
    });
    expect(playerWords({ stage: "trouble", why: "failed" }, "Radio Beach", null).title).toBe("The sound does not come");
  });
});

describe("feeding the box's sound", () => {
  test("a player that keeps up keeps everything until there is more than it keeps", () => {
    expect(feedMoves(10, 0, 11)).toEqual({ removeUntil: null, jumpTo: null });
    expect(feedMoves(40, 0, 41)).toEqual({ removeUntil: 40 - FEED.keepSeconds, jumpTo: null });
  });

  test("a player far behind jumps to a second before the newest, and gives back what lies behind that", () => {
    expect(feedMoves(2, 0, 2 + FEED.behindMostSeconds + 1)).toEqual({
      removeUntil: null,
      jumpTo: 2 + FEED.behindMostSeconds,
    });
    expect(feedMoves(1, 0, 60)).toEqual({ removeUntil: 59 - FEED.keepSeconds, jumpTo: 59 });
  });
});
