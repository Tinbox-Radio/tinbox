import { z } from "zod";

/** Outgoing email. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  /**
   * Names this one mail, where sending it again by mistake must not reach the person twice (an
   * alert's notice): a mail service that is given the same key within a day sends it once.
   */
  key?: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Prints each mail: for local development, and wherever no mail service is set. */
export const consoleMailer: Mailer = {
  send(mail) {
    console.warn(`[mail] to ${mail.to}: ${mail.subject}\n${mail.text}`);
    return Promise.resolve();
  },
};

/** Keeps the last `limit` mails in memory, for tests. */
export function memoryMailer(limit = 100): Mailer & { readonly sent: readonly Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    send(mail) {
      sent.push(mail);
      if (sent.length > limit) sent.shift();
      return Promise.resolve();
    },
  };
}

export const RESEND_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 10_000;
/** Resend takes an idempotency key of at most 256 characters. */
const KEY_MOST = 256;

/** What a sender is: `alerts@example.com` or `Tinbox <alerts@example.com>`, on a domain Resend has verified. */
export const MailFrom = z
  .string()
  .max(320)
  .regex(/^(?:[^<>\n]{1,100} <[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/, {
    error: "an address, or a name and an address as Name <someone@example.com>",
  });

/** A Resend API key: `re_` and letters, digits and underscores. */
export const ResendApiKey = z.string().regex(/^re_[A-Za-z0-9_]{8,200}$/, { error: "a Resend API key (re_...)" });

export interface ResendOptions {
  apiKey: string;
  from: string;
  /** Tests pass their own; by default the global fetch. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
}

/**
 * Sends each mail through Resend's API. A mail Resend does not take throws, with Resend's
 * status and reason but never the address it was for, so the one who sent it can try again.
 */
export function resendMailer(options: ResendOptions): Mailer {
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  return {
    async send(mail) {
      const headers: Record<string, string> = {
        authorization: `Bearer ${options.apiKey}`,
        "content-type": "application/json",
        "user-agent": "tinbox",
      };
      if (mail.key !== undefined) headers["idempotency-key"] = mail.key.slice(0, KEY_MOST);
      const response = await send(RESEND_URL, {
        method: "POST",
        headers,
        body: JSON.stringify({ from: options.from, to: [mail.to], subject: mail.subject, text: mail.text }),
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      throw new Error(`Resend did not take the mail: ${response.status} ${await reasonOf(response)}`);
    },
  };
}

const ResendError = z.object({ name: z.string().max(100).optional(), message: z.string().optional() });

/** Resend's own words for what went wrong, with any address in them taken out. */
async function reasonOf(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not Resend's JSON: a proxy's page, say. Its status says enough.
  }
  const parsed = ResendError.safeParse(body);
  if (!parsed.success) return "(no reason given)";
  const message = (parsed.data.message ?? "").replaceAll(/[^\s@<>()"']+@[^\s@<>()"']+/g, "<address>").slice(0, 300);
  return (
    [parsed.data.name, message].filter((part) => part !== undefined && part !== "").join(": ") || "(no reason given)"
  );
}

/** The two settings that send mail through Resend. Both, or neither: then mail is printed. */
export const mailFields = { RESEND_API_KEY: ResendApiKey.optional(), TINBOX_MAIL_FROM: MailFrom.optional() };

export const MAIL_PAIRED =
  "RESEND_API_KEY and TINBOX_MAIL_FROM go together: set both to send mail, or neither to print it";

export function mailPaired(settings: {
  RESEND_API_KEY?: string | undefined;
  TINBOX_MAIL_FROM?: string | undefined;
}): boolean {
  return (settings.RESEND_API_KEY === undefined) === (settings.TINBOX_MAIL_FROM === undefined);
}

export const MailSettings = z.object(mailFields).refine(mailPaired, { message: MAIL_PAIRED });

export type MailSettings = z.infer<typeof MailSettings>;

/** Resend when both settings are there, else the console. */
export function mailerFor(settings: MailSettings, fetchMail?: ResendOptions["fetch"]): Mailer {
  if (settings.RESEND_API_KEY === undefined || settings.TINBOX_MAIL_FROM === undefined) return consoleMailer;
  return resendMailer({
    apiKey: settings.RESEND_API_KEY,
    from: settings.TINBOX_MAIL_FROM,
    ...(fetchMail === undefined ? {} : { fetch: fetchMail }),
  });
}

/** For a script: reads the two settings from the environment, and stops with a clear word if they are off. */
export function mailerFromEnv(env: Record<string, string | undefined>): Mailer {
  const settings = MailSettings.safeParse({
    RESEND_API_KEY: env["RESEND_API_KEY"],
    TINBOX_MAIL_FROM: env["TINBOX_MAIL_FROM"],
  });
  if (!settings.success) {
    const problems = settings.error.issues.map((issue) => `${issue.path.join(".") || "mail"}: ${issue.message}`);
    throw new Error(`Mail cannot be sent, check the environment: ${problems.join("; ")}`);
  }
  return mailerFor(settings.data);
}
