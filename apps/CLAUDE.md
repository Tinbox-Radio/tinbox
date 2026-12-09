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
  `/api/orgs/:orgId/...` (everything of one organisation; `.../library` is its library),
  `/api/invitations/:token`, and `/box/v1` for boxes (`BOX_API_PREFIX`).
- A station's programming lives under `/api/orgs/:orgId/stations/:stationId`: `clocks`, `feeds`,
  `break-types`, `day-templates`, `week`, `special-days`, `rules` (`routes/programming.ts`) and
  `schedule` (`routes/schedule.ts`: read days, `generate`, `hours/:id/regenerate`,
  `entries/:id`). `requireStation` puts the station (id and time zone) in `c.get("station")`.
  Reading needs `station.view`, changing `programming.edit`.
- The schedule service (`services/schedule.ts`) loads the library, clocks and history, calls
  `generate()` from `@tinbox/scheduler` and stores the hours. It never changes an hour that has
  started, takes one change at a time per station (advisory lock), keeps locked entries when an
  hour is generated again, and after any change lays out the hours that follow (`flowOn`).
  Planned entries count as plays for the rotation until the box reports what really aired.
- A sub-app mounted at a path answers every path under it, so mount the more specific one first
  (`.../schedule` before `.../stations/:stationId`): its checks then run once.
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

## worker

- Work that is not a request. Today: the audio ingest (`src/ingest.ts`), run by hand with
  `scripts/ingest-folder.ts`. It walks a folder, and for every file that a live item names in
  `source_path`: hashes it, runs the analyser unless today's analysis is stored, copies it into the
  media store, saves `media_file` with its faults, links the items and gives cue points to those
  that have none. Running it again only hashes. Jobs on pg-boss come with uploads.
- Everything outside the process is an interface passed in `IngestDeps`: `MediaStore` (a folder
  today, which may be a mounted bucket), `Analyzer` (the Rust program `tinbox-analyze`, one process
  per file) and the clock. Tests pass `fakeAnalyzer()` from `src/testing.ts`, which answers with the
  contract's golden measurement instead of decoding.
- The tests that run the real analyser skip when it is not built; CI's end-to-end job builds it and
  sets `TINBOX_REQUIRE_ANALYZER=1`, which turns a missing analyser into a failure.
- A file's name in the store is its SHA-256, below the organisation's id. The store hashes what it
  writes and refuses anything else, so only an id and a hash ever become a path.
