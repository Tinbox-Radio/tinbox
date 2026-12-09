import { wallTime } from "@tinbox/scheduler";
import { AlertDetail, type Severity, type StreamDownReason } from "./model.ts";

/**
 * An alert in words, for the screen and for a notice. Made from the stored facts every time, so
 * the wording can get better without touching what is stored. Times are the station's own.
 */

export interface AlertFacts {
  code: string;
  subjectName: string;
  severity: Severity;
  /** The stored facts, as read; anything this version does not know gets general words. */
  detail: unknown;
}

export interface AlertWords {
  /** One line: what is wrong. */
  title: string;
  /** What is known, and what it means for what listeners hear. */
  text: string;
  /** One line for when it is over. */
  resolved: string;
}

const two = (value: number): string => String(value).padStart(2, "0");

// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]+/g;

/**
 * A name people typed, as one line: a line break in a box's name must never become a line break
 * in a mail's subject, where it would start a header of its own.
 */
export function oneLine(text: string, most = 200): string {
  return text.replaceAll(CONTROL, " ").trim().slice(0, most);
}

/** A moment on the station's clock: "09:55", and with its date unless it is the same day as `now`. */
export function clockTime(at: number, now: number, timeZone: string): string {
  const wall = wallTime(at, timeZone);
  const time = `${two(wall.hour)}:${two(wall.minute)}`;
  return wall.day === wallTime(now, timeZone).day ? time : `${time} on ${wall.day}`;
}

const PLAYS: Record<Extract<AlertDetail, { code: "bulletin_late" }>["plays"], string> = {
  bulletin: "The slot plays the bulletin there is.",
  stale_bulletin: "Unless one arrives, the slot plays the last bulletin there is, however old.",
  item: "Unless one arrives, the slot plays the feed's fallback item.",
  nothing: "Unless one arrives, the slot is skipped.",
};

const DOWN: Record<StreamDownReason, string> = {
  not_allowed: "Its address is not on the public internet, so Tinbox does not listen to it.",
  unreachable: "The stream's server cannot be reached.",
  timeout: "The stream's server takes too long to answer.",
  not_found:
    "The stream's server says there is no stream at this address. That is what a server says while no encoder is sending to it.",
  refused: "The stream's server refuses to play it.",
  no_sound: "The stream's server answers, and then sends no sound.",
  not_a_stream: "The address gives something that is not a stream Tinbox can listen to.",
  bad_response: "The stream's server gives an answer Tinbox does not understand.",
};

/** Why a stream cannot be listened to, in words for whoever looks after it. */
export const downWords = (reason: StreamDownReason | null): string => DOWN[reason ?? "bad_response"];

export function describe(alert: AlertFacts, now: number, timeZone: string): AlertWords {
  const name = oneLine(alert.subjectName);
  const parsed = AlertDetail.safeParse(alert.detail);
  const detail = parsed.success && parsed.data.code === alert.code ? parsed.data : null;
  if (detail === null) {
    return {
      title: `Something is wrong with "${name}"`,
      text: "Tinbox has no more to say about it than that. Look at it in Tinbox.",
      resolved: `"${name}" is in order again`,
    };
  }
  if (detail.code === "box_silent") {
    const which = detail.role === "on_air" ? "the box on air" : "the standby box";
    const heard =
      detail.lastSeenAt === null
        ? "It has not been heard from since it enrolled."
        : `It was last heard from at ${clockTime(detail.lastSeenAt, now, timeZone)}.`;
    return {
      title: `Tinbox does not hear from ${which} "${name}"`,
      text:
        `${heard} A box plays on from its own disk without the internet, so this does not say the ` +
        `station is off the air: it says Tinbox cannot see the box, and that nothing changed in Tinbox since then has reached it.`,
      resolved: `Tinbox hears from ${which} "${name}" again`,
    };
  }
  if (detail.code === "bulletin_late") {
    return {
      title: `No fresh bulletin for "${name}"`,
      text:
        `The bulletin that airs at ${clockTime(detail.airsAt, now, timeZone)} was due by ` +
        `${clockTime(detail.deadline, now, timeZone)} and is not in. ${PLAYS[detail.plays]}`,
      resolved: `A fresh bulletin for "${name}" is in`,
    };
  }
  if (detail.code === "stream_off") {
    // Listened to from outside, the way a listener does: this is what they hear.
    const resolved = `The stream "${name}" can be heard again`;
    if (detail.state === "silent") {
      const level =
        detail.levelDbfs === null ? "there is no signal at all" : `its level is ${Math.round(detail.levelDbfs)} dBFS`;
      return {
        title: `The stream "${name}" is silent`,
        text: `The stream plays, but without sound: ${level}. Whoever listens to it hears nothing.`,
        resolved,
      };
    }
    return {
      title: `The stream "${name}" cannot be heard`,
      text: `${downWords(detail.reason)} Whoever tries to listen to it gets nothing.`,
      resolved,
    };
  }
  return {
    title: `Tinbox cannot read the source of "${name}"`,
    text:
      `The last ${detail.failures} looks at where this feed's bulletin comes from failed.` +
      (detail.error === null ? "" : ` The last one said: ${detail.error}`),
    resolved: `Tinbox reads the source of "${name}" again`,
  };
}
