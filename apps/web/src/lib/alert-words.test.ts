import { describe, expect, test } from "bun:test";
import type { Alert, Monitoring, Notice } from "../api/monitoring.ts";
import {
  alertsWords,
  eventWords,
  lastingWords,
  mailWords,
  personWords,
  seenBy,
  seenWords,
  standingWords,
  stateWords,
} from "./alert-words.ts";
import { lastedWords } from "./clock.ts";

const ZONE = "Europe/Brussels";
/** 14:30 in Brussels on 8 December. */
const NOW = new Date("2026-12-08T13:30:00.000Z");

const alert = (over: Partial<Alert> = {}): Alert => ({
  id: "alr_01",
  code: "box_silent",
  severity: "error",
  state: "open",
  subject: { kind: "box", id: "box_01", name: "Studio rack" },
  title: 'Tinbox does not hear from the box on air "Studio rack"',
  text: "It was last heard from at 14:02.",
  openedAt: "2026-12-08T13:04:00.000Z",
  resolvedAt: null,
  resolution: null,
  acknowledgedAt: null,
  acknowledgedBy: null,
  ...over,
});

const standing = (over: Partial<Monitoring> = {}): Monitoring => ({
  now: NOW.toISOString(),
  level: "ok",
  watch: { at: "2026-12-08T13:29:50.000Z", late: false },
  alerts: [],
  ...over,
});

describe("how long something lasted", () => {
  const MIN = 60_000;
  test("in the two largest parts that matter", () => {
    expect(lastedWords(0, 59_999)).toBe("under a minute");
    expect(lastedWords(0, MIN)).toBe("1 min");
    expect(lastedWords(0, 59 * MIN)).toBe("59 min");
    expect(lastedWords(0, 60 * MIN)).toBe("1 h 00 min");
    expect(lastedWords(0, 185 * MIN)).toBe("3 h 05 min");
    expect(lastedWords(0, 24 * 60 * MIN)).toBe("1 day 0 h");
    expect(lastedWords(0, (2 * 24 + 4) * 60 * MIN + 59 * MIN)).toBe("2 days 4 h");
  });

  test("two clocks that disagree never make a time run backwards", () => {
    expect(lastedWords(5 * MIN, 0)).toBe("under a minute");
  });
});

describe("how a station stands", () => {
  test("nothing wrong, and how many things are", () => {
    expect(standingWords(standing(), "Radio Dune", ZONE)).toBe("Nothing is wrong at Radio Dune.");
    expect(standingWords(standing({ level: "error", alerts: [alert()] }), "Radio Dune", ZONE)).toBe(
      "1 thing is wrong at Radio Dune.",
    );
    expect(
      standingWords(standing({ level: "error", alerts: [alert(), alert({ id: "alr_02" })] }), "Radio Dune", ZONE),
    ).toBe("2 things are wrong at Radio Dune.");
  });

  test("when nobody has looked lately it says so, and since when", () => {
    const late = { at: "2026-12-08T13:10:00.000Z", late: true };
    expect(standingWords(standing({ level: "unknown", watch: late }), "Radio Dune", ZONE)).toBe(
      "It is not known how Radio Dune stands. Last looked at 14:10.",
    );
    expect(standingWords(standing({ level: "unknown", watch: { at: null, late: true } }), "Radio Dune", ZONE)).toBe(
      "It is not known how Radio Dune stands. Nobody has looked at this station yet.",
    );
    expect(standingWords(standing({ level: "error", watch: late, alerts: [alert()] }), "Radio Dune", ZONE)).toBe(
      "1 thing is wrong at Radio Dune. Last looked at 14:10. That is a while ago, so more may have changed.",
    );
  });

  test("the overview names the worst alert and counts the rest", () => {
    expect(alertsWords(standing())).toBe("None");
    expect(alertsWords(standing({ alerts: [alert({ title: "The box is silent" })] }))).toBe("The box is silent");
    expect(alertsWords(standing({ alerts: [alert({ title: "The box is silent" }), alert(), alert()] }))).toBe(
      "The box is silent, and 2 more",
    );
  });
});

describe("one alert", () => {
  test("who has seen it, and when on the station's clock", () => {
    expect(seenWords(alert(), ZONE, NOW)).toBeNull();
    const seen = { acknowledgedAt: "2026-12-08T13:12:00.000Z" };
    expect(seenWords(alert({ ...seen, acknowledgedBy: { userId: "usr_1", name: "Noor" } }), ZONE, NOW)).toBe(
      "Seen by Noor, 14:12",
    );
    // The account is gone, or the name could not be read: it was still seen.
    expect(seenWords(alert({ ...seen, acknowledgedBy: { userId: "usr_1", name: null } }), ZONE, NOW)).toBe(
      "Seen by someone who has left, 14:12",
    );
    expect(seenWords(alert({ ...seen, acknowledgedBy: null }), ZONE, NOW)).toBe("Seen by someone who has left, 14:12");
    expect(personWords("Noor")).toBe("Noor");
    // Beside the words "Seen by" in a list of facts.
    expect(seenBy(alert(), ZONE, NOW)).toBeNull();
    expect(seenBy(alert({ ...seen, acknowledgedBy: { userId: "usr_1", name: "Noor" } }), ZONE, NOW)).toBe(
      "Noor, 14:12",
    );
  });

  test("where it stands", () => {
    expect(stateWords(alert())).toBe("Open");
    expect(stateWords(alert({ state: "recovering" }))).toBe("Looks right again");
    expect(stateWords(alert({ state: "resolved", resolution: "recovered" }))).toBe("Over: it came right again");
    expect(stateWords(alert({ state: "resolved", resolution: "gone" }))).toBe("Over: no longer watched");
  });

  test("how long it has been going on, or went on", () => {
    expect(lastingWords(alert(), NOW)).toBe("26 min");
    expect(lastingWords(alert({ state: "resolved", resolvedAt: "2026-12-08T13:09:30.000Z" }), NOW)).toBe("5 min");
  });
});

const notice = (over: Partial<Notice> = {}): Notice => ({
  event: "opened",
  userId: "usr_1",
  name: "Noor",
  createdAt: "2026-12-08T13:04:00.000Z",
  sentAt: null,
  failedAt: null,
  ...over,
});

describe("who was told", () => {
  test("what the mail was about", () => {
    expect(eventWords("opened")).toBe("It started");
    expect(eventWords("worse")).toBe("It got worse");
    expect(eventWords("resolved")).toBe("It was over");
  });

  test("whether it went out", () => {
    expect(mailWords(notice(), ZONE, NOW)).toBe("Waiting to be sent");
    expect(mailWords(notice({ sentAt: "2026-12-08T13:04:20.000Z" }), ZONE, NOW)).toBe("Sent 14:04");
    expect(mailWords(notice({ sentAt: "2026-12-07T06:45:00.000Z" }), ZONE, NOW)).toBe("Sent 7 Dec 07:45");
    expect(mailWords(notice({ failedAt: "2026-12-08T13:20:00.000Z" }), ZONE, NOW)).toBe("Could not be sent");
  });
});
