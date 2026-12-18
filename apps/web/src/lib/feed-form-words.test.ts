import { describe, expect, test } from "bun:test";
import { ApiError } from "../api/client.ts";
import type { FeedSettings, FeedSource } from "../api/feeds.ts";
import type { TypedTune } from "./break-type-form-words.ts";
import {
  awayFeedWords,
  blankFeed,
  feedChange,
  feedProblems,
  feedRefusedWords,
  feedSaveWords,
  feedTuneNote,
  hasFeedProblems,
  lengthNote,
  minutesHint,
  newFeedOf,
  passwordHint,
  passwordStanding,
  sourceOf,
  startsOver,
  takesPassword,
  typedFeedOf,
  type FeedTunes,
  type TypedFeed,
} from "./feed-form-words.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const NO_TUNES: FeedTunes = { opens: null, closes: null, instead: null };

const tune = (more: Partial<TypedTune> = {}): TypedTune => ({
  itemId: "itm_news_open",
  title: "News open",
  artists: [],
  kind: "jingle",
  lengthMs: 6 * SECOND,
  problem: null,
  ...more,
});

/** A news feed that people send in to. */
const feed = (more: Partial<FeedSettings> = {}): FeedSettings => ({
  id: "fed_news",
  name: "News",
  kind: "news",
  expectedMs: 3 * MINUTE,
  introItemId: null,
  outroItemId: null,
  source: { kind: "upload" },
  hasPassword: false,
  checkEveryMin: 5,
  freshRule: "any",
  maxAgeMin: null,
  leadMin: 15,
  fallback: "skip",
  fallbackItemId: null,
  archived: false,
  ...more,
});

const SERVER: Extract<FeedSource, { kind: "ftp" }> = {
  kind: "ftp",
  host: "ftp.agency.test",
  port: 21,
  path: "radio/news.mp3",
  username: "dune",
  secure: false,
};

/** The news as an agency's server has it, with a password kept. */
const fromServer = (more: Partial<FeedSettings> = {}): FeedSettings =>
  feed({
    source: SERVER,
    hasPassword: true,
    freshRule: "max_age",
    maxAgeMin: 90,
    ...more,
  });

const typed = (of: FeedSettings = feed(), more: Partial<TypedFeed> = {}): TypedFeed => ({
  ...typedFeedOf(of, NO_TUNES),
  ...more,
});

/** What is wrong with a web address, alone or with a name to sign in with. */
const addressSaid = (address: string, account = ""): string | undefined =>
  feedProblems(typed(feed(), { from: "http", address, account })).address;

/** What is wrong with the agency's feed once something else is typed. */
const serverSaid = (more: Partial<TypedFeed>) => feedProblems(typed(fromServer(), more));

describe("a feed as a form", () => {
  test("a new one is sent in by people, plays whatever came in last and skips its slot without one", () => {
    expect(blankFeed()).toMatchObject({
      name: "",
      kind: "news",
      usual: "",
      from: "upload",
      port: "21",
      every: "5",
      fresh: "any",
      lead: "15",
      without: "skip",
      password: "",
    });
  });

  test("opens on a feed as it stands, and never with a password", () => {
    const opened = typedFeedOf(
      fromServer({ introItemId: "itm_news_open", fallback: "item", fallbackItemId: "itm_filler" }),
      { opens: tune(), closes: null, instead: tune({ itemId: "itm_filler", title: "Station promo" }) },
    );
    expect(opened).toEqual({
      name: "News",
      kind: "news",
      usual: "3:00",
      opens: tune(),
      closes: null,
      from: "ftp",
      address: "",
      server: "ftp.agency.test",
      port: "21",
      file: "radio/news.mp3",
      account: "dune",
      secure: false,
      password: "",
      forget: false,
      every: "5",
      fresh: "max_age",
      maxAge: "90",
      lead: "15",
      without: "item",
      instead: tune({ itemId: "itm_filler", title: "Station promo" }),
    });
  });

  test("an FTP server that takes anybody shows no name, and reads as it was", () => {
    const anybody = fromServer({
      source: {
        kind: "ftp",
        host: "ftp.agency.test",
        port: 2121,
        path: "news.mp3",
        username: "anonymous",
        secure: true,
      },
      hasPassword: false,
    });
    const opened = typed(anybody);
    expect(opened).toMatchObject({ account: "", port: "2121", secure: true });
    expect(sourceOf(opened)).toEqual(anybody.source);
    expect(feedChange(anybody, opened)).toBeNull();
  });

  test("a web address opens with its name, if it has one", () => {
    const shared = feed({ source: { kind: "http", url: "https://files.agency.test/news.mp3", username: null } });
    expect(typed(shared)).toMatchObject({ from: "http", address: "https://files.agency.test/news.mp3", account: "" });
    const behind = feed({ source: { kind: "http", url: "https://files.agency.test/news.mp3", username: "dune" } });
    expect(typed(behind)).toMatchObject({ account: "dune" });
  });
});

