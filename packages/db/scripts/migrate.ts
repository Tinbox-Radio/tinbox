/** Applies pending migrations: `DATABASE_OWNER_URL=postgres://... bun run --filter @tinbox/db migrate`. */
import { runMigrations } from "../src/migrate.ts";

const url = process.env["DATABASE_OWNER_URL"];
if (!url) {
  console.error("Set DATABASE_OWNER_URL to the connection string of the role that owns the schema.");
  process.exit(1);
}
await runMigrations(url);
console.log("Migrations are up to date.");
