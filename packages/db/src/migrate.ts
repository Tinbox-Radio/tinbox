import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

export const MIGRATIONS_FOLDER = join(import.meta.dir, "..", "migrations");

/**
 * Applies every migration that has not run yet. Connect as the role that owns the schema
 * (it needs CREATEROLE for migration 0000), never as the login role services use.
 */
export async function runMigrations(ownerConnectionString: string): Promise<void> {
  const client = new Client({ connectionString: ownerConnectionString, application_name: "tinbox-migrate" });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end();
  }
}

/** A short hash of every migration file, in order. Changes whenever a migration changes. */
export function migrationsHash(): string {
  const hash = createHash("sha256");
  for (const name of readdirSync(MIGRATIONS_FOLDER, { recursive: true, encoding: "utf8" }).toSorted()) {
    if (!name.endsWith(".sql") && !name.endsWith("_journal.json")) continue;
    hash
      .update(name)
      .update("\0")
      .update(readFileSync(join(MIGRATIONS_FOLDER, name)));
  }
  return hash.digest("hex").slice(0, 12);
}