describe("what shows to be wrong before anything is sent", () => {
  test("a feed needs a name and a length", () => {
    expect(feedProblems(blankFeed())).toEqual({
      name: "Give the feed a name.",
      usual: "Give a length as minutes and seconds, such as 3:00, or minutes alone. At most an hour.",
    });
    expect(feedProblems(typed(feed(), { name: "n".repeat(121) })).name).toBe("A name has at most 120 signs.");
    expect(hasFeedProblems(feedProblems(typed()))).toBe(false);
  });

  test("a web address is one, without a name and password in it", () => {
    const at = addressSaid;
    expect(at("")).toBe("Give the address the bulletin is fetched from.");
    expect(at("files.agency.test/news.mp3")).toBe("An address starts with http:// or https://.");
    expect(at("ftp://files.agency.test/news.mp3")).toBe("An address starts with http:// or https://.");
    expect(at("https://dune:secret@files.agency.test/news.mp3")).toBe(
      "Leave the name and password out of the address: they have fields of their own.",
    );
    expect(at("https://files.agency.test/news.mp3")).toBeUndefined();
    expect(at("http://files.agency.test/news.mp3")).toBeUndefined();
    // A name and password never travel in the clear.
    expect(at("http://files.agency.test/news.mp3", "dune")).toBe(
      "A name and password are only sent to an https:// address.",
    );
    expect(at("https://files.agency.test/news.mp3", "dune")).toBeUndefined();
  });

  test("an FTP server is a name, a port and a file", () => {
    const wrong = feedProblems(typed(feed(), { from: "ftp", server: "ftp://agency.test/news", port: "0", file: " " }));
    expect(wrong).toEqual({
      server: "Give the server's name, such as ftp.example.com, without ftp:// and without a path.",
      port: "Give a port from 1 to 65535. FTP servers listen on 21 unless told otherwise.",
      file: "Give the file on the server, such as news/latest.mp3.",
    });
    const right = typed(feed(), { from: "ftp", server: " FTP.Agency.test ", port: "2121", file: "news.mp3" });
    expect(feedProblems(right)).toEqual({});
    expect(sourceOf(right)).toEqual({
      kind: "ftp",
      host: "ftp.agency.test",
      port: 2121,
      path: "news.mp3",
      username: "anonymous",
      secure: false,
    });
  });

  test("only the fields of the source that is chosen count", () => {
    const leftovers = { address: "nonsense", server: "", port: "x", file: "", every: "often" };
    expect(feedProblems(typed(feed(), { from: "upload", ...leftovers }))).toEqual({});
    expect(Object.keys(feedProblems(typed(feed(), { from: "http", ...leftovers })))).toEqual(["address", "every"]);
    expect(Object.keys(feedProblems(typed(feed(), { from: "ftp", ...leftovers })))).toEqual([
      "server",
      "port",
      "file",
      "every",
    ]);
  });

  test("the minutes keep to the API's limits", () => {
    const of = serverSaid;
    expect(of({ every: "0" }).every).toBe("Give a whole number of minutes from 1 to 1440.");
    expect(of({ every: "1441" }).every).toBeDefined();
    expect(of({ every: "1440" }).every).toBeUndefined();
    expect(of({ maxAge: "" }).maxAge).toBe("Give a whole number of minutes from 1 to 10080, which is a week.");
    expect(of({ maxAge: "10081" }).maxAge).toBeDefined();
    // A rule without an age asks for none.
    expect(of({ fresh: "same_day", maxAge: "" }).maxAge).toBeUndefined();
    expect(of({ lead: "-1" }).lead).toBe("Give a whole number of minutes from 0 to 1440. 0 is by the time it airs.");
    expect(of({ lead: "1.5" }).lead).toBeDefined();
    expect(of({ lead: "0" }).lead).toBeUndefined();
  });

  test("an item that plays instead has to be chosen", () => {
    expect(feedProblems(typed(feed(), { without: "item" }))).toEqual({
      instead: "Choose the item that plays instead.",
    });
    expect(feedProblems(typed(feed(), { without: "item", instead: tune() }))).toEqual({});
  });

  test("what the API refuses is said at its field", () => {
    const refused = new ApiError(400, "invalid", "Some of what was sent is not right.", [
      { path: "source.host", message: "Must be the server's name, such as ftp.example.com." },
      { path: "password", message: "Must not hold line breaks or other control characters." },
      { path: "", message: "Names something that does not exist at this station." },
    ]);
    expect(feedRefusedWords(refused)).toEqual({
      server: "Must be the server's name, such as ftp.example.com.",
      password: "Must not hold line breaks or other control characters.",
    });
    expect(feedRefusedWords(new Error("boom"))).toEqual({});
  });
});

