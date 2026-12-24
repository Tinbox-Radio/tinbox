import { describe, expect, test } from "bun:test";
import type { Alert } from "../api/monitoring.ts";
import type { Box, Device, Stream } from "../api/system.ts";
import {
  alertsAbout,
  boxWords,
  clockWords,
  deviceWords,
  formatWords,
  freeWords,
  labelWords,
  loadWords,
  loudnessWords,
  roleWords,
  sizeWords,
  soundCardWords,
  audioFilesWords,
  daysFitWords,
  RESTART_AFTER_MS,
  standingOf,
  systemUpdateWords,
  streamWords,
  temperatureWords,
} from "./system-words.ts";

const alert = (over: Partial<Alert> = {}): Alert => ({
  id: "alr_01",
  code: "box_disk_low",
  severity: "warning",
  state: "open",
  subject: { kind: "box", id: "box_01", name: "Studio rack" },
  title: 'The disk of the box "Studio rack" is nearly full',
  text: "18 GB of 256 GB is free.",
  openedAt: "2026-12-08T13:04:00.000Z",
  resolvedAt: null,
  resolution: null,
  acknowledgedAt: null,
  acknowledgedBy: null,
  ...over,
});

const box = (over: Partial<Box> = {}): Box => ({
  id: "box_01",
  name: "Studio rack",
  role: "on_air",
  state: "enrolled",
  codeExpiresAt: null,
  enrolledAt: "2026-12-01T09:00:00.000Z",
  revokedAt: null,
  lastSeenAt: "2026-12-08T13:29:50.000Z",
  agentVersion: "0.1.0",
  systemVersion: null,
  newSystem: null,
  systemUpdate: null,
  health: null,
  clock: null,
  ...over,
});

const stream = (over: Partial<Stream> = {}): Stream => ({
  id: "str_01",
  name: "Main stream",
  url: "https://stream.radiodune.test/live.mp3",
  state: "ok",
  checkedAt: "2026-12-08T13:29:50.000Z",
  trouble: null,
  badSince: null,
  levelDbfs: -12.4,
  format: { contentType: "audio/mpeg", codec: "mp3", bitrateKbps: 192, sampleRate: 44_100, channels: 2 },
  hearsSilence: true,
  ...over,
});

const device = (over: Partial<Device> = {}): Device => ({
  id: "dev_01",
  name: "UPS under the desk",
  driver: "ups-rfc1628",
  model: "UPS (RFC 1628)",
  host: "192.0.2.20",
  port: 161,
  snmpVersion: "v2c",
  pollEveryS: 30,
  state: "answers",
  toldAt: "2026-12-08T13:29:50.000Z",
  readings: [],
  ...over,
});

describe("sizes", () => {
  test("are said in thousands, the way the alerts say them", () => {
    expect(sizeWords(0)).toBe("0 MB");
    expect(sizeWords(640e6)).toBe("640 MB");
    expect(sizeWords(999.4e6)).toBe("999 MB");
    expect(sizeWords(999.5e6)).toBe("1.0 GB");
    expect(sizeWords(8e9)).toBe("8.0 GB");
    expect(sizeWords(182e9)).toBe("182 GB");
    expect(sizeWords(1.8e12)).toBe("1.8 TB");
    expect(sizeWords(12e12)).toBe("12 TB");
  });

  test("a number below nothing is nothing", () => {
    expect(sizeWords(-5e6)).toBe("0 MB");
  });

  test("what is left, of how much when that is known", () => {
    expect(freeWords(182e9, 256e9)).toBe("182 GB free of 256 GB");
    expect(freeWords(182e9, null)).toBe("182 GB free");
    expect(freeWords(null, 256e9)).toBeNull();
    expect(freeWords(null, null)).toBeNull();
  });
});

describe("numbers a box or a stream tells", () => {
  test("a temperature is whole degrees", () => {
    expect(temperatureWords(47.6)).toBe("48 °C");
    expect(temperatureWords(-3.2)).toBe("−3 °C");
    expect(temperatureWords(-0.2)).toBe("0 °C");
  });

  test("a load has two decimals", () => {
    expect(loadWords(0.4)).toBe("0.40");
    expect(loadWords(12)).toBe("12.00");
  });

  test("a sound card is said as where it is, and counted only when there are several", () => {
    expect(soundCardWords(1)).toBe("On USB");
    expect(soundCardWords(0)).toBe("None");
    expect(soundCardWords(2)).toBe("2 on USB");
    // Half a card is not a card.
    expect(soundCardWords(0.4)).toBe("None");
  });

  test("loudness carries a real minus sign", () => {
    expect(loudnessWords(-12.44)).toBe("−12.4 dBFS");
    expect(loudnessWords(0)).toBe("0.0 dBFS");
    expect(loudnessWords(-0.04)).toBe("0.0 dBFS");
  });
});

