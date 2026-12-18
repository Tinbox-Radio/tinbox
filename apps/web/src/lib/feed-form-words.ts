import type { Fallback, FeedBody, FeedChange, FeedKind, FeedSettings, FeedSource, FreshRule } from "../api/feeds.ts";
import type { Clock } from "../api/programme.ts";
import { spanKept, spanOf, type TypedTune } from "./break-type-form-words.ts";
import { spanWords } from "./bulletin-words.ts";
import { MAX_NAME, type Asked } from "./clock-form-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { listed, say, type Lang, type Said } from "./language.ts";
import { issueWords, notPlayableWords } from "./words.ts";

/**
 * The words and rules of the form that makes and changes a feed: what a clock plays "the newest
 * of". Its name and length, the tunes around a bulletin, where its bulletins come from, when one
 * is good to air and what plays without one. Nothing here reads or sends anything.
 *
 * A source's password is typed, sent and never comes back: the form starts without one, and an
 * empty field keeps what is stored.
 */

export type SourceKind = FeedSource["kind"];

/** A feed as it is typed: every number and length is text until it is sent. */
export interface TypedFeed {
  name: string;
  kind: FeedKind;
  /** What a bulletin usually takes: "3:00". */
  usual: string;
  opens: TypedTune | null;
  closes: TypedTune | null;
  /** How its bulletins come in. */
  from: SourceKind;
  /** A web address, for `http`. */
  address: string;
  /** The server's name, its port and the file on it, for `ftp`. */
  server: string;
  port: string;
  file: string;
  /** The name to sign in with. Empty: none for a web address, "anonymous" for an FTP server. */
  account: string;
  /** Ask the FTP server for encryption. */
  secure: boolean;
  /** A password typed now. Empty keeps the one that is stored, if any. */
  password: string;
  /** Forget the password that is stored. */
  forget: boolean;
  /** How often the source is read, in minutes. */
  every: string;
  fresh: FreshRule;
  /** How old a bulletin may be, in minutes, for `max_age`. */
  maxAge: string;
  /** How long before it airs a fresh bulletin must be in, in minutes. */
  lead: string;
  without: Fallback;
  /** The item that plays instead, for `item`. */
  instead: TypedTune | null;
}

/** Choices, each said in every language. */
const choices = <T extends string>(lang: Lang, list: readonly { id: T; name: Said }[]): { id: T; name: string }[] =>
  list.map((one) => ({ id: one.id, name: say(lang, one.name) }));

export const kindChoices = (lang: Lang): { id: FeedKind; name: string }[] =>
  choices(lang, [
    { id: "news", name: { en: "News", nl: "Nieuws" } },
    { id: "weather", name: { en: "Weather", nl: "Weer" } },
    { id: "other", name: { en: "Other", nl: "Ander" } },
  ]);

export const sourceChoices = (lang: Lang): { id: SourceKind; name: string }[] =>
  choices(lang, [
    { id: "upload", name: { en: "Somebody uploads it here", nl: "Iemand uploadt het hier" } },
    { id: "http", name: { en: "Tinbox fetches it from a web address", nl: "Tinbox haalt het op van een webadres" } },
    { id: "ftp", name: { en: "Tinbox fetches it from an FTP server", nl: "Tinbox haalt het op van een FTP-server" } },
  ]);

export const freshChoices = (lang: Lang): { id: FreshRule; name: string }[] =>
  choices(lang, [
    { id: "any", name: { en: "Whatever came in last", nl: "Wat het laatst binnenkwam" } },
    {
      id: "max_age",
      name: { en: "What came in not too long before it airs", nl: "Wat niet te lang voor de uitzending binnenkwam" },
    },
    {
      id: "same_day",
      name: { en: "What came in on the day it airs", nl: "Wat binnenkwam op de dag van de uitzending" },
    },
  ]);

