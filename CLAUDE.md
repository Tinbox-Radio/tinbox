# Tinbox

Radio automation for local stations, sold as a subscription. Stations plan in a cloud web app;
a playout box at the station plays the schedule around the clock, also when the internet is down.
Radio Beach is the first customer.

Read the folder's own CLAUDE.md before working there: `apps/`, `packages/`, `box/`, `importers/`, `infra/`.

## Layout

```
apps/web          React 19 SPA (Vite, TanStack Router and Query, Tailwind on Grid tokens); browser tests under e2e/
apps/api          Hono API on Bun: people and boxes (/box/v1), and the watch that raises alerts
apps/worker       Audio ingest (store, analyse, link), the loops that read feed sources and listen to public streams; pg-boss jobs to come
apps/site         Public sites of stations (v2)
apps/www          Tinbox's own website: features, pricing, open source, waitlist; every language; pictures taken from the app
packages/ui       Grid design system: tokens (source of truth), CSS, React components, preview
packages/contract Box <-> cloud contract: Zod -> JSON Schema -> Rust (typify)
packages/scheduler Pure schedule generator (no I/O, seeded, deterministic)
packages/db       Drizzle schema, migrations, row-level security, test databases
packages/library  Library rules without I/O: file faults, playback gain, cue points, path matching
packages/media    Where audio lives (by SHA-256, per organisation) and the analyser that measures it
packages/bulletins News and weather feeds: freshness and deadlines (pure); reading a source under ./ingest
packages/ads      Pure ads planner: campaign plays into breaks, daily files of other planners, proof of play
packages/playout  Pure: a station's planned day made into the log its box plays, the emergency list, the newest bulletins
packages/monitoring Pure: what a check found made into alerts, who is told, the words of a notice; listening to a public stream under ./probe
box/crates/*      Rust: engine, agent, control (engine<->agent: socket, as-run journal), system (what a service says to systemd), contract, audio, analyze, testkit
importers/caliope Reads a Caliope OnAir database into Tinbox (library, clocks, plays); safe to run again
drivers/          One YAML file per model of studio device: what the box reads over SNMP and what it means
box/image         The box as a disk: Debian 13 by mkosi, GRUB and two system partitions, a data partition, a sound server, the player's services, network, clock and watchdog, the box's own screen, tinbox-enrol, the installer a USB stick runs, a new system by RAUC and its trial; its start-up test
infra/            Google Cloud as code (OpenTofu): the TEST environment, the one-time bootstrap, their tests
Dockerfile        The cloud's one image: the API with the web app, the loops, a release's database step
```

## Commands

