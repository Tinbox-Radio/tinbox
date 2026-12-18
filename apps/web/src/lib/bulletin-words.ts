import type { Airing, AiringPlays, Edition, Feed, FeedAlert, Looked, Sent, SourceCheck } from "../api/bulletins.ts";
import { whenWords } from "./clock.ts";
import { say, type Lang, type Said } from "./language.ts";
import { counted, errorWords, issueWords, type LevelWords } from "./words.ts";

/**
 * The words of the Bulletins screen. The API judges: whether a bulletin is good to air, how an
 * airing stands, what a look at a source found. This file says it for people, in their
 * language (always the last argument), on the station's clock, with the API's own `now` as
 * today. Nothing here reads a clock.
 */

/** What sending a bulletin in and having a source read now take. */
export const EDIT_BULLETINS = "bulletins.edit";

/** The largest file the API takes as a bulletin. */
export const MAX_BULLETIN_BYTES = 100 * 1024 * 1024;

const KINDS: Readonly<Record<Feed["kind"], Said>> = {
  news: { en: "News", nl: "Nieuws" },
  weather: { en: "Weather", nl: "Weer" },
  other: { en: "Other", nl: "Ander" },
};

export const kindWords = (kind: Feed["kind"], lang: Lang): string => say(lang, KINDS[kind]);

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
export function feedLight(feed: Feed, lang: Lang): LevelWords {
  if (feed.next?.state === "late") return { tone: "warning", word: say(lang, { en: "Late", nl: "Te laat" }) };
  if (feed.alerts.some((alert) => alert.kind === "source_failing")) {
    return { tone: "warning", word: say(lang, { en: "Source fails", nl: "Bron werkt niet" }) };
  }
  if (feed.next === null) return { tone: "neutral", word: say(lang, { en: "Not planned", nl: "Niet gepland" }) };
  if (feed.next.state === "waiting") return { tone: "neutral", word: say(lang, { en: "Waiting", nl: "Wacht" }) };
  return { tone: "ok", word: say(lang, { en: "Ready", nl: "Klaar" }) };
}

/** How many feeds need someone, for the head of the list. */
export const feedsToLookAt = (feeds: readonly Feed[]): number =>
  feeds.filter((feed) => feedLight(feed, "en").tone === "warning").length;

/** A moment as short as it can be said: "14:23" today, "7 Dec 07:45" on another day. */
export const momentWords = (at: string, timeZone: string, now: Date, lang: Lang = "en"): string =>
  whenWords(new Date(at), timeZone, now, lang);

/** A moment as its time and, unless it is today, its day. */
function dayAndTime(at: string, timeZone: string, now: Date, lang: Lang): { day: string | null; time: string } {
  const said = momentWords(at, timeZone, now, lang);
  const cut = said.lastIndexOf(" ");
  return cut < 0 ? { day: null, time: said } : { day: said.slice(0, cut), time: said.slice(cut + 1) };
}

/** A moment inside a sentence: "at 14:23" today, "on 7 Dec at 07:45" on another day. */
export function atWords(at: string, timeZone: string, now: Date, lang: Lang): string {
  const { day, time } = dayAndTime(at, timeZone, now, lang);
  return day === null
    ? say(lang, { en: `at ${time}`, nl: `om ${time}` })
    : say(lang, { en: `on ${day} at ${time}`, nl: `op ${day} om ${time}` });
}

/** A deadline inside a sentence: "by 14:23" today, "by 07:45 on 7 Dec" on another day. */
export function byWords(at: string, timeZone: string, now: Date, lang: Lang): string {
  const { day, time } = dayAndTime(at, timeZone, now, lang);
  return day === null
    ? say(lang, { en: `by ${time}`, nl: `tegen ${time}` })
    : say(lang, { en: `by ${time} on ${day}`, nl: `tegen ${time} op ${day}` });
}

