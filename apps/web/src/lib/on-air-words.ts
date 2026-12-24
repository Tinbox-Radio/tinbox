import type { ContentType } from "@tinbox/ui";
import type { OnAir, OnAirContent, OnAirNow, OnAirRow } from "../api/on-air.ts";
import { clockTime, whenWords } from "./clock.ts";
import { say, type Lang, type Said } from "./language.ts";
import type { LevelWords } from "./words.ts";

/**
 * What the On air screen says. The box tells what plays and the API sets it against the plan;
 * nothing here decides what is on air. Everything takes the moment as an argument.
 */

const SECOND_MS = 1000;

/**
 * The moment on the API's clock, told from the browser's: the API said what time it was when it
 * answered, and the browser knows how long ago that was. A countdown to the second cannot lean
 * on a computer's own clock, which may be a minute off.
 */
export const screenNow = (browserNowMs: number, told: { now: string }, readAtMs: number): number =>
  Date.parse(told.now) + Math.max(0, browserNowMs - readAtMs);

/** Clips the screen keeps of what was on air, for a listener who hears them a few seconds late. */
export const SEEN_CLIPS = 4;
/** A listener told to hear more than this late is not followed: the screen shows what plays now. */
export const HEARD_MOST_BEHIND_MS = 30 * SECOND_MS;

/** The clips seen on air, oldest first, with `current` added or put in place of what it updates. */
export function rememberClip(seen: readonly OnAirNow[], current: OnAirNow): OnAirNow[] {
  const others = seen.filter((clip) => clip.startedAt !== current.startedAt);
  return [...others, current].toSorted((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).slice(-SEEN_CLIPS);
}

/** What the screen shows of the clip on air: what plays now, or what a listener hears now. */
export interface Followed {
  clip: OnAirNow;
  /** The moment the clip's progress is counted at. */
  atMs: number;
  /** How far what is heard lies behind what plays; null when the screen shows what plays. */
  behindMs: number | null;
}

/**
 * The clip a listener hears, of those seen (`rememberClip`): while the box's own sound plays,
 * it comes a few seconds late, and the screen follows the ear rather than the clock. Without a
 * moment heard, or one that makes no sense, it is what plays now: the newest seen.
 */
export function followHeard(
  seen: readonly OnAirNow[],
  current: OnAirNow,
  nowMs: number,
  heardAtMs: number | null,
): Followed {
  const plays: Followed = { clip: current, atMs: nowMs, behindMs: null };
  if (heardAtMs === null) return plays;
  const behindMs = Math.max(0, nowMs - heardAtMs);
  if (behindMs > HEARD_MOST_BEHIND_MS) return plays;
  const atMs = nowMs - behindMs;
  const clip = seen.findLast((one) => Date.parse(one.startedAt) <= atMs) ?? current;
  return { clip, atMs, behindMs };
}

/** What the screen says while it follows what a listener hears. */
export const heardWords = (behindMs: number, lang: Lang = "en"): string => {
  const seconds = Math.max(1, Math.round(behindMs / SECOND_MS));
  return say(lang, { en: `As you hear it, ${seconds} s behind`, nl: `Zoals je het hoort, ${seconds} s later` });
};

/** How often the screen asks what is on air. */
export const ON_AIR_EVERY_MS = 5 * SECOND_MS;
/** And how often around a hand-over: when the clip on air is about to end, or nothing is on air. */
export const ON_AIR_SOON_MS = 2 * SECOND_MS;
const SOON_MS = 10 * SECOND_MS;

/** How long to wait before asking again. */
export function askAgainIn(view: OnAir | undefined, nowMs: number): number {
  // A box that is not heard has nothing new to say, and without a box nothing changes fast.
  if (view === undefined || view.box?.heard !== true) return ON_AIR_EVERY_MS;
  if (view.current === null) return ON_AIR_SOON_MS;
  const { endsAt } = view.current;
  return endsAt !== null && Date.parse(endsAt) - nowMs <= SOON_MS ? ON_AIR_SOON_MS : ON_AIR_EVERY_MS;
}

const pad = (value: number): string => String(value).padStart(2, "0");

/** A length for people, to the second: "4:14", "0:07", "1:02:05". */
export function lengthWords(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / SECOND_MS));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${pad(seconds % 60)}`;
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds % 60)}`;
}