export const withoutChoices = (lang: Lang): { id: Fallback; name: string }[] =>
  choices(lang, [
    {
      id: "skip",
      name: { en: "Nothing plays: the moment is skipped", nl: "Er speelt niets: het moment wordt overgeslagen" },
    },
    {
      id: "stale",
      name: { en: "The last bulletin plays, however old", nl: "Het laatste bulletin speelt, hoe oud ook" },
    },
    {
      id: "item",
      name: { en: "An item of the library plays instead", nl: "Er speelt een item uit de bibliotheek in de plaats" },
    },
  ]);

const ANONYMOUS = "anonymous";
const FTP_PORT = 21;

/** The form for a new feed: people send its bulletins in, and whatever came in last plays. */
export const blankFeed = (): TypedFeed => ({
  name: "",
  kind: "news",
  usual: "",
  opens: null,
  closes: null,
  from: "upload",
  address: "",
  server: "",
  port: String(FTP_PORT),
  file: "",
  account: "",
  secure: false,
  password: "",
  forget: false,
  every: "5",
  fresh: "any",
  maxAge: "",
  lead: "15",
  without: "skip",
  instead: null,
});

/** The items a feed names, as far as the library has told them: its tunes and what plays instead. */
export interface FeedTunes {
  opens: TypedTune | null;
  closes: TypedTune | null;
  instead: TypedTune | null;
}

/** The form as it opens on a feed. It never holds the feed's password. */
export function typedFeedOf(feed: FeedSettings, tunes: FeedTunes): TypedFeed {
  const { source } = feed;
  return {
    ...blankFeed(),
    name: feed.name,
    kind: feed.kind,
    usual: lengthWords(feed.expectedMs),
    opens: tunes.opens,
    closes: tunes.closes,
    from: source.kind,
    ...(source.kind === "http" ? { address: source.url, account: source.username ?? "" } : {}),
    ...(source.kind === "ftp"
      ? {
          server: source.host,
          port: String(source.port),
          file: source.path,
          account: source.username === ANONYMOUS ? "" : source.username,
          secure: source.secure,
        }
      : {}),
    every: String(feed.checkEveryMin),
    fresh: feed.freshRule,
    maxAge: feed.maxAgeMin === null ? "" : String(feed.maxAgeMin),
    lead: String(feed.leadMin),
    without: feed.fallback,
    instead: tunes.instead,
  };
}

/** A whole number as it is typed, within its limits; null for anything else. */
function wholeOf(text: string, least: number, most: number): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  const count = Number(trimmed);
  return count >= least && count <= most ? count : null;
}

const parsed = (text: string): URL | null => (URL.canParse(text) ? new URL(text) : null);

/** An address as the API keeps it: `https://x.test` and `https://x.test/` are the same one. */
const kept = (address: string): string => parsed(address.trim())?.href ?? address.trim();

/** A server's name as the API takes one. */
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** Nothing that ends a line: a name, a path and a password go to a server as they are. */
// oxlint-disable-next-line no-control-regex
const PLAIN = /^[^\u0000-\u001f\u007f]*$/;

const MAX_ADDRESS = 2000;
const MAX_FILE = 1000;
const MAX_ACCOUNT = 200;
const MAX_PASSWORD = 500;
/** The API's limits, in minutes: a source is read at least once a day, a bulletin is fresh for a week at most. */
const MAX_EVERY = 1440;
const MAX_AGE = 10_080;
const MAX_LEAD = 1440;

/** The source as the form says it; null while it cannot be read. */
export function sourceOf(typed: TypedFeed): FeedSource | null {
  if (typed.from === "upload") return { kind: "upload" };
  const account = typed.account.trim();
  if (typed.from === "http") {
    const url = parsed(typed.address.trim());
    if (url === null) return null;
    return { kind: "http", url: url.href, username: account === "" ? null : account };
  }
  const port = wholeOf(typed.port, 1, 65_535);
  if (port === null) return null;
  return {
    kind: "ftp",
    host: typed.server.trim().toLowerCase(),
    port,
    path: typed.file.trim(),
    username: account === "" ? ANONYMOUS : account,
    secure: typed.secure,
  };
}

