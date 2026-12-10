import { describe, expect, test } from "bun:test";
import type { LogPlay, PlayLog } from "../api/log.ts";
import {
  chosenLogHour,
  daySaid,
  emptyWords,
  GAP_MS,
  gapRowWords,
  gapsIn,
  gapsOf,
  gapWords,
  hourFigures,
  hourNotes,
  hourSaid,
  logHours,
  logParts,
  logRows,
  moreWords,
  playMarks,
  playTitle,
  startedHours,
  type LogHour,
} from "./log-words.ts";

const ZONE = "Europe/Brussels";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** 8 December 2026, nine in the morning in Brussels. */
const NINE = Date.parse("2026-12-08T08:00:00.000Z");
const at = (intoMs: number): string => new Date(NINE + intoMs).toISOString();

let made = 0;
/** A song the box played whole, so far into the hour from nine. */
const play = (intoMs: number, playedMs: number | null, over: Partial<LogPlay> = {}): LogPlay => {
  made += 1;
  return {
    id: `play-${made}`,
    startedAt: at(intoMs),
    playedMs,
    kind: "item",
    content: "song",
    itemId: `item-${made}`,
    title: "Paper Boats",
    artists: ["Juno Hale"],
    part: "clip",
    ending: "complete",
    source: "box",
    ...over,
  };
};

/** The hours of the morning from nine, as the API names a day's hours. */
const hoursFrom = (count: number): PlayLog["hours"] =>
  Array.from({ length: count }, (_, index) => ({ startsAt: at(index * HOUR), hour: 9 + index }));

const hourOf = (plays: LogPlay[], index = 0): LogHour => {
  const hour = logHours({ hours: hoursFrom(index + 1), plays })[index];
  if (hour === undefined) throw new Error("the morning has that hour");
  return hour;
};

describe("the hours of a day of the log", () => {
  test("a play belongs to the hour it started in, also one that starts on the very hour", () => {
    const plays = [play(0, 3 * MINUTE), play(59 * MINUTE + 30 * SECOND, 4 * MINUTE), play(HOUR, 5 * SECOND)];
    const hours = logHours({ hours: hoursFrom(3), plays });
    expect(hours.map((hour) => [hour.key, hour.hour, hour.startsAt, hour.plays.length])).toEqual([
      ["9", 9, at(0), 2],
      ["10", 10, at(HOUR), 1],
      ["11", 11, at(2 * HOUR), 0],
    ]);
    expect(hours[1]?.plays[0]).toBe(plays[2]);
  });

  test("the second 02:00 of the night the clocks go back is 2b, as the schedule calls it", () => {
    const night = Date.parse("2026-10-24T22:00:00.000Z");
    const hours = [0, 1, 2, 2, 3].map((hour, index) => ({
      startsAt: new Date(night + index * HOUR).toISOString(),
      hour,
    }));
    const second = { ...play(0, MINUTE), startedAt: new Date(night + 3 * HOUR + MINUTE).toISOString() };
    const keyed = logHours({ hours, plays: [second] });
    expect(keyed.map((hour) => hour.key)).toEqual(["0", "1", "2", "2b", "3"]);
    expect(keyed.map((hour) => hour.plays.length)).toEqual([0, 0, 0, 1, 0]);
  });

  test("an hour still to come is not shown, unless something is in the log for it", () => {
    const hours = logHours({ hours: hoursFrom(4), plays: [play(3 * HOUR + MINUTE, MINUTE)] });
    // Twenty past ten: nine is over, ten is on air, eleven is to come; twelve holds a play.
    const shown = startedHours(hours, NINE + HOUR + 20 * MINUTE);
    expect(shown.map((hour) => hour.key)).toEqual(["9", "10", "12"]);
    expect(startedHours(hours, NINE - 1).map((hour) => hour.key)).toEqual(["12"]);
  });

  test("the hour that opens: the one asked for, else the one on air, else the first with a play, else the first", () => {
    const hours = logHours({ hours: hoursFrom(3), plays: [play(HOUR + MINUTE, MINUTE)] });
    const now = NINE + 2 * HOUR + MINUTE;
    expect(chosenLogHour(hours, "9", now)?.key).toBe("9");
    expect(chosenLogHour(hours, undefined, now)?.key).toBe("11");
    expect(chosenLogHour(hours, "25", now)?.key).toBe("11");
    // A day that is over opens where it has something.
    expect(chosenLogHour(hours, undefined, NINE + 30 * HOUR)?.key).toBe("10");
    const empty = logHours({ hours: hoursFrom(2), plays: [] });
    expect(chosenLogHour(empty, undefined, NINE + 30 * HOUR)?.key).toBe("9");
    expect(chosenLogHour([], undefined, now)).toBeNull();
  });

  test("what an hour of the list says", () => {
    expect(hourSaid({ plays: [] })).toBe("Nothing");
    expect(hourSaid({ plays: [play(0, MINUTE)] })).toBe("1 play");
    expect(hourSaid({ plays: [play(0, MINUTE), play(MINUTE, MINUTE)] })).toBe("2 plays");
  });
});

