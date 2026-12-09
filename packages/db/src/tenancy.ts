import { sql, type SQL } from "drizzle-orm";
import { pgPolicy, text, type PgPolicy } from "drizzle-orm/pg-core";
import { appRole, systemRole } from "./roles.ts";

/** The caller's organisation inside withOrg(); NULL outside it, which matches no row. */
export const currentOrg: SQL = sql`current_setting('tinbox.org_id', true)`;

/** Names of the two policies every tenant table carries; schema-guard.test.ts checks them. */
export const TENANT_POLICY = "tenant";
export const SYSTEM_POLICY = "system";

/**
 * The `org_id` column of a tenant table. The foreign key is declared on the table (see schema/)
 * so this file does not import the org table.
 */
export const orgIdColumn = () => text("org_id").notNull();

/**
 * Row-level security for a tenant table: tinbox_app reads and writes only rows of the current
 * organisation, tinbox_system all rows. Spread into the table's third argument:
 *
 *   pgTable("station", { orgId: orgIdColumn(), ... }, (t) => [...tenantPolicies(), index(...)])
 */
export function tenantPolicies(match: SQL = sql`org_id = ${currentOrg}`): PgPolicy[] {
  return [
    pgPolicy(TENANT_POLICY, { as: "permissive", for: "all", to: appRole, using: match, withCheck: match }),
    pgPolicy(SYSTEM_POLICY, { as: "permissive", for: "all", to: systemRole, using: sql`true`, withCheck: sql`true` }),
  ];
}

/**
 * Row-level security for a table only tinbox_system may touch, such as sessions and password
 * hashes. tinbox_app has no policy there, so a request can never read it, whatever it asks.
 */
export function systemOnlyPolicies(): PgPolicy[] {
  return [
    pgPolicy(SYSTEM_POLICY, { as: "permissive", for: "all", to: systemRole, using: sql`true`, withCheck: sql`true` }),
  ];
}
