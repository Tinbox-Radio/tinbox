import { describe, expect, test } from "bun:test";
import type { Airing, Edition, Feed } from "../api/bulletins.ts";
import { ApiError } from "../api/client.ts";
import {
  MAX_BULLETIN_BYTES,
  airingWords,
  arrivedWords,
  atWords,
  bulletinOf,
  byWords,
  checkWords,
  chosenFeed,
  dayWords,
  failingWords,
  feedLight,
  feedLine,
  feedsToLookAt,
  fileProblem,
  fileSizeWords,
  isFetched,
  lookedWords,
  ruleLines,
  sendRefusedWords,
  sentWords,
  spanWords,
  standingWords,
} from "./bulletin-words.ts";

const ZONE = "Europe/Brussels";
/** A Monday in December, half past ten at the station. */
const NOW = new Date("2026-12-14T09:30:00.000Z");
/** A moment of that day, by the station's clock. */
const at = (time: string, day = "2026-12-14"): string => new Date(`${day}T${time}:00+01:00`).toISOString();

const edition = (more: Partial<Edition> = {}): Edition => ({
  id: "edn_1",
  receivedAt: at("08:52"),
  origin: "upload",
  fileName: "news-nine.mp3",
  uploadedBy: { userId: "usr_1", name: "Noor" },
  sourceModifiedAt: null,
  durationMs: 178_000,
  bytes: 2_840_000,
  faults: [],
  ...more,
});

const airing = (airsAt: string, state: Airing["state"], more: Partial<Airing> = {}): Airing => ({
  airsAt,
  deadline: new Date(Date.parse(airsAt) - 15 * 60_000).toISOString(),
  state,
  plays: state === "fresh" || state === "ready" ? "bulletin" : "nothing",
  editionId: state === "fresh" || state === "ready" ? "edn_1" : null,
  ...more,
});

const feed = (more: Partial<Feed> = {}): Feed => ({
  feedId: "fed_news",
  name: "News",
  kind: "news",
  sourceKind: "upload",
  freshRule: "any",
  maxAgeMin: null,
  leadMin: 15,
  fallback: "skip",
  fallbackItemId: null,
  edition: edition(),
  check: null,
  next: airing(at("11:00"), "ready"),
  airings: [],
  alerts: [],
  ...more,
});

/** A weather feed Tinbox reads itself, whose next airing has no good bulletin. */
const weather = (state: "waiting" | "late", more: Partial<Feed> = {}): Feed =>
  feed({
    feedId: "fed_weather",
    name: "Weather",
    kind: "weather",
    sourceKind: "http",
    freshRule: "max_age",
    maxAgeMin: 120,
    leadMin: 20,
    fallback: "stale",
    edition: null,
    next: airing(at("11:03"), state, { deadline: at("10:43") }),
    alerts: state === "late" ? [{ kind: "late", airsAt: at("11:03"), deadline: at("10:43"), plays: "nothing" }] : [],
    ...more,
  });

