import { isApiError } from "../api/client.ts";
import type { NotPlayable } from "../api/library.ts";
import type { Level } from "../api/monitoring.ts";
import { say, type Lang, type Said } from "./language.ts";

const SIGN_IN_FIRST: Said = { en: "Sign in first.", nl: "Meld je eerst aan." };
const NOT_ALLOWED: Said = { en: "Your role does not allow this.", nl: "Je rol laat dit niet toe." };
const NOT_THERE: Said = {
  en: "This does not exist, or you may not see it.",
  nl: "Dit bestaat niet, of je mag het niet zien.",
};

/** What the page itself says when a call goes wrong (the API's own words come in its reply). */
const CLIENT_WORDS: Readonly<Record<string, Said>> = {
  unreachable: {
    en: "Tinbox cannot be reached. Check the connection and try again.",
    nl: "Tinbox is niet bereikbaar. Controleer de verbinding en probeer opnieuw.",
  },
  unreadable_reply: {
    en: "Tinbox answered in a way this page does not understand. Reload the page.",
    nl: "Tinbox antwoordde op een manier die deze pagina niet begrijpt. Laad de pagina opnieuw.",
  },
  unauthenticated: SIGN_IN_FIRST,
  forbidden: NOT_ALLOWED,
  not_found: NOT_THERE,
  invalid_request: { en: "The request is not valid.", nl: "Het verzoek is niet geldig." },
};

const STATUS_WORDS: Readonly<Record<number, Said>> = {
  401: SIGN_IN_FIRST,
  403: NOT_ALLOWED,
  404: NOT_THERE,
  413: { en: "This is too large to send.", nl: "Dit is te groot om te versturen." },
  429: {
    en: "That was tried too often. Wait a minute and try again.",
    nl: "Dat werd te vaak geprobeerd. Wacht een minuut en probeer opnieuw.",
  },
};

const statusWords = (status: number): Said =>
  STATUS_WORDS[status] ??
  (status >= 500
    ? {
        en: "Something went wrong on our side. Try again in a moment.",
        nl: "Er ging bij ons iets mis. Probeer het zo meteen opnieuw.",
      }
    : { en: "Tinbox could not do this.", nl: "Tinbox kon dit niet doen." });

/**
 * What went wrong, for a person. Never the text of an error that was not written for people.
 * The API says its refusals in the language the page asks for (`accept-language`); what the
 * page says itself, and what the sign-in paths answer, is said here.
 */
export function errorWords(error: unknown, lang: Lang = "en"): string {
  if (!isApiError(error)) {
    return say(lang, {
      en: "Something went wrong on this page. Reload it and try again.",
      nl: "Er ging iets mis op deze pagina. Laad ze opnieuw en probeer nog eens.",
    });
  }
  const own = CLIENT_WORDS[error.code];
  if (own !== undefined) return say(lang, own);
  // The sign-in paths' codes are in capitals, and their words are for developers.
  if (error.code === "unexpected" || /^[A-Z_]+$/.test(error.code)) return say(lang, statusWords(error.status));
  return error.message;
}

/**
 * What the API said is wrong with one field of what was sent; null when it said nothing of it.
 * Only for a field whose refusals the API words for people (a stream's address): a field it
 * checks by shape alone is checked on the screen before it is sent.
 */
export function issueWords(error: unknown, path: string): string | null {
  return isApiError(error) ? (error.issues.find((issue) => issue.path === path)?.message ?? null) : null;
}

/** What went wrong with signing in. A wrong password and an unknown address read alike. */
export function signInWords(error: unknown, lang: Lang = "en"): string {
  if (isApiError(error) && error.code === "INVALID_EMAIL_OR_PASSWORD") {
    return say(lang, {
      en: "That address and password do not go together.",
      nl: "Dat adres en dat wachtwoord horen niet bij elkaar.",
    });
  }
  return errorWords(error, lang);
}

/** Does this refusal say the link (of a password reset) is used up or too old? */
export const isDeadLink = (error: unknown): boolean => isApiError(error) && error.code === "INVALID_TOKEN";

export interface LevelWords {
  tone: "ok" | "warning" | "error" | "neutral";
  word: string;
}

const LEVELS: Readonly<Record<Level, { tone: LevelWords["tone"]; word: Said }>> = {
  ok: { tone: "ok", word: { en: "OK", nl: "OK" } },
  warning: { tone: "warning", word: { en: "Warning", nl: "Waarschuwing" } },
  error: { tone: "error", word: { en: "Error", nl: "Fout" } },
  unknown: { tone: "neutral", word: { en: "Unknown", nl: "Onbekend" } },
};

/** A health light as a badge: its colour and its one word. */
export const levelWords = (level: Level, lang: Lang = "en"): LevelWords => ({
  tone: LEVELS[level].tone,
  word: say(lang, LEVELS[level].word),
});

/** "1 alert", "3 alerts": a count with its noun. */
/** The button that leaves a form or a question without changing anything. */
export const LEAVE_IT: Said = { en: "Leave it as it is", nl: "Laat het zoals het is" };

export const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Things in a row, as a sentence names them: "Ada", "Ada and Bo", "Ada, Bo and Cy". */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

const NOT_PLAYABLE_SAID: Readonly<Record<NotPlayable, { badge: Said; said: Said }>> = {
  archived: {
    badge: { en: "Archived", nl: "Gearchiveerd" },
    said: { en: "it is archived in the library", nl: "het is gearchiveerd in de bibliotheek" },
  },
  no_audio: {
    badge: { en: "No audio", nl: "Geen audio" },
    said: { en: "no audio is stored for it", nl: "er is geen audio voor bewaard" },
  },
  bad_file: {
    badge: { en: "Bad file", nl: "Slecht bestand" },
    said: { en: "its file cannot be played", nl: "het bestand kan niet gespeeld worden" },
  },
  no_length: {
    badge: { en: "No length", nl: "Geen lengte" },
    said: { en: "its cue points leave nothing to play", nl: "de cuepunten laten niets over om te spelen" },
  },
  unknown_item: {
    badge: { en: "Item gone", nl: "Item weg" },
    said: { en: "it is no longer in the library", nl: "het staat niet meer in de bibliotheek" },
  },
};

/** Why an item cannot go on air as it is, as a badge and as the end of a sentence. */
export const notPlayableWords = (reason: NotPlayable, lang: Lang): { badge: string; said: string } => ({
  badge: say(lang, NOT_PLAYABLE_SAID[reason].badge),
  said: say(lang, NOT_PLAYABLE_SAID[reason].said),
});

/** The words of the screens that speak English alone still; `notPlayableWords` replaces it screen by screen. */
export const NOT_PLAYABLE: Readonly<Record<NotPlayable, { badge: string; said: string }>> = {
  archived: { badge: "Put away", said: "it is put away in the library" },
  no_audio: { badge: "No audio", said: "no audio is stored for it" },
  bad_file: { badge: "Bad file", said: "its file cannot be played" },
  no_length: { badge: "No length", said: "its cue points leave nothing to play" },
  unknown_item: { badge: "Item gone", said: "it is no longer in the library" },
};
