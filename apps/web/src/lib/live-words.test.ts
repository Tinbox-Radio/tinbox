import { describe, expect, test } from "bun:test";
import type { OnAirNow } from "../api/on-air.ts";
import type { Stream } from "../api/system.ts";
import {
  FEED,
  askAnswer,
  feedMoves,
  heardOffset,
  playerWords,
  sameSource,
  sourceAfter,
  sourcesOf,
  type LiveSource,
} from "./live-words.ts";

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

const harbour: OnAirNow = {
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
    expect(playerWords({ stage: "idle" }, "Radio Dune", null)).toEqual({
      title: "Listen live",
      detail: null,
      toggle: "Listen to Radio Dune live",
      live: false,
      state: "idle",
    });
  });

  test("while it tunes in it says from where", () => {
    expect(playerWords({ stage: "asking" }, "Radio Dune", null)).toMatchObject({
      title: "Tuning in…",
      state: "starting",
    });
    expect(playerWords({ stage: "starting", source: box }, "Radio Dune", null)).toMatchObject({
      detail: "From the box on air",
      toggle: "Stop listening",
    });
  });

  test("from the box it names what is on air, live", () => {
    expect(playerWords({ stage: "playing", source: box }, "Radio Dune", harbour)).toEqual({
      title: "Harbour Wall",
      detail: "The Tidelines",
      toggle: "Stop listening",
      live: true,
      state: "playing",
    });
    // Without an artist it says what the clip is; with nothing on air it is simply live.
    const jingle = { ...harbour, title: "Station ident", artists: [], content: "jingle" as const, category: null };
    expect(playerWords({ stage: "playing", source: box }, "Radio Dune", jingle).detail).toBe("Jingle");
    expect(playerWords({ stage: "playing", source: box }, "Radio Dune", null).title).toBe("Live");
  });

  test("from a box that is still getting its audio it says so, as that is why it is silent", () => {
    expect(playerWords({ stage: "playing", source: box }, "Radio Dune", null, "312 of 840 files")).toEqual({
      title: "Getting its audio",
      detail: "312 of 840 files",
      toggle: "Stop listening",
      live: false,
      state: "playing",
    });
    // Once something is on air, that is what it names.
    expect(playerWords({ stage: "playing", source: box }, "Radio Dune", harbour, "312 of 840 files").title).toBe(
      "Harbour Wall",
    );
  });

  test("from a public stream it says so, and is not called live", () => {
    const words = playerWords(
      { stage: "playing", source: { kind: "stream", name: "Main", url: "https://s.example/d" } },
      "Radio Dune",
      harbour,
    );
    expect(words).toMatchObject({ title: "Harbour Wall", detail: "From the public stream Main", live: false });
  });

  test("when nothing plays it says why and offers to try again", () => {
    expect(playerWords({ stage: "trouble", why: "none" }, "Radio Dune", null)).toEqual({
      title: "Nothing to listen to",
      detail: "No box on air is heard, and no public stream can play here",
      toggle: "Try Radio Dune again",
      live: false,
      state: "trouble",
    });
    expect(playerWords({ stage: "trouble", why: "failed" }, "Radio Dune", null).title).toBe("The sound does not come");
  });
});

describe("feeding the box's sound", () => {
  test("a player that keeps up keeps everything until there is more than it keeps", () => {
    expect(feedMoves(10, 0, 11, 1)).toEqual({ removeUntil: null, jumpTo: null, rate: 1 });
    expect(feedMoves(40, 0, 41, 1)).toEqual({ removeUntil: 40 - FEED.keepSeconds, jumpTo: null, rate: 1 });
  });

  test("a player that holds more than it needs plays a little faster until it holds what it needs", () => {
    const over = FEED.leadSeconds + FEED.catchUpAfterSeconds + 0.5;
    expect(feedMoves(10, 0, 10 + over, 1).rate).toBe(FEED.catchUpRate);
    // On its way back it keeps the speed, and plays as it should once it holds the lead.
    expect(feedMoves(10, 0, 10 + FEED.leadSeconds + 0.5, FEED.catchUpRate).rate).toBe(FEED.catchUpRate);
    expect(feedMoves(10, 0, 10 + FEED.leadSeconds + 0.5, 1).rate).toBe(1);
    expect(feedMoves(10, 0, 10 + FEED.leadSeconds, FEED.catchUpRate).rate).toBe(1);
  });

  test("a player far behind jumps to the lead before the newest, and gives back what lies behind that", () => {
    expect(feedMoves(2, 0, 2 + FEED.behindMostSeconds + 1, FEED.catchUpRate)).toEqual({
      removeUntil: null,
      jumpTo: 2 + FEED.behindMostSeconds + 1 - FEED.leadSeconds,
      rate: 1,
    });
    expect(feedMoves(1, 0, 60, 1)).toEqual({
      removeUntil: 60 - FEED.leadSeconds - FEED.keepSeconds,
      jumpTo: 60 - FEED.leadSeconds,
      rate: 1,
    });
  });
});

describe("which moment the player plays", () => {
  const AT = Date.parse("2027-01-11T08:00:00Z");

  test("the box's word is taken as it is: the start of what was handed over played when it said", () => {
    expect(heardOffset(null, AT, 3, true)).toBe(AT - 3000);
    expect(heardOffset(AT - 2000, AT, 3, true)).toBe(AT - 3000);
  });

  test("without it, the first answer sets it: the end of the sound played about when it came in", () => {
    expect(heardOffset(null, AT, 3, false)).toBe(AT - 3000);
  });

  test("an answer that came quicker is taken at once; a slower one moves it a little", () => {
    const held = AT - 3000;
    expect(heardOffset(held, AT + 700, 4, false)).toBe(AT - 3300);
    expect(heardOffset(held, AT + 1500, 4, false)).toBe(held + 500 * FEED.heardDrift);
  });

  test("a sound that jumped ahead is taken as it is", () => {
    const held = AT - 3000;
    expect(heardOffset(held, AT + 30_000, 4, false)).toBe(AT + 26_000);
  });
});

describe("askAnswer", () => {
  test("sound, or none yet", () => {
    expect(askAnswer(200)).toBe("sound");
    expect(askAnswer(204)).toBe("sound");
  });
  test("no answer in time, or a cloud in trouble for a moment, is ridden out", () => {
    for (const status of [null, 408, 429, 500, 502, 503, 504]) expect(askAnswer(status)).toBe("missed");
  });
  test("a refusal ends the feed", () => {
    for (const status of [400, 401, 403, 404]) expect(askAnswer(status)).toBe("refused");
  });
});
