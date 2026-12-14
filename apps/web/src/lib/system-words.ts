import type { Alert, Level } from "../api/monitoring.ts";
import type { Box, Device, Stream, StreamFormat } from "../api/system.ts";
import { levelWords, type LevelWords } from "./words.ts";

/**
 * What the Devices screen says about boxes, streams and studio devices. The box measures and
 * the API judges: nothing here holds a limit. A thing stands as the alerts about it say, and a
 * number is shown as it was told.
 */

/** A size for people: "182 GB", "640 MB". In thousands, the way a disk is sold and an alert says it. */
export function sizeWords(bytes: number): string {
  if (bytes >= 999.5e9) return `${(bytes / 1e12).toFixed(bytes < 9.95e12 ? 1 : 0)} TB`;
  if (bytes >= 999.5e6) return `${(bytes / 1e9).toFixed(bytes < 9.95e9 ? 1 : 0)} GB`;
  return `${Math.max(0, Math.round(bytes / 1e6))} MB`;
}

/** How much is left of how much: "182 GB free of 256 GB". Null when the box did not tell what is left. */
export function freeWords(freeBytes: number | null, totalBytes: number | null): string | null {
  if (freeBytes === null) return null;
  const free = `${sizeWords(freeBytes)} free`;
  return totalBytes === null ? free : `${free} of ${sizeWords(totalBytes)}`;
}

/** A number with a minus sign that is one: "−12.4", never "-12.4". */
const signed = (value: number, decimals: number): string => {
  const digits = Math.abs(value).toFixed(decimals);
  // What rounds to nothing has no sign.
  return value < 0 && Number(digits) !== 0 ? `−${digits}` : digits;
};

/** "48 °C". */
export const temperatureWords = (celsius: number): string => `${signed(celsius, 0)} °C`;

/** The machine's load over the last minute, as the machine says it: "0.42". */
export const loadWords = (load: number): string => load.toFixed(2);

/**
 * The sound cards a box plays out of. A box takes a card on USB and no other, so one card is
 * said as where it is; several are counted, because which of them it plays out of is not told.
 */
export function soundCardWords(count: number): string {
  const cards = Math.floor(count);
  if (cards < 1) return "None";
  return cards === 1 ? "On USB" : `${cards} on USB`;
}

/**
 * How much of the audio a box plays is on it: "312 of 840 files here" while it fetches (a
 * day plays once all its files are there), "All 840 files here" once it has them.
 */
export function audioFilesWords(wanted: number | null, missing: number | null): string | null {
  if (wanted === null || missing === null) return null;
  const all = Math.max(wanted, missing);
  if (missing <= 0) return `All ${String(all)} files here`;
  return `${String(all - missing)} of ${String(all)} files here`;
}

/** A box that says nothing for this long while it puts a system on is taken to be starting again. */
export const RESTART_AFTER_MS = 30_000;

/**
 * Where a box is with a new system, in a line: fetching it (how much is here), here and waiting,
 * being put on or starting again from it, on trial, or given up. Null when nothing is under way:
 * also once the trial kept it, when the box's system says which it is.
 */
export function systemUpdateWords(box: Pick<Box, "systemUpdate" | "lastSeenAt" | "state">, now: Date): string | null {
  const update = box.systemUpdate;
  if (update === null || box.state === "revoked") return null;
  const system = update.version === null ? "the new system" : `system ${update.version}`;
  const Of = system.replace(/^\p{Ll}/u, (first) => first.toUpperCase());
  switch (update.step) {
    case "fetching": {
      if (update.bytesHere === null || update.bytes === null || update.bytes <= 0) return `Fetching ${system}`;
      const part = Math.min(100, Math.floor((100 * update.bytesHere) / update.bytes));
      return `Fetching ${system}: ${sizeWords(update.bytesHere)} of ${sizeWords(update.bytes)} (${String(part)}%)`;
    }
    case "waiting":
      return `${Of} is on the box and waits for its moment`;
    case "installing": {
      const heard = box.lastSeenAt === null ? null : Date.parse(box.lastSeenAt);
      if (heard !== null && now.getTime() - Math.max(heard, Date.parse(update.at)) > RESTART_AFTER_MS) {
        return `Starting again from ${system}`;
      }
      return `Putting ${system} on; then the box starts again from it`;
    }
    case "on_trial":
      return `On trial on ${system}: kept once it has played for a minute and reached Tinbox`;
    case "kept":
      return null;
    case "given_up":
      return `${Of} did not work; the box went back to the system it had`;
    default:
      return null;
  }
}

