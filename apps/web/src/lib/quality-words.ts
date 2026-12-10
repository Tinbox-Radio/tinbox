import { hoursOfDay, wallTime } from "@tinbox/scheduler";
import type { AirQuality, QualityBroken, QualityCounts, QualityStart } from "../api/log.ts";
import { runsWords, weekDayWords } from "./campaign-words.ts";
import { knownZone, lastedWords, wallClock } from "./clock.ts";
import { lengthWords } from "./on-air-words.ts";
import { dayAsked, dayFrom, dayWords, todayAt } from "./schedule-words.ts";
import { counted, listed, type LevelWords } from "./words.ts";

/**
 * What the Quality page of the Log says about a number of days: how the station sounded, told
 * from what its own box logged. The API counts and judges (`airQuality` of @tinbox/playout
 * behind it); here are the words, and nothing reads the clock.
 */

// ---------- The days asked for ----------

/** The periods the page offers, in days. */
export const PERIODS = [7, 14, 30] as const;
export type PeriodDays = (typeof PERIODS)[number];

/** The period the plain address shows: a week. */
const USUAL: PeriodDays = 7;

/** How many days an address asks for: one of the periods offered, else a week. */
export const daysAsked = (asked: string | number | undefined): PeriodDays =>
  PERIODS.find((days) => String(days) === String(asked)) ?? USUAL;

/**
 * The last day an address asks for: a real date that has come, else today. A day to come has
 * no log, so a period never ends after today.
 */
export function untilAsked(asked: string | undefined, today: string): string {
  const day = dayAsked(asked, today);
  return day > today ? today : day;
}

/** The first day of a period of so many days that ends on this one. */
export const periodFrom = (until: string, days: number): string => dayFrom(until, 1 - days);

/** The period in the address: today and a week are not written, so the plain address is the last seven days. */
export const periodInAddress = (
  until: string,
  days: PeriodDays,
  today: string,
): { until: string | undefined; days: number | undefined } => ({
  until: until === today ? undefined : until,
  days: days === USUAL ? undefined : days,
});

/** The last day of the period before this one. */
export const untilBefore = (until: string, days: number): string => dayFrom(until, -days);

/** The last day of the period after this one, which never ends after today; null for a period that ends today. */
export function untilAfter(until: string, days: number, today: string): string | null {
  if (until >= today) return null;
  const next = dayFrom(until, days);
  return next > today ? today : next;
}

/** A period as a heading: "4 Dec – 10 Dec 2026". */
export const periodHeading = (from: string, until: string): string => runsWords(from, until);

/** How a period stands to today, in a few words; null for one that ended before today. */
export const periodNearWords = (until: string, days: number, today: string): string | null =>
  until === today ? `The last ${days} days` : null;

// ---------- What the log reaches over ----------

const momentWords = (at: number, timeZone: string): string => {
  const { day, time } = wallClock(new Date(at), timeZone);
  return `${day} ${time}`;
};

/**
 * How much of the days the box's log has, which is all that is judged. Nothing is said for
 * days the log has nothing of: `nothingJudgedWords` says why.
 */
export function reachWords(report: Pick<AirQuality, "covered" | "startsAt" | "endsAt" | "timeZone">): string[] {
  if (report.covered === null) return [];
  const from = Date.parse(report.covered.from);
  const to = Date.parse(report.covered.to);
  const fromTheStart = from <= Date.parse(report.startsAt);
  const toTheEnd = to >= Date.parse(report.endsAt);
  if (fromTheStart && toTheEnd) return ["The box's log has all of these days."];
  const zone = report.timeZone;
  return [
    `The box's log has these days from ${fromTheStart ? "their start" : momentWords(from, zone)} to ${
      toTheEnd ? "their end" : momentWords(to, zone)
    }: ${lastedWords(from, to)}.`,
    toTheEnd
      ? "Nothing before the box's first play is judged."
      : fromTheStart
        ? "Nothing after the newest play the box reported is judged: a clip is in the log once it has ended."
        : "Nothing before the box's first play is judged, and nothing after its newest.",
  ];
}

/**
 * Why the days have nothing to judge, and the last day of a period that has: no box ever
 * logged, the days lie before its first play, or after its newest.
 */
