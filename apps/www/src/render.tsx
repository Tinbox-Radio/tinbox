import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALES } from "./locales/index.ts";
import { HomePage } from "./pages/home.tsx";
import { OpenSourcePage } from "./pages/open-source.tsx";
import { PricingPage } from "./pages/pricing.tsx";
import { hrefOf, PAGE_KEYS, type PageKey, type Site } from "./pages/site.ts";
import { WaitlistAnswerPage, WaitlistPage } from "./pages/waitlist.tsx";

const PAGES: Readonly<Record<PageKey, (site: Site) => ReactElement>> = {
  home: (site) => <HomePage site={site} />,
  pricing: (site) => <PricingPage site={site} />,
  openSource: (site) => <OpenSourcePage site={site} />,
  waitlist: (site) => <WaitlistPage site={site} />,
  thanks: (site) => <WaitlistAnswerPage site={site} answer="thanks" />,
  check: (site) => <WaitlistAnswerPage site={site} answer="check" />,
  later: (site) => <WaitlistAnswerPage site={site} answer="later" />,
};

/** One page in one language, as the file that is handed out. */
export function renderPage(site: Site, page: PageKey): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(PAGES[page](site))}`;
}

/** Every file the site is made of besides its assets, by path from the root. */
export function renderSite(siteOf: (code: string) => Site): Map<string, string> {
  const files = new Map<string, string>();
  for (const locale of LOCALES) {
    const site = siteOf(locale.code);
    for (const page of PAGE_KEYS) files.set(`${hrefOf(locale.code, page).slice(1)}index.html`, renderPage(site, page));
  }
  const first = LOCALES[0];
  if (first === undefined) throw new Error("the site has no language");
  const sample = siteOf(first.code);
  files.set("index.html", rootPage());
  files.set(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${LOCALES.flatMap(
      (locale) =>
        (["home", "pricing", "openSource", "waitlist"] as const).map(
          (page) => `  <url><loc>${sample.absolute(hrefOf(locale.code, page))}</loc></url>`,
        ),
    ).join("\n")}\n</urlset>\n`,
  );
  files.set("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${sample.absolute("/sitemap.xml")}\n`);
  return files;
}

/**
 * The root sends a browser to the language it asks for, else the first: with a script at
 * once, else after a moment, and a list of the languages for who has neither.
 */
function rootPage(): string {
  const codes = LOCALES.map((locale) => locale.code);
  const first = codes[0] ?? "en";
  const pick = `(function(){var c=${JSON.stringify(codes)};var l=(navigator.languages||[navigator.language||""]);for(var i=0;i<l.length;i++){var k=String(l[i]).slice(0,2).toLowerCase();if(c.indexOf(k)>=0){location.replace("/"+k+"/");return}}location.replace("/${first}/")})();`;
  const links = LOCALES.map(
    (locale) => `<li><a href="/${locale.code}/" hreflang="${locale.tag}" lang="${locale.tag}">${locale.name}</a></li>`,
  ).join("");
  return `<!DOCTYPE html><html lang="${LOCALES[0]?.tag ?? "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tinbox</title><meta http-equiv="refresh" content="2;url=/${first}/"><script>${pick}</script></head><body><ul>${links}</ul></body></html>`;
}
