import { describe, expect, test } from "bun:test";
import { breakKey } from "@tinbox/ads";
import { DayLog, type LogEntry } from "@tinbox/contract";
import { buildDayLog } from "./day-log.ts";
import {
  at,
  audio,
  breakEntry,
  bulletinEntry,
  day,
  feed,
  hourOf,
  iso,
  itemEntry,
  shaOf,
  song,
  ZONE,
} from "./testing.ts";

/** An entry in a few words: its id, how it starts, and `?` when it stands in reserve. */
const brief = (entry: LogEntry): string => {
  const start = entry.start.kind === "follow" ? "" : ` ${entry.start.kind}@${entry.start.at.slice(11, 19)}`;
  return `${entry.id}${start}${entry.reserve ? " ?" : ""}`;
};

const FIXED_TOP = { kind: "fixed", offsetMs: 0 } as const;

/** The name of a break of the test day, as the spots are filed under it. */
const key = (hour: number, breakTypeId: string, ordinal: number) =>
  breakKey({ hourStartsAt: at(hour), breakTypeId, ordinal });

describe("a day's schedule as the box plays it", () => {
  test("the day runs from midnight to midnight on the station's clock", () => {
    const built = buildDayLog(day());
    expect(built.log).toEqual({
      stationId: "stn_test",
      date: "2026-12-09",
      startsAt: "2026-12-08T23:00:00.000Z",
      endsAt: "2026-12-09T23:00:00.000Z",
      entries: [],
    });
    // The night the clocks go forward has 23 hours.
    const short = buildDayLog(day({ date: "2027-03-28" }));
    expect(Date.parse(short.log.endsAt) - Date.parse(short.log.startsAt)).toBe(23 * 3_600_000);
  });

  test("every item becomes a clip, in order, with the schedule entry's id", () => {
    const built = buildDayLog(
      day({
        songs: ["a", "b", "c"],
        hours: [hourOf(7, [itemEntry("e1", "a", { start: FIXED_TOP }), itemEntry("e2", "b"), itemEntry("e3", "c")])],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1 fixed@06:00:00", "e2", "e3"]);
    expect(built.log.entries[1]).toEqual({
      kind: "clip",
      id: "e2",
      start: { kind: "follow" },
      reserve: false,
      clip: {
        itemId: "b",
        sha256: shaOf("b"),
        cueInMs: 500,
        segueMs: 195_000,
        cueOutMs: 198_000,
        gainDb: 0,
        flipRight: false,
      },
    });
    expect(built.problems).toEqual([]);
    // It is what the contract says a box is sent.
    expect(DayLog.safeParse({ ...built.log, version: 1 }).success).toBe(true);
  });

  test("a time in the hour becomes an instant; reserve entries stay in reserve", () => {
    const built = buildDayLog(
      day({
        songs: ["a", "b", "c"],
        hours: [
          hourOf(13, [
            itemEntry("e1", "a", { start: { kind: "fixed", offsetMs: 0 } }),
            itemEntry("e2", "b", { start: { kind: "soft", offsetMs: 14 * 60_000 + 30_500 } }),
            itemEntry("e3", "c", { reserve: true }),
          ]),
        ],
      }),
    );
    expect(built.log.entries.map((entry) => entry.start)).toEqual([
      { kind: "fixed", at: "2026-12-09T12:00:00.000Z" },
      { kind: "soft", at: "2026-12-09T12:14:30.500Z" },
      { kind: "follow" },
    ]);
    expect(built.log.entries.map((entry) => entry.reserve)).toEqual([false, false, true]);
  });

  test("the files of the day are listed once each, in the order of their names", () => {
    const built = buildDayLog(
      day({
        songs: ["b", "a"],
        hours: [hourOf(7, [itemEntry("e1", "b"), itemEntry("e2", "a"), itemEntry("e3", "b")])],
      }),
    );
    expect(built.files).toEqual([
      { sha256: shaOf("a"), sizeBytes: 4_000_000 },
      { sha256: shaOf("b"), sizeBytes: 4_000_000 },
    ]);
  });

  test("hours are taken in order of time, and hours of other days are not the day's", () => {
    const built = buildDayLog(
      day({
        songs: ["a", "b", "c"],
        hours: [
          hourOf(8, [itemEntry("late", "b")]),
          hourOf(7, [itemEntry("early", "a")]),
          hourOf(24, [itemEntry("tomorrow", "c")]),
          hourOf(-1, [itemEntry("yesterday", "c")]),
        ],
        scheduledBefore: false,
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["early fixed@06:00:00", "late"]);
  });
});

describe("what cannot play", () => {
  test("is left out and named", () => {
    const built = buildDayLog(
      day({
        items: new Map([
          ["a", song("a")],
          ["quiet", song("quiet", { audio: null })],
          ["broken", song("broken", { audio: audio("broken", { faults: ["unreadable"] }) })],
          ["away", song("away", { archived: true })],
        ]),
        hours: [
          hourOf(0, [
            itemEntry("e1", "a"),
            itemEntry("e2", "quiet"),
            itemEntry("e3", "broken"),
            itemEntry("e4", "gone"),
            itemEntry("e5", "away"),
          ]),
        ],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1"]);
    expect(built.problems).toEqual([
      { kind: "not_playable", reason: "no_audio", role: "item", entryId: "e2", itemId: "quiet" },
      { kind: "not_playable", reason: "bad_file", role: "item", entryId: "e3", itemId: "broken" },
      { kind: "not_playable", reason: "unknown_item", role: "item", entryId: "e4", itemId: "gone" },
      { kind: "not_playable", reason: "archived", role: "item", entryId: "e5", itemId: "away" },
    ]);
    // A box is not kept fetching the file of an item that is put away.
    expect(built.files).toEqual([{ sha256: shaOf("a"), sizeBytes: 4_000_000 }]);
  });

  test("hands its start time to the next entry that is expected to play", () => {
    const items = new Map([
      ["a", song("a")],
      ["b", song("b")],
      ["signal", song("signal", { audio: null })],
    ]);
    const built = buildDayLog(
      day({
        items,
        hours: [
          hourOf(7, [
            itemEntry("signal", "signal", { start: FIXED_TOP }),
            itemEntry("spare", "a", { reserve: true }),
            itemEntry("first", "a"),
            itemEntry("second", "b"),
          ]),
        ],
      }),
    );
    // The hour still starts on time, with the first song; the spare one keeps standing by.
    expect(built.log.entries.map(brief)).toEqual(["spare ?", "first fixed@06:00:00", "second"]);
  });

  test("keeps the next entry's own time when that has one, and gives up a time at the end of the hour", () => {
    const items = new Map([
      ["a", song("a")],
      ["gone", song("gone", { audio: null })],
    ]);
    const built = buildDayLog(
      day({
        items,
        hours: [
          hourOf(0, [
            itemEntry("e1", "gone", { start: FIXED_TOP }),
            itemEntry("e2", "a", { start: { kind: "soft", offsetMs: 60_000 } }),
            itemEntry("e3", "gone", { start: { kind: "fixed", offsetMs: 3_000_000 } }),
          ]),
          hourOf(1, [itemEntry("e4", "a")]),
        ],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e2 soft@23:01:00", "e4"]);
  });
});

describe("an hour that does not go on from a scheduled hour", () => {
  test("starts on time: its first entry is fixed at the top of the hour", () => {
    const built = buildDayLog(
      day({
        songs: ["a", "b"],
        hours: [
          hourOf(7, [itemEntry("e1", "a"), itemEntry("e2", "b")]),
          hourOf(8, [itemEntry("e3", "a")]),
          // Nothing is scheduled from 9 to 12.
          hourOf(12, [itemEntry("e4", "b"), itemEntry("e5", "a")]),
        ],
        scheduledBefore: false,
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1 fixed@06:00:00", "e2", "e3", "e4 fixed@11:00:00", "e5"]);
  });

  test("the first hour of the day goes on from yesterday when yesterday ran up to it", () => {
    const hours = [hourOf(0, [itemEntry("e1", "a")])];
    expect(buildDayLog(day({ songs: ["a"], hours, scheduledBefore: true })).log.entries.map(brief)).toEqual(["e1"]);
    expect(buildDayLog(day({ songs: ["a"], hours, scheduledBefore: false })).log.entries.map(brief)).toEqual([
      "e1 fixed@23:00:00",
    ]);
    // A day that starts later than midnight does not go on from yesterday either.
    const later = [hourOf(1, [itemEntry("e1", "a")])];
    expect(buildDayLog(day({ songs: ["a"], hours: later, scheduledBefore: true })).log.entries.map(brief)).toEqual([
      "e1 fixed@00:00:00",
    ]);
  });

  test("a soft start there is made fixed at its own time, and an entry in reserve does not take it", () => {
    const built = buildDayLog(
      day({
        songs: ["a", "b"],
        hours: [
          hourOf(7, [
            itemEntry("spare", "a", { reserve: true }),
            itemEntry("e1", "b", { start: { kind: "soft", offsetMs: 120_000 } }),
            itemEntry("e2", "a"),
          ]),
        ],
        scheduledBefore: false,
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["spare ?", "e1 fixed@06:02:00", "e2"]);
  });
});

describe("a break", () => {
  const items = new Map(
    ["a", "open", "close", "spot1", "spot2", "spot3"]
      .map((id) => [id, song(id)] as const)
      .concat([["nofile", song("nofile", { audio: null })]]),
  );
  const breakTypes = new Map([
    ["brk_mid", { id: "brk_mid", openItemId: "open", closeItemId: "close" }],
    ["brk_bare", { id: "brk_bare", openItemId: null, closeItemId: null }],
  ]);

  test("plays its jingle, its spots in order and its closing jingle, and starts as the schedule says", () => {
    const built = buildDayLog(
      day({
        items,
        breakTypes,
        spots: new Map([
          [
            key(0, "brk_mid", 0),
            [
              { id: "p1", itemId: "spot1" },
              { id: "p2", itemId: "spot2" },
            ],
          ],
        ]),
        hours: [
          hourOf(0, [
            itemEntry("e1", "a"),
            breakEntry("e2", "brk_mid", { start: { kind: "soft", offsetMs: 14 * 60_000 } }),
            itemEntry("e3", "a"),
          ]),
        ],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1", "e2:open soft@23:14:00", "e2:p1", "e2:p2", "e2:close", "e3"]);
    expect(built.log.entries.map((entry) => (entry.kind === "clip" ? entry.clip.itemId : null))).toEqual([
      "a",
      "open",
      "spot1",
      "spot2",
      "close",
      "a",
    ]);
  });

  test("the second break of a type in the hour takes its own spots", () => {
    const built = buildDayLog(
      day({
        items,
        breakTypes,
        spots: new Map([
          [key(0, "brk_bare", 0), [{ id: "p1", itemId: "spot1" }]],
          [key(0, "brk_bare", 1), [{ id: "p2", itemId: "spot2" }]],
          [key(1, "brk_bare", 0), [{ id: "p3", itemId: "spot3" }]],
        ]),
        hours: [
          hourOf(0, [breakEntry("e1", "brk_bare"), breakEntry("e2", "brk_mid"), breakEntry("e3", "brk_bare")]),
          hourOf(1, [breakEntry("e4", "brk_bare")]),
        ],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1:p1", "e3:p2", "e4:p3"]);
  });

  test("without spots is not in the log, jingles and all", () => {
    const built = buildDayLog(
      day({
        items,
        breakTypes,
        hours: [
          hourOf(0, [itemEntry("e1", "a"), breakEntry("e2", "brk_mid", { reserve: true }), itemEntry("e3", "a")]),
        ],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1", "e3"]);
    expect(built.problems).toEqual([]);
  });

  test("leaves out a spot without a file and says so; with no spot left it does not play", () => {
    const built = buildDayLog(
      day({
        items,
        breakTypes,
        spots: new Map([
          [
            key(0, "brk_mid", 0),
            [
              { id: "p1", itemId: "nofile" },
              { id: "p2", itemId: "spot2" },
            ],
          ],
          [key(1, "brk_mid", 0), [{ id: "p3", itemId: "nofile" }]],
        ]),
        hours: [
          hourOf(0, [breakEntry("e1", "brk_mid")]),
          hourOf(1, [breakEntry("e2", "brk_mid", { start: FIXED_TOP }), itemEntry("e3", "a")]),
        ],
      }),
    );
    // The second break was to start the hour: the song after it does so in its place.
    expect(built.log.entries.map(brief)).toEqual(["e1:open", "e1:p2", "e1:close", "e3 fixed@00:00:00"]);
    expect(built.problems).toEqual([
      { kind: "not_playable", reason: "no_audio", role: "spot", entryId: "e1", itemId: "nofile" },
      { kind: "not_playable", reason: "no_audio", role: "spot", entryId: "e2", itemId: "nofile" },
    ]);
  });

  test("plays without a jingle that has no file, and says so", () => {
    const withBadJingle = new Map([["brk_mid", { id: "brk_mid", openItemId: "nofile", closeItemId: "close" }]]);
    const built = buildDayLog(
      day({
        items,
        breakTypes: withBadJingle,
        spots: new Map([[key(7, "brk_mid", 0), [{ id: "p1", itemId: "spot1" }]]]),
        hours: [hourOf(7, [breakEntry("e1", "brk_mid", { start: FIXED_TOP, reserve: false })])],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1:p1 fixed@06:00:00", "e1:close"]);
    expect(built.problems).toEqual([
      { kind: "not_playable", reason: "no_audio", role: "break_open", entryId: "e1", itemId: "nofile" },
    ]);
  });

  test("leaves out a spot and a jingle that are put away, and says so", () => {
    const away = new Map([
      ...items,
      ["spot1", song("spot1", { archived: true })],
      ["close", song("close", { archived: true })],
    ]);
    const built = buildDayLog(
      day({
        items: away,
        breakTypes,
        spots: new Map([
          [
            key(7, "brk_mid", 0),
            [
              { id: "p1", itemId: "spot1" },
              { id: "p2", itemId: "spot2" },
            ],
          ],
        ]),
        hours: [hourOf(7, [breakEntry("e1", "brk_mid")])],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1:open fixed@06:00:00", "e1:p2"]);
    expect(built.problems).toEqual([
      { kind: "not_playable", reason: "archived", role: "spot", entryId: "e1", itemId: "spot1" },
      { kind: "not_playable", reason: "archived", role: "break_close", entryId: "e1", itemId: "close" },
    ]);
  });

  test("in reserve keeps all its clips in reserve", () => {
    const built = buildDayLog(
      day({
        items,
        breakTypes,
        spots: new Map([[key(7, "brk_mid", 0), [{ id: "p1", itemId: "spot1" }]]]),
        hours: [hourOf(7, [breakEntry("e1", "brk_mid", { reserve: true })])],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e1:open ?", "e1:p1 ?", "e1:close ?"]);
  });
});

describe("a bulletin slot", () => {
  const items = new Map(
    ["a", "intro", "outro", "spare"]
      .map((id) => [id, song(id)] as const)
      .concat([["nofile", song("nofile", { audio: null })]]),
  );

  test("carries its feed, how long it usually is, and the jingles around it", () => {
    const built = buildDayLog(
      day({
        items,
        feeds: new Map([["fed_news", feed("fed_news", { introItemId: "intro", outroItemId: "outro" })]]),
        hours: [hourOf(7, [bulletinEntry("e1", "fed_news", { start: FIXED_TOP })])],
      }),
    );
    expect(built.log.entries).toEqual([
      {
        kind: "bulletin",
        id: "e1",
        start: { kind: "fixed", at: iso(at(7)) },
        reserve: false,
        feedId: "fed_news",
        expectedMs: 180_000,
        freshFrom: null,
        fallback: { kind: "skip" },
        intro: expect.objectContaining({ itemId: "intro" }),
        outro: expect.objectContaining({ itemId: "outro" }),
      },
    ]);
    expect(built.files.map((file) => file.sha256)).toEqual([shaOf("intro"), shaOf("outro")]);
    expect(DayLog.safeParse({ ...built.log, version: 3 }).success).toBe(true);
  });

  test("says from when a bulletin is good: by its age, or by the station's day", () => {
    const feeds = new Map([
      ["fed_age", feed("fed_age", { fresh: { rule: "max_age", minutes: 45 } })],
      ["fed_day", feed("fed_day", { fresh: { rule: "same_day" } })],
    ]);
    const built = buildDayLog(
      day({
        feeds,
        hours: [
          hourOf(7, [
            // Planned three minutes into the hour.
            bulletinEntry("e1", "fed_age", { offsetMs: 180_000 }),
            bulletinEntry("e2", "fed_day", { offsetMs: 400_000 }),
            // In reserve it has no place in the hour: it counts from its own start time.
            bulletinEntry("e3", "fed_age", { reserve: true, start: { kind: "soft", offsetMs: 1_800_000 } }),
          ]),
        ],
      }),
    );
    expect(built.log.entries.map((entry) => (entry.kind === "bulletin" ? entry.freshFrom : "clip"))).toEqual([
      "2026-12-09T05:18:00.000Z",
      "2026-12-08T23:00:00.000Z",
      "2026-12-09T05:45:00.000Z",
    ]);
  });

  test("says what plays without a good one: nothing, an old one, or an item of the library", () => {
    const feeds = new Map([
      ["fed_skip", feed("fed_skip")],
      ["fed_stale", feed("fed_stale", { fallback: "stale" })],
      ["fed_item", feed("fed_item", { fallback: "item", fallbackItemId: "spare" })],
      ["fed_nofile", feed("fed_nofile", { fallback: "item", fallbackItemId: "nofile", introItemId: "nofile" })],
    ]);
    const built = buildDayLog(
      day({
        items,
        feeds,
        hours: [
          hourOf(7, [
            bulletinEntry("e1", "fed_skip"),
            bulletinEntry("e2", "fed_stale"),
            bulletinEntry("e3", "fed_item"),
            bulletinEntry("e4", "fed_nofile"),
          ]),
        ],
      }),
    );
    const fallbacks = built.log.entries.map((entry) =>
      entry.kind === "bulletin"
        ? entry.fallback.kind === "clip"
          ? `clip ${entry.fallback.clip.itemId}`
          : entry.fallback.kind
        : "clip",
    );
    expect(fallbacks).toEqual(["skip", "stale", "clip spare", "skip"]);
    // A fallback or a jingle without a file: the slot still plays its bulletin, and it is said.
    expect(built.problems).toEqual([
      { kind: "not_playable", reason: "no_audio", role: "fallback", entryId: "e4", itemId: "nofile" },
      { kind: "not_playable", reason: "no_audio", role: "intro", entryId: "e4", itemId: "nofile" },
    ]);
  });

  test("of a feed nobody knows is left out, and its time goes to the next entry", () => {
    const built = buildDayLog(
      day({
        items,
        hours: [hourOf(7, [bulletinEntry("e1", "fed_gone", { start: FIXED_TOP }), itemEntry("e2", "a")])],
      }),
    );
    expect(built.log.entries.map(brief)).toEqual(["e2 fixed@06:00:00"]);
    expect(built.problems).toEqual([{ kind: "unknown_feed", entryId: "e1", feedId: "fed_gone" }]);
  });

  test("on the day the clocks go back, the station's day starts 25 hours before it ends", () => {
    const built = buildDayLog(
      day({
        date: "2026-10-25",
        timeZone: ZONE,
        feeds: new Map([["fed_day", feed("fed_day", { fresh: { rule: "same_day" } })]]),
        hours: [
          {
            startsAt: Date.parse("2026-10-25T12:00:00Z"),
            entries: [bulletinEntry("e1", "fed_day", { offsetMs: 0 })],
          },
        ],
        scheduledBefore: false,
      }),
    );
    expect(built.log.startsAt).toBe("2026-10-24T22:00:00.000Z");
    expect(built.log.endsAt).toBe("2026-10-25T23:00:00.000Z");
    const [slot] = built.log.entries;
    expect(slot?.kind === "bulletin" && slot.freshFrom).toBe("2026-10-24T22:00:00.000Z");
  });
});
