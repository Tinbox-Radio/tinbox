import { z } from "zod";

/** The API's settings, read from the environment once at start-up. */
const Config = z.object({
  /** A login role that is a member of tinbox_app; never the owner. See packages/db. */
  DATABASE_URL: z.url(),
  /** Signs session cookies. */
  AUTH_SECRET: z.string().min(32),
  /** Where people reach the web app. */
  PUBLIC_URL: z.url(),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
});

export type Config = z.infer<typeof Config>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const parsed = Config.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`The API cannot start, check the environment: ${problems}`);
  }
  return parsed.data;
}
