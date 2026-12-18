import type { Alert, Monitoring, Notice } from "../api/monitoring.ts";
import { lastedWords, whenWords } from "./clock.ts";
import { say, type Lang } from "./language.ts";
import { counted } from "./words.ts";

/**
 * What the screens say about alerts beyond the alert's own words, which the API writes. All of
 * it on the station's clock, with the moment given: nothing here reads the time.
 */

/** How the station stands, in a sentence under the light. */
export function standingWords(
  monitoring: Monitoring,
  stationName: string,
  timeZone: string,
  lang: Lang = "en",
): string {
  const now = new Date(monitoring.now);
  const looked =
    monitoring.watch.at === null
      ? say(lang, { en: "Nobody has looked at this station yet.", nl: "Niemand heeft al naar deze zender gekeken." })
      : say(lang, {
          en: `Last looked at ${whenWords(new Date(monitoring.watch.at), timeZone, now, lang)}.`,
          nl: `Laatst bekeken om ${whenWords(new Date(monitoring.watch.at), timeZone, now, lang)}.`,
        });
  if (monitoring.alerts.length > 0) {
    const n = monitoring.alerts.length;
    const wrong = say(lang, {
      en: `${counted(n, "thing is", "things are")} wrong at ${stationName}.`,
      nl: `Er ${n === 1 ? "is 1 probleem" : `zijn ${n} problemen`} bij ${stationName}.`,
    });
    return monitoring.watch.late
      ? say(lang, {
          en: `${wrong} ${looked} That is a while ago, so more may have changed.`,
          nl: `${wrong} ${looked} Dat is al een tijd geleden, dus er kan meer veranderd zijn.`,
        })
      : wrong;
  }
  if (monitoring.level === "unknown") {
    return say(lang, {
      en: `It is not known how ${stationName} stands. ${looked}`,
      nl: `Het is niet bekend hoe ${stationName} ervoor staat. ${looked}`,
    });
  }
  return say(lang, { en: `Nothing is wrong at ${stationName}.`, nl: `Alles is in orde bij ${stationName}.` });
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
export const personWords = (name: string | null, lang: Lang = "en"): string =>
  name ?? say(lang, { en: "someone who has left", nl: "iemand die vertrokken is" });

/** Who said "I have seen it", and when: "Noor, 14:12". Null when nobody has. */
export function seenBy(alert: Alert, timeZone: string, now: Date, lang: Lang = "en"): string | null {
  if (alert.acknowledgedAt === null) return null;
  const who = personWords(alert.acknowledgedBy?.name ?? null, lang);
  return `${who}, ${whenWords(new Date(alert.acknowledgedAt), timeZone, now, lang)}`;
}

/** The same as a sentence of its own: "Seen by Noor, 14:12". */
export function seenWords(alert: Alert, timeZone: string, now: Date, lang: Lang = "en"): string | null {
  const by = seenBy(alert, timeZone, now, lang);
  return by === null ? null : say(lang, { en: `Seen by ${by}`, nl: `Gezien door ${by}` });
}

/** Where an alert stands, in a word or two. */
export function stateWords(alert: Alert, lang: Lang = "en"): string {
  if (alert.state === "open") return say(lang, { en: "Open", nl: "Open" });
  if (alert.state === "recovering") return say(lang, { en: "Looks right again", nl: "Lijkt weer in orde" });
  return alert.resolution === "gone"
    ? say(lang, { en: "Over: no longer watched", nl: "Voorbij: niet meer gevolgd" })
    : say(lang, { en: "Over: it came right again", nl: "Voorbij: het is weer in orde" });
}

/** How long it has been going on, or went on. */
export function lastingWords(alert: Alert, now: Date, lang: Lang = "en"): string {
  const from = new Date(alert.openedAt).getTime();
  const until = alert.resolvedAt === null ? now.getTime() : new Date(alert.resolvedAt).getTime();
  return lastedWords(from, until, lang);
}

const EVENTS = {
  opened: { en: "It started", nl: "Het begon" },
  worse: { en: "It got worse", nl: "Het werd erger" },
  resolved: { en: "It was over", nl: "Het was voorbij" },
} as const satisfies Record<Notice["event"], { en: string; nl: string }>;

/** What a mail about an alert told. */
export const eventWords = (event: Notice["event"], lang: Lang = "en"): string => say(lang, EVENTS[event]);

/** Whether the mail went out. */
export function mailWords(notice: Notice, timeZone: string, now: Date, lang: Lang = "en"): string {
  if (notice.sentAt !== null) {
    const when = whenWords(new Date(notice.sentAt), timeZone, now, lang);
    return say(lang, { en: `Sent ${when}`, nl: `Verstuurd ${when}` });
  }
  return notice.failedAt === null
    ? say(lang, { en: "Waiting to be sent", nl: "Wacht om verstuurd te worden" })
    : say(lang, { en: "Could not be sent", nl: "Kon niet verstuurd worden" });
}
