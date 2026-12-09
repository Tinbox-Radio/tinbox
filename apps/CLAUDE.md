# apps/

## web

- React 19 SPA on Vite with TanStack Router (code-based routes in `src/router.tsx` for now).
- Styling: Grid only. Use `@tinbox/ui` components first; lay out with Tailwind classes, which only
  know Grid values (`bg-surface`, `border-line`, `text-text-secondary`, `text-body`, `rounded-panel`,
  `p-4` = 16 px). Light/dark is automatic through CSS variables; never branch on the theme in code.
- `bun run dev:web`, `bun run --filter @tinbox/web build`.

## api

- Hono on Bun. `src/app.ts` builds the app from `AppDeps` (database, auth, mailer, clock) with no I/O
  at import; tests call `app.request()`. `src/server.ts` is the only file that listens.
- Paths: `/api/auth/*` (Better Auth: sign-in, sessions, password reset), `/api/me`,
  `/api/orgs/:orgId/...` (everything of one organisation; `.../library` is its library), `/api/invitations/:token`, and `/box/v1`
  for boxes (`BOX_API_PREFIX`).
- A route under `/api/orgs/:orgId` reads `c.get("principal")`: the member and their station roles.
  Check access with `requireInOrg` / `requireAtStation` against the two lists in `src/permissions.ts`:
  `STATION_PERMISSIONS` for what belongs to one station, `ORG_PERMISSIONS` for what its stations
  share (the library), where the role at any one station is enough.
  Add a permission there; never compare roles in a handler. Another organisation, or a station where
  the member has no role, answers 404; a missing permission answers 403.
- Validate bodies with `jsonBody(schema)` and queries with `queryParams(schema)` (local Zod schemas in
  `src/schemas.ts` for people, `@tinbox/contract` for boxes). Errors are `{ error: { code, message } }`
  from `src/http.ts`. Never put an error's own text in a reply: a failed query lists its parameters.
- A sub-query inside a select list is written out by hand in `sql`: Drizzle drops the table name
  from columns it renders there, so `${itemCategory.categoryId} = ${category.id}` becomes
  `"category_id" = "id"`. In `where` it keeps them.
- Every tenant query runs inside `db.withOrg(orgId, (tx) => ...)`. Every change calls
  `writeAudit(tx, ...)` in the same transaction, with the values before and after.
- Nobody signs up alone. `scripts/provision-org.ts` creates an organisation and invites its owner;
  everyone else is invited by an owner. Better Auth runs as `tinbox_system` and is the only code that
  touches the `auth_*` tables.
- Tests: `createTestApp()` from `src/testing.ts` gives the real app on a real Postgres, an in-memory
  mailer and a clock the test moves. Make people with `newOrg()` / `newMember()`, the way real ones
  are made. `isolation.test.ts` calls every organisation route as a member of another organisation and
  accepts only 404; a new kind of id in a path needs an example there. End each file with the
  "nothing became a 500" check.
