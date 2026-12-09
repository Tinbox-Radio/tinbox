import type { Db } from "@tinbox/db";
import type { Auth } from "./auth.ts";
import type { Mailer } from "./mailer.ts";

/** Everything the API needs from outside. Tests pass a test database and an in-memory mailer. */
export interface AppDeps {
  db: Db;
  auth: Auth;
  mailer: Mailer;
  /** Where people reach the web app; invitation links start with it. */
  publicUrl: string;
  now: () => Date;
  /** Told about every error that becomes a 500. */
  onError: (error: unknown) => void;
}
