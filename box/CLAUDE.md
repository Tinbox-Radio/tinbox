# box/

Rust for everything on the playout box. One Cargo workspace (root `Cargo.toml`), two programs:

- `crates/engine`: plays the day log. Must keep playing if the agent stops or is updated. See
  "The engine" below.
- `crates/agent`: the box's only line to the cloud. Today: enrol, sign in, keep the engine's
  folders in step with the cloud, report what aired and how the machine itself is doing, and
  read the station's studio devices over SNMP, and fetch a new system and ask root to put it on
  the box. To come: alarms, handover. See "The
  agent" below.
- `crates/control`: what the engine and the agent say to each other, and nothing either of them
  does: the local socket's messages (newline-delimited JSON) and the journal's lines (a clip
  that went on air, a clip that left it) and file names (`journal.rs`).
- `crates/system`: what a program of the box says to the system that runs it (systemd's
  `sd_notify`): that it has started, is still going, and stops. `Supervisor` is the socket systemd
  names in a service's environment; nothing in it waits, and a program started by hand tells
  nobody. `Listener` is the other end, for tests.
- `crates/contract`: box <-> cloud types, generated at build time from
  `packages/contract/schema/box-v1.json` by typify. Never hand-edit; change the Zod schema instead.
- `crates/audio`: the one decoder (Symphonia: MP3, MP2, WAV, AIFF, FLAC, Ogg Vorbis). The
  engine plays through it and the analysis measures through it, so a cue point is the same sample
  in both. Never decode audio any other way, on the box or in the cloud. AAC is switched off in
  the workspace `Cargo.toml` until its patent licence is taken; WMA has no decoder.
