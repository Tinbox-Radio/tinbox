import { Badge, Button } from "@tinbox/ui";
import type { MediaName } from "../media.ts";
import type { Messages } from "../locales/index.ts";
import { Layout } from "./layout.tsx";
import { Media, Section, Ticks } from "./parts.tsx";
import { hrefOf, type Site } from "./site.ts";
import { WaitlistForm } from "./waitlist.tsx";

/** Each feature with the picture it is shown with, in the order of the page. */
const FEATURES: ReadonlyArray<{ key: keyof Messages["features"]; media: MediaName; alt: keyof Messages["media"] }> = [
  { key: "onAir", media: "wall", alt: "wall" },
  { key: "schedule", media: "schedule", alt: "schedule" },
  { key: "library", media: "library", alt: "library" },
  { key: "ads", media: "ads", alt: "ads" },
  { key: "bulletins", media: "bulletins", alt: "bulletins" },
  { key: "box", media: "box", alt: "box" },
  { key: "log", media: "log", alt: "log" },
];

export function HomePage({ site }: { site: Site }) {
  const m = site.locale.messages;
  const code = site.locale.code;
  return (
    <Layout site={site} page="home" title={m.home.title} description={m.meta.description} index>
      <section>
        <div className="mx-auto flex max-w-site-page flex-col gap-10 px-4 pt-site-section pb-12 sm:px-6">
          <div className="flex max-w-site-text flex-col gap-5">
            <p className="m-0 text-label uppercase tracking-wide text-text-muted">{m.home.eyebrow}</p>
            <h1 className="m-0 text-site-hero">{m.home.hero}</h1>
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

      <Section id="features" title={m.home.featuresTitle} lead={m.home.featuresLead} subtle>
        <div className="flex flex-col gap-site-section">
          {FEATURES.map(({ key, media, alt }, n) => {
            const feature = m.features[key];
            return (
              <article key={key} className="grid items-center gap-8 lg:grid-cols-[2fr_3fr]">
                <div className={`flex flex-col gap-4 ${n % 2 === 1 ? "lg:order-2" : ""}`}>
                  <p className="m-0 text-label uppercase tracking-wide text-link">{feature.label}</p>
                  <h3 className="m-0 text-site-heading">{feature.title}</h3>
                  <p className="m-0 text-site-text text-text-secondary">{feature.text}</p>
                  <Ticks lines={feature.points} />
                </div>
                <Media site={site} name={media} alt={m.media[alt]} />
              </article>
            );
          })}
        </div>
      </Section>

      <Section title={m.home.boxTitle} lead={m.home.boxLead}>
        <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
          {m.home.boxPoints.map((point, n) => (
            <li key={point} className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-6">
              <span className="font-mono text-mono text-text-muted">0{n + 1}</span>
              <p className="m-0 text-site-text">{point}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section title={m.home.openTitle} lead={m.home.openLead} subtle>
        <Button asChild>
          <a href={hrefOf(code, "openSource")}>{m.home.openMore}</a>
        </Button>
      </Section>

      <Section title={m.home.stationTitle} lead={m.home.stationLead} />

      <Section id="waitlist" title={m.home.endTitle} lead={m.home.endLead} subtle>
        <WaitlistForm site={site} />
      </Section>
    </Layout>
  );
}
