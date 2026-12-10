import type { Airing, AiringPlays, Edition, Feed, FeedAlert, Looked, Sent, SourceCheck } from "../api/bulletins.ts";
import { whenWords } from "./clock.ts";
import { counted, errorWords, issueWords, type LevelWords } from "./words.ts";

/**
 * The words of the Bulletins screen. The API judges: whether a bulletin is good to air, how an
 * airing stands, what a look at a source found. This file says it for people, on the station's
 * clock, with the API's own `now` as today. Nothing here reads a clock.
 */

/** What sending a bulletin in and having a source read now take. */
export const EDIT_BULLETINS = "bulletins.edit";

/** The largest file the API takes as a bulletin. */
export const MAX_BULLETIN_BYTES = 100 * 1024 * 1024;

const KINDS: Readonly<Record<Feed["kind"], string>> = { news: "News", weather: "Weather", other: "Other" };

export const kindWords = (kind: Feed["kind"]): string => KINDS[kind];

/**
 * The feed that is open: the one the address names, else the first that needs someone, else the
 * first of the list. Null for a station without feeds.
 */
export function chosenFeed(feeds: readonly Feed[], wanted: string | undefined): Feed | null {
  return (
    feeds.find((feed) => feed.feedId === wanted) ?? feeds.find((feed) => feed.alerts.length > 0) ?? feeds[0] ?? null
  );
}

/**
 * A feed's light. What someone must be told comes first, as the alerts have it: a next airing
 * that is late, then a source that keeps failing. Both are warnings there, so they are here.
 */
export function feedLight(feed: Feed): LevelWords {
  if (feed.next?.state === "late") return { tone: "warning", word: "Late" };
  if (feed.alerts.some((alert) => alert.kind === "source_failing")) return { tone: "warning", word: "Source fails" };
  if (feed.next === null) return { tone: "neutral", word: "Not planned" };
  if (feed.next.state === "waiting") return { tone: "neutral", word: "Waiting" };
  return { tone: "ok", word: "Ready" };
}

/** How many feeds need someone, for the head of the list. */
export const feedsToLookAt = (feeds: readonly Feed[]): number =>
  feeds.filter((feed) => feedLight(feed).tone === "warning").length;

/** A moment as short as it can be said: "14:23" today, "7 Dec 07:45" on another day. */
export const momentWords = (at: string, timeZone: string, now: Date): string => whenWords(new Date(at), timeZone, now);

/** A moment as its time and, unless it is today, its day. */
function dayAndTime(at: string, timeZone: string, now: Date): { day: string | null; time: string } {
  const said = momentWords(at, timeZone, now);
  const cut = said.lastIndexOf(" ");
  return cut < 0 ? { day: null, time: said } : { day: said.slice(0, cut), time: said.slice(cut + 1) };
}

/** A moment inside a sentence: "at 14:23" today, "on 7 Dec at 07:45" on another day. */
export function atWords(at: string, timeZone: string, now: Date): string {
  const { day, time } = dayAndTime(at, timeZone, now);
  return day === null ? `at ${time}` : `on ${day} at ${time}`;
}

/** A deadline inside a sentence: "by 14:23" today, "by 07:45 on 7 Dec" on another day. */
export function byWords(at: string, timeZone: string, now: Date): string {
  const { day, time } = dayAndTime(at, timeZone, now);
  return day === null ? `by ${time}` : `by ${time} on ${day}`;
}

/** A feed in the list, under its name: what it is and when it airs next. */
export function feedLine(feed: Feed, timeZone: string, now: Date): string {
  const next = feed.next === null ? "not planned" : `next ${momentWords(feed.next.airsAt, timeZone, now)}`;
  return `${kindWords(feed.kind)} · ${next}`;
}

const HOUR_MIN = 60;
const DAY_MIN = 24 * HOUR_MIN;

/** A rule's minutes as people say them: "45 min", "2 h", "1 h 30 min", "1 day", "2 days 12 h". */
export function spanWords(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < HOUR_MIN) return `${whole} min`;
  if (whole < DAY_MIN) {
    const rest = whole % HOUR_MIN;
    return rest === 0 ? `${whole / HOUR_MIN} h` : `${Math.floor(whole / HOUR_MIN)} h ${rest} min`;
  }
  const days = counted(Math.floor(whole / DAY_MIN), "day", "days");
  const hours = Math.floor((whole % DAY_MIN) / HOUR_MIN);
  return hours === 0 ? days : `${days} ${hours} h`;
}

const SOURCES: Readonly<Record<Feed["sourceKind"], string>> = {
  upload: "People send it in",
  http: "Tinbox reads it from a web address",
  ftp: "Tinbox reads it from an FTP server",
};

/** Does Tinbox read this feed's bulletin from a source itself? */
export const isFetched = (feed: Pick<Feed, "sourceKind">): boolean => feed.sourceKind !== "upload";

const FALLBACKS: Readonly<Record<Feed["fallback"], string>> = {
  skip: "The slot is skipped",
  stale: "The last bulletin plays, however old",
  item: "An item of the library plays instead",
};

