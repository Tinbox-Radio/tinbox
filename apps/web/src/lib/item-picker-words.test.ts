import { describe, expect, test } from "bun:test";
import type { LibraryItem } from "../api/library.ts";
import { PICKER_SHOWS, pickedLine, pickerAsked, problemOf, resultLine, resultsWords } from "./item-picker-words.ts";

const SECOND = 1000;

const AUDIO = { id: "aud", bytes: 1000, analysed: true, durationMs: 8 * SECOND, loudnessLufs: -16, format: null };

const item = (more: Partial<LibraryItem> = {}): LibraryItem => ({
  id: "itm",
  kind: "jingle",
  title: "Top of the hour",
  artists: [],
  categoryIds: [],
  attributes: {},
  year: null,
  album: null,
  code: null,
  dayPartId: null,
  cues: null,
  lengthMs: 8 * SECOND,
  audio: { ...AUDIO, faults: [] },
  sourcePath: null,
  archived: false,
  createdAt: "2026-12-07T08:00:00.000Z",
  updatedAt: "2026-12-07T08:00:00.000Z",
  ...more,
});

describe("the item picker", () => {
  test("a search asks the library for a few items by the words that were typed", () => {
    expect(pickerAsked("tide")).toEqual({ q: "tide", limit: PICKER_SHOWS, offset: 0 });
  });

  test("an item of the library is judged as a day's log judges it", () => {
    expect(problemOf(item())).toBeNull();
    expect(problemOf(item({ archived: true, audio: null }))).toBe("archived");
    expect(problemOf(item({ audio: null }))).toBe("no_audio");
    expect(problemOf(item({ audio: { ...AUDIO, faults: ["low_bitrate", "silent"] } }))).toBe("bad_file");
    expect(problemOf(item({ audio: { ...AUDIO, faults: ["unreadable"] } }))).toBe("bad_file");
    expect(problemOf(item({ audio: { ...AUDIO, faults: ["odd_sample_rate"] } }))).toBe("bad_file");
    // A fault that only warns keeps nothing off air.
    expect(problemOf(item({ audio: { ...AUDIO, faults: ["low_bitrate"] } }))).toBeNull();
    expect(problemOf(item({ lengthMs: null }))).toBe("no_length");
  });

  test("a found item says who performs it, what it is, and why it would not play", () => {
    expect(resultLine(item())).toBe("Jingle");
    expect(
      resultLine(
        item({
          kind: "song",
          artists: [
            { id: "a1", name: "The Tidelines" },
            { id: "a2", name: "Nora Quay" },
          ],
        }),
      ),
    ).toBe("The Tidelines, Nora Quay · Song");
    expect(resultLine(item({ audio: null, lengthMs: null }))).toBe("Jingle · No audio");
    expect(resultLine(item({ audio: { ...AUDIO, faults: ["silent"] } }))).toBe("Jingle · Bad file");
  });

  test("the chosen item says who performs it, what it is and how long", () => {
    expect(pickedLine({ artists: ["The Tidelines"], kind: "song", lengthMs: 225 * SECOND })).toBe(
      "The Tidelines · Song · 3:45",
    );
    expect(pickedLine({ artists: [], kind: "jingle", lengthMs: null })).toBe("Jingle");
    // An item nothing is known of any more has nothing to say.
    expect(pickedLine({ artists: [], kind: null, lengthMs: null })).toBeNull();
  });

  test("what is said under the results: still asking, failed, nothing, or more than shows", () => {
    expect(resultsWords("tide", undefined, null)).toBe("Searching the library…");
    expect(resultsWords("tide", undefined, "The library could not be read.")).toBe("The library could not be read.");
    expect(resultsWords("tide", { total: 0 }, null)).toBe(
      "Nothing in the library matches “tide”. An item that is put away is not found here.",
    );
    expect(resultsWords("tide", { total: 3 }, null)).toBeNull();
    expect(resultsWords("tide", { total: PICKER_SHOWS }, null)).toBeNull();
    expect(resultsWords("tide", { total: 23 }, null)).toBe("The first 8 of 23: type more to find the others.");
    // What was found before stays while the next answer is on its way or fails.
    expect(resultsWords("tide", { total: 3 }, "The library could not be read.")).toBeNull();
  });
});