- `crates/analyze`: `tinbox-analyze <file>...` prints one line of JSON per file, the contract's
  `AudioAnalysis`: loudness (EBU R 128), cue in, segue and cue out, and the numbers behind file
  faults, and the waveform (`meter.rs` keeps the loudest sample and the mean square of every
  10 ms, `waveform` in `lib.rs` joins them into the contract's points). It measures and never judges; limits live in the cloud (`faultsOf`). All measuring is in
  `meter.rs`, which takes frames and no files. Change what a number means? Bump `ANALYSIS_VERSION`
  here and in `packages/contract/src/analysis.ts`.
- `crates/testkit`: a simulated clock and `Scratch` (a folder for one test, removed after it). The
  agent's made-up cloud is its own (`crates/agent/src/testing.rs`), because it implements the agent's
  `Cloud` trait. The day renderer is the engine's own (`tinbox_engine::render`), its soak test
  `crates/engine/tests/soak.rs`.

## Commands

`cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`,
`cargo nextest run --workspace` (or `cargo test --workspace`). Toolchain pinned in `rust-toolchain.toml`.

Hear a day log without a sound card: `cargo run --release -p tinbox-engine -- render --log day.json
--media <folder> --out hour.wav [--from <instant>] [--seconds 3600] [--editions e.json] [--filler f.json]`.
It prints every start, end, skip and failure with its instant. An hour takes about 7 seconds.

Make a machine a box, and keep it in step: `tinbox-agent enrol --url https://<cloud> --data <folder>
[--code <code>] [--replace]` (without `--code` the code is read from standard input), then
`tinbox-agent run --data <folder> --state <folder> --media <folder> [--journal <folder>]
[--reserve-mb n] [--live-sound <command>] [--systems <folder>]`, with the same `--state`, `--media` and `--journal` as the engine. `sync` instead of
`run` does one pass and ends: 0 when the box holds everything and the cloud has everything the box
had to report, 1 when something is in the way. `tinbox-agent who --data <folder>` says which box
the machine is (its name, its id, its station, where its cloud is) and never its key; on a
machine that is nobody's box it ends with 1 and says that. `tinbox-agent look --media <folder>`
prints what the machine says about itself now, a number a line under the names `run` reports
them by (`usb_sound_cards 1`); it needs no box and no cloud and tells nobody.

Run the engine as the box does: `tinbox-engine run --state <folder> --media <folder> --output <null |
command> [--journal <folder>] [--latency-ms n] [--buffer-ms n] [--seconds n]`. It prints a line for
everything that happens. `--output null` plays to nobody at the clock's pace; on a machine with
PipeWire the command is `"pw-cat --playback --raw --format=f32 --rate=48000 --channels=2 --latency=20ms -"`.
With `--journal` every clip that goes on air and every clip that leaves it is written down for the
agent to report.

On a box both run as services of systemd, on fixed folders, and the engine plays into the box's
own sound server: see "The box as a system". Build that system as the disk a box is given, and
the USB stick that puts it on a machine: `box/image/build.sh [--cloud https://...] [--stick
<file>]` (needs mkosi and root for it, zstd for a stick). Build both, make a virtual machine a
box from the stick and start it from its disk, with its start-up test: `box/image/try.sh` (also
needs QEMU with OVMF; CI's job "Box" runs it).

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
  emergency list does; a log that comes back lets its song play to the segue point, and only a
  fixed start cuts it. A reserve that a fixed start would cut gives way to a later reserve that
  ends by it (`Settings::fit_slack`, 10 s); with none, it plays and is cut. Three files in a row that do not open are passed over at once; from the
  fourth on each keeps its place in time, so a box without its files does not run through the day.
- `render.rs`, `cli.rs`: rendering to a WAV file, and the commands above.
- Everything the player keeps is bounded: tails (`TAILS`), events (`EVENTS`, the oldest is pushed
  out and counted), the entries remembered to find the place in a new log.
- Tests play made-up audio (`src/testing.rs`: every sample known) and assert starts to the frame
  and levels to the bit; `player/tests.rs` also renders generated days. A change to a rule of play
  starts with a test there.

In real time (`run`), two threads with a ring between them, and a third for the journal:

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
- `journal.rs`: the journal of what went on air and what left it. A clip is two lines
  (`tinbox_control::journal::Line`, tagged on `kind`): `started` when its first frame is rendered
  (`Started`: first frame in ms since 1970, entry, part, item, edition) and `ended` when it handed
  over (`Aired`: the same, with played ms up to where the next clip took over and the ending). The
  two carry the same instant, which is how a reader pairs them; the newest `started` without its
  `ended` is what is on air. Nothing else is a line. They go to `<journal>/<ten digits>.jsonl`. A
  thread of its own writes; the rendering side hands a line to a queue of 1,024 and never waits. A
  file is closed at 256 KiB and the newest 64 are kept, so the journal is 16 MiB at most (some two
  months of radio, far more than the agent is ever behind). A line is
  on the disk (`sync_data`) before the next is taken. After a start the engine goes on in the
  newest file when that ends with a whole line, else in the next number: a line a power cut cut
  off is never added to. A disk that takes nothing costs lines, which are counted and said, never
  sound; the engine plays without a journal as it does with one. No clock is in the names.
- `live.rs`: the threads and the loop around `Feeder::step`. `tests/live.rs` runs it for three
  seconds on real files.
  - Told to stop (`main.rs` sets `stop` on SIGTERM or SIGINT; `--seconds` ran out), the clip on
    air ends there as cut (`Feeder::stop`, `Player::stop`): the journal gets its `ended` line
    before it closes, so an orderly stop leaves nothing on air. `played` runs to the last frame
    rendered, of which the half second still on its way to the output is heard by nobody. An
    engine that is ended without being asked (a crash, the watchdog, the power) leaves its last
    clip started and never ended.
  - As a service it tells the `Supervisor` that it has started, and that it is still going as
    often as the unit's `WatchdogSec` asks (`Pulse`). The thread that renders gives the sign, and
    only when the output side has been offered a chunk since the last one: an output that hangs
    in the middle of a chunk gets none, and systemd starts the engine again with a new output. An
    output that refuses audio does move: the engine tries it again itself. `tests/service.rs`
    runs the program as systemd does, hears what it says and stops it with a signal.
  - `main.rs` is the only file that touches the process: its signals and its environment. What
    systemd says to the service is kept from the output's command.
- Not there yet: PipeWire without `pw-cat` in between (the latency through the pipe, about 200 ms,
  must be measured on the box and given as `--latency-ms`), the control socket beyond its
  messages, stopping at a hard cut (a stop is taken at once, wherever the clip on air is), ending
  an output that hangs without starting the whole engine again, a second output for the stream
  encoder, and preloading the next file.

## The agent

One thread (tokio, current thread), outbound HTTPS only (reqwest with rustls). Everything but
`http.rs` and `cli.rs` is tested against a made-up cloud that fails on purpose (`testing.rs`), on a
real folder and tokio's paused clock.

- `identity.rs`, `enrol.rs`: the box makes its Ed25519 key itself; only the public half leaves it.
  `identity.json` in `--data` (owner-only, replaced in one move) holds the key, the box's id, its
  station and the address it enrolled at, which is the only address it ever talks to. Enrolling a
  machine that is a box already needs `--replace`. The key is never printed (`Keys`' `Debug`).
- `cloud.rs`: the `Cloud` trait, one method per request of `/box/v1`, and the four ways a request
  ends (`Unreachable`: try later; `Unauthorised`; `Refused`; `Broken`: not what the contract says).
  `http.rs` is the real one: https only unless the host is this machine, no redirects (the token
  goes nowhere else), every wait has an end, every answer is read up to a limit. TLS is rustls
  with the system's root certificates, so the box image needs `ca-certificates`.
- `session.rs`: holds the token. Signs in when there is none, a tenth before it runs out (by the
  clock that only counts, so setting the clock changes nothing), and once more when the cloud
  refuses it. A token is kept between one minute and twelve hours whatever its expiry says.
- `room.rs` (pure): what the disk is kept for when it cannot hold everything listed: whole days,
  the nearest first. In this order: the bulletins and the day on air, the first day, the emergency
  list (what fits of it), the days after up to the first that does not fit whole, and a new system
  after two days and before the third. It goes by what the disk can give to audio (free above the
  reserve, plus the audio on it), never by which files are there, so nothing is fetched and
  removed in turns. A day gives up its room five minutes after it ended.
- `plan.rs` (pure): what to fetch and in which order (bulletins, the first day listed, the
  emergency list, the days after) and what may go to the engine.
- `store.rs`: the engine's two folders. Audio grows in `<media>/.part/<sha256>` and gets its place
  only when its SHA-256 is its name; a download goes on where it stopped (`Range`). State files are
  written under another name and moved. The agent is the only writer of both folders.
- `sync.rs`: `Sync::step` does one thing and says what happened (`Note`, a line each): ask for the
  manifest when it is time (every 20 s, with `If-None-Match`), fetch the logs of days whose version
  changed, give the engine what is ready, fetch one file. Rules:
  - A day, a bulletin or an emergency clip goes to the engine only when its audio is on the disk.
    What the engine has stays until its replacement is whole. A file the cloud does not have (404),
    or that arrives broken three times, holds nothing up: the engine passes over it.
  - One file per step, with a look at the manifest in between, so a bulletin that comes in during a
    long catch-up is fetched next.
  - No line: said once, tried again after 2 s, 4 s ... 5 minutes (spread by a fifth), said once
    when it is back. A box the cloud no longer knows asks every 5 minutes and plays on.
  - Room: `--reserve-mb` (2048) stays free. Only what the disk is kept for (`room.rs`) is
    fetched, and the box is in step when it has that. Other audio is removed only when room is
    needed: first what the manifest does not list, oldest first, then what later days play, the
    furthest first. A day the engine has is taken from it before its audio goes
    (`Note::DayTakenBack`), never the one on air. A bulletin may use the reserve. How many days
    fit is said when it changes (`Note::Room`).
  - Day files older than the day before the first one listed are removed.
  - Everything kept is bounded by the manifest: one manifest, its logs, a count per broken file.
- `journal.rs`: reads the engine's journal from where the last look ended (`Cursor`: a file's
  number and a place in it), whole lines only (`Line`: started or ended), 500 at a look. What is
  not a line is counted and
  passed over; a file gone before it was read (`missed`) and a journal that is not the one read
  before (`made_new`: lower numbers, or a file shorter than what was read of it) are told apart.
- `outbox.rs`: `outbox.db` in `--data`, SQLite (rusqlite with SQLite built in; WAL, a transaction
  is on the disk when it ends). An entry is the contract's `OutboxEntry` as JSON under its number;
  numbers only go up. The journal's cursor lives here and changes in the same transaction as the
  entries read from it, so a line becomes an entry once. The outbox is made new, with a new random
  name (`OutboxId`), on a first start, when it was another box's (`enrol --replace`: what that box
  had to say is dropped), and when the file is no database any more (kept as `outbox.db.broken`).
  A journal line that ended is an `as_run` entry, one that started an `on_air` entry. What aired
  is counted apart from the light entries (`light` marks a reading and an `on_air`: both say how
  things stood at one moment), so what piles up through a long outage never pushes out what
  aired: at most 100,000 entries of what aired and 20,000 light ones; the oldest of each go
  first, counted and said. The file's format is 2; a format 1 file (before readings) is brought
  up in place.
- `vitals.rs`: how the machine is doing. `LinuxMachine` reads `/proc/meminfo`, `/proc/loadavg`,
  `/proc/uptime`, the hottest of `/sys/class/thermal/thermal_zone*/temp`, the room on the
  disk the audio is on (`statvfs` of `--media`) and how many of the kernel's sound cards are
  on USB (`/proc/asound/cards`, counted by the driver `USB-Audio` on a card's first line; a
  kernel that found no sound card at all keeps no such file, and that is a count of none);
  what a machine does not say is left out, never made up. `Health` looks once a minute and
  gives the numbers worth sending: never sent, moved by their step (64 MiB of disk or memory,
  3 degrees, a load of 1, any change in the sound cards), or not sent for five minutes. So a
  card that is pulled out is told within a minute or so, and the cloud makes the alert
  (`box_sound_card_gone`): the box says a count and nothing about what it means.
  The box measures and never judges: every limit is the cloud's (`@tinbox/monitoring`
  `health.ts`), so one can change without a box update. Names are the contract's `BoxMetric`.
  How much of the audio it plays is here (`AudioCount`: `audio_files_wanted`,
  `audio_files_missing`) and how many whole days its disk has room for (`audio_days_fit`) comes from the sync (`Sync::tell_audio`, a `watch` worked out at every
  step of `work`) through `Health::with_audio`, looked at every step: it goes up when it moved
  and ten seconds passed (`AUDIO_EVERY`), at once when nothing is missing any more. A day plays
  only once all its files are here, so the web app tells from this why a new box is silent.
