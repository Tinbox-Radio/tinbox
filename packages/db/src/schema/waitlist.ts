import { sql } from "drizzle-orm";
import { check, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { systemOnlyPolicies } from "../tenancy.ts";
import { timestamptz } from "./columns.ts";

/**
 * Who asked, on the public website, to hear when Tinbox takes new stations (`apps/www`). It
 * belongs to no organisation: a person on the list has no account and may never get one. One
 * row per address (kept in lower case); asking again changes the row and keeps when they first
 * asked. Only tinbox_system reads and writes it: no signed-in request ever does.
 */
export const waitlist = pgTable(
  "waitlist",
  {
    id: text("id").primaryKey(),
    /** In lower case, as typed otherwise. */
    email: text("email").notNull(),
    /** The station they are with, when they said. */
    station: text("station"),
    /** The country they are in, when they said: ISO 3166-1 alpha-2, upper case. */
    country: text("country"),
    /** The language of the page they asked on (`en`, `nl`, `fr`, `es`, ...): the one to write in. */
    language: text("language").notNull(),
    joinedAt: timestamptz("joined_at").notNull(),
    /** The last time they asked; the same as `joined_at` until they ask again. */
    askedAt: timestamptz("asked_at").notNull(),
  },
  (t) => [
    uniqueIndex("waitlist_email_idx").on(t.email),
    check(
      "waitlist_email_form",
      sql`${t.email} = lower(${t.email}) and ${t.email} ~ '^[^@[:space:]]+@[^@[:space:]]+$'`,
    ),
    check("waitlist_email_length", sql`length(${t.email}) <= 254`),
    check("waitlist_station_length", sql`length(${t.station}) between 1 and 120`),
    check("waitlist_country_form", sql`${t.country} ~ '^[A-Z]{2}$'`),
    check("waitlist_language_form", sql`${t.language} ~ '^[a-z]{2}(-[A-Z]{2})?$'`),
    ...systemOnlyPolicies(),
  ],
);