describe("a box's clock against Tinbox's", () => {
  test("says how far and which way, in the unit that fits", () => {
    expect(clockWords(0)).toBe("The same as Tinbox's");
    expect(clockWords(-49)).toBe("The same as Tinbox's");
    expect(clockWords(300)).toBe("0.3 s ahead");
    expect(clockWords(-1240)).toBe("1.2 s behind");
    expect(clockWords(42_000)).toBe("42 s ahead");
    expect(clockWords(-180_000)).toBe("3 min behind");
    expect(clockWords(5 * 3_600_000)).toBe("5 h ahead");
    expect(clockWords(-3 * 86_400_000)).toBe("3 days behind");
  });
});

describe("how something stands", () => {
  const disk = alert();
  const silent = alert({ id: "alr_02", code: "box_silent", severity: "error" });
  const other = alert({ id: "alr_03", subject: { kind: "box", id: "box_02", name: "Spare" } });
  const sameIdOtherKind = alert({ id: "alr_04", subject: { kind: "stream", id: "box_01", name: "Main stream" } });

  test("the alerts about a thing are those of its kind and id", () => {
    expect(alertsAbout([disk, silent, other, sameIdOtherKind], "box", "box_01")).toEqual([disk, silent]);
    expect(alertsAbout([other], "box", "box_01")).toEqual([]);
  });

  test("it is as bad as the worst alert about it", () => {
    expect(standingOf([disk, silent], false)).toBe("error");
    expect(standingOf([disk], false)).toBe("warning");
  });

  test("an alert stays an alert when nobody has looked lately", () => {
    expect(standingOf([disk], true)).toBe("warning");
  });

  test("nothing open is right, unless nobody has looked lately", () => {
    expect(standingOf([], false)).toBe("ok");
    expect(standingOf([], true)).toBe("unknown");
  });
});

describe("a box", () => {
  test("is on air or stands by", () => {
    expect(roleWords("on_air")).toBe("On air");
    expect(roleWords("standby")).toBe("Standby");
  });

  test("shows how it stands once it is enrolled", () => {
    expect(boxWords(box(), "ok")).toEqual({ tone: "ok", word: "OK" });
    expect(boxWords(box(), "error")).toEqual({ tone: "error", word: "Error" });
    expect(boxWords(box(), "unknown")).toEqual({ tone: "neutral", word: "Unknown" });
  });

  test("that is not enrolled is not judged, whatever the station's alerts say", () => {
    expect(boxWords(box({ state: "pending" }), "ok")).toEqual({ tone: "neutral", word: "Waiting to enrol" });
    expect(boxWords(box({ state: "revoked" }), "error")).toEqual({ tone: "neutral", word: "Access taken away" });
  });
});

describe("a stream", () => {
  test("shows what the last look found", () => {
    expect(streamWords(stream())).toEqual({ tone: "ok", word: "Sound" });
    expect(streamWords(stream({ state: "silent" }))).toEqual({ tone: "error", word: "Silent" });
    expect(streamWords(stream({ state: "down" }))).toEqual({ tone: "error", word: "Down" });
    expect(streamWords(stream({ state: "unknown" }))).toEqual({ tone: "neutral", word: "Unknown" });
  });

  test("that Tinbox cannot decode is up, and no more is said", () => {
    expect(streamWords(stream({ hearsSilence: false }))).toEqual({ tone: "ok", word: "Up" });
    // Before it was first heard nothing is known about decoding it; "ok" cannot be the state then, but the words hold.
    expect(streamWords(stream({ hearsSilence: null }))).toEqual({ tone: "ok", word: "Sound" });
  });

  test("its format is told as far as it was heard", () => {
    expect(formatWords(stream().format)).toBe("MP3, 192 kbps, 44.1 kHz, stereo");
    expect(
      formatWords({ contentType: "audio/aacp", codec: null, bitrateKbps: null, sampleRate: null, channels: null }),
    ).toBe("audio/aacp");
    expect(
      formatWords({ contentType: null, codec: "vorbis", bitrateKbps: 127.6, sampleRate: 48_000, channels: 6 }),
    ).toBe("Vorbis, 128 kbps, 48 kHz, 6 channels");
    expect(formatWords({ contentType: null, codec: "atrac", bitrateKbps: null, sampleRate: null, channels: 1 })).toBe(
      "atrac, mono",
    );
  });

  test("no format is no words", () => {
    expect(formatWords(null)).toBeNull();
    expect(
      formatWords({ contentType: null, codec: null, bitrateKbps: null, sampleRate: null, channels: null }),
    ).toBeNull();
  });
});