/** Does this source sign in with a password? FTP always does; a web address only with a name. */
export const takesPassword = (source: FeedSource | null): boolean =>
  source !== null && (source.kind === "ftp" || (source.kind === "http" && source.username !== null));

/**
 * Is this still the place the stored password was given for? The same server and name, whatever
 * the file. The API never sends a password on to another place: it forgets it there.
 */
function samePlace(before: FeedSource, after: FeedSource): boolean {
  if (before.kind === "ftp" && after.kind === "ftp") {
    return before.host === after.host && before.port === after.port && before.username === after.username;
  }
  if (before.kind === "http" && after.kind === "http") {
    const [was, is] = [parsed(before.url), parsed(after.url)];
    return was !== null && is !== null && was.origin === is.origin && before.username === after.username;
  }
  return false;
}

/** How the password a feed has stored stands with the source as the form has it. */
export type PasswordStanding = "none" | "kept" | "dropped";

export function passwordStanding(was: FeedSettings | undefined, typed: TypedFeed): PasswordStanding {
  if (was === undefined || !was.hasPassword) return "none";
  const source = sourceOf(typed);
  return source !== null && takesPassword(source) && samePlace(was.source, source) ? "kept" : "dropped";
}

/** Said under the password. */
export function passwordHint(was: FeedSettings | undefined, typed: TypedFeed, lang: Lang): string {
  const standing = passwordStanding(was, typed);
  if (standing === "kept") {
    return say(lang, {
      en: "A password is kept. Leave this empty to keep it. Tinbox never shows it.",
      nl: "Er is een wachtwoord bewaard. Laat dit leeg om het te houden. Tinbox toont het nooit.",
    });
  }
  if (standing === "dropped") {
    return say(lang, {
      en: "The password that is kept was given for another server or name and is not sent to this one. Type the one for this, or leave it empty for none.",
      nl: "Het bewaarde wachtwoord hoort bij een andere server of naam en wordt niet naar deze gestuurd. Typ het wachtwoord voor deze, of laat het leeg voor geen.",
    });
  }
  return typed.from === "ftp" && typed.account.trim() === ""
    ? say(lang, {
        en: "Leave it empty when the server asks for none. Tinbox keeps it sealed and never shows it again.",
        nl: "Laat het leeg als de server er geen vraagt. Tinbox bewaart het verzegeld en toont het nooit meer.",
      })
    : say(lang, {
        en: "Tinbox keeps it sealed and never shows it again.",
        nl: "Tinbox bewaart het verzegeld en toont het nooit meer.",
      });
}

export interface FeedProblems {
  name?: string;
  usual?: string;
  address?: string;
  server?: string;
  port?: string;
  file?: string;
  account?: string;
  password?: string;
  every?: string;
  maxAge?: string;
  lead?: string;
  instead?: string;
}

function addressProblem(typed: TypedFeed, lang: Lang): string | undefined {
  const text = typed.address.trim();
  if (text === "") {
    return say(lang, {
      en: "Give the address the bulletin is fetched from.",
      nl: "Geef het adres waar het bulletin opgehaald wordt.",
    });
  }
  if (text.length > MAX_ADDRESS) {
    return say(lang, {
      en: `An address is ${MAX_ADDRESS} characters at most.`,
      nl: `Een adres is ten hoogste ${MAX_ADDRESS} tekens lang.`,
    });
  }
  const url = parsed(text);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
    return say(lang, {
      en: "An address starts with http:// or https://.",
      nl: "Een adres begint met http:// of https://.",
    });
  }
  if (url.username !== "" || url.password !== "") {
    return say(lang, {
      en: "Leave the name and password out of the address: they have fields of their own.",
      nl: "Laat de naam en het wachtwoord uit het adres: ze hebben elk een eigen veld.",
    });
  }
  return typed.account.trim() !== "" && url.protocol !== "https:"
    ? say(lang, {
        en: "A name and password are only sent to an https:// address.",
        nl: "Een naam en wachtwoord gaan alleen naar een https://-adres.",
      })
    : undefined;
}

