import { describe, expect, test } from "bun:test";
import type { Alert, Monitoring } from "../api/monitoring.ts";
import type { OnAir, OnAirNow, OnAirRow } from "../api/on-air.ts";
import type { Device, DeviceReading, Stream } from "../api/system.ts";
import {
  CLOCK_SLACK_MS,
  METER_FLOOR_DBFS,
  METER_TICKS,
  WALL_DEVICES,
  WALL_STREAMS,
  aheadOf,
  alertsLight,
  comingOf,
  heldOffset,
  hourParts,
  hourShare,
  levelShare,
  onAirLight,
  readingsOf,
  untilMs,
} from "./wall-words.ts";

const at = (time: string): string => `2026-12-08T${time}.000Z`;
const ms = (time: string): number => Date.parse(at(time));

const row = (over: Partial<OnAirRow> = {}): OnAirRow => ({
  entryId: "ent_01",
  kind: "item",
  content: "song",
  title: "Low Tide",
  artists: ["The Breakwaters"],
  category: "Hits",
  start: "follow",
  reserve: false,
  lengthMs: 240_000,
  state: "queued",
  note: null,
  problem: null,
  plannedAt: at("13:24:00"),
  startedAt: null,
  playedMs: null,
  expectedAt: at("13:24:40"),
  ...over,
});

const current = (over: Partial<OnAirNow> = {}): OnAirNow => ({
  kind: "item",
  part: "clip",
  content: "song",
  title: "Harbour Lights",
  artists: ["Mila Verstraete"],
  category: "Gold",
  of: null,
  startedAt: at("13:20:26"),
  endsAt: at("13:24:40"),
  cut: false,
  introMs: 12_000,
  audio: null,
  ...over,
});

const view = (over: Partial<OnAir> = {}): OnAir => ({
  now: at("13:23:07"),
  box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:23:00"), heard: true, audio: null },
  current: current(),
  next: [],
  hour: { startsAt: at("13:00:00"), endsAt: at("14:00:00"), scheduled: true, rows: [] },
  ...over,
});

const hourOf = (rows: OnAirRow[]): OnAir["hour"] => ({
  startsAt: at("13:00:00"),
  endsAt: at("14:00:00"),
  scheduled: true,
  rows,
});

const alert = (over: Partial<Alert> = {}): Alert => ({
  id: "alr_01",
  code: "stream_silent",
  severity: "warning",
  state: "open",
  subject: { kind: "stream", id: "str_01", name: "Main stream" },
  title: "Main stream is silent",
  text: "Nothing has been heard on it for two minutes.",
  openedAt: at("13:10:00"),
  resolvedAt: null,
  resolution: null,
  acknowledgedAt: null,
  acknowledgedBy: null,
  ...over,
});

const monitoring = (over: Partial<Monitoring> = {}): Monitoring => ({
  now: at("13:23:07"),
  level: "ok",
  watch: { at: at("13:22:30"), late: false },
  alerts: [],
  ...over,
});

const stream = (over: Partial<Stream> = {}): Stream => ({
  id: "str_01",
  name: "Main stream",
  url: "https://stream.radiodune.test/live.mp3",
  state: "ok",
  checkedAt: at("13:22:50"),
  trouble: null,
  badSince: null,
  levelDbfs: -12.4,
  format: { contentType: "audio/mpeg", codec: "mp3", bitrateKbps: 192, sampleRate: 44_100, channels: 2 },
  hearsSilence: true,
  ...over,
});

const reading = (over: Partial<DeviceReading> = {}): DeviceReading => ({
  metric: "power_source",
  label: "power source",
  text: "mains",
  level: "ok",
  at: at("13:22:50"),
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
  toldAt: at("13:22:50"),
  readings: [reading()],
  ...over,
});

const ZONE = "UTC";
const NOW = new Date(at("13:23:07"));

