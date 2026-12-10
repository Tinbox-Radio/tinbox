import type { Fallback, FeedBody, FeedChange, FeedKind, FeedSettings, FeedSource, FreshRule } from "../api/feeds.ts";
import type { Clock } from "../api/programme.ts";
import { spanKept, spanOf, type TypedTune } from "./break-type-form-words.ts";
import { spanWords } from "./bulletin-words.ts";
import { MAX_NAME, type Asked } from "./clock-form-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { issueWords, listed, NOT_PLAYABLE } from "./words.ts";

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

export const KIND_CHOICES: readonly { id: FeedKind; name: string }[] = [
  { id: "news", name: "News" },
  { id: "weather", name: "Weather" },
  { id: "other", name: "Other" },
];

export const SOURCE_CHOICES: readonly { id: SourceKind; name: string }[] = [
  { id: "upload", name: "People send it in" },
  { id: "http", name: "Tinbox reads it from a web address" },
  { id: "ftp", name: "Tinbox reads it from an FTP server" },
];

export const FRESH_CHOICES: readonly { id: FreshRule; name: string }[] = [
  { id: "any", name: "Whatever came in last" },
  { id: "max_age", name: "What came in not too long before it airs" },
  { id: "same_day", name: "What came in on the day it airs" },
];

export const WITHOUT_CHOICES: readonly { id: Fallback; name: string }[] = [
  { id: "skip", name: "The slot is skipped" },
  { id: "stale", name: "The last bulletin plays, however old" },
  { id: "item", name: "An item of the library plays instead" },
];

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
export function passwordHint(was: FeedSettings | undefined, typed: TypedFeed): string {
  const standing = passwordStanding(was, typed);
  if (standing === "kept") return "A password is kept. Leave this empty to keep it. Tinbox never shows it.";
  if (standing === "dropped") {
    return "The password that is kept was given for another server or name and is not sent to this one. Type the one for this, or leave it empty for none.";
  }
  return typed.from === "ftp" && typed.account.trim() === ""
    ? "Leave it empty when the server asks for none. Tinbox keeps it sealed and never shows it again."
    : "Tinbox keeps it sealed and never shows it again.";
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

function addressProblem(typed: TypedFeed): string | undefined {
  const text = typed.address.trim();
  if (text === "") return "Give the address the bulletin is read from.";
  if (text.length > MAX_ADDRESS) return `An address is ${MAX_ADDRESS} characters at most.`;
  const url = parsed(text);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
    return "An address starts with http:// or https://.";
  }
  if (url.username !== "" || url.password !== "") {
    return "Leave the name and password out of the address: they have fields of their own.";
  }
  return typed.account.trim() !== "" && url.protocol !== "https:"
    ? "A name and password are only sent to an https:// address."
    : undefined;
}

function accountProblem(typed: TypedFeed): string | undefined {
  if (typed.account.trim().length > MAX_ACCOUNT) return `A name is ${MAX_ACCOUNT} characters at most.`;
  return PLAIN.test(typed.account) ? undefined : "A name holds no line breaks.";
}

function passwordProblem(typed: TypedFeed): string | undefined {
  if (typed.password.length > MAX_PASSWORD) return `A password is ${MAX_PASSWORD} characters at most.`;
  return PLAIN.test(typed.password) ? undefined : "A password holds no line breaks.";
}

