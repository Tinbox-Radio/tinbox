import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TERMS } from "../../web/src/lib/glossary.ts";
import { COUNTRY_CODES, countriesIn } from "./countries.ts";
import { countryTyped } from "./country-match.ts";
import { euros, fill } from "./i18n.ts";
import { en } from "./locales/en.ts";
import { APP_LANGS, LOCALES, localeOf, type Messages } from "./locales/index.ts";
import { clipPath, MEDIA, MEDIA_NAMES, picturePath, readManifest, THEMES } from "./media.ts";
import { hrefOf, PAGE_KEYS } from "./pages/site.ts";
import { PRICES } from "./pricing.ts";
import { renderSite } from "./render.tsx";

const PUBLIC = join(import.meta.dir, "..", "public");

/** Every sentence of a language, by where it stands: `pricing.faq.0.q`. */
function sentences(messages: unknown, at = ""): Map<string, string> {
  const found = new Map<string, string>();
  if (typeof messages === "string") found.set(at, messages);
  else if (messages !== null && typeof messages === "object") {
    for (const [key, value] of Object.entries(messages)) {
      for (const [path, text] of sentences(value, at === "" ? key : `${at}.${key}`)) found.set(path, text);
    }
  }
  return found;
}

const english = sentences(en);

/** A word as the app's glossary test finds it: whole, or as the start of a Dutch compound with `*`. */
const pattern = (word: string): RegExp => {
  const stem = word.endsWith("*") ? word.slice(0, -1) : word;
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}])${escaped}${word.endsWith("*") ? "" : "(?![\\p{L}])"}`, "iu");
};
const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").toSorted();

describe("the languages of the website", () => {
  test("each has a code, a name and a tag of its own, and English comes first", () => {
    expect(LOCALES[0]?.code).toBe("en");
    expect(new Set(LOCALES.map((locale) => locale.code)).size).toBe(LOCALES.length);
    for (const locale of LOCALES) {
      expect(locale.code).toMatch(/^[a-z]{2}$/);
      expect(Intl.getCanonicalLocales(locale.tag)).toEqual([locale.tag]);
      expect(locale.tag.startsWith(locale.code)).toBe(true);
    }
    expect(APP_LANGS).toContain("en");
  });

  for (const locale of LOCALES) {
    test(`${locale.name} says everything the English says, with the same names to fill in`, () => {
      const said = sentences(locale.messages);
      expect([...said.keys()].toSorted()).toEqual([...english.keys()].toSorted());
      for (const [path, text] of said) {
        expect(text.trim(), path).not.toBe("");
        expect(placeholders(text), path).toEqual(placeholders(english.get(path) ?? ""));
      }
    });
  }

  test("a language other than English has translated its sentences, not copied them", () => {
    for (const locale of LOCALES.slice(1)) {
      for (const [path, text] of sentences(locale.messages)) {
        const source = english.get(path) ?? "";
        // Short words such as "Tinbox", "Open source" or "Menu" may stay as they are.
        if (source.length > 20) expect(text, `${locale.code} ${path}`).not.toBe(source);
      }
    }
  });

  test("the English and the Dutch use the app's words, never the ones its glossary avoids", () => {
    for (const lang of ["en", "nl"] as const) {
      const messages: Messages | undefined = LOCALES.find((locale) => locale.code === lang)?.messages;
      for (const [path, text] of sentences(messages)) {
        for (const term of TERMS) {
          for (const avoided of term.avoid?.[lang] ?? []) {
            // The Dutch for "station" is "zender"; a station's name may still say "Radio".
            expect(pattern(avoided).test(text), `${lang} ${path}: "${avoided}" (say "${term.word[lang]}")`).toBe(false);
          }
        }
      }
    }
  });

  test("the French never lets a line start with the sign that ends a phrase", () => {
    for (const [path, text] of sentences(localeOf("fr").messages)) expect(text, path).not.toMatch(/ [:;?!»]/);
  });

  test("a price is written the way each language writes it", () => {
    expect(euros(149, "en")).toBe("€149");
    expect(euros(1490, "nl-BE").replace(/\s/g, " ")).toBe("€ 1.490");
    expect(euros(149, "fr-BE").replace(/\s/g, " ")).toBe("149 €");
    expect(euros(89.5, "es").replace(/\s/g, " ")).toBe("89,50 €");
    expect(fill("Or {yearly} a year", { yearly: "€1,490" })).toBe("Or €1,490 a year");
    expect(fill("{missing}", {})).toBe("{missing}");
  });
});

const media = readManifest(readFileSync(join(PUBLIC, "media", "media.json"), "utf8"));

describe("the pictures of the app", () => {
  test("every one is there in every language and look the site needs, with its size", () => {
    for (const lang of APP_LANGS) {
      for (const name of MEDIA_NAMES) {
        const size = media[lang]?.[name];
        expect(size?.width, `${lang} ${name}`).toBeGreaterThan(0);
        expect(size?.height, `${lang} ${name}`).toBeGreaterThan(0);
        for (const theme of THEMES) {
          expect(existsSync(join(PUBLIC, picturePath(lang, name, theme))), picturePath(lang, name, theme)).toBe(true);
          if (MEDIA[name] === "clip") {
            expect(existsSync(join(PUBLIC, clipPath(lang, name, theme))), clipPath(lang, name, theme)).toBe(true);
          }
        }
      }
    }
  });
});

describe("the pages", () => {
  const files = renderSite((code) => ({
    locale: localeOf(code),
    absolute: (path) => new URL(path, "https://site.tinbox.test").href,
    waitlistAction: "https://app.tinbox.test/site/v1/waitlist",
    assets: { css: "/assets/site.css", js: "/assets/site.js" },
    ogImage: "/media/en/onAir-light.png",
    media,
  }));
  const pages = [...files.entries()].filter(([path]) => path.endsWith("index.html") && path !== "index.html");

  test("every page is made in every language", () => {
    expect(pages).toHaveLength(LOCALES.length * PAGE_KEYS.length);
    for (const locale of LOCALES) {
      for (const page of PAGE_KEYS) expect(files.has(`${hrefOf(locale.code, page).slice(1)}index.html`)).toBe(true);
    }
  });

  test("a page is in its language, has one main heading and names its other languages", () => {
    for (const locale of LOCALES) {
      const html = files.get(`${locale.code}/pricing/index.html`) ?? "";
      expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
      expect(html).toContain(`<html lang="${locale.tag}">`);
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      for (const other of LOCALES) {
        expect(html).toContain(
          `<link rel="alternate" hrefLang="${other.tag}" href="https://site.tinbox.test/${other.code}/pricing/"/>`,
        );
      }
      expect(html).toContain(`<link rel="canonical" href="https://site.tinbox.test/${locale.code}/pricing/"/>`);
    }
  });

  test("every link of the site leads to a page of the site, a part of one, a file or the code", () => {
    const made = new Set(files.keys());
    for (const [path, html] of pages) {
      for (const match of html.matchAll(/\shref="([^"]+)"/g)) {
        const href = match[1] ?? "";
        if (href.startsWith("https://")) {
          expect(
            href.startsWith("https://site.tinbox.test/") || href.startsWith("https://github.com/Tinbox-Radio/tinbox"),
            `${path}: ${href}`,
          ).toBe(true);
          continue;
        }
        const [where] = href.split("#");
        if (where === undefined || where === "") continue;
        if (where.startsWith("/assets/") || where === "/favicon.svg") continue;
        expect(made.has(`${where.slice(1)}${where.endsWith("/") ? "index.html" : ""}`), `${path}: ${href}`).toBe(true);
      }
    }
  });

  test("the waitlist form says its language to the API, and the answers to it are kept out of search engines", () => {
    for (const locale of LOCALES) {
      const html = files.get(`${locale.code}/waitlist/index.html`) ?? "";
      const form = /<form [^>]*>/.exec(html)?.[0] ?? "";
      expect(form).toContain('action="https://app.tinbox.test/site/v1/waitlist"');
      expect(form).toContain('method="post"');
      expect(html).toContain(`<input type="hidden" name="language" value="${locale.code}"/>`);
      expect(html).toContain('type="email"');
      expect(html).toContain('name="website"');
      expect(html).not.toContain('name="robots"');
      for (const answer of ["thanks", "check", "later"]) {
        expect(files.get(`${locale.code}/waitlist/${answer}/index.html`)).toContain(
          '<meta name="robots" content="noindex"/>',
        );
      }
    }
  });

  test("the home page shows the pictures of the app in the language the app speaks closest to the page's", () => {
    for (const locale of LOCALES) {
      const html = files.get(`${locale.code}/index.html`) ?? "";
      expect(html).toContain(`src="/media/${locale.appLang}/onAir-light.png"`);
      expect(html).toContain(`srcSet="/media/${locale.appLang}/onAir-dark.png"`);
      expect(html).toContain(`data-dark="/media/${locale.appLang}/wall-dark.webm"`);
      expect(html).toContain("https://github.com/Tinbox-Radio/tinbox");
    }
  });

  test("the pricing page shows each price in the page's language", () => {
    expect(files.get("en/pricing/index.html")).toContain("€149");
    expect(files.get("en/pricing/index.html")).toContain("Or €1,490 a year");
    const spaced = (path: string) => (files.get(path) ?? "").replace(/\u00a0|\u202f/g, " ");
    expect(spaced("nl/pricing/index.html")).toContain("Of € 1.490 per jaar");
    expect(spaced("es/pricing/index.html")).toContain("149 €");
  });

  test("the home page tells its day in order, with the prices of the pricing page", () => {
    const day = ["06:00", "06:55", "09:30", "11:00", "14:20", "03:12", "09:00"];
    for (const locale of LOCALES) {
      const html = files.get(`${locale.code}/index.html`) ?? "";
      expect([...html.matchAll(/<time[^>]*>([^<]+)</g)].map((match) => match[1])).toEqual(day);
      for (const price of [PRICES.station, PRICES.founding]) {
        expect(html, `${locale.code} ${price}`).toContain(euros(price, locale.tag));
      }
      expect(html).not.toMatch(/\{\w+\}/);
    }
  });

  test("the root sends a browser to a language of the site", () => {
    const root = files.get("index.html") ?? "";
    for (const locale of LOCALES) expect(root).toContain(`href="/${locale.code}/"`);
    expect(files.get("sitemap.xml")).toContain("<loc>https://site.tinbox.test/fr/open-source/</loc>");
    expect(files.get("robots.txt")).toContain("Sitemap: https://site.tinbox.test/sitemap.xml");
  });
});

describe("the countries of the waitlist", () => {
  test("every country and territory, once each, as the API takes them", () => {
    expect(COUNTRY_CODES).toHaveLength(250);
    expect(new Set(COUNTRY_CODES).size).toBe(250);
    for (const code of COUNTRY_CODES) expect(code).toMatch(/^[A-Z]{2}$/);
  });

  test("each has a name of its own in every language, in that language's order", () => {
    for (const locale of LOCALES) {
      const countries = countriesIn(locale.tag);
      expect(countries).toHaveLength(250);
      for (const [code, name] of countries) expect(name, `${locale.code} ${code}`).not.toBe(code);
    }
    expect(countriesIn("nl-BE").find(([code]) => code === "BE")?.[1]).toBe("België");
    expect(countriesIn("fr-BE").find(([code]) => code === "DE")?.[1]).toBe("Allemagne");
  });

  test("a country typed is found by its name, in any case and with or without accents, or by its code", () => {
    const countries = countriesIn("nl-BE");
    expect(countryTyped("België", countries)).toBe("BE");
    expect(countryTyped("  belgie ", countries)).toBe("BE");
    expect(countryTyped("nl", countries)).toBe("NL");
    expect(countryTyped("", countries)).toBe("");
    expect(countryTyped("Atlantis", countries)).toBeNull();
  });
});
