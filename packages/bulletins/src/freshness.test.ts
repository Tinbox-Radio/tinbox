import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  airingStatus,
  airingStatuses,
  bulletinOffsets,
  feedAlerts,
  freshFrom,
  SOURCE_FAILING_AFTER,
  type Edition,
  type FeedRules,
} from "./freshness.ts";

const BRUSSELS = "Europe/Brussels";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (iso: string): number => Date.parse(iso);

/** Monday 11 January 2027; Brussels is one hour ahead of UTC. */
const EIGHT = at("2027-01-11T07:00:00Z");

const hourly: FeedRules = { fresh: { rule: "max_age", minutes: 70 }, leadMs: 5 * MINUTE, fallback: "skip" };
const daily: FeedRules = { fresh: { rule: "same_day" }, leadMs: 60 * MINUTE, fallback: "stale" };
const whatever: FeedRules = { fresh: { rule: "any" }, leadMs: 15 * MINUTE, fallback: "item" };

const edition = (id: string, receivedAt: number): Edition => ({ id, receivedAt });

describe("how fresh a bulletin must be", () => {
  test("a maximum age counts back from the airing", () => {
    expect(freshFrom(hourly.fresh, EIGHT, BRUSSELS)).toBe(EIGHT - 70 * MINUTE);
  });

  test("the same day starts at the station's midnight, not at midnight UTC", () => {
    expect(freshFrom(daily.fresh, EIGHT, BRUSSELS)).toBe(at("2027-01-10T23:00:00Z"));
    // Half past midnight in Brussels is still yesterday in UTC.
    expect(freshFrom(daily.fresh, at("2027-01-10T23:30:00Z"), BRUSSELS)).toBe(at("2027-01-10T23:00:00Z"));
    expect(freshFrom(daily.fresh, EIGHT, "UTC")).toBe(at("2027-01-11T00:00:00Z"));
  });

  test("the day the clocks go forward has 23 hours and still starts at its own midnight", () => {
    // 28 March 2027, 15:00 in Brussels (UTC+2 by then); midnight was still UTC+1.
    expect(freshFrom(daily.fresh, at("2027-03-28T13:00:00Z"), BRUSSELS)).toBe(at("2027-03-27T23:00:00Z"));
  });

  test("a feed without a rule takes anything", () => {
    expect(freshFrom(whatever.fresh, EIGHT, BRUSSELS)).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe("how an airing stands", () => {
  test("ahead, with a bulletin that will still be good: ready", () => {
    const now = EIGHT - 30 * MINUTE;
    const status = airingStatus(hourly, [edition("a", EIGHT - 55 * MINUTE)], EIGHT, now, BRUSSELS);
    expect(status).toEqual({
      airsAt: EIGHT,
      deadline: EIGHT - 5 * MINUTE,
      state: "ready",
      editionId: "a",
      plays: "bulletin",
    });
  });

  test("ahead, with only a bulletin that will be too old by then: waiting, then late at the deadline", () => {
    const old = [edition("a", EIGHT - 71 * MINUTE)];
    const before = airingStatus(hourly, old, EIGHT, EIGHT - 6 * MINUTE, BRUSSELS);
    expect(before).toMatchObject({ state: "waiting", editionId: "a", plays: "nothing" });
    const atDeadline = airingStatus(hourly, old, EIGHT, EIGHT - 5 * MINUTE, BRUSSELS);
    expect(atDeadline).toMatchObject({ state: "late", plays: "nothing" });
  });

  test("a bulletin that arrives exactly as old as allowed is still good", () => {
    const status = airingStatus(hourly, [edition("a", EIGHT - 70 * MINUTE)], EIGHT, EIGHT - MINUTE, BRUSSELS);
    expect(status.state).toBe("ready");
  });

  test("behind: what counts is what was in when it aired, not what came after", () => {
    const editions = [edition("old", EIGHT - 3 * HOUR), edition("after", EIGHT + 2 * MINUTE)];
    const status = airingStatus(hourly, editions, EIGHT, EIGHT + 10 * MINUTE, BRUSSELS);
    expect(status).toMatchObject({ state: "fallback", editionId: "old", plays: "nothing" });

    const inTime = [...editions, edition("just", EIGHT - MINUTE)];
    expect(airingStatus(hourly, inTime, EIGHT, EIGHT + 10 * MINUTE, BRUSSELS)).toMatchObject({
      state: "fresh",
      editionId: "just",
      plays: "bulletin",
    });
  });

  test("a bulletin that arrives at the very second of the airing was in", () => {
    const status = airingStatus(hourly, [edition("a", EIGHT)], EIGHT, EIGHT, BRUSSELS);
    expect(status).toMatchObject({ state: "fresh", editionId: "a" });
  });

  test("yesterday's weather is not today's, and plays only because the feed says so", () => {
    const yesterday = [edition("y", at("2027-01-10T16:00:00Z"))];
    const now = at("2027-01-11T06:30:00Z");
    expect(airingStatus(daily, yesterday, EIGHT, now, BRUSSELS)).toMatchObject({
      state: "late",
      deadline: EIGHT - HOUR,
      editionId: "y",
      plays: "stale_bulletin",
    });
    expect(airingStatus({ ...daily, fallback: "skip" }, yesterday, EIGHT, now, BRUSSELS).plays).toBe("nothing");
    // Recorded just after midnight: today's.
    const today = [...yesterday, edition("t", at("2027-01-10T23:05:00Z"))];
    expect(airingStatus(daily, today, EIGHT, now, BRUSSELS)).toMatchObject({ state: "ready", editionId: "t" });
  });

  test("with nothing at all, an old bulletin cannot play: the item does, or nothing", () => {
    const now = EIGHT - MINUTE;
    expect(airingStatus(daily, [], EIGHT, now, BRUSSELS)).toMatchObject({
      state: "late",
      editionId: null,
      plays: "nothing",
    });
    expect(airingStatus(whatever, [], EIGHT, now, BRUSSELS)).toMatchObject({ state: "late", plays: "item" });
    expect(airingStatus(whatever, [], EIGHT, EIGHT - HOUR, BRUSSELS)).toMatchObject({
      state: "waiting",
      plays: "item",
    });
  });

  test("a feed without a rule is ready with whatever it has, however old", () => {
    const status = airingStatus(whatever, [edition("a", EIGHT - 400 * 24 * HOUR)], EIGHT, EIGHT - MINUTE, BRUSSELS);
    expect(status).toMatchObject({ state: "ready", plays: "bulletin" });
  });

  test("a day's airings come back in order of time", () => {
    const airings = [EIGHT + 2 * HOUR, EIGHT, EIGHT + HOUR];
    const editions = [edition("a", EIGHT - 10 * MINUTE), edition("b", EIGHT + 50 * MINUTE)];
    const statuses = airingStatuses(hourly, editions, airings, EIGHT + 65 * MINUTE, BRUSSELS);
    expect(statuses.map((s) => [s.airsAt - EIGHT, s.state, s.editionId])).toEqual([
      [0, "fresh", "a"],
      [HOUR, "fresh", "b"],
      // The bulletin of 08:50 is 70 minutes old at 10:00: just good enough.
      [2 * HOUR, "ready", "b"],
    ]);
  });

  test("whatever arrives, an airing is never told off before its deadline and never forgiven after it", () => {
    const rules = fc.record({
      fresh: fc.oneof(
        fc.constant({ rule: "any" } as const),
        fc.constant({ rule: "same_day" } as const),
        fc.integer({ min: 1, max: 3000 }).map((minutes) => ({ rule: "max_age", minutes }) as const),
      ),
      leadMs: fc.integer({ min: 0, max: 24 * 60 }).map((minutes) => minutes * MINUTE),
      fallback: fc.constantFrom("skip", "item", "stale"),
    });
    const editions = fc
      .array(fc.integer({ min: -4 * 24 * 60, max: 24 * 60 }), { maxLength: 12 })
      .map((minutes) => minutes.map((minute, index) => edition(`e${index}`, EIGHT + minute * MINUTE)));
    const now = fc.integer({ min: -3 * 24 * 60, max: 3 * 24 * 60 }).map((minutes) => EIGHT + minutes * MINUTE);

    fc.assert(
      fc.property(rules, editions, now, (rule, list, instant) => {
        const status = airingStatus(rule, list, EIGHT, instant, BRUSSELS);
        const from = freshFrom(rule.fresh, EIGHT, BRUSSELS);
        const seen = list.filter((e) => e.receivedAt <= Math.min(instant, EIGHT));
        const newest = seen.toSorted((a, b) => b.receivedAt - a.receivedAt)[0];
        const good = newest !== undefined && newest.receivedAt >= from;

        // Behind us it is one of two, ahead one of three.
        if (instant >= EIGHT) expect(["fresh", "fallback"]).toContain(status.state);
        else expect(["ready", "waiting", "late"]).toContain(status.state);
        // Good news is never an alarm, and the bulletin plays exactly when it is good.
        expect(status.state === "fresh" || status.state === "ready").toBe(good);
        expect(status.plays === "bulletin").toBe(good);
        // Late only from the deadline on.
        if (status.state === "late") expect(instant).toBeGreaterThanOrEqual(status.deadline);
        if (status.state === "waiting") expect(instant).toBeLessThan(status.deadline);
        // An old bulletin plays only when the feed says so, and only if there is one.
        if (status.plays === "stale_bulletin") {
          expect(rule.fallback).toBe("stale");
          expect(status.editionId).not.toBeNull();
        }
        if (status.plays === "item") expect(rule.fallback).toBe("item");
      }),
    );
  });
});

describe("what someone must be told", () => {
  const late = airingStatus(hourly, [], EIGHT, EIGHT - MINUTE, BRUSSELS);
  const ready = airingStatus(hourly, [edition("a", EIGHT - 10 * MINUTE)], EIGHT, EIGHT - MINUTE, BRUSSELS);
  const failing = {
    failuresInRow: SOURCE_FAILING_AFTER,
    failingSince: EIGHT - HOUR,
    error: "The server refused the password.",
  };

  test("nothing, while a good bulletin is in and the source answers", () => {
    expect(feedAlerts(ready, { failuresInRow: 0, failingSince: null, error: null })).toEqual([]);
    expect(feedAlerts(null, null)).toEqual([]);
  });

  test("a late bulletin, with what its slot will play instead", () => {
    expect(feedAlerts(late, null)).toEqual([
      { kind: "late", airsAt: EIGHT, deadline: EIGHT - 5 * MINUTE, plays: "nothing" },
    ]);
  });

  test("a source that keeps failing, but not one hiccup", () => {
    expect(feedAlerts(ready, { ...failing, failuresInRow: SOURCE_FAILING_AFTER - 1 })).toEqual([]);
    expect(feedAlerts(ready, failing)).toEqual([
      { kind: "source_failing", since: EIGHT - HOUR, failures: 3, error: "The server refused the password." },
    ]);
    expect(feedAlerts(late, failing).map((alert) => alert.kind)).toEqual(["late", "source_failing"]);
  });
});

describe("where a clock plays its bulletins", () => {
  const follow = { kind: "follow" } as const;

  test("a bulletin that follows a fixed start is counted from that start", () => {
    const offsets = bulletinOffsets([
      { kind: "item", start: { kind: "fixed", offsetMs: 0 } },
      { kind: "bulletin", start: follow, feedId: "news", durationMs: 180_000 },
      { kind: "break", start: follow, durationMs: 60_000 },
      { kind: "category", start: follow },
      { kind: "bulletin", start: { kind: "soft", offsetMs: 30 * MINUTE }, feedId: "weather", durationMs: 60_000 },
      { kind: "category", start: follow },
      { kind: "bulletin", start: follow, feedId: "news", durationMs: 180_000 },
    ]);
    expect(offsets).toEqual(
      new Map([
        ["news", [0, 30 * MINUTE]],
        ["weather", [30 * MINUTE]],
      ]),
    );
  });

  test("a bulletin without length does not play, so it has no deadline", () => {
    expect(bulletinOffsets([{ kind: "bulletin", start: follow, feedId: "news", durationMs: 0 }])).toEqual(new Map());
    expect(bulletinOffsets([])).toEqual(new Map());
  });
});