const NO_BREAKS: Said = { en: "No line breaks, please.", nl: "Zonder regeleinden, graag." };

function accountProblem(typed: TypedFeed, lang: Lang): string | undefined {
  if (typed.account.trim().length > MAX_ACCOUNT) {
    return say(lang, {
      en: `A name is ${MAX_ACCOUNT} characters at most.`,
      nl: `Een naam is ten hoogste ${MAX_ACCOUNT} tekens lang.`,
    });
  }
  return PLAIN.test(typed.account) ? undefined : say(lang, NO_BREAKS);
}

function passwordProblem(typed: TypedFeed, lang: Lang): string | undefined {
  if (typed.password.length > MAX_PASSWORD) {
    return say(lang, {
      en: `A password is ${MAX_PASSWORD} characters at most.`,
      nl: `Een wachtwoord is ten hoogste ${MAX_PASSWORD} tekens lang.`,
    });
  }
  return PLAIN.test(typed.password) ? undefined : say(lang, NO_BREAKS);
}

function fileProblem(typed: TypedFeed, lang: Lang): string | undefined {
  const file = typed.file.trim();
  if (file === "") {
    return say(lang, {
      en: "Give the file on the server, such as news/latest.mp3.",
      nl: "Geef het bestand op de server, zoals nieuws/laatste.mp3.",
    });
  }
  if (file.length > MAX_FILE) {
    return say(lang, {
      en: `A file's path is ${MAX_FILE} characters at most.`,
      nl: `Het pad van een bestand is ten hoogste ${MAX_FILE} tekens lang.`,
    });
  }
  return PLAIN.test(file) ? undefined : say(lang, NO_BREAKS);
}

const FIELDS = [
  "name",
  "usual",
  "address",
  "server",
  "port",
  "file",
  "account",
  "password",
  "every",
  "maxAge",
  "lead",
  "instead",
] as const satisfies readonly (keyof FeedProblems)[];

/** Leaves out what is not wrong. */
function said(problems: Readonly<Record<keyof FeedProblems, string | undefined>>): FeedProblems {
  const wrong: FeedProblems = {};
  for (const field of FIELDS) {
    const problem = problems[field];
    if (problem !== undefined) wrong[field] = problem;
  }
  return wrong;
}

/**
 * What keeps a feed from being saved, as far as it shows without asking. Only the fields of the
 * source that is chosen count. A name another feed has is the API's to refuse.
 */
export function feedProblems(typed: TypedFeed, lang: Lang = "en"): FeedProblems {
  const name = typed.name.trim();
  const fetched = typed.from !== "upload";
  const signsIn = typed.from === "ftp" || (typed.from === "http" && typed.account.trim() !== "");
  return said({
    name:
      name === ""
        ? say(lang, { en: "Give the feed a name.", nl: "Geef de rubriek een naam." })
        : name.length > MAX_NAME
          ? say(lang, {
              en: `A name has at most ${MAX_NAME} signs.`,
              nl: `Een naam heeft ten hoogste ${MAX_NAME} tekens.`,
            })
          : undefined,
    usual:
      spanOf(typed.usual) === null
        ? say(lang, {
            en: "Give a length as minutes and seconds, such as 3:00, or minutes alone. At most an hour.",
            nl: "Geef een lengte in minuten en seconden, zoals 3:00, of alleen minuten. Ten hoogste een uur.",
          })
        : undefined,
    address: typed.from === "http" ? addressProblem(typed, lang) : undefined,
    server:
      typed.from === "ftp" && !HOST.test(typed.server.trim().toLowerCase())
        ? say(lang, {
            en: "Give the server's name, such as ftp.example.com, without ftp:// and without a path.",
            nl: "Geef de naam van de server, zoals ftp.example.com, zonder ftp:// en zonder pad.",
          })
        : undefined,
    port:
      typed.from === "ftp" && wholeOf(typed.port, 1, 65_535) === null
        ? say(lang, {
            en: "Give a port from 1 to 65535. FTP servers listen on 21 unless told otherwise.",
            nl: "Geef een poort van 1 tot 65535. FTP-servers luisteren op 21, tenzij anders vermeld.",
          })
        : undefined,
    file: typed.from === "ftp" ? fileProblem(typed, lang) : undefined,
    account: fetched ? accountProblem(typed, lang) : undefined,
    password: signsIn ? passwordProblem(typed, lang) : undefined,
    every:
      fetched && wholeOf(typed.every, 1, MAX_EVERY) === null
        ? say(lang, {
            en: `Give a whole number of minutes from 1 to ${MAX_EVERY}.`,
            nl: `Geef een geheel aantal minuten van 1 tot ${MAX_EVERY}.`,
          })
        : undefined,
    maxAge:
      typed.fresh === "max_age" && wholeOf(typed.maxAge, 1, MAX_AGE) === null
        ? say(lang, {
            en: `Give a whole number of minutes from 1 to ${MAX_AGE}, which is a week.`,
            nl: `Geef een geheel aantal minuten van 1 tot ${MAX_AGE}, dat is een week.`,
          })
        : undefined,
    lead:
      wholeOf(typed.lead, 0, MAX_LEAD) === null
        ? say(lang, {
            en: `Give a whole number of minutes from 0 to ${MAX_LEAD}. 0 is by the time it airs.`,
            nl: `Geef een geheel aantal minuten van 0 tot ${MAX_LEAD}. 0 is tegen de uitzending.`,
          })
        : undefined,
    instead:
      typed.without === "item" && typed.instead === null
        ? say(lang, { en: "Choose the item that plays instead.", nl: "Kies het item dat in de plaats speelt." })
        : undefined,
  });
}

