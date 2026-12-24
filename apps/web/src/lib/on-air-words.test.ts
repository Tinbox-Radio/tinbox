import { describe, expect, test } from "bun:test";
import type { OnAir, OnAirNow, OnAirRow } from "../api/on-air.ts";
import {
  ON_AIR_EVERY_MS,
  ON_AIR_SOON_MS,
  artistWords,
  askAgainIn,
  categoryWords,
  clipStretch,
  contentWords,
  followHeard,
  gettingWords,
  HEARD_MOST_BEHIND_MS,
  heardWords,
  hourWords,
  kindWords,
  lengthWords,
  markOf,
  progressOf,
  remainingWords,
  rememberClip,
  rowLengthMs,
  rowStart,
  screenNow,
  SEEN_CLIPS,
  stateWords,
  titleWords,
  unheardWords,
} from "./on-air-words.ts";

const at = (time: string): string => `2026-12-08T${time}.000Z`;
const ms = (time: string): number => Date.parse(at(time));

const row = (over: Partial<OnAirRow> = {}): OnAirRow => ({
  entryId: "ent_01",
  kind: "item",
  content: "song",
  title: "Low Tide",
  artists: ["The Breakwaters"],
  category: "Hits",
  start: "follow",
  reserve: false,
  lengthMs: 254_000,
  state: "queued",
  note: null,
  problem: null,
  plannedAt: at("13:24:00"),
  startedAt: null,
  playedMs: null,
  expectedAt: at("13:24:40"),
  ...over,
});

const current = (over: Partial<OnAirNow> = {}): OnAirNow => ({
  kind: "item",
  part: "clip",
  content: "song",
  title: "Harbour Lights",
  artists: ["Mila Verstraete"],
  category: "Gold",
  of: null,
  startedAt: at("13:20:26"),
  endsAt: at("13:24:40"),
  cut: false,
  introMs: 12_000,
  audio: { fileId: "med_01", fromMs: 400, untilMs: 214_400 },
  ...over,
});

const view = (over: Partial<OnAir> = {}): OnAir => ({
  now: at("13:23:07"),
  box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:23:00"), heard: true, audio: null },
  current: current(),
  next: [],
  hour: { startsAt: at("13:00:00"), endsAt: at("14:00:00"), scheduled: true, rows: [] },
  ...over,
});

describe("the moment on the screen", () => {
  test("is the API's clock plus the time since its answer came, whatever the browser's clock says", () => {
    // The browser's clock is two minutes ahead of the API's.
    const readAt = ms("13:25:07");
    expect(screenNow(readAt, { now: at("13:23:07") }, readAt)).toBe(ms("13:23:07"));
    expect(screenNow(readAt + 3_400, { now: at("13:23:07") }, readAt)).toBe(ms("13:23:07") + 3_400);
  });

  test("never runs backwards when the browser's clock is set back", () => {
    const readAt = ms("13:25:07");
    expect(screenNow(readAt - 60_000, { now: at("13:23:07") }, readAt)).toBe(ms("13:23:07"));
  });
});

describe("how soon to ask again", () => {
  test("every five seconds while a clip plays on", () => {
    expect(askAgainIn(view(), ms("13:23:07"))).toBe(ON_AIR_EVERY_MS);
    expect(askAgainIn(undefined, ms("13:23:07"))).toBe(ON_AIR_EVERY_MS);
  });

  test("every two seconds around a hand-over: in the clip's last ten seconds and past its end", () => {
    expect(askAgainIn(view(), ms("13:24:29"))).toBe(ON_AIR_EVERY_MS);
    expect(askAgainIn(view(), ms("13:24:30"))).toBe(ON_AIR_SOON_MS);
    expect(askAgainIn(view(), ms("13:24:50"))).toBe(ON_AIR_SOON_MS);
  });

  test("every two seconds while a heard box has nothing on air", () => {
    expect(askAgainIn(view({ current: null }), ms("13:23:07"))).toBe(ON_AIR_SOON_MS);
  });

  test("no faster when the box is not heard, or when there is none: nothing new is coming", () => {
    const unheard = view({
      box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:10:00"), heard: false, audio: null },
    });
    expect(askAgainIn(unheard, ms("13:24:35"))).toBe(ON_AIR_EVERY_MS);
    expect(askAgainIn(view({ box: null, current: null }), ms("13:24:35"))).toBe(ON_AIR_EVERY_MS);
  });

  test("a clip nobody knows the end of is asked about at the usual pace", () => {
    expect(askAgainIn(view({ current: current({ endsAt: null }) }), ms("13:40:00"))).toBe(ON_AIR_EVERY_MS);
  });
});