describe("where the log has nothing", () => {
  test("a pause of five seconds or more between two plays of a box is a gap; a shorter one is a hand-over", () => {
    const plays = [
      play(0, 3 * MINUTE),
      // Four seconds and a bit: clips do not always meet to the millisecond.
      play(3 * MINUTE + GAP_MS - 1, MINUTE),
      play(4 * MINUTE + 2 * GAP_MS - 1, MINUTE),
      play(20 * MINUTE, MINUTE),
    ];
    expect(gapsOf(plays)).toEqual([
      { from: NINE + 4 * MINUTE + GAP_MS - 1, to: NINE + 4 * MINUTE + 2 * GAP_MS - 1 },
      { from: NINE + 5 * MINUTE + 2 * GAP_MS - 1, to: NINE + 20 * MINUTE },
    ]);
  });

  test("the time after the newest play is no gap, and one play alone has none", () => {
    expect(gapsOf([])).toEqual([]);
    expect(gapsOf([play(0, MINUTE)])).toEqual([]);
  });

  test("a clip that ends inside a longer one does not end what is on air", () => {
    // A jingle over a song's intro: the song is reported as the longer play.
    const plays = [play(0, 10 * MINUTE), play(MINUTE, 5 * SECOND), play(10 * MINUTE, MINUTE)];
    expect(gapsOf(plays)).toEqual([]);
  });

  test("what an importer brought is not held against the box, and a play nobody timed reaches no further than its start", () => {
    const imported = { source: "caliope", part: null, ending: null };
    expect(gapsOf([play(0, null, imported), play(30 * MINUTE, null, imported)])).toEqual([]);
    // Between two plays of the box an imported one fills nothing either.
    expect(gapsOf([play(0, MINUTE), play(2 * MINUTE, 10 * MINUTE, imported), play(15 * MINUTE, MINUTE)])).toEqual([
      { from: NINE + MINUTE, to: NINE + 15 * MINUTE },
    ]);
    expect(gapsOf([play(0, null), play(MINUTE, MINUTE)])).toEqual([{ from: NINE, to: NINE + MINUTE }]);
  });

  test("a gap belongs to every hour it lies in, and to none it only touches", () => {
    const gaps = [{ from: NINE + 50 * MINUTE, to: NINE + 2 * HOUR }];
    const hours = logHours({ hours: hoursFrom(4), plays: [] });
    expect(hours.map((hour) => gapsIn(gaps, hour).length)).toEqual([1, 1, 0, 0]);
  });

  test("a gap in words", () => {
    const gap = { from: NINE + 20 * MINUTE, to: NINE + 32 * MINUTE };
    expect(gapWords(gap, ZONE)).toBe("Nothing is in the log from 09:20:00 to 09:32:00 (12:00).");
    expect(gapRowWords(gap, ZONE)).toBe("Nothing in the log until 09:32:00 (12:00)");
    expect(
      gapWords({ from: NINE + 24 * MINUTE + 40 * SECOND, to: NINE + 2 * HOUR + 10 * MINUTE + 30 * SECOND }, ZONE),
    ).toBe("Nothing is in the log from 09:24:40 to 11:10:30 (1:45:50).");
  });
});

/** An hour's table in short: a play by its title, a gap by how long it is. */
const tableSaid = (hour: LogHour, plays: LogPlay[]): string[] =>
  logRows(hour, gapsOf(plays)).map((row) =>
    row.kind === "play" ? playTitle(row.play) : `gap ${(row.gap.to - row.gap.from) / MINUTE} min`,
  );

/** The badges of a play that was like this, each with its colour. */
const marksSaid = (over: Partial<LogPlay>): string[] =>
  playMarks(play(0, MINUTE, over)).map((mark) => `${mark.word}: ${mark.tone}`);