export const hasFeedProblems = (problems: FeedProblems): boolean => Object.keys(problems).length > 0;

/** The API's own words about a field it refused; nothing for what it said nothing of. */
export function feedRefusedWords(error: unknown): FeedProblems {
  const at = (path: string): string | undefined => issueWords(error, path) ?? undefined;
  return said({
    name: undefined,
    usual: at("expectedMs"),
    address: at("source.url"),
    server: at("source.host"),
    port: at("source.port"),
    file: at("source.path"),
    account: at("source.username"),
    password: at("password"),
    every: at("checkEveryMin"),
    maxAge: at("maxAgeMin"),
    lead: at("leadMin"),
    instead: at("fallbackItemId"),
  });
}

/** Under a field of minutes: what they come to. */
export function minutesHint(text: string, most: number, rest: string, lang: Lang): string {
  const minutes = wholeOf(text, 0, most);
  return minutes === null || minutes < 60 ? rest : `${spanWords(minutes, lang)}. ${rest}`;
}

/** Said under a tune or stand-in that cannot go on air as it is. */
export function feedTuneNote(tune: TypedTune | null, what: "tune" | "instead", lang: Lang): string | null {
  if (tune === null || tune.problem === null) return null;
  const why = notPlayableWords(tune.problem, lang).said;
  return what === "tune"
    ? say(lang, {
        en: `It will not play as it is: ${why}. A bulletin then plays without it.`,
        nl: `Het speelt niet zoals het is: ${why}. Een bulletin speelt dan zonder.`,
      })
    : say(lang, {
        en: `It will not play as it is: ${why}. Nothing plays then: the moment is skipped.`,
        nl: `Het speelt niet zoals het is: ${why}. Er speelt dan niets: het moment wordt overgeslagen.`,
      });
}

/**
 * Said under the length of a feed whose bulletins take no time: nothing forbids it, but an hour
 * has no place for it.
 */
export const lengthNote = (typed: TypedFeed, lang: Lang): string | null =>
  spanOf(typed.usual) === 0
    ? say(lang, {
        en: "A bulletin that takes no time holds no place in an hour: the clocks leave this feed out until it has a length.",
        nl: "Een bulletin dat geen tijd duurt, krijgt geen plaats in een uur: de klokken laten deze rubriek weg tot ze een lengte heeft.",
      })
    : null;

