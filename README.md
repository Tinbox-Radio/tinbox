# Tinbox

Radio automation for local radio stations. Stations plan music, ads, news and weather in a cloud
app; a small playout box at the studio or transmitter site plays it around the clock, even when
the internet is down. Radio Beach (106.1 FM Nieuwpoort, 107.6 FM De Panne) is the first customer.

Named after the cookie tin that held Radio Horizon's first transmitter in 1981.

## What is in here

| Part                   | Stack                                                    | Where                                      |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------ |
| Web app                | React 19, Vite, TanStack Router, Tailwind on Grid tokens | `apps/web`                                 |
| API                    | Hono on Bun, Zod                                         | `apps/api`                                 |
| Design system          | Grid: tokens, CSS, React components, preview             | `packages/ui`                              |
| Box <-> cloud contract | Zod -> JSON Schema -> Rust (typify)                      | `packages/contract`, `box/crates/contract` |
| Schedule generator     | Pure TypeScript                                          | `packages/scheduler`                       |
| Playout box            | Rust engine + Rust agent, separate processes             | `box/crates`                               |

Planned folders (`apps/site`, `box/image`) hold a README saying what goes there. `infra` holds the
test environment on Google Cloud as code, and how it is set up and deployed.

## Getting started

Requirements: [Bun](https://bun.sh) 1.4 and Rust (the version in `rust-toolchain.toml` installs itself via rustup).

```sh
bun install          # dependencies + git hooks
bun run check        # TypeScript: format, lint + types, generated files, tests
bun run check:box    # Rust: fmt, clippy, tests
bun run design       # Grid design system preview on http://localhost:4600
bun run dev:web      # web app on http://localhost:5173
```

## Design system: Grid

Precise and neutral: Inter and JetBrains Mono, black on white, hairline borders, 4 to 6 px
corners, a 13 px base, and colour only where it means something (red only for on air). Light and
dark modes share one layout. Tokens are defined once in `packages/ui/src/tokens.ts` and generated
into CSS variables, a Tailwind theme and JSON; tests check contrast (4.5:1 in both modes) and
that no stylesheet uses a raw colour or a shadow.

## Status

Tinbox is young and has not had a first release. It is being built to replace the playout system
of its first station, and the box goes on air there first. Expect things to change.

## Importing from other systems

`importers/caliope` reads a station's own Caliope OnAir database and OnAir Spots export, so a
station can bring its library, clocks and ads with it. Tinbox is not affiliated with or endorsed
by the makers of those products; their names are used only to say what the importer reads.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request, and [CLAUDE.md](CLAUDE.md)
for the rules every change follows. Report security problems privately: see
[SECURITY.md](SECURITY.md).

## Licence

Copyright (C) 2026 Be-Solved.

Tinbox is free software: you can redistribute it and/or modify it under the terms of the
[GNU Affero General Public License](LICENSE) as published by the Free Software Foundation, version
3 only (AGPL-3.0-only). If you run a changed Tinbox as a service for others, the AGPL asks you to
offer them the source of your changes. For a commercial licence, open an issue or contact
Be-Solved.

"Tinbox" and its logo are marks of Be-Solved and are not covered by the licence.
