import { describe, expect, test } from "bun:test";
import {
  boxFinding,
  boxUnknown,
  cloudIsDeaf,
  DEFAULT_WATCH_LIMITS,
  feedFindings,
  settleFor,
  type WatchedBox,
  type WatchedFeed,
} from "./checks.ts";

const NOW = Date.UTC(2026, 11, 9, 3, 0, 0);
const MINUTE = 60_000;

const box = (over: Partial<WatchedBox> = {}): WatchedBox => ({
  id: "box_1",
  name: "Rack",
  role: "on_air",
  enrolledAt: NOW - 30 * 24 * 60 * MINUTE,
  revokedAt: null,
  lastSeenAt: NOW - 20_000,
  ...over,
});

describe("is the box heard from", () => {
  test("a box that asked a moment ago is in order", () => {
    expect(boxFinding(box(), NOW)).toEqual({
      subject: { kind: "box", id: "box_1", name: "Rack" },
      code: "box_silent",
      level: "ok",
    });
  });

  test("exactly at the limit it is still in order, a millisecond later it is silent", () => {
    const limit = DEFAULT_WATCH_LIMITS.boxSilentAfterMs;
    expect(boxFinding(box({ lastSeenAt: NOW - limit }), NOW)?.level).toBe("ok");
    expect(boxFinding(box({ lastSeenAt: NOW - limit - 1 }), NOW)?.level).toBe("error");
  });

  test("silence of the box on air is an error, since the moment it was last heard", () => {
    const lastSeenAt = NOW - 5 * MINUTE;
    expect(boxFinding(box({ lastSeenAt }), NOW)).toEqual({
      subject: { kind: "box", id: "box_1", name: "Rack" },
      code: "box_silent",
      level: "error",
      since: lastSeenAt,
      detail: { code: "box_silent", role: "on_air", lastSeenAt },
    });
  });

  test("silence of a standby box is a warning", () => {
    expect(boxFinding(box({ role: "standby", lastSeenAt: NOW - 5 * MINUTE }), NOW)?.level).toBe("warning");
  });

  test("a box that enrolled and never asked for anything counts from when it enrolled", () => {
    const fresh = box({ enrolledAt: NOW - 60_000, lastSeenAt: null });
    expect(boxFinding(fresh, NOW)?.level).toBe("ok");
    const quiet = boxFinding(box({ enrolledAt: NOW - 10 * MINUTE, lastSeenAt: null }), NOW);
    expect(quiet).toMatchObject({
      level: "error",
      since: NOW - 10 * MINUTE,
      detail: { lastSeenAt: null },
    });
  });

  test("a box that enrolled again starts counting anew, whatever it was last seen as before", () => {
    const again = box({ enrolledAt: NOW - 30_000, lastSeenAt: NOW - 60 * MINUTE });
    expect(boxFinding(again, NOW)?.level).toBe("ok");
  });

  test("a box that is only a code, and one whose access was taken away, are not watched", () => {
    expect(boxFinding(box({ enrolledAt: null, lastSeenAt: null }), NOW)).toBeNull();
    expect(boxFinding(box({ revokedAt: NOW - 1, lastSeenAt: NOW - 60 * MINUTE }), NOW)).toBeNull();
  });

  test("a clock that runs ahead of this one is no silence", () => {
    expect(boxFinding(box({ lastSeenAt: NOW + 5_000 }), NOW)?.level).toBe("ok");
  });

  test("only a silent box settles before its alert is over", () => {
    const settle = settleFor(DEFAULT_WATCH_LIMITS);
    expect(settle("box_silent")).toBe(DEFAULT_WATCH_LIMITS.boxSettleMs);
    expect(settle("bulletin_late")).toBe(0);
    expect(settle("source_failing")).toBe(0);
  });
});