/** A feed in the list, under its name: what it is and when it airs next. */
export function feedLine(feed: Feed, timeZone: string, now: Date, lang: Lang): string {
  const next =
    feed.next === null
      ? say(lang, { en: "not planned", nl: "niet gepland" })
      : say(lang, { en: "next", nl: "volgende" }) + ` ${momentWords(feed.next.airsAt, timeZone, now, lang)}`;
  return `${kindWords(feed.kind, lang)} · ${next}`;
}

const HOUR_MIN = 60;
const DAY_MIN = 24 * HOUR_MIN;

/**
 * A rule's minutes as people say them: "45 min", "2 h", "1 h 30 min", "1 day", "2 days 12 h"
 * ("2 u", "1 u 30 min", "1 dag", "2 dagen 12 u").
 */
export function spanWords(minutes: number, lang: Lang = "en"): string {
  const whole = Math.max(0, Math.round(minutes));
  const h = say(lang, { en: "h", nl: "u" });
  if (whole < HOUR_MIN) return `${whole} min`;
  if (whole < DAY_MIN) {
    const rest = whole % HOUR_MIN;
    return rest === 0 ? `${whole / HOUR_MIN} ${h}` : `${Math.floor(whole / HOUR_MIN)} ${h} ${rest} min`;
  }
  const count = Math.floor(whole / DAY_MIN);
  const days = say(lang, { en: counted(count, "day", "days"), nl: counted(count, "dag", "dagen") });
  const hours = Math.floor((whole % DAY_MIN) / HOUR_MIN);
  return hours === 0 ? days : `${days} ${hours} ${h}`;
}

const SOURCES: Readonly<Record<Feed["sourceKind"], Said>> = {
  upload: { en: "Somebody uploads it here", nl: "Iemand uploadt het hier" },
  http: { en: "Tinbox fetches it from a web address", nl: "Tinbox haalt het op van een webadres" },
  ftp: { en: "Tinbox fetches it from an FTP server", nl: "Tinbox haalt het op van een FTP-server" },
};

/** Does Tinbox fetch this feed's bulletin from a source itself? */
export const isFetched = (feed: Pick<Feed, "sourceKind">): boolean => feed.sourceKind !== "upload";

const FALLBACKS: Readonly<Record<Feed["fallback"], Said>> = {
  skip: { en: "Nothing plays: the moment is skipped", nl: "Er speelt niets: het moment wordt overgeslagen" },
  stale: { en: "The last bulletin plays, however old", nl: "Het laatste bulletin speelt, hoe oud ook" },
  item: { en: "An item of the library plays instead", nl: "Er speelt een item uit de bibliotheek in de plaats" },
};

function freshWords(feed: Feed, lang: Lang): string {
  if (feed.freshRule === "same_day") {
    return say(lang, { en: "What came in on the day it airs", nl: "Wat binnenkwam op de dag van de uitzending" });
  }
  if (feed.freshRule === "max_age" && feed.maxAgeMin !== null) {
    const span = spanWords(feed.maxAgeMin, lang);
    return say(lang, {
      en: `What came in at most ${span} before it airs`,
      nl: `Wat ten hoogste ${span} voor de uitzending binnenkwam`,
    });
  }
  return say(lang, { en: "Whatever came in last", nl: "Wat het laatst binnenkwam" });
}

export interface RuleLine {
  key: "source" | "fresh" | "lead" | "fallback";
  label: string;
  said: string;
}

/**
 * What the feed goes by, as its programming says: where it comes from, what counts as fresh (the
 * alerts' word for a bulletin that is good to air), the deadline and the way out.
 */
export function ruleLines(feed: Feed, lang: Lang): RuleLine[] {
  const lead = spanWords(feed.leadMin, lang);
  return [
    {
      key: "source",
      label: say(lang, { en: "Comes from", nl: "Komt van" }),
      said: say(lang, SOURCES[feed.sourceKind]),
    },
    { key: "fresh", label: say(lang, { en: "Counts as fresh", nl: "Telt als actueel" }), said: freshWords(feed, lang) },
    {
      key: "lead",
      label: say(lang, { en: "Has to be in", nl: "Moet binnen zijn" }),
      said:
        feed.leadMin === 0
          ? say(lang, { en: "By the time it airs", nl: "Tegen de uitzending" })
          : say(lang, { en: `${lead} before it airs`, nl: `${lead} voor de uitzending` }),
    },
    {
      key: "fallback",
      label: say(lang, { en: "Without a fresh one", nl: "Zonder actueel bulletin" }),
      said: say(lang, FALLBACKS[feed.fallback]),
    },
  ];
}