export function nothingJudgedWords(
  report: Pick<AirQuality, "log" | "covered" | "endsAt" | "days" | "timeZone">,
  today: string,
): { title: string; text: string; until: string | null; go: string | null } | null {
  if (report.covered !== null) return null;
  if (report.log === null) {
    return {
      title: "Nothing has been on air yet",
      text: "The report fills by itself once a box is on air at the station: it is told from what the box says it played.",
      until: null,
      go: null,
    };
  }
  const zone = knownZone(report.timeZone);
  const first = Date.parse(report.log.from);
  if (Date.parse(report.endsAt) <= first) {
    const firstDay = todayAt(new Date(first), zone);
    const until = dayFrom(firstDay, report.days - 1);
    return {
      title: `The log starts on ${dayWords(firstDay)}`,
      text: "Nothing was written down before that day, so there is nothing to judge.",
      until: until > today ? today : until,
      go: "Go to the first days of the log",
    };
  }
  const newest = Date.parse(report.log.to);
  const { day, time } = wallClock(new Date(newest), zone);
  return {
    title: "The box logged nothing in these days",
    text: `The newest play it reported ended on ${day} at ${time}.`,
    until: todayAt(new Date(newest), zone),
    go: "Go to the last days of the log",
  };
}

/** A report that stopped looking before the days ended says where. */
export const stoppedWords = (report: Pick<AirQuality, "covered" | "timeZone">): string =>
  report.covered === null
    ? "Choose fewer days to see all of them."
    : `The report stops on ${momentWords(Date.parse(report.covered.to), report.timeZone)}. Choose fewer days to see the rest.`;

// ---------- What the days come to ----------

/** How many things a count holds that somebody should look at. */
export const toLookAt = (counts: QualityCounts): number =>
  counts.gaps +
  counts.emergencies +
  counts.stale +
  counts.fallbacks +
  counts.missing +
  counts.late +
  counts.notStarted +
  counts.broken;

/** The bulletins that were due: the ones that aired, fresh or stale, and the ones that did not. */
const bulletinsDue = (counts: QualityCounts): number =>
  counts.bulletins + counts.stale + counts.fallbacks + counts.missing;

const times = (count: number): string => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);

const sentence = (parts: readonly string[]): string => {
  const said = listed(parts);
  return `${said.slice(0, 1).toUpperCase()}${said.slice(1)}.`;
};

export interface Verdict {
  tone: "ok" | "warning";
  title: string;
  text: string;
}

/**
 * The days in a sentence: what there is to look at, or that there is nothing. A clean report
 * says only what was there to judge: no bulletin was fresh where none was due.
 */
export function verdictOf(totals: QualityCounts): Verdict {
  const count = toLookAt(totals);
  if (count === 0) {
    const due = bulletinsDue(totals);
    const clean = ["no gap in the log", "the emergency list never played"];
    if (due > 0) clean.push(due === 1 ? "the one bulletin was fresh" : `all ${due} bulletins were fresh`);
    if (totals.starts > 0) {
      clean.push(
        totals.starts === 1 ? "the one timed start came on time" : `all ${totals.starts} timed starts came on time`,
      );
    }
    clean.push("no file broke on air");
    return { tone: "ok", title: "Nothing to look at in these days", text: sentence(clean) };
  }
  const said: string[] = [];
  if (totals.gaps > 0) {
    said.push(`${counted(totals.gaps, "gap", "gaps")} in the log (${lengthWords(totals.gapMs)} without a play)`);
  }
  if (totals.emergencies > 0) {
    said.push(`the emergency list played ${times(totals.emergencies)} (${lengthWords(totals.emergencyMs)})`);
  }
  if (totals.stale > 0) said.push(counted(totals.stale, "stale bulletin", "stale bulletins"));
  if (totals.fallbacks > 0) {
    said.push(`${counted(totals.fallbacks, "bulletin", "bulletins")} replaced by a fallback clip`);
  }
  if (totals.missing > 0) said.push(`${counted(totals.missing, "bulletin", "bulletins")} missing`);
  if (totals.late > 0) said.push(`${counted(totals.late, "timed start", "timed starts")} late`);
  if (totals.notStarted > 0) {
    said.push(`${counted(totals.notStarted, "timed start", "timed starts")} that did not come`);
  }
  if (totals.broken > 0) said.push(counted(totals.broken, "broken file", "broken files"));
  return {
    tone: "warning",
    title: `${counted(count, "thing", "things")} to look at in these days`,
    text: sentence(said),
  };
}

/** What went wrong with the bulletins, in a few words; null when nothing did. */
function bulletinTrouble(counts: QualityCounts): string | null {
  const said: string[] = [];
  if (counts.stale > 0) said.push(`${counts.stale} stale`);
  if (counts.fallbacks > 0) said.push(`${counts.fallbacks} replaced`);
  if (counts.missing > 0) said.push(`${counts.missing} missing`);
  return said.length === 0 ? null : said.join(", ");
}

/** What went wrong with the timed starts, in a few words; null when nothing did. */
function startTrouble(counts: QualityCounts): string | null {
  const said: string[] = [];
  if (counts.late > 0) said.push(`${counts.late} late`);
  if (counts.notStarted > 0) said.push(`${counts.notStarted} did not come`);
  return said.length === 0 ? null : said.join(", ");
}