describe("what the form says beside its fields", () => {
  test("minutes are said as people say them, from an hour on", () => {
    expect(minutesHint("45", 1440, "In minutes.", "en")).toBe("In minutes.");
    expect(minutesHint("90", 1440, "In minutes.", "en")).toBe("1 h 30 min. In minutes.");
    expect(minutesHint("2880", 10_080, "In minutes.", "en")).toBe("2 days. In minutes.");
    expect(minutesHint("soon", 1440, "In minutes.", "en")).toBe("In minutes.");
  });

  test("a bulletin that takes no time has no place in an hour", () => {
    expect(lengthNote(typed(feed(), { usual: "0:00" }), "en")).toBe(
      "A bulletin that takes no time holds no place in an hour: the clocks leave this feed out until it has a length.",
    );
    expect(lengthNote(typed(), "en")).toBeNull();
    expect(lengthNote(typed(feed(), { usual: "" }), "en")).toBeNull();
  });

  test("a tune that cannot go on air says what follows", () => {
    expect(feedTuneNote(tune(), "tune", "en")).toBeNull();
    expect(feedTuneNote(null, "tune", "en")).toBeNull();
    expect(feedTuneNote(tune({ problem: "no_audio" }), "tune", "en")).toBe(
      "It will not play as it is: no audio is stored for it. A bulletin then plays without it.",
    );
    expect(feedTuneNote(tune({ problem: "archived" }), "instead", "en")).toBe(
      "It will not play as it is: it is archived in the library. Nothing plays then: the moment is skipped.",
    );
  });

  test("the button says what it does", () => {
    expect([feedSaveWords(true, false, "en"), feedSaveWords(true, true, "en")]).toEqual([
      "Make the feed",
      "Making the feed…",
    ]);
    expect([feedSaveWords(false, false, "en"), feedSaveWords(false, true, "en")]).toEqual(["Save", "Saving…"]);
  });
});