- `devices.rs`: the station's studio devices (an encoder, a transmitter, a UPS). The manifest
  lists what to read (`Manifest.devices`); `Sync::adopt` takes that list out of the manifest at
  once and hands it on as `Plans` (`tell_devices`, a `watch` channel), so nothing else of the
  agent ever holds a community, and `Community` prints as `Community(..)`. Never `{:?}` a
  manifest or one of the contract's plans: the generated types would print it. Plans are not
  kept on the disk: a box that starts without the cloud reads no devices until it has a
  manifest again. `Watch` (pure, time as an argument) decides what is worth sending, as
  `Health` does for the box: a number the first time, when it moved by its `step` (0: any
  change), and every five minutes while it has not; plus `answers` (the contract's
  `ANSWERS_METRIC`), 1 when the device answered and 0 once it has not for three looks in a row
  (`MISSES`), said to the cloud again every five minutes either way. A number the device does
  not give is left out, never made up. `keep_reading` is the third side of the one thread:
  each device at its own pace (5 s to an hour whatever the manifest says), one look at a time
  through the `Ask` trait, a look given up after 15 s (`LOOK_AT_MOST`), readings stamped with
  the time of day of their look and handed to the reports through a channel of `WAITING`
  (8,192). A reading that finds no room counts as not sent and comes again at the next look;
  that is said once when it begins and once when it is over. The box sends numbers and never
  judges them: what a number means is the driver's, in the cloud. At most 50 devices of 100
  numbers each, as the contract says. Tests: `devices/tests.rs`, a scripted asker (`Devices`)
  on the paused clock.
- `snmp.rs`: the real `Ask`, and the only file that knows the SNMP library (`async-snmp`, with
  its default features off: versions 1 and 2c need no cryptography). A look is one question
  for all numbers of a plan (the library sends ten at a time) over a socket of its own that
  is closed when the look ends. An answer is waited for two seconds and asked for once more.
  Version 1 refuses a whole question for one name it does not know, so then every number is
  asked for alone. A number sent as text ("98.5") is read. What went wrong is told in the
  box's own words (`Unanswered`), never in the library's or the device's, so nothing a device
  sends ends up in a log. `tests/devices.rs` asks the library's own agent over a real UDP
  socket on this machine.
- `reports.rs`: `Reports::step`, next to `Sync::step` with a session of its own: the machine's
  numbers (`watch_health`), what was read from the devices (`take_readings`: 500 at a step,
  as they were stamped) and the journal (when there is one) into the outbox, outbox to the
  cloud (`POST /outbox`, 500 entries at a time, in the order of their numbers), remove what the
  answer says the cloud holds. Rules:
  - A reading is stamped with the time of day of the step that measured it. A batch is stamped
    (`sent_at`) as the request leaves, after any signing in: the cloud measures the box's clock
    by it.
  - A new outbox reports what airs from then on, never what the journal held before: that was
    another box's, or went up under another name already.
  - A clip is told twice: when it goes on air (at the next look at the journal, every 5 s, so
    the cloud knows what plays now) and when it has left the air, with how long it played.
  - No line, or a box the cloud no longer knows: the entries wait (2 s, 4 s ... 5 minutes between
    tries) and nothing is said here, because `sync.rs` says it. Said once when the cloud has them:
    how many.
  - A batch the cloud refuses is tried at half its length, down to one entry; every batch taken
    doubles the next. An entry refused alone is set aside and dropped (said) once the cloud takes
    one after it. More than three refused alone in a row means it is not the entries: nothing is
    dropped, it is said once, and all of it is tried again later.
  - An answer below what was sent removes nothing. An answer above any number the outbox ever
    gave means its name was in use (a copied disk): it goes on under a new name.
- `systems.rs`: a new system (`Manifest.system`, the cloud's `SystemOffer`), with `--systems`
  only. `Sync` fetches the bundle once nothing that plays is left to fetch, into
  `<systems>/bundles` (laid out as the media folder, one bundle kept at most), and at the
  offer's `installAt` writes the request `<systems>/install`: one line `<sha256> <version>`.
  The agent may not ask RAUC; root's `tinbox-system-install.path` watches for that file (see
  "A new system"). Root writes down what it tried in its own folder
  (`/var/lib/tinbox/system/tried`: the line, the boot id of that start of the machine,
  `installing` or `refused`). The agent reads that: nothing is asked again while root
  installs in this start; a bundle RAUC refused, or one the box came back from in a later
  start (it runs another version than the one tried), goes under `<systems>/refused` and is
  never fetched or asked for again (`Note::SystemGivenUp`, said once). Only a box that knows
  the system it started (`os-release`) and runs another version takes an offer. Tests: the
  unit tests, `sync/tests.rs` (fetched last, asked at its moment, pressed in the web app,
  went back) and `tests/system_install.rs` (the agent's side against root's script).
