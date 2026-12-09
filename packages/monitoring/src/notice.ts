import { SEVERITIES, type Severity } from "./model.ts";
import { clockTime, describe, oneLine, type AlertFacts } from "./words.ts";

/**
 * Who is told about an alert, and in which words.
 */

/** What a notice says happened. `worse`: an open warning became an error. */
export const NOTICE_EVENTS = ["opened", "worse", "resolved"] as const;
export type NoticeEvent = (typeof NOTICE_EVENTS)[number];

export interface Recipient {
  userId: string;
  /** The mildest alert this person wants to hear about. */
  minSeverity: Severity;
}

/**
 * The people to tell about an alert of this severity, each once. For an alert that is over, pass
 * the worst it has been: whoever was told it began is told it ended.
 */
export function whoToTell(recipients: readonly Recipient[], severity: Severity): string[] {
  const level = SEVERITIES.indexOf(severity);
  const told = new Set<string>();
  for (const recipient of recipients) {
    if (SEVERITIES.indexOf(recipient.minSeverity) <= level) told.add(recipient.userId);
  }
  return [...told];
}

/**
 * A station's recipients. While nobody chose any, the organisation's owners and the station's
 * admins hear about everything: an alert nobody gets is worth nothing.
 */
export function recipientsOf(chosen: readonly Recipient[], fallback: readonly string[]): Recipient[] {
  if (chosen.length > 0) return [...chosen];
  return [...new Set(fallback)].map((userId) => ({ userId, minSeverity: "warning" }));
}

export interface NoticeInput {
  event: NoticeEvent;
  alert: AlertFacts & { openedAt: number };
  station: { name: string; timeZone: string };
  /** When the event happened. */
  at: number;
  /** Where people open Tinbox. */
  link: string;
}

export interface NoticeText {
  subject: string;
  text: string;
}

const LABEL: Record<Severity, string> = { warning: "Warning", error: "Error" };
/** A subject line longer than this is cut: mail programs show far less. */
const SUBJECT_MOST = 250;

/** The words of a notice, short enough to read on a lock screen. */
export function noticeText(input: NoticeInput): NoticeText {
  const { alert, at } = input;
  const station = { name: oneLine(input.station.name), timeZone: input.station.timeZone };
  const words = describe(alert, at, station.timeZone);
  const when = clockTime(at, at, station.timeZone);
  if (input.event === "resolved") {
    return {
      subject: oneLine(`[${station.name}] Over: ${words.resolved}`, SUBJECT_MOST),
      text: [
        `${words.resolved}, at ${when} (${station.timeZone}).`,
        `It began at ${clockTime(alert.openedAt, at, station.timeZone)}: ${words.title}.`,
        "",
        input.link,
      ].join("\n"),
    };
  }
  const opening = input.event === "worse" ? `This was a warning and is now an error (${when}).` : null;
  return {
    subject: oneLine(`[${station.name}] ${LABEL[alert.severity]}: ${words.title}`, SUBJECT_MOST),
    text: [
      `${words.title}.`,
      words.text,
      ...(opening === null ? [] : [opening]),
      "",
      `${station.name}, ${when} (${station.timeZone})`,
      input.link,
    ].join("\n"),
  };
}