describe("a source's password", () => {
  test("is taken by an FTP server, and by a web address only with a name", () => {
    expect(takesPassword({ kind: "upload" })).toBe(false);
    expect(takesPassword({ kind: "http", url: "https://files.agency.test/news.mp3", username: null })).toBe(false);
    expect(takesPassword({ kind: "http", url: "https://files.agency.test/news.mp3", username: "dune" })).toBe(true);
    expect(takesPassword(fromServer().source)).toBe(true);
    expect(takesPassword(null)).toBe(false);
  });

  test("stays while the server and the name stay, whatever the file", () => {
    const was = fromServer();
    expect(passwordStanding(was, typed(was))).toBe("kept");
    expect(passwordStanding(was, typed(was, { file: "radio/news-short.mp3" }))).toBe("kept");
    expect(passwordStanding(was, typed(was, { server: "ftp.other.test" }))).toBe("dropped");
    expect(passwordStanding(was, typed(was, { port: "2121" }))).toBe("dropped");
    expect(passwordStanding(was, typed(was, { account: "polder" }))).toBe("dropped");
    expect(passwordStanding(was, typed(was, { from: "upload" }))).toBe("dropped");
    expect(passwordStanding(fromServer({ hasPassword: false }), typed(was))).toBe("none");
    expect(passwordStanding(undefined, blankFeed())).toBe("none");

    const web = feed({
      source: { kind: "http", url: "https://files.agency.test/news.mp3", username: "dune" },
      hasPassword: true,
    });
    expect(passwordStanding(web, typed(web, { address: "https://files.agency.test/weather.mp3" }))).toBe("kept");
    expect(passwordStanding(web, typed(web, { address: "https://other.agency.test/news.mp3" }))).toBe("dropped");
    expect(passwordStanding(web, typed(web, { account: "" }))).toBe("dropped");
  });

  test("the field says what becomes of the one that is kept", () => {
    const was = fromServer();
    expect(passwordHint(was, typed(was), "en")).toBe(
      "A password is kept. Leave this empty to keep it. Tinbox never shows it.",
    );
    expect(passwordHint(was, typed(was, { server: "ftp.other.test" }), "en")).toBe(
      "The password that is kept was given for another server or name and is not sent to this one. Type the one for this, or leave it empty for none.",
    );
    expect(passwordHint(undefined, typed(feed(), { from: "ftp" }), "en")).toBe(
      "Leave it empty when the server asks for none. Tinbox keeps it sealed and never shows it again.",
    );
    expect(passwordHint(undefined, typed(feed(), { from: "ftp", account: "dune" }), "en")).toBe(
      "Tinbox keeps it sealed and never shows it again.",
    );
  });
});

describe("what is sent", () => {
  test("a new feed goes whole, with a password only where one was typed for a source that takes one", () => {
    const fresh: TypedFeed = {
      ...blankFeed(),
      name: " Weather ",
      kind: "weather",
      usual: "1:30",
      opens: tune(),
      from: "http",
      address: "https://files.agency.test/weather.mp3",
      every: "10",
      fresh: "max_age",
      maxAge: "120",
      lead: "20",
      without: "stale",
      // Typed before the name was taken out again: an open address takes none.
      password: "left over",
    };
    expect(newFeedOf(fresh)).toEqual({
      name: "Weather",
      kind: "weather",
      expectedMs: 90 * SECOND,
      introItemId: "itm_news_open",
      outroItemId: null,
      source: { kind: "http", url: "https://files.agency.test/weather.mp3", username: null },
      checkEveryMin: 10,
      freshRule: "max_age",
      maxAgeMin: 120,
      leadMin: 20,
      fallback: "stale",
      fallbackItemId: null,
    });
    expect(newFeedOf({ ...fresh, account: "dune" })).toMatchObject({
      source: { username: "dune" },
      password: "left over",
    });
    expect(newFeedOf({ ...fresh, name: "" })).toBeNull();
  });

  test("what belongs to a rule that is not chosen is not sent", () => {
    const body = newFeedOf(
      typed(feed(), { fresh: "same_day", maxAge: "90", without: "skip", instead: tune(), every: "nonsense" }),
    );
    expect(body).toMatchObject({ freshRule: "same_day", maxAgeMin: null, fallback: "skip", fallbackItemId: null });
    // People send it in: the pace is nobody's to type, and stays what it was.
    expect(body?.checkEveryMin).toBe(5);
  });

  test("a change sends only what differs, and nothing when nothing does", () => {
    const was = fromServer();
    expect(feedChange(was, typed(was))).toBeNull();
    expect(feedChange(was, typed(was, { name: "News on the hour", lead: "10" }))).toEqual({
      name: "News on the hour",
      leadMin: 10,
    });
    expect(feedChange(was, typed(was, { fresh: "any" }))).toEqual({ freshRule: "any", maxAgeMin: null });
    expect(feedChange(was, typed(was, { without: "item", instead: tune({ itemId: "itm_filler" }) }))).toEqual({
      fallback: "item",
      fallbackItemId: "itm_filler",
    });
    expect(feedChange(was, typed(was, { opens: tune() }))).toEqual({ introItemId: "itm_news_open" });
    expect(feedChange(was, typed(was, { file: "radio/news-short.mp3" }))).toEqual({
      source: { ...SERVER, path: "radio/news-short.mp3" },
    });
    expect(feedChange(was, typed(was, { name: "" }))).toBeNull();
  });

  test("a length that still reads as the page showed it keeps its milliseconds", () => {
    const was = feed({ expectedMs: 3 * MINUTE + 400 });
    expect(typed(was).usual).toBe("3:00");
    expect(feedChange(was, typed(was))).toBeNull();
    expect(feedChange(was, typed(was, { usual: "3:10" }))).toEqual({ expectedMs: 190 * SECOND });
  });

  test("an address that reads the same is the same source", () => {
    const was = feed({ source: { kind: "http", url: "https://files.agency.test/", username: null } });
    expect(feedChange(was, typed(was, { address: " https://files.agency.test " }))).toBeNull();
  });

  test("a password goes only when one was typed, or is forgotten when asked", () => {
    const was = fromServer();
    expect(feedChange(was, typed(was, { password: "new secret" }))).toEqual({ password: "new secret" });
    expect(feedChange(was, typed(was, { forget: true }))).toEqual({ password: null });
    // Typed wins over forgetting; a password for a feed people send in to is not sent.
    expect(feedChange(was, typed(was, { forget: true, password: "new secret" }))).toEqual({ password: "new secret" });
    expect(feedChange(was, typed(was, { from: "upload", password: "left over" }))).toEqual({
      source: { kind: "upload" },
    });
    // Nothing to forget where none is kept, or where the place changed: the API forgets it there.
    const open = fromServer({ hasPassword: false });
    expect(feedChange(open, typed(open, { forget: true }))).toBeNull();
    expect(feedChange(was, typed(was, { forget: true, server: "ftp.other.test" }))).toEqual({
      source: { ...SERVER, host: "ftp.other.test" },
    });
  });

  test("another source or password has Tinbox start over with it", () => {
    const was = fromServer();
    expect(startsOver(feedChange(was, typed(was, { file: "radio/news-short.mp3" })))).toBe(true);
    expect(startsOver(feedChange(was, typed(was, { password: "new secret" })))).toBe(true);
    expect(startsOver(feedChange(was, typed(was, { lead: "10" })))).toBe(false);
    expect(startsOver(null)).toBe(false);
  });
});

