# packages/db

The Postgres schema (Drizzle), its migrations and the row-level security that keeps organisations
apart. Rules and commands are in `packages/CLAUDE.md`, section db.

- `createDb({ connectionString })` returns `withOrg(orgId, fn)` and `withSystem(reason, fn)`; application
  code has no other way to query. Better Auth alone gets `systemHandle("sign-in")`.
- `runMigrations(ownerUrl)` applies pending migrations (`bun run --filter @tinbox/db migrate`).
- `@tinbox/db/testing` gives every test file its own database on a real Postgres 18.
