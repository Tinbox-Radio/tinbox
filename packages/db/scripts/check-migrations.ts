/**
 * Fails when the Drizzle schema has changes that no migration covers. It asks drizzle-kit to
 * generate; if that writes anything, the files are removed again and the check fails.
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const packageDir = join(import.meta.dir, "..");
const migrationsDir = join(packageDir, "migrations");
const journalPath = join(migrationsDir, "meta", "_journal.json");

const listFiles = (): string[] => readdirSync(migrationsDir, { recursive: true, encoding: "utf8" }).toSorted();

const before = new Set(listFiles());
const journal = readFileSync(journalPath, "utf8");

const run = Bun.spawnSync(["bunx", "drizzle-kit", "generate", "--name", "uncommitted"], {
  cwd: packageDir,
  stdout: "pipe",
  stderr: "inherit",
});
if (run.exitCode !== 0) {
  console.error(run.stdout.toString());
  process.exit(run.exitCode ?? 1);
}

const added = listFiles().filter((name) => !before.has(name));
if (added.length > 0) {
  for (const name of added) rmSync(join(migrationsDir, name));
  writeFileSync(journalPath, journal);
  console.error(
    "packages/db/src/schema has changes without a migration.\n" +
      "Run: bun run --filter @tinbox/db gen -- --name <what_changed>, review the SQL and commit it.",
  );
  process.exit(1);
}
console.log("Database migrations cover the schema.");
