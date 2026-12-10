import { describe, expect, test } from "bun:test";
import type { AudioFormat, Category, ItemAudio, LibraryItem } from "../api/library.ts";
import {
  PAGE_SIZE,
  addressOf,
  artistsWords,
  askedOf,
  categoryNames,
  categoryTree,
  codingWords,
  countWords,
  cueRows,
  cueSourceWords,
  cueWords,
  cuesPastFileWords,
  faultWords,
  fileSizeWords,
  isNarrowed,
  itemsAsked,
  kindMark,
  kindWords,
  kindsWords,
  loudnessWords,
  offAirWords,
  pageWords,
  pagesAround,
  qualityOf,
  showWords,
} from "./library-words.ts";

const MP3: AudioFormat = {
  container: "mp3",
  codec: "mp3",
  lossy: true,
  sampleRate: 44_100,
  channels: 2,
  bitrateKbps: 192,
};

const audio = (over: Partial<ItemAudio> = {}): ItemAudio => ({
  id: "med_1",
  bytes: 6_300_000,
  analysed: true,
  durationMs: 254_000,
  loudnessLufs: -9.4,
  format: MP3,
  faults: [],
  ...over,
});

const category = (id: string, name: string, parentId: string | null = null, items = 0): Category => ({
  id,
  parentId,
  name,
  items,
});

/** What a way of showing asks of the API, besides the page. */
const of = (show: string) => {
  const { limit: _limit, offset: _offset, ...rest } = itemsAsked(askedOf({ show }));
  return rest;
};

describe("what the address asks for", () => {
  test("nothing in it asks for everything, from the first page", () => {
    const asked = askedOf({});
    expect(asked).toEqual({ q: "", kind: null, show: null, category: null, page: 1 });
    expect(isNarrowed(asked)).toBe(false);
    expect(itemsAsked(asked)).toEqual({ limit: PAGE_SIZE, offset: 0 });
    expect(addressOf(asked)).toEqual({});
  });

  test("words, a kind, what is wrong, a category and a page are asked of the API as it takes them", () => {
    const asked = askedOf({ q: " tram ", kind: "song", show: "fault", category: "cat_1", page: "3" });
    expect(asked).toEqual({ q: "tram", kind: "song", show: "fault", category: "cat_1", page: 3 });
    expect(isNarrowed(asked)).toBe(true);
    expect(itemsAsked(asked)).toEqual({
      q: "tram",
      kind: "song",
      categoryId: "cat_1",
      fault: "any",
      limit: PAGE_SIZE,
      offset: 2 * PAGE_SIZE,
    });
    expect(addressOf(asked)).toEqual({ q: "tram", kind: "song", show: "fault", category: "cat_1", page: 3 });
  });

  test("each way of showing is one question to the API", () => {
    expect(of("no-audio")).toEqual({ audio: "missing" });
    expect(of("shared")).toEqual({ audio: "shared" });
    expect(of("fault")).toEqual({ fault: "any" });
    expect(of("archived")).toEqual({ archived: "only" });
  });

  test("a search for a year arrives as a number and is still words", () => {
    expect(askedOf({ q: 1999 }).q).toBe("1999");
  });

  test("what this screen does not know is not asked for", () => {
    expect(askedOf({ kind: "album", show: "everything", category: "", page: 0, q: ["a"] })).toEqual(askedOf({}));
    expect(askedOf({ page: "two" }).page).toBe(1);
    expect(askedOf({ page: 2.5 }).page).toBe(1);
    expect(askedOf({ page: -1 }).page).toBe(1);
    // More than the API takes in one question.
    expect(askedOf({ q: "a".repeat(300) }).q).toHaveLength(100);
  });

  test("the words for what shows", () => {
    expect(showWords(null)).toBe("Everything");
    expect(showWords("no-audio")).toBe("Without audio");
    expect(showWords("archived")).toBe("Put away");
  });
});

describe("pages", () => {
  test("which items of how many a page shows", () => {
    expect(pageWords(1234, 1, 50)).toBe("1–50 of 1,234");
    expect(pageWords(1234, 25, 34)).toBe("1,201–1,234 of 1,234");
    expect(pageWords(3, 1, 3)).toBe("1–3 of 3");
    expect(pageWords(0, 1, 0)).toBeNull();
  });

  test("the pages around one", () => {
    expect(pagesAround(1234, 1)).toEqual({ before: null, after: 2 });
    expect(pagesAround(1234, 2)).toEqual({ before: 1, after: 3 });
    expect(pagesAround(1234, 25)).toEqual({ before: 24, after: null });
    expect(pagesAround(50, 1)).toEqual({ before: null, after: null });
    expect(pagesAround(0, 1)).toEqual({ before: null, after: null });
    // A page past the end leads back to the last one there is.
    expect(pagesAround(120, 9)).toEqual({ before: 3, after: null });
  });

  test("a count is written with its thousands apart", () => {
    expect(countWords(26_418)).toBe("26,418");
    expect(countWords(7)).toBe("7");
  });
});

