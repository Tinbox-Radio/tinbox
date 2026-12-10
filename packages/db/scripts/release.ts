/**
 * What a release needs of the database, in one run that is safe to repeat: every migration
 * that has not run yet, then the role the services log in with.
 *
 *   DATABASE_OWNER_URL=postgres://owner:...@host/tinbox DATABASE_URL=postgres://tinbox_service:...@host/tinbox \
 *     bun packages/db/scripts/release.ts
 *
 * DATABASE_OWNER_URL is the role that owns the schema. DATABASE_URL is the very string the
 * services are started with: its role is made if it is not there, is given that password, and
 * the run ends by logging in as it and checking that row-level security applies to it.
 */
import { createDb } from "../src/client.ts";
import { ensureLoginRole, loginRoleOf } from "../src/login-role.ts";
import { runMigrations } from "../src/migrate.ts";

const ownerUrl = process.env["DATABASE_OWNER_URL"];
const loginUrl = process.env["DATABASE_URL"];
if (!ownerUrl || !loginUrl) {
  console.error("Set DATABASE_OWNER_URL (the role that owns the schema) and DATABASE_URL (what the services use).");
  process.exit(2);
}
await runMigrations(ownerUrl);
console.log("Migrations are up to date.");
const role = loginRoleOf(loginUrl);
const outcome = await ensureLoginRole(ownerUrl, role);
console.log(
  outcome === "made" ? `The login role ${role.name} was made.` : `The login role ${role.name} is up to date.`,
);
const db = createDb({ connectionString: loginUrl, maxConnections: 1 });
try {
  await db.verifyRole();
} finally {
  await db.close();
}
console.log(`${role.name} logs in, and row-level security applies to it.`);
