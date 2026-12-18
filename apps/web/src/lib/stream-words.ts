import type { Stream } from "../api/system.ts";
import type { Asked } from "./box-words.ts";
import { counted } from "./words.ts";
import { say, type Lang } from "./language.ts";

/**
 * What the settings say about a station's public streams as things to set up: what is wrong
 * with what a person typed before it is sent, what a change sends, and what is asked before the
 * listening ends. The API is the judge of an address (it also refuses one inside a private
 * network); how a stream fares is told with the Devices screen's words (`system-words.ts`).
 */

/** The longest name and address the API takes for a stream. */
export const STREAM_NAME_MAX = 80;
export const ADDRESS_MAX = 2000;

/** What is wrong with a name for a stream; null when it will do. */
export function streamNameProblem(typed: string, lang: Lang = "en"): string | null {
  const name = typed.trim();
  if (name === "") return say(lang, { en: "Give the stream a name.", nl: "Geef de stream een naam." });
  return name.length > STREAM_NAME_MAX
    ? say(lang, {
        en: `A name is ${STREAM_NAME_MAX} characters at most.`,
        nl: `Een naam is hoogstens ${STREAM_NAME_MAX} tekens lang.`,
      })
    : null;
}

const parsed = (text: string): URL | null => (URL.canParse(text) ? new URL(text) : null);

/** What is wrong with an address for a stream, as far as it shows without asking; null when it will do. */
export function addressProblem(typed: string, lang: Lang = "en"): string | null {
  const text = typed.trim();
  if (text === "")
    return say(lang, {
      en: "Give the address listeners open to hear the stream.",
      nl: "Geef het adres dat luisteraars openen om de stream te horen.",
    });
  if (text.length > ADDRESS_MAX)
    return say(lang, {
      en: `An address is ${ADDRESS_MAX} characters at most.`,
      nl: `Een adres is hoogstens ${ADDRESS_MAX} tekens lang.`,
    });
  const url = parsed(text);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
    return say(lang, {
      en: "An address starts with http:// or https://.",
      nl: "Een adres begint met http:// of https://.",
    });
  }
  if (url.username !== "" || url.password !== "") {
    return say(lang, {
      en: "Leave the name and password out: a public stream has none.",
      nl: "Laat de naam en het wachtwoord weg: een publieke stream heeft er geen.",
    });
  }
  return null;
}

/** An address as the API keeps it: `https://x.test` and `https://x.test/` are the same one. */
const kept = (address: string): string => parsed(address.trim())?.href ?? address.trim();

export interface StreamChange {
  name?: string;
  url?: string;
}

/** What a change to a stream sends: only what differs from how it stands; null when nothing does. */
export function streamChange(
  stream: Pick<Stream, "name" | "url">,
  typed: { name: string; url: string },
): StreamChange | null {
  const change: StreamChange = {};
  if (typed.name.trim() !== stream.name) change.name = typed.name.trim();
  if (kept(typed.url) !== kept(stream.url)) change.url = typed.url.trim();
  return change.name === undefined && change.url === undefined ? null : change;
}

/** The streams in a line: "2 streams · 1 is not well". */
export function streamsWords(streams: readonly Stream[], lang: Lang = "en"): string {
  const wrong = streams.filter((stream) => stream.state === "down" || stream.state === "silent").length;
  const count = counted(streams.length, "stream", "streams");
  if (wrong === 0) return count;
  return say(lang, {
    en: `${count} · ${wrong} ${wrong === 1 ? "is" : "are"} not well`,
    nl: `${count} · ${wrong} ${wrong === 1 ? "doet" : "doen"} het niet goed`,
  });
}

/** What is said of a stream that has no look to show: null once it was listened to lately. */
export function unheardWords(stream: Pick<Stream, "state" | "checkedAt">, lang: Lang = "en"): string | null {
  if (stream.state !== "unknown") return null;
  return stream.checkedAt === null
    ? say(lang, {
        en: "Tinbox has not listened to it yet. It does within half a minute, and at once when asked.",
        nl: "Tinbox heeft er nog niet naar geluisterd. Dat gebeurt binnen een halve minuut, en meteen als je erom vraagt.",
      })
    : say(lang, {
        en: "Tinbox has not listened to it lately, so nothing can be said of it now.",
        nl: "Tinbox heeft er de laatste tijd niet naar geluisterd, dus er valt nu niets over te zeggen.",
      });
}

/** What a person is asked before Tinbox stops listening to a stream. */
export const stopWords = (stream: Pick<Stream, "name">, lang: Lang = "en"): Asked => ({
  question: say(lang, { en: `Stop listening to ${stream.name}?`, nl: `Stoppen met luisteren naar ${stream.name}?` }),
  said: say(lang, {
    en: "Tinbox no longer listens to it, and it leaves the Devices screen. An alert that is open about it ends. To listen again, add it again.",
    nl: "Tinbox luistert er niet meer naar, en ze verdwijnt van het scherm Toestellen. Een open melding erover eindigt. Voeg ze opnieuw toe om weer te luisteren.",
  }),
  yes: say(lang, { en: "Stop listening", nl: "Stoppen met luisteren" }),
  doing: say(lang, { en: "Stopping…", nl: "Stoppen…" }),
});
