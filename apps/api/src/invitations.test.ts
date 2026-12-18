import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { provisionOrg } from "./services/provision.ts";
import { INVITATION_DAYS } from "./services/invitations.ts";
import { createTestApp, TEST_PASSWORD, type Person, type TestApp } from "./testing.ts";

const DAY = 24 * 60 * 60 * 1000;
const Station = z.object({ id: z.string() });

describe("invitations", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let stationId: string;

  const invite = (email: string, stationRoles: { stationId: string; role: string }[] = [], role = "member") =>
    api.call("POST", `/api/orgs/${org.orgId}/invitations`, {
      cookie: org.owner.cookie,
      body: { email, role, stationRoles },
    });

  const accept = (email: string, options: { cookie?: string | undefined; body?: unknown } = {}) =>
    api.call("POST", `/api/invitations/${api.invitationToken(email)}/accept`, {
      cookie: options.cookie,
      body: options.body ?? { name: "New Person", password: TEST_PASSWORD },
    });

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("invites");
    const created = await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
      cookie: org.owner.cookie,
      body: { name: "Main", slug: "main", timezone: "Europe/Brussels" },
    });
    stationId = Station.parse(created.body).id;
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("provisioning mails the first owner a link, and stores only the token's hash", async () => {
    const token = api.invitationToken("owner@invites.test");
    const stored = await api.t.admin(
      "select token_hash, invited_by from invitation where org_id = $1 order by created_at limit 1",
      [org.orgId],
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.["invited_by"]).toBe("operator");
    expect(stored[0]?.["token_hash"]).not.toBe(token);
    expect(String(stored[0]?.["token_hash"])).toMatch(/^[0-9a-f]{64}$/);
  });

  test("two organisations cannot share a slug", async () => {
    const again: unknown = await provisionOrg(
      { db: api.t.db, mailer: { send: () => Promise.resolve() }, publicUrl: "https://x.test", now: () => new Date() },
      { name: "Copy", slug: "invites", ownerEmail: "copy@example.test" },
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(again).toMatchObject({ status: 409 });
  });

  test("the link shows who invites and whether an account exists", async () => {
    expect((await invite("ann@example.test")).status).toBe(201);
    const shown = await api.call("GET", `/api/invitations/${api.invitationToken("ann@example.test")}`);
    expect(shown).toEqual({
      status: 200,
      body: { orgName: "Radio invites", email: "ann@example.test", accountExists: false },
      cookie: null,
    });
  });

  test("a new person accepts with a name and password and is signed in as a member with their roles", async () => {
    await invite("bea@example.test", [{ stationId, role: "programmer" }]);
    const accepted = await accept("bea@example.test");
    expect(accepted).toMatchObject({ status: 200, body: { orgId: org.orgId } });
    expect(accepted.cookie).not.toBeNull();

    const view = await api.call("GET", `/api/orgs/${org.orgId}`, { cookie: accepted.cookie ?? undefined });
    expect(view).toMatchObject({
      status: 200,
      body: {
        role: "member",
        stations: [
          {
            id: stationId,
            roles: ["programmer"],
            permissions: ["station.view", "programming.edit", "bulletins.edit", "alerts.acknowledge"],
          },
        ],
      },
    });
  });

  test("a link works once", async () => {
    await invite("cas@example.test");
    const token = api.invitationToken("cas@example.test");
    expect((await accept("cas@example.test")).status).toBe(200);
    expect((await api.call("GET", `/api/invitations/${token}`)).status).toBe(404);
    const again = await api.call("POST", `/api/invitations/${token}/accept`, {
      body: { name: "x", password: TEST_PASSWORD },
    });
    expect(again.status).toBe(404);
  });

  test("an unknown token is not found", async () => {
    expect((await api.call("GET", "/api/invitations/not-a-token")).status).toBe(404);
    expect((await api.call("POST", "/api/invitations/not-a-token/accept", { body: {} })).status).toBe(404);
  });

  test("a new person must choose a password of at least 10 characters", async () => {
    await invite("dan@example.test");
    expect((await accept("dan@example.test", { body: {} })).status).toBe(400);
    expect((await accept("dan@example.test", { body: { name: "Dan", password: "short" } })).status).toBe(400);
    expect(await api.t.admin("select 1 from auth_user where email = 'dan@example.test'")).toEqual([]);
    expect((await accept("dan@example.test")).status).toBe(200);
  });

  test("inviting the same address again revokes the earlier link", async () => {
    await invite("eva@example.test");
    const first = api.invitationToken("eva@example.test");
    await invite("eva@example.test");
    const second = api.invitationToken("eva@example.test");
    expect(second).not.toBe(first);
    expect((await api.call("GET", `/api/invitations/${first}`)).status).toBe(404);
    expect((await api.call("GET", `/api/invitations/${second}`)).status).toBe(200);
  });

  test("the invitation is in the language of who invites, and its link works the same", async () => {
    const invited = await api.call("POST", `/api/orgs/${org.orgId}/invitations`, {
      cookie: org.owner.cookie,
      body: { email: "wout@example.test", role: "member", stationRoles: [{ stationId, role: "viewer" }] },
      headers: { "accept-language": "nl-BE, nl;q=0.9, en;q=0.5" },
    });
    expect(invited.status).toBe(201);
    const mail = api.mails.findLast((sent) => sent.to === "wout@example.test");
    expect(mail?.subject).toStartWith("Je bent uitgenodigd voor ");
    const link = await api.call("GET", `/api/invitations/${api.invitationToken("wout@example.test")}`);
    expect(link.status).toBe(200);
  });

  test("a revoked invitation stops working and leaves the list", async () => {
    const created = await invite("fay@example.test");
    const { id } = z.object({ id: z.string() }).parse(created.body);
    const token = api.invitationToken("fay@example.test");
    const revoked = await api.call("DELETE", `/api/orgs/${org.orgId}/invitations/${id}`, { cookie: org.owner.cookie });
    expect(revoked.status).toBe(204);
    expect((await api.call("GET", `/api/invitations/${token}`)).status).toBe(404);
    const list = await api.call("GET", `/api/orgs/${org.orgId}/invitations`, { cookie: org.owner.cookie });
    expect(JSON.stringify(list.body)).not.toContain("fay@example.test");
    const twice = await api.call("DELETE", `/api/orgs/${org.orgId}/invitations/${id}`, { cookie: org.owner.cookie });
    expect(twice.status).toBe(404);
  });

  test("someone with an account must be signed in to it to accept", async () => {
    const other = await api.newOrg("elsewhere");
    await invite(other.owner.email, [{ stationId, role: "viewer" }]);
    const shown = await api.call("GET", `/api/invitations/${api.invitationToken(other.owner.email)}`);
    expect(shown).toMatchObject({ body: { accountExists: true } });

    expect((await accept(other.owner.email, { body: {} })).status).toBe(401);
    expect((await accept(other.owner.email, { cookie: org.owner.cookie, body: {} })).status).toBe(401);
    // A name and password must not take the account over.
    expect((await accept(other.owner.email)).status).toBe(401);

    const accepted = await accept(other.owner.email, { cookie: other.owner.cookie, body: {} });
    expect(accepted).toMatchObject({ status: 200, body: { orgId: org.orgId } });
    const me = await api.call("GET", "/api/me", { cookie: other.owner.cookie });
    expect(me).toMatchObject({
      body: {
        orgs: [
          { slug: "elsewhere", role: "owner" },
          { slug: "invites", role: "member" },
        ],
      },
    });
  });

  test("a member cannot be invited again", async () => {
    expect(await invite(org.owner.email)).toMatchObject({ status: 409, body: { error: { code: "already_member" } } });
  });

  test("roles for an unknown station are refused", async () => {
    const reply = await invite("gus@example.test", [{ stationId: "stn_00000000000000000000000000", role: "viewer" }]);
    expect(reply.status).toBe(400);
  });

  test("a station archived after the invitation is skipped on accept", async () => {
    const extra = await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
      cookie: org.owner.cookie,
      body: { name: "Pop-up", slug: "pop-up", timezone: "Europe/Brussels" },
    });
    const extraId = Station.parse(extra.body).id;
    await invite("hal@example.test", [
      { stationId, role: "viewer" },
      { stationId: extraId, role: "admin" },
    ]);
    await api.call("PATCH", `/api/orgs/${org.orgId}/stations/${extraId}`, {
      cookie: org.owner.cookie,
      body: { archived: true },
    });
    expect((await accept("hal@example.test")).status).toBe(200);
    const roles = await api.t.admin(
      "select r.station_id, r.role from station_role r join auth_user u on u.id = r.user_id where u.email = 'hal@example.test'",
    );
    expect(roles).toEqual([{ station_id: stationId, role: "viewer" }]);
  });

  test("an invitation expires after a week", async () => {
    await invite("ida@example.test");
    const token = api.invitationToken("ida@example.test");
    api.advance((INVITATION_DAYS - 1) * DAY);
    expect((await api.call("GET", `/api/invitations/${token}`)).status).toBe(200);
    api.advance(DAY + 1);
    expect((await api.call("GET", `/api/invitations/${token}`)).status).toBe(404);
    expect((await accept("ida@example.test")).status).toBe(404);
    expect(await api.t.admin("select 1 from auth_user where email = 'ida@example.test'")).toEqual([]);
  });

  test("joining is in the audit trail", async () => {
    const rows = await api.t.admin(
      "select action, actor_kind from audit_log where org_id = $1 and action in ('org.create', 'member.join', 'invitation.create', 'invitation.revoke') order by id",
      [org.orgId],
    );
    const actions = rows.map((row) => row["action"]);
    expect(actions.slice(0, 2)).toEqual(["org.create", "member.join"]);
    expect(actions).toContain("invitation.create");
    expect(actions).toContain("invitation.revoke");
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
