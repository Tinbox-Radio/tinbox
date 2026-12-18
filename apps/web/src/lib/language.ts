/**
 * The languages the web app speaks, and how a sentence is said in the one a person reads.
 *
 * Every word a person reads is written in every language, side by side, where it is used:
 * `say(lang, { en: "Late", nl: "Te laat" })`. A language added here makes every sentence
 * without it a type error, so none can be forgotten. Which word stands for which idea is fixed
 * in `glossary.ts`, and its test keeps the screens to it.
 *
 * Nothing here reads the browser: the language is an input, like the time.
 */

/** The languages Tinbox speaks; the API's `LANGUAGES` (auth_user.language) holds the same. */
export const LANGUAGES = ["en", "nl"] as const;
export type Lang = (typeof LANGUAGES)[number];

/** One thing said in every language. */
export type Said = Readonly<Record<Lang, string>>;

/** One thing said in the language read. */
export const say = (lang: Lang, said: Said): string => said[lang];

/** The way dates and numbers are written in each language: Dutch as it is in Belgium. */
export const LOCALES: Readonly<Record<Lang, string>> = { en: "en-GB", nl: "nl-BE" };

/** Each language by its own name, as a person who reads it looks for it. */
export const LANGUAGE_NAMES: Readonly<Record<Lang, string>> = { en: "English", nl: "Nederlands" };

export const isLang = (value: unknown): value is Lang => LANGUAGES.some((one) => one === value);

/**
 * The language for someone who has not chosen one: the first of the browser's languages that
 * Tinbox speaks ("nl-BE" and "nl" are Dutch), else English.
 */
export function browserLang(preferred: readonly string[]): Lang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (isLang(base)) return base;
  }
  return "en";
}

/** Things in a row, as a sentence names them: "Ada, Bo and Cy" / "Ada, Bo en Cy". */
export function listed(lang: Lang, names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  const and = say(lang, { en: "and", nl: "en" });
  return `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1) ?? ""}`;
}

/** A whole number as the language writes it: "1,234" / "1.234". */
export const numberWords = (lang: Lang, value: number): string => value.toLocaleString(LOCALES[lang]);
