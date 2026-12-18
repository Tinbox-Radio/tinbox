import { describe, expect, test } from "bun:test";
import { isWeekMask } from "@tinbox/db";
import {
  artistNames,
  cuesOf,
  distinctNames,
  keepersOf,
  kindOf,
  sourcePathOf,
  textOf,
  tidyLabel,
  titleOf,
  weekMaskOf,
  yearOf,
  type TwinCandidate,
} from "./map.ts";

describe("kinds", () => {
  test("Caliope's types map onto Tinbox's kinds", () => {
    expect(kindOf("Standard")).toBe("song");
    expect(kindOf("Jingle")).toBe("jingle");
    expect(kindOf("Commercial")).toBe("spot");
    expect(kindOf("Promo")).toBe("promo");
  });

  test("anything else is 'other'", () => {
    for (const type of ["Agenda", "Info", "Background", "", "  ", "Podcast"]) expect(kindOf(type)).toBe("other");
  });
});

describe("cue points", () => {
  // Real rows from Radio Beach's library.
  const binnen = { preroll: 0, intro: 31_648, outro: 5730, nextpoint: -5730, postroll: 0, length: 276_000 };
  const blackVelvet = { preroll: 380, intro: 22_861, outro: 6719, nextpoint: -5941, postroll: 11_721, length: 291_332 };

  test("positions are counted from the start of the file", () => {
    expect(cuesOf(binnen)).toEqual({
      cueInMs: 0,
      introMs: 31_648,
      outroMs: 270_270,
      segueMs: 270_270,
      cueOutMs: 276_000,
    });
  });

  test("outro and next point are measured back from where playback stops, not from the end of the file", () => {
    // 291,332 - 11,721 of silence = 279,611: playback stops there.
    expect(cuesOf(blackVelvet)).toEqual({
      cueInMs: 380,
      introMs: 23_241,
      outroMs: 272_892,
      segueMs: 273_670,
      cueOutMs: 279_611,
    });
  });

  test("the intro is measured from where playback starts, so it may be smaller than the preroll", () => {
    const item = { preroll: 16_938, intro: 6932, outro: 23_636, nextpoint: -23_636, postroll: 0, length: 203_000 };
    expect(cuesOf(item)).toMatchObject({ cueInMs: 16_938, introMs: 23_870, segueMs: 179_364 });
  });

  test("a value of zero means 'not set'", () => {
    const jingle = { preroll: 0, intro: 0, outro: 0, nextpoint: 0, postroll: 0, length: 5883 };
    expect(cuesOf(jingle)).toEqual({ cueInMs: 0, introMs: null, outroMs: null, segueMs: null, cueOutMs: 5883 });
  });

  test("an item without a length has no cue points", () => {
    expect(cuesOf({ ...binnen, length: 0 })).toBe("no_length");
    expect(cuesOf({ ...binnen, length: -1 })).toBe("no_length");
  });

  test("silence longer than the file leaves nothing to play", () => {
    expect(cuesOf({ ...binnen, preroll: 200_000, postroll: 80_000 })).toBe("cues_out_of_range");
  });

  test("a position outside what plays is dropped, the rest is kept", () => {
    const odd = { preroll: 1000, intro: 400_000, outro: 400_000, nextpoint: -400_000, postroll: 0, length: 10_000 };
    expect(cuesOf(odd)).toEqual({ cueInMs: 1000, introMs: null, outroMs: null, segueMs: null, cueOutMs: 10_000 });
  });

  test("negative silence is read as none", () => {
    expect(cuesOf({ ...binnen, preroll: -5, postroll: -5 })).toMatchObject({ cueInMs: 0, cueOutMs: 276_000 });
  });
});

describe("where the audio is", () => {
  test("the drive letter goes and the slashes turn", () => {
    expect(sourcePathOf("U:\\muziek1", "Marco Borsato - Binnen (1999).mp3")).toBe(
      "muziek1/Marco Borsato - Binnen (1999).mp3",
    );
    expect(sourcePathOf("u:\\Jingels nacht\\", "nacht leukste.mp3")).toBe("Jingels nacht/nacht leukste.mp3");
    expect(sourcePathOf("U:\\Reclame\\commercials voor playout\\", "CP00000331.mp3")).toBe(
      "Reclame/commercials voor playout/CP00000331.mp3",
    );
  });

  test("a file at the top of the drive, or with no folder at all", () => {
    expect(sourcePathOf("U:\\", "a.mp3")).toBe("a.mp3");
    expect(sourcePathOf(null, "a.mp3")).toBe("a.mp3");
  });

  test("no file name, no path", () => {
    expect(sourcePathOf("U:\\muziek1", null)).toBeNull();
    expect(sourcePathOf("U:\\muziek1", "  ")).toBeNull();
  });
});

