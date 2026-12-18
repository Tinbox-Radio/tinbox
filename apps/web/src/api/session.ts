import { z } from "zod";
import { LANGUAGES, type Lang } from "../lib/language.ts";
import { Anything, type Api, type CallOptions } from "./client.ts";

/** The shortest password the API takes (its `MIN_PASSWORD_LENGTH`; `session.test.ts` holds the two together). */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export const Me = z.object({
  user: z.object({ id: z.string(), email: z.string(), name: z.string() }),
  /** The language the person chose; null until they choose one. */
  language: z.enum(LANGUAGES).nullable(),
  /** The organisations the caller is a member of, by name. */
  orgs: z.array(z.object({ id: z.string(), name: z.string(), slug: z.string(), role: z.enum(["owner", "member"]) })),
});
export type Me = z.infer<typeof Me>;
export type OrgOfMine = Me["orgs"][number];

/** Who is signed in. Refused with 401 when nobody is. */
export const readMe = (api: Api, options?: CallOptions): Promise<Me> => api.get("/api/me", Me, options);

/** Keeps the language on the person's account, for every browser they sign in on. */
export const chooseLanguage = (api: Api, language: Lang): Promise<unknown> =>
  api.send("PUT", "/api/me/language", { language }, z.object({ language: z.enum(LANGUAGES) }));

export const signIn = (api: Api, input: { email: string; password: string }): Promise<unknown> =>
  api.send("POST", "/api/auth/sign-in/email", { email: input.email, password: input.password }, Anything);

export const signOut = (api: Api): Promise<unknown> => api.send("POST", "/api/auth/sign-out", {}, Anything);

/** Where the link in the mail ends up, with `?token=` (or `?error=` when it no longer works). */
export const RESET_PATH = "/reset-password";

/**
 * Sends a mail with a link to choose a new password, if the address has an account. The answer
 * is the same when it has none, so nobody learns who has an account here.
 */
export const askForPasswordReset = (api: Api, email: string): Promise<unknown> =>
  api.send("POST", "/api/auth/request-password-reset", { email, redirectTo: RESET_PATH }, Anything);

export const choosePassword = (api: Api, input: { token: string; password: string }): Promise<unknown> =>
  api.send("POST", "/api/auth/reset-password", { token: input.token, newPassword: input.password }, Anything);
