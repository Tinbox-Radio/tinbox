import type { HourPart, MeterTick } from "@tinbox/ui";
import type { Monitoring } from "../api/monitoring.ts";
import type { OnAir, OnAirRow } from "../api/on-air.ts";
import type { Device, Stream } from "../api/system.ts";
import { whenWords } from "./clock.ts";
import { markOf, rowLengthMs, rowStart, titleWords } from "./on-air-words.ts";
import { deviceWords, labelWords, loudnessWords, streamWords } from "./system-words.ts";
import { say, type Lang } from "./language.ts";
import { counted, levelWords, type LevelWords } from "./words.ts";

/**
 * What the wall screen says: a station's clock, what plays and what comes, and how the station
 * stands, for a screen that hangs in a studio. The box says what plays, the API sets it against
 * the plan and judges what it measures; nothing here decides either. Everything takes the
 * moment as an argument.
 */

const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;

/** As much as two readings of the API's clock may differ before the wall's clock follows the newer one. */
export const CLOCK_SLACK_MS = 500;

/**
 * How far the API's clock is ahead of the browser's, as the wall keeps it. Every answer tells
 * it again, a few milliseconds off each time (the answer was on its way); a clock that followed
 * each of them would now and then show a second twice. So the first telling is kept until one
 * differs by more than the slack: then a clock was set, and the wall goes with it.
 */
export const heldOffset = (held: number | null, toldMs: number): number =>
  held === null || Math.abs(toldMs - held) > CLOCK_SLACK_MS ? toldMs : held;

/** The time until a moment, in whole seconds, as a clock that shows whole seconds counts it down. */
export const untilMs = (at: string, nowMs: number): number =>
  Math.max(0, Math.ceil((Date.parse(at) - nowMs) / SECOND_MS) * SECOND_MS);

/** As many entries as the wall lists as coming. */
export const WALL_COMING = 5;

const isExpected = (row: OnAirRow): boolean => row.state === "queued" && row.expectedAt !== null;

/**
 * Everything that is expected to go on air after the clip that plays, the soonest first: the
 * rest of the hour, and the first entries of the next hour once this one has little left.
 * Nothing is expected of a box that is not heard: what it does now is not known.
 */
export function comingOf(view: OnAir): OnAirRow[] {
  if (view.box?.heard !== true) return [];
  const coming = view.hour.rows.filter(isExpected);
  const listed = new Set(coming.map((row) => row.entryId));
  for (const row of view.next) {
    if (isExpected(row) && (row.entryId === null || !listed.has(row.entryId))) coming.push(row);
  }
  return coming;
}

export interface Ahead {
  /** What starts then; null for the end of the hour. */
  title: string | null;
  at: string;
  leftMs: number;
}

/**
 * What the wall counts down to besides the end of the clip: the next entry that starts at a
 * time of its own (the news, an ident), else the end of the hour.
 */
export function aheadOf(view: OnAir, nowMs: number, lang: Lang = "en"): Ahead {
  const fixed = comingOf(view).find(
    (row) => row.start === "fixed" && row.expectedAt !== null && Date.parse(row.expectedAt) > nowMs,
  );
  if (fixed === undefined || fixed.expectedAt === null) {
    return { title: null, at: view.hour.endsAt, leftMs: untilMs(view.hour.endsAt, nowMs) };
  }
  return { title: titleWords(fixed, lang), at: fixed.expectedAt, leftMs: untilMs(fixed.expectedAt, nowMs) };
}

/**
 * The hour as a strip: every entry that played, plays or is expected to, where it lies in the
 * hour. What has no time (passed over, cannot play, in reserve) has no place; an entry ends
 * where the next one starts, as a fixed start cuts what plays before it.
 */
