import type { AirQuality, QualityBroken, QualityCounts, QualityStart } from "../api/log.ts";
import { runsWords, weekDayWords } from "./campaign-words.ts";
import { knownZone, lastedWords, wallClock } from "./clock.ts";
import { logPlaces, type LogPlace } from "./log-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { dayAsked, dayFrom, dayWords, todayAt } from "./schedule-words.ts";
import { listed, say, type Lang, type Said } from "./language.ts";
import { counted, type LevelWords } from "./words.ts";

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
export const periodHeading = (from: string, until: string, lang: Lang = "en"): string => runsWords(from, until, lang);

/** How a period stands to today, in a few words; null for one that ended before today. */
export const periodNearWords = (until: string, days: number, today: string, lang: Lang = "en"): string | null =>
  until === today ? say(lang, { en: `The last ${days} days`, nl: `De laatste ${days} dagen` }) : null;

// ---------- What the log reaches over ----------

const momentWords = (at: number, timeZone: string, lang: Lang): string => {
  const { day, time } = wallClock(new Date(at), timeZone, lang);
  return `${day} ${time}`;
};

/**
 * How much of the days the box's log has, which is all that is judged. Nothing is said for
 * days the log has nothing of: `nothingJudgedWords` says why.
 */
export function reachWords(
  report: Pick<AirQuality, "covered" | "startsAt" | "endsAt" | "timeZone">,
  lang: Lang = "en",
): string[] {
  if (report.covered === null) return [];
  const from = Date.parse(report.covered.from);
  const to = Date.parse(report.covered.to);
  const fromTheStart = from <= Date.parse(report.startsAt);
  const toTheEnd = to >= Date.parse(report.endsAt);
  if (fromTheStart && toTheEnd)
    return [
      say(lang, { en: "The box's log has all of these days.", nl: "Het logboek van de box heeft al deze dagen." }),
    ];
  const zone = report.timeZone;
  const start = fromTheStart ? say(lang, { en: "their start", nl: "het begin" }) : momentWords(from, zone, lang);
  const end = toTheEnd ? say(lang, { en: "their end", nl: "het einde" }) : momentWords(to, zone, lang);
  const lasted = lastedWords(from, to, lang);
  return [
    say(lang, {
      en: `The box's log has these days from ${start} to ${end}: ${lasted}.`,
      nl: `Het logboek van de box heeft deze dagen van ${start} tot ${end}: ${lasted}.`,
    }),
    toTheEnd
      ? say(lang, {
          en: "Nothing before the box's first play is judged.",
          nl: "Niets vóór de eerste uitzending van de box wordt beoordeeld.",
        })
      : fromTheStart
        ? say(lang, {
            en: "Nothing after the newest play the box reported is judged: a clip is in the log once it has ended.",
            nl: "Niets na de laatste uitzending die de box meldde, wordt beoordeeld: iets staat in het logboek zodra het afgelopen is.",
          })
        : say(lang, {
            en: "Nothing before the box's first play is judged, and nothing after its newest.",
            nl: "Niets vóór de eerste uitzending van de box wordt beoordeeld, en niets na de laatste.",
          }),
  ];
}

/**
 * Why the days have nothing to judge, and the last day of a period that has: no box ever
 * logged, the days lie before its first play, or after its newest.
 */
export function nothingJudgedWords(
  report: Pick<AirQuality, "log" | "covered" | "endsAt" | "days" | "timeZone">,
  today: string,
  lang: Lang = "en",
): { title: string; text: string; until: string | null; go: string | null } | null {
  if (report.covered !== null) return null;
  if (report.log === null) {
    return {
      title: say(lang, { en: "Nothing has been on air yet", nl: "Er is nog niets op antenne geweest" }),
      text: say(lang, {
        en: "The report fills by itself once a box is on air at the station: it is told from what the box says it played.",
        nl: "Het rapport vult zich vanzelf zodra een box op antenne is bij de zender: het volgt uit wat de box zegt dat hij speelde.",
      }),
      until: null,
      go: null,
    };
  }
  const zone = knownZone(report.timeZone);
  const first = Date.parse(report.log.from);
  if (Date.parse(report.endsAt) <= first) {
    const firstDay = todayAt(new Date(first), zone);
    const until = dayFrom(firstDay, report.days - 1);
    const starts = dayWords(firstDay, lang);
    return {
      title: say(lang, { en: `The log starts on ${starts}`, nl: `Het logboek begint op ${starts}` }),
      text: say(lang, {
        en: "Nothing was written down before that day, so there is nothing to judge.",
        nl: "Vóór die dag werd niets bijgehouden, dus er is niets te beoordelen.",
      }),
      until: until > today ? today : until,
      go: say(lang, { en: "Go to the first days of the log", nl: "Naar de eerste dagen van het logboek" }),
    };
  }
  const newest = Date.parse(report.log.to);
  const { day, time } = wallClock(new Date(newest), zone, lang);
  return {
    title: say(lang, { en: "The box logged nothing in these days", nl: "De box hield in deze dagen niets bij" }),
    text: say(lang, {
      en: `The newest play it reported ended on ${day} at ${time}.`,
      nl: `De laatste uitzending die hij meldde, eindigde op ${day} om ${time}.`,
    }),
    until: todayAt(new Date(newest), zone),
    go: say(lang, { en: "Go to the last days of the log", nl: "Naar de laatste dagen van het logboek" }),
  };
}