/** How loud, in dBFS: "−12.4 dBFS". */
export const loudnessWords = (dbfs: number): string => `${signed(dbfs, 1)} dBFS`;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * How far a box's clock is from Tinbox's: "0.3 s ahead", "42 s behind", "3 min ahead". The
 * number as measured; whether it is too far is the alert's to say.
 */
export function clockWords(offsetMs: number): string {
  const off = Math.abs(offsetMs);
  if (off < 50) return "The same as Tinbox's";
  const side = offsetMs > 0 ? "ahead" : "behind";
  if (off < 10 * SECOND_MS) return `${(off / SECOND_MS).toFixed(1)} s ${side}`;
  if (off < 2 * MINUTE_MS) return `${Math.round(off / SECOND_MS)} s ${side}`;
  if (off < 2 * HOUR_MS) return `${Math.round(off / MINUTE_MS)} min ${side}`;
  if (off < 2 * DAY_MS) return `${Math.round(off / HOUR_MS)} h ${side}`;
  return `${Math.round(off / DAY_MS)} days ${side}`;
}

const ROLES: Readonly<Record<Box["role"], string>> = { on_air: "On air", standby: "Standby" };

/** What a box is for. */
export const roleWords = (role: Box["role"]): string => ROLES[role];

/** The open alerts about one box, stream or device. */
export const alertsAbout = (alerts: readonly Alert[], kind: string, id: string): Alert[] =>
  alerts.filter((alert) => alert.subject.kind === kind && alert.subject.id === id);

/**
 * How something stands by the alerts open about it: as bad as the worst of them. With none open
 * it is right, unless nobody has looked at the station lately (`late`): then it is not known.
 */
export function standingOf(about: readonly Alert[], late: boolean): Level {
  if (about.some((alert) => alert.severity === "error")) return "error";
  if (about.length > 0) return "warning";
  return late ? "unknown" : "ok";
}

/** A box's light. A box that never enrolled, or whose access is taken away, is not watched at all. */
export function boxWords(box: Box, standing: Level): LevelWords {
  if (box.state === "pending") return { tone: "neutral", word: "Waiting to enrol" };
  if (box.state === "revoked") return { tone: "neutral", word: "Access taken away" };
  return levelWords(standing);
}

/**
 * A stream's light: what the last look at it found. One bad look shows here at once; whether it
 * is an alert yet is told beside it.
 */
export function streamWords(stream: Stream): LevelWords {
  if (stream.state === "silent") return { tone: "error", word: "Silent" };
  if (stream.state === "down") return { tone: "error", word: "Down" };
  if (stream.state === "unknown") return { tone: "neutral", word: "Unknown" };
  // A stream Tinbox cannot decode is known to be up, and no more than that.
  return { tone: "ok", word: stream.hearsSilence === false ? "Up" : "Sound" };
}

const CODECS: Readonly<Record<string, string>> = {
  mp3: "MP3",
  mp2: "MP2",
  aac: "AAC",
  flac: "FLAC",
  vorbis: "Vorbis",
  opus: "Opus",
};

const CHANNELS: Readonly<Record<number, string>> = { 1: "mono", 2: "stereo" };

/** How a stream is coded, as far as it was heard: "MP3, 192 kbps, 44.1 kHz, stereo". Null when nothing is known. */
export function formatWords(format: StreamFormat | null): string | null {
  if (format === null) return null;
  const parts: string[] = [];
  const codec = format.codec ?? format.contentType;
  if (codec !== null) parts.push(CODECS[codec.toLowerCase()] ?? codec);
  if (format.bitrateKbps !== null) parts.push(`${Math.round(format.bitrateKbps)} kbps`);
  if (format.sampleRate !== null) parts.push(`${Number((format.sampleRate / 1000).toFixed(2))} kHz`);
  if (format.channels !== null) parts.push(CHANNELS[format.channels] ?? `${format.channels} channels`);
  return parts.length === 0 ? null : parts.join(", ");
}

/** A driver names a reading in the middle of a sentence ("power source"); as a label it starts with a capital. */
export const labelWords = (label: string): string => label.replace(/^\p{Ll}/u, (first) => first.toUpperCase());

/** A studio device's light: does it answer the box? */
export function deviceWords(device: Device): LevelWords {
  if (device.state === "answers") return { tone: "ok", word: "Answers" };
  if (device.state === "silent") return { tone: "warning", word: "No answer" };
  return { tone: "neutral", word: "Unknown" };
}