describe("the categories as a tree", () => {
  test("every category is followed by what lies below it, names in order", () => {
    const tree = categoryTree([
      category("c4", "Jingles", null, 4),
      category("c2", "Hits", "c1", 15),
      category("c1", "Music", null, 1),
      category("c3", "Gold", "c1", 9),
      category("c5", "Eighties", "c3", 3),
    ]);
    expect(tree.map((row) => `${" ".repeat(row.depth)}${row.category.name}`)).toEqual([
      "Jingles",
      "Music",
      " Gold",
      "  Eighties",
      " Hits",
    ]);
    // A category counts what choosing it shows: its own items and those of everything below it.
    expect(tree.map((row) => row.items)).toEqual([4, 28, 12, 3, 15]);
  });

  test("a category whose parent is not there, or that lies in a circle, is not left out", () => {
    const tree = categoryTree([category("a", "A", "gone", 1), category("b", "B", "c", 2), category("c", "C", "b", 5)]);
    expect(tree.map((row) => [row.category.name, row.depth, row.items])).toEqual([
      ["A", 0, 1],
      ["B", 0, 7],
      ["C", 1, 5],
    ]);
  });

  test("an item's categories by name; one made a moment ago is left out until it is known", () => {
    const known = [category("c1", "Hits"), category("c2", "Gold")];
    expect(categoryNames({ categoryIds: ["c1", "c2", "c9"] }, known)).toEqual(["Gold", "Hits"]);
    expect(categoryNames({ categoryIds: [] }, known)).toEqual([]);
  });
});

describe("an item's audio in words", () => {
  test("how it stands, as badges", () => {
    expect(qualityOf({ audio: null })).toEqual([{ tone: "warning", word: "No audio" }]);
    expect(
      qualityOf({ audio: audio({ analysed: false, durationMs: null, loudnessLufs: null, format: null }) }),
    ).toEqual([{ tone: "neutral", word: "Not measured yet" }]);
    expect(qualityOf({ audio: audio() })).toEqual([{ tone: "ok", word: "Clean" }]);
  });

  test("every fault is a badge, and what keeps the file off air comes first", () => {
    expect(qualityOf({ audio: audio({ faults: ["low_bitrate", "silent", "clipping"] }) })).toEqual([
      { tone: "error", word: "Silent" },
      { tone: "warning", word: "Low bit rate" },
      { tone: "warning", word: "Clipping" },
    ]);
  });

  test("every fault the API knows has a name and a sentence, and one it learns later is still a fault", () => {
    const known = [
      "unreadable",
      "silent",
      "flipped_channel",
      "one_side_silent",
      "low_bitrate",
      "low_sample_rate",
      "odd_sample_rate",
      "clipping",
      "dropouts",
      "dead_air",
    ];
    const words = known.map((fault) => faultWords(fault));
    expect(new Set(words.map((one) => one.word)).size).toBe(known.length);
    for (const one of words) {
      expect(one.word).not.toBe("A fault");
      expect(one.means.endsWith(".")).toBe(true);
    }
    expect(words.filter((one) => one.tone === "error").map((one) => one.word)).toEqual(["Cannot be played", "Silent"]);
    expect(faultWords("wow_and_flutter")).toEqual({
      tone: "warning",
      word: "A fault",
      means: "Something is wrong with this file.",
    });
  });

  test("why an item cannot go on air, as the API judges it for a day's log", () => {
    expect(offAirWords({ audio: null, lengthMs: 200_000 })).toBe("No audio is stored for it.");
    expect(offAirWords({ audio: audio({ faults: ["unreadable"], durationMs: null }), lengthMs: null })).toBe(
      "Its file cannot be played.",
    );
    expect(offAirWords({ audio: audio({ faults: ["silent"] }), lengthMs: 200_000 })).toBe("Its file is silent.");
    expect(offAirWords({ audio: audio({ durationMs: null }), lengthMs: null })).toBe(
      "Neither its cue points nor its file say how long it is.",
    );
    // A fault that is heard does not keep it off air, and a file not measured yet may still be fine.
    expect(offAirWords({ audio: audio({ faults: ["clipping", "low_bitrate"] }), lengthMs: 200_000 })).toBeNull();
    expect(offAirWords({ audio: audio({ analysed: false, durationMs: null }), lengthMs: null })).toBeNull();
    expect(offAirWords({ audio: audio(), lengthMs: 200_000 })).toBeNull();
  });

  test("how a file is coded", () => {
    expect(codingWords(MP3)).toBe("MP3, 192 kbps, 44.1 kHz, stereo");
    expect(
      codingWords({
        container: "wave",
        codec: "pcm_s16le",
        lossy: false,
        sampleRate: 48_000,
        channels: 2,
        bitrateKbps: 1536,
      }),
    ).toBe("WAV, 1536 kbps, 48 kHz, stereo");
    expect(codingWords({ ...MP3, container: "aiff", codec: "pcm_s24be", channels: 1, bitrateKbps: 1058 })).toBe(
      "AIFF, 1058 kbps, 44.1 kHz, mono",
    );
    expect(codingWords({ ...MP3, container: "ogg", codec: "vorbis", bitrateKbps: 160 })).toBe(
      "Vorbis, 160 kbps, 44.1 kHz, stereo",
    );
    // A coding and a holder this page has no name for go by their own.
    expect(codingWords({ ...MP3, container: "mkv", codec: "wavpack" })).toBe("wavpack, 192 kbps, 44.1 kHz, stereo");
    expect(codingWords({ ...MP3, container: "raw", codec: "pcm_f32le" })).toBe("PCM, 192 kbps, 44.1 kHz, stereo");
  });

  test("loudness, with a minus sign that is one", () => {
    expect(loudnessWords(-9.44)).toBe("−9.4 LUFS");
    expect(loudnessWords(-23)).toBe("−23.0 LUFS");
    expect(loudnessWords(0)).toBe("0.0 LUFS");
  });

  test("a file's size", () => {
    expect(fileSizeWords(80_000)).toBe("80 kB");
    expect(fileSizeWords(120)).toBe("1 kB");
    expect(fileSizeWords(6_312_000)).toBe("6.3 MB");
    expect(fileSizeWords(48_400_000)).toBe("48 MB");
    expect(fileSizeWords(999_600)).toBe("1.0 MB");
    expect(fileSizeWords(1_400_000_000)).toBe("1.4 GB");
  });
});