function fileProblem(typed: TypedFeed): string | undefined {
  const file = typed.file.trim();
  if (file === "") return "Give the file on the server, such as news/latest.mp3.";
  if (file.length > MAX_FILE) return `A file's path is ${MAX_FILE} characters at most.`;
  return PLAIN.test(file) ? undefined : "A path holds no line breaks.";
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
export function feedProblems(typed: TypedFeed): FeedProblems {
  const name = typed.name.trim();
  const fetched = typed.from !== "upload";
  const signsIn = typed.from === "ftp" || (typed.from === "http" && typed.account.trim() !== "");
  return said({
    name:
      name === ""
        ? "Give the feed a name."
        : name.length > MAX_NAME
          ? `A name has at most ${MAX_NAME} signs.`
          : undefined,
    usual:
      spanOf(typed.usual) === null
        ? "Give a length as minutes and seconds, such as 3:00, or minutes alone. At most an hour."
        : undefined,
    address: typed.from === "http" ? addressProblem(typed) : undefined,
    server:
      typed.from === "ftp" && !HOST.test(typed.server.trim().toLowerCase())
        ? "Give the server's name, such as ftp.example.com, without ftp:// and without a path."
        : undefined,
    port:
      typed.from === "ftp" && wholeOf(typed.port, 1, 65_535) === null
        ? "Give a port from 1 to 65535. FTP servers listen on 21 unless told otherwise."
        : undefined,
    file: typed.from === "ftp" ? fileProblem(typed) : undefined,
    account: fetched ? accountProblem(typed) : undefined,
    password: signsIn ? passwordProblem(typed) : undefined,
    every:
      fetched && wholeOf(typed.every, 1, MAX_EVERY) === null
        ? `Give a whole number of minutes from 1 to ${MAX_EVERY}.`
        : undefined,
    maxAge:
      typed.fresh === "max_age" && wholeOf(typed.maxAge, 1, MAX_AGE) === null
        ? `Give a whole number of minutes from 1 to ${MAX_AGE}, which is a week.`
        : undefined,
    lead:
      wholeOf(typed.lead, 0, MAX_LEAD) === null
        ? `Give a whole number of minutes from 0 to ${MAX_LEAD}. 0 is by the time it airs.`
        : undefined,
    instead: typed.without === "item" && typed.instead === null ? "Choose the item that plays instead." : undefined,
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
export function minutesHint(text: string, most: number, rest: string): string {
  const minutes = wholeOf(text, 0, most);
  return minutes === null || minutes < 60 ? rest : `${spanWords(minutes)}. ${rest}`;
}

/** Said under a tune or stand-in that cannot go on air as it is. */
export const feedTuneNote = (tune: TypedTune | null, what: "tune" | "instead"): string | null =>
  tune === null || tune.problem === null
    ? null
    : what === "tune"
      ? `It will not play as it is: ${NOT_PLAYABLE[tune.problem].said}. A bulletin then plays without it.`
      : `It will not play as it is: ${NOT_PLAYABLE[tune.problem].said}. The slot is then skipped.`;

/**
 * Said under the length of a feed whose bulletins take no time: nothing forbids it, but an hour
 * has no place for it.
 */
export const lengthNote = (typed: TypedFeed): string | null =>
  spanOf(typed.usual) === 0
    ? "A bulletin that takes no time holds no place in an hour: the clocks leave this feed out until it has a length."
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
export const feedSaveWords = (isNew: boolean, saving: boolean): string =>
  isNew ? (saving ? "Making the feed…" : "Make the feed") : saving ? "Saving…" : "Save";

/** What saving a feed does to the hours, said beside the button. */
export const FEED_SAVING =
  "A bulletin's place in the hours to come takes the feed's length as it is saved, and those hours are laid out again. Hours that have started stay as they are.";

/** The clocks that have a place for the feed, by name. A clock that is put away is left out. */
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
 * What is asked before a feed is put away or brought back. `clocks` names the clocks that have
 * the feed, once the programme has told them.
 */
export function awayFeedWords(
  feed: { name: string; archived: boolean; fetched: boolean; standsIn: boolean },
  clocks: readonly string[] | undefined,
): Asked {
  if (feed.archived) {
    return {
      question: `Bring "${feed.name}" back?`,
      said: feed.fetched
        ? "Tinbox reads its source again, and its bulletins go to the box again."
        : "Bulletins can be sent in for it again, and they go to the box again.",
      yes: "Bring it back",
      doing: "Bringing it back…",
    };
  }
  const gone = feed.fetched
    ? "Tinbox stops reading its source, and its bulletins no longer go to the box."
    : "Its bulletins no longer go to the box, and none can be sent in.";
  const plays = feed.standsIn ? "plays the item that stands in for a bulletin" : "plays nothing";
  const inClocks =
    clocks === undefined
      ? ""
      : clocks.length === 0
        ? " No clock has it."
        : ` ${listed(clocks.map((name) => `"${name}"`))} still ${clocks.length === 1 ? "has" : "have"} it: its place in an hour is planned all the same and ${plays}. Take it out of ${clocks.length === 1 ? "the clock" : "the clocks"} as well.`;
  return {
    question: `Put "${feed.name}" away?`,
    said: `${gone}${inClocks}`,
    yes: "Put it away",
    doing: "Putting it away…",
  };
}