describe("titles, years and names", () => {
  test("the title is trimmed; without one the file name stands in", () => {
    expect(titleOf({ name: " BINNEN ", fileName: "x.mp3" })).toBe("BINNEN");
    expect(titleOf({ name: " ", fileName: "nacht leukste.mp3" })).toBe("nacht leukste");
    expect(titleOf({ name: "", fileName: null })).toBeNull();
    expect(titleOf({ name: "", fileName: ".mp3" })).toBeNull();
  });

  test("Caliope's year 0 is no year", () => {
    expect(yearOf(2002)).toBe(2002);
    expect(yearOf(0)).toBeNull();
    expect(yearOf(null)).toBeNull();
    expect(yearOf(19)).toBeNull();
  });

  test("empty text is no text", () => {
    expect(textOf(" Vlaams ")).toBe("Vlaams");
    expect(textOf("  ")).toBeNull();
    expect(textOf(null)).toBeNull();
  });

  test("each artist once, in the order named", () => {
    expect(artistNames(["KATRINA", " THE WAVES ", "katrina", "", "  "])).toEqual(["KATRINA", "THE WAVES"]);
  });

  test("labels in capitals are made readable", () => {
    expect(tidyLabel("LANGUAGE")).toBe("Language");
    expect(tidyLabel("4 STARS")).toBe("4 stars");
    expect(tidyLabel("Engels")).toBe("Engels");
    expect(tidyLabel(" Jingles Bert ")).toBe("Jingles Bert");
  });

  test("two things in one place never end up with the same name", () => {
    const names = distinctNames([
      { id: 1, name: "Jingles" },
      { id: 2, name: "JINGLES" },
      { id: 3, name: "Jingles (2)" },
      { id: 4, name: " " },
      { id: 5, name: "Reclame" },
    ]);
    expect([...names]).toEqual([
      [1, "Jingles"],
      [2, "JINGLES (2)"],
      [3, "Jingles (2) (2)"],
      [4, "Unnamed"],
      [5, "Reclame"],
    ]);
  });
});

describe("day parts", () => {
  const afternoon = "000000000000111111000000";
  const all = "1".repeat(24);

  test("seven days become 168 hours, Monday first", () => {
    const mask = weekMaskOf({
      id: 1,
      name: "Weekday afternoons",
      days: [...Array<string>(5).fill(afternoon), all, all],
    });
    expect(mask).not.toBeNull();
    expect(isWeekMask(mask ?? "")).toBe(true);
    expect(mask?.slice(0, 24)).toBe(afternoon);
    expect(mask?.slice(120)).toBe(all + all);
  });

  test("a day part that allows every hour is no restriction", () => {
    expect(weekMaskOf({ id: 4, name: "All day", days: Array<string>(7).fill(all) })).toBeNull();
  });

  test("'Never' stays a real day part", () => {
    expect(weekMaskOf({ id: 5, name: "Never", days: Array<string>(7).fill("0".repeat(24)) })).toBe("0".repeat(168));
  });

  test("a day part with a day missing is refused", () => {
    expect(() => weekMaskOf({ id: 9, name: "Broken", days: [afternoon] })).toThrow("day part 9");
  });
});

const one = (id: number, extra: Partial<TwinCandidate> = {}): TwinCandidate => ({
  id,
  kind: "song",
  hidden: false,
  fileKey: "muziek1/song.mp3",
  mediaFileId: null,
  inLeafCategory: true,
  lastPlayedAt: null,
  ...extra,
});
const at = (day: number): Date => new Date(Date.UTC(2026, 11, day));

describe("songs that are one recording", () => {
  test("a song alone, and spots on one file, are left alone", () => {
    expect(keepersOf([one(1, { fileKey: "a.mp3" }), one(2, { fileKey: "b.mp3" })])).toEqual(new Map());
    expect(keepersOf([one(1, { kind: "spot" }), one(2, { kind: "spot" })])).toEqual(new Map());
    expect(keepersOf([one(1, { fileKey: null }), one(2, { fileKey: null })])).toEqual(new Map());
  });

  test("the copy in a category without children, where Caliope plays from, is kept", () => {
    expect(keepersOf([one(1, { inLeafCategory: false }), one(2)])).toEqual(
      new Map([
        [1, 2],
        [2, 2],
      ]),
    );
  });

  test("a hidden copy loses first, then the one played last wins, then the oldest id", () => {
    expect(keepersOf([one(1, { hidden: true }), one(2, { inLeafCategory: false })]).get(1)).toBe(2);
    expect(keepersOf([one(1, { lastPlayedAt: at(1) }), one(2, { lastPlayedAt: at(5) }), one(3)]).get(3)).toBe(2);
    expect(keepersOf([one(3), one(2)]).get(3)).toBe(2);
  });

  test("the copy kept before stays kept, unless the station hid it", () => {
    const now = [one(1, { lastPlayedAt: at(9) }), one(2)];
    expect(keepersOf(now, new Set([2])).get(1)).toBe(2);
    expect(keepersOf([one(1), one(2, { hidden: true })], new Set([2])).get(2)).toBe(1);
  });

  test("songs join through a file and through stored audio, also through each other", () => {
    const keepers = keepersOf([
      one(1, { fileKey: "muziek1980/twin.mp3" }),
      one(2, { fileKey: "muziek1980/twin.mp3", mediaFileId: "media_x" }),
      one(3, { fileKey: "muziek1990/other.mp3" }),
      one(4, { fileKey: "muziek1990/twin.mp3", mediaFileId: "media_x" }),
    ]);
    expect(keepers).toEqual(
      new Map([
        [1, 1],
        [2, 1],
        [4, 1],
      ]),
    );
  });
});
