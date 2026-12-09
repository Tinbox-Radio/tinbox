# box/

Rust for everything on the playout box. One Cargo workspace (root `Cargo.toml`), two programs:

- `crates/engine`: plays the day log. Must keep playing if the agent stops or is updated.
- `crates/agent`: the box's only line to the cloud (sync, outbox, handover, updates, devices).
- `crates/control`: engine <-> agent local socket messages (newline-delimited JSON).
- `crates/contract`: box <-> cloud types, generated at build time from
  `packages/contract/schema/box-v1.json` by typify. Never hand-edit; change the Zod schema instead.
- `crates/analyze`: loudness and cue points on the engine's decoder (also a Cloud Run job).
- `crates/testkit`: simulated clock now; fake cloud, day renderer, soak harness to come.

## Commands

`cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`,
`cargo nextest run --workspace` (or `cargo test --workspace`). Toolchain pinned in `rust-toolchain.toml`.

## Rules (the box runs for months)

- `unsafe` is forbidden; `unwrap`, `panic!` and `mem::forget` are denied outside tests (workspace lints).
- Every channel, queue and cache is bounded. Unbounded growth is a bug even if it is slow.
- The audio thread never allocates, locks or does I/O (`assert_no_alloc` test when the loop lands).
- Scheduling logic takes time as an argument; tests drive a `SimClock`, never sleep.
- Wire types: `serde` with `deny_unknown_fields`; enums tagged on `kind`, snake_case.
- Every message type has a round-trip test; the box <-> cloud golden fixtures live in `packages/contract/fixtures`.
