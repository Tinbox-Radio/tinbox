import { Button, FormField, SelectField } from "@tinbox/ui";
import { countriesIn } from "../countries.ts";
import { euros, fill } from "../i18n.ts";
import { CODE_URL, PRICES } from "../pricing.ts";
import { Layout } from "./layout.tsx";
import { Section, Ticks } from "./parts.tsx";
import { hrefOf, type Site } from "./site.ts";

/**
 * The waitlist form: a plain form post to the API (`/site/v1/waitlist`), which answers with
 * one of this site's pages (thanks, check, later) in the page's language. No script is needed.
 * `website` is a field nobody sees, for the programs that fill in every field.
 */
export function WaitlistForm({ site }: { site: Site }) {
  const w = site.locale.messages.waitlist;
  const countries = countriesIn(site.locale.tag);
  return (
    <form
      method="post"
      action={site.waitlistAction}
      aria-label={w.formTitle}
      className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-6"
    >
      <h2 className="m-0 text-site-text font-semibold">{w.formTitle}</h2>
      <input type="hidden" name="language" value={site.locale.code} />
      <FormField label={w.email} name="email" type="email" autoComplete="email" required maxLength={254} />
      <FormField label={w.station} hint={w.stationHint} name="station" autoComplete="organization" maxLength={120} />
      {/* A list a browser can always send; the script makes it a field to type in (`countryField`). */}
      <SelectField
        label={w.country}
        hint={w.countryHint}
        name="country"
        defaultValue=""
        autoComplete="country"
        data-search={w.countrySearch}
        data-unknown={w.countryUnknown}
      >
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
      <Button type="submit" variant="primary" className="w-full">
        {w.send}
      </Button>
      <p className="m-0 text-text-muted">{w.privacy}</p>
    </form>
  );
}

export function WaitlistPage({ site }: { site: Site }) {
  const w = site.locale.messages.waitlist;
  return (
    <Layout site={site} page="waitlist" title={`${w.title} · Tinbox`} description={w.lead} index>
      <Section>
        {/* On a wide screen the form stands beside the words; on a phone it comes right after the lead. */}
        <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:grid-rows-[auto_1fr] lg:gap-x-16">
          <div className="flex max-w-site-text flex-col gap-4 lg:col-start-1 lg:row-start-1">
            <h1 className="m-0 text-site-hero">{w.hero}</h1>
            <p className="m-0 text-site-lead text-text-secondary">{w.lead}</p>
          </div>
          <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <WaitlistForm site={site} />
          </div>
          <div className="flex max-w-site-text flex-col gap-4 lg:col-start-1 lg:row-start-2">
            <h2 className="m-0 text-site-lead font-semibold">{w.nextTitle}</h2>
            <Ticks lines={w.next.map((line) => fill(line, { founding: euros(PRICES.founding, site.locale.tag) }))} />
          </div>
        </div>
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
          <div className="max-w-[26rem]">
            <WaitlistForm site={site} />
          </div>
        )}
      </Section>
    </Layout>
  );
}