describe("a studio device", () => {
  test("its readings are labelled with a capital, whatever the driver wrote", () => {
    expect(labelWords("power source")).toBe("Power source");
    expect(labelWords("état de la batterie")).toBe("État de la batterie");
    expect(labelWords("RF power")).toBe("RF power");
    expect(labelWords("3 phases")).toBe("3 phases");
    expect(labelWords("")).toBe("");
  });

  test("answers the box, does not, or nobody knows", () => {
    expect(deviceWords(device())).toEqual({ tone: "ok", word: "Answers" });
    expect(deviceWords(device({ state: "silent" }))).toEqual({ tone: "warning", word: "No answer" });
    expect(deviceWords(device({ state: "unknown" }))).toEqual({ tone: "neutral", word: "Unknown" });
  });
});

describe("how much of its audio a box has", () => {
  test("while it fetches, how many are here; then that all are; nothing when not told", () => {
    expect(audioFilesWords(840, 528)).toBe("312 of 840 files here");
    expect(audioFilesWords(840, 0)).toBe("All 840 files here");
    expect(audioFilesWords(null, 3)).toBeNull();
  });

  test("how many days its disk has room for", () => {
    expect([0, 1, 7].map((days) => daysFitWords(days))).toEqual(["Less than a day", "1 day", "7 days"]);
    expect(daysFitWords(3, "nl")).toBe("3 dagen");
  });
});

describe("where a box is with a new system", () => {
  const now = new Date("2026-12-14T06:38:30Z");
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const told = (
    step: NonNullable<Box["systemUpdate"]>["step"],
    over: Partial<NonNullable<Box["systemUpdate"]>> = {},
    lastSeenAt: string | null = at(-5_000),
  ): Pick<Box, "systemUpdate" | "lastSeenAt" | "state"> => ({
    state: "enrolled",
    lastSeenAt,
    systemUpdate: { step, version: "20261214.4c1e994", bytesHere: null, bytes: null, at: at(-5_000), ...over },
  });

  test("fetching says how much is here, in the sizes a disk is sold in", () => {
    expect(systemUpdateWords(told("fetching", { bytesHere: 120e6, bytes: 480e6 }), now)).toBe(
      "Fetching system 20261214.4c1e994: 120 MB of 480 MB (25%)",
    );
    expect(systemUpdateWords(told("fetching"), now)).toBe("Fetching system 20261214.4c1e994");
  });

  test("each step after it in a line, and starting again once the box went quiet", () => {
    expect(systemUpdateWords(told("waiting"), now)).toBe(
      "System 20261214.4c1e994 is on the box and waits for its moment",
    );
    expect(systemUpdateWords(told("installing"), now)).toBe(
      "Putting system 20261214.4c1e994 on; then the box starts again from it",
    );
    const quiet = told("installing", { at: at(-RESTART_AFTER_MS - 1_000) }, at(-RESTART_AFTER_MS - 1_000));
    expect(systemUpdateWords(quiet, now)).toBe("Starting again from system 20261214.4c1e994");
    expect(systemUpdateWords(told("on_trial"), now)).toBe(
      "On trial on system 20261214.4c1e994: kept once it has played for a minute and reached Tinbox",
    );
    expect(systemUpdateWords(told("given_up", { version: null }), now)).toBe(
      "The new system did not work; the box went back to the system it had",
    );
  });

  test("nothing once it is kept, when nothing is under way, or for a box taken away", () => {
    expect(systemUpdateWords(told("kept"), now)).toBeNull();
    expect(systemUpdateWords({ state: "enrolled", lastSeenAt: null, systemUpdate: null }, now)).toBeNull();
    expect(systemUpdateWords({ ...told("fetching"), state: "revoked" }, now)).toBeNull();
  });
});