describe("cue points", () => {
  const cues: NonNullable<LibraryItem["cues"]> = {
    inMs: 300,
    introMs: 12_300,
    outroMs: null,
    segueMs: 254_300,
    outMs: 257_300,
    source: "import",
  };

  test("a place in a file, to the tenth of a second", () => {
    expect(cueWords(300)).toBe("0:00.3");
    expect(cueWords(12_340)).toBe("0:12.3");
    expect(cueWords(254_300)).toBe("4:14.3");
    expect(cueWords(59_960)).toBe("1:00.0");
    expect(cueWords(0)).toBe("0:00.0");
  });

  test("the points that are set, in the order they come in the file", () => {
    expect(cueRows(cues).map((row) => [row.label, row.atMs])).toEqual([
      ["Start", 300],
      ["Intro ends", 12_300],
      ["Next starts", 254_300],
      ["End", 257_300],
    ]);
    expect(cueRows({ ...cues, inMs: null, introMs: null, segueMs: null, outMs: 5000 })).toHaveLength(1);
  });

  test("where they come from", () => {
    expect(cueSourceWords(cues)).toBe("They came with the import.");
    expect(cueSourceWords({ ...cues, source: "analysis" })).toBe("Tinbox measured them from the file.");
    expect(cueSourceWords({ ...cues, source: "manual" })).toBe("Somebody set them by hand.");
    expect(cueSourceWords({ ...cues, source: null })).toBeNull();
  });

  test("points past the end of the file are said to be for another recording", () => {
    // The points above reach 4:17.3 and the file is 4:14.0 long.
    expect(cuesPastFileWords({ cues, audio: audio() })).toBe(
      "The file is 4:14.0 long and 2 of them lie past its end, so they were set for another recording. A box plays no further than the file.",
    );
    expect(cuesPastFileWords({ cues: { ...cues, segueMs: 250_000 }, audio: audio() })).toBe(
      "The file is 4:14.0 long and “End” lies past its end, so they were set for another recording. A box plays no further than the file.",
    );
    // An end written a hair after the file's is the file's end.
    expect(cuesPastFileWords({ cues: { ...cues, segueMs: 250_000, outMs: 254_080 }, audio: audio() })).toBeNull();
    expect(cuesPastFileWords({ cues, audio: audio({ durationMs: 260_000 }) })).toBeNull();
    // Nothing to set them against.
    expect(cuesPastFileWords({ cues, audio: null })).toBeNull();
    expect(cuesPastFileWords({ cues, audio: audio({ durationMs: null }) })).toBeNull();
    expect(cuesPastFileWords({ cues: null, audio: audio() })).toBeNull();
  });
});

describe("kinds and artists", () => {
  test("a kind in one word, in many, and its colour mark", () => {
    expect(kindWords("song")).toBe("Song");
    expect(kindsWords("song")).toBe("Songs");
    expect(kindsWords("other")).toBe("Other");
    expect(kindMark("song")).toBe("music");
    expect(kindMark("spot")).toBe("ads");
    expect(kindMark("other")).toBeNull();
  });

  test("who sings, first-named first; nobody for an item that names nobody", () => {
    expect(
      artistsWords({
        artists: [
          { id: "a1", name: "Rosa" },
          { id: "a2", name: "The Regulars" },
        ],
      }),
    ).toBe("Rosa, The Regulars");
    expect(artistsWords({ artists: [] })).toBeNull();
  });
});
