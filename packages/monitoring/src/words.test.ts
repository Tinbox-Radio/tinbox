import { describe as group, expect, test } from "bun:test";
import { noticeText, recipientsOf, whoToTell } from "./notice.ts";
import { clockTime, describe } from "./words.ts";

const ZONE = "Europe/Brussels";
// 9 December 2026, 03:12 in Brussels.
const NOW = Date.UTC(2026, 11, 9, 2, 12, 0);
const MINUTE = 60_000;

const lateWith = (plays: string) => ({
  code: "bulletin_late",
  subjectName: "Belga news",
  severity: "warning" as const,
  detail: { code: "bulletin_late", airsAt: NOW + 48 * MINUTE, deadline: NOW + 43 * MINUTE, plays },
});

const failingWith = (error: string | null) => ({
  code: "source_failing",
  subjectName: "Weather",
  severity: "warning" as const,
  detail: { code: "source_failing", failures: 5, error },
});

group("a moment on the station's clock", () => {
  test("the same day is a time, another day a time and its date", () => {
    expect(clockTime(NOW, NOW, ZONE)).toBe("03:12");
    expect(clockTime(NOW - 4 * 60 * MINUTE, NOW, ZONE)).toBe("23:12 on 2026-12-08");
    expect(clockTime(NOW, NOW, "UTC")).toBe("02:12");
  });
});

group("an alert in words", () => {
  test("a silent box on air says when it was last heard and that the station may well be on air", () => {
    const words = describe(
      {
        code: "box_silent",
        subjectName: "Rack",
        severity: "error",
        detail: { code: "box_silent", role: "on_air", lastSeenAt: NOW - 12 * MINUTE },
      },
      NOW,
      ZONE,
    );
    expect(words.title).toBe('Tinbox does not hear from the box on air "Rack"');
    expect(words.text).toStartWith("It was last heard from at 03:00.");
    expect(words.text).toContain("plays on from its own disk");
    expect(words.resolved).toBe('Tinbox hears from the box on air "Rack" again');
  });

  test("a standby box that was never heard from", () => {
    const words = describe(
      {
        code: "box_silent",
        subjectName: "Bench",
        severity: "warning",
        detail: { code: "box_silent", role: "standby", lastSeenAt: null },
      },
      NOW,
      ZONE,
    );
    expect(words.title).toBe('Tinbox does not hear from the standby box "Bench"');
    expect(words.text).toStartWith("It has not been heard from since it enrolled.");
  });

  test("a late bulletin names its airing, its deadline and what the slot plays", () => {
    const facts = lateWith;
    const words = describe(facts("stale_bulletin"), NOW + 44 * MINUTE, ZONE);
    expect(words.title).toBe('No fresh bulletin for "Belga news"');
    expect(words.text).toBe(
      "The bulletin that airs at 04:00 was due by 03:55 and is not in. " +
        "Unless one arrives, the slot plays the last bulletin there is, however old.",
    );
    expect(describe(facts("item"), NOW, ZONE).text).toEndWith("the slot plays the feed's fallback item.");
    expect(describe(facts("nothing"), NOW, ZONE).text).toEndWith("the slot is skipped.");
    expect(words.resolved).toBe('A fresh bulletin for "Belga news" is in');
  });

  test("a failing source says how often it failed and what it said last", () => {
    const facts = failingWith;
    expect(describe(facts("The server could not be reached."), NOW, ZONE).text).toBe(
      "The last 5 looks at where this feed's bulletin comes from failed. The last one said: The server could not be reached.",
    );
    expect(describe(facts(null), NOW, ZONE).text).toBe(
      "The last 5 looks at where this feed's bulletin comes from failed.",
    );
  });

  test("facts this version cannot read get general words, never an exception", () => {
    for (const detail of [null, "text", { code: "box_silent" }, { code: "source_failing", failures: 3, error: null }]) {
      const words = describe({ code: "box_silent", subjectName: "Rack", severity: "error", detail }, NOW, ZONE);
      expect(words.title).toBe('Something is wrong with "Rack"');
      expect(words.resolved).toBe('"Rack" is in order again');
    }
    const future = describe({ code: "tx_power_low", subjectName: "TX300", severity: "error", detail: {} }, NOW, ZONE);
    expect(future.title).toBe('Something is wrong with "TX300"');
  });
});

