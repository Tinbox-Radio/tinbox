import { isApiError } from "../api/client.ts";
import type { Level } from "../api/monitoring.ts";

/** What went wrong, for a person. Never the text of an error that was not written for people. */
export function errorWords(error: unknown): string {
  return isApiError(error) ? error.message : "Something went wrong on this page. Reload it and try again.";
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
