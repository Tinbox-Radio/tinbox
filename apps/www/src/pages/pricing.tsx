import { Badge, Button } from "@tinbox/ui";
import { euros, fill } from "../i18n.ts";
import { CODE_URL, PRICES } from "../pricing.ts";
import { Layout } from "./layout.tsx";
import { Section, Ticks } from "./parts.tsx";
import { hrefOf, type Site } from "./site.ts";

export function PricingPage({ site }: { site: Site }) {
  const m = site.locale.messages;
  const p = m.pricing;
  const code = site.locale.code;
  const money = (amount: number) => euros(amount, site.locale.tag);
  const plans = [
    {
      key: "founding",
      plan: p.plans.founding,
      price: money(PRICES.founding),
      per: `${p.perStation}, ${p.perMonth}`,
      note: p.plans.founding.note,
      href: hrefOf(code, "waitlist"),
      main: false,
      badge: true,
    },
    {
      key: "station",
      plan: p.plans.station,
      price: money(PRICES.station),
      per: `${p.perStation}, ${p.perMonth}`,
      note: fill(p.plans.station.note, { yearly: money(PRICES.stationYearly) }),
      href: hrefOf(code, "waitlist"),
      main: true,
      badge: false,
    },
    {
      key: "self",
      plan: p.plans.self,
      price: p.plans.self.price,
      per: "",
      note: p.plans.self.note,
      href: CODE_URL,
      main: false,
      badge: false,
    },
  ];
  const extras = [
    { ...p.extras.box, price: fill(p.extras.box.price, { price: money(PRICES.box) }) },
    { ...p.extras.boxMonthly, price: fill(p.extras.boxMonthly.price, { price: money(PRICES.withBox) }) },
    { ...p.extras.extraStation, price: fill(p.extras.extraStation.price, { price: money(PRICES.extraStation) }) },
    { ...p.extras.move, price: fill(p.extras.move.price, { price: money(PRICES.move) }) },
  ];
  return (
    <Layout site={site} page="pricing" title={`${p.title} · Tinbox`} description={p.lead} index>
      <Section>
        <div className="mb-10 flex max-w-site-text flex-col gap-4">
          <h1 className="m-0 text-site-hero">{p.hero}</h1>
          <p className="m-0 text-site-lead text-text-secondary">{p.lead}</p>
        </div>
        <ul className="m-0 grid list-none gap-4 p-0 lg:grid-cols-3">
          {plans.map(({ key, plan, price, per, note, href, main, badge }) => (
            <li
              key={key}
              className={`flex flex-col gap-5 rounded-panel border bg-surface p-6 ${main ? "border-primary" : "border-line"}`}
            >
              <div className="flex flex-col gap-2">
                <h2 className="m-0 flex items-center gap-2 text-site-text font-semibold">
                  {plan.name}
                  {badge && <Badge tone="selected">10</Badge>}
                </h2>
                <p className="m-0">
                  <span className="text-site-price">{price}</span>
                  {per !== "" && <span className="ml-2 text-text-secondary">{per}</span>}
                </p>
                <p className="m-0 text-text-secondary">{note}</p>
              </div>
              <Ticks lines={plan.points} />
              <Button asChild variant={main ? "primary" : "secondary"} className="mt-auto">
                <a href={href}>{plan.cta}</a>
              </Button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={p.extrasTitle} subtle>
        <dl className="m-0 grid gap-4 md:grid-cols-2">
          {extras.map((extra) => (
            <div key={extra.name} className="flex flex-col gap-1 rounded-panel border border-line bg-surface p-5">
              <dt className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
                <span className="text-site-text">{extra.name}</span>
                <span className="font-mono text-mono text-text">{extra.price}</span>
              </dt>
              <dd className="m-0 text-text-secondary">{extra.text}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title={p.faqTitle}>
        <dl className="m-0 grid max-w-site-text gap-6">
          {p.faq.map(({ q, a }) => (
            <div key={q} className="flex flex-col gap-1">
              <dt className="text-site-text font-semibold">{q}</dt>
              <dd className="m-0 text-site-text text-text-secondary">{a}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-10 mb-0 text-text-muted">{p.note}</p>
      </Section>
    </Layout>
  );
}
