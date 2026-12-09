# box/

Rust for everything on the playout box. One Cargo workspace (root `Cargo.toml`), two programs:

- `crates/engine`: plays the day log. Must keep playing if the agent stops or is updated. See
  "The engine" below.
- `crates/agent`: the box's only line to the cloud (sync, outbox, handover, updates, devices).
- `crates/control`: engine <-> agent local socket messages (newline-delimited JSON).
- `crates/contract`: box <-> cloud types, generated at build time from
  `packages/contract/schema/box-v1.json` by typify. Never hand-edit; change the Zod schema instead.
- `crates/audio`: the one decoder (Symphonia: MP3, MP2, WAV, AIFF, FLAC, Ogg Vorbis). The
  engine plays through it and the analysis measures through it, so a cue point is the same sample
  in both. Never decode audio any other way, on the box or in the cloud. AAC is switched off in
  the workspace `Cargo.toml` until its patent licence is taken; WMA has no decoder.
- `crates/analyze`: `tinbox-analyze <file>...` prints one line of JSON per file, the contract's
  `AudioAnalysis`: loudness (EBU R 128), cue in, segue and cue out, and the numbers behind file
  faults. It measures and never judges; limits live in the cloud (`faultsOf`). All measuring is in
  `meter.rs`, which takes frames and no files. Change what a number means? Bump `ANALYSIS_VERSION`
  here and in `packages/contract/src/analysis.ts`.
- `crates/testkit`: simulated clock now; fake cloud to come. The day renderer is the engine's own
  (`tinbox_engine::render`), its soak test `crates/engine/tests/soak.rs`.

## Commands

`cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`,
`cargo nextest run --workspace` (or `cargo test --workspace`). Toolchain pinned in `rust-toolchain.toml`.

Hear a day log without a sound card: `cargo run --release -p tinbox-engine -- render --log day.json
--media <folder> --out hour.wav [--from <instant>] [--seconds 3600] [--editions e.json] [--filler f.json]`.
It prints every start, end, skip and failure with its instant. An hour takes about 7 seconds.

## The engine

Time is counted in frames at 48 kHz since 1970 (`FrameTime`); a millisecond is 48 frames, so every
instant of the cloud is a whole frame. Nothing in `crates/engine` reads a clock: `Player::render(at,
block)` is told the instant of the block's first frame.

- `log.rs`: the contract's `DayLog` in frames. The engine never refuses a log: cue points out of
  order and start times that go back are bent into order.
- `sequence.rs`: what plays next, pure. A fixed start that has come takes over (the last of
  several) and what had not started is skipped; else a soft start that has come (the first of
  several); else the next entry, unless it has a fixed start still to come. `seek` finds the place
  for a box that starts in the middle of a day (never the rest of an entry that would be on air);
  `replace` puts in a new version and goes on after the entry on air.
- `source.rs`: `ClipSource` (stereo frames at 48 kHz from the cue in) and `Library` (open a clip,
  the newest edition of a feed, the emergency list). `FileSource` is the one decoder plus Rubato;
  `DiskLibrary` keeps files as `<root>/<first two characters>/<sha256>`.
- `voice.rs`, `player.rs`: the mix. The next entry starts at the segue point while the old one
  plays out; at a fixed start what would still sound has faded (`Settings::cut_fade`) and the fixed
  entry starts on the frame; a clip that ends by the cut on its own is not turned down; nothing
  starts when it would be cut within `min_play`. A bulletin slot is filled when it comes up: intro,
  bulletin, outro, or the slot's own clip, or nothing. When nothing of the log may play, the
  emergency list does. Three files in a row that do not open are passed over at once; from the
  fourth on each keeps its place in time, so a box without its files does not run through the day.
- `render.rs`, `cli.rs`: rendering to a WAV file, and the command above.
- Everything the player keeps is bounded: tails (`TAILS`), events (`EVENTS`, the oldest is pushed
  out and counted), the entries remembered to find the place in a new log.
- Tests play made-up audio (`src/testing.rs`: every sample known) and assert starts to the frame
  and levels to the bit; `player/tests.rs` also renders generated days. A change to a rule of play
  starts with a test there.
- Not there yet: the real-time loop and the sound card (the player runs on the thread that feeds
  the card's buffer, not on the card's own thread), the control socket beyond its messages, and
  preloading the next file.

## Rules (the box runs for months)

- `unsafe` is forbidden; `unwrap`, `panic!` and `mem::forget` are denied outside tests (workspace lints).
- Every channel, queue and cache is bounded. Unbounded growth is a bug even if it is slow.
- The audio thread never allocates, locks or does I/O (`assert_no_alloc` test when the loop lands).
- Scheduling logic takes time as an argument; tests drive a `SimClock`, never sleep.
- Wire types: `serde` with `deny_unknown_fields`; enums tagged on `kind`, snake_case.
- Every message type has a round-trip test; the box <-> cloud golden fixtures live in `packages/contract/fixtures`.
- Audio tests read the small files in `crates/audio/tests/fixtures` (made once with ffmpeg by
  `make-fixtures.sh`; the tests need no ffmpeg) or write their own WAV with `hound`. Signals for
  `meter.rs` are built sample by sample, so the expected frame can be worked out by hand.
