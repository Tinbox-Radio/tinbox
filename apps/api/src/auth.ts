import { langOf } from "./language.ts";
import { newId, type Db, type IdKind } from "@tinbox/db";
import { authAccount, authSession, authUser, authVerification } from "@tinbox/db/schema";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { Mailer } from "./mailer.ts";

export const AUTH_BASE_PATH = "/api/auth";
export const MIN_PASSWORD_LENGTH = 10;

export interface AuthOptions {
  db: Db;
  mailer: Mailer;
  /** Signs session cookies; at least 32 characters, from the environment. */
  secret: string;
  /** Where people reach the web app, such as https://app.tinbox.example. */
  publicUrl: string;
  /** Tests turn Better Auth's own log lines off. */
  quiet?: boolean;
}

const ID_KINDS: Readonly<Record<string, IdKind>> = {
  user: "user",
  session: "session",
  account: "account",
  verification: "verification",
};

/**
 * Sign-in with Better Auth: email and password, sessions in our own Postgres. It runs as
 * tinbox_system and is the only code that touches the auth_* tables.
 *
 * Nobody signs up on their own: an account is made by accepting an invitation
 * (services/invitations.ts), which calls sign-up from the server.
 */
export function createAuth(options: AuthOptions) {
  return betterAuth({
    appName: "Tinbox",
    baseURL: options.publicUrl,
    basePath: AUTH_BASE_PATH,
    secret: options.secret,
    trustedOrigins: [options.publicUrl],
    telemetry: { enabled: false },
    logger: { disabled: options.quiet === true },
    database: drizzleAdapter(options.db.systemHandle("sign-in"), {
      provider: "pg",
      schema: { user: authUser, session: authSession, account: authAccount, verification: authVerification },
    }),
    advanced: {
      database: {
        generateId: ({ model }) => {
          const kind = ID_KINDS[model];
          if (!kind) throw new Error(`no id prefix for the auth table ${model}`);
          return newId(kind);
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      // In the language of the page it was asked from, which is the person's own when they
      // chose one there (the web app sends it with every call).
      sendResetPassword: async ({ user, url }, request) => {
        const dutch = langOf(request?.headers.get("accept-language")) === "nl";
        await options.mailer.send(
          dutch
            ? {
                to: user.email,
                subject: "Kies een nieuw wachtwoord voor Tinbox",
                text: `Open deze link om een nieuw wachtwoord te kiezen. Hij werkt een uur lang.\n\n${url}\n\nVroeg je hier niet om, dan mag je deze mail negeren.`,
              }
            : {
                to: user.email,
                subject: "Reset your Tinbox password",
                text: `Open this link to choose a new password. It works for one hour.\n\n${url}\n\nIf you did not ask for this, ignore this mail.`,
              },
        );
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // A request from outside carries a Request; a call from our own server code does not.
        if (ctx.path === "/sign-up/email" && ctx.request) {
          throw new APIError("FORBIDDEN", { message: "Accounts are made by invitation." });
        }
        await Promise.resolve();
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