describe("the wall's clock", () => {
  test("goes by the first telling of how far the API's clock is ahead, and not by each that follows", () => {
    expect(heldOffset(null, -1_240)).toBe(-1_240);
    // The next answers were a little longer or shorter on their way: the clock does not jump.
    expect(heldOffset(-1_240, -1_190)).toBe(-1_240);
    expect(heldOffset(-1_240, -1_240 - CLOCK_SLACK_MS)).toBe(-1_240);
  });

  test("follows when a clock was set: a difference of more than the slack is a new time", () => {
    expect(heldOffset(-1_240, -1_240 + CLOCK_SLACK_MS + 1)).toBe(-739);
    expect(heldOffset(0, 98_000)).toBe(98_000);
    expect(heldOffset(0, -3_600_000)).toBe(-3_600_000);
  });

  test("counts down to a moment in whole seconds, as a clock that shows whole seconds does", () => {
    // 13:24:45 and three tenths: the clock shows :45, and the half hour is 5:15 away.
    expect(untilMs(at("13:30:00"), ms("13:24:45") + 300)).toBe(315_000);
    expect(untilMs(at("13:30:00"), ms("13:24:45"))).toBe(315_000);
    expect(untilMs(at("13:30:00"), ms("13:29:59") + 999)).toBe(1_000);
  });

  test("a moment that has come is no time away, never a time before it", () => {
    expect(untilMs(at("13:30:00"), ms("13:30:00"))).toBe(0);
    expect(untilMs(at("13:30:00"), ms("13:31:10"))).toBe(0);
  });
});

describe("what comes up", () => {
  const played = row({ entryId: "ent_00", state: "played", startedAt: at("13:16:00"), expectedAt: null });
  const onAir = row({ entryId: "ent_01", state: "on_air", startedAt: at("13:20:26"), expectedAt: null });
  const next = row({ entryId: "ent_02", title: "Glass Kites", expectedAt: at("13:24:40") });
  const noAudio = row({ entryId: "ent_03", title: "Paper Boats", problem: "no_audio", expectedAt: null });
  const reserve = row({ entryId: "ent_04", title: "Ferris Wheel Summer", reserve: true, expectedAt: null });
  const ident = row({
    entryId: "ent_05",
    title: "Station ident",
    content: "jingle",
    start: "fixed",
    lengthMs: 5_000,
    expectedAt: at("13:30:00"),
  });
  const after = row({ entryId: "ent_06", title: "Second Wind", expectedAt: at("13:30:05") });

  test("is everything of the hour that is expected to play, in its order: not what played, cannot play or stands in reserve", () => {
    const seen = view({
      hour: hourOf([played, onAir, next, noAudio, reserve, ident, after]),
      next: [next, ident, after],
    });
    expect(comingOf(seen).map((one) => one.title)).toEqual(["Glass Kites", "Station ident", "Second Wind"]);
  });

  test("goes on into the next hour with what the API names of it, each entry once", () => {
    const signal = row({ entryId: "ent_20", title: "Time signal", start: "fixed", expectedAt: at("14:00:00") });
    const news = row({
      entryId: "ent_21",
      title: "News",
      kind: "bulletin",
      content: "news",
      expectedAt: at("14:00:05"),
    });
    const seen = view({ hour: hourOf([played, after]), next: [after, signal, news] });
    expect(comingOf(seen).map((one) => one.title)).toEqual(["Second Wind", "Time signal", "News"]);
  });

  test("is nothing while the box is not heard, and nothing without a box", () => {
    const hour = hourOf([onAir, next, ident]);
    const unheard = view({
      box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:20:00"), heard: false, audio: null },
      hour,
    });
    expect(comingOf(unheard)).toEqual([]);
    expect(comingOf(view({ box: null, current: null, hour }))).toEqual([]);
  });

  test("the wall counts down to the next start that keeps to the clock", () => {
    const seen = view({ hour: hourOf([onAir, next, ident, after]) });
    expect(aheadOf(seen, ms("13:24:45"))).toEqual({ title: "Station ident", at: at("13:30:00"), leftMs: 315_000 });
  });

  test("and to the end of the hour when no such start is expected, or its moment has come", () => {
    const toTheHour = { title: null, at: at("14:00:00"), leftMs: 2_115_000 };
    expect(aheadOf(view({ hour: hourOf([onAir, next, after]) }), ms("13:24:45"))).toEqual(toTheHour);
    // The ident is due this very second: it is not counted down to any more.
    const due = view({ hour: hourOf([onAir, ident, after]) });
    expect(aheadOf(due, ms("13:30:00"))).toEqual({ title: null, at: at("14:00:00"), leftMs: 1_800_000 });
    // A box that is not heard keeps no promise: only the clock's own.
    const unheard = view({
      box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:20:00"), heard: false, audio: null },
      hour: hourOf([onAir, next, ident]),
    });
    expect(aheadOf(unheard, ms("13:24:45"))).toEqual(toTheHour);
  });

  test("a fixed start of the next hour is counted down to as well", () => {
    const signal = row({ entryId: "ent_20", title: "Time signal", start: "fixed", expectedAt: at("14:00:00") });
    const seen = view({ hour: hourOf([onAir, after]), next: [after, signal] });
    expect(aheadOf(seen, ms("13:58:30"))).toEqual({ title: "Time signal", at: at("14:00:00"), leftMs: 90_000 });
  });
});