export interface QualityFigure {
  label: string;
  value: string;
  note: string;
}

/** The days in figures: how much the log has, and each thing the report counts. */
export function qualityFigures(totals: QualityCounts, days: number): QualityFigure[] {
  const due = bulletinsDue(totals);
  return [
    { label: "In the log", value: lastedWords(0, totals.coveredMs), note: `of ${counted(days, "day", "days")}` },
    {
      label: "Gaps",
      value: String(totals.gaps),
      note: totals.gapMs === 0 ? "no time without a play" : `${lengthWords(totals.gapMs)} without a play`,
    },
    {
      label: "Emergency list",
      value: String(totals.emergencies),
      note: totals.emergencyMs === 0 ? "never on air" : `${lengthWords(totals.emergencyMs)} on air`,
    },
    {
      label: "Bulletins",
      value: String(due),
      note: bulletinTrouble(totals) ?? (due === 0 ? "none was due" : "all fresh"),
    },
    {
      label: "Timed starts",
      value: String(totals.starts),
      note: startTrouble(totals) ?? (totals.starts === 0 ? "none to judge" : "all on time"),
    },
    {
      label: "Broken files",
      value: String(totals.broken),
      note: totals.broken === 0 ? "none broke on air" : "broke on air",
    },
  ];
}

// ---------- Day by day ----------

export interface QualityDayRow {
  day: string;
  /** "Mon 7 Dec". */
  name: string;
  today: boolean;
  /** `none`: the log has nothing of the day, so nothing of it is judged. */
  standing: "clean" | "look" | "none";
  /** How much of the day the log has: "all of it", "2 h 12 min"; null for none of it. */
  logged: string | null;
  /** Each null where there is nothing to say. */
  gaps: string | null;
  emergencies: string | null;
  bulletins: string | null;
  starts: string | null;
  broken: string | null;
}

/**
 * A stretch counts on the day it began, and every day gets the time of it that lies in it: a
 * day may have the time of a stretch that began the day before.
 */
const stretchesSaid = (count: number, ms: number, one: string, many: string): string | null =>
  ms === 0 && count === 0
    ? null
    : count === 0
      ? `${lengthWords(ms)} from the day before`
      : `${counted(count, one, many)} · ${lengthWords(ms)}`;

/** The days one by one, oldest first, each with what there is to look at in it. */
export function qualityDayRows(report: Pick<AirQuality, "byDay">, today: string): QualityDayRow[] {
  return report.byDay.map((counts) => {
    const length = Date.parse(counts.endsAt) - Date.parse(counts.startsAt);
    return {
      day: counts.day,
      name: weekDayWords(counts.day),
      today: counts.day === today,
      standing: counts.coveredMs === 0 ? "none" : toLookAt(counts) > 0 || counts.gapMs > 0 ? "look" : "clean",
      logged:
        counts.coveredMs === 0 ? null : counts.coveredMs >= length ? "all of it" : lastedWords(0, counts.coveredMs),
      gaps: stretchesSaid(counts.gaps, counts.gapMs, "gap", "gaps"),
      emergencies: stretchesSaid(counts.emergencies, counts.emergencyMs, "time", "times"),
      bulletins: bulletinTrouble(counts),
      starts: startTrouble(counts),
      broken: counts.broken === 0 ? null : String(counts.broken),
    };
  });
}

// ---------- What happened ----------

export type QualityEventKind =
  | "gap"
  | "emergency"
  | "stale"
  | "fallback"
  | "missing"
  | "late"
  | "not_started"
  | "broken";

/** Each kind as a badge, in the words the Log marks a play with. */
const BADGES: Readonly<Record<QualityEventKind, LevelWords>> = {
  gap: { tone: "error", word: "Gap" },
  emergency: { tone: "warning", word: "Emergency list" },
  stale: { tone: "warning", word: "Stale" },
  fallback: { tone: "warning", word: "Fallback" },
  missing: { tone: "error", word: "Missing" },
  late: { tone: "warning", word: "Late" },
  not_started: { tone: "error", word: "Did not start" },
  broken: { tone: "error", word: "Failed" },
};

export interface QualityEvent {
  key: string;
  kind: QualityEventKind;
  /** When it happened, or when the plan had what did not happen. */
  at: number;
  /** That moment on the station's clock: "Tue 8 Dec" and "14:24:40". */
  day: string;
  time: string;
  badge: LevelWords;
  said: string;
  /** Where the Log has that moment: the date and the hour as its address names them. */
  log: { day: string; hour: string };
}