| What                          | Command                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Install                       | `bun install` (also sets the git hooks path to `.githooks`)                                                  |
| Everything TypeScript         | `bun run check` (format, lint + types, generated files, tests)                                               |
| Everything Rust               | `bun run check:box`                                                                                          |
| Format                        | `bun run fmt` / `cargo fmt --all`                                                                            |
| Lint + type check             | `bun run lint` (Oxlint type-aware with `--type-check`; this is the type check)                               |
| Tests                         | `bun test` (one file: `bun test path/to/file.test.ts`) / `cargo nextest run --workspace`                     |
| Regenerate tokens + contract  | `bun run gen` (commit the result; CI fails on drift)                                                         |
| Postgres 18 for tests         | `bun run db:up` (Docker Compose; tests make and drop their own databases)                                    |
| New migration                 | change `packages/db/src/schema`, then `bun run --filter @tinbox/db gen -- --name <what>`                     |
| Design system preview         | `bun run design` -> http://localhost:4600                                                                    |
| Web app / API                 | `bun run dev:web` / `bun run dev:api`                                                                        |
| The website                   | `bun run --filter @tinbox/www dev` -> http://localhost:4700; `build` writes `apps/www/dist`                  |
| The website's pictures anew   | `bun run --filter @tinbox/www media` (needs `bun run db:up` and ffmpeg; commit `apps/www/public/media`)      |
| Web app in a real browser     | `bun run e2e` (builds the app, then Playwright in Chromium against the real API)                             |
| Audio analyser                | `cargo build --release -p tinbox-analyze` (the worker's tests use it when it is built)                       |
| Hear a day log                | `cargo run --release -p tinbox-engine -- render --log ... --media ... --out hour.wav`                        |
| Run the engine in real time   | `cargo run --release -p tinbox-engine -- run --state ... --media ... --output null`                          |
| Box agent and engine          | `cargo build --release -p tinbox-agent -p tinbox-engine` (`box-agent.test.ts` runs both)                     |
| Make a machine a box          | `tinbox-agent enrol --url https://... --data <folder>`, then `tinbox-agent run ...`                          |
| Make a box a station's box    | At the box's own screen: Enter, then the web app's code (it runs `tinbox-enrol https://...`)                 |
| The box's disk, for a box     | `box/image/build.sh [--cloud https://...] [--stick <file>]` (the disk, and the stick for it)                 |
| The box's disk, tried         | `box/image/try.sh` (a virtual machine is made a box from the stick and runs the box's own test)              |
| A new system for boxes        | `box/image/build.sh --keyring <pem> --bundle <file> --cert <pem> --key <pem>` (a signed bundle)              |
| Keys for new systems          | `box/image/keys.sh root <folder>`, then `keys.sh signing <root folder> <folder>` (a person's own machine)    |
| A new system, signed          | On GitHub: Actions, "Box release", Run workflow, then approve (environment `box-release`)                    |
| A new system, to test boxes   | The same run, "test" ticked (default): the test environment offers it; Update now in Settings, Boxes         |
| A new system, to boxes        | `DATABASE_URL=... TINBOX_MEDIA_ROOT=... bun apps/api/scripts/release-system.ts --bundle <f> --version <v>`   |
| A stick for a real box        | On GitHub: Actions, "Box stick", Run workflow (made of `main`, tried first, kept a few days)                 |
| Watch stations, raise alerts  | `bun run --filter @tinbox/api watch` (needs `DATABASE_URL` and `PUBLIC_URL`)                                 |
| Listen to public streams      | `bun run --filter @tinbox/worker streams` (needs `DATABASE_URL` and the analyser)                            |
| Keep stations scheduled ahead | `bun run --filter @tinbox/api schedule-ahead` (needs `DATABASE_URL`; the hour on air till 7 days past today) |
| All five loops as one         | `bun apps/worker/scripts/loops.ts` (the watch, schedule, feeds, streams, analyses: what a deployment runs)   |
| What a release does to the db | `DATABASE_OWNER_URL=... DATABASE_URL=... bun packages/db/scripts/release.ts`                                 |
| The cloud's image             | `docker build -t tinbox .`, then `scripts/try-image.sh tinbox` (needs `bun run db:up`)                       |
| The cloud environment's tests | `bun test infra` (the bootstrap against a stand-in for gcloud, every workflow's rules)                       |
| The test environment's box    | On GitHub: Actions, "Test box", Run workflow ("disk", then the web app's "code") (see `infra/`)              |
| Deploy to test                | Nobody does by hand: `.github/workflows/deploy-test.yml`, after each merge (see `infra/`)                    |

Re-run only the failing tests while fixing; run the whole suite before pushing.

## Non-negotiables

1. **Consistency through Grid.** All UI uses `@tinbox/ui`: its components, its CSS variables
   (`--tb-*`) or Tailwind classes from its theme. No raw colours, no shadows, no other fonts, no
   Tailwind default palette (it is removed, so `bg-blue-500` does not exist). Need a new value? Add it to
   `packages/ui/src/tokens.ts`, run `bun run gen`, and add a contrast pair if it is a text colour.
2. **One contract.** Box and cloud talk only through `packages/contract`. Change the Zod schema, run
   `bun run gen`, update the golden fixture; both test suites must pass. Never hand-write a Rust copy.
3. **Testable by design.** Pure logic has no I/O and takes time and randomness as inputs. Every package
   has tests next to the code (`*.test.ts`, Rust `#[cfg(test)]` or `tests/`). A bug fix starts with a
   failing test.
4. **No leaks.** The box runs for months. Every queue, cache and channel is bounded; no `unwrap()` or
   `panic!` outside tests; no allocation on the audio thread. In TypeScript, every timer, listener and
   subscription has an owner that disposes it.
5. **Strict types.** TypeScript strict with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`;
   no `any`, no non-null `!`, no unchecked `as`. Validate every input at the boundary with Zod.

## Conventions

- Bun 1.4 for runtime, packages, tests and scripts. TypeScript 7. Imports use explicit `.ts`/`.tsx`.
- Workspace packages are consumed from source (`exports` point at `src/*.ts`); there is no build step.
- Pin exact versions (`bunfig.toml` sets `exact = true`); commit `bun.lock` and `Cargo.lock`.
- Names: packages `@tinbox/<name>`, crates `tinbox-<name>`, CSS classes `tb-<component>`.
- Times on the wire are RFC 3339 UTC; durations are integer milliseconds; files are named by SHA-256.
- Work on a branch, open a PR; CI (`.github/workflows/ci.yml`) must be green to merge.
- Do not create cloud resources or deploy without Stijn's explicit go-ahead. He gave it for a test
  environment on Google Cloud (10 Dec 2026), and for nothing beyond one.