describe("the hour as a strip", () => {
  test("has every entry that played, plays or is expected where it lies in the hour, in its colour", () => {
    const rows = [
      row({ state: "played", content: "jingle", startedAt: at("13:00:00"), playedMs: 6_000, expectedAt: null }),
      row({
        state: "played",
        kind: "bulletin",
        content: "news",
        startedAt: at("13:00:06"),
        playedMs: 174_000,
        expectedAt: null,
      }),
      row({ state: "on_air", startedAt: at("13:03:00"), lengthMs: 180_000, expectedAt: null }),
      row({ expectedAt: at("13:06:00"), lengthMs: 360_000 }),
    ];
    expect(hourParts(hourOf(rows))).toEqual([
      { from: 0, to: 6 / 3600, type: "jingles" },
      { from: 6 / 3600, to: 180 / 3600, type: "news" },
      { from: 180 / 3600, to: 360 / 3600, type: "music" },
      { from: 360 / 3600, to: 720 / 3600, type: "music" },
    ]);
  });

  test("leaves out what has no time: passed over, not able to play, in reserve, of unknown length", () => {
    const rows = [
      row({ state: "skipped", expectedAt: null }),
      row({ problem: "no_audio", expectedAt: null }),
      row({ reserve: true, expectedAt: null }),
      row({ lengthMs: null }),
    ];
    expect(hourParts(hourOf(rows))).toEqual([]);
  });

  test("an entry ends where the next one starts: a fixed start cuts what plays before it", () => {
    const rows = [
      row({ expectedAt: at("13:27:00"), lengthMs: 240_000 }),
      row({ content: "jingle", start: "fixed", expectedAt: at("13:30:00"), lengthMs: 5_000 }),
    ];
    const [song, ident] = hourParts(hourOf(rows));
    expect(song).toEqual({ from: 0.45, to: 0.5, type: "music" });
    expect(ident?.from).toBe(0.5);
  });

  test("the moment in the hour never lies outside it", () => {
    const hour = hourOf([]);
    expect(hourShare(hour, ms("13:00:00"))).toBe(0);
    expect(hourShare(hour, ms("13:15:00"))).toBe(0.25);
    // The clock is past the hour a moment before the next answer comes.
    expect(hourShare(hour, ms("14:00:02"))).toBe(1);
    expect(hourShare(hour, ms("12:59:59"))).toBe(0);
  });
});