describe("lengths", () => {
  test("read to the second", () => {
    expect(lengthWords(254_000)).toBe("4:14");
    expect(lengthWords(7_000)).toBe("0:07");
    expect(lengthWords(0)).toBe("0:00");
    expect(lengthWords(59_600)).toBe("1:00");
    expect(lengthWords(3_725_000)).toBe("1:02:05");
    expect(lengthWords(-5_000)).toBe("0:00");
  });

  test("what is left counts down behind a real minus sign", () => {
    expect(remainingWords(93_000)).toBe("−1:33");
    expect(remainingWords(0)).toBe("−0:00");
  });
});

describe("how far the clip on air is", () => {
  test("played, left and length always add up", () => {
    const progress = progressOf(current(), ms("13:23:07"));
    expect(progress.elapsedMs).toBe(161_000);
    expect(progress.totalMs).toBe(254_000);
    expect(progress.leftMs).toBe(93_000);
    expect(progress.fraction).toBeCloseTo(161 / 254, 5);
    expect(progress.intro).toBeCloseTo(12 / 254, 5);
    for (const moment of [ms("13:20:26") + 1, ms("13:21:00") + 999, ms("13:24:39") + 500]) {
      const told = progressOf(current(), moment);
      expect((told.elapsedMs ?? 0) + (told.leftMs ?? 0)).toBe(told.totalMs ?? -1);
    }
  });

  test("the seconds turn over when a whole second has passed", () => {
    expect(progressOf(current(), ms("13:20:26") + 999).elapsedMs).toBe(0);
    expect(progressOf(current(), ms("13:20:27")).elapsedMs).toBe(1_000);
  });

  test("it never runs past its end, nor before its start", () => {
    const late = progressOf(current(), ms("13:30:00"));
    expect(late).toMatchObject({ elapsedMs: 254_000, leftMs: 0, fraction: 1 });
    const early = progressOf(current(), ms("13:20:00"));
    expect(early).toMatchObject({ elapsedMs: 0, leftMs: 254_000, fraction: 0 });
  });

  test("a clip nobody knows the end of only counts up", () => {
    expect(progressOf(current({ endsAt: null }), ms("13:23:07"))).toEqual({
      elapsedMs: 161_000,
      totalMs: null,
      leftMs: null,
      fraction: null,
      intro: null,
    });
  });

  test("no intro mark without an intro, or for one as long as the clip", () => {
    expect(progressOf(current({ introMs: null }), ms("13:23:07")).intro).toBeNull();
    expect(progressOf(current({ introMs: 254_000 }), ms("13:23:07")).intro).toBeNull();
  });

  test("a clip that starts and ends in the same instant is over", () => {
    const none = progressOf(current({ endsAt: at("13:20:26") }), ms("13:23:07"));
    expect(none).toMatchObject({ elapsedMs: 0, totalMs: 0, leftMs: 0, fraction: 1 });
  });
});

describe("what something is", () => {
  test("the mark and the word of what it sounds like", () => {
    expect(markOf("song")).toBe("music");
    expect(markOf("jingle")).toBe("jingles");
    expect(markOf("promo")).toBe("jingles");
    expect(markOf("spot")).toBe("ads");
    expect(markOf("news")).toBe("news");
    expect(markOf("weather")).toBe("weather");
    expect(markOf("other")).toBeNull();
    expect(markOf(null)).toBeNull();
    expect(contentWords("song")).toBe("Music");
    expect(contentWords("spot")).toBe("Ads");
    expect(contentWords("other")).toBeNull();
    expect(contentWords(null)).toBeNull();
  });

  test("the clip on air says what it is and where it belongs", () => {
    expect(kindWords(current())).toBe("Music · Gold");
    expect(kindWords(current({ content: "spot", category: null, of: "After the news" }))).toBe("Ads · After the news");
    expect(kindWords(current({ content: "news", category: null, of: null }))).toBe("News");
    expect(kindWords(current({ content: null, category: null, of: null }))).toBeNull();
  });

  test("a title also for what the library no longer has", () => {
    expect(titleWords(row())).toBe("Low Tide");
    expect(titleWords(row({ title: null }))).toBe("An item that is no longer in the library");
    expect(titleWords(row({ title: null, kind: "emergency" }))).toBe("A clip of the emergency list");
    expect(titleWords(row({ title: null, kind: "other" }))).toBe("Not known");
  });

  test("artists on one line", () => {
    expect(artistWords(["The Breakwaters", "Mila Verstraete"])).toBe("The Breakwaters, Mila Verstraete");
    expect(artistWords([])).toBeNull();
  });

  test("the category, or what it is when it has none", () => {
    expect(categoryWords(row())).toBe("Hits");
    expect(categoryWords(row({ kind: "bulletin", content: "news", category: null }))).toBe("News");
    expect(categoryWords(row({ content: null, category: null }))).toBeNull();
  });
});

