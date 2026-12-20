import type { Locale } from "../locales/index.ts";
import type { MediaManifest } from "../media.ts";

/** Every page of the website, made once in every language. */
export const PAGE_KEYS = ["home", "pricing", "openSource", "waitlist", "thanks", "check", "later"] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

/** Where each page is under its language. */
export const PAGE_PATHS: Readonly<Record<PageKey, string>> = {
  home: "",
  pricing: "pricing/",
  openSource: "open-source/",
  waitlist: "waitlist/",
  /** Where the API sends who joined (`/site/v1/waitlist` of apps/api). */
  thanks: "waitlist/thanks/",
  /** Where it sends an address that is not one. */
  check: "waitlist/check/",
  /** Where it sends who asked in a minute that had too many asks. */
  later: "waitlist/later/",
};

/** A page's address from the site's root: `/nl/pricing/`. */
export const hrefOf = (code: string, page: PageKey): string => `/${code}/${PAGE_PATHS[page]}`;

/** What a page is made with besides its language. */
export interface Site {
  locale: Locale;
  /** Where the site is, for addresses that must be whole (canonical, hreflang, og). */
  absolute: (path: string) => string;
  /** Where the waitlist form is sent: the API's `/site/v1/waitlist`. */
  waitlistAction: string;
  /** The built style sheet and script, from the site's root. */
  assets: { css: string; js: string };
  /** The picture shown when a page is shared. */
  ogImage: string;
  /** The pictures that exist, with their sizes. */
  media: MediaManifest;
}