describe("an hour of the log as a table", () => {
  const said = tableSaid;

  test("a gap stands before the play that ended it", () => {
    const plays = [
      play(0, 3 * MINUTE, { title: "first" }),
      play(10 * MINUTE, MINUTE, { title: "second" }),
      play(11 * MINUTE, MINUTE, { title: "third" }),
    ];
    expect(said(hourOf(plays), plays)).toEqual(["first", "gap 7 min", "second", "third"]);
  });

  test("a gap that began the hour before stands first, one that runs on past the hour last", () => {
    const plays = [
      play(50 * MINUTE, MINUTE, { title: "first" }),
      play(HOUR + 10 * MINUTE, MINUTE, { title: "second" }),
      play(2 * HOUR + 30 * MINUTE, MINUTE, { title: "third" }),
    ];
    expect(said(hourOf(plays, 0), plays)).toEqual(["first", "gap 19 min"]);
    expect(said(hourOf(plays, 1), plays)).toEqual(["gap 19 min", "second", "gap 79 min"]);
    expect(said(hourOf(plays, 2), plays)).toEqual(["gap 79 min", "third"]);
  });

  test("an hour the box reported nothing for is its gap alone; one without a gap is its plays", () => {
    const plays = [play(0, MINUTE), play(2 * HOUR + MINUTE, MINUTE)];
    expect(said(hourOf(plays, 1), plays)).toEqual(["gap 120 min"]);
    expect(logRows(hourOf([], 0), [])).toEqual([]);
  });
});

describe("what an hour of the log holds", () => {
  test("the strip shows every play where it was on air in the hour, also one that ran in from the hour before", () => {
    const plays = [
      play(-2 * MINUTE, 5 * MINUTE),
      play(3 * MINUTE, 30 * SECOND, { content: "spot" }),
      play(58 * MINUTE, 6 * MINUTE, { kind: "bulletin", content: "news" }),
      play(HOUR + 10 * MINUTE, MINUTE),
      // Nobody said how long this one played: it has no width.
      play(20 * MINUTE, null),
    ];
    expect(logParts(plays, { startsAt: at(0) })).toEqual([
      { from: 0, to: 3 / 60, type: "music" },
      { from: 3 / 60, to: 3.5 / 60, type: "ads" },
      { from: 58 / 60, to: 1, type: "news" },
    ]);
  });

  test("two plays at the very same place are one part of the strip", () => {
    const plays = [play(0, MINUTE), play(0, MINUTE, { content: "jingle" })];
    expect(logParts(plays, { startsAt: at(0) })).toEqual([{ from: 0, to: 1 / 60, type: "music" }]);
  });

  test("an hour in numbers: music, ads, bulletins and the rest, each play counted where it started", () => {
    const figures = hourFigures([
      play(0, 5 * SECOND, { content: "jingle" }),
      play(5 * SECOND, 3 * MINUTE, { kind: "bulletin", content: "news", itemId: null }),
      play(4 * MINUTE, 20 * SECOND, { content: "spot" }),
      play(5 * MINUTE, 25 * SECOND, { content: "spot" }),
      play(6 * MINUTE, 4 * MINUTE),
      play(10 * MINUTE, null),
      play(14 * MINUTE, 30 * SECOND, { content: "promo" }),
      play(15 * MINUTE, 10 * SECOND, { content: null, title: null }),
    ]);
    expect(figures).toEqual({
      all: { count: 8, ms: 8 * MINUTE + 30 * SECOND },
      music: { count: 2, ms: 4 * MINUTE },
      ads: { count: 2, ms: 45 * SECOND },
      bulletins: { count: 1, ms: 3 * MINUTE },
      other: { count: 3, ms: 45 * SECOND },
    });
    expect(hourFigures([]).all).toEqual({ count: 0, ms: 0 });
  });

  test("a play goes by its title, also when the library no longer says what it was", () => {
    expect(playTitle({ title: "Paper Boats", kind: "item" })).toBe("Paper Boats");
    expect(playTitle({ title: null, kind: "item" })).toBe("An item that is no longer in the library");
    expect(playTitle({ title: null, kind: "bulletin" })).toBe("A bulletin");
  });

  test("what there is to say of a play besides that it played", () => {
    const words = marksSaid;
    expect(words({})).toEqual([]);
    expect(words({ part: "intro" })).toEqual([]);
    expect(words({ part: "filler" })).toEqual(["Emergency list: warning"]);
    expect(words({ part: "fallback" })).toEqual(["Fallback: warning"]);
    expect(words({ part: "stale_bulletin", ending: "trimmed" })).toEqual(["Stale: warning", "Cut: neutral"]);
    expect(words({ part: "filler", ending: "failed" })).toEqual(["Emergency list: warning", "Failed: error"]);
    expect(words({ source: "caliope", part: null, ending: null })).toEqual(["Imported: neutral"]);
    // A part or an ending this page does not know yet says nothing wrong.
    expect(words({ part: "sweeper", ending: "faded" })).toEqual([]);
  });

  test("what to look at in an hour: its gaps first, then what did not go as planned", () => {
    const plays = [
      play(0, 3 * MINUTE),
      play(10 * MINUTE, 2 * MINUTE, { part: "filler", title: "Low Tide" }),
      play(12 * MINUTE, 90 * SECOND, { part: "filler", title: "Evening Tram" }),
      play(13 * MINUTE + 30 * SECOND, 2 * SECOND, { ending: "failed", title: "Tin Roof Rain" }),
      play(13 * MINUTE + 32 * SECOND, 3 * MINUTE, {
        kind: "bulletin",
        content: "news",
        part: "stale_bulletin",
        title: "News",
      }),
      play(16 * MINUTE + 32 * SECOND, 30 * SECOND, { part: "fallback", title: "Station ident", content: "jingle" }),
      // Cut by the next fixed start: everyday radio, a badge and no note.
      play(17 * MINUTE + 2 * SECOND, MINUTE, { ending: "trimmed" }),
    ];
    expect(hourNotes(hourOf(plays), gapsOf(plays), ZONE)).toEqual([
      "Nothing is in the log from 09:03:00 to 09:10:00 (7:00).",
      "The box played its emergency list: 2 clips, 3:30 in all.",
      "Tin Roof Rain at 09:13:30 broke off: its file could not be played.",
      "News at 09:13:32 was a bulletin older than its feed allows: no fresher one had come in.",
      "Station ident at 09:16:32 played in place of a bulletin.",
    ]);
    const fine = [play(0, 3 * MINUTE), play(3 * MINUTE, MINUTE)];
    expect(hourNotes(hourOf(fine), gapsOf(fine), ZONE)).toEqual([]);
    const one = [play(0, MINUTE, { part: "filler" })];
    expect(hourNotes(hourOf(one), [], ZONE)).toEqual(["The box played its emergency list: 1 clip, 1:00 in all."]);
  });
});