const word = (over: Partial<OnAirRow>, heard = true) => stateWords(row(over), heard);

describe("how a row stands", () => {
  test("what is to come", () => {
    expect(word({})).toEqual({ word: "Queued", tone: "neutral", live: false });
    expect(word({ start: "soft" }).word).toBe("Queued");
    expect(word({ start: "fixed" }).word).toBe("Fixed");
    expect(word({ reserve: true, expectedAt: null }).word).toBe("Reserve");
  });

  test("what is on air is live only while the box is heard", () => {
    expect(word({ state: "on_air" })).toEqual({ word: "LIVE", tone: "neutral", live: true });
    expect(word({ state: "on_air" }, false)).toEqual({ word: "Last heard", tone: "neutral", live: false });
  });

  test("what has been", () => {
    expect(word({ state: "played" }).word).toBe("Played");
    expect(word({ state: "played", note: "cut" }).word).toBe("Cut");
    expect(word({ state: "played", note: "fallback" })).toMatchObject({ word: "Fallback", tone: "warning" });
    expect(word({ state: "played", note: "stale" })).toMatchObject({ word: "Stale", tone: "warning" });
    expect(word({ state: "played", kind: "emergency", entryId: null })).toMatchObject({
      word: "Emergency list",
      tone: "warning",
    });
    expect(word({ state: "skipped" }).word).toBe("Skipped");
    expect(word({ state: "failed" })).toMatchObject({ word: "Failed", tone: "error" });
  });

  test("what cannot play says why, before and after its time", () => {
    expect(word({ problem: "no_audio", expectedAt: null })).toMatchObject({ word: "No audio", tone: "warning" });
    expect(word({ problem: "no_audio", state: "skipped" }).word).toBe("No audio");
    expect(word({ problem: "bad_file" }).word).toBe("Bad file");
    expect(word({ problem: "no_length" }).word).toBe("No length");
    expect(word({ problem: "unknown_item" }).word).toBe("Item gone");
    // Put away after the hour was made: no box plays it, though the plan still has it.
    expect(word({ problem: "archived", expectedAt: null })).toMatchObject({ word: "Archived", tone: "warning" });
  });
});

describe("a row's time and length", () => {
  test("when it went on air, else when it is expected; never where the plan had it", () => {
    expect(rowStart(row({ state: "played", startedAt: at("13:20:26") }))).toBe(at("13:20:26"));
    expect(rowStart(row())).toBe(at("13:24:40"));
    expect(rowStart(row({ expectedAt: null }))).toBeNull();
    expect(rowStart(row({ state: "skipped", expectedAt: null }))).toBeNull();
  });

  test("how long it was on air once it has left it, the plan's length before", () => {
    expect(rowLengthMs(row())).toBe(254_000);
    expect(rowLengthMs(row({ state: "played", playedMs: 251_300 }))).toBe(251_300);
    expect(rowLengthMs(row({ state: "on_air", playedMs: null }))).toBe(254_000);
    expect(rowLengthMs(row({ lengthMs: null }))).toBeNull();
  });

  test("the hour on the station's clock", () => {
    const hour = { startsAt: at("13:00:00"), endsAt: at("14:00:00") };
    expect(hourWords(hour, "Europe/Brussels")).toBe("14:00–15:00");
    expect(hourWords(hour, "UTC")).toBe("13:00–14:00");
  });
});

describe("a box that is not heard", () => {
  const now = new Date(at("13:23:07"));

  test("nothing to say while it is heard, or without a box", () => {
    expect(unheardWords(view().box, "Europe/Brussels", now)).toBeNull();
    expect(unheardWords(null, "Europe/Brussels", now)).toBeNull();
  });

  test("says when it last spoke, and that silence is not dead air", () => {
    const words = unheardWords(
      { id: "box_01", name: "Studio rack", lastSeenAt: at("13:10:00"), heard: false, audio: null },
      "Europe/Brussels",
      now,
    );
    expect(words?.title).toBe("Studio rack was last heard 14:10");
    expect(words?.text).toContain("plays on from its own disk");
  });

  test("a box that never spoke", () => {
    const words = unheardWords(
      { id: "box_01", name: "Studio rack", lastSeenAt: null, heard: false, audio: null },
      "Europe/Brussels",
      now,
    );
    expect(words?.title).toBe("Studio rack has not spoken to Tinbox yet");
  });
});