/** The time left, counting down, with a minus sign that is one: "−1:33". */
export const remainingWords = (leftMs: number): string => `−${lengthWords(leftMs)}`;

export interface Progress {
  /** How long it has been on air, in whole seconds. */
  elapsedMs: number;
  /** How long it is on air in all; null when nobody knows when it ends. */
  totalMs: number | null;
  /** What is left: the two above, so the three always add up on the screen. */
  leftMs: number | null;
  /** How far it is, from 0 to 1. */
  fraction: number | null;
  /** Where its intro ends, from 0 to 1; null without an intro. */
  intro: number | null;
}

/** The whole seconds in a time that has passed; none for a time still to come. */
const whole = (ms: number): number => Math.floor(Math.max(0, ms) / SECOND_MS) * SECOND_MS;

/** How far the clip on air is at this moment. It never runs past its end or before its start. */
export function progressOf(current: Pick<OnAirNow, "startedAt" | "endsAt" | "introMs">, nowMs: number): Progress {
  const startedAt = Date.parse(current.startedAt);
  if (current.endsAt === null) {
    return { elapsedMs: whole(nowMs - startedAt), totalMs: null, leftMs: null, fraction: null, intro: null };
  }
  const totalMs = Math.max(0, Math.round((Date.parse(current.endsAt) - startedAt) / SECOND_MS) * SECOND_MS);
  const elapsedMs = Math.min(totalMs, whole(nowMs - startedAt));
  const within = (ms: number): number => (totalMs === 0 ? 1 : Math.min(1, Math.max(0, ms / totalMs)));
  return {
    elapsedMs,
    totalMs,
    leftMs: totalMs - elapsedMs,
    fraction: within(nowMs - startedAt),
    intro: current.introMs !== null && current.introMs < totalMs ? within(current.introMs) : null,
  };
}

const MARKS: Readonly<Record<OnAirContent, ContentType | null>> = {
  song: "music",
  jingle: "jingles",
  promo: "jingles",
  spot: "ads",
  news: "news",
  weather: "weather",
  other: null,
};

/** The colour mark of what something sounds like; null for what has none. */
export const markOf = (content: OnAirContent | null): ContentType | null => (content === null ? null : MARKS[content]);

const CONTENT: Readonly<Record<OnAirContent, Said | null>> = {
  song: { en: "Music", nl: "Muziek" },
  jingle: { en: "Jingle", nl: "Jingle" },
  promo: { en: "Promo", nl: "Promo" },
  spot: { en: "Ads", nl: "Reclame" },
  news: { en: "News", nl: "Nieuws" },
  weather: { en: "Weather", nl: "Weer" },
  other: null,
};

/** What something sounds like, in a word; null when there is no word for it. */
export const contentWords = (content: OnAirContent | null, lang: Lang = "en"): string | null => {
  const words = content === null ? null : CONTENT[content];
  return words === null ? null : say(lang, words);
};

/** What the clip on air is: "Music · Hits", "Jingle · News" for a bulletin's tune, "Ads · After the news". */
export function kindWords(current: Pick<OnAirNow, "content" | "category" | "of">, lang: Lang = "en"): string | null {
  const words = [contentWords(current.content, lang), current.category ?? current.of].filter((word) => word !== null);
  return words.length === 0 ? null : words.join(" · ");
}

/** The title to show for a clip or a row, also when the library no longer has it. */
export function titleWords(thing: Pick<OnAirRow, "title" | "kind">, lang: Lang = "en"): string {
  if (thing.title !== null) return thing.title;
  if (thing.kind === "emergency")
    return say(lang, { en: "A clip of the emergency list", nl: "Een item van de noodlijst" });
  return thing.kind === "item"
    ? say(lang, {
        en: "An item that is no longer in the library",
        nl: "Een item dat niet meer in de bibliotheek staat",
      })
    : say(lang, { en: "Not known", nl: "Niet gekend" });
}

