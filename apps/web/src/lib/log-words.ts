import { HOUR_MS, hoursOfDay, wallTime } from "@tinbox/scheduler";
import type { HourPart } from "@tinbox/ui";
import type { LogPlay, PlayLog } from "../api/log.ts";
import { knownZone, wallClock } from "./clock.ts";
import { lengthWords, markOf } from "./on-air-words.ts";
import { dayWords, hourStanding, todayAt } from "./schedule-words.ts";
import { counted, type LevelWords } from "./words.ts";

/**
 * What the Log screen says about a day of the play log. The log is the record: what a box said
 * it played and what an importer brought. Nothing here decides what played, and everything
 * takes the moment as an argument.
 */

/** Who reports what a station plays itself; any other source is an importer's. */
const BOX = "box";

// ---------- Hours ----------

export interface LogHour {
  /** What the address calls it: its number on the station's clock, "2b" for the second 02:00 of the night the clocks go back. */
  key: string;
  hour: number;
  startsAt: string;
  /** The plays that started in it, oldest first. */
  plays: LogPlay[];
}

const startOf = (thing: { startedAt: string }): number => Date.parse(thing.startedAt);

/** The hours of the day, each with the plays that started in it. */
export function logHours(log: Pick<PlayLog, "hours" | "plays">): LogHour[] {
  const seen = new Set<number>();
  const starts = log.plays.map(startOf);
  return log.hours.map(({ startsAt, hour }) => {
    const again = seen.has(hour);
    seen.add(hour);
    const from = Date.parse(startsAt);
    return {
      key: again ? `${hour}b` : String(hour),
      hour,
      startsAt,
      plays: log.plays.filter((_, index) => {
        const at = starts[index];
        return at !== undefined && at >= from && at < from + HOUR_MS;
      }),
    };
  });
}

/**
 * The hours the log has something to say of: those that have started. An hour still to come
 * has no record, and "nothing" beside it would read as a silence. One that has a play in it is
 * shown whatever this computer's clock says.
 */
export const startedHours = (hours: readonly LogHour[], nowMs: number): LogHour[] =>
  hours.filter((hour) => hour.plays.length > 0 || hourStanding(hour, nowMs) !== "ahead");

/**
 * The hour to open: the one the address asks for; without one, the hour that runs now, else
 * the first hour of the day that has something in it, else the day's first.
 */
export function chosenLogHour(hours: readonly LogHour[], asked: string | undefined, nowMs: number): LogHour | null {
  return (
    hours.find(({ key }) => key === asked) ??
    hours.find((hour) => hourStanding(hour, nowMs) === "on_air") ??
    hours.find((hour) => hour.plays.length > 0) ??
    hours[0] ??
    null
  );
}

// ---------- Where the log has nothing ----------

/** A stretch the box reported nothing for, from the end of one play to the start of the next. */
export interface Gap {
  from: number;
  to: number;
}

/** A box hands over from clip to clip without a pause, so a pause this long in what it reported is said. */
export const GAP_MS = 5000;

/**
 * The stretches of the day between two plays a box reported in which the log has nothing. What
 * an importer brought is left out: another system's history has holes of its own making. The
 * time after the newest play is no gap either: a clip is in the log once it has ended.
 */
export function gapsOf(plays: readonly LogPlay[]): Gap[] {
  const gaps: Gap[] = [];
  let reached: number | null = null;
  for (const play of plays) {
    if (play.source !== BOX) continue;
    const from = startOf(play);
    if (reached !== null && from - reached >= GAP_MS) gaps.push({ from: reached, to: from });
    // A play of which nobody said when it ended reaches no further than its start.
    reached = Math.max(reached ?? from, from + (play.playedMs ?? 0));
  }
  return gaps;
}

/** The gaps that lie in an hour, in whole or in part. */
export const gapsIn = (gaps: readonly Gap[], hour: Pick<LogHour, "startsAt">): Gap[] => {
  const from = Date.parse(hour.startsAt);
  return gaps.filter((gap) => gap.from < from + HOUR_MS && gap.to > from);
};

/** A line of an hour's table: a play, or a stretch the log has nothing for. */
export type LogRow = { kind: "play"; play: LogPlay } | { kind: "gap"; gap: Gap };

/**
 * An hour as the table reads: its plays in order, and each gap where it lies among them. A gap
 * stands before the play that ended it; one that runs on past the hour stands last.
 */
