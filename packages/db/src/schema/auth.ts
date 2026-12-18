import { sql } from "drizzle-orm";
import { boolean, index, pgEnum, pgPolicy, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { appRole } from "../roles.ts";
import { currentOrg, systemOnlyPolicies } from "../tenancy.ts";
import { createdAt, timestamptz, updatedAt } from "./columns.ts";

/**
 * Sign-in tables, written only by Better Auth, which runs as tinbox_system. The property names are
 * Better Auth's field names; do not rename them. A request (tinbox_app) cannot read sessions,
 * accounts or verifications at all, and sees a user only if that user is a member of its organisation.
 */
/** The languages Tinbox speaks. Adding one is a migration (a new value) and its words in the web app. */
export const LANGUAGES = ["en", "nl"] as const;
export type Language = (typeof LANGUAGES)[number];
export const language = pgEnum("language", LANGUAGES);

export const authUser = pgTable(
  "auth_user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** Lower-case; Better Auth normalises it. */
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /**
     * The language the person chose for Tinbox; null until they choose one, when the web app
     * follows their browser. Not one of Better Auth's fields: only `/api/me` reads and writes it.
     */
    language: language("language"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("auth_user_email_key").on(t.email),
    ...systemOnlyPolicies(),
    pgPolicy("member_of_org", {
      as: "permissive",
      for: "select",
      to: appRole,
      using: sql`id in (select m.user_id from member m where m.org_id = ${currentOrg})`,
    }),
  ],
);

export const authSession = pgTable(
  "auth_session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("auth_session_token_key").on(t.token),
    index("auth_session_user_idx").on(t.userId),
    ...systemOnlyPolicies(),
  ],
);

/** How a user signs in: for email and password, `providerId` is "credential" and `password` the hash. */
export const authAccount = pgTable(
  "auth_account",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamptz("access_token_expires_at"),
    refreshTokenExpiresAt: timestamptz("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("auth_account_user_idx").on(t.userId), ...systemOnlyPolicies()],
);

/** Short-lived tokens: password resets and email checks. */
export const authVerification = pgTable(
  "auth_verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("auth_verification_identifier_idx").on(t.identifier), ...systemOnlyPolicies()],
);