/** Who performs it, as one line; null when nobody is named. */
export const artistWords = (artists: readonly string[]): string | null =>
  artists.length === 0 ? null : artists.join(", ");

/** The Category column: the item's category, or what the row is when it has none ("News", "Ads"). */
export const categoryWords = (row: Pick<OnAirRow, "category" | "content">, lang: Lang = "en"): string | null =>
  row.category ?? contentWords(row.content, lang);

export interface StateWords extends LevelWords {
  /** True for the row on air: it carries the LIVE badge, not a word. */
  live: boolean;
}

const PROBLEMS: Readonly<Record<NonNullable<OnAirRow["problem"]>, Said>> = {
  archived: { en: "Archived", nl: "Gearchiveerd" },
  no_audio: { en: "No audio", nl: "Geen audio" },
  bad_file: { en: "Bad file", nl: "Slecht bestand" },
  no_length: { en: "No length", nl: "Geen duur" },
  unknown_item: { en: "Item gone", nl: "Item weg" },
};

const said = (word: string, tone: LevelWords["tone"] = "neutral"): StateWords => ({ word, tone, live: false });

/**
 * How a row of the hour stands, as one badge. A box that is not heard may have gone on since:
 * what it had on air when it last spoke is not called live.
 */
export function stateWords(row: OnAirRow, heard: boolean, lang: Lang = "en"): StateWords {
  const w = (words: Said): string => say(lang, words);
  if (row.state === "on_air") {
    return heard ? { word: "LIVE", tone: "neutral", live: true } : said(w({ en: "Last heard", nl: "Laatst gehoord" }));
  }
  if (row.state === "failed") return said(w({ en: "Failed", nl: "Mislukt" }), "error");
  // What no box was given will not play, whether its time has come or not.
  if (row.problem !== null) return said(w(PROBLEMS[row.problem]), "warning");
  if (row.state === "skipped") return said(w({ en: "Skipped", nl: "Overgeslagen" }));
  if (row.state === "played") {
    if (row.note === "fallback") return said(w({ en: "Fallback", nl: "Vervanging" }), "warning");
    if (row.note === "stale") return said(w({ en: "Stale", nl: "Verouderd" }), "warning");
    if (row.kind === "emergency") return said(w({ en: "Emergency list", nl: "Noodlijst" }), "warning");
    return said(row.note === "cut" ? w({ en: "Cut", nl: "Afgebroken" }) : w({ en: "Played", nl: "Gespeeld" }));
  }
  if (row.reserve) return said(w({ en: "Reserve", nl: "Reserve" }));
  return said(row.start === "fixed" ? w({ en: "Fixed", nl: "Vast" }) : w({ en: "Queued", nl: "In de rij" }));
}

/**
 * The time in a row's Start column: when it went on air, else when it is expected to. Null for
 * what has neither: an entry that was passed over, one that cannot play, one in reserve. Where
 * the plan had it is not shown: beside times that happened it reads as one of them.
 */
export const rowStart = (row: Pick<OnAirRow, "startedAt" | "expectedAt">): string | null =>
  row.startedAt ?? row.expectedAt;

/** How long a row is: how long it was on air once it has left it, else how long the plan has it. */
export const rowLengthMs = (row: OnAirRow): number | null =>
  row.state === "played" && row.playedMs !== null ? row.playedMs : row.lengthMs;

/** The hour shown: "14:00–15:00" on the station's clock. */
export const hourWords = (hour: { startsAt: string; endsAt: string }, timeZone: string): string =>
  `${clockTime(new Date(hour.startsAt), timeZone)}–${clockTime(new Date(hour.endsAt), timeZone)}`;