group("who is told", () => {
  const chosen = [
    { userId: "usr_a", minSeverity: "warning" },
    { userId: "usr_b", minSeverity: "error" },
    { userId: "usr_a", minSeverity: "error" },
  ] as const;

  test("a warning goes to who asked for warnings, an error to everyone, each once", () => {
    expect(whoToTell(chosen, "warning")).toEqual(["usr_a"]);
    expect(whoToTell(chosen, "error")).toEqual(["usr_a", "usr_b"]);
    expect(whoToTell([], "error")).toEqual([]);
  });

  test("while nobody chose recipients, the owners and the station's admins hear everything", () => {
    expect(recipientsOf([], ["usr_o", "usr_x", "usr_o"])).toEqual([
      { userId: "usr_o", minSeverity: "warning" },
      { userId: "usr_x", minSeverity: "warning" },
    ]);
    expect(recipientsOf([{ userId: "usr_b", minSeverity: "error" }], ["usr_o"])).toEqual([
      { userId: "usr_b", minSeverity: "error" },
    ]);
  });
});

group("the words of a notice", () => {
  const alert = {
    code: "box_silent",
    subjectName: "Rack",
    severity: "error" as const,
    detail: { code: "box_silent", role: "on_air", lastSeenAt: NOW - 3 * MINUTE },
    openedAt: NOW,
  };
  const station = { name: "Radio Beach", timeZone: ZONE };
  const link = "https://app.tinbox.test";

  test("an alert that opens", () => {
    const notice = noticeText({ event: "opened", alert, station, at: NOW, link });
    expect(notice.subject).toBe('[Radio Beach] Error: Tinbox does not hear from the box on air "Rack"');
    expect(notice.text.split("\n")).toEqual([
      'Tinbox does not hear from the box on air "Rack".',
      expect.stringContaining("It was last heard from at 03:09."),
      "",
      "Radio Beach, 03:12 (Europe/Brussels)",
      link,
    ]);
  });

  test("a warning that became an error says so", () => {
    const notice = noticeText({ event: "worse", alert, station, at: NOW + 5 * MINUTE, link });
    expect(notice.subject).toStartWith("[Radio Beach] Error: ");
    expect(notice.text).toContain("This was a warning and is now an error (03:17).");
  });

  test("an alert that is over says when it began", () => {
    const notice = noticeText({ event: "resolved", alert, station, at: NOW + 20 * MINUTE, link });
    expect(notice.subject).toBe('[Radio Beach] Over: Tinbox hears from the box on air "Rack" again');
    expect(notice.text.split("\n")).toEqual([
      'Tinbox hears from the box on air "Rack" again, at 03:32 (Europe/Brussels).',
      'It began at 03:12: Tinbox does not hear from the box on air "Rack".',
      "",
      link,
    ]);
  });

  test("a subject's name cannot break the mail's subject line", () => {
    const odd = { ...alert, subjectName: "Rack\r\nBcc: someone@example.test" };
    const notice = noticeText({ event: "opened", alert: odd, station, at: NOW, link });
    expect(notice.subject).toBe(
      '[Radio Beach] Error: Tinbox does not hear from the box on air "Rack Bcc: someone@example.test"',
    );
    const loud = noticeText({ event: "opened", alert, station: { ...station, name: "Radio\nBeach" }, at: NOW, link });
    expect(loud.subject).toStartWith("[Radio Beach] Error: ");
    const long = noticeText({
      event: "resolved",
      alert: { ...alert, subjectName: "x".repeat(5_000) },
      station,
      at: NOW,
      link,
    });
    expect(long.subject.length).toBeLessThanOrEqual(250);
  });
});

const off = (detail: object) =>
  describe({ code: "stream_off", subjectName: "Radio Pier 192", severity: "error", detail }, NOW, ZONE);

group("a stream that is off, in words", () => {
  test("a silent stream says its level and what listeners hear", () => {
    const words = off({ code: "stream_off", state: "silent", reason: null, levelDbfs: -71.4 });
    expect(words).toEqual({
      title: 'The stream "Radio Pier 192" is silent',
      text: "The stream plays, but without sound: its level is -71 dBFS. Whoever listens to it hears nothing.",
      resolved: 'The stream "Radio Pier 192" can be heard again',
    });
    expect(off({ code: "stream_off", state: "silent", reason: null, levelDbfs: null }).text).toContain(
      "there is no signal at all",
    );
  });

  test("a stream that is down says why, in words for whoever looks after it", () => {
    const words = off({ code: "stream_off", state: "down", reason: "not_found", levelDbfs: null });
    expect(words.title).toBe('The stream "Radio Pier 192" cannot be heard');
    expect(words.text).toBe(
      "The stream's server says there is no stream at this address. That is what a server says while no encoder " +
        "is sending to it. Whoever tries to listen to it gets nothing.",
    );
    expect(off({ code: "stream_off", state: "down", reason: "timeout", levelDbfs: null }).text).toStartWith(
      "The stream's server takes too long to answer.",
    );
  });
});