export function hourParts(hour: OnAir["hour"]): HourPart[] {
  const startsAt = Date.parse(hour.startsAt);
  const placed = hour.rows
    .flatMap((row) => {
      const start = rowStart(row);
      const lengthMs = rowLengthMs(row);
      if (start === null || lengthMs === null) return [];
      const into = Date.parse(start) - startsAt;
      return [{ from: into / HOUR_MS, to: (into + lengthMs) / HOUR_MS, type: markOf(row.content) }];
    })
    .toSorted((one, other) => one.from - other.from);
  return placed.map((part, index) => {
    const next = placed[index + 1];
    return next === undefined ? part : { ...part, to: Math.min(part.to, next.from) };
  });
}

/** How far the hour is at this moment, from 0 to 1. */
export const hourShare = (hour: OnAir["hour"], nowMs: number): number =>
  Math.min(1, Math.max(0, (nowMs - Date.parse(hour.startsAt)) / HOUR_MS));

export interface Light extends LevelWords {
  /** True for the one red light: something is on air, and the box says so now. */
  live: boolean;
}

/**
 * The wall's first light: is the station on air? Red only while a box that is heard says that
 * something plays. A box that is not heard is a warning, not dead air: it plays on from its own
 * disk, and Tinbox does not know what.
 */
export function onAirLight(view: OnAir, lang: Lang = "en"): Light {
  if (view.box === null) return { live: false, tone: "neutral", word: say(lang, { en: "No box", nl: "Geen box" }) };
  if (!view.box.heard) {
    return { live: false, tone: "warning", word: say(lang, { en: "Box not heard", nl: "Box niet gehoord" }) };
  }
  if (view.current === null) {
    return { live: false, tone: "warning", word: say(lang, { en: "Nothing on air", nl: "Niets op antenne" }) };
  }
  return { live: true, tone: "neutral", word: say(lang, { en: "ON AIR", nl: "OP ANTENNE" }) };
}

/** The wall's second light: the station's open alerts, as bad as the worst of them. */
export function alertsLight(monitoring: Monitoring, lang: Lang = "en"): LevelWords {
  const open = monitoring.alerts.length;
  if (open > 0) {
    const worst = monitoring.alerts.some((alert) => alert.severity === "error") ? "error" : "warning";
    return {
      tone: worst,
      word: say(lang, { en: counted(open, "alert", "alerts"), nl: counted(open, "melding", "meldingen") }),
    };
  }
  if (monitoring.level === "unknown") {
    return { tone: "neutral", word: say(lang, { en: "Not looked at lately", nl: "Niet bekeken de laatste tijd" }) };
  }
  return { tone: "ok", word: say(lang, { en: "No alerts", nl: "Geen meldingen" }) };
}

/** The scale of a level meter: from this many dBFS, which is the empty track, up to 0, which is full. */
export const METER_FLOOR_DBFS = -40;

/** Where a level stands on the meter, from 0 to 1. */
export const levelShare = (dbfs: number): number => Math.min(1, Math.max(0, 1 - dbfs / METER_FLOOR_DBFS));

/** The numbers under a level meter. */
export const METER_TICKS: readonly MeterTick[] = [-40, -30, -20, -12, -6, 0].map((dbfs) => ({
  at: levelShare(dbfs),
  label: String(dbfs),
}));

export interface Reading {
  key: string;
  name: string;
  light: LevelWords;
  /** What it is and what was measured or is wrong, in a few words beside its name. */
  detail: string;
  /** Where its level stands on the meter; undefined for what has no level, null for one not measured. */
  level?: number | null;
}

/** The box on air as a line of the wall. */
function boxReading(box: NonNullable<OnAir["box"]>, timeZone: string, now: Date, lang: Lang): Reading {
  const lastHeard =
    box.lastSeenAt === null
      ? say(lang, { en: "has not spoken to Tinbox yet", nl: "heeft Tinbox nog niet gesproken" })
      : say(lang, {
          en: `last heard ${whenWords(new Date(box.lastSeenAt), timeZone, now, lang)}`,
          nl: `laatst gehoord ${whenWords(new Date(box.lastSeenAt), timeZone, now, lang)}`,
        });
  const onAir = say(lang, { en: "Box on air", nl: "Box op antenne" });
  return {
    key: `box-${box.id}`,
    name: box.name,
    light: box.heard
      ? { tone: "ok", word: say(lang, { en: "Heard", nl: "Gehoord" }) }
      : { tone: "warning", word: say(lang, { en: "Not heard", nl: "Niet gehoord" }) },
    detail: box.heard ? onAir : `${onAir} · ${lastHeard}`,
  };
}