/** What something of the plan or the log goes by, also when nothing says its name any more. */
const nameOf = (thing: Pick<QualityStart | QualityBroken, "title" | "kind">): string =>
  thing.title ??
  (thing.kind === "bulletin"
    ? "A bulletin"
    : thing.kind === "break"
      ? "A break"
      : "An item that is no longer in the library");

/**
 * Everything the report lists, as one list with the newest first: gaps, the emergency list,
 * bulletins that were stale, replaced or missing, starts that came late or not at all, and
 * broken files. Each says what happened and leads to its hour of the Log.
 */
export function qualityEvents(
  report: Pick<AirQuality, "gaps" | "emergencies" | "bulletins" | "starts" | "broken" | "timeZone">,
): QualityEvent[] {
  const zone = knownZone(report.timeZone);
  const clock = (at: number): { day: string; time: string } => wallClock(new Date(at), zone);
  /** Until when a stretch ran: its time, with the day when that is another one. */
  const until = (from: number, to: number): string => {
    const end = clock(to);
    return end.day === clock(from).day ? end.time : `${end.day} ${end.time}`;
  };
  // The hours of a date are asked of the calendar once, however many things happened on it.
  const hours = new Map<string, ReturnType<typeof hoursOfDay>>();
  const inLog = (at: number): QualityEvent["log"] => {
    const wall = wallTime(at, zone);
    const ofDay = hours.get(wall.day) ?? hoursOfDay(wall.day, zone);
    hours.set(wall.day, ofDay);
    // The second 02:00 of the night the clocks go back is "2b" to the Log, as to the Schedule.
    const second = ofDay.filter((hour) => hour.hour === wall.hour)[1];
    return { day: wall.day, hour: second !== undefined && at >= second.startsAt ? `${wall.hour}b` : String(wall.hour) };
  };
  const events: QualityEvent[] = [];
  const add = (kind: QualityEventKind, at: number, said: string): void => {
    events.push({
      key: `${kind}-${at}-${events.length}`,
      kind,
      at,
      ...clock(at),
      badge: BADGES[kind],
      said,
      log: inLog(at),
    });
  };

  for (const gap of report.gaps) {
    const [from, to] = [Date.parse(gap.from), Date.parse(gap.to)];
    add("gap", from, `Nothing in the log until ${until(from, to)} (${lengthWords(to - from)})`);
  }
  for (const stretch of report.emergencies) {
    const [from, to] = [Date.parse(stretch.from), Date.parse(stretch.to)];
    add(
      "emergency",
      from,
      `The emergency list played until ${until(from, to)}: ${counted(stretch.clips, "clip", "clips")}, ${lengthWords(to - from)}`,
    );
  }
  for (const bulletin of report.bulletins) {
    const feed = bulletin.feed ?? "A bulletin";
    add(
      bulletin.what,
      Date.parse(bulletin.at),
      bulletin.what === "stale"
        ? `${feed} was older than its feed allows: no fresher one had come in`
        : bulletin.what === "fallback"
          ? `${bulletin.instead?.title ?? "A clip"} played in place of ${bulletin.feed ?? "a bulletin"}`
          : `${feed} was planned, and neither it nor anything in its place is in the log`,
    );
  }
  for (const start of report.starts) {
    const planned = Date.parse(start.plannedAt);
    const kind = start.start === "fixed" ? "a fixed start" : "a soft start";
    if (start.startedAt === null || start.lateMs === null) {
      add("not_started", planned, `${nameOf(start)} did not start, and nothing took its time (${kind})`);
    } else {
      add(
        "late",
        planned,
        `${nameOf(start)} started ${lengthWords(start.lateMs)} late, at ${until(planned, Date.parse(start.startedAt))} (${kind})`,
      );
    }
  }
  for (const play of report.broken) {
    add(
      "broken",
      Date.parse(play.at),
      `${nameOf(play)} broke off after ${lengthWords(play.playedMs)}: its file could not be played`,
    );
  }
  // The newest first; what happened at the same moment stays in the order it was told.
  return events.toSorted((a, b) => b.at - a.at);
}

/** As many of what happened are listed on the page. */
export const EVENTS_LISTED = 200;

/**
 * What the list leaves out, said under it: the page lists the newest of what the report has,
 * and the report the newest of each kind. Null when everything that was counted is listed.
 */
export function listedWords(
  report: Pick<AirQuality, "totals" | "gaps" | "emergencies" | "bulletins" | "starts" | "broken">,
  shown: number,
): string | null {
  const told =
    report.gaps.length +
    report.emergencies.length +
    report.bulletins.length +
    report.starts.length +
    report.broken.length;
  const all = Math.max(told, toLookAt(report.totals));
  if (shown < told) return `The newest ${shown} of ${all} are listed. The figures above count them all.`;
  return told < all ? "Of each kind the newest 500 are listed. The figures above count them all." : null;
}
