import { describe, expect, test } from "bun:test";
import { DEFAULT_WATCH_LIMITS, settleFor } from "./checks.ts";
import {
  DEFAULT_HEALTH_LIMITS,
  HEALTH_CODES,
  healthFindings,
  upSince,
  type BoxHealth,
  type BoxReading,
  type HealthCode,
} from "./health.ts";
import { AlertDetail, type Finding } from "./model.ts";
import { reconcile } from "./reconcile.ts";

const MINUTE = 60_000;
const GIB = 1024 ** 3;
const NOW = Date.UTC(2026, 11, 9, 2, 12, 0);
const SUBJECT = { kind: "box" as const, id: "box_1", name: "Mast" };

/** A box that is well: a quarter of a terabyte half full, memory to spare, cool, up for a week, on time, its sound card in. */
const WELL: Record<string, number> = {
  disk_free_bytes: 120 * GIB,
  disk_total_bytes: 238 * GIB,
  memory_available_bytes: 6 * GIB,
  memory_total_bytes: 8 * GIB,
  temperature_c: 52,
  load_1m: 0.4,
  uptime_s: 7 * 86_400,
  usb_sound_cards: 1,
};

const readings = (change: Record<string, number | null> = {}, at = NOW - MINUTE): BoxReading[] =>
  Object.entries({ ...WELL, ...change }).flatMap(([metric, value]) => (value === null ? [] : [{ metric, value, at }]));

const box = (change: Partial<BoxHealth> = {}): BoxHealth => ({
  id: SUBJECT.id,
  name: SUBJECT.name,
  role: "on_air",
  enrolledAt: NOW - 30 * 86_400_000,
  revokedAt: null,
  readings: readings(),
  clock: { offsetMs: -180, checkedAt: NOW - 20_000 },
  soundCardSeenAt: NOW - MINUTE,
  ...change,
});

const found = (health: BoxHealth, code: HealthCode, now = NOW): Finding => {
  const finding = healthFindings(health, now).find((one) => one.code === code);
  if (finding === undefined) throw new Error(`no finding for ${code}`);
  return finding;
};
const levelOf = (health: BoxHealth, code: HealthCode, now = NOW): string => found(health, code, now).level;

const withMemory = (share: number): BoxHealth =>
  box({ readings: readings({ memory_available_bytes: 8 * GIB * share }) });
const heated = (celsius: number): BoxHealth => box({ readings: readings({ temperature_c: celsius }) });
const clockOff = (offsetMs: number, checkedAt = NOW - 20_000): BoxHealth => box({ clock: { offsetMs, checkedAt } });
/** A box that tells of this many sound cards on USB now, and last told of one or more at `seenAt`. */
const withCards = (count: number | null, seenAt: number | null = NOW - 4 * MINUTE, change: Partial<BoxHealth> = {}) =>
  box({ readings: readings({ usb_sound_cards: count }), soundCardSeenAt: seenAt, ...change });