describe("the wall's lights", () => {
  test("red only while a box that is heard says that something plays", () => {
    expect(onAirLight(view())).toEqual({ live: true, tone: "neutral", word: "ON AIR" });
  });

  test("a box that is not heard is a warning, not dead air; so is a box with nothing on air", () => {
    const unheard = view({
      box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:20:00"), heard: false, audio: null },
    });
    expect(onAirLight(unheard)).toEqual({ live: false, tone: "warning", word: "Box not heard" });
    expect(onAirLight(view({ current: null }))).toEqual({ live: false, tone: "warning", word: "Nothing on air" });
    expect(onAirLight(view({ box: null, current: null }))).toEqual({ live: false, tone: "neutral", word: "No box" });
  });

  test("the alerts' light is as bad as the worst alert that is open, and counts them", () => {
    expect(alertsLight(monitoring())).toEqual({ tone: "ok", word: "No alerts" });
    expect(alertsLight(monitoring({ level: "warning", alerts: [alert()] }))).toEqual({
      tone: "warning",
      word: "1 alert",
    });
    const two = monitoring({ level: "error", alerts: [alert({ id: "alr_02", severity: "error" }), alert()] });
    expect(alertsLight(two)).toEqual({ tone: "error", word: "2 alerts" });
  });

  test("a station nobody has looked at lately is not said to have no alerts", () => {
    const late = monitoring({ level: "unknown", watch: { at: at("12:10:00"), late: true } });
    expect(alertsLight(late)).toEqual({ tone: "neutral", word: "Not looked at lately" });
  });
});

describe("a level on the meter", () => {
  test("stands between the floor, which is empty, and 0 dBFS, which is full", () => {
    expect(levelShare(METER_FLOOR_DBFS)).toBe(0);
    expect(levelShare(0)).toBe(1);
    expect(levelShare(-20)).toBe(0.5);
    expect(levelShare(-12)).toBeCloseTo(0.7, 10);
  });

  test("never outside the meter, however quiet or loud", () => {
    expect(levelShare(-96)).toBe(0);
    expect(levelShare(3)).toBe(1);
  });

  test("the scale runs from the floor to 0 and its ends are the meter's", () => {
    expect(METER_TICKS.map((tick) => tick.label)).toEqual(["-40", "-30", "-20", "-12", "-6", "0"]);
    expect(METER_TICKS.at(0)?.at).toBe(0);
    expect(METER_TICKS.at(-1)?.at).toBe(1);
  });
});

/** The wall's lines for these streams and devices, on the story's clock. */
const read = (streams: Stream[], devices: Device[], seen: OnAir = view()) =>
  readingsOf(seen, streams, devices, ZONE, NOW);

