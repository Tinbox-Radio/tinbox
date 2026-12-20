import { Button } from "@tinbox/ui";
import { CODE_URL } from "../pricing.ts";
import { Layout } from "./layout.tsx";
import { Section, Ticks } from "./parts.tsx";
import { hrefOf, type Site } from "./site.ts";

export function OpenSourcePage({ site }: { site: Site }) {
  const o = site.locale.messages.openSource;
  return (
    <Layout site={site} page="openSource" title={`${o.title} · Tinbox`} description={o.lead} index>
      <Section>
        <div className="flex max-w-site-text flex-col gap-5">
          <h1 className="m-0 text-site-hero">{o.hero}</h1>
          <p className="m-0 text-site-lead text-text-secondary">{o.lead}</p>
          <div>
            <Button asChild variant="primary">
              <a href={CODE_URL}>{o.code}</a>
            </Button>
          </div>
        </div>
      </Section>
      <Section title={o.whyTitle} subtle>
        <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
          {o.why.map(({ title, text }) => (
            <li key={title} className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-6">
              <h3 className="m-0 text-site-text font-semibold">{title}</h3>
              <p className="m-0 text-site-text text-text-secondary">{text}</p>
            </li>
          ))}
        </ul>
      </Section>
      <Section>
        <div className="grid gap-10 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <h2 className="m-0 text-site-heading">{o.whatTitle}</h2>
            <Ticks lines={o.what} />
          </div>
          <div className="flex flex-col gap-4">
            <h2 className="m-0 text-site-heading">{o.licenceTitle}</h2>
            <p className="m-0 text-site-text text-text-secondary">{o.licence}</p>
          </div>
        </div>
      </Section>
      <Section title={o.helpTitle} lead={o.help} subtle>
        <Button asChild>
          <a href={hrefOf(site.locale.code, "pricing")}>{o.pricing}</a>
        </Button>
      </Section>
    </Layout>
  );
}