describe("the stretch of the file on air", () => {
  const playing = { elapsedMs: 30_000, totalMs: 214_000 };

  test("from where it went on air to where it hands over, with how far it got", () => {
    expect(clipStretch(current(), playing, 230_000)).toEqual({
      fromMs: 400,
      toMs: 214_400,
      playedMs: 30_400,
      introMs: 12_400,
    });
  });

  test("without an end of its own, it ends where the plan ends it, and never past the file", () => {
    const open = current({ audio: { fileId: "med_01", fromMs: 0, untilMs: null } });
    expect(clipStretch(open, { elapsedMs: 5000, totalMs: 60_000 }, 230_000)).toMatchObject({ toMs: 60_000 });
    expect(clipStretch(open, { elapsedMs: 5000, totalMs: null }, 230_000)).toMatchObject({ toMs: 230_000 });
    expect(clipStretch(open, { elapsedMs: 500_000, totalMs: 900_000 }, 230_000)).toMatchObject({
      toMs: 230_000,
      playedMs: 230_000,
    });
  });

  test("a clip that will be cut is drawn to the cut, so that the drawing and the times say the same", () => {
    const cut = current({ cut: true, audio: { fileId: "med_01", fromMs: 0, untilMs: 174_000 } });
    expect(clipStretch(cut, { elapsedMs: 30_000, totalMs: 60_000 }, 180_000)).toMatchObject({
      toMs: 60_000,
      playedMs: 30_000,
    });
  });

  test("an intro past the end is no mark, and a clip without a file shows nothing", () => {
    expect(clipStretch(current({ introMs: 300_000 }), playing, 230_000)?.introMs).toBeNull();
    expect(clipStretch(current({ audio: null }), playing, 230_000)).toBeNull();
    expect(clipStretch(current(), playing, 0)).toBeNull();
  });
});

describe("following what a listener hears", () => {
  const before = current({ title: "Low Tide", startedAt: at("13:16:10"), endsAt: at("13:20:26") });
  const now = current();

  test("the clips seen are kept in the order they went on air, each once, the last few", () => {
    expect(rememberClip([], now)).toEqual([now]);
    expect(rememberClip([now], before)).toEqual([before, now]);
    // The same clip told again, with something new about it, takes its own place.
    const cut = { ...now, cut: true };
    expect(rememberClip([before, now], cut)).toEqual([before, cut]);
    const many = Array.from({ length: SEEN_CLIPS + 2 }, (_, n) => current({ startedAt: at(`13:0${n}:00`) }));
    const kept = many.reduce<OnAirNow[]>((seen, clip) => rememberClip(seen, clip), []);
    expect(kept).toEqual(many.slice(-SEEN_CLIPS));
  });

  test("without a listener it shows what plays now", () => {
    expect(followHeard([before, now], now, ms("13:20:28"), null)).toEqual({
      clip: now,
      atMs: ms("13:20:28"),
      behindMs: null,
    });
  });

  test("a listener a few seconds behind still hears the clip before, and it shows that", () => {
    expect(followHeard([before, now], now, ms("13:20:28"), ms("13:20:25"))).toEqual({
      clip: before,
      atMs: ms("13:20:25"),
      behindMs: 3000,
    });
    expect(followHeard([before, now], now, ms("13:20:30"), ms("13:20:27"))).toMatchObject({
      clip: now,
      behindMs: 3000,
    });
    // A clip before any seen: what plays now, from its start.
    expect(followHeard([now], now, ms("13:20:28"), ms("13:20:25"))).toMatchObject({ clip: now, behindMs: 3000 });
  });

  test("a moment heard that makes no sense is not followed", () => {
    expect(followHeard([now], now, ms("13:21:00"), ms("13:21:00") - HEARD_MOST_BEHIND_MS - 1)).toMatchObject({
      behindMs: null,
    });
    // Ahead of now, by a clock a little off: it is now.
    expect(followHeard([now], now, ms("13:21:00"), ms("13:21:01"))).toEqual({
      clip: now,
      atMs: ms("13:21:00"),
      behindMs: 0,
    });
  });

  test("it says how far behind, in whole seconds, never under one", () => {
    expect(heardWords(2400)).toBe("As you hear it, 2 s behind");
    expect(heardWords(0)).toBe("As you hear it, 1 s behind");
  });
});

describe("a box still getting its audio", () => {
  const box = { id: "box_01", name: "Studio rack", lastSeenAt: at("13:23:00"), heard: true };

  test("says how far it is, and why it is silent", () => {
    expect(gettingWords({ ...box, audio: { wanted: 840, missing: 528, at: at("13:23:00") } })).toEqual({
      title: "Studio rack is getting the audio it plays",
      text: "312 of 840 files are on the box. A day plays once all its files are there: until today's are, the box is silent, and then it starts by itself.",
      count: "312 of 840 files",
    });
  });

  test("says nothing once all of it is there, or when the box never said", () => {
    expect(gettingWords({ ...box, audio: { wanted: 840, missing: 0, at: at("13:23:00") } })).toBeNull();
    expect(gettingWords({ ...box, audio: null })).toBeNull();
    expect(gettingWords(null)).toBeNull();
  });
});
