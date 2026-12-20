import { en, type Messages } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { nl } from "./nl.ts";

/** A language the app itself speaks: the pictures of the app are taken in one of these. */
export type AppLang = "en" | "nl";

export interface Locale {
  /** The first part of every address in this language (`/nl/pricing/`). */
  code: string;
  /** Its own name for itself, in the language menu. */
  name: string;
  /** For `<html lang>`, `hreflang` and every number and price on the page. */
  tag: string;
  /**
   * The language the app's pictures and clips are shown in: the app's own where it speaks
   * this one, else English. When the app learns this language, say so here and run
   * `bun run --filter @tinbox/www media`.
   */
  appLang: AppLang;
  messages: Messages;
}

/**
 * Every language of the website, the first one being where a browser that asks for none of
 * them is sent. Adding one: copy `en.ts` to `<code>.ts`, translate it (the type check says what
 * is missing), and add a line here. Nothing else changes: every page is made in every language.
 */
export const LOCALES: readonly Locale[] = [
  { code: "en", name: "English", tag: "en", appLang: "en", messages: en },
  { code: "nl", name: "Nederlands", tag: "nl-BE", appLang: "nl", messages: nl },
  { code: "fr", name: "Français", tag: "fr-BE", appLang: "en", messages: fr },
  { code: "es", name: "Español", tag: "es", appLang: "en", messages: es },
];

/** The language of a code, or the first one for a code the site does not have. */
export function localeOf(code: string): Locale {
  const found = LOCALES.find((locale) => locale.code === code) ?? LOCALES[0];
  if (found === undefined) throw new Error("the site has no language");
  return found;
}

/** The languages the app's pictures are needed in. */
export const APP_LANGS: readonly AppLang[] = [...new Set(LOCALES.map((locale) => locale.appLang))];

export type { Messages };
