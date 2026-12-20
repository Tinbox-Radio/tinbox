import { GateEndpoint, SshKey } from "@tinbox/contract";
import { z } from "zod";
import { MAIL_PAIRED, mailFields, mailPaired } from "./mailer.ts";

/** The API's settings, read from the environment once at start-up. */
const Config = z
  .object({
    /** A login role that is a member of tinbox_app; never the owner. See packages/db. */
    DATABASE_URL: z.url(),
    /** Signs session cookies. */
    AUTH_SECRET: z.string().min(32),
    /** Where people reach the web app. */
    PUBLIC_URL: z.url(),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    /** The media store's folder (a disk, or a mounted bucket): the same one the worker writes to. */
    TINBOX_MEDIA_ROOT: z.string().min(1),
    /**
     * The Cloud Storage bucket mounted at `TINBOX_MEDIA_ROOT`, where there is one: uploads then go
     * to it directly (a deployed API takes no request over 32 MiB), opened with the token of the
     * service the API runs as. Not set on a disk, where files are sent to the API itself.
     */
    TINBOX_MEDIA_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/)
      .optional(),
    /**
     * 32 random bytes in base64 (`openssl rand -base64 32`). Seals the passwords of feed sources,
     * and the tokens boxes sign in with are made with a key derived from it.
     */
    TINBOX_SECRET_KEY: z.string().min(1),
    /** Where uploads wait while they are measured; the system's temporary folder when not set. */
    TINBOX_SCRATCH: z.string().min(1).optional(),
    /**
     * The folder of the built web app (`apps/web/dist`), which the API then hands out at its own
     * address: set wherever Tinbox is deployed. Not set in development, where Vite serves it.
     */
    TINBOX_WEB_DIST: z.string().min(1).optional(),
    /**
     * Where the gate takes WireGuard from boxes (`203.0.113.7:51820`): its fixed address. Without
     * it no box is given a tunnel.
     */
    TINBOX_GATE_ENDPOINT: GateEndpoint.optional(),
    /** What the gate signs in to `/gate/v1` with. Without it the gate is let in nowhere. */
    TINBOX_GATE_TOKEN: z.string().min(32).max(512).optional(),
    /**
     * The public keys that may log in to every box's SSH through the gate, one a line, as in an
     * authorized_keys file without options. A line that is not one stops the start.
     */
    TINBOX_SUPPORT_SSH_KEYS: z
      .string()
      .optional()
      .transform((text) =>
        (text ?? "")
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "" && !line.startsWith("#")),
      )
      .pipe(z.array(SshKey).max(50)),
    /**
     * Where the public website is (`https://tinboxradio.com`): the only address its waitlist form
     * is taken from, and the one people are sent back to. Without it the API takes no such form.
     */
    TINBOX_SITE_URL: z.url().optional(),
    /** Which commit this build is; the image sets it, and `/health` repeats it. */
    TINBOX_REVISION: z
      .string()
      .regex(/^[\w.-]{1,64}$/)
      .optional(),
    /**
     * Mail goes out through Resend with both of these: an API key, and the sender on a domain
     * Resend has verified (`Tinbox <alerts@example.com>`). Without either, mail is printed to the log.
     */
    ...mailFields,
  })
  .refine(mailPaired, { message: MAIL_PAIRED, path: ["RESEND_API_KEY"] });

export type Config = z.infer<typeof Config>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const parsed = Config.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`The API cannot start, check the environment: ${problems}`);
  }
  return parsed.data;
}