describe("is it the cloud that cannot hear", () => {
  const limit = DEFAULT_WATCH_LIMITS.boxSilentAfterMs;

  test("every box silent at once is the cloud's trouble, from three boxes on", () => {
    expect(cloudIsDeaf({ boxes: 3, lastHeardAt: NOW - limit - 1 }, NOW)).toBe(true);
    expect(cloudIsDeaf({ boxes: 40, lastHeardAt: null }, NOW)).toBe(true);
  });

  test("one box heard from in time is enough to know the cloud hears", () => {
    expect(cloudIsDeaf({ boxes: 3, lastHeardAt: NOW - limit }, NOW)).toBe(false);
    expect(cloudIsDeaf({ boxes: 40, lastHeardAt: NOW - 1_000 }, NOW)).toBe(false);
  });

  test("with a box or two in all there is no telling, so each is judged on its own", () => {
    expect(cloudIsDeaf({ boxes: 2, lastHeardAt: NOW - 10 * limit }, NOW)).toBe(false);
    expect(cloudIsDeaf({ boxes: 1, lastHeardAt: null }, NOW)).toBe(false);
    expect(cloudIsDeaf({ boxes: 0, lastHeardAt: null }, NOW)).toBe(false);
  });

  test("while the cloud is deaf nothing is said about a watched box, and an unwatched one stays unwatched", () => {
    expect(boxUnknown(box({ lastSeenAt: NOW - 60 * MINUTE }))).toEqual({
      subject: { kind: "box", id: "box_1", name: "Rack" },
      code: "box_silent",
      level: "unknown",
    });
    expect(boxUnknown(box({ enrolledAt: null, lastSeenAt: null }))).toBeNull();
    expect(boxUnknown(box({ revokedAt: NOW - 1 }))).toBeNull();
  });
});

const feed = (over: Partial<WatchedFeed> = {}): WatchedFeed => ({
  id: "fed_1",
  name: "Belga news",
  next: { airsAt: NOW + 60 * MINUTE, deadline: NOW + 55 * MINUTE, state: "ready", plays: "bulletin" },
  fetched: true,
  failing: null,
  ...over,
});

const levels = (watched: WatchedFeed): Record<string, string> =>
  Object.fromEntries(feedFindings(watched).map((finding) => [finding.code, finding.level]));

describe("does the feed have its bulletin", () => {
  test("a feed with a good bulletin in and a source that answers is in order", () => {
    expect(levels(feed())).toEqual({ bulletin_late: "ok", source_failing: "ok" });
  });

  test("past the deadline without a good bulletin it is late, since the deadline", () => {
    const next = {
      airsAt: NOW + 2 * MINUTE,
      deadline: NOW - 3 * MINUTE,
      state: "late",
      plays: "stale_bulletin",
    } as const;
    const [late] = feedFindings(feed({ next }));
    expect(late).toEqual({
      subject: { kind: "feed", id: "fed_1", name: "Belga news" },
      code: "bulletin_late",
      level: "warning",
      since: NOW - 3 * MINUTE,
      detail: { code: "bulletin_late", airsAt: NOW + 2 * MINUTE, deadline: NOW - 3 * MINUTE, plays: "stale_bulletin" },
    });
  });

  test("while the next deadline is still ahead nothing is said either way", () => {
    const next = {
      airsAt: NOW + 50 * MINUTE,
      deadline: NOW + 45 * MINUTE,
      state: "waiting",
      plays: "nothing",
    } as const;
    expect(levels(feed({ next }))).toEqual({ bulletin_late: "unknown", source_failing: "ok" });
  });

  test("a feed that does not air in the week ahead has nothing to be late for", () => {
    expect(levels(feed({ next: null }))).toEqual({ source_failing: "ok" });
  });

  test("a source that keeps failing is a warning with what it said", () => {
    const failing = { since: NOW - 20 * MINUTE, failures: 4, error: "The server could not be reached." };
    const found = feedFindings(feed({ failing })).find((finding) => finding.code === "source_failing");
    expect(found).toEqual({
      subject: { kind: "feed", id: "fed_1", name: "Belga news" },
      code: "source_failing",
      level: "warning",
      since: NOW - 20 * MINUTE,
      detail: { code: "source_failing", failures: 4, error: "The server could not be reached." },
    });
  });

  test("a feed people send files to has no source to fail", () => {
    expect(levels(feed({ fetched: false }))).toEqual({ bulletin_late: "ok" });
  });

  test("a very long error is cut, so the stored facts stay small", () => {
    const failing = { since: null, failures: 3, error: "x".repeat(2_000) };
    const found = feedFindings(feed({ failing })).find((finding) => finding.code === "source_failing");
    expect(found && "detail" in found && found.detail.code === "source_failing" && found.detail.error?.length).toBe(
      500,
    );
  });
});