export function logRows(hour: LogHour, gaps: readonly Gap[]): LogRow[] {
  const rows: LogRow[] = [];
  const mine = gapsIn(gaps, hour);
  let next = 0;
  for (const play of hour.plays) {
    for (; next < mine.length; next += 1) {
      const gap = mine[next];
      if (gap === undefined || gap.to > startOf(play)) break;
      rows.push({ kind: "gap", gap });
    }
    rows.push({ kind: "play", play });
  }
  for (const gap of mine.slice(next)) rows.push({ kind: "gap", gap });
  return rows;
}

// ---------- What an hour holds ----------

/** The hour as a strip: every play where it was on air in it, also one that ran in from the hour before. */
export function logParts(plays: readonly LogPlay[], hour: Pick<LogHour, "startsAt">): HourPart[] {
  const from = Date.parse(hour.startsAt);
  const parts: HourPart[] = [];
  // Two plays at the very same place would be one part to the strip: the first one shows.
  const taken = new Set<string>();
  for (const play of plays) {
    const start = startOf(play);
    const end = start + (play.playedMs ?? 0);
    if (end <= from || start >= from + HOUR_MS || end === start) continue;
    const part = {
      from: Math.max(0, (start - from) / HOUR_MS),
      to: Math.min(1, (end - from) / HOUR_MS),
      type: markOf(play.content),
    };
    const place = `${part.from}-${part.to}`;
    if (taken.has(place)) continue;
    taken.add(place);
    parts.push(part);
  }
  return parts;
}

interface Sum {
  count: number;
  ms: number;
}

export interface LogFigures {
  /** Everything that started in the hour. */
  all: Sum;
  music: Sum;
  ads: Sum;
  bulletins: Sum;
  /** Jingles, promos and whatever else the library holds. */
  other: Sum;
}

/** An hour in numbers: how much of each kind went on air in it. A play counts where it started. */
export function hourFigures(plays: readonly LogPlay[]): LogFigures {
  const figures: LogFigures = {
    all: { count: 0, ms: 0 },
    music: { count: 0, ms: 0 },
    ads: { count: 0, ms: 0 },
    bulletins: { count: 0, ms: 0 },
    other: { count: 0, ms: 0 },
  };
  for (const play of plays) {
    const sum =
      play.kind === "bulletin"
        ? figures.bulletins
        : play.content === "song"
          ? figures.music
          : play.content === "spot"
            ? figures.ads
            : figures.other;
    for (const one of [figures.all, sum]) {
      one.count += 1;
      one.ms += play.playedMs ?? 0;
    }
  }
  return figures;
}

/** The title to show for a play, also when the library no longer says what it was. */
/** Where the Log has a moment: the date and the hour as its address names them. */
export interface LogPlace {
  day: string;
  hour: string;
}

/**
 * Finds the day and the hour of the Log a moment lies in, on the station's clock. What it gives
 * back is to be asked many times: the hours of a date are asked of the calendar once, however
 * many moments lie on it.
 */
export function logPlaces(timeZone: string): (at: number) => LogPlace {
  const zone = knownZone(timeZone);
  const hours = new Map<string, ReturnType<typeof hoursOfDay>>();
  return (at) => {
    const wall = wallTime(at, zone);
    const ofDay = hours.get(wall.day) ?? hoursOfDay(wall.day, zone);
    hours.set(wall.day, ofDay);
    // The second 02:00 of the night the clocks go back is "2b" to the Log, as to the Schedule.
    const second = ofDay.filter((hour) => hour.hour === wall.hour)[1];
    return { day: wall.day, hour: second !== undefined && at >= second.startsAt ? `${wall.hour}b` : String(wall.hour) };
  };
}

export const playTitle = (play: Pick<LogPlay, "title" | "kind">): string =>
  play.title ?? (play.kind === "bulletin" ? "A bulletin" : "An item that is no longer in the library");

/**
 * What there is to say of a play besides that it played, as badges, in the On air screen's
 * words: it came off the emergency list, it stood in for a bulletin, it was a bulletin older
 * than allowed, it was cut or its file broke; and that another system wrote it down.
 */
export function playMarks(play: Pick<LogPlay, "part" | "ending" | "source">): LevelWords[] {
  const marks: LevelWords[] = [];
  if (play.part === "filler") marks.push({ tone: "warning", word: "Emergency list" });
  if (play.part === "fallback") marks.push({ tone: "warning", word: "Fallback" });
  if (play.part === "stale_bulletin") marks.push({ tone: "warning", word: "Stale" });
  if (play.ending === "failed") marks.push({ tone: "error", word: "Failed" });
  if (play.ending === "trimmed") marks.push({ tone: "neutral", word: "Cut" });
  if (play.source !== BOX) marks.push({ tone: "neutral", word: "Imported" });
  return marks;
}

