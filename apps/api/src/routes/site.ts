import { newId } from "@tinbox/db";
import { waitlist } from "@tinbox/db/schema";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";

/** Where the public website's forms are sent: outside `/api`, whose forms come only from the app. */
export const SITE_API_PREFIX = "/site/v1";

/** The most asks the waitlist takes in a minute, from everyone together: a form is filled by hand. */
export const WAITLIST_PER_MINUTE = 30;

/**
 * The waitlist form as the website sends it (`apps/www`). `website` is a field people do not
 * see: a program that fills every field fills it too, and is told thanks and kept off the list.
 */
const WaitlistForm = z.object({
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .transform((email) => email.toLowerCase()),
  station: z
    .string()
    .trim()
    .max(120)
    .transform((station) => (station === "" ? null : station))
    .optional(),
  country: z
    .string()
    .trim()
    .transform((country) => country.toUpperCase())
    .pipe(z.union([z.literal(""), z.string().regex(/^[A-Z]{2}$/)]))
    .transform((country) => (country === "" ? null : country))
    .optional(),
  language: z.string().regex(/^[a-z]{2}$/),
  website: z.string().max(0).optional(),
});

/** The asks of the last minute: a time each, never more than the limit. */
function minuteWindow(limit: number) {
  const times: number[] = [];
  return (now: number): boolean => {
    while (times.length > 0 && (times[0] ?? now) <= now - 60_000) times.shift();
    if (times.length >= limit) return false;
    times.push(now);
    return true;
  };
}

/**
 * What the public website sends: for now only the waitlist. A plain form post (no script, no
 * CORS), from the website's own address and nowhere else, answered with the website's page that
 * says what came of it, in the language it was asked in:
 * - `<site>/<language>/waitlist/thanks/`: on the list (also when the address was on it already,
 *   so the form never tells who is on it);
 * - `<site>/<language>/waitlist/check/`: the address is not one;
 * - `<site>/<language>/waitlist/later/`: too many asks this minute.
 * Without a website (`siteUrl` not set) nothing here exists.
 */
export const siteRoutes = (deps: AppDeps) => {
  const allow = minuteWindow(WAITLIST_PER_MINUTE);
  return new Hono().post("/waitlist", async (c) => {
    if (deps.siteUrl === undefined) return c.json({ error: { code: "not_found", message: "Not found." } }, 404);
    const site = new URL(deps.siteUrl);
    if (c.req.header("origin") !== site.origin) {
      return c.json({ error: { code: "forbidden", message: "Send this from the website." } }, 403);
    }
    const type = c.req.header("content-type") ?? "";
    if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(type)) {
      return c.json({ error: { code: "invalid_request", message: "Send the form as a form." } }, 400);
    }
    const fields = Object.fromEntries(
      [...(await c.req.formData()).entries()].flatMap(([name, value]) =>
        typeof value === "string" ? [[name, value]] : [],
      ),
    );
    const language =
      typeof fields["language"] === "string" && /^[a-z]{2}$/.test(fields["language"]) ? fields["language"] : "en";
    const page = (what: "thanks" | "check" | "later") =>
      c.redirect(new URL(`${site.pathname.replace(/\/$/, "")}/${language}/waitlist/${what}/`, site.origin).href, 303);

    const form = WaitlistForm.safeParse(fields);
    if (!form.success) {
      // A program that filled the field nobody sees is thanked like anyone, and kept off.
      return form.error.issues.some((issue) => issue.path[0] === "website") ? page("thanks") : page("check");
    }
    const now = deps.now();
    if (!allow(now.getTime())) return page("later");
    const { email, station, country } = form.data;
    await deps.db.withSystem("waitlist", (tx) =>
      tx
        .insert(waitlist)
        .values({
          id: newId("waitlist"),
          email,
          station: station ?? null,
          country: country ?? null,
          language,
          joinedAt: now,
          askedAt: now,
        })
        .onConflictDoUpdate({
          target: waitlist.email,
          set: {
            // What they leave empty the second time stays as they said it the first.
            station: sql`coalesce(excluded.station, ${waitlist.station})`,
            country: sql`coalesce(excluded.country, ${waitlist.country})`,
            language: sql`excluded.language`,
            askedAt: sql`excluded.asked_at`,
          },
        }),
    );
    return page("thanks");
  });
};
