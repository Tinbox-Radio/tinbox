/**
 * Test support: this app's `Api` on the real API, in the same process, on a real test database.
 * What the screens read is then checked against what the API really answers, so the two cannot
 * drift apart unseen. Only tests import this file (and with it `@tinbox/api`).
 */
import { TEST_PUBLIC_URL, type Person, type TestApp } from "@tinbox/api/testing";
import { createApi, type Api } from "../api/client.ts";

export interface Browser {
  api: Api;
  /** The cookies held now, as a browser would send them; null when there are none. */
  cookies(): string | null;
  /** Every call made, as `METHOD path`. */
  calls: readonly string[];
}

/**
 * A pretend browser: it keeps the cookies the API sets and sends them back, and says where it
 * comes from, as a browser does. Start it signed in by giving it a person.
 */
export function browser(app: TestApp, person?: Person): Browser {
  const jar = new Map<string, string>();
  for (const pair of person?.cookie.split("; ") ?? []) {
    const at = pair.indexOf("=");
    if (at > 0) jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const cookies = (): string | null =>
    jar.size === 0 ? null : [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const calls: string[] = [];

  const api = createApi(
    async (path, init) => {
      calls.push(`${init.method ?? "GET"} ${path}`);
      const headers = new Headers(init.headers);
      headers.set("origin", TEST_PUBLIC_URL);
      const held = cookies();
      if (held !== null) headers.set("cookie", held);
      const response = await app.app.request(path, { ...init, headers });
      for (const cookie of response.headers.getSetCookie()) {
        const [pair = ""] = cookie.split(";");
        const at = pair.indexOf("=");
        if (at <= 0) continue;
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1);
        // A cookie set to nothing, or to end at once, is a cookie taken away.
        if (value === "" || /;\s*max-age=0\b/i.test(cookie)) jar.delete(name);
        else jar.set(name, value);
      }
      return response;
    },
    async (address, init) => {
      // An address the API gave elsewhere (the stand-in bucket) is a real server: as a browser, no cookie goes there.
      calls.push(`${init.method ?? "GET"} ${new URL(address).origin}`);
      const headers = new Headers(init.headers);
      headers.set("origin", TEST_PUBLIC_URL);
      return fetch(address, { ...init, headers });
    },
  );
  return { api, cookies, calls };
}
