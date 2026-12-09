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

Run the engine as the box does: `tinbox-engine run --state <folder> --media <folder> --output <null |
command> [--latency-ms n] [--buffer-ms n] [--seconds n]`. It prints a line for everything that
happens. `--output null` plays to nobody at the clock's pace; on a machine with PipeWire the command
is `"pw-cat --playback --format=f32 --rate=48000 --channels=2 --latency=20ms -"`.

## The engine

Time is counted in frames at 48 kHz since 1970 (`FrameTime`); a millisecond is 48 frames, so every
instant of the cloud is a whole frame. Only `clock.rs` reads a clock: `Player::render(at, block)` is
told the instant of the block's first frame, and everything that waits or measures takes a `Clock`.

Playing a log:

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
- `render.rs`, `cli.rs`: rendering to a WAV file, and the commands above.
- Everything the player keeps is bounded: tails (`TAILS`), events (`EVENTS`, the oldest is pushed
  out and counted), the entries remembered to find the place in a new log.
- Tests play made-up audio (`src/testing.rs`: every sample known) and assert starts to the frame
  and levels to the bit; `player/tests.rs` also renders generated days. A change to a rule of play
  starts with a test there.

In real time (`run`), two threads with a ring between them:

- `ring.rs`: half a second of frames, one writer, one reader, atomic cells (no `unsafe`).
- `output.rs`: the `Pump` thread moves the ring to the `Output` a chunk (10 ms) at a time and hands
  over silence when the ring is empty, so the output is never kept waiting: its pace is the measure
  of time. It notes after every chunk when it went (`Progress`). Once running it allocates nothing
  and takes no lock (`tests/no_alloc.rs`). `CommandOutput` pipes 32-bit floats to a command
  (`pw-cat`) and starts it again when it stops, after a wait that grows; `NullOutput` goes by the
  clock. An output that takes audio faster than the clock (a file) is held to it.
- `discipline.rs`: a sound card's crystal is off by seconds a day, so the count of frames and the
  time of day drift apart. The discipline (pure) is told when the ring's first frame is heard going
  by the latest measurement, smooths that, and moves the engine's time by at most 5 ms before a
  block; a difference over 250 ms that stands for a second is a clock that was set (or an output
  that stood still) and is taken at once. Moving time never touches a sound that plays, only what
  is still to start.
- `feeder.rs`: `Feeder::step(clock reading)` renders what fits in the ring, each block for the
  instant at which it will be heard (output progress + clock + `latency`), and says what happened
  (`Note`). After a jump of more than 10 s it calls `Player::resync`, which finds the place in the
  log by the time as after a start. All of the engine's behaviour in real time is tested here, on
  made-up clocks and a made-up card (`testing::{FakeClock, Card}`).
- `state.rs`: the folder the agent writes and the engine reads every five seconds:
  `days/<YYYY-MM-DD>.json` (a `DayLog`), `editions.json` (`FeedEdition[]`), `filler.json`
  (`Clip[]`, the emergency list). Files must be written under another name and moved into place. The
  days from yesterday to the day after tomorrow (UTC) are read; those not ended play as one log,
  three at most. A file that cannot be read changes nothing and is said once; a file taken away
  takes its day with it.
- `live.rs`: the two threads and the loop around `Feeder::step`. `tests/live.rs` runs it for three
  seconds on real files.
- Not there yet: PipeWire without `pw-cat` in between (the latency through the pipe, about 200 ms,
  must be measured on the box and given as `--latency-ms`), the control socket beyond its
  messages, the as-run journal (events go to standard output), stopping on a signal at a hard cut,
  a second output for the stream encoder, and preloading the next file.

## Rules (the box runs for months)

- `unsafe` is forbidden; `unwrap`, `panic!` and `mem::forget` are denied outside tests (workspace lints).
- Every channel, queue and cache is bounded. Unbounded growth is a bug even if it is slow.
- The thread that feeds the output never allocates or locks, and waits for nothing but the output
  (`crates/engine/tests/no_alloc.rs`, with the `assert_no_alloc` allocator).
- Scheduling logic takes time as an argument; tests drive a made-up clock and never sleep. The few
  tests that need real time or real processes are under `tests/` and say so.
- Wire types: `serde` with `deny_unknown_fields`; enums tagged on `kind`, snake_case.
- Every message type has a round-trip test; the box <-> cloud golden fixtures live in `packages/contract/fixtures`.
- Audio tests read the small files in `crates/audio/tests/fixtures` (made once with ffmpeg by
  `make-fixtures.sh`; the tests need no ffmpeg) or write their own WAV with `hound`. Signals for
  `meter.rs` are built sample by sample, so the expected frame can be worked out by hand.
