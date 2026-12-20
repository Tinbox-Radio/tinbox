import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { APP_ROLE, SYSTEM_ROLE } from "./roles.ts";
import { SYSTEM_POLICY, TENANT_POLICY } from "./tenancy.ts";
import { createTestDatabase, type TestDatabase } from "./testing.ts";

/**
 * Every table is a tenant table unless it is named here. A tenant table carries org_id and the
 * tenant and system policies, so a new table is protected by default or this file fails.
 * Adding a name to one of these lists is a reviewed decision.
 */

/** Only tinbox_system may touch these: a request can never read a session or a password hash. */
const SYSTEM_ONLY: ReadonlySet<string> = new Set([
  "auth_session",
  "auth_account",
  "auth_verification",
  "system_release",
  // The gate into boxes: its own key, one row for the whole cloud.
  "gate",
  // Who asked on the public website to hear when Tinbox takes new stations: nobody's tenant data.
  "waitlist",
]);

/** Tenant tables matched on their own id instead of an org_id column. */
const SELF_KEYED: Readonly<Record<string, string>> = { org: "id" };

/** Tables that are not tenant data and may be pointed at without org_id in the key. */
const SHARED_TARGETS: ReadonlySet<string> = new Set(["org", "auth_user"]);

interface Policy {
  policyname: string;
  permissive: string;
  roles: string[];
  cmd: string;
  qual: string | null;
  with_check: string | null;
}

const systemPolicy: Policy = {
  policyname: SYSTEM_POLICY,
  permissive: "PERMISSIVE",
  roles: [SYSTEM_ROLE],
  cmd: "ALL",
  qual: "true",
  with_check: "true",
};

const tenantPolicy = (key: string): Policy => {
  const match = `(${key} = current_setting('tinbox.org_id'::text, true))`;
  return {
    policyname: TENANT_POLICY,
    permissive: "PERMISSIVE",
    roles: [APP_ROLE],
    cmd: "ALL",
    qual: match,
    with_check: match,
  };
};

/** Tables with policies of their own. */
const SPECIAL: Readonly<Record<string, Policy[]>> = {
  // A request sees a user only if that user is a member of its organisation, and cannot change one.
  auth_user: [
    {
      policyname: "member_of_org",
      permissive: "PERMISSIVE",
      roles: [APP_ROLE],
      cmd: "SELECT",
      qual: "(id IN ( SELECT m.user_id\n   FROM member m\n  WHERE (m.org_id = current_setting('tinbox.org_id'::text, true))))",
      with_check: null,
    },
    systemPolicy,
  ],
};

const expectedPolicies = (table: string): Policy[] => {
  const special = SPECIAL[table];
  if (special) return special;
  if (SYSTEM_ONLY.has(table)) return [systemPolicy];
  return [systemPolicy, tenantPolicy(SELF_KEYED[table] ?? "org_id")];
};

const isTenant = (table: string): boolean => !SYSTEM_ONLY.has(table) && !(table in SPECIAL);

describe("every table is protected", () => {
  let t: TestDatabase;
  let tables: string[] = [];

  beforeAll(async () => {
    t = await createTestDatabase();
    const rows = await t.admin(
      `select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`,
    );
    tables = rows.map((row) => String(row["name"]));
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("there are tables to check, and every listed exception exists", () => {
    expect(tables).toContain("station");
    for (const name of [...SYSTEM_ONLY, ...Object.keys(SPECIAL), ...Object.keys(SELF_KEYED), ...SHARED_TARGETS]) {
      expect(tables).toContain(name);
    }
  });

  test("row-level security is on for every table", async () => {
    const rows = await t.admin(
      `select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  test("every table has exactly the policies its kind calls for", async () => {
    for (const table of tables) {
      const policies = await t.admin(
        `select policyname, permissive, roles::text[] as roles, cmd, qual, with_check
           from pg_policies where schemaname = 'public' and tablename = $1 order by policyname`,
        [table],
      );
      const actual: unknown = { table, policies };
      expect(actual).toEqual({ table, policies: expectedPolicies(table) });
    }
  });

  test("org_id is NOT NULL and points at org on every tenant table", async () => {
    for (const table of tables.filter(isTenant)) {
      if (SELF_KEYED[table]) continue;
      const rows = await t.admin(
        `select a.attnotnull as not_null,
                exists (
                  select from pg_constraint k
                   where k.conrelid = a.attrelid and k.contype = 'f'
                     and k.confrelid = 'public.org'::regclass and k.conkey = array[a.attnum]
                ) as references_org
           from pg_attribute a
          where a.attrelid = ('public.' || quote_ident($1))::regclass and a.attname = 'org_id'`,
        [table],
      );
      expect({ table, rows }).toEqual({ table, rows: [{ not_null: true, references_org: true }] });
    }
  });

  test("a foreign key between tenant tables always includes org_id", async () => {
    // Foreign keys are checked past row-level security, so only the key itself can stop a row
    // in one organisation from pointing at a row in another.
    const rows = await t.admin(
      `select k.conname as name, k.conrelid::regclass::text as source, k.confrelid::regclass::text as target,
              (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
                where a.attrelid = k.conrelid and a.attnum = any (k.conkey)) as columns
         from pg_constraint k
        where k.contype = 'f' and k.connamespace = 'public'::regnamespace`,
    );
    const offenders = rows.filter((row) => {
      const columns = row["columns"];
      const crossesTenantRows = isTenant(String(row["source"])) && !SHARED_TARGETS.has(String(row["target"]));
      return crossesTenantRows && !(Array.isArray(columns) && columns.includes("org_id"));
    });
    expect(offenders).toEqual([]);
  });
});
