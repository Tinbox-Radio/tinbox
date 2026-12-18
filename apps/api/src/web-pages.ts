import { realpath, stat } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import { BOX_API_PREFIX } from "@tinbox/contract";

/**
 * The built web app (`apps/web/dist`) behind the API's own address. People, the session cookie
 * and the check of where a request comes from all know one address, so where Tinbox is deployed
 * the API hands out the web app's files itself; in development Vite does (`bun run dev:web`).
 *
 * - An address with a file's ending (`/assets/index-5lws.js`) is that file, or nothing.
 * - Every other address is a screen of the app, whose one page is `index.html`: the app's
 *   router reads the address in the browser.
 * - Files under `/assets/` carry a hash of their content in their name (Vite), so a browser
 *   may keep them for good; the page that names them is asked for anew every time, so a
 *   release shows at the next visit.
 */
export type WebPages = (request: Request) => Promise<Response | null>;

/** The folder Vite puts hashed files in. */
const HASHED = "/assets/";
const YEAR_S = 365 * 24 * 60 * 60;

/** Built files carry a dot in their last part; an address without one is a screen of the app. */
const FILE = /\.[a-z0-9]{1,8}$/i;

/** What is the API's own and never a page: an unknown path there stays the API's "not found". */
const API_FIRST_PARTS: ReadonlySet<string> = new Set(["api", "health", BOX_API_PREFIX.split("/")[1] ?? "box", "gate"]);

/** Whether an address belongs to the web app (a screen or one of its files) and not to the API. */
export function isPagePath(pathname: string): boolean {
  return !API_FIRST_PARTS.has(pathname.split("/")[1] ?? "");
}

export class WebPagesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebPagesError";
  }
}

/**
 * Reads the app's page once and answers for its folder from then on. Throws when the folder
 * holds no built app: an API that would hand out nothing to people should not start.
 */
export async function createWebPages(dist: string): Promise<WebPages> {
  const root = await realpath(dist).catch(() => normalize(dist));
  const page = Bun.file(join(root, "index.html"));
  if (!(await page.exists())) {
    throw new WebPagesError(`No web app in ${root}: build it first (bun run --filter @tinbox/web build).`);
  }
  const html = await page.text();

  return async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") return null;
    const { pathname } = new URL(request.url);
    if (!isPagePath(pathname)) return null;
    if (!FILE.test(pathname)) {
      return new Response(request.method === "HEAD" ? null : html, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
      });
    }
    let named: string;
    try {
      named = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    // Nothing outside the folder, whatever the address spells (`..`, a backslash, a zero byte)
    // and wherever a link inside the folder leads.
    if (named.includes("\0") || named.includes("\\")) return null;
    const spelled = normalize(join(root, named));
    if (!spelled.startsWith(root + sep)) return null;
    const wanted = await realpath(spelled).catch(() => null);
    if (wanted === null || !wanted.startsWith(root + sep)) return null;
    const file = Bun.file(wanted);
    const found = await stat(wanted).catch(() => null);
    if (found === null || !found.isFile()) return null;
    return new Response(request.method === "HEAD" ? null : file, {
      headers: {
        "content-type": file.type,
        "content-length": String(found.size),
        "cache-control": pathname.startsWith(HASHED) ? `public, max-age=${YEAR_S}, immutable` : "no-cache",
      },
    });
  };
}
