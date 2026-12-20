/**
 * The prices on the pricing page, in euro, without VAT. Every language shows these numbers:
 * change one here and every page follows. (Proposed in "Tinbox: pricing, go-to-market and
 * name", 9 Dec 2026.)
 */
export const PRICES = {
  /** A station a month. */
  station: 149,
  /** A station a year, paid at once. */
  stationYearly: 1490,
  /** A founding station a month, for three years: the first ten stations. */
  founding: 89,
  /** A station a month with the box, over 36 months. */
  withBox: 179,
  /** The box, bought. */
  box: 890,
  /** Each station more of the same organisation, a month. */
  extraStation: 99,
  /** Moving a station's library, clocks and ads over. */
  move: 1250,
} as const;

/** Where the code is. */
export const CODE_URL = "https://github.com/Tinbox-Radio/tinbox";