describe("what is asked before a feed is archived or brought back", () => {
  const news = { name: "News", archived: false, fetched: true, standsIn: false };

  test("archiving says what stops, and which clocks still have it", () => {
    expect(awayFeedWords(news, ["Daytime", "Night"], "en")).toEqual({
      question: 'Archive "News"?',
      said: 'Tinbox stops fetching its source, and its bulletins no longer go to the box. "Daytime" and "Night" still have it: its place in an hour is planned all the same and plays nothing. Take it out of the clocks as well.',
      yes: "Archive it",
      doing: "Archiving it…",
    });
    expect(awayFeedWords({ ...news, fetched: false, standsIn: true }, ["Daytime"], "en").said).toBe(
      'Its bulletins no longer go to the box, and none can be uploaded. "Daytime" still has it: its place in an hour is planned all the same and plays the item that stands in for a bulletin. Take it out of the clock as well.',
    );
    expect(awayFeedWords(news, [], "en").said).toBe(
      "Tinbox stops fetching its source, and its bulletins no longer go to the box. No clock has it.",
    );
    // Until the clocks are read, nothing is said of them.
    expect(awayFeedWords(news, undefined, "en").said).toBe(
      "Tinbox stops fetching its source, and its bulletins no longer go to the box.",
    );
  });

  test("bringing back says what starts again", () => {
    expect(awayFeedWords({ ...news, archived: true }, undefined, "en")).toEqual({
      question: 'Bring "News" back?',
      said: "Tinbox fetches its source again, and its bulletins go to the box again.",
      yes: "Bring it back",
      doing: "Bringing it back…",
    });
    expect(awayFeedWords({ ...news, archived: true, fetched: false }, undefined, "en").said).toBe(
      "Bulletins can be uploaded for it again, and they go to the box again.",
    );
  });
});
