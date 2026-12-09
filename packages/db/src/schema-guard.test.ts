import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { APP_ROLE, SYSTEM_ROLE } from "./roles.ts";
import { SYSTEM_POLICY, TENANT_POLICY } from "./tenancy.ts";
import { createTestDatabase, type TestDatabase } from "./testing.ts";

/**
 * Tables that hold no tenant data and therefore carry no row-level security.
 * Adding a name here is a reviewed decision; a new table is protected by default or this test fails.
 */
const GLOBAL_TABLES: ReadonlySet<string> = new Set<string>();

/** Tenant tables matched on their own id instead of an org_id column. */
const SELF_KEYED: Readonly<Record<string, string>> = { org: "id" };

describe("every table is protected", () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  });

  afterAll(async () => {
    await t.dispose();
  });

  const tenantTables = async (): Promise<string[]> => {
    const rows = await t.admin(
      `select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`,
    );
    return rows.map((row) => String(row["name"])).filter((name) => !GLOBAL_TABLES.has(name));
  };

  test("there are tables to check", async () => {
    expect(await tenantTables()).toContain("station");
  });

  test("row-level security is on for every tenant table", async () => {
    const rows = await t.admin(
      `select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity`,
    );
    const unprotected = rows.map((row) => String(row["name"])).filter((name) => !GLOBAL_TABLES.has(name));
    expect(unprotected).toEqual([]);
  });

  test("every tenant table has exactly the tenant and the system policy", async () => {
    for (const table of await tenantTables()) {
      const key = SELF_KEYED[table] ?? "org_id";
      const match = `(${key} = current_setting('tinbox.org_id'::text, true))`;
      const policies = await t.admin(
        `select policyname, permissive, roles::text[] as roles, cmd, qual, with_check
           from pg_policies where schemaname = 'public' and tablename = $1 order by policyname`,
        [table],
      );
      expect({ table, policies }).toEqual({
        table,
        policies: [
          {
            policyname: SYSTEM_POLICY,
            permissive: "PERMISSIVE",
            roles: [SYSTEM_ROLE],
            cmd: "ALL",
            qual: "true",
            with_check: "true",
          },
          {
            policyname: TENANT_POLICY,
            permissive: "PERMISSIVE",
            roles: [APP_ROLE],
            cmd: "ALL",
            qual: match,
            with_check: match,
          },
        ],
      });
    }
  });

  test("org_id is NOT NULL and points at org on every tenant table", async () => {
    for (const table of await tenantTables()) {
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
      const target = String(row["target"]);
      const columns = row["columns"];
      const tenantToTenant = target !== "org" && !GLOBAL_TABLES.has(target);
      return tenantToTenant && !(Array.isArray(columns) && columns.includes("org_id"));
    });
    expect(offenders).toEqual([]);
  });
});