describe("the words of the Bulletins screen", () => {
  test("a feed's light says what someone must act on first", () => {
    expect(feedLight(feed())).toEqual({ tone: "ok", word: "Ready" });
    expect(feedLight(weather("waiting"))).toEqual({ tone: "neutral", word: "Waiting" });
    expect(feedLight(weather("late"))).toEqual({ tone: "warning", word: "Late" });
    expect(feedLight(feed({ next: null }))).toEqual({ tone: "neutral", word: "Not planned" });
    const failing = feed({
      sourceKind: "ftp",
      alerts: [{ kind: "source_failing", since: at("09:40"), failures: 3, error: "The server could not be reached." }],
    });
    // The bulletin there is still plays, and the source needs someone all the same.
    expect(feedLight(failing)).toEqual({ tone: "warning", word: "Source fails" });
    // Late is told before a failing source: it is what the listener hears first.
    expect(feedLight({ ...failing, next: airing(at("11:00"), "late") }).word).toBe("Late");
    expect(feedsToLookAt([feed(), weather("late"), failing, weather("waiting")])).toBe(2);
  });

  test("the feed that opens is the one the address names, else the first that needs someone", () => {
    const feeds = [feed(), weather("late"), feed({ feedId: "fed_traffic", name: "Traffic" })];
    expect(chosenFeed(feeds, "fed_traffic")?.name).toBe("Traffic");
    expect(chosenFeed(feeds, undefined)?.name).toBe("Weather");
    // A feed that was put away since the address was kept: the page opens as if none were named.
    expect(chosenFeed(feeds, "fed_gone")?.name).toBe("Weather");
    expect(chosenFeed([feed(), weather("waiting")], undefined)?.name).toBe("News");
    expect(chosenFeed([], "fed_news")).toBeNull();
  });

  test("a moment is said on the station's clock, with its day unless it is today", () => {
    expect(atWords(at("08:52"), ZONE, NOW)).toBe("at 08:52");
    expect(atWords(at("07:45", "2026-12-13"), ZONE, NOW)).toBe("on 13 Dec at 07:45");
    expect(byWords(at("10:43"), ZONE, NOW)).toBe("by 10:43");
    expect(byWords(at("23:45", "2026-12-15"), ZONE, NOW)).toBe("by 23:45 on 15 Dec");
    // Today is the station's, not UTC's: a quarter past midnight in Brussels is still yesterday in UTC.
    expect(atWords("2026-12-13T23:15:00.000Z", ZONE, NOW)).toBe("at 00:15");
    expect(feedLine(feed(), ZONE, NOW)).toBe("News · next 11:00");
    expect(feedLine(feed({ next: airing(at("00:03", "2026-12-16"), "ready") }), ZONE, NOW)).toBe(
      "News · next 16 Dec 00:03",
    );
    expect(feedLine(weather("late", { next: null }), ZONE, NOW)).toBe("Weather · not planned");
  });

  test("a rule's minutes are said as people say them", () => {
    expect(spanWords(0)).toBe("0 min");
    expect(spanWords(45)).toBe("45 min");
    expect(spanWords(60)).toBe("1 h");
    expect(spanWords(90)).toBe("1 h 30 min");
    expect(spanWords(720)).toBe("12 h");
    expect(spanWords(1440)).toBe("1 day");
    expect(spanWords(3600)).toBe("2 days 12 h");
    expect(spanWords(10_080)).toBe("7 days");
  });

  test("what a feed goes by reads as its programming has it", () => {
    expect(ruleLines(feed())).toEqual([
      { label: "Comes from", said: "People send it in" },
      { label: "Counts as fresh", said: "Whatever came in last" },
      { label: "Has to be in", said: "15 min before it airs" },
      { label: "Without a fresh one", said: "The slot is skipped" },
    ]);
    expect(ruleLines(weather("waiting")).map((line) => line.said)).toEqual([
      "Tinbox reads it from a web address",
      "What came in at most 2 h before it airs",
      "20 min before it airs",
      "The last bulletin plays, however old",
    ]);
    const regional = feed({ sourceKind: "ftp", freshRule: "same_day", leadMin: 0, fallback: "item" });
    expect(ruleLines(regional).map((line) => line.said)).toEqual([
      "Tinbox reads it from an FTP server",
      "What came in on the day it airs",
      "By the time it airs",
      "An item of the library plays instead",
    ]);
    expect(isFetched(feed())).toBe(false);
    expect(isFetched(regional)).toBe(true);
  });

  test("the next airing says whether it has its bulletin, by when one must be in and what plays otherwise", () => {
    expect(standingWords(feed(), ZONE, NOW)).toEqual({
      tone: "ok",
      title: "The next airing has its bulletin: the one that came in at 08:52",
      said: "",
    });
    // The bulletin for it is not the newest the page knows: it says no more than it knows.
    expect(standingWords(feed({ next: airing(at("11:00"), "ready", { editionId: "edn_0" }) }), ZONE, NOW).title).toBe(
      "The next airing has its bulletin: a fresh one is in",
    );
    expect(standingWords(weather("waiting"), ZONE, NOW)).toEqual({
      tone: "neutral",
      title: "The next airing waits for its bulletin, which has to be in by 10:43",
      said: "No bulletin has come in yet. Unless one arrives, the slot is skipped.",
    });
    expect(standingWords(weather("late"), ZONE, NOW)).toEqual({
      tone: "warning",
      title: "The next airing has no fresh bulletin, and one had to be in by 10:43",
      said: "No bulletin has come in. Unless one arrives, the slot is skipped.",
    });
    expect(standingWords(feed({ next: null }), ZONE, NOW)).toMatchObject({
      tone: "neutral",
      title: "No clock plays this feed in the coming week",
    });
  });

  test("a bulletin that is in and is not fresh says why", () => {
    const old = edition({ receivedAt: at("07:45", "2026-12-13"), origin: "fetch", uploadedBy: null });
    const stale = weather("late", {
      edition: old,
      next: airing(at("11:03"), "late", { deadline: at("10:43"), plays: "stale_bulletin", editionId: old.id }),
    });
    expect(standingWords(stale, ZONE, NOW).said).toBe(
      "The newest bulletin came in on 13 Dec at 07:45, too long before this airing: a bulletin stays fresh for 2 h. " +
        "Unless one arrives, the slot plays the last bulletin there is, however old.",
    );
    const regional = feed({
      freshRule: "same_day",
      fallback: "item",
      fallbackItemId: "itm_1",
      edition: old,
      next: airing(at("12:00"), "waiting", { plays: "item", editionId: old.id }),
    });
    expect(standingWords(regional, ZONE, NOW)).toEqual({
      tone: "neutral",
      title: "The next airing waits for its bulletin, which has to be in by 11:45",
      said:
        "The newest bulletin came in on 13 Dec at 07:45, which is not the day of this airing. Unless one arrives, " +
        "the slot plays the feed's fallback item.",
    });
  });

  test("a source that keeps failing says how often, since when and why", () => {
    expect(
      failingWords(
        { kind: "source_failing", since: at("09:40"), failures: 3, error: "The server could not be reached." },
        ZONE,
        NOW,
      ),
    ).toEqual({
      title: "Tinbox cannot read this feed's source",
      said: "The last 3 looks failed, the first at 09:40. The server could not be reached.",
    });
    expect(failingWords({ kind: "source_failing", since: null, failures: 4, error: null }, ZONE, NOW).said).toBe(
      "The last 4 looks failed.",
    );
  });

  test("the last look at a source says what it found and when the next one is", () => {
    expect(checkWords(null, ZONE, NOW)).toEqual({
      last: "The source has not been read yet.",
      trouble: null,
      next: null,
    });
    const looked = {
      at: at("10:25"),
      outcome: "new" as const,
      error: null,
      failuresInRow: 0,
      failingSince: null,
      nextAt: at("10:35"),
    };
    expect(checkWords(looked, ZONE, NOW)).toEqual({
      last: "Last read at 10:25: a new bulletin came in.",
      trouble: null,
      next: "It is read again at 10:35.",
    });
    expect(checkWords({ ...looked, outcome: "unchanged", nextAt: at("10:30") }, ZONE, NOW)).toEqual({
      last: "Last read at 10:25: it still had the bulletin there is.",
      trouble: null,
      // Its turn has come: the feed loop takes it up when it gets there.
      next: "It is due to be read again.",
    });
    expect(
      checkWords(
        { ...looked, outcome: "failed", error: "The server took too long to answer.", failuresInRow: 1 },
        ZONE,
        NOW,
      ),
    ).toMatchObject({
      last: "Last read at 10:25: it could not be read.",
      trouble: "The server took too long to answer.",
    });
    expect(
      checkWords(
        { ...looked, outcome: "refused", error: "There is nothing to hear in the file.", nextAt: null },
        ZONE,
        NOW,
      ),
    ).toEqual({
      last: "Last read at 10:25: what it gave is no bulletin.",
      trouble: "There is nothing to hear in the file.",
      next: null,
    });
    // An error left over from an earlier look is not this look's.
    expect(checkWords({ ...looked, error: "The server could not be reached." }, ZONE, NOW).trouble).toBeNull();
  });

  test("reading a source now and sending a file in say what came of it", () => {
    expect(lookedWords({ outcome: "new", error: null, edition: edition() })).toEqual({
      tone: "ok",
      said: "A new bulletin came in.",
    });
    expect(lookedWords({ outcome: "unchanged", error: null, edition: edition() })).toEqual({
      tone: "neutral",
      said: "Nothing new: the source still has the bulletin there is.",
    });
    expect(lookedWords({ outcome: "failed", error: "There is no file at this address.", edition: null })).toEqual({
      tone: "error",
      said: "The source could not be read. There is no file at this address.",
    });
    expect(
      lookedWords({ outcome: "refused", error: "The file holds no audio that Tinbox can play.", edition: null }),
    ).toEqual({
      tone: "error",
      said: "What the source gave is no bulletin. The file holds no audio that Tinbox can play.",
    });
    expect(lookedWords({ outcome: "failed", error: null, edition: null }).said).toBe("The source could not be read.");
    expect(sentWords({ added: true, edition: edition() })).toEqual({
      tone: "ok",
      said: "It is in, and the feed's newest bulletin from now on.",
    });
    expect(sentWords({ added: false, edition: edition() })).toEqual({
      tone: "neutral",
      said: "The feed has this very file already, so nothing changed.",
    });
  });

  test("a file is looked at before it is sent, and the API's own words are told when it refuses one", () => {
    expect(fileProblem(null)).toBe("Choose the audio file to send in.");
    expect(fileProblem({ size: 0 })).toBe("This file is empty.");
    expect(fileProblem({ size: 2_840_000 })).toBeNull();
    expect(fileProblem({ size: MAX_BULLETIN_BYTES })).toBeNull();
    expect(fileProblem({ size: MAX_BULLETIN_BYTES + 1 })).toBe("The file is larger than a bulletin can be (100 MB).");

    const noAudio = new ApiError(422, "not_a_bulletin", "The file holds no audio that Tinbox can play.");
    expect(sendRefusedWords(noAudio)).toBe("The file holds no audio that Tinbox can play.");
    const tooLarge = new ApiError(400, "invalid_request", "The request is not valid.", [
      { path: "", message: "The file is larger than a bulletin can be (100 MB)." },
    ]);
    expect(sendRefusedWords(tooLarge)).toBe("The file is larger than a bulletin can be (100 MB).");
    expect(sendRefusedWords(new ApiError(403, "forbidden", "Your role does not allow this."))).toBe(
      "Your role does not allow this.",
    );
    // Never the text of an error that was not written for people.
    expect(sendRefusedWords(new TypeError("Failed to fetch"))).toBe(
      "Something went wrong on this page. Reload it and try again.",
    );
  });

  test("a bulletin says how it came in and how large it is", () => {
    expect(arrivedWords(edition())).toBe("Sent in by Noor");
    expect(arrivedWords(edition({ uploadedBy: { userId: "usr_9", name: null } }))).toBe(
      "Sent in by somebody whose account is gone",
    );
    expect(arrivedWords(edition({ uploadedBy: null }))).toBe("Sent in");
    expect(arrivedWords(edition({ origin: "fetch", uploadedBy: null }))).toBe("Read from the source");
    expect(fileSizeWords(1)).toBe("1 byte");
    expect(fileSizeWords(640)).toBe("640 bytes");
    expect(fileSizeWords(412_300)).toBe("412 kB");
    expect(fileSizeWords(999_600)).toBe("1.0 MB");
    expect(fileSizeWords(2_840_000)).toBe("2.8 MB");
    expect(fileSizeWords(48_200_000)).toBe("48 MB");
  });

  test("an airing of the day says how it stands or how it went", () => {
    expect(airingWords(airing(at("11:00"), "ready"))).toEqual({
      tone: "ok",
      word: "Ready",
      said: "A fresh bulletin is in.",
    });
    expect(airingWords(airing(at("12:00"), "waiting"))).toMatchObject({ tone: "neutral", word: "Waiting" });
    expect(airingWords(airing(at("11:00"), "late"))).toMatchObject({ tone: "warning", word: "Late" });
    expect(airingWords(airing(at("09:00"), "fresh"))).toEqual({
      tone: "ok",
      word: "Aired",
      said: "A fresh bulletin was in.",
    });
    expect(airingWords(airing(at("08:00"), "fallback"))).toEqual({
      tone: "warning",
      word: "Skipped",
      said: "No fresh bulletin was in: the slot was skipped.",
    });
    expect(airingWords(airing(at("08:00"), "fallback", { plays: "item" }))).toMatchObject({ word: "Fallback" });
    expect(airingWords(airing(at("08:00"), "fallback", { plays: "stale_bulletin", editionId: "edn_0" }))).toMatchObject(
      { tone: "warning", word: "Aired old" },
    );
  });

  test("a day's airings are counted, and an airing names the bulletin the page knows", () => {
    expect(dayWords([])).toEqual({ count: "0", note: "does not air today" });
    const day = [
      airing(at("07:00"), "fallback"),
      airing(at("08:00"), "fallback", { plays: "stale_bulletin", editionId: "edn_0" }),
      airing(at("09:00"), "fresh"),
      airing(at("10:00"), "fresh"),
      airing(at("11:00"), "ready"),
      airing(at("12:00"), "ready"),
    ];
    expect(dayWords(day)).toEqual({ count: "6", note: "4 aired, 2 to come, 2 without a fresh bulletin" });
    expect(dayWords(day.slice(2))).toEqual({ count: "4", note: "2 aired, 2 to come" });

    const known = [edition(), edition({ id: "edn_0", receivedAt: at("18:10", "2026-12-13") })];
    expect(day.map((one) => bulletinOf(one, known, ZONE, NOW))).toEqual([
      // Nothing played.
      null,
      "13 Dec 18:10",
      "08:52",
      "08:52",
      "08:52",
      "08:52",
    ]);
    // An airing that waits for a fresh bulletin names none, whatever would play if none came.
    const old: Partial<Airing> = { plays: "stale_bulletin", editionId: "edn_0" };
    expect(bulletinOf(airing(at("13:00"), "waiting", old), known, ZONE, NOW)).toBeNull();
    expect(bulletinOf(airing(at("11:00"), "late", old), known, ZONE, NOW)).toBeNull();
    // A bulletin from before what the page has read is not guessed at.
    expect(bulletinOf(airing(at("06:00"), "fresh", { editionId: "edn_x" }), known, ZONE, NOW)).toBeNull();
  });
});
