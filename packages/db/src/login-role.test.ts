import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createDb } from "./client.ts";
import { ensureLoginRole, loginRoleOf, LoginRoleError, scramVerifier } from "./login-role.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";

/** What a promise was refused with; null when it was kept. */
const refused = (attempt: Promise<unknown>): Promise<unknown> =>
  attempt.then(
    () => null,
    (error: unknown) => error,
  );

describe("the role services log in with", () => {
  let t: TestDatabase;
  /** Roles belong to the whole server, so each run of this file has a name of its own. */
  const name = `tinbox_login_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const first = "first-password-0123456789";
  const second = "second-password-0123456789";

  const urlOf = (password: string, role: string = name): string => {
    const url = new URL(t.url);
    url.username = role;
    url.password = password;
    return url.href;
  };

  /** What the login check says of a role and password: null when it may be used. */
  const refusal = async (password: string, role: string = name): Promise<string | null> => {
    const db = createDb({ connectionString: urlOf(password, role), maxConnections: 1 });
    try {
      await db.verifyRole();
      return null;
    } catch (error) {
      return databaseError(Promise.reject(error));
    } finally {
      await db.close();
    }
  };

  beforeAll(async () => {
    t = await createTestDatabase();
  });

  afterAll(async () => {
    await t.admin(`drop role if exists ${name}`);
    await t.dispose();
  });

  test("a role that is not there is made, logs in with its password and passes the login check", async () => {
    expect(await ensureLoginRole(t.ownerUrl, { name, password: first })).toBe("made");
    expect(await refusal(first)).toBeNull();
    expect(await refusal("not-the-password-0123456789")).toMatch(/password authentication failed/);
  });

  test("it is a member of tinbox_app, may become tinbox_system, and is nothing more", async () => {
    const [role] = await t.admin(
      `select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication, rolcanlogin,
              pg_has_role($1, 'tinbox_app', 'USAGE') as app,
              pg_has_role($1, 'tinbox_system', 'USAGE') as system_inherited,
              pg_has_role($1, 'tinbox_system', 'SET') as system_set,
              (select count(*)::int from pg_auth_members m where m.member = r.oid) as memberships
         from pg_roles r where rolname = $1`,
      [name],
    );
    expect(role).toEqual({
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
      rolreplication: false,
      rolcanlogin: true,
      app: true,
      system_inherited: false,
      system_set: true,
      memberships: 2,
    });
  });

  test("the password itself is not what the server keeps or was sent", async () => {
    const [kept] = await t.admin("select rolpassword from pg_authid where rolname = $1", [name]);
    expect(String(kept?.["rolpassword"])).toMatch(
      /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/,
    );
    expect(String(kept?.["rolpassword"])).not.toContain(first);
  });

  test("a second run keeps the role and gives it the password of that run", async () => {
    expect(await ensureLoginRole(t.ownerUrl, { name, password: second })).toBe("kept");
    expect(await refusal(second)).toBeNull();
    expect(await refusal(first)).toMatch(/password authentication failed/);
    // And again with the same one: nothing changes for who is logged in.
    expect(await ensureLoginRole(t.ownerUrl, { name, password: second })).toBe("kept");
    expect(await refusal(second)).toBeNull();
  });

  test("a role that lost its memberships gets them back", async () => {
    await t.admin(`revoke tinbox_app from ${name}`);
    expect(await refusal(second)).toMatch(/it is not a member of tinbox_app/);
    await ensureLoginRole(t.ownerUrl, { name, password: second });
    expect(await refusal(second)).toBeNull();
  });

  test("names that are not plain, or that Postgres or Tinbox keep for themselves, are refused", async () => {
    const password = first;
    for (const bad of ["", "Tinbox", "1role", "tinbox-service", 'x"; drop role postgres; --', "a".repeat(64)]) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await refused(ensureLoginRole(t.ownerUrl, { name: bad, password }))).toBeInstanceOf(LoginRoleError);
    }
    for (const kept of ["postgres", "pg_monitor", "cloudsqlsuperuser", "tinbox_app", "tinbox_system"]) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await refused(ensureLoginRole(t.ownerUrl, { name: kept, password }))).toBeInstanceOf(LoginRoleError);
    }
  });

  test("a password that is short, or holds a space or a letter outside ASCII, is refused", async () => {
    for (const bad of ["", "short", "with a space 0123456789", "wachtwoord-café-0123456789", "x".repeat(129)]) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await refused(ensureLoginRole(t.ownerUrl, { name, password: bad }))).toBeInstanceOf(LoginRoleError);
    }
    // Nothing of that reached the server: the role still has the password it had.
    expect(await refusal(second)).toBeNull();
  });

  test("the owner cannot be made its own login role", async () => {
    const owner = new URL(t.ownerUrl).username;
    // `postgres` is refused by its name; a role of another name that owns the schema by who it is.
    const other = `tinbox_owner_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await t.admin(`create role ${other} login superuser password '${first}'`);
    try {
      const asOther = new URL(t.ownerUrl);
      asOther.username = other;
      asOther.password = first;
      expect(owner).toBe("postgres");
      expect(await databaseError(ensureLoginRole(asOther.href, { name: other, password: first }))).toMatch(
        /cannot be the role that owns the schema/,
      );
    } finally {
      await t.admin(`drop role ${other}`);
    }
  });
});

describe("a connection string's role", () => {
  test("its name and password are read, with what an address writes in percent signs", () => {
    expect(loginRoleOf("postgres://tinbox_service:abc123@localhost/tinbox")).toEqual({
      name: "tinbox_service",
      password: "abc123",
    });
    expect(loginRoleOf("postgres://tinbox_service:a%2Fb%40c@localhost/tinbox?host=/cloudsql/p:r:i")).toEqual({
      name: "tinbox_service",
      password: "a/b@c",
    });
  });

  test("one without a role or without a password is refused", () => {
    expect(() => loginRoleOf("postgres://localhost/tinbox")).toThrow(LoginRoleError);
    expect(() => loginRoleOf("postgres://tinbox_service@localhost/tinbox")).toThrow(LoginRoleError);
    expect(() => loginRoleOf("not an address")).toThrow(LoginRoleError);
  });
});

describe("what Postgres keeps of a password", () => {
  test("the same password and salt give the same verifier, another salt another", () => {
    const salt = new Uint8Array(16).fill(7);
    const verifier = scramVerifier("pencil-pencil-pencil", salt);
    expect(verifier).toBe(scramVerifier("pencil-pencil-pencil", salt));
    expect(verifier.startsWith("SCRAM-SHA-256$4096:BwcHBwcHBwcHBwcHBwcHBw==$")).toBe(true);
    expect(verifier).not.toBe(scramVerifier("pencil-pencil-pencil", new Uint8Array(16).fill(8)));
    expect(verifier).not.toBe(scramVerifier("pencil-pencil-pencim", salt));
  });
});
