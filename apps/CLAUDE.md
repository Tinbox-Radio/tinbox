# apps/

## web

- React 19 SPA on Vite with TanStack Router (code-based routes in `src/router.tsx` for now).
- Styling: Grid only. Use `@tinbox/ui` components first; lay out with Tailwind classes, which only
  know Grid values (`bg-surface`, `border-line`, `text-text-secondary`, `text-body`, `rounded-panel`,
  `p-4` = 16 px). Light/dark is automatic through CSS variables; never branch on the theme in code.
- `bun run dev:web`, `bun run --filter @tinbox/web build`.

## api

- Hono on Bun. `src/app.ts` builds the app with no I/O at import; tests call `app.request()`.
  `src/server.ts` is the only file that listens.
- Validate every body and query with the Zod schemas from `@tinbox/contract` (boxes) or local
  schemas (people). Box endpoints live under `BOX_API_PREFIX` (`/box/v1`).
- Every tenant query runs inside `db.withOrg(orgId, (tx) => ...)`, a transaction that sets the
  caller's organisation for row-level security. See `packages/CLAUDE.md`, section db.