- `live.rs`: what the box plays, sent to who listens in the web app (`keep_live`, beside the
  work in `run`, not in `sync`). The agent asks `GET /box/v1/live` every five seconds; while
  the answer says `send` it runs the `--live-sound` command (on a box
  `/usr/lib/tinbox/live-sound`: `pw-cat` records the sink, `lame --flush` makes MP3 at 128
  kbit/s, a frame at a time) and posts its output in parts of 8 KiB, half a second
  (`POST /box/v1/live`, `audio/mpeg`), whose answers say whether to go on. Each part carries
  `x-tinbox-played-at` (`PLAYED_AT_HEADER`): when its first byte came, by the box's clock, so
  that a listener's screen shows what they hear. The command is read on while a part is on its
  way (`read_into` beside the send in a `select!`), so the stamp never holds the upload; a
  part whose oldest bytes had to go carries none. Nobody listening, a command that stays quiet for ten seconds, more than
  256 KiB behind or three failed posts stop it; the command's whole process group is killed
  (`ShellSound`). A lost part is not sent again. Nothing is sent while nobody listens.
  Tests: the unit tests on a paused clock, `tests/live_sound.rs` (a real command) and
  `tests/listen.rs` (the script on the image and the agent's unit).
- `cli.rs`: the commands (`who` among them: what the box's screen shows of who the box is;
  `look`: one look at the machine printed, which the start-up test takes through the agent's
  own unit to see what the service can see),
  the only reading of the time of day (`time_of_day`), and the stop on
  SIGTERM or SIGINT, which may cut a step short: a file is picked up where it stopped. As a
  service `run` tells the `Supervisor` that it has started and stops, and in between that it is
  still going (`until_told`, which waits on the one thread next to the work: a sign of life
  says that thread turns, and stops coming when it hangs in something without an end). `run`
  always reports (how the machine is doing and what its devices say; with `--journal` also
  what aired): keeping in step, reporting and reading the devices take turns on the one thread
  (`keep_going_reading`; `keep_going` is the same without devices), keeping in step first.
  `sync` measures nothing, reads no devices and reports only with `--journal`. An outbox that
  cannot be opened is said once and tried every minute, and the box is kept in step all the
  same; device readings wait in their channel meanwhile and the newest are left out when it
  is full.
- `tests/http.rs` (real sockets, a scripted server), `tests/devices.rs` (a device that speaks
  SNMP on a real socket), `tests/with_engine.rs` (the engine reads and plays what the agent
  fetched; the agent reports what the engine wrote down) and `apps/api/src/box-agent.test.ts`
  (the built agent and engine against the real API, with a made-up SNMP device; CI's end-to-end
  job) are the tests that need more than a made-up clock.
- The contract is strict (`deny_unknown_fields`), so an agent built before a field was added to
  the manifest refuses the manifest ("the box is not in step with the cloud"): rebuild the agent
  after `bun run gen`. Before a box is in the field this needs a rule for adding fields without
  updating every box first.
- Not there yet: SNMP version 3 and traps, devices read over HTTP, alarms in the outbox, the
  control socket, updates of the agent or the engine alone,
  and a second try for an enrolment whose answer got lost on the way (the code is used up: make a
  new one in the web app).

## The box as a system (`image/`)

`image/mkosi.conf` is the box's system: Debian 13 with a kernel and a sound server, built by
mkosi as a disk a machine starts from by itself. `image/mkosi.extra/` is what it is given on
top, as the box sees it from its root: the two programs and the sound server as services of
systemd, and what makes the disk (see "The disk" below). A new system is put on a box as a
whole, by RAUC (see "A new system" below); how one reaches a box from the cloud is to come.

- The programs are `/usr/lib/tinbox/tinbox-engine` and `tinbox-agent`. Everything they keep is
  under `/var/lib/tinbox`, on the box's data partition: `agent` (who the box is, its key, the
  outbox), `state` and `media` (the agent writes, the engine plays), `journal` (the engine
  writes, the agent reports). `usr/lib/tmpfiles.d/tinbox.conf` makes them at every start for the
  user `tinbox` (`usr/lib/sysusers.d/tinbox.conf`), as which every service here runs.
- The sound server is PipeWire, run for the system as the user `tinbox` and not for a person who
  logs in. `tinbox-sound.socket` is systemd's (`/run/tinbox-sound/pipewire-0`), so whoever
  connects while the server starts, or is started again, waits and is not refused.
  `tinbox-sound.service` is the server; `tinbox-sound-session.service` is WirePlumber, which finds
  the sound card and connects what plays to it, and is bound to the server: it ends and starts
  with it. Every program finds the server by `PIPEWIRE_RUNTIME_DIR=/run/tinbox-sound`.
  - `usr/share/pipewire/pipewire.conf.d/50-tinbox.conf`: 48 kHz and nothing else (the engine's
    rate, so nothing resamples), no D-Bus, and a sink that is always there, `tinbox-nowhere`,
    which takes sound at the right pace and plays it to nobody. With it the engine keeps time on
    a machine without a sound card (a test, a box whose card was pulled out). Any real card goes
    before it.
  - `usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf`: the profile `tinbox` (the unit
    starts `wireplumber --profile=tinbox`): the main profile without what needs a person's
    session (D-Bus, portals, logind, Bluetooth, cameras) and without anything remembered from
    the last start, so a box starts the same every time.
  - A box plays out of a sound card on USB and out of nothing else (`monitor.alsa.rules` in
    that file: every card is taken away from the session, then the ones on USB are brought
    back, in that order). The machine's own sound, the HDMI of a screen or a headphone jack,
    is no card to it. Without the rules a box whose card was pulled out went on out of the
    machine's own sound (seen in the trial's machine). The engine names no card (`pw-cat`
    without `--target`): the session connects it to the card, to `tinbox-nowhere` when the
    card is gone, and to the card again when it is back, and nothing is started again for
    any of it. Of two cards on USB the box stays on the one it plays out of (Stijn's choice,
    11 Dec 2026): `scripts/tinbox/keep-the-card.lua`, a script of the session's, writes the
    card WirePlumber chose (`default.audio.sink`) down as the chosen one
    (`default.configured.audio.sink`), which WirePlumber keeps to while it is there; never
    `tinbox-nowhere`. Without it a second card with a higher priority took the sound at once
    (seen with stand-in sinks). Nothing is kept across a start of the session.
- `tinbox-engine.service` waits for nothing but its disk: no network, no agent, no clock that
  is set. It plays into the sound server through `pw-cat` and wants the server without needing
  it: an output that refuses audio is the engine's own to try again, and it keeps time
  meanwhile. It is back 200 ms after it ended, whatever ended it, and is ended and started again
  when it was quiet for ten seconds (`WatchdogSec`, see `Pulse`). An engine that went quiet is
  most often one whose sound has nowhere to go, so when the watchdog ends it the sound server
  is started again with it (`ExecStopPost`). It has no network at all, cannot see the agent's
  folder, and writes only its journal.
- `tinbox-agent.service` starts only on a machine that is a station's box (`ConditionPathExists`
  of its `identity.json`), does not wait for the network (a line that is down is its own to wait
  out), and is ended and started again when quiet for three minutes. It writes `agent`, `state`
  and `media`, and only reads the journal.
- None of the four is ever given up on (`StartLimitIntervalSec=0`, `Restart=always`). In
  processor time sound goes before the engine and the engine before the agent; when memory
  runs out the agent goes first. Each has a ceiling on memory, so a leak ends a service and
  not the box.
- `usr/bin/tinbox-enrol <https://...> [--replace]` is a person's one step at the box, as root:
  it asks for the code the web app shows, hands it to `tinbox-agent enrol` on its standard input
  (never on a command line) as the user `tinbox`, and starts the agent. A person runs it
  through the box's own screen.