const toTheSecond = (at: number, timeZone: string): string => wallClock(new Date(at), timeZone).time;

/** A gap as a sentence: "Nothing is in the log from 09:20:00 to 09:32:00 (12:00)." */
export const gapWords = (gap: Gap, timeZone: string): string =>
  `Nothing is in the log from ${toTheSecond(gap.from, timeZone)} to ${toTheSecond(gap.to, timeZone)} (${lengthWords(gap.to - gap.from)}).`;

/** A gap as a line of the table, beside the moment it began: "Nothing in the log until 09:32:00 (12:00)". */
export const gapRowWords = (gap: Gap, timeZone: string): string =>
  `Nothing in the log until ${toTheSecond(gap.to, timeZone)} (${lengthWords(gap.to - gap.from)})`;

/** What a gap may mean, said once beside the gaps: the log knows only what reached it. */
export const GAP_SAYING =
  "The box reported nothing for that time. What it plays while it cannot reach Tinbox comes in once it can again.";

/**
 * What to look at in an hour: where the log has nothing, and what did not go as planned. A
 * song that the next fixed start cut is everyday radio and only carries its badge.
 */
export function hourNotes(hour: LogHour, gaps: readonly Gap[], timeZone: string): string[] {
  const notes = gapsIn(gaps, hour).map((gap) => gapWords(gap, timeZone));
  const at = (play: LogPlay): string => toTheSecond(startOf(play), timeZone);
  const filler = hour.plays.filter((play) => play.part === "filler");
  if (filler.length > 0) {
    const ms = filler.reduce((sum, play) => sum + (play.playedMs ?? 0), 0);
    notes.push(
      `The box played its emergency list: ${counted(filler.length, "clip", "clips")}, ${lengthWords(ms)} in all.`,
    );
  }
  for (const play of hour.plays) {
    if (play.ending === "failed")
      notes.push(`${playTitle(play)} at ${at(play)} broke off: its file could not be played.`);
    if (play.part === "stale_bulletin") {
      notes.push(
        `${playTitle(play)} at ${at(play)} was a bulletin older than its feed allows: no fresher one had come in.`,
      );
    }
    if (play.part === "fallback") notes.push(`${playTitle(play)} at ${at(play)} played in place of a bulletin.`);
  }
  return notes;
}

// ---------- The day ----------

/** A day that holds more plays than one answer gives says so. */
export const moreWords = (shown: number): string =>
  `Only the first ${counted(shown, "play", "plays")} of this day are here, so its later hours show less than was played.`;

/** The day in a line: how much is in the log, by kind, and how often it has nothing. */
export function daySaid(plays: readonly LogPlay[], gaps: readonly Gap[]): string[] {
  const figures = hourFigures(plays);
  const said = [counted(figures.all.count, "play", "plays")];
  if (figures.music.count > 0) said.push(counted(figures.music.count, "song", "songs"));
  if (figures.ads.count > 0) said.push(counted(figures.ads.count, "spot", "spots"));
  if (figures.bulletins.count > 0) said.push(counted(figures.bulletins.count, "bulletin", "bulletins"));
  if (gaps.length > 0) said.push(counted(gaps.length, "gap", "gaps"));
  return said;
}

/** What an hour of the list says beside its time. */
export const hourSaid = (hour: Pick<LogHour, "plays">): string =>
  hour.plays.length === 0 ? "Nothing" : counted(hour.plays.length, "play", "plays");

/** Why a day shows no plays, and the day the log starts on when the day asked for lies before it. */
export function emptyWords(
  log: Pick<PlayLog, "day" | "first" | "timeZone">,
  today: string,
): { title: string; text: string; firstDay: string | null } {
  if (log.first === null) {
    return {
      title: "Nothing has been on air yet",
      text: "The log fills by itself once a box is on air at the station: every clip it plays is written down here.",
      firstDay: null,
    };
  }
  if (log.day > today) {
    return {
      title: "This day is still to come",
      text: "The log is what has played. What is planned is in the schedule.",
      firstDay: null,
    };
  }
  if (log.day === today) {
    return {
      title: "Nothing is in the log today yet",
      text: "What the box plays shows here once a clip has ended.",
      firstDay: null,
    };
  }
  const firstDay = todayAt(new Date(log.first), log.timeZone);
  if (log.day < firstDay) {
    return {
      title: `The log starts on ${dayWords(firstDay)}`,
      text: "Nothing was written down before that day.",
      firstDay,
    };
  }
  return {
    title: `Nothing is in the log for ${dayWords(log.day)}`,
    text: "No box reported a play that day, and none was imported.",
    firstDay: null,
  };
}