/** A report that stopped looking before the days ended says where. */
export function stoppedWords(report: Pick<AirQuality, "covered" | "timeZone">, lang: Lang = "en"): string {
  if (report.covered === null)
    return say(lang, { en: "Choose fewer days to see all of them.", nl: "Kies minder dagen om ze allemaal te zien." });
  const at = momentWords(Date.parse(report.covered.to), report.timeZone, lang);
  return say(lang, {
    en: `The report stops on ${at}. Choose fewer days to see the rest.`,
    nl: `Het rapport stopt op ${at}. Kies minder dagen om de rest te zien.`,
  });
}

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

const times = (count: number, lang: Lang): string =>
  lang === "nl"
    ? count === 1
      ? "één keer"
      : `${count} keer`
    : count === 1
      ? "once"
      : count === 2
        ? "twice"
        : `${count} times`;

const sentence = (parts: readonly string[], lang: Lang): string => {
  const said = listed(lang, parts);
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
export function verdictOf(totals: QualityCounts, lang: Lang = "en"): Verdict {
  const count = toLookAt(totals);
  const s = (said: Said): string => say(lang, said);
  if (count === 0) {
    const due = bulletinsDue(totals);
    const clean = [
      s({ en: "no gap in the log", nl: "geen gat in het logboek" }),
      s({ en: "the emergency list never played", nl: "de noodlijst speelde nooit" }),
    ];
    if (due > 0)
      clean.push(
        due === 1
          ? s({ en: "the one bulletin was fresh", nl: "het ene bulletin was actueel" })
          : s({ en: `all ${due} bulletins were fresh`, nl: `alle ${due} bulletins waren actueel` }),
      );
    if (totals.starts > 0) {
      clean.push(
        totals.starts === 1
          ? s({ en: "the one timed start came on time", nl: "de ene vaste start kwam op tijd" })
          : s({
              en: `all ${totals.starts} timed starts came on time`,
              nl: `alle ${totals.starts} vaste starts kwamen op tijd`,
            }),
      );
    }
    clean.push(s({ en: "no file broke on air", nl: "geen bestand brak af op antenne" }));
    return {
      tone: "ok",
      title: s({ en: "Nothing to look at in these days", nl: "Niets na te kijken in deze dagen" }),
      text: sentence(clean, lang),
    };
  }
  const said: string[] = [];
  if (totals.gaps > 0) {
    const ms = lengthWords(totals.gapMs);
    said.push(
      s({
        en: `${counted(totals.gaps, "gap", "gaps")} in the log (${ms} without a play)`,
        nl: `${counted(totals.gaps, "gat", "gaten")} in het logboek (${ms} zonder uitzending)`,
      }),
    );
  }
  if (totals.emergencies > 0) {
    const ms = lengthWords(totals.emergencyMs);
    said.push(
      s({
        en: `the emergency list played ${times(totals.emergencies, lang)} (${ms})`,
        nl: `de noodlijst speelde ${times(totals.emergencies, lang)} (${ms})`,
      }),
    );
  }
  if (totals.stale > 0)
    said.push(
      s({
        en: counted(totals.stale, "stale bulletin", "stale bulletins"),
        nl: counted(totals.stale, "verouderd bulletin", "verouderde bulletins"),
      }),
    );
  if (totals.fallbacks > 0) {
    said.push(
      s({
        en: `${counted(totals.fallbacks, "bulletin", "bulletins")} replaced by a fallback clip`,
        nl: `${counted(totals.fallbacks, "bulletin", "bulletins")} vervangen door een vervanging`,
      }),
    );
  }
  if (totals.missing > 0)
    said.push(
      s({
        en: `${counted(totals.missing, "bulletin", "bulletins")} missing`,
        nl: `${counted(totals.missing, "bulletin", "bulletins")} ontbrak${totals.missing === 1 ? "" : "en"}`,
      }),
    );
  if (totals.late > 0)
    said.push(
      s({
        en: `${counted(totals.late, "timed start", "timed starts")} late`,
        nl: `${counted(totals.late, "vaste start", "vaste starts")} te laat`,
      }),
    );
  if (totals.notStarted > 0) {
    said.push(
      s({
        en: `${counted(totals.notStarted, "timed start", "timed starts")} that did not come`,
        nl: `${counted(totals.notStarted, "vaste start", "vaste starts")} die niet kwam${totals.notStarted === 1 ? "" : "en"}`,
      }),
    );
  }
  if (totals.broken > 0)
    said.push(
      s({
        en: counted(totals.broken, "broken file", "broken files"),
        nl: counted(totals.broken, "afgebroken bestand", "afgebroken bestanden"),
      }),
    );
  return {
    tone: "warning",
    title: s({
      en: `${counted(count, "thing", "things")} to look at in these days`,
      nl: `${counted(count, "punt", "punten")} na te kijken in deze dagen`,
    }),
    text: sentence(said, lang),
  };
}

/** What went wrong with the bulletins, in a few words; null when nothing did. */
function bulletinTrouble(counts: QualityCounts, lang: Lang): string | null {
  const said: string[] = [];
  if (counts.stale > 0) said.push(`${counts.stale} ${say(lang, { en: "stale", nl: "verouderd" })}`);
  if (counts.fallbacks > 0) said.push(`${counts.fallbacks} ${say(lang, { en: "replaced", nl: "vervangen" })}`);
  if (counts.missing > 0) said.push(`${counts.missing} ${say(lang, { en: "missing", nl: "ontbrak" })}`);
  return said.length === 0 ? null : said.join(", ");
}

/** What went wrong with the timed starts, in a few words; null when nothing did. */
function startTrouble(counts: QualityCounts, lang: Lang): string | null {
  const said: string[] = [];
  if (counts.late > 0) said.push(`${counts.late} ${say(lang, { en: "late", nl: "te laat" })}`);
  if (counts.notStarted > 0) said.push(`${counts.notStarted} ${say(lang, { en: "did not come", nl: "kwam niet" })}`);
  return said.length === 0 ? null : said.join(", ");
}

export interface QualityFigure {
  label: string;
  value: string;
  note: string;
}

/** The days in figures: how much the log has, and each thing the report counts. */
export function qualityFigures(totals: QualityCounts, days: number, lang: Lang = "en"): QualityFigure[] {
  const due = bulletinsDue(totals);
  const s = (said: Said): string => say(lang, said);
  const gapMs = lengthWords(totals.gapMs);
  const emergencyMs = lengthWords(totals.emergencyMs);
  return [
    {
      label: s({ en: "In the log", nl: "In het logboek" }),
      value: lastedWords(0, totals.coveredMs, lang),
      note: s({ en: `of ${counted(days, "day", "days")}`, nl: `van ${counted(days, "dag", "dagen")}` }),
    },
    {
      label: s({ en: "Gaps", nl: "Gaten" }),
      value: String(totals.gaps),
      note:
        totals.gapMs === 0
          ? s({ en: "no time without a play", nl: "geen tijd zonder uitzending" })
          : s({ en: `${gapMs} without a play`, nl: `${gapMs} zonder uitzending` }),
    },
    {
      label: s({ en: "Emergency list", nl: "Noodlijst" }),
      value: String(totals.emergencies),
      note:
        totals.emergencyMs === 0
          ? s({ en: "never on air", nl: "nooit op antenne" })
          : s({ en: `${emergencyMs} on air`, nl: `${emergencyMs} op antenne` }),
    },
    {
      label: s({ en: "Bulletins", nl: "Bulletins" }),
      value: String(due),
      note:
        bulletinTrouble(totals, lang) ??
        (due === 0 ? s({ en: "none was due", nl: "geen enkel gepland" }) : s({ en: "all fresh", nl: "alle actueel" })),
    },
    {
      label: s({ en: "Timed starts", nl: "Vaste starts" }),
      value: String(totals.starts),
      note:
        startTrouble(totals, lang) ??
        (totals.starts === 0
          ? s({ en: "none to judge", nl: "geen te beoordelen" })
          : s({ en: "all on time", nl: "alle op tijd" })),
    },
    {
      label: s({ en: "Broken files", nl: "Afgebroken bestanden" }),
      value: String(totals.broken),
      note:
        totals.broken === 0
          ? s({ en: "none broke on air", nl: "geen enkel brak af op antenne" })
          : s({ en: "broke on air", nl: "brak af op antenne" }),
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
const stretchesSaid = (count: number, ms: number, one: string, many: string, lang: Lang): string | null =>
  ms === 0 && count === 0
    ? null
    : count === 0
      ? say(lang, { en: `${lengthWords(ms)} from the day before`, nl: `${lengthWords(ms)} van de dag ervoor` })
      : `${counted(count, one, many)} · ${lengthWords(ms)}`;

/** The days one by one, oldest first, each with what there is to look at in it. */
export function qualityDayRows(report: Pick<AirQuality, "byDay">, today: string, lang: Lang = "en"): QualityDayRow[] {
  const nl = lang === "nl";
  return report.byDay.map((counts) => {
    const length = Date.parse(counts.endsAt) - Date.parse(counts.startsAt);
    return {
      day: counts.day,
      name: weekDayWords(counts.day, lang),
      today: counts.day === today,
      standing: counts.coveredMs === 0 ? "none" : toLookAt(counts) > 0 || counts.gapMs > 0 ? "look" : "clean",
      logged:
        counts.coveredMs === 0
          ? null
          : counts.coveredMs >= length
            ? say(lang, { en: "all of it", nl: "helemaal" })
            : lastedWords(0, counts.coveredMs, lang),
      gaps: stretchesSaid(counts.gaps, counts.gapMs, nl ? "gat" : "gap", nl ? "gaten" : "gaps", lang),
      emergencies: stretchesSaid(
        counts.emergencies,
        counts.emergencyMs,
        nl ? "keer" : "time",
        nl ? "keer" : "times",
        lang,
      ),
      bulletins: bulletinTrouble(counts, lang),
      starts: startTrouble(counts, lang),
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
const BADGES: Readonly<Record<QualityEventKind, { tone: LevelWords["tone"]; word: Said }>> = {
  gap: { tone: "error", word: { en: "Gap", nl: "Gat" } },
  emergency: { tone: "warning", word: { en: "Emergency list", nl: "Noodlijst" } },
  stale: { tone: "warning", word: { en: "Stale", nl: "Verouderd" } },
  fallback: { tone: "warning", word: { en: "Fallback", nl: "Vervanging" } },
  missing: { tone: "error", word: { en: "Missing", nl: "Ontbreekt" } },
  late: { tone: "warning", word: { en: "Late", nl: "Te laat" } },
  not_started: { tone: "error", word: { en: "Did not start", nl: "Niet gestart" } },
  broken: { tone: "error", word: { en: "Failed", nl: "Mislukt" } },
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
  log: LogPlace;
}

/** What something of the plan or the log goes by, also when nothing says its name any more. */
const nameOf = (thing: Pick<QualityStart | QualityBroken, "title" | "kind">, lang: Lang): string =>
  thing.title ??
  (thing.kind === "bulletin"
    ? say(lang, { en: "A bulletin", nl: "Een bulletin" })
    : thing.kind === "break"
      ? say(lang, { en: "An ad break", nl: "Een reclameblok" })
      : say(lang, {
          en: "An item that is no longer in the library",
          nl: "Een item dat niet meer in de bibliotheek staat",
        }));

/**
 * Everything the report lists, as one list with the newest first: gaps, the emergency list,
 * bulletins that were stale, replaced or missing, starts that came late or not at all, and
 * broken files. Each says what happened and leads to its hour of the Log.
 */
export function qualityEvents(
  report: Pick<AirQuality, "gaps" | "emergencies" | "bulletins" | "starts" | "broken" | "timeZone">,
  lang: Lang = "en",
): QualityEvent[] {
  const zone = knownZone(report.timeZone);
  const clock = (at: number): { day: string; time: string } => wallClock(new Date(at), zone, lang);
  const s = (said: Said): string => say(lang, said);
  /** Until when a stretch ran: its time, with the day when that is another one. */
  const until = (from: number, to: number): string => {
    const end = clock(to);
    return end.day === clock(from).day ? end.time : `${end.day} ${end.time}`;
  };
  const inLog = logPlaces(report.timeZone);
  const events: QualityEvent[] = [];
  const add = (kind: QualityEventKind, at: number, said: string): void => {
    events.push({
      key: `${kind}-${at}-${events.length}`,
      kind,
      at,
      ...clock(at),
      badge: { tone: BADGES[kind].tone, word: say(lang, BADGES[kind].word) },
      said,
      log: inLog(at),
    });
  };

  for (const gap of report.gaps) {
    const [from, to] = [Date.parse(gap.from), Date.parse(gap.to)];
    const [end, ms] = [until(from, to), lengthWords(to - from)];
    add(
      "gap",
      from,
      s({ en: `Nothing in the log until ${end} (${ms})`, nl: `Niets in het logboek tot ${end} (${ms})` }),
    );
  }
  for (const stretch of report.emergencies) {
    const [from, to] = [Date.parse(stretch.from), Date.parse(stretch.to)];
    const [end, ms] = [until(from, to), lengthWords(to - from)];
    add(
      "emergency",
      from,
      s({
        en: `The emergency list played until ${end}: ${counted(stretch.clips, "clip", "clips")}, ${ms}`,
        nl: `De noodlijst speelde tot ${end}: ${counted(stretch.clips, "item", "items")}, ${ms}`,
      }),
    );
  }
  for (const bulletin of report.bulletins) {
    const feed = bulletin.feed ?? s({ en: "A bulletin", nl: "Een bulletin" });
    const instead = bulletin.instead?.title ?? s({ en: "A clip", nl: "Een item" });
    const of = bulletin.feed ?? s({ en: "a bulletin", nl: "een bulletin" });
    add(
      bulletin.what,
      Date.parse(bulletin.at),
      bulletin.what === "stale"
        ? s({
            en: `${feed} was older than its feed allows: no fresher one had come in`,
            nl: `${feed} was ouder dan de rubriek toelaat: er was geen recenter binnengekomen`,
          })
        : bulletin.what === "fallback"
          ? s({ en: `${instead} played in place of ${of}`, nl: `${instead} speelde in de plaats van ${of}` })
          : s({
              en: `${feed} was planned, and neither it nor anything in its place is in the log`,
              nl: `${feed} was gepland, en het logboek heeft het niet en ook niets in de plaats ervan`,
            }),
    );
  }
  for (const start of report.starts) {
    const planned = Date.parse(start.plannedAt);
    const kind =
      start.start === "fixed"
        ? s({ en: "a fixed start", nl: "een vaste start" })
        : s({ en: "a soft start", nl: "een zachte start" });
    const name = nameOf(start, lang);
    if (start.startedAt === null || start.lateMs === null) {
      add(
        "not_started",
        planned,
        s({
          en: `${name} did not start, and nothing took its time (${kind})`,
          nl: `${name} startte niet, en niets nam zijn tijd in (${kind})`,
        }),
      );
    } else {
      const [late, at] = [lengthWords(start.lateMs), until(planned, Date.parse(start.startedAt))];
      add(
        "late",
        planned,
        s({
          en: `${name} started ${late} late, at ${at} (${kind})`,
          nl: `${name} startte ${late} te laat, om ${at} (${kind})`,
        }),
      );
    }
  }
  for (const play of report.broken) {
    add(
      "broken",
      Date.parse(play.at),
      s({
        en: `${nameOf(play, lang)} broke off after ${lengthWords(play.playedMs)}: its file could not be played`,
        nl: `${nameOf(play, lang)} brak af na ${lengthWords(play.playedMs)}: het bestand kon niet gespeeld worden`,
      }),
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
  lang: Lang = "en",
): string | null {
  const told =
    report.gaps.length +
    report.emergencies.length +
    report.bulletins.length +
    report.starts.length +
    report.broken.length;
  const all = Math.max(told, toLookAt(report.totals));
  if (shown < told)
    return say(lang, {
      en: `The newest ${shown} of ${all} are listed. The figures above count them all.`,
      nl: `De laatste ${shown} van ${all} staan in de lijst. De cijfers hierboven tellen ze allemaal.`,
    });
  return told < all
    ? say(lang, {
        en: "Of each kind the newest 500 are listed. The figures above count them all.",
        nl: "Van elke soort staan de laatste 500 in de lijst. De cijfers hierboven tellen ze allemaal.",
      })
    : null;
}