describe("a day of the log", () => {
  test("the day in a line: only what it has", () => {
    const plays = [
      play(0, MINUTE),
      play(MINUTE, MINUTE),
      play(2 * MINUTE, MINUTE, { content: "spot" }),
      play(3 * MINUTE, MINUTE, { kind: "bulletin", content: "news" }),
      play(4 * MINUTE, 5 * SECOND, { content: "jingle" }),
    ];
    expect(daySaid(plays, [])).toEqual(["5 plays", "2 songs", "1 spot", "1 bulletin"]);
    expect(daySaid(plays.slice(0, 1), [{ from: 0, to: 1 }])).toEqual(["1 play", "1 song", "1 gap"]);
    expect(daySaid([plays[4] ?? play(0, 0)], [])).toEqual(["1 play"]);
  });

  test("a day cut short says how much of it shows", () => {
    expect(moreWords(5000)).toBe(
      "Only the first 5000 plays of this day are here, so its later hours show less than was played.",
    );
  });

  test("why a day shows nothing", () => {
    const today = "2026-12-08";
    const first = "2026-12-01T05:00:00.000Z";
    const log = (day: string, started: string | null = first) => ({ day, first: started, timeZone: ZONE });
    expect(emptyWords(log(today, null), today)).toEqual({
      title: "Nothing has been on air yet",
      text: "The log fills by itself once a box is on air at the station: every clip it plays is written down here.",
      firstDay: null,
    });
    // A day to come has nothing whatever the log holds.
    expect(emptyWords(log("2026-12-09"), today).title).toBe("This day is still to come");
    expect(emptyWords(log("2026-12-09"), today).text).toBe(
      "The log is what has played. What is planned is in the schedule.",
    );
    expect(emptyWords(log(today), today).title).toBe("Nothing is in the log today yet");
    expect(emptyWords(log("2026-11-30"), today)).toEqual({
      title: "The log starts on Tue 1 Dec 2026",
      text: "Nothing was written down before that day.",
      firstDay: "2026-12-01",
    });
    expect(emptyWords(log("2026-12-03"), today)).toEqual({
      title: "Nothing is in the log for Thu 3 Dec 2026",
      text: "No box reported a play that day, and none was imported.",
      firstDay: null,
    });
    // The first play of all, late on a Monday evening in UTC, is Tuesday's at the station.
    expect(emptyWords(log("2026-11-30", "2026-11-30T23:30:00.000Z"), today).firstDay).toBe("2026-12-01");
  });
});
