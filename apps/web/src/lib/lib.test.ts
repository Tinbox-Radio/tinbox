import { describe, expect, test } from "bun:test";
import { ApiError } from "../api/client.ts";
import { clockTime, knownZone, wallClock, whenWords } from "./clock.ts";
import { safeNext } from "./next.ts";
import { counted, errorWords, isDeadLink, levelWords, signInWords } from "./words.ts";

describe("where to go after signing in", () => {
  test("a path of this app is followed as it is", () => {
    for (const path of ["/", "/o/horizon", "/o/horizon/s/dune/alerts?state=open#top", "/invite/abc_DEF-123"]) {
      expect(safeNext(path)).toBe(path);
    }
  });

  test("anything that could lead to another site leads to the start", () => {
    for (const bad of [
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example/",
      "/o\\..\\evil",
      "javascript:alert(1)",
      "evil.example",
      "",
      "/o/horizon\n/x",
      "/o/horizon\u0000",
      "/\t/evil.example",
    ]) {
      expect(safeNext(bad)).toBe("/");
    }
    expect(safeNext(undefined)).toBe("/");
  });

  test("never back to the screens of signing in", () => {
    for (const path of ["/sign-in", "/sign-in?next=/sign-in", "/forgot-password", "/reset-password?token=abc"]) {
      expect(safeNext(path)).toBe("/");
    }
    // A station may be called anything, also this.
    expect(safeNext("/o/horizon/s/sign-in/alerts")).toBe("/o/horizon/s/sign-in/alerts");
    expect(safeNext("/sign-in-help")).toBe("/sign-in-help");
  });
});

describe("a station's clock", () => {
  const at = new Date("2026-12-08T13:23:07Z");

  test("the wall clock is the station's, not the browser's", () => {
    expect(wallClock(at, "Europe/Brussels")).toEqual({ day: "Tue 8 Dec", time: "14:23:07" });
    expect(wallClock(at, "Europe/Lisbon")).toEqual({ day: "Tue 8 Dec", time: "13:23:07" });
    expect(wallClock(at, "Pacific/Auckland")).toEqual({ day: "Wed 9 Dec", time: "02:23:07" });
    expect(clockTime(at, "Europe/Brussels")).toBe("14:23");
  });

  test("midnight is 00, not 24", () => {
    expect(wallClock(new Date("2026-12-08T23:00:00Z"), "Europe/Brussels").time).toBe("00:00:00");
  });

  test("summer time is the zone's own business", () => {
    expect(clockTime(new Date("2026-07-01T12:00:00Z"), "Europe/Brussels")).toBe("14:00");
    expect(clockTime(new Date("2026-12-01T12:00:00Z"), "Europe/Brussels")).toBe("13:00");
  });

  test("a zone this browser does not know is read as UTC and breaks nothing", () => {
    expect(knownZone("Europe/Brussels")).toBe("Europe/Brussels");
    expect(knownZone("Mars/Olympus_Mons")).toBe("UTC");
    expect(knownZone("")).toBe("UTC");
    expect(clockTime(at, "Mars/Olympus_Mons")).toBe("13:23");
  });

  test("when something happened: only as much of the date as is needed", () => {
    const now = new Date("2026-12-08T13:23:07Z");
    expect(whenWords(new Date("2026-12-08T06:46:00Z"), "Europe/Brussels", now)).toBe("07:46");
    expect(whenWords(new Date("2026-12-07T06:45:00Z"), "Europe/Brussels", now)).toBe("7 Dec 07:45");
    expect(whenWords(new Date("2025-12-08T06:45:00Z"), "Europe/Brussels", now)).toBe("8 Dec 2025 07:45");
    // The same day of the month, another month.
    expect(whenWords(new Date("2026-11-08T06:45:00Z"), "Europe/Brussels", now)).toBe("8 Nov 07:45");
  });

  test("today is today on the station's clock: late evening in Brussels is tomorrow in Auckland", () => {
    const now = new Date("2026-12-08T23:30:00Z");
    const then = new Date("2026-12-08T22:30:00Z");
    // In Brussels 23:30 on the 8th and 00:30 on the 9th: another day.
    expect(whenWords(then, "Europe/Brussels", now)).toBe("8 Dec 23:30");
    // In Auckland both are on the 9th.
    expect(whenWords(then, "Pacific/Auckland", now)).toBe("11:30");
  });
});

describe("words", () => {
  test("an error of the API is told in its own words, any other never", () => {
    expect(errorWords(new ApiError(403, "forbidden", "Your role does not allow this."))).toBe(
      "Your role does not allow this.",
    );
    const other = errorWords(new TypeError("Cannot read properties of undefined (reading 'x')"));
    expect(other).not.toContain("undefined");
    expect(errorWords("a string")).toBe(other);
  });

  test("a wrong password has words of its own; anything else is said by what happened, in either language", () => {
    expect(signInWords(new ApiError(401, "INVALID_EMAIL_OR_PASSWORD", "Sign in first."))).toBe(
      "That address and password do not go together.",
    );
    expect(signInWords(new ApiError(401, "INVALID_EMAIL_OR_PASSWORD", "Sign in first."), "nl")).toBe(
      "Dat adres en dat wachtwoord horen niet bij elkaar.",
    );
    expect(signInWords(new ApiError(429, "unexpected", "That was tried too often."))).toBe(
      "That was tried too often. Wait a minute and try again.",
    );
    expect(signInWords(new ApiError(0, "unreachable", "Tinbox cannot be reached."))).toBe(
      "Tinbox cannot be reached. Check the connection and try again.",
    );
  });

  test("a link that is used up is told apart from other refusals", () => {
    expect(isDeadLink(new ApiError(400, "INVALID_TOKEN", "x"))).toBe(true);
    expect(isDeadLink(new ApiError(400, "PASSWORD_TOO_SHORT", "x"))).toBe(false);
    expect(isDeadLink(new Error("INVALID_TOKEN"))).toBe(false);
  });

  test("a health light has one word and one colour", () => {
    expect(levelWords("ok")).toEqual({ tone: "ok", word: "OK" });
    expect(levelWords("warning")).toEqual({ tone: "warning", word: "Warning" });
    expect(levelWords("error")).toEqual({ tone: "error", word: "Error" });
    expect(levelWords("unknown")).toEqual({ tone: "neutral", word: "Unknown" });
  });

  test("counting", () => {
    expect(counted(0, "alert", "alerts")).toBe("0 alerts");
    expect(counted(1, "alert", "alerts")).toBe("1 alert");
    expect(counted(2, "station", "stations")).toBe("2 stations");
  });
});
