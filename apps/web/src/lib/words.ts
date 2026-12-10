import { isApiError } from "../api/client.ts";
import type { Level } from "../api/monitoring.ts";

/** What went wrong, for a person. Never the text of an error that was not written for people. */
export function errorWords(error: unknown): string {
  return isApiError(error) ? error.message : "Something went wrong on this page. Reload it and try again.";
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
export function signInWords(error: unknown): string {
  if (isApiError(error) && error.code === "INVALID_EMAIL_OR_PASSWORD") {
    return "That address and password do not go together.";
  }
  return errorWords(error);
}

/** Does this refusal say the link (of a password reset) is used up or too old? */
export const isDeadLink = (error: unknown): boolean => isApiError(error) && error.code === "INVALID_TOKEN";

export interface LevelWords {
  tone: "ok" | "warning" | "error" | "neutral";
  word: string;
}

const LEVELS: Readonly<Record<Level, LevelWords>> = {
  ok: { tone: "ok", word: "OK" },
  warning: { tone: "warning", word: "Warning" },
  error: { tone: "error", word: "Error" },
  unknown: { tone: "neutral", word: "Unknown" },
};

/** A health light as a badge: its colour and its one word. */
export const levelWords = (level: Level): LevelWords => LEVELS[level];

/** "1 alert", "3 alerts": a count with its noun. */
export const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Things in a row, as a sentence names them: "Ada", "Ada and Bo", "Ada, Bo and Cy". */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** Why a library item cannot go on air as it is: the judgement a day's log is made with. */
export type NotPlayable = "no_audio" | "bad_file" | "no_length" | "unknown_item";

/** That judgement as a badge and as the end of a sentence. */
export const NOT_PLAYABLE: Readonly<Record<NotPlayable, { badge: string; said: string }>> = {
  no_audio: { badge: "No audio", said: "no audio is stored for it" },
  bad_file: { badge: "Bad file", said: "its file cannot be played" },
  no_length: { badge: "No length", said: "its cue points leave nothing to play" },
  unknown_item: { badge: "Item gone", said: "it is no longer in the library" },
};
