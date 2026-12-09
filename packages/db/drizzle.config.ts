import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit only generates SQL here (`bun run --filter @tinbox/db gen -- --name what_changed`).
 * Migrations are applied by src/migrate.ts, never by `drizzle-kit push`.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  strict: true,
  verbose: false,
});
