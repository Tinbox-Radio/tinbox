import type { Alert, Monitoring, Notice } from "../api/monitoring.ts";
import { lastedWords, whenWords } from "./clock.ts";
import { say, type Lang } from "./language.ts";
import { counted } from "./words.ts";

/**
 * What the screens say about alerts beyond the alert's own words, which the API writes. All of
 * it on the station's clock, with the moment given: nothing here reads the time.
 */

/** How the station stands, in a sentence under the light. */
export function standingWords(monitoring: Monitoring, stationName: string, timeZone: string): string {
  const looked =
    monitoring.watch.at === null
      ? "Nobody has looked at this station yet."
      : `Last looked at ${whenWords(new Date(monitoring.watch.at), timeZone, new Date(monitoring.now))}.`;
  if (monitoring.alerts.length > 0) {
    const wrong = `${counted(monitoring.alerts.length, "thing is", "things are")} wrong at ${stationName}.`;
    return monitoring.watch.late ? `${wrong} ${looked} That is a while ago, so more may have changed.` : wrong;
  }
  if (monitoring.level === "unknown") return `It is not known how ${stationName} stands. ${looked}`;
  return `Nothing is wrong at ${stationName}.`;
}

/** What the overview says about a station's alerts: the worst one by its title, and how many more. */
export function alertsWords(monitoring: Monitoring, lang: Lang = "en"): string {
  const [worst] = monitoring.alerts;
  if (worst === undefined) return say(lang, { en: "None", nl: "Geen" });
  const more = monitoring.alerts.length - 1;
  return more === 0
    ? worst.title
    : say(lang, { en: `${worst.title}, and ${more} more`, nl: `${worst.title}, en nog ${more}` });
}

/** The name of someone on record, who may have left since. */
export const personWords = (name: string | null): string => name ?? "someone who has left";

/** Who said "I have seen it", and when: "Noor, 14:12". Null when nobody has. */
export function seenBy(alert: Alert, timeZone: string, now: Date): string | null {
  if (alert.acknowledgedAt === null) return null;
  const who = personWords(alert.acknowledgedBy?.name ?? null);
  return `${who}, ${whenWords(new Date(alert.acknowledgedAt), timeZone, now)}`;
}

/** The same as a sentence of its own: "Seen by Noor, 14:12". */
export function seenWords(alert: Alert, timeZone: string, now: Date): string | null {
  const by = seenBy(alert, timeZone, now);
  return by === null ? null : `Seen by ${by}`;
}

/** Where an alert stands, in a word or two. */
export function stateWords(alert: Alert): string {
  if (alert.state === "open") return "Open";
  if (alert.state === "recovering") return "Looks right again";
  return alert.resolution === "gone" ? "Over: no longer watched" : "Over: it came right again";
}

/** How long it has been going on, or went on. */
export function lastingWords(alert: Alert, now: Date): string {
  const from = new Date(alert.openedAt).getTime();
  const until = alert.resolvedAt === null ? now.getTime() : new Date(alert.resolvedAt).getTime();
  return lastedWords(from, until);
}

const EVENTS: Readonly<Record<Notice["event"], string>> = {
  opened: "It started",
  worse: "It got worse",
  resolved: "It was over",
};

/** What a mail about an alert told. */
export const eventWords = (event: Notice["event"]): string => EVENTS[event];

/** Whether the mail went out. */
export function mailWords(notice: Notice, timeZone: string, now: Date): string {
  if (notice.sentAt !== null) return `Sent ${whenWords(new Date(notice.sentAt), timeZone, now)}`;
  return notice.failedAt === null ? "Waiting to be sent" : "Could not be sent";
}
