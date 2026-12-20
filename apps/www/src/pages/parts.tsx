import type { ReactNode } from "react";
import { clipPath, MEDIA, picturePath, THEMES, type MediaName } from "../media.ts";
import type { Site } from "./site.ts";

/** A part of a page between two rules, with its heading and its lead. */
export function Section({
  id,
  title,
  lead,
  children,
  subtle = false,
}: {
  id?: string;
  title?: string;
  lead?: string;
  children?: ReactNode;
  subtle?: boolean;
}) {
  return (
    <section id={id} className={subtle ? "border-y border-line bg-subtle" : undefined}>
      <div className="mx-auto max-w-site-page px-4 py-site-section sm:px-6">
        {(title !== undefined || lead !== undefined) && (
          <div className="mb-8 flex max-w-site-text flex-col gap-3">
            {title !== undefined && <h2 className="m-0 text-site-heading">{title}</h2>}
            {lead !== undefined && <p className="m-0 text-site-lead text-text-secondary">{lead}</p>}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}

/**
 * A picture of the app, in the page's light or dark as the reader's system has it, in the
 * language the app speaks closest to the page's. A clip is its first frame until the script
 * (`client.ts`) plays it: it then plays while it is in sight, unless the reader asked for
 * less motion, and it can be paused.
 */
export function Media({
  site,
  name,
  alt,
  eager = false,
}: {
  site: Site;
  name: MediaName;
  alt: string;
  eager?: boolean;
}) {
  const lang = site.locale.appLang;
  const size = site.media[lang]?.[name];
  const [light, dark] = THEMES.map((theme) => picturePath(lang, name, theme));
  const picture = (
    <picture>
      <source media="(prefers-color-scheme: dark)" srcSet={dark} />
      <img
        src={light}
        alt={alt}
        width={size?.width}
        height={size?.height}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className="block h-auto w-full"
      />
    </picture>
  );
  return (
    <figure className="www-media m-0 overflow-hidden rounded-panel border border-line bg-surface">
      {MEDIA[name] === "clip" ? (
        <div
          className="www-clip"
          data-light={clipPath(lang, name, "light")}
          data-dark={clipPath(lang, name, "dark")}
          data-play={site.locale.messages.media.play}
          data-pause={site.locale.messages.media.pause}
        >
          {picture}
        </div>
      ) : (
        picture
      )}
    </figure>
  );
}

/** A short list with a tick before each line. */
export function Ticks({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {lines.map((line) => (
        <li key={line} className="www-tick">
          {line}
        </li>
      ))}
    </ul>
  );
}