/** What the form says, read: null while something of it is missing or cannot be read. */
function readOf(typed: TypedFeed, was?: FeedSettings): Omit<FeedBody, "password"> | null {
  if (hasFeedProblems(feedProblems(typed))) return null;
  const expectedMs = spanKept(typed.usual, was?.expectedMs);
  const source = sourceOf(typed);
  const leadMin = wholeOf(typed.lead, 0, MAX_LEAD);
  if (expectedMs === null || source === null || leadMin === null) return null;
  return {
    name: typed.name.trim(),
    kind: typed.kind,
    expectedMs,
    introItemId: typed.opens?.itemId ?? null,
    outroItemId: typed.closes?.itemId ?? null,
    source,
    // A feed that people send in to keeps its pace for the day it is read from a source.
    checkEveryMin: (source.kind === "upload" ? null : wholeOf(typed.every, 1, MAX_EVERY)) ?? was?.checkEveryMin ?? 5,
    freshRule: typed.fresh,
    maxAgeMin: typed.fresh === "max_age" ? wholeOf(typed.maxAge, 1, MAX_AGE) : null,
    leadMin,
    fallback: typed.without,
    fallbackItemId: typed.without === "item" ? (typed.instead?.itemId ?? null) : null,
  };
}

/** A new feed as it is sent; null while the form cannot be sent. A password only when one was typed for a source that takes one. */
export function newFeedOf(typed: TypedFeed): FeedBody | null {
  const read = readOf(typed);
  if (read === null) return null;
  return typed.password !== "" && takesPassword(read.source) ? { ...read, password: typed.password } : read;
}

/** Is this the source the feed has? An address reads as the API keeps it. */
const sameSource = (was: FeedSource, is: FeedSource): boolean => {
  if (was.kind === "http" && is.kind === "http") return kept(was.url) === kept(is.url) && was.username === is.username;
  return JSON.stringify(was) === JSON.stringify(is);
};

/**
 * What a change sends: only what differs from the feed. A password goes only when one was typed
 * (or null, to forget the one that is kept). Null when nothing differs, and while the form
 * cannot be read.
 */
export function feedChange(was: FeedSettings, typed: TypedFeed): FeedChange | null {
  const read = readOf(typed, was);
  if (read === null) return null;
  const standing = passwordStanding(was, typed);
  const change: FeedChange = {
    ...(read.name !== was.name ? { name: read.name } : {}),
    ...(read.kind !== was.kind ? { kind: read.kind } : {}),
    ...(read.expectedMs !== was.expectedMs ? { expectedMs: read.expectedMs } : {}),
    ...(read.introItemId !== was.introItemId ? { introItemId: read.introItemId } : {}),
    ...(read.outroItemId !== was.outroItemId ? { outroItemId: read.outroItemId } : {}),
    ...(sameSource(was.source, read.source) ? {} : { source: read.source }),
    ...(typed.password !== "" && takesPassword(read.source)
      ? { password: typed.password }
      : typed.forget && standing === "kept"
        ? { password: null }
        : {}),
    ...(read.checkEveryMin !== was.checkEveryMin ? { checkEveryMin: read.checkEveryMin } : {}),
    ...(read.freshRule !== was.freshRule ? { freshRule: read.freshRule } : {}),
    ...(read.maxAgeMin !== was.maxAgeMin ? { maxAgeMin: read.maxAgeMin } : {}),
    ...(read.leadMin !== was.leadMin ? { leadMin: read.leadMin } : {}),
    ...(read.fallback !== was.fallback ? { fallback: read.fallback } : {}),
    ...(read.fallbackItemId !== was.fallbackItemId ? { fallbackItemId: read.fallbackItemId } : {}),
  };
  return Object.keys(change).length === 0 ? null : change;
}

/** Does a change have Tinbox start over with the source: read it now, and forget how the last looks went? */
export const startsOver = (change: FeedChange | null): boolean =>
  change !== null && (change.source !== undefined || change.password !== undefined);