/** What follows without a bulletin, as an alert about it says it. */
const UNLESS: Readonly<Record<AiringPlays, Said | null>> = {
  bulletin: null,
  stale_bulletin: {
    en: "Unless one arrives, the last bulletin there is plays, however old.",
    nl: "Komt er geen, dan speelt het laatste bulletin dat er is, hoe oud ook.",
  },
  item: {
    en: "Unless one arrives, the feed's fallback item plays.",
    nl: "Komt er geen, dan speelt het vervangende item van de rubriek.",
  },
  nothing: {
    en: "Unless one arrives, nothing plays: the moment is skipped.",
    nl: "Komt er geen, dan speelt er niets: het moment wordt overgeslagen.",
  },
};

/** Why what there is does not count for the next airing; `late` once its deadline has passed. */
function notGoodWords(feed: Feed, timeZone: string, now: Date, late: boolean, lang: Lang): string {
  if (feed.edition === null) {
    return late
      ? say(lang, { en: "No bulletin has come in.", nl: "Er is geen bulletin binnengekomen." })
      : say(lang, { en: "No bulletin has come in yet.", nl: "Er is nog geen bulletin binnengekomen." });
  }
  const when = atWords(feed.edition.receivedAt, timeZone, now, lang);
  if (feed.freshRule === "max_age" && feed.maxAgeMin !== null) {
    const span = spanWords(feed.maxAgeMin, lang);
    return say(lang, {
      en: `The newest bulletin came in ${when}, too long before this airing: a bulletin stays fresh for ${span}.`,
      nl: `Het nieuwste bulletin kwam binnen ${when}, te lang voor deze uitzending: een bulletin blijft ${span} actueel.`,
    });
  }
  if (feed.freshRule === "same_day") {
    return say(lang, {
      en: `The newest bulletin came in ${when}, which is not the day of this airing.`,
      nl: `Het nieuwste bulletin kwam binnen ${when}, en dat is niet de dag van deze uitzending.`,
    });
  }
  return say(lang, { en: "No fresh bulletin is in.", nl: "Er is geen actueel bulletin binnen." });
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
export function standingWords(feed: Feed, timeZone: string, now: Date, lang: Lang): Standing {
  const { next } = feed;
  if (next === null) {
    return {
      tone: "neutral",
      title: say(lang, {
        en: "No clock plays this feed in the coming week",
        nl: "Geen klok speelt deze rubriek in de komende week",
      }),
      said: say(lang, {
        en: "Nothing waits for a bulletin. A feed airs where a clock of the week has a place for it.",
        nl: "Er wacht niets op een bulletin. Een rubriek wordt uitgezonden waar een klok van de week er een plaats voor heeft.",
      }),
    };
  }
  if (next.state !== "waiting" && next.state !== "late") {
    const ours = feed.edition !== null && feed.edition.id === next.editionId;
    const when = feed.edition === null ? "" : atWords(feed.edition.receivedAt, timeZone, now, lang);
    return {
      tone: "ok",
      title: ours
        ? say(lang, {
            en: `The next airing has its bulletin: the one that came in ${when}`,
            nl: `De volgende uitzending heeft haar bulletin: het bulletin dat binnenkwam ${when}`,
          })
        : say(lang, {
            en: "The next airing has its bulletin: a fresh one is in",
            nl: "De volgende uitzending heeft haar bulletin: er is een actueel bulletin binnen",
          }),
      said: "",
    };
  }
  const by = byWords(next.deadline, timeZone, now, lang);
  const late = next.state === "late";
  const unless = UNLESS[next.plays];
  const said = `${notGoodWords(feed, timeZone, now, late, lang)} ${unless === null ? "" : say(lang, unless)}`.trim();
  return late
    ? {
        tone: "warning",
        title: say(lang, {
          en: `The next airing has no fresh bulletin, and one had to be in ${by}`,
          nl: `De volgende uitzending heeft geen actueel bulletin, en dat moest binnen zijn ${by}`,
        }),
        said,
      }
    : {
        tone: "neutral",
        title: say(lang, {
          en: `The next airing waits for its bulletin, which has to be in ${by}`,
          nl: `De volgende uitzending wacht op haar bulletin, dat binnen moet zijn ${by}`,
        }),
        said,
      };
}

/** A source that keeps failing, as the screen says it above everything else of the feed. */
export function failingWords(
  alert: Extract<FeedAlert, { kind: "source_failing" }>,
  timeZone: string,
  now: Date,
  lang: Lang,
): { title: string; said: string } {
  const first = alert.since === null ? "" : atWords(alert.since, timeZone, now, lang);
  const why = alert.error === null ? "" : ` ${alert.error}`;
  return {
    title: say(lang, {
      en: "Tinbox cannot fetch this feed's source",
      nl: "Tinbox kan de bron van deze rubriek niet ophalen",
    }),
    said: say(lang, {
      en: `The last ${counted(alert.failures, "try", "tries")} failed${first === "" ? "" : `, the first ${first}`}.${why}`,
      nl: `De laatste ${counted(alert.failures, "poging", "pogingen")} mislukte${alert.failures === 1 ? "" : "n"}${first === "" ? "" : `, de eerste ${first}`}.${why}`,
    }),
  };
}

const LOOKS: Readonly<Record<SourceCheck["outcome"], Said>> = {
  new: { en: "a new bulletin came in", nl: "er kwam een nieuw bulletin binnen" },
  unchanged: { en: "it still had the bulletin there is", nl: "ze had nog hetzelfde bulletin" },
  failed: { en: "it could not be fetched", nl: "ze kon niet opgehaald worden" },
  refused: { en: "what it gave is no bulletin", nl: "wat ze gaf, is geen bulletin" },
};

export interface CheckWords {
  /** When the source was last fetched and what that found. */
  last: string;
  /** Why the last look failed or was refused, in the API's words. */
  trouble: string | null;
  /** When it is fetched next. */
  next: string | null;
}

/** The last look at a feed's source, and the next. */
export function checkWords(check: SourceCheck | null, timeZone: string, now: Date, lang: Lang): CheckWords {
  if (check === null) {
    return {
      last: say(lang, { en: "The source has not been fetched yet.", nl: "De bron is nog niet opgehaald." }),
      trouble: null,
      next: null,
    };
  }
  const due = check.nextAt !== null && Date.parse(check.nextAt) <= now.getTime();
  const at = atWords(check.at, timeZone, now, lang);
  return {
    last: say(lang, {
      en: `Last fetched ${at}: ${say(lang, LOOKS[check.outcome])}.`,
      nl: `Laatst opgehaald ${at}: ${say(lang, LOOKS[check.outcome])}.`,
    }),
    trouble: check.outcome === "failed" || check.outcome === "refused" ? check.error : null,
    next:
      check.nextAt === null
        ? null
        : due
          ? say(lang, { en: "It is due to be fetched again.", nl: "Ze wordt zo meteen opnieuw opgehaald." })
          : say(lang, {
              en: `It is fetched again ${atWords(check.nextAt, timeZone, now, lang)}.`,
              nl: `Ze wordt opnieuw opgehaald ${atWords(check.nextAt, timeZone, now, lang)}.`,
            }),
  };
}

export interface Told {
  tone: "ok" | "neutral" | "error";
  said: string;
}

/** What having the source fetched now found. */
export function lookedWords(looked: Looked, lang: Lang): Told {
  if (looked.outcome === "new") {
    return { tone: "ok", said: say(lang, { en: "A new bulletin came in.", nl: "Er kwam een nieuw bulletin binnen." }) };
  }
  if (looked.outcome === "unchanged") {
    return {
      tone: "neutral",
      said: say(lang, {
        en: "Nothing new: the source still has the bulletin there is.",
        nl: "Niets nieuws: de bron heeft nog hetzelfde bulletin.",
      }),
    };
  }
  const why = looked.error === null ? "" : ` ${looked.error}`;
  return looked.outcome === "failed"
    ? {
        tone: "error",
        said: say(lang, {
          en: `The source could not be fetched.${why}`,
          nl: `De bron kon niet opgehaald worden.${why}`,
        }),
      }
    : {
        tone: "error",
        said: say(lang, {
          en: `What the source gave is no bulletin.${why}`,
          nl: `Wat de bron gaf, is geen bulletin.${why}`,
        }),
      };
}

/** What uploading a file led to; `airsAt` is when the feed airs next, if it is planned. */
export function sentWords(sent: Sent, airsAt: string | null, lang: Lang): Told {
  if (!sent.added) {
    return {
      tone: "neutral",
      said: say(lang, {
        en: "The feed has this very file already, so nothing changed.",
        nl: "De rubriek heeft precies dit bestand al, dus er veranderde niets.",
      }),
    };
  }
  return {
    tone: "ok",
    said:
      airsAt === null
        ? say(lang, {
            en: "Uploaded. It is the feed's newest bulletin from now on.",
            nl: "Geüpload. Het is vanaf nu het nieuwste bulletin van de rubriek.",
          })
        : say(lang, {
            en: `Uploaded. It airs ${airsAt}, and after that until a newer one comes in.`,
            nl: `Geüpload. Het speelt ${airsAt}, en daarna tot er een nieuwer binnenkomt.`,
          }),
  };
}

/** What shows of a file before it is sent; null when it can go. What is in it only the API can tell. */
export function fileProblem(file: { size: number }, lang: Lang): string | null {
  if (file.size === 0) return say(lang, { en: "This file is empty.", nl: "Dit bestand is leeg." });
  return file.size > MAX_BULLETIN_BYTES
    ? say(lang, {
        en: "The file is larger than a bulletin can be (100 MB).",
        nl: "Het bestand is groter dan een bulletin mag zijn (100 MB).",
      })
    : null;
}

/** Why the API did not take a file: its own words about the file, else what went wrong. */
export const sendRefusedWords = (error: unknown, lang: Lang): string =>
  issueWords(error, "") ?? errorWords(error, lang);

/** How a bulletin came in, and through whom. */
export function arrivedWords(edition: Pick<Edition, "origin" | "uploadedBy">, lang: Lang): string {
  if (edition.origin === "fetch") return say(lang, { en: "Fetched from the source", nl: "Opgehaald van de bron" });
  if (edition.uploadedBy === null) return say(lang, { en: "Uploaded", nl: "Geüpload" });
  const who = edition.uploadedBy.name;
  return say(lang, {
    en: `Uploaded by ${who ?? "somebody whose account is gone"}`,
    nl: `Geüpload door ${who ?? "iemand wiens account weg is"}`,
  });
}

/**
 * The size of a bulletin's file: "640 bytes", "412 kB", "2.8 MB", "48 MB" ("2,8 MB" in Dutch).
 * In thousands, as a disk is sold.
 */
export function fileSizeWords(bytes: number, lang: Lang): string {
  if (bytes < 1000) return counted(Math.max(0, Math.round(bytes)), "byte", "bytes");
  if (bytes < 999_500) return `${Math.round(bytes / 1e3)} kB`;
  const mb = (bytes / 1e6).toFixed(bytes < 9.95e6 ? 1 : 0);
  return `${lang === "nl" ? mb.replace(".", ",") : mb} MB`;
}

export interface AiringWords extends LevelWords {
  said: string;
}

/**
 * One airing of the day. One that is behind us is told from when its bulletins came in: a fresh
 * one was in, or the feed's way out was taken.
 */
export function airingWords(airing: Airing, lang: Lang): AiringWords {
  const told = (tone: LevelWords["tone"], word: Said, said: Said): AiringWords => ({
    tone,
    word: say(lang, word),
    said: say(lang, said),
  });
  const noneWasIn = { en: "No fresh bulletin was in", nl: "Er was geen actueel bulletin" };
  if (airing.state === "ready") {
    return told(
      "ok",
      { en: "Ready", nl: "Klaar" },
      { en: "A fresh bulletin is in.", nl: "Er is een actueel bulletin." },
    );
  }
  if (airing.state === "waiting") {
    return told("neutral", { en: "Waiting", nl: "Wacht" }, { en: "None is in yet.", nl: "Er is er nog geen." });
  }
  if (airing.state === "late") {
    return told(
      "warning",
      { en: "Late", nl: "Te laat" },
      { en: "None is in, and it had to be by now.", nl: "Er is er geen, en het moest er nu al zijn." },
    );
  }
  if (airing.state === "fresh" || airing.plays === "bulletin") {
    return told(
      "ok",
      { en: "Aired", nl: "Uitgezonden" },
      { en: "A fresh bulletin was in.", nl: "Er was een actueel bulletin." },
    );
  }
  if (airing.plays === "stale_bulletin") {
    return told(
      "warning",
      { en: "Aired old", nl: "Oud uitgezonden" },
      {
        en: `${noneWasIn.en}: the last one played, however old.`,
        nl: `${noneWasIn.nl}: het laatste speelde, hoe oud ook.`,
      },
    );
  }
  return airing.plays === "item"
    ? told(
        "warning",
        { en: "Fallback", nl: "Vervanging" },
        { en: `${noneWasIn.en}: the fallback item played.`, nl: `${noneWasIn.nl}: het vervangende item speelde.` },
      )
    : told(
        "warning",
        { en: "Skipped", nl: "Overgeslagen" },
        { en: `${noneWasIn.en}: the moment was skipped.`, nl: `${noneWasIn.nl}: het moment werd overgeslagen.` },
      );
}

/** Is this airing behind us? */
export const hasAired = (airing: Airing): boolean => airing.state === "fresh" || airing.state === "fallback";

/** The day's airings in a figure and a few words: "24", "10 aired, 14 to come, 2 without a fresh bulletin". */
export function dayWords(airings: readonly Airing[], lang: Lang): { count: string; note: string } {
  if (airings.length === 0) {
    return { count: "0", note: say(lang, { en: "does not air today", nl: "vandaag niet uitgezonden" }) };
  }
  const aired = airings.filter(hasAired).length;
  const without = airings.filter((airing) => airing.state === "fallback").length;
  const toCome = airings.length - aired;
  const parts = [
    say(lang, { en: `${aired} aired`, nl: `${aired} uitgezonden` }),
    say(lang, { en: `${toCome} to come`, nl: `nog ${toCome}` }),
  ];
  if (without > 0) {
    parts.push(say(lang, { en: `${without} without a fresh bulletin`, nl: `${without} zonder actueel bulletin` }));
  }
  return { count: String(airings.length), note: parts.join(", ") };
}

/**
 * When the bulletin of an airing came in, if it is one the page has read (the newest and the
 * last few); null for one it has not, for an airing that played no bulletin, and for one that
 * still waits for a fresh bulletin: what would play if none came is not its bulletin.
 */
export function bulletinOf(
  airing: Airing,
  known: readonly Edition[],
  timeZone: string,
  now: Date,
  lang: Lang,
): string | null {
  if (airing.state === "waiting" || airing.state === "late") return null;
  if (airing.plays !== "bulletin" && airing.plays !== "stale_bulletin") return null;
  const edition = known.find((one) => one.id === airing.editionId);
  return edition === undefined ? null : momentWords(edition.receivedAt, timeZone, now, lang);
}
