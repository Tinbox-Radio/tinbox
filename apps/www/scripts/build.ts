/**
 * Builds the website into `dist/`: Vite makes the style sheet and the script, then every page
 * is written in every language from React (`src/render.tsx`). The result is plain files that
 * any static host can hand out.
 *
 *   TINBOX_SITE_URL  where the site will be (default https://tinboxradio.com): for canonical
 *                    addresses, hreflang and what a shared page shows
 *   TINBOX_API_URL   where Tinbox's API is (default http://127.0.0.1:8080): the waitlist form
 *                    posts to its /site/v1/waitlist, which must have TINBOX_SITE_URL set to
 *                    this site
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { colors } from "@tinbox/ui/tokens";
import { build } from "vite";
import { z } from "zod";
import { localeOf } from "../src/locales/index.ts";
import { picturePath, readManifest } from "../src/media.ts";
import { renderSite } from "../src/render.tsx";

const root = join(import.meta.dir, "..");
const out = join(root, "dist");

export interface BuildOptions {
  siteUrl: string;
  apiUrl: string;
  /** Quiet: no lines from Vite. */
  quiet?: boolean;
}

const ViteManifest = z.record(z.string(), z.object({ file: z.string(), css: z.array(z.string()).optional() }));

/** The mark of Grid's `Logo`, as a file, in the colours of the tokens for light and dark. */
const favicon = (): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>.g{fill:${colors.primary.light}}.r{stroke:${colors.onPrimary.light}}.d{fill:${colors.onPrimary.light}}@media (prefers-color-scheme:dark){.g{fill:${colors.primary.dark}}.r{stroke:${colors.onPrimary.dark}}.d{fill:${colors.onPrimary.dark}}}</style><rect class="g" width="24" height="24" rx="5"/><circle class="r" cx="12" cy="12" r="6" fill="none" stroke-width="2.2" stroke-dasharray="26 12" stroke-linecap="round"/><circle class="d" cx="12" cy="12" r="1.8"/></svg>\n`;

export async function buildSite({ siteUrl, apiUrl, quiet = false }: BuildOptions): Promise<string[]> {
  await build({ root, configFile: join(root, "vite.config.ts"), logLevel: quiet ? "silent" : "info" });
  const manifest = ViteManifest.parse(JSON.parse(await readFile(join(out, ".vite", "manifest.json"), "utf8")));
  const entry = manifest["src/client.ts"];
  const css = entry?.css?.[0];
  if (entry === undefined || css === undefined) throw new Error("Vite made no script or style sheet for src/client.ts");

  const media = readManifest(await readFile(join(root, "public", "media", "media.json"), "utf8").catch(() => "{}"));
  const base = new URL(siteUrl);
  const files = renderSite((code) => ({
    locale: localeOf(code),
    absolute: (path) => new URL(path, base).href,
    waitlistAction: new URL("/site/v1/waitlist", apiUrl).href,
    assets: { css: `/${css}`, js: `/${entry.file}` },
    ogImage: picturePath("en", "onAir", "light"),
    media,
  }));
  files.set("favicon.svg", favicon());
  for (const [path, text] of files) {
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), text);
  }
  return [...files.keys()];
}

if (import.meta.main) {
  const siteUrl = process.env["TINBOX_SITE_URL"] ?? "https://tinboxradio.com";
  const apiUrl = process.env["TINBOX_API_URL"] ?? "http://127.0.0.1:8080";
  const written = await buildSite({ siteUrl, apiUrl });
  process.stdout.write(`${written.length} files in ${out}: the site for ${siteUrl}, its waitlist going to ${apiUrl}\n`);
}