describe("what the station runs on", () => {
  test("is its box on air, its streams as they were last heard and its devices as the box read them", () => {
    expect(read([stream()], [device()])).toEqual({
      readings: [
        { key: "box-box_01", name: "Studio rack", light: { tone: "ok", word: "Heard" }, detail: "Box on air" },
        {
          key: "stream-str_01",
          name: "Main stream",
          light: { tone: "ok", word: "Sound" },
          detail: "Stream · −12.4 dBFS at 13:22",
          level: 0.69,
        },
        {
          key: "device-dev_01",
          name: "UPS under the desk",
          light: { tone: "ok", word: "OK" },
          detail: "UPS (RFC 1628)",
        },
      ],
      more: 0,
    });
  });

  test("a box that is not heard says when it last spoke, and one that never did says so", () => {
    const quiet = view({
      box: { id: "box_01", name: "Studio rack", lastSeenAt: at("13:20:00"), heard: false, audio: null },
    });
    expect(read([], [], quiet).readings).toEqual([
      {
        key: "box-box_01",
        name: "Studio rack",
        light: { tone: "warning", word: "Not heard" },
        detail: "Box on air · last heard 13:20",
      },
    ]);
    const never = view({ box: { id: "box_01", name: "Studio rack", lastSeenAt: null, heard: false, audio: null } });
    expect(read([], [], never).readings[0]?.detail).toBe("Box on air · has not spoken to Tinbox yet");
  });

  test("a station without a box has no line for one", () => {
    expect(read([], [], view({ box: null, current: null }))).toEqual({ readings: [], more: 0 });
  });

  test("a silent stream shows how little was heard; one that is down or not listened to lately shows no level", () => {
    const silent = read([stream({ state: "silent", levelDbfs: -71.3 })], []).readings[1];
    expect(silent).toMatchObject({
      light: { tone: "error", word: "Silent" },
      detail: "Stream · −71.3 dBFS at 13:22",
      level: 0,
    });
    // The level of the last time it was reached says nothing of now.
    const down = read([stream({ state: "down", trouble: "The server refused" })], []).readings[1];
    expect(down).toMatchObject({
      light: { tone: "error", word: "Down" },
      detail: "Stream · listened to at 13:22",
      level: null,
    });
    const stale = read([stream({ state: "unknown" })], []).readings[1];
    expect(stale).toMatchObject({ light: { tone: "neutral", word: "Unknown" }, level: null });
    const never = read([stream({ state: "unknown", checkedAt: null, levelDbfs: null })], []).readings[1];
    expect(never).toMatchObject({ detail: "Stream · not listened to yet", level: null });
  });

  test("a stream Tinbox cannot decode has no meter at all", () => {
    const up = read([stream({ hearsSilence: false, levelDbfs: null })], []).readings[1];
    expect(up?.light).toEqual({ tone: "ok", word: "Up" });
    expect(up !== undefined && "level" in up).toBe(false);
  });

  test("a device is as bad as its worst reading, which is named", () => {
    const onBattery = device({
      readings: [
        reading({ metric: "alarms", label: "alarms", text: "1", level: "warning" }),
        reading({ text: "battery", level: "error" }),
        reading({ metric: "load", label: "load", text: "41 %", level: "ok" }),
      ],
    });
    expect(read([], [onBattery]).readings[1]).toEqual({
      key: "device-dev_01",
      name: "UPS under the desk",
      light: { tone: "error", word: "Error" },
      detail: "Power source: battery",
    });
    const noText = device({ readings: [reading({ text: null, level: "warning" })] });
    expect(read([], [noText]).readings[1]?.detail).toBe("Power source");
  });

  test("a device that does not answer, or of which the box has not told lately, says so", () => {
    expect(read([], [device({ state: "silent" })]).readings[1]?.light).toEqual({ tone: "warning", word: "No answer" });
    expect(read([], [device({ state: "unknown" })]).readings[1]?.light).toEqual({ tone: "neutral", word: "Unknown" });
    // A model Tinbox no longer has a driver for is still a device.
    expect(read([], [device({ model: null })]).readings[1]?.detail).toBe("Studio device");
  });

  test("shows what is not right first when there are more than it has lines for, and says how many it leaves out", () => {
    const streams = [
      stream({ id: "str_01", name: "First" }),
      stream({ id: "str_02", name: "Second" }),
      stream({ id: "str_03", name: "Third", state: "silent", levelDbfs: -80 }),
    ];
    const devices = [
      device({ id: "dev_01", name: "Encoder" }),
      device({ id: "dev_02", name: "Processor" }),
      device({ id: "dev_03", name: "Transmitter" }),
      device({ id: "dev_04", name: "UPS", state: "silent" }),
      device({ id: "dev_05", name: "Link" }),
    ];
    const { readings, more } = read(streams, devices);
    expect(readings.map((one) => one.name)).toEqual(["Studio rack", "Third", "First", "UPS", "Encoder", "Processor"]);
    expect(readings).toHaveLength(1 + WALL_STREAMS + WALL_DEVICES);
    expect(more).toBe(3);
  });
});
