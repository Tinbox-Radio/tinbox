# packages/

Shared TypeScript libraries, consumed from source by apps and (via JSON Schema) by the Rust box.

## ui: Grid design system

- `src/tokens.ts` is the single source of truth: colours (light + dark side by side), type scale,
  radii, spacing, density. `bun run gen` writes `generated/tokens.css`, `generated/tailwind-theme.css`
  and `generated/tokens.json`. Never edit `generated/`.
- `src/styles/*.css` may only use `var(--tb-*)`; `tokens.test.ts` fails on raw colours, shadows or an
  unknown variable. Every text/background pair in `contrastPairs` must reach 4.5:1 in both modes.
- Components are thin React wrappers that set `tb-*` classes and `data-*` variants. Accessible
  behaviour (menus, dialogs, toggles) comes from Radix primitives. Add a component to
  `preview/main.tsx` and a render test in `src/components.test.tsx` when you add it.
- Grid rules: 13 px body, 12 px labels, 20 px max; 5 px controls, 6 px panels, 4 px badges; 36 px
  rows, 34 px controls; borders, never shadows; one primary button per screen; red only for on air.
- Apps import `@tinbox/ui/styles.css` once, plus `@tinbox/ui/tailwind.css` after `@import "tailwindcss"`.

## contract

- Zod 4 schemas in `src/`. Rules that keep typify (Rust) happy: strict objects, unions discriminated
  on a literal `kind`, every exported type registered with `.meta({ id })`, no free-form unions.
- `bun run gen` writes `schema/box-v1.json`. Every top-level message has a golden fixture in
  `fixtures/` that both `bun test` and `cargo test -p tinbox-contract` round-trip.
- Incompatible change? Add `box-v2.ts` and `/box/v2`; keep v1 until every box has moved.
- `analysis.ts` is what the Rust analyser (`tinbox-analyze`) prints for a file. Its two golden
  fixtures are that program's real output for `box/crates/audio/tests/fixtures`; the Rust tests
  fail when the program and the fixture drift apart. A level of "no signal" is `null`, never a
  missing key.

## db

- Drizzle schema in `src/schema/`, SQL migrations in `migrations/` (generated; hand-written ones
  start from `drizzle-kit generate --custom`). Never edit a migration that has merged; add a new one.
  Migrations only add: expand now, contract in a later release.
- Tenancy: every table carries `orgIdColumn()` and `...tenantPolicies()`. `tinbox_app` then sees only
  the organisation set by `db.withOrg()`; outside it, nothing. `schema-guard.test.ts` fails for a table
  without both policies, so a new table is protected or the build is red. A table with no tenant data
  goes on that test's `GLOBAL_TABLES` list, which is a reviewed decision.
- A foreign key between tenant tables includes `org_id` on both sides (the target needs a
  `unique(org_id, id)`). Foreign keys are checked past row-level security; only the key itself stops
  a row from pointing into another organisation.
- `db.withSystem(reason, ...)` sees every organisation. Reasons are a closed list in `client.ts`.
- The `auth_*` tables (users, sessions, password hashes) carry only the system policy
  (`systemOnlyPolicies()`): a request can never read them. Better Auth reaches them through
  `db.systemHandle("sign-in")`. A request sees an `auth_user` only if that user is a member of its
  organisation.
- The app makes ids (`newId("station")` -> `stn_<ulid>`); add the prefix to `ID_PREFIXES`.
- Names people match on (artists, categories, titles) are stored twice: as typed, and as
  `nameKey(name)` (lower case, no accents) in a `*_key` column that carries the unique constraint
  and that searches use. Write both, always through `nameKey()`.
- Programming (`schema/programming.ts`: feeds, break types, clocks, day templates, the week,
  special days, rules) and the schedule (`schema/schedule.ts`: hours, entries, the play log) belong
  to a station. Their foreign keys include `station_id` next to `org_id`, so a clock cannot use
  another station's feed. An hour is keyed by its instant; its `revision` goes up with every change.
- The library (`schema/library.ts`) belongs to the organisation, not to a station. An importer
  finds what it brought in before through `import_link` (old system's id -> Tinbox id), so domain
  tables carry no import columns.
- Tests: `const t = await createTestDatabase()` in `beforeAll`, `await t.dispose()` in `afterAll`
  (from `@tinbox/db/testing`). Each file gets its own database, cloned from a migrated template, and
  queries as the restricted login role. `t.admin()` is the superuser, for arranging and checking only.
  Read a failed query's real message with `databaseError()`: Drizzle wraps it.

## library

Rules of the library as pure functions, shared by the API, the worker and later the web app.

- `faultsOf(analysis, limits)` turns the analyser's numbers into fault codes (`FILE_FAULTS`). The
  analyser measures, this judges, and the limits are data: changing one never decodes a file again.
  A new fault needs a line in `FILE_FAULTS`, in `noFaultsCounted()` and a test at its limit.
- `playbackGainDb(loudness, target)`: the gain to the station's loudness target, never past the
  true-peak ceiling. `cuesAfterAnalysis(item, cues)`: analysed cue points fill an item that has
  none and never replace imported or hand-set ones. `pathKey(path)`: one spelling for a Windows path.

## scheduler

Pure functions only: no I/O, no `Date.now()`, no `Math.random()` (lint enforces). Same input and
seed, same hours.

- `generate(input)` plans hours from clocks (`model.ts` has every type). A clock is a list of
  elements: a pick from categories, a named item, a bulletin of a feed, an ad break. Elements follow
  each other; one with a `fixed` start cuts in at its time, one with a `soft` start waits for the
  item on air to end.
- Rotation: within a slot's categories (each with everything below it) the item that rested longest
  plays, never-played first. Rules (title and artist separation, day part, same item twice in an
  hour) pass a candidate over; when none passes, the mildest break wins and the hour gets a
  `rule_broken` warning. Every pick carries a `Why` record.
- Entries that start at or after the next fixed element or the end of the hour are `reserve`
  (no offset): the box plays them only when the hour runs short. Reserve picks are not counted as
  plays and never take a song's turn.
- An hour ends with a `cut` (the next hour starts with an element fixed at its top) or `overrun`
  (what is on air carries into the next hour as `carryInMs`).
- `retime()` lays out an hour whose entries are known, after a person changed one. `calendar.ts`
  turns a station's date into its hours (23 or 25 on the days the clocks change).
- Example tests in `generate.test.ts` use the builders in `testing.ts`; `generate.property.test.ts`
  checks the invariants with fast-check. A new rule needs both.
