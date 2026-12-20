import { Button, Logo } from "@tinbox/ui";
import type { ReactNode } from "react";
import { CODE_URL } from "../pricing.ts";
import { LOCALES } from "../locales/index.ts";
import { type PageKey, type Site, hrefOf } from "./site.ts";

interface LayoutProps {
  site: Site;
  page: PageKey;
  title: string;
  description: string;
  /** Pages that only answer the waitlist form are kept out of search engines. */
  index: boolean;
  children: ReactNode;
}

/** Every page: the head with its languages, the bar on top, the page and the foot. */
export function Layout({ site, page, title, description, index, children }: LayoutProps) {
  const { locale } = site;
  const m = locale.messages;
  const here = (key: PageKey) => (key === page ? ("page" as const) : undefined);
  return (
    <html lang={locale.tag}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        {!index && <meta name="robots" content="noindex" />}
        <link rel="canonical" href={site.absolute(hrefOf(locale.code, page))} />
        {index &&
          LOCALES.map((other) => (
            <link
              key={other.code}
              rel="alternate"
              hrefLang={other.tag}
              href={site.absolute(hrefOf(other.code, page))}
            />
          ))}
        {index && (
          <link rel="alternate" hrefLang="x-default" href={site.absolute(hrefOf(LOCALES[0]?.code ?? "en", page))} />
        )}
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={site.absolute(hrefOf(locale.code, page))} />
        <meta property="og:image" content={site.absolute(site.ogImage)} />
        <meta property="og:locale" content={locale.tag.replace("-", "_")} />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href={site.assets.css} />
        <script type="module" src={site.assets.js} />
      </head>
      <body className="bg-ground text-text">
        <a className="www-skip" href="#main">
          {m.nav.features}
        </a>
        <header className="border-b border-line">
          <div className="mx-auto flex max-w-site-page flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
            <a
              href={hrefOf(locale.code, "home")}
              className="flex items-center gap-2 text-title text-text"
              aria-label={m.nav.home}
            >
              <Logo size={28} />
              <span className="text-site-text font-semibold">Tinbox</span>
            </a>
            <nav aria-label={m.nav.menu} className="order-3 flex w-full gap-5 sm:order-none sm:w-auto">
              <a className="www-nav" href={`${hrefOf(locale.code, "home")}#features`}>
                {m.nav.features}
              </a>
              <a className="www-nav" href={hrefOf(locale.code, "pricing")} aria-current={here("pricing")}>
                {m.nav.pricing}
              </a>
              <a className="www-nav" href={hrefOf(locale.code, "openSource")} aria-current={here("openSource")}>
                {m.nav.openSource}
              </a>
            </nav>
            <div className="ml-auto flex items-center gap-3">
              <LanguageMenu site={site} page={page} />
              <Button asChild variant="primary">
                <a href={hrefOf(locale.code, "waitlist")}>{m.nav.waitlist}</a>
              </Button>
            </div>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer className="border-t border-line bg-subtle">
          <div className="mx-auto grid max-w-site-page gap-6 px-4 py-10 sm:grid-cols-[2fr_1fr_1fr] sm:px-6">
            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-2 font-semibold">
                <Logo /> Tinbox
              </span>
              <p className="m-0 text-text-secondary">{m.footer.tagline}</p>
              <p className="m-0 text-text-secondary">{m.footer.licence}</p>
              <p className="m-0 text-text-muted">{m.footer.made}</p>
            </div>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              <li>
                <a href={hrefOf(locale.code, "pricing")}>{m.nav.pricing}</a>
              </li>
              <li>
                <a href={hrefOf(locale.code, "openSource")}>{m.nav.openSource}</a>
              </li>
              <li>
                <a href={hrefOf(locale.code, "waitlist")}>{m.nav.waitlist}</a>
              </li>
              <li>
                <a href={CODE_URL}>{m.footer.code}</a>
              </li>
            </ul>
            <nav aria-label={m.nav.language}>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {LOCALES.map((other) => (
                  <li key={other.code}>
                    <a
                      href={hrefOf(other.code, page)}
                      hrefLang={other.tag}
                      lang={other.tag}
                      aria-current={other.code === locale.code ? "page" : undefined}
                    >
                      {other.name}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}

/**
 * The languages, as a disclosure that works without a script: the browser's own `details`.
 * Each leads to the same page in that language.
 */
function LanguageMenu({ site, page }: { site: Site; page: PageKey }) {
  const { locale } = site;
  return (
    <details className="www-languages">
      <summary className="tb-button" data-variant="ghost" aria-label={locale.messages.nav.language}>
        {locale.code.toUpperCase()}
      </summary>
      <ul>
        {LOCALES.map((other) => (
          <li key={other.code}>
            <a
              href={hrefOf(other.code, page)}
              hrefLang={other.tag}
              lang={other.tag}
              aria-current={other.code === locale.code ? "page" : undefined}
            >
              {other.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
