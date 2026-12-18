import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestApp, TEST_PASSWORD, type Person, type TestApp } from "./testing.ts";

describe("sign-in", () => {
  let api: TestApp;
  let owner: Person;

  beforeAll(async () => {
    api = await createTestApp();
    ({ owner } = await api.newOrg("signin"));
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("nobody can sign up on their own", async () => {
    const reply = await api.call("POST", "/api/auth/sign-up/email", {
      body: { email: "stranger@example.test", name: "Stranger", password: TEST_PASSWORD },
    });
    expect(reply.status).toBe(403);
    expect(await api.t.admin("select 1 from auth_user where email = 'stranger@example.test'")).toEqual([]);
  });

  test("without a session, the API answers 401", async () => {
    expect(await api.call("GET", "/api/me")).toMatchObject({
      status: 401,
      body: { error: { code: "unauthenticated" } },
    });
    expect((await api.call("GET", "/api/me", { cookie: "better-auth.session_token=forged" })).status).toBe(401);
  });

  test("an invited account signs in with its password and reads /api/me", async () => {
    const signedIn = await api.signIn(owner.email);
    expect(signedIn.status).toBe(200);
    expect(signedIn.cookie).not.toBeNull();
    const me = await api.call("GET", "/api/me", { cookie: signedIn.cookie ?? undefined });
    expect(me).toMatchObject({
      status: 200,
      body: { user: { id: owner.userId, email: owner.email }, orgs: [{ slug: "signin", role: "owner" }] },
    });
  });

  test("a person chooses the language of Tinbox, and only for themselves", async () => {
    const { cookie } = await api.signIn(owner.email);
    const asked = { cookie: cookie ?? undefined };
    expect(await api.call("GET", "/api/me", asked)).toMatchObject({ status: 200, body: { language: null } });

    const chose = await api.call("PUT", "/api/me/language", { ...asked, body: { language: "nl" } });
    expect(chose).toMatchObject({ status: 200, body: { language: "nl" } });
    expect(await api.call("GET", "/api/me", asked)).toMatchObject({ body: { language: "nl" } });

    // A language Tinbox does not speak, or no session, changes nothing.
    expect((await api.call("PUT", "/api/me/language", { ...asked, body: { language: "fr" } })).status).toBe(400);
    expect((await api.call("PUT", "/api/me/language", { body: { language: "en" } })).status).toBe(401);
    expect(await api.call("GET", "/api/me", asked)).toMatchObject({ body: { language: "nl" } });
  });

  test("a wrong password is refused", async () => {
    const reply = await api.signIn(owner.email, "not the password");
    expect(reply.status).toBe(401);
    expect(reply.cookie).toBeNull();
  });

  test("the password is stored as a hash, and the account counts as verified", async () => {
    const [account] = await api.t.admin(
      "select a.password, u.email_verified from auth_account a join auth_user u on u.id = a.user_id where u.id = $1",
      [owner.userId],
    );
    expect(account?.["email_verified"]).toBe(true);
    expect(String(account?.["password"])).not.toContain(TEST_PASSWORD);
  });

  test("ids of the sign-in tables carry their prefix", async () => {
    const [row] = await api.t.admin(
      `select u.id as usr, s.id as ses, a.id as acc from auth_user u
         join auth_session s on s.user_id = u.id join auth_account a on a.user_id = u.id where u.id = $1 limit 1`,
      [owner.userId],
    );
    expect(String(row?.["usr"])).toMatch(/^usr_[0-9a-z]{26}$/);
    expect(String(row?.["ses"])).toMatch(/^ses_[0-9a-z]{26}$/);
    expect(String(row?.["acc"])).toMatch(/^acc_[0-9a-z]{26}$/);
  });

  test("signing out ends the session", async () => {
    const signedIn = await api.signIn(owner.email);
    const cookie = signedIn.cookie ?? undefined;
    expect((await api.call("POST", "/api/auth/sign-out", { cookie, body: {} })).status).toBe(200);
    expect((await api.call("GET", "/api/me", { cookie })).status).toBe(401);
  });

  test("a forgotten password is reset by mail, and old sessions stop working", async () => {
    const before = await api.signIn(owner.email);
    const asked = await api.call("POST", "/api/auth/request-password-reset", {
      body: { email: owner.email, redirectTo: "/reset" },
    });
    expect(asked.status).toBe(200);
    const mail = api.mails.findLast((sent) => sent.to === owner.email && sent.subject.includes("Reset"));
    const token = mail?.text.match(/reset-password\/([\w-]+)/)?.[1];
    expect(token).toBeDefined();

    const newPassword = "a brand new password";
    const reset = await api.call("POST", "/api/auth/reset-password", { body: { token, newPassword } });
    expect(reset.status).toBe(200);
    expect((await api.signIn(owner.email)).status).toBe(401);
    expect((await api.signIn(owner.email, newPassword)).status).toBe(200);
    expect((await api.call("GET", "/api/me", { cookie: before.cookie ?? undefined })).status).toBe(401);
  });

  test("the reset mail is in the language of the page it was asked from", async () => {
    const asked = await api.call("POST", "/api/auth/request-password-reset", {
      body: { email: owner.email, redirectTo: "/reset" },
      headers: { "accept-language": "nl-BE, nl;q=0.9, en;q=0.5" },
    });
    expect(asked.status).toBe(200);
    const mail = api.mails.at(-1);
    expect(mail?.subject).toBe("Kies een nieuw wachtwoord voor Tinbox");
    expect(mail?.text).toContain("Hij werkt een uur lang.");
  });

  test("asking to reset an unknown address looks the same and sends nothing", async () => {
    const count = api.mails.length;
    const asked = await api.call("POST", "/api/auth/request-password-reset", {
      body: { email: "nobody@example.test", redirectTo: "/reset" },
    });
    expect(asked.status).toBe(200);
    expect(api.mails.length).toBe(count);
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
