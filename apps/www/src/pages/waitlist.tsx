import { Button, FormField, SelectField } from "@tinbox/ui";
import { CODE_URL } from "../pricing.ts";
import { Layout } from "./layout.tsx";
import { Section } from "./parts.tsx";
import { hrefOf, type Site } from "./site.ts";

/**
 * The waitlist form: a plain form post to the API (`/site/v1/waitlist`), which answers with
 * one of this site's pages (thanks, check, later) in the page's language. No script is needed.
 * `website` is a field nobody sees, for the programs that fill in every field.
 */
export function WaitlistForm({ site }: { site: Site }) {
  const w = site.locale.messages.waitlist;
  const countries = Object.entries(site.locale.messages.countries).toSorted(([, a], [, b]) =>
    a.localeCompare(b, site.locale.tag),
  );
  return (
    <form method="post" action={site.waitlistAction} className="flex max-w-(--tb-size-form) flex-col gap-4">
      <input type="hidden" name="language" value={site.locale.code} />
      <FormField label={w.email} name="email" type="email" autoComplete="email" required maxLength={254} />
      <FormField label={w.station} hint={w.stationHint} name="station" autoComplete="organization" maxLength={120} />
      <SelectField label={w.country} hint={w.countryHint} name="country" defaultValue="">
        <option value="">{w.countryNone}</option>
        {countries.map(([iso, name]) => (
          <option key={iso} value={iso}>
            {name}
          </option>
        ))}
      </SelectField>
      <div className="www-trap" aria-hidden="true">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div>
        <Button type="submit" variant="primary">
          {w.send}
        </Button>
      </div>
      <p className="m-0 text-text-muted">{w.privacy}</p>
    </form>
  );
}

export function WaitlistPage({ site }: { site: Site }) {
  const w = site.locale.messages.waitlist;
  return (
    <Layout site={site} page="waitlist" title={`${w.title} · Tinbox`} description={w.lead} index>
      <Section>
        <div className="mb-8 flex max-w-site-text flex-col gap-4">
          <h1 className="m-0 text-site-hero">{w.hero}</h1>
          <p className="m-0 text-site-lead text-text-secondary">{w.lead}</p>
        </div>
        <WaitlistForm site={site} />
      </Section>
    </Layout>
  );
}

/** What the API sends a person back to after the form: thanks, an address to check, or later. */
export function WaitlistAnswerPage({ site, answer }: { site: Site; answer: "thanks" | "check" | "later" }) {
  const w = site.locale.messages.waitlist;
  const code = site.locale.code;
  const said = {
    thanks: { title: w.thanksTitle, hero: w.thanksHero, lead: w.thanksLead },
    check: { title: w.checkTitle, hero: w.checkHero, lead: w.checkLead },
    later: { title: w.laterTitle, hero: w.laterHero, lead: w.laterLead },
  }[answer];
  return (
    <Layout site={site} page={answer} title={`${said.title} · Tinbox`} description={said.lead} index={false}>
      <Section>
        <div className="mb-8 flex max-w-site-text flex-col gap-4">
          <h1 className="m-0 text-site-hero">{said.hero}</h1>
          <p className="m-0 text-site-lead text-text-secondary">{said.lead}</p>
        </div>
        {answer === "thanks" ? (
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="primary">
              <a href={CODE_URL}>{site.locale.messages.openSource.code}</a>
            </Button>
            <Button asChild>
              <a href={hrefOf(code, "pricing")}>{site.locale.messages.home.secondary}</a>
            </Button>
            <Button asChild variant="ghost">
              <a href={hrefOf(code, "home")}>{w.back}</a>
            </Button>
          </div>
        ) : (
          <WaitlistForm site={site} />
        )}
      </Section>
    </Layout>
  );
}
