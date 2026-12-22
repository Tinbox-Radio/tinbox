import { Badge, Button } from "@tinbox/ui";
import { euros, fill } from "../i18n.ts";
import type { Messages } from "../locales/index.ts";
import type { MediaName } from "../media.ts";
import { PRICES } from "../pricing.ts";
import { Layout } from "./layout.tsx";
import { Media, Section, Ticks } from "./parts.tsx";
import { hrefOf, type Site } from "./site.ts";
import { WaitlistForm } from "./waitlist.tsx";

/**
 * One day at a station: when each feature does its work, with the picture it is shown with.
 * The order is the story's: the night and the morning after come last.
 */
const DAY: ReadonlyArray<{ at: string; feature: keyof Messages["features"]; media: MediaName }> = [
  { at: "06:00", feature: "schedule", media: "schedule" },
  { at: "06:55", feature: "bulletins", media: "bulletins" },
  { at: "09:30", feature: "library", media: "library" },
  { at: "11:00", feature: "ads", media: "ads" },
  { at: "14:20", feature: "onAir", media: "wall" },
  { at: "03:12", feature: "box", media: "box" },
  { at: "09:00", feature: "log", media: "log" },
];

export function HomePage({ site }: { site: Site }) {
  const m = site.locale.messages;
  const code = site.locale.code;
  const money = (amount: number) => euros(amount, site.locale.tag);
  return (
    <Layout site={site} page="home" title={m.home.title} description={m.meta.description} index>
      <section>
        <div className="mx-auto flex max-w-site-page flex-col gap-10 px-4 pt-site-section pb-12 sm:px-6">
          <div className="flex max-w-site-text flex-col gap-5">
            <p className="m-0 text-label uppercase tracking-wide text-text-muted">{m.home.eyebrow}</p>
            <h1 className="m-0 text-site-hero">
              {m.home.hero.you}
              <br />
              {m.home.hero.tinbox}
            </h1>
            <p className="m-0 text-site-lead text-text-secondary">{m.home.lead}</p>
            <div className="flex flex-wrap gap-3">
              <Button asChild variant="primary">
                <a href={hrefOf(code, "waitlist")}>{m.home.primary}</a>
              </Button>
              <Button asChild>
                <a href={hrefOf(code, "pricing")}>{m.home.secondary}</a>
              </Button>
            </div>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {m.home.facts.map((fact) => (
                <li key={fact}>
                  <Badge>{fact}</Badge>
                </li>
              ))}
            </ul>
          </div>
          <Media site={site} name="onAir" alt={m.media.onAir} eager />
        </div>
      </section>

      <Section title={m.home.cornerTitle} lead={m.home.cornerLead} subtle>
        <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 lg:grid-cols-4">
          {m.home.corner.map((line) => (
            <li key={line} className="rounded-panel border border-line bg-surface p-6">
              <p className="m-0 text-site-text">{line}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="features" title={m.home.dayTitle} lead={m.home.dayLead}>
        <ol className="m-0 flex list-none flex-col gap-site-section p-0">
          {DAY.map(({ at, feature, media }) => {
            const moment = m.features[feature];
            return (
              <li
                key={feature}
                className="grid items-start gap-6 border-t border-line pt-6 lg:grid-cols-[6rem_2fr_3fr]"
              >
                <time className="font-mono text-site-lead text-text-muted">{at}</time>
                <div className="flex flex-col gap-4">
                  <p className="m-0 text-label uppercase tracking-wide text-link">{moment.label}</p>
                  <h3 className="m-0 text-site-heading">{moment.title}</h3>
                  <p className="m-0 text-site-text text-text-secondary">{moment.text}</p>
                  <Ticks lines={moment.points} />
                </div>
                <Media site={site} name={media} alt={m.media[media]} />
              </li>
            );
          })}
        </ol>
      </Section>

      <Section title={m.home.yoursTitle} lead={m.home.yoursLead} subtle />

      <Section title={m.home.nameTitle} lead={m.home.nameLead}>
        <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2">
          {[m.home.nameThen, m.home.nameNow].map(({ when, what }) => (
            <li key={when} className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-6">
              <span className="font-mono text-mono text-text-muted">{when}</span>
              <p className="m-0 text-site-lead">{what}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={m.home.moveTitle} lead={m.home.moveLead} subtle>
        <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
          {m.home.moveSteps.map((step, n) => (
            <li key={step} className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-6">
              <span className="font-mono text-mono text-text-muted">0{n + 1}</span>
              <p className="m-0 text-site-text">{step}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section
        title={m.home.priceTitle}
        lead={fill(m.home.priceLead, { price: money(PRICES.station), founding: money(PRICES.founding) })}
      >
        <Button asChild>
          <a href={hrefOf(code, "pricing")}>{m.home.secondary}</a>
        </Button>
      </Section>

      <Section id="waitlist" title={m.home.endTitle} lead={m.home.endLead} subtle>
        <WaitlistForm site={site} />
      </Section>
    </Layout>
  );
}