/** The button that saves: what it says, and what it says while it is being done. */
export const feedSaveWords = (isNew: boolean, saving: boolean, lang: Lang): string =>
  isNew
    ? saving
      ? say(lang, { en: "Making the feed…", nl: "Rubriek maken…" })
      : say(lang, { en: "Make the feed", nl: "Maak de rubriek" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

/** What saving a feed does to the hours, said beside the button. */
export const feedSaving = (lang: Lang): string =>
  say(lang, {
    en: "A bulletin's place in the hours to come takes the feed's length as it is saved, and those hours are laid out again. Hours that have started stay as they are.",
    nl: "De plaats van een bulletin in de komende uren krijgt de lengte van de rubriek zoals ze bewaard wordt, en die uren worden opnieuw geschikt. Uren die al begonnen zijn, blijven zoals ze zijn.",
  });

/** The clocks that have a place for the feed, by name. A clock that is archived is left out. */
export const clocksWith = (
  clocks: readonly Pick<Clock, "name" | "archived" | "elements">[],
  feedId: string,
): string[] =>
  clocks
    .filter(
      (clock) =>
        !clock.archived && clock.elements.some((element) => element.kind === "bulletin" && element.feedId === feedId),
    )
    .map((clock) => clock.name);

/**
 * What is asked before a feed is archived or brought back. `clocks` names the clocks that have
 * the feed, once the programme has told them.
 */
export function awayFeedWords(
  feed: { name: string; archived: boolean; fetched: boolean; standsIn: boolean },
  clocks: readonly string[] | undefined,
  lang: Lang,
): Asked {
  if (feed.archived) {
    return {
      question: say(lang, { en: `Bring "${feed.name}" back?`, nl: `"${feed.name}" terugzetten?` }),
      said: feed.fetched
        ? say(lang, {
            en: "Tinbox fetches its source again, and its bulletins go to the box again.",
            nl: "Tinbox haalt de bron weer op, en de bulletins gaan weer naar de box.",
          })
        : say(lang, {
            en: "Bulletins can be uploaded for it again, and they go to the box again.",
            nl: "Er kunnen weer bulletins voor geüpload worden, en ze gaan weer naar de box.",
          }),
      yes: say(lang, { en: "Bring it back", nl: "Terugzetten" }),
      doing: say(lang, { en: "Bringing it back…", nl: "Terugzetten…" }),
    };
  }
  const gone = feed.fetched
    ? say(lang, {
        en: "Tinbox stops fetching its source, and its bulletins no longer go to the box.",
        nl: "Tinbox haalt de bron niet meer op, en de bulletins gaan niet meer naar de box.",
      })
    : say(lang, {
        en: "Its bulletins no longer go to the box, and none can be uploaded.",
        nl: "De bulletins gaan niet meer naar de box, en er kan er geen meer geüpload worden.",
      });
  const plays = feed.standsIn
    ? say(lang, { en: "plays the item that stands in for a bulletin", nl: "speelt het vervangende item" })
    : say(lang, { en: "plays nothing", nl: "speelt niets" });
  const names =
    clocks === undefined
      ? ""
      : listed(
          lang,
          clocks.map((name) => `"${name}"`),
        );
  const one = clocks?.length === 1;
  const inClocks =
    clocks === undefined
      ? ""
      : clocks.length === 0
        ? say(lang, { en: " No clock has it.", nl: " Geen klok heeft ze." })
        : say(lang, {
            en: ` ${names} still ${one ? "has" : "have"} it: its place in an hour is planned all the same and ${plays}. Take it out of ${one ? "the clock" : "the clocks"} as well.`,
            nl: ` ${names} ${one ? "heeft" : "hebben"} ze nog: haar plaats in een uur wordt toch gepland en ${plays}. Haal ze ook uit ${one ? "de klok" : "de klokken"}.`,
          });
  return {
    question: say(lang, { en: `Archive "${feed.name}"?`, nl: `"${feed.name}" archiveren?` }),
    said: `${gone}${inClocks}`,
    yes: say(lang, { en: "Archive it", nl: "Archiveren" }),
    doing: say(lang, { en: "Archiving it…", nl: "Archiveren…" }),
  };
}
