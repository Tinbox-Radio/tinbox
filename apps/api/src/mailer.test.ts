import { describe, expect, test } from "bun:test";
import { readConfig } from "./config.ts";
import { consoleMailer, mailerFor, mailerFromEnv, MailSettings, RESEND_URL, resendMailer } from "./mailer.ts";

const KEY = "re_abcdefgh_12345678";
const FROM = "Tinbox <alerts@tinbox.example>";

interface Call {
  url: string;
  init: RequestInit;
}

/** A pretend Resend: answers every call with `reply` and keeps what it was asked. */
function pretendResend(reply: () => Response): {
  calls: Call[];
  fetch: (url: string, init: RequestInit) => Promise<Response>;
} {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(reply());
    },
  };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const headersOf = (call: Call | undefined): Record<string, string> =>
  Object.fromEntries(new Headers(call?.init.headers).entries());

const bodyOf = (call: Call | undefined): unknown => {
  const body = call?.init.body;
  return typeof body === "string" ? JSON.parse(body) : null;
};

/** What a promise threw: its message, or null when it did not. */
const failureOf = (promise: Promise<unknown>): Promise<string | null> =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

describe("mail through Resend", () => {
  test("a mail goes to Resend's address as one recipient, from the sender, with the key", async () => {
    const resend = pretendResend(() => json(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
    const mailer = resendMailer({ apiKey: KEY, from: FROM, fetch: resend.fetch });
    await mailer.send({ to: "someone@pier.test", subject: "Hello", text: "Line one\nLine two" });
    expect(resend.calls).toHaveLength(1);
    const [call] = resend.calls;
    expect(call?.url).toBe(RESEND_URL);
    expect(call?.init.method).toBe("POST");
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect(headersOf(call)).toEqual({
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
      "user-agent": "tinbox",
    });
    expect(bodyOf(call)).toEqual({
      from: FROM,
      to: ["someone@pier.test"],
      subject: "Hello",
      text: "Line one\nLine two",
    });
  });

  test("a mail with a key asks Resend to send it once", async () => {
    const resend = pretendResend(() => json(200, { id: "x" }));
    const mailer = resendMailer({ apiKey: KEY, from: FROM, fetch: resend.fetch });
    await mailer.send({ to: "a@pier.test", subject: "S", text: "T", key: "notice-ntc_1" });
    await mailer.send({ to: "a@pier.test", subject: "S", text: "T", key: "k".repeat(400) });
    expect(headersOf(resend.calls[0])["idempotency-key"]).toBe("notice-ntc_1");
    expect(headersOf(resend.calls[1])["idempotency-key"]).toHaveLength(256);
  });

  test("a mail Resend refuses throws with its status and reason, never the address", async () => {
    const resend = pretendResend(() =>
      json(403, {
        statusCode: 403,
        name: "validation_error",
        message: "You can only send testing emails to your own email address (owner@pier.test).",
      }),
    );
    const mailer = resendMailer({ apiKey: KEY, from: FROM, fetch: resend.fetch });
    const message = (await failureOf(mailer.send({ to: "someone@pier.test", subject: "S", text: "T" }))) ?? "";
    expect(message).toStartWith("Resend did not take the mail: 403 validation_error: You can only send");
    expect(message).toContain("(<address>)");
    expect(message).not.toContain("@");
  });

  test("an answer that is not Resend's still throws, with its status", async () => {
    const resend = pretendResend(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const mailer = resendMailer({ apiKey: KEY, from: FROM, fetch: resend.fetch });
    expect(await failureOf(mailer.send({ to: "a@pier.test", subject: "S", text: "T" }))).toBe(
      "Resend did not take the mail: 502 (no reason given)",
    );
  });

  test("a network that breaks throws as it broke", async () => {
    const mailer = resendMailer({
      apiKey: KEY,
      from: FROM,
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });
    expect(await failureOf(mailer.send({ to: "a@pier.test", subject: "S", text: "T" }))).toBe("fetch failed");
  });
});

describe("which mailer the settings give", () => {
  test("both settings: Resend; neither: the console", async () => {
    const resend = pretendResend(() => json(200, { id: "x" }));
    const mailer = mailerFor({ RESEND_API_KEY: KEY, TINBOX_MAIL_FROM: FROM }, resend.fetch);
    await mailer.send({ to: "a@pier.test", subject: "S", text: "T" });
    expect(resend.calls).toHaveLength(1);
    expect(mailerFor({})).toBe(consoleMailer);
    expect(mailerFromEnv({})).toBe(consoleMailer);
    expect(mailerFromEnv({ RESEND_API_KEY: KEY, TINBOX_MAIL_FROM: FROM })).not.toBe(consoleMailer);
  });

  test("one without the other, or either one malformed, stops the start", () => {
    expect(() => mailerFromEnv({ RESEND_API_KEY: KEY })).toThrow("go together");
    expect(() => mailerFromEnv({ TINBOX_MAIL_FROM: FROM })).toThrow("go together");
    expect(() => mailerFromEnv({ RESEND_API_KEY: "sk_live_nope", TINBOX_MAIL_FROM: FROM })).toThrow("RESEND_API_KEY");
    expect(() => mailerFromEnv({ RESEND_API_KEY: KEY, TINBOX_MAIL_FROM: "Tinbox" })).toThrow("TINBOX_MAIL_FROM");
  });

  test("a sender is an address, or a name and an address", () => {
    for (const from of [
      "alerts@tinbox.example",
      "Tinbox <alerts@tinbox.example>",
      "Radio Beach alerts <a.b@mail.tinbox.example>",
    ]) {
      expect(MailSettings.safeParse({ RESEND_API_KEY: KEY, TINBOX_MAIL_FROM: from }).success).toBe(true);
    }
    for (const from of ["", "Tinbox", "<alerts@tinbox.example>", "Tinbox alerts@tinbox.example", "a@b"]) {
      expect(MailSettings.safeParse({ RESEND_API_KEY: KEY, TINBOX_MAIL_FROM: from }).success).toBe(false);
    }
  });

  test("the API's own settings hold the same rule", () => {
    const base = {
      DATABASE_URL: "postgres://tinbox_login:pw@localhost/tinbox",
      AUTH_SECRET: "a".repeat(32),
      PUBLIC_URL: "https://tinbox.example",
      TINBOX_MEDIA_ROOT: "/media",
      TINBOX_SECRET_KEY: "key",
    };
    expect(readConfig(base).RESEND_API_KEY).toBeUndefined();
    expect(readConfig({ ...base, RESEND_API_KEY: KEY, TINBOX_MAIL_FROM: FROM }).TINBOX_MAIL_FROM).toBe(FROM);
    expect(() => readConfig({ ...base, RESEND_API_KEY: KEY })).toThrow("go together");
  });
});