/** A public stream as a line of the wall: how the last look found it, with its level and when that was. */
function streamReading(stream: Stream, timeZone: string, now: Date, lang: Lang): Reading {
  const when = stream.checkedAt === null ? null : whenWords(new Date(stream.checkedAt), timeZone, now, lang);
  // A stream that could not be reached was not measured, and what was measured long ago says nothing of now.
  const level = stream.state === "ok" || stream.state === "silent" ? stream.levelDbfs : null;
  let heard = say(lang, { en: "not listened to yet", nl: "nog niet beluisterd" });
  if (when !== null) {
    heard =
      level === null
        ? say(lang, { en: `listened to at ${when}`, nl: `beluisterd om ${when}` })
        : say(lang, { en: `${loudnessWords(level)} at ${when}`, nl: `${loudnessWords(level)} om ${when}` });
  }
  return {
    key: `stream-${stream.id}`,
    name: stream.name,
    light: streamWords(stream, lang),
    detail: `Stream · ${heard}`,
    // A stream Tinbox cannot decode has no level to show, now or ever.
    ...(stream.hearsSilence === false ? {} : { level: level === null ? null : levelShare(level) }),
  };
}

const WORSE: Readonly<Record<string, number>> = { error: 2, warning: 1 };

/** A studio device as a line of the wall: as bad as its worst reading, which is named. */
function deviceReading(device: Device, lang: Lang): Reading {
  const base = { key: `device-${device.id}`, name: device.name };
  const model = device.model ?? say(lang, { en: "Studio device", nl: "Studiotoestel" });
  if (device.state !== "answers") return { ...base, light: deviceWords(device, lang), detail: model };
  const worst = device.readings
    .filter((reading) => reading.level === "warning" || reading.level === "error")
    .toSorted((one, other) => (WORSE[other.level] ?? 0) - (WORSE[one.level] ?? 0))[0];
  if (worst === undefined) return { ...base, light: { tone: "ok", word: "OK" }, detail: model };
  const label = labelWords(worst.label);
  return {
    ...base,
    light: levelWords(worst.level, lang),
    detail: worst.text === null ? label : `${label}: ${worst.text}`,
  };
}

/** As many streams and as many devices as the wall has lines for; the Devices screen has them all. */
export const WALL_STREAMS = 2;
export const WALL_DEVICES = 3;

/**
 * What the station runs on, line by line: its box on air, the public streams as they were last
 * heard and the studio devices as the box last read them. What is not right comes first among
 * its kind, so that a wall with more streams or devices than lines shows the ones to look at.
 */
export function readingsOf(
  view: OnAir,
  streams: readonly Stream[],
  devices: readonly Device[],
  timeZone: string,
  now: Date,
  lang: Lang = "en",
): { readings: Reading[]; more: number } {
  const badFirst = (lines: Reading[]): Reading[] =>
    lines
      .map((line, index) => ({ line, index }))
      .toSorted(
        (one, other) =>
          Number(other.line.light.tone !== "ok") - Number(one.line.light.tone !== "ok") || one.index - other.index,
      )
      .map(({ line }) => line);
  const ofStreams = badFirst(streams.map((stream) => streamReading(stream, timeZone, now, lang)));
  const ofDevices = badFirst(devices.map((device) => deviceReading(device, lang)));
  const readings = [
    ...(view.box === null ? [] : [boxReading(view.box, timeZone, now, lang)]),
    ...ofStreams.slice(0, WALL_STREAMS),
    ...ofDevices.slice(0, WALL_DEVICES),
  ];
  return {
    readings,
    more: Math.max(0, ofStreams.length - WALL_STREAMS) + Math.max(0, ofDevices.length - WALL_DEVICES),
  };
}
