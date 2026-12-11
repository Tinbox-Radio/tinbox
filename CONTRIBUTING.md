# Contributing to Tinbox

Thank you for wanting to help. Tinbox plays a radio station's schedule around the clock, so we
care more about a change being right than about it being quick. This page says how to get a change
in.

## Before you start

- For anything larger than a small fix, open an issue first and say what you want to change and
  why. A station's day is built from many rules; we would rather agree on the rule before you
  write the code.
- Security problems go through [SECURITY.md](SECURITY.md), never through a public issue.
- Read [CLAUDE.md](CLAUDE.md) and the CLAUDE.md of the folder you work in. They hold the rules
  every change follows: the Grid design system for all UI, one box <-> cloud contract, pure logic
  that takes time and randomness as inputs, nothing unbounded on the box, strict types.

## Your first change

```sh
bun install          # dependencies + git hooks
bun run db:up        # Postgres 18 for tests (Docker Compose)
bun run check        # TypeScript: format, lint + types, generated files, tests
bun run check:box    # Rust: fmt, clippy, tests
```

1. Fork the repository and work on a branch.
2. A bug fix starts with a test that fails without it.
3. Keep tests next to the code (`*.test.ts`, Rust `#[cfg(test)]` or `tests/`).
4. Run `bun run check` (and `bun run check:box` if you touched `box/`) before you push.
5. Open a pull request. Say what changes for a station, not only what changes in the code.
   CI must be green before a maintainer merges.

## Data

Never put real station data in code, tests, fixtures, screenshots or commit messages: no real
advertisers, clients, spot titles, presenters, listeners, phone numbers, e-mail addresses or
passwords. Make names up. Music titles and artists that are public are fine.

## Licence and the contributor agreement

Tinbox is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).

Before we can merge your first pull request we ask you to sign our [Contributor License Agreement](CLA.md)
(CLA). It says that you wrote the change (or may give it), that you keep your copyright, and that
you give Be-Solved the right to distribute your change under the AGPL and under other licences.
That last part lets us offer Tinbox under a commercial licence to stations or partners who cannot
use the AGPL, which is what pays for the work on Tinbox. A bot asks you to sign when you open your
first pull request.

## Name and logo

The licence covers the code, not the name. "Tinbox" and its logo are Be-Solved's marks: you may
say that your work is based on Tinbox, but please do not call a fork or a hosted service
"Tinbox".