- The box's own screen (`usr/lib/tinbox/console`, bash, run as root by
  `tinbox-console.service` on the machine's first screen) is all a person at the box has:
  nobody logs in on a box.
  - It says the system's build (`IMAGE_VERSION` of `os-release`), who the box is (in the
    agent's words: `tinbox-agent who`, as the user `tinbox`), every address the network gave,
    whether a time server keeps the clock, and whether the engine, the sound server and (on a
    station's box) the agent run. It looks again every ten seconds. What it cannot find out it
    says as not there; it makes nothing up.
  - It takes five things, each typed and ended with Enter. On a machine that is nobody's box,
    anything starts `tinbox-enrol`, with the address from `/usr/lib/tinbox/cloud` when the
    disk was built for one Tinbox and asked for when not (`https://` may be left out). On a
    box, `enrol` starts `tinbox-enrol --replace`. `reboot` asks systemd to start the machine
    again. `fixed` asks for a fixed address, for a network that gives none: the box's
    address with its network's length, the way out, and who answers names (Enter: the way
    out), each typed as numbers with anything between them (the dot is on another key on
    other keyboards; digits on the top row and the space bar are not). It is kept as
    `/var/lib/tinbox/network/10-tinbox-fixed.network` (one for every wired card, before
    `80-tinbox-wired.network`), laid into `/run/systemd/network` at once and at every start
    (`tinbox-network-fixed.service`, before the network service), and taken with
    `networkctl reload`. `dhcp` takes it away again. Anything else is nothing.
  - The box reads every keyboard as a US one and cannot know which is plugged in (Radio
    Beach's is Belgian). So everything a person is asked to type is spelled with the twenty
    letters a QWERTY, an AZERTY and a QWERTZ keyboard have in the same place (b c d e f g h i
    j k l n o p r s t u v x): the screen's words, the installer's (`tinbox`, `off`), and the
    enrolment code, which the cloud makes of sixteen of them (`apps/api/src/box-auth.ts`:
    no vowels, no digits, fifteen letters shown in three groups; whatever is typed between
    the letters is passed over). Words count in small letters and in capitals. A new word
    for a person at a box is spelled with those letters; `screen.rs` holds the screen's
    words to that. Only an address is not: its signs are on other keys elsewhere, and the
    screen says so where it asks for one.
  - What it asks and what goes wrong is on the screen whichever way a program says it
    (`StandardError=tty`): `tinbox-enrol` asks for the code on standard error, and the agent
    says there why a code was not taken.
  - No screen has a prompt to log in: the preset leaves `getty@.service` off and logind
    starts none on a screen a person switches to (`logind.conf.d/50-tinbox.conf`). The prompt
    cannot be masked for the first screen alone: `systemctl preset-all`, which mkosi runs,
    ends badly on such a mask while the prompt is to start, and takes the mask away when it
    is not. The serial port keeps Debian's prompt; nobody has a password for it.
  - Ctrl-Alt-Delete starts nothing: `etc/systemd/system/ctrl-alt-del.target` links to
    `/dev/null`, which lasts only because the preset says `disable reboot.target` (enabled,
    it puts that name back as its own), and seven presses in a row are taken as nothing too
    (`CtrlAltDelBurstAction=none`).
  - Once the system runs the kernel says warnings and worse on a console, and no more
    (`sysctl.d/90-tinbox-screen.conf`), and it keeps no audit records (`audit=0` in
    `start.cfg`: without a reader it says each on the console), so that the screen stays
    the box's. What must be read
    there all the same is said through the kernel's log as urgent (`<2>` to `/dev/kmsg`):
    why a start cannot go on (`start-again`), and everything the trial waits for.
  - A box that is a virtual machine on Google Cloud (the test environment's own,
    `infra/modules/environment/box.tf`) has no screen anybody types at: it takes the code
    from the machine's metadata (`usr/lib/tinbox/enrol-google`, run by
    `tinbox-enrol-google.service` with `ConditionVirtualization=google`, so never on a
    station's box), value `tinbox-enrolment-code`, and its Tinbox from `tinbox-cloud` when
    the disk names none. Each code is tried once. `crates/agent/tests/enrol_google.rs`.
    It can also be listened to from afar (`usr/lib/tinbox/listen`, `tinbox-listen.service`,
    Google only): once the metadata value `tinbox-listen-word` is given, socat serves port
    8000 and `listen-one` answers `GET /<word>.mp3` with what the sink plays (`pw-cat
    --record` of the sink, as the start-up test records it, through lame at 128 kbit/s), and
    anything else with 404; four listeners at most. `crates/agent/tests/listen.rs`.
  - `crates/agent/tests/screen.rs` runs the script against stand-ins on `PATH` for
    everything it calls, with `TINBOX_CONSOLE_ROOT` in front of the files it reads, and
    holds the unit and those settings to it.
- The disk (`usr/lib/repart.d`, from which mkosi makes it and which the box reads at every
  start): `tinbox-esp` (what the firmware starts), `system-a` and `system-b` (a system each, 4
  GiB, B empty until an update is written there), `tinbox-data` (the rest of the disk).
  - The firmware starts GRUB, one file made by `mkosi.finalize.chroot` with every module in
    it. `usr/lib/tinbox/esp/EFI/BOOT/grub.cfg` picks a system by what `grubenv` remembers (A
    first on a new disk; the rule is under "A new system") and reads from that system's own
    partition how it is started
    (`usr/lib/tinbox/boot/start.cfg`, with `vmlinuz` and `initrd.img` beside it, put there by
    the build). What a system needs to be started comes and goes with the system, and the
    first partition is never renewed. A partition with nothing to start is passed over; when
    neither has anything, the machine starts again. GRUB never waits for a person. A new
    GRUB command in either file needs its module in `mkosi.finalize.chroot`.
  - The kernel and the initrd are not in `/boot`: systemd-repart leaves `/boot` out of a
    system partition when the disk has a partition for the firmware.
  - A system partition is mounted read-only and is the same on every box. So nothing can be
    made in `/etc` at a start: a user (`sysusers.d`) and a unit that is to run (the preset)
    are in the system because mkosi applies both while it builds. And `/var` is empty on a
    new box: whatever must be there is made at every start (`tmpfiles.d`). One folder is on
    the system partition under where `/var` is mounted: `/var/tmp` (`MakeDirectories=` of
    system A). systemd starts a few services before `/var` is there and gives them a
    `/var/tmp` of their own, which it cannot make then (Debian 13's resolver did not start).
  - `/var` is the data partition (`etc/fstab`): checked and mended before it is used, without
    a question (`fsck.repair=yes`), read-only when the kernel finds it damaged in use (what
    is on air stays on air). At every start `systemd-repart` gives it what the disk has
    beyond its partitions and its file system grows after it, which is how the disk built
    here fills a box's own.
  - The box's name for itself (its machine id) is `/var/lib/tinbox/system/machine-id`.
    systemd wants it before it mounts anything, so the initrd
    (`usr/share/initramfs-tools/scripts/local-bottom/tinbox-machine-id`) reads it from the
    data partition, makes it the first time, and lays it over the system's empty
    `/etc/machine-id` as `/run/machine-id`. Nothing in that step stops a start: without it the
    box has a name for that one time. With a name that changed at every start, each start
    would begin a new log that nothing ever clears.
  - The log is on the data partition and has an end
    (`usr/lib/systemd/journald.conf.d/50-tinbox.conf`: 1 GiB or three months).
  - What the kernel is told is in `start.cfg`, each word with its reason. `panic=30` is also
    the initrd's: one that finds no system starts the machine again and opens no shell.
  - `crates/agent/tests/disk.rs` holds these files to each other: the partitions and their
    order, GRUB's entries against them, the kernel where `start.cfg` says, GRUB's modules
    against the commands used, `/var`, where the name is kept, the log's end.
- A box left alone takes the network it is on, keeps its clock right, and never waits for a
  person:
  - `usr/lib/systemd/network/80-tinbox-wired.network`: every wired card asks for an address
    (DHCP) under the card's own number, so the station's router knows the box as it knows any
    device. Names are asked of the name servers that network gave and of nobody else
    (`resolved.conf.d/50-tinbox.conf`: no name servers of the box's own, no DNSSEC because a
    station's router may not pass signed answers on). `etc/resolv.conf` is in the image as a
    link, because nothing can make it at a start.
  - Nothing waits for the network or for the right time. `systemd-networkd-wait-online` comes
    along whenever the network service is enabled, whatever a preset says, so it is masked
    (`etc/systemd/system/...` links to `/dev/null`).
  - `etc/chrony/chrony.conf` is all chrony reads. `makestep 1 3`: a clock over a second off is
    set in the first three answers after a start (the engine takes that as a new start), and
    never after: a clock that drifted is made to run faster or slower, and what is on air is
    not cut. `rtcsync` keeps the machine's own clock right for a start without a network.
    What chrony learns is in `/var/lib/chrony`, made at every start (`tinbox-clock.conf`).
    Debian's second service for chrony (`chronyd-restricted`) is left off by the preset:
    mkosi enables every unit a preset does not name, and the two do not run together.
  - `usr/lib/systemd/system.conf.d/50-tinbox.conf`: systemd tells the machine's own watchdog
    that the system runs, and after 30 s without that the hardware starts the machine again.
    That is for a kernel or a systemd that hangs; the engine's own 10 s (`WatchdogSec`) must
    stay well under it, or a hung engine would cost a whole start. `tinbox-watchdog.service`
    asks for the driver by name (`modprobe iTCO_wdt`, `wdat_wdt`): a kernel's package may
    keep watchdog drivers from loading by themselves (Ubuntu's does), and that list also
    stops the initrd and `modules-load.d`. systemd takes the watchdog up when it appears.
  - `emergency.service.d/50-tinbox.conf` and `usr/lib/tinbox/start-again`: a start that
    cannot go on does not ask for root's password. It says which units failed, waits 30 s
    and starts the machine again, every time. It says so through the kernel's log: systemd
    gives a service one console (the last `console=` the kernel was told, so the serial port
    of a machine that has one), and the screen would say nothing.
  - `crates/agent/tests/alone.rs` holds these files to each other and to the trial.
- `crates/agent/tests/system.rs` holds these files to the two programs and to each other: each
  unit's command is read by the program's own parser (`parse_run`, `parse_keep`), the engine's
  output is `pw-cat` at the engine's own rate and finds the server where its socket listens,
  the folders are the same in both units, made by tmpfiles and writable only where they must
  be, the agent waits for the file enrolling writes, the recipe names the packages the services
  run from, and `tinbox-enrol` runs against stand-ins and then the real agent. systemd reads
  the units too (`systemd-analyze verify`, and `security` with a ceiling on how exposed each may
  be); a machine without `systemd-analyze` skips those two, CI must have it.
- `image/test/startup-test` is what only a started box can show, and it runs on the box itself:
  the disk is as told above (started as system A from a partition nothing can write to, the
  data partition over the whole disk, a name of its own), the services come up under their
  rules, the engine's sound arrives at the sink (it records what the sink is given), a killed
  engine is back within three seconds, a sound server that hangs is started again with the
  engine, an orderly stop leaves nothing on air, nothing of the system failed, the player's
  files are root's and root has no password; the network gave an address, a way out and a
  name server, the clock asks its time servers, systemd tells the machine's watchdog; the
  box's own screen says which build this is, that the machine is nobody's box, the address
  it has and that the player runs (read from `/dev/vcs1`), the keys where a Belgian and a
  German keyboard differ from a US one are read the US way (asked of the kernel), no screen
  asks who logs in, and what the three keys send systemd (`kill -INT 1`) starts nothing;
  a sound card on USB is the session's card and the machine's own sound is not, the engine
  plays into the card when there is one and into `tinbox-nowhere` when there is none, and
  a card pulled out and put back with the engine on air is left and found again; the agent
  counts that card, none once it is out and one again (`agent_counts`: `tinbox-agent look`
  started as `tinbox-agent-look.service`, which the test makes of the agent's own unit with
  that one command in place of `run`, so the look is taken under everything the unit closes
  off: a list of sound cards the service could not read would read as "no card", and a box
  that never had one is no alert); RAUC answers root and refuses the player's user, no
  system is on trial, and the firmware's partition is put away again.
  `image/build.sh` is the one way a disk is made: it lays the two programs in, tells mkosi
  what the system calls itself (`--image-version`: the day and the commit), and leaves the
  disk as one file. `--cloud https://...` writes `/usr/lib/tinbox/cloud` for the screen;
  `--trial` adds the start-up test, and never goes with `--cloud`; `--stick <file>` also
  leaves the stick (see the installer below); `--keyring` and `--bundle` are told under "A
  new system".
  `crates/agent/tests/build_disk.rs` runs it against stand-ins for mkosi, zstd and
  systemd-repart.
  `image/try.sh` builds the disk and the stick through it (`--trial`) and switches a virtual
  machine (QEMU with UEFI firmware, an NVMe disk, a network of its own, the chipset's
  watchdog, USB and a keyboard, and for two of its starts sound cards that write what they
  are given to play to a file) on six times. The first time its disk is empty, a gibibyte
  larger than the one built, and the machine starts from the stick: the trial reads the
  installer on the serial port, types the word on the machine's keyboard (`sendkey` through
  QEMU's monitor), takes the stick out when it is asked for, and the machine must start
  again. From then on the system is only what the installer wrote. The first start from
  that disk is in a machine with a sound card on USB and sound of its own: the test says
  when the card is to be pulled out and put back (`device_del`, `device_add`), and the
  trial then reads what each card was given to play: sound for the one on USB, none at all
  for the machine's own. It ends with the power cut while the engine is on air. The second
  has no card on USB (the sound goes to nobody, and still none to the machine's own), the stick
  back in and first in line, and must start from the disk all the same; it runs the test
  again on what the cut left, with what a box must still have then: its name, its log, what
  went on air, a data partition that was mended. At its end the test makes the kernel stop
  for good; the watchdog starts the machine again, past the stick once more, and the test's
  third run must find that the start before it ended in a hang. The third start is from a copy with nothing on its system
  partition: GRUB must say so and start the machine again. For the fourth the machine has a
  small disk of bundles besides, made by the trial and signed with a key of its own that is
  gone with it. The test finds that disk and puts new systems on the box, each followed by
  a start: a bundle signed by a stranger and one for another kind of machine must be
  refused and leave nothing behind; a system with nothing in it, and then the built system
  without its engine, must each be started once and given up, with the box back on the
  system it had by itself; the built system itself must be kept, and all of the test must
  hold in it. The last start is from the disk with nothing on its data partition: the
  system must say so and start the machine again. CI's job "Box" does that for every
  change. The test is what a tried system starts for (`test/tinbox-startup-test.target` as
  its `default.target`); it and its units are given to a system that is being tried, never
  to a box (`system.rs` holds that too). A new rule for what a box does by itself starts
  with a line there.
- A new system is put on a box as a whole (`image/README.md`, "A new system"): RAUC writes a
  signed bundle into the place the running system is not in, GRUB starts it once, and it is
  kept only when it shows that it works. A box never ends up on a system that does not play.
  - `etc/rauc/system.conf`: the two places by the letters GRUB knows them by (`rootfs.0` =
    `system-a` = A, `rootfs.1` = `system-b` = B), a bundle must say `tinbox-box-amd64` and
    be of the kind whose every block is checked as it is read (`verity`), and be signed for
    `/usr/lib/tinbox/keyring.pem`. RAUC is the Debian package (1.13: use nothing newer), is
    started when it is asked (`rauc.service`, over D-Bus) and notes what it wrote under
    `/var/lib/rauc`. `etc/dbus-1/system.d/tinbox-rauc.conf` lets only root ask it: RAUC's own
    file lets every user, and the player's user talks to the internet.
  - `grubenv` (on the firmware's partition, `EFI/BOOT/grubenv`) holds RAUC's five words
    (`ORDER`, `A_OK`, `B_OK`, `A_TRY`, `B_TRY`) and one of the box's own: `TRIAL`, the letter
    of a system that is on trial. GRUB's rule (`grub.cfg`, between the two marks): the first
    system in `ORDER` that is marked as one to start is started. Only the starts of the
    system on trial are counted: it is given one (`X_TRY=1`, written before it runs; a
    start that cannot be written down is not given). A system that is not on trial is
    started however often the power goes, which RAUC's own example does not do: there a
    box that loses its power a few times in its first minute would give up a system that
    works. GRUB tells each system which it is (`tinbox.trial=this`, `other` or nothing,
    `start.cfg`).
  - `usr/lib/tinbox/system-trial-begins` is RAUC's `pre-install` handler: `TRIAL` is written
    before anything else is, and RAUC writes nothing when it cannot be. A system in its
    place without that word would be started for ever, working or not. It refuses a bundle
    for another kind of machine itself, because RAUC asks it before it looks, and it
    refuses while the running system is on trial itself.
  - `tinbox-system-trial.service` runs in a system told `this`
    (`usr/lib/tinbox/system-trial`): within three minutes the sound server, its session and
    the engine must each have run for a minute without being started again, and one of them
    that systemd has started again ten times (`NRestarts`, `most_restarts`) gives the
    system up at once. On a station's box (`agent/identity.json`) the agent must also have
    reached the cloud from it (`systems/reached` names this start's boot id), within ten
    minutes (`cloud_limit`; the unit's `TimeoutStartSec=12min`): a box that kept a system
    from which it cannot reach its cloud would never get another. Then RAUC
    marks the system good, the script reads back that it did, and only then takes `TRIAL`
    away. Otherwise the service fails, and its failure starts the machine again
    (`FailureAction=reboot-force`): the failing system writes nothing.
  - `tinbox-system-back.service` runs in a system told `other`
    (`usr/lib/tinbox/system-back`): a system that had its start and is still on trial is
    given up (`X_OK=0`), one that was never written whole is taken off trial, and so is one
    whose trial was written down and that RAUC then never wrote. It never fails and never
    starts the machine again: it runs in the system that works.
  - A new system the agent asked for (`usr/lib/tinbox/system-install`, run as root by
    `tinbox-system-install.service`, which `tinbox-system-install.path` starts when
    `/var/lib/tinbox/systems/install` is there; the preset enables the watch only): the
    request must be the agent's line (64 of 0-9 a-f, a version as the contract has it), the
    bundle a file of its own that is the bytes its name says; anything else is taken away
    and nothing is written down. It writes `tried` (`installing`), takes the request away,
    has RAUC install the bundle (RAUC takes ownership of it and checks the signature), and
    starts the machine again; `tried` says `refused` when RAUC would not. A tried system
    does not start again there (`TINBOX_SYSTEM_RESTART=no`, `test/tinbox-system-install-test.conf`):
    the start-up test asks for the system that works as the agent does and starts the
    machine again itself.
  - `/efi` is the firmware's partition, mounted when something asks for it and put away
    half a minute later (`etc/fstab`). Nothing asks at a start without a trial.
  - `build.sh --keyring <certificate>` lays the certificate in (`image/keyring.pem` when
    nothing is said: the root's certificate, committed 14 Dec 2026; a disk from before takes none).
    `--bundle <file> --cert <pem> --key <pem>` cuts `system-a` out of the disk just built,
    signs it, and hands the bundle out only when it verifies against the keyring. The key
    is named by its file and never read or shown.
  - Who signs (Stijn's choice, 11 Dec 2026; `image/README.md`, "Who signs a new system"):
    a root that Stijn keeps, locked and off every server, vouches for a signing key; a box
    knows only the root (`image/keyring.pem` is the root's certificate). `image/keys.sh root`
    and `keys.sh signing` make both, on a person's own machine. The signing key lives only in
    the GitHub environment `box-release` (secrets `BOX_SIGNING_KEY`, `BOX_SIGNING_CERT`),
    whose reviewer approves each run of `.github/workflows/box-release.yml`; the step that
    signs has it as a file for as long as `build.sh` runs. Never make a real root or signing
    key, never put a key in the repository, and never hand the secrets to another step or
    workflow. The trial makes a root and a signing key of its own with the same script, so
    CI's job "Box" tries the chain a real box has. `infra/envs/box-release.test.ts` holds
    the workflow; `crates/agent/tests/keys.rs` the script (with RAUC where it is installed).
  - `crates/agent/tests/new_system.rs` runs the three scripts on a made-up box (stand-ins
    for `grub-editenv`, `systemctl`, `rauc`) and holds the settings, the units, the build
    and the trial to each other; `disk.rs` runs GRUB's rule as a shell reads it;
    `build_disk.rs` holds what `build.sh` signs. A change to any of it starts there.
- A machine is made a box from a USB stick, at its own screen and keyboard (`image/README.md`,
  "A stick for a box"):
  - The stick (`build.sh --stick`) is one partition named `tinbox-stick`, FAT, made by
    `systemd-repart`, never under half a gibibyte (a smaller one is not FAT32 to every
    firmware). It holds the system's own GRUB file, kernel and initrd, which
    `mkosi.finalize.chroot` lays beside the disk for it (`$OUTPUTDIR/stick`),
    `image/stick/grub.cfg`, the disk packed by zstd (`tinbox/disk.zst`, under FAT's 4 GiB a
    file) and `tinbox/disk.txt`: `version`, `bytes`, `sha256` and, for a disk built with
    `--cloud`, `cloud`. A stick has no system of its own.
  - The installer (`usr/lib/tinbox/installer`, POSIX sh) runs in the box's own initrd.
    initramfs-tools reads `scripts/<word>` for the kernel's `boot=<word>`, so
    `scripts/tinbox-install` is read only when the stick's GRUB says `boot=tinbox-install`:
    its `mountroot` mounts nothing and hands the screen to the installer for good. The hook
    `hooks/tinbox-install` lays the installer and its four tools (`dd`, `sha256sum`, `zstd`,
    `blkdiscard`) into `/usr/lib/tinbox/tools`, a folder of their own: an initrd has small
    tools under the same names, and which is found first differs from one distribution to
    the next (Ubuntu's initrd has the small `dd` of klibc, and no `sha256sum` or `zstd`).
  - It finds the stick by its partition's name in what the kernel says (`/sys/block/*/*/uevent`,
    half a minute for it to appear), reads `disk.txt`, and offers only disks built into the
    machine, one after the other: not the stick, nothing that can be taken out, nothing on
    USB, nothing read-only or too small (those are named with the reason). It takes Enter,
    `tinbox` and `off`, which every keyboard layout types alike, and writes nothing before
    `tinbox`. Then: the disk is emptied (`blkdiscard`, where it can), the system written in
    steps that are each on the disk before the next (`conv=fsync`), the kernel's memory of
    it dropped, the same bytes read back and held to the stick's SHA-256. Only a disk that
    held is called a box; then the stick is asked for, and the machine starts again once
    the kernel no longer has it. What it says goes to the serial port too when the kernel
    talks there, which is how the trial reads it.
  - `image/stick/grub.cfg`: a machine with a Tinbox disk (known by `grubenv` on a disk's
    first partition; the disks are tried by name, because `search` says "error" on a
    machine without one) is started from that disk when nobody presses a key for ten
    seconds, so a stick left in a box never keeps it off air; the installer is the second
    entry there, and the only one, at once, on a machine without. Starting from the disk is
    reading the disk's own `grub.cfg` with `root` and `prefix` set to it (`configfile`).
    Handing over to the disk's GRUB file (`chainloader`) came back to the stick's menu for
    ever on the trial's firmware. It uses no command the box's own two files do not, so the
    one GRUB file serves both.
  - `crates/agent/tests/install.rs` runs the installer against a made-up machine
    (`TINBOX_INSTALL_ROOT` before `/sys`, `/dev`, `/proc` and `/run`; files for disks;
    stand-ins for `mount`, `zstd`, `reboot`; the real `dd` and `sha256sum`) and holds the
    hook and the initrd's script to it. `disk.rs` holds the stick's `grub.cfg` to the
    box's, and `build_disk.rs` what `build.sh` lays on a stick. A change to what the
    installer does starts with a test in `install.rs`.
  - A stick for a real box comes from GitHub (`.github/workflows/box-stick.yml`, "Box
    stick"), and only when a person asks: never add another start to that workflow, and
    never a step to CI that leaves a disk or a stick at GitHub (what is kept there is kept
    at Stijn's cost). It runs for `main` alone, builds with the very steps of CI's job
    "Box", tries the same code (`try.sh`) before it hands anything out, and leaves the
    stick as one file for 1 to 7 days. What was typed into its form reaches a script as a
    variable, never as text of the script. `infra/envs/box-stick.test.ts` holds all of
    that, and runs the workflow's own two scripts against a stand-in for `build.sh`: a
    change to the workflow starts there.
- A line that closes a service in (`ProtectSystem`, `PrivateNetwork`, the system call filter) is
  only taken away with the reason written next to it. The sound server and its session are not
  kept from the machine's devices yet (`PrivateDevices`, `DeviceAllow`): that needs a real sound
  card to try it with.
- `pw-cat` must be told that the engine's samples are samples (`--raw`). Without it, PipeWire
  1.4 (Debian 13) and newer look for a sound file's header on standard input and refuse what
  they get, whatever the manual page of 1.4 says; PipeWire 1.0 and older took them as they were
  and do not know `--raw`. The start-up test finds a wrong command out: the sound server
  refuses the engine, and nothing arrives at the sink.
- Not there yet: keyboards as they are laid out (an address typed at a box whose disk was
  not built for one Tinbox has its dots on another key on a keyboard that is not a US one),
  a fixed address for one of several wired cards (it is every card's),
  what the power button does (systemd's own choice today: the box switches off in order and
  stays off), a real card's level and real-time
  priority tried on it, the moment of a new system put off by a programme on air (today it is the cloud's
  `installAt` alone: by default 04:00 a week after the release, or at once when someone
  presses "Update now"),
  Secure Boot and a seal on the system partition (it is not checked for damage when it is
  started), a data partition that is lost for good made new (today the box starts again once
  a minute and says why), the audio on a second disk, and the player in versioned folders
  that the agent updates at a hard cut.

## Into a box from afar

Each box keeps a WireGuard tunnel to the cloud's gate, and its SSH listens on its end of the
tunnel alone: a station's router lets nothing in, and needs nothing opened.

- Root makes the tunnel's key once (`tinbox-access-key.service`, `usr/lib/tinbox/access key`,
  `/var/lib/tinbox/tunnel/private`, root's alone; `public` beside it for the agent).
- The agent (`access.rs`, `--access <folder> --tunnel-key <file>`, both or neither) posts the
  public half to `POST /box/v1/access` every 5 minutes (a minute after a failure) and writes
  what it is told to `access/wanted` (`tinbox access 1`, then `address`, `gate <key>
  <endpoint> <address>`, `ssh <key>` lines), only when it changed. A 404 is a cloud that has
  no such thing: said once, asked again later.
- Root applies it (`tinbox-access.path` -> `tinbox-access.service`, `access apply`): every
  line is checked, and one that is not right changes nothing. The tunnel `tinbox-tunnel` lets
  in the gate's address alone; the keys go to `/run/tinbox-access/keys/root`; SSH
  (`tinbox-ssh.service`, the box's own `sshd_config`: root by key only, no forwarding, no
  password) runs only while there is a tunnel and a key, on `[address]:22`. No tunnel or no
  word from the agent: the tunnel is closed and SSH stopped. Debian's own `ssh.service` is
  never started, and the image carries no host key (made at the first start, in
  `/var/lib/tinbox/ssh`).
- `tests/access.rs` runs the script with stand-ins for `wg`, `ip`, `systemctl` and `sshd`, and
  the real `sshd -t` on the config where there is one. Not there yet: tried on a real box
  through a real gate; who logged in, reported to the cloud.

## The sound card

Radio Beach's is a Focusrite Scarlett 2i2 (4th generation): USB class compliant, 48 kHz native
(the engine's rate, so nothing resamples), two balanced line outputs. Linux has its mixer driver
(`scarlett2`) since kernel 6.8. For the box image and for commissioning:

- A new card starts in "MSD" mode and shows up as a small disk, not as a sound card. Turn it off
  once: hold 48V for five seconds while powering on, or set "MSD Mode" off in `alsamixer` and
  power cycle.
- Name the card in the engine's `--output` command (`pw-cat --target <node>`), so a second sound
  device never takes the programme, and measure `--latency-ms` on the card itself.
- The Output dial is analogue and sets the level into the processor: its position is fixed at
  commissioning. Direct monitor stays off. Power it from a USB 3 port (900 mA) or its 5 V port.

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