describe("a box that is well", () => {
  test("has one finding per kind of trouble, and every one says so", () => {
    const findings = healthFindings(box(), NOW);
    expect(findings.map((finding) => finding.code)).toEqual([...HEALTH_CODES]);
    expect(findings.map((finding) => finding.level)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(findings.every((finding) => finding.subject.id === SUBJECT.id && finding.subject.kind === "box")).toBe(true);
  });

  test("a box that never enrolled, or whose access was taken away, is not watched", () => {
    expect(healthFindings(box({ enrolledAt: null }), NOW)).toEqual([]);
    expect(healthFindings(box({ revokedAt: NOW - MINUTE }), NOW)).toEqual([]);
  });
});

describe("readings that say nothing about now", () => {
  test("no readings at all: nothing is known, and nothing is said either way", () => {
    const findings = healthFindings(box({ readings: [], clock: null }), NOW);
    expect(findings.map((finding) => finding.level)).toEqual([
      "unknown",
      "unknown",
      "unknown",
      "unknown",
      "unknown",
      "unknown",
    ]);
  });

  test("a reading counts for a quarter of an hour, to the millisecond", () => {
    const full = { disk_free_bytes: GIB };
    const stale = DEFAULT_HEALTH_LIMITS.staleAfterMs;
    expect(levelOf(box({ readings: readings(full, NOW - stale) }), "box_disk_low")).toBe("error");
    expect(levelOf(box({ readings: readings(full, NOW - stale - 1) }), "box_disk_low")).toBe("unknown");
  });

  test("a reading from the future is from a clock that is off, and says nothing either", () => {
    const hot = { temperature_c: 99 };
    expect(levelOf(box({ readings: readings(hot, NOW + 16 * MINUTE) }), "box_hot")).toBe("unknown");
    expect(levelOf(box({ readings: readings(hot, NOW + 14 * MINUTE) }), "box_hot")).toBe("error");
  });

  test("half of a pair is not enough: free room without the disk's size", () => {
    expect(levelOf(box({ readings: readings({ disk_total_bytes: null }) }), "box_disk_low")).toBe("unknown");
    expect(levelOf(box({ readings: readings({ memory_total_bytes: 0 }) }), "box_memory_low")).toBe("unknown");
  });

  test("a machine without a sensor is never called hot or cool", () => {
    expect(levelOf(box({ readings: readings({ temperature_c: null }) }), "box_hot")).toBe("unknown");
  });

  test("an old alert stays as it is while nothing is known", () => {
    const open = [
      {
        id: "alr_1",
        code: "box_hot",
        subjectId: SUBJECT.id,
        subjectName: SUBJECT.name,
        severity: "warning" as const,
        since: null,
        detail: { code: "box_hot", celsius: 88 },
        aspect: "",
        recoveringSince: null,
      },
    ];
    const changes = reconcile({
      open,
      findings: healthFindings(box({ readings: [] }), NOW),
      codes: new Set(HEALTH_CODES),
      now: NOW,
      settleMs: settleFor(DEFAULT_WATCH_LIMITS),
    });
    expect(changes).toEqual([]);
  });
});

describe("the disk", () => {
  test("less than a tenth free is a warning with the numbers", () => {
    const tight = box({ readings: readings({ disk_free_bytes: 23 * GIB }) });
    expect(found(tight, "box_disk_low")).toEqual({
      subject: SUBJECT,
      code: "box_disk_low",
      level: "warning",
      since: null,
      detail: { code: "box_disk_low", freeBytes: 23 * GIB, totalBytes: 238 * GIB },
    });
    expect(levelOf(box({ readings: readings({ disk_free_bytes: 23.8 * GIB }) }), "box_disk_low")).toBe("ok");
  });

  test("under four gigabytes free is an error: the box is about to stop fetching", () => {
    expect(levelOf(box({ readings: readings({ disk_free_bytes: 4 * GIB - 1 }) }), "box_disk_low")).toBe("error");
    expect(levelOf(box({ readings: readings({ disk_free_bytes: 4 * GIB }) }), "box_disk_low")).toBe("warning");
  });

  test("a small disk with four gigabytes free is not in trouble by its share alone", () => {
    const small = { disk_total_bytes: 32 * GIB, disk_free_bytes: 5 * GIB };
    expect(levelOf(box({ readings: readings(small) }), "box_disk_low")).toBe("ok");
  });

  test("a box that keeps the days that fit is judged by those days, not by its full disk", () => {
    const small = (days: number, free = 2 * GIB) =>
      box({ readings: readings({ disk_total_bytes: 12 * GIB, disk_free_bytes: free, audio_days_fit: days }) });
    expect(levelOf(small(7), "box_disk_low")).toBe("ok");
    expect(levelOf(small(2), "box_disk_low")).toBe("ok");
    expect(levelOf(small(1), "box_disk_low")).toBe("warning");
    expect(found(small(0), "box_disk_low")).toMatchObject({
      level: "error",
      detail: { code: "box_disk_low", freeBytes: 2 * GIB, totalBytes: 12 * GIB, daysFit: 0 },
    });
    // It keeps two gigabytes free itself: under one, something else fills the disk.
    expect(levelOf(small(2, GIB), "box_disk_low")).toBe("ok");
    expect(levelOf(small(2, GIB - 1), "box_disk_low")).toBe("error");
  });
});

describe("memory", () => {
  test("under a tenth to be had is a warning, under a twenty-fifth an error", () => {
    expect(levelOf(withMemory(0.11), "box_memory_low")).toBe("ok");
    expect(levelOf(withMemory(0.09), "box_memory_low")).toBe("warning");
    expect(levelOf(withMemory(0.039), "box_memory_low")).toBe("error");
    expect(found(withMemory(0.09), "box_memory_low")).toMatchObject({
      detail: { code: "box_memory_low", availableBytes: 8 * GIB * 0.09, totalBytes: 8 * GIB },
    });
  });
});

describe("heat", () => {
  test("85 degrees is a warning, 95 an error, in whole degrees", () => {
    expect(levelOf(heated(84.9), "box_hot")).toBe("ok");
    expect(found(heated(85), "box_hot")).toMatchObject({ level: "warning", detail: { code: "box_hot", celsius: 85 } });
    expect(found(heated(95.4), "box_hot")).toMatchObject({ level: "error", detail: { code: "box_hot", celsius: 95 } });
  });

  test("a temperature that wobbles changes no facts until it moves a whole degree", () => {
    expect(found(heated(88.2), "box_hot")).toEqual(found(heated(87.6), "box_hot"));
  });
});

describe("a restart", () => {
  test("a machine that started under a quarter of an hour ago restarted, and since when is known", () => {
    const measuredAt = NOW - 30_000;
    const fresh = box({ readings: readings({ uptime_s: 200 }, measuredAt) });
    const started = Math.floor((measuredAt - 200_000) / MINUTE) * MINUTE;
    expect(found(fresh, "box_restarted")).toEqual({
      subject: SUBJECT,
      code: "box_restarted",
      level: "warning",
      since: started,
      detail: { code: "box_restarted", upSince: started },
    });
  });

  test("it is over by itself when the machine has been up for a quarter of an hour, with no new reading", () => {
    const fresh = box({ readings: readings({ uptime_s: 60 }, NOW) });
    const started = upSince({ value: 60, at: NOW });
    expect(levelOf(fresh, "box_restarted", started + 15 * MINUTE - 1)).toBe("warning");
    expect(levelOf(fresh, "box_restarted", started + 15 * MINUTE)).toBe("ok");
  });

  test("the start is told to the minute, so a second's wobble between readings changes nothing", () => {
    // Started at 02:01:20; measured twice, once a little slow.
    const started = NOW - 11 * MINUTE + 20_000;
    expect(upSince({ value: 300, at: started + 300_000 })).toBe(NOW - 11 * MINUTE);
    expect(upSince({ value: 360.4, at: started + 361_000 })).toBe(NOW - 11 * MINUTE);
  });

  test("a box on air that restarted is a warning, never an error", () => {
    expect(levelOf(box({ readings: readings({ uptime_s: 5 }) }), "box_restarted")).toBe("warning");
  });
});

describe("the clock", () => {
  test("five seconds either way is a warning, a minute an error, told to the second", () => {
    expect(levelOf(clockOff(-4999), "box_clock_off")).toBe("ok");
    expect(found(clockOff(-5000), "box_clock_off")).toMatchObject({
      level: "warning",
      since: null,
      detail: { code: "box_clock_off", offsetMs: -5000 },
    });
    expect(found(clockOff(7400), "box_clock_off")).toMatchObject({ level: "warning", detail: { offsetMs: 7000 } });
    expect(found(clockOff(-3_600_500), "box_clock_off")).toMatchObject({
      level: "error",
      detail: { offsetMs: -3_600_000 },
    });
    expect(levelOf(clockOff(60_000), "box_clock_off")).toBe("error");
  });

  test("a measurement nobody has renewed for a quarter of an hour says nothing", () => {
    expect(levelOf(clockOff(-90_000, NOW - 16 * MINUTE), "box_clock_off")).toBe("unknown");
  });

  test("a clock that is an hour off: its readings say nothing, the clock's own alert says why", () => {
    const hourBehind = box({
      readings: readings({ temperature_c: 99 }, NOW - 60 * MINUTE),
      clock: { offsetMs: -3_600_000, checkedAt: NOW - 5000 },
    });
    expect(levelOf(hourBehind, "box_hot")).toBe("unknown");
    expect(levelOf(hourBehind, "box_clock_off")).toBe("error");
  });
});

describe("a standby box", () => {
  test("is never worse than a warning: nobody hears it", () => {
    const standby = box({
      role: "standby",
      readings: readings({ disk_free_bytes: GIB, memory_available_bytes: 1, temperature_c: 101, usb_sound_cards: 0 }),
      clock: { offsetMs: 120_000, checkedAt: NOW },
    });
    expect(healthFindings(standby, NOW).map((finding) => finding.level)).toEqual([
      "warning",
      "warning",
      "warning",
      "ok",
      "warning",
      "warning",
    ]);
  });
});

describe("the sound card", () => {
  test("a card that was there and is gone is an error on air, with when the box last told of one", () => {
    expect(found(withCards(0), "box_sound_card_gone")).toEqual({
      subject: SUBJECT,
      code: "box_sound_card_gone",
      level: "error",
      since: NOW - 4 * MINUTE,
      detail: { code: "box_sound_card_gone", role: "on_air", lastHadAt: NOW - 4 * MINUTE },
    });
  });

  test("a standby box without its card wants a look, no more", () => {
    expect(found(withCards(0, NOW - 4 * MINUTE, { role: "standby" }), "box_sound_card_gone")).toMatchObject({
      level: "warning",
      detail: { role: "standby" },
    });
  });

  test("a box that never told of a card has lost none: a machine set up without one is no alert", () => {
    expect(levelOf(withCards(0, null), "box_sound_card_gone")).toBe("ok");
  });

  test("one card or several is a card", () => {
    expect(levelOf(withCards(1), "box_sound_card_gone")).toBe("ok");
    expect(levelOf(withCards(2), "box_sound_card_gone")).toBe("ok");
  });

  test("a box that does not say, as one with older software, is not called anything", () => {
    expect(levelOf(withCards(null), "box_sound_card_gone")).toBe("unknown");
    expect(levelOf(withCards(-1), "box_sound_card_gone")).toBe("unknown");
    expect(levelOf(withCards(Number.NaN), "box_sound_card_gone")).toBe("unknown");
  });

  test("a count from a quarter of an hour ago says nothing about now", () => {
    const stale = DEFAULT_HEALTH_LIMITS.staleAfterMs;
    const gone = (at: number) =>
      box({ readings: readings({ usb_sound_cards: 0 }, at), soundCardSeenAt: NOW - 60 * MINUTE });
    expect(levelOf(gone(NOW - stale), "box_sound_card_gone")).toBe("error");
    expect(levelOf(gone(NOW - stale - 1), "box_sound_card_gone")).toBe("unknown");
  });

  test("a card that is back ends the alert after the wait, and one pulled again meanwhile is the same alert", () => {
    const open = {
      id: "alr_1",
      code: "box_sound_card_gone",
      subjectId: SUBJECT.id,
      subjectName: SUBJECT.name,
      severity: "error" as const,
      since: NOW - 4 * MINUTE,
      detail: { code: "box_sound_card_gone", role: "on_air", lastHadAt: NOW - 4 * MINUTE },
      aspect: "",
      recoveringSince: null,
    };
    const changes = (health: BoxHealth, recoveringSince: number | null, now = NOW) =>
      reconcile({
        open: [{ ...open, recoveringSince }],
        findings: healthFindings(health, now),
        codes: new Set(HEALTH_CODES),
        now,
        settleMs: settleFor(DEFAULT_WATCH_LIMITS),
      });
    expect(changes(withCards(0), null)).toEqual([]);
    expect(changes(withCards(1, NOW - MINUTE), null)).toEqual([{ kind: "recovering", alertId: "alr_1", since: NOW }]);
    const later = NOW + 10 * MINUTE;
    const back = box({ readings: readings({}, later - MINUTE), soundCardSeenAt: later - MINUTE });
    expect(changes(back, NOW, later - 1)).toEqual([]);
    expect(changes(back, NOW, later)).toEqual([{ kind: "resolve", alertId: "alr_1", resolution: "recovered" }]);
    // Pulled again two minutes after it came back: the alert that was settling, with the newer moment.
    const again = withCards(0, NOW - MINUTE);
    expect(changes(again, NOW - 2 * MINUTE)).toMatchObject([
      { kind: "refresh", alertId: "alr_1", finding: { since: NOW - MINUTE, detail: { lastHadAt: NOW - MINUTE } } },
    ]);
  });
});

describe("what is kept with an alert", () => {
  test("every problem's facts are facts the alert's words can be made from", () => {
    const worst = box({
      readings: readings({
        disk_free_bytes: GIB,
        memory_available_bytes: 1,
        temperature_c: 101,
        uptime_s: 3,
        usb_sound_cards: 0,
      }),
      clock: { offsetMs: 120_000, checkedAt: NOW },
    });
    for (const finding of healthFindings(worst, NOW)) {
      if (finding.level !== "warning" && finding.level !== "error") throw new Error(`${finding.code} found no trouble`);
      expect(AlertDetail.parse(finding.detail).code).toBe(finding.code);
    }
  });

  test("a value has to stay good for ten minutes before its alert is over; a restart needs no second wait", () => {
    const settle = settleFor(DEFAULT_WATCH_LIMITS);
    expect(HEALTH_CODES.map((code) => [code, settle(code)])).toEqual([
      ["box_disk_low", 600_000],
      ["box_memory_low", 600_000],
      ["box_hot", 600_000],
      ["box_restarted", 0],
      ["box_clock_off", 600_000],
      ["box_sound_card_gone", 600_000],
    ]);
  });
});
