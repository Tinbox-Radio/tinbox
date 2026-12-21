/** Without case, accents or spaces around it: "  belgië " and "Belgie" are the same. */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLocaleLowerCase();
}

/**
 * The code of the country a person typed: its name in the page's language as the list has it
 * (in any case, with or without accents) or its two-letter code. Empty is "" (none chosen);
 * anything else is null (not a country of the list).
 */
export function countryTyped(typed: string, countries: readonly (readonly [string, string])[]): string | null {
  const said = plain(typed);
  if (said === "") return "";
  for (const [code, name] of countries) {
    if (plain(name) === said || code.toLocaleLowerCase() === said) return code;
  }
  return null;
}