/**
 * What to say when the box on air is not heard; null when it is, or when there is no box.
 * Silence says that Tinbox cannot see the box, not that the station is off the air.
 */
export function unheardWords(
  box: OnAir["box"],
  timeZone: string,
  now: Date,
  lang: Lang = "en",
): { title: string; text: string } | null {
  if (box === null || box.heard) return null;
  const text = say(lang, {
    en: "What shows here is what it said last, and may be old. A box plays on from its own disk when it cannot reach Tinbox.",
    nl: "Wat hier staat, is wat hij het laatst zei, en kan oud zijn. Een box speelt verder van zijn eigen schijf als hij Tinbox niet bereikt.",
  });
  if (box.lastSeenAt === null) {
    return {
      title: say(lang, {
        en: `${box.name} has not spoken to Tinbox yet`,
        nl: `${box.name} heeft nog niet met Tinbox gesproken`,
      }),
      text: say(lang, {
        en: "What it plays shows here once it does.",
        nl: "Wat hij speelt, staat hier zodra hij dat doet.",
      }),
    };
  }
  const when = whenWords(new Date(box.lastSeenAt), timeZone, now, lang);
  return {
    title: say(lang, { en: `${box.name} was last heard ${when}`, nl: `${box.name} was het laatst te horen ${when}` }),
    text,
  };
}

/** What to say of a box that is still getting the audio it plays. */
export interface GettingWords {
  title: string;
  text: string;
  /** "312 of 840 files", for a small place. */
  count: string;
}

/**
 * What to say of a box that is still fetching the files it plays; null when they are all
 * there, or it never said. A day plays only once all its files are on the box, so a box that
 * is new, or that was given much at once, is silent until the first day is whole, and then
 * starts by itself.
 */
export function gettingWords(box: OnAir["box"], lang: Lang = "en"): GettingWords | null {
  const audio = box?.audio ?? null;
  if (box === null || audio === null || audio.missing <= 0) return null;
  const wanted = Math.max(audio.wanted, audio.missing);
  const has = String(wanted - audio.missing);
  const count = say(lang, { en: `${has} of ${String(wanted)} files`, nl: `${has} van ${String(wanted)} bestanden` });
  return {
    title: say(lang, {
      en: `${box.name} is getting the audio it plays`,
      nl: `${box.name} haalt de audio op die hij speelt`,
    }),
    text: say(lang, {
      en: `${count} are on the box. A day plays once all its files are there: until today's are, the box is silent, and then it starts by itself.`,
      nl: `${count} staan op de box. Een dag speelt zodra al zijn bestanden er zijn: tot die van vandaag er zijn, is de box stil, en dan begint hij vanzelf.`,
    }),
    count,
  };
}

/**
 * The stretch of its file the clip on air plays, as the waveform shows it: from where it went
 * on air to where it hands over (the file's end when nothing says), with how far it has got in
 * the file and where the intro ends. Null when there is no file to show.
 */
export function clipStretch(
  current: Pick<OnAirNow, "audio" | "introMs" | "cut">,
  progress: Pick<Progress, "elapsedMs" | "totalMs">,
  fileMs: number,
): { fromMs: number; toMs: number; playedMs: number; introMs: number | null } | null {
  const audio = current.audio;
  if (audio === null || fileMs <= 0) return null;
  const fromMs = Math.min(Math.max(0, audio.fromMs), fileMs);
  const planned = progress.totalMs === null ? null : fromMs + progress.totalMs;
  // The file says where the clip would end by itself; a cut comes before that.
  const ends = current.cut ? (planned ?? audio.untilMs) : (audio.untilMs ?? planned);
  const toMs = Math.min(fileMs, ends ?? fileMs);
  if (toMs <= fromMs) return null;
  const introMs = current.introMs === null ? null : fromMs + current.introMs;
  return {
    fromMs,
    toMs,
    playedMs: Math.min(toMs, fromMs + progress.elapsedMs),
    introMs: introMs !== null && introMs < toMs ? introMs : null,
  };
}