function freshWords(feed: Feed): string {
  if (feed.freshRule === "same_day") return "What came in on the day it airs";
  if (feed.freshRule === "max_age" && feed.maxAgeMin !== null) {
    return `What came in at most ${spanWords(feed.maxAgeMin)} before it airs`;
  }
  return "Whatever came in last";
}

export interface RuleLine {
  label: string;
  said: string;
}

/**
 * What the feed goes by, as its programming says: where it comes from, what counts as fresh (the
 * alerts' word for a bulletin that is good to air), the deadline and the way out.
 */
export function ruleLines(feed: Feed): RuleLine[] {
  return [
    { label: "Comes from", said: SOURCES[feed.sourceKind] },
    { label: "Counts as fresh", said: freshWords(feed) },
    {
      label: "Has to be in",
      said: feed.leadMin === 0 ? "By the time it airs" : `${spanWords(feed.leadMin)} before it airs`,
    },
    { label: "Without a fresh one", said: FALLBACKS[feed.fallback] },
  ];
}

/** What follows without a bulletin, as an alert about it says it. */
const UNLESS: Readonly<Record<AiringPlays, string | null>> = {
  bulletin: null,
  stale_bulletin: "Unless one arrives, the slot plays the last bulletin there is, however old.",
  item: "Unless one arrives, the slot plays the feed's fallback item.",
  nothing: "Unless one arrives, the slot is skipped.",
};

/** Why what there is does not count for the next airing; `late` once its deadline has passed. */
function notGoodWords(feed: Feed, timeZone: string, now: Date, late: boolean): string {
  if (feed.edition === null) return late ? "No bulletin has come in." : "No bulletin has come in yet.";
  const newest = `The newest bulletin came in ${atWords(feed.edition.receivedAt, timeZone, now)}`;
  if (feed.freshRule === "max_age" && feed.maxAgeMin !== null) {
    return `${newest}, too long before this airing: a bulletin stays fresh for ${spanWords(feed.maxAgeMin)}.`;
  }
  if (feed.freshRule === "same_day") return `${newest}, which is not the day of this airing.`;
  return "No fresh bulletin is in.";
}

export interface Standing {
  /** `warning` is what someone must act on. */
  tone: "ok" | "warning" | "neutral";
  /** In one line. */
  title: string;
  /** What follows from it; empty when the title says it all. */
  said: string;
}

/** How the feed's next airing stands, in a sentence or two. */
export function standingWords(feed: Feed, timeZone: string, now: Date): Standing {
  const { next } = feed;
  if (next === null) {
    return {
      tone: "neutral",
      title: "No clock plays this feed in the coming week",
      said: "Nothing waits for a bulletin. A feed airs where a clock of the week has a place for it.",
    };
  }
  if (next.state !== "waiting" && next.state !== "late") {
    const which =
      feed.edition !== null && feed.edition.id === next.editionId
        ? `the one that came in ${atWords(feed.edition.receivedAt, timeZone, now)}`
        : "a fresh one is in";
    return { tone: "ok", title: `The next airing has its bulletin: ${which}`, said: "" };
  }
  const by = byWords(next.deadline, timeZone, now);
  const late = next.state === "late";
  const said = `${notGoodWords(feed, timeZone, now, late)} ${UNLESS[next.plays] ?? ""}`.trim();
  return late
    ? { tone: "warning", title: `The next airing has no fresh bulletin, and one had to be in ${by}`, said }
    : { tone: "neutral", title: `The next airing waits for its bulletin, which has to be in ${by}`, said };
}

/** A source that keeps failing, as the screen says it above everything else of the feed. */
export function failingWords(
  alert: Extract<FeedAlert, { kind: "source_failing" }>,
  timeZone: string,
  now: Date,
): { title: string; said: string } {
  const since = alert.since === null ? "" : `, the first ${atWords(alert.since, timeZone, now)}`;
  return {
    title: "Tinbox cannot read this feed's source",
    said: `The last ${counted(alert.failures, "look", "looks")} failed${since}.${alert.error === null ? "" : ` ${alert.error}`}`,
  };
}

const LOOKS: Readonly<Record<SourceCheck["outcome"], string>> = {
  new: "a new bulletin came in",
  unchanged: "it still had the bulletin there is",
  failed: "it could not be read",
  refused: "what it gave is no bulletin",
};

export interface CheckWords {
  /** When the source was last read and what that found. */
  last: string;
  /** Why the last look failed or was refused, in the API's words. */
  trouble: string | null;
  /** When it is read next. */
  next: string | null;
}

/** The last look at a feed's source, and the next. */
export function checkWords(check: SourceCheck | null, timeZone: string, now: Date): CheckWords {
  if (check === null) return { last: "The source has not been read yet.", trouble: null, next: null };
  const due = check.nextAt !== null && Date.parse(check.nextAt) <= now.getTime();
  return {
    last: `Last read ${atWords(check.at, timeZone, now)}: ${LOOKS[check.outcome]}.`,
    trouble: check.outcome === "failed" || check.outcome === "refused" ? check.error : null,
    next:
      check.nextAt === null
        ? null
        : due
          ? "It is due to be read again."
          : `It is read again ${atWords(check.nextAt, timeZone, now)}.`,
  };
}

