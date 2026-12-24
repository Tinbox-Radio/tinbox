import { describe as group, expect, test } from "bun:test";
import { noticeText, recipientsOf, whoToTell } from "./notice.ts";
import { amount, clockTime, describe, span } from "./words.ts";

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

  test("a notice in Dutch, for who reads Tinbox in Dutch", () => {
    const notice = noticeText({ event: "opened", alert, station, at: NOW, link, lang: "nl" });
    expect(notice.subject).toStartWith("[Radio Beach] ");
    expect(notice.subject).toContain('Tinbox hoort niets van de box op antenne "Rack"');
    expect(notice.text).toContain("Hij werd het laatst gehoord om 03:09.");
    expect(notice.text).toContain(link);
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

const boxSays = (detail: { code: string } & Record<string, unknown>) =>
  describe({ code: detail.code, subjectName: "Mast", severity: "warning", detail }, NOW, ZONE);

group("sizes and lengths of time for people", () => {
  test("a size is told the way a disk is sold", () => {
    expect([0, 640e6, 999.4e6, 1.5e9, 23e9, 181.8e9, 2e12].map(amount)).toEqual([
      "0 MB",
      "640 MB",
      "999 MB",
      "1.5 GB",
      "23 GB",
      "182 GB",
      "2.0 TB",
    ]);
  });

  test("a length of time is told in its biggest unit", () => {
    expect([1000, -7000, 119_000, 120_000, 3_600_000, 7_200_000, 172_800_000].map(span)).toEqual([
      "1 second",
      "7 seconds",
      "119 seconds",
      "2 minutes",
      "60 minutes",
      "2 hours",
      "2 days",
    ]);
  });
});

group("what a box measures about itself, in words", () => {
  test("a full disk says how much is free and what running out means on air", () => {
    expect(boxSays({ code: "box_disk_low", freeBytes: 3.2e9, totalBytes: 256e9 })).toEqual({
      title: 'The disk of box "Mast" is nearly full',
      text:
        "3.2 GB of 256 GB is free. A box that runs out of room fetches no more audio: days ahead arrive with " +
        "files missing, and those items are passed over on air.",
      resolved: 'The disk of box "Mast" has room again',
    });
    expect(boxSays({ code: "box_disk_low", freeBytes: 2.1e9, totalBytes: 8e9, daysFit: 1 })).toEqual({
      title: 'The disk of box "Mast" is too small',
      text:
        "Only today's audio fits on its 8.0 GB. If its internet line is down at midnight, it plays its emergency " +
        "list from then on. A larger disk holds more days.",
      resolved: 'The disk of box "Mast" has room for the days ahead again',
    });
    expect(boxSays({ code: "box_disk_low", freeBytes: 2.1e9, totalBytes: 4e9, daysFit: 0 }).text).toBe(
      "Not one whole day of audio fits on its 4.0 GB, so it plays only its emergency list. It needs a larger disk.",
    );
  });

  test("memory, heat and a restart each say what is known", () => {
    expect(boxSays({ code: "box_memory_low", availableBytes: 310e6, totalBytes: 8e9 }).text).toStartWith(
      "310 MB of 8.0 GB is still to be had.",
    );
    expect(boxSays({ code: "box_hot", celsius: 91 }).text).toStartWith("Its hottest sensor reads 91 °C.");
    const restarted = boxSays({ code: "box_restarted", upSince: NOW - 4 * MINUTE });
    expect(restarted.title).toBe('Box "Mast" restarted');
    expect(restarted.text).toStartWith("The machine started at 03:08:");
    expect(restarted.resolved).toBe('Box "Mast" has kept running since it restarted');
  });

  test("a clock that is off says which way, and what listeners hear of it", () => {
    const behind = boxSays({ code: "box_clock_off", offsetMs: -42_000 });
    expect(behind.title).toBe('The clock of box "Mast" is off');
    expect(behind.text).toStartWith("It runs 42 seconds behind.");
    expect(behind.text).toContain("is heard that much late");
    const ahead = boxSays({ code: "box_clock_off", offsetMs: 3_600_000 });
    expect(ahead.text).toStartWith("It runs 60 minutes ahead.");
    expect(ahead.text).toContain("is heard that much early");
  });

  test("a sound card that is gone says which box, since when, and that nobody hears it", () => {
    expect(boxSays({ code: "box_sound_card_gone", role: "on_air", lastHadAt: NOW - 4 * MINUTE })).toEqual({
      title: 'The box on air "Mast" has no sound card any more',
      text:
        "It last told of one at 03:08. A box plays out of a sound card on USB and out of nothing else: it keeps " +
        "time and plays on, and nobody hears it until a card is back. Look at the card's cable and at whether " +
        "the card has power; the box takes a card up again by itself.",
      resolved: 'The box on air "Mast" has a sound card again',
    });
    const standby = boxSays({ code: "box_sound_card_gone", role: "standby", lastHadAt: NOW - 4 * MINUTE });
    expect(standby.title).toBe('The standby box "Mast" has no sound card any more');
    expect(standby.resolved).toBe('The standby box "Mast" has a sound card again');
  });
});