export interface Told {
  tone: "ok" | "neutral" | "error";
  said: string;
}

/** What having the source read now found. */
export function lookedWords(looked: Looked): Told {
  if (looked.outcome === "new") return { tone: "ok", said: "A new bulletin came in." };
  if (looked.outcome === "unchanged") {
    return { tone: "neutral", said: "Nothing new: the source still has the bulletin there is." };
  }
  const why = looked.error === null ? "" : ` ${looked.error}`;
  return looked.outcome === "failed"
    ? { tone: "error", said: `The source could not be read.${why}` }
    : { tone: "error", said: `What the source gave is no bulletin.${why}` };
}

/** What sending a file in led to. */
export const sentWords = (sent: Sent): Told =>
  sent.added
    ? { tone: "ok", said: "It is in, and the feed's newest bulletin from now on." }
    : { tone: "neutral", said: "The feed has this very file already, so nothing changed." };

/** What shows of a file before it is sent; null when it can go. What is in it only the API can tell. */
export function fileProblem(file: { size: number } | null): string | null {
  if (file === null) return "Choose the audio file to send in.";
  if (file.size === 0) return "This file is empty.";
  return file.size > MAX_BULLETIN_BYTES ? "The file is larger than a bulletin can be (100 MB)." : null;
}

/** Why the API did not take a file: its own words about the file, else what went wrong. */
export const sendRefusedWords = (error: unknown): string => issueWords(error, "") ?? errorWords(error);

/** How a bulletin came in, and through whom. */
export function arrivedWords(edition: Pick<Edition, "origin" | "uploadedBy">): string {
  if (edition.origin === "fetch") return "Read from the source";
  if (edition.uploadedBy === null) return "Sent in";
  return `Sent in by ${edition.uploadedBy.name ?? "somebody whose account is gone"}`;
}

/** The size of a bulletin's file: "640 bytes", "412 kB", "2.8 MB", "48 MB". In thousands, as a disk is sold. */
export function fileSizeWords(bytes: number): string {
  if (bytes < 1000) return counted(Math.max(0, Math.round(bytes)), "byte", "bytes");
  if (bytes < 999_500) return `${Math.round(bytes / 1e3)} kB`;
  return `${(bytes / 1e6).toFixed(bytes < 9.95e6 ? 1 : 0)} MB`;
}

export interface AiringWords extends LevelWords {
  said: string;
}

/**
 * One airing of the day. One that is behind us is told from when its bulletins came in: a fresh
 * one was in, or the feed's way out was taken.
 */
export function airingWords(airing: Airing): AiringWords {
  if (airing.state === "ready") return { tone: "ok", word: "Ready", said: "A fresh bulletin is in." };
  if (airing.state === "waiting") return { tone: "neutral", word: "Waiting", said: "None is in yet." };
  if (airing.state === "late") {
    return { tone: "warning", word: "Late", said: "None is in, and it had to be by now." };
  }
  if (airing.state === "fresh" || airing.plays === "bulletin") {
    return { tone: "ok", word: "Aired", said: "A fresh bulletin was in." };
  }
  if (airing.plays === "stale_bulletin") {
    return { tone: "warning", word: "Aired old", said: "No fresh bulletin was in: the last one played, however old." };
  }
  return airing.plays === "item"
    ? { tone: "warning", word: "Fallback", said: "No fresh bulletin was in: the fallback item played." }
    : { tone: "warning", word: "Skipped", said: "No fresh bulletin was in: the slot was skipped." };
}

/** Is this airing behind us? */
export const hasAired = (airing: Airing): boolean => airing.state === "fresh" || airing.state === "fallback";

/** The day's airings in a figure and a few words: "24", "10 aired, 14 to come, 2 without a fresh bulletin". */
export function dayWords(airings: readonly Airing[]): { count: string; note: string } {
  if (airings.length === 0) return { count: "0", note: "does not air today" };
  const aired = airings.filter(hasAired).length;
  const without = airings.filter((airing) => airing.state === "fallback").length;
  const parts = [`${aired} aired`, `${airings.length - aired} to come`];
  if (without > 0) parts.push(`${without} without a fresh bulletin`);
  return { count: String(airings.length), note: parts.join(", ") };
}

/**
 * When the bulletin of an airing came in, if it is one the page has read (the newest and the
 * last few); null for one it has not, for an airing that played no bulletin, and for one that
 * still waits for a fresh bulletin: what would play if none came is not its bulletin.
 */
export function bulletinOf(airing: Airing, known: readonly Edition[], timeZone: string, now: Date): string | null {
  if (airing.state === "waiting" || airing.state === "late") return null;
  if (airing.plays !== "bulletin" && airing.plays !== "stale_bulletin") return null;
  const edition = known.find((one) => one.id === airing.editionId);
  return edition === undefined ? null : momentWords(edition.receivedAt, timeZone, now);
}
