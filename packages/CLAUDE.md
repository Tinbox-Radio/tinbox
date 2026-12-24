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
- The one exception to 20 px is a screen that hangs on a wall and is read from across a room
  (`wall` of `tokens.ts`). Its sizes are parts of the screen, not pixels: a unit is a hundredth
  of the width of the largest 16:9 picture that fits the window (`--tb-wall-unit`), and every
  step is so many units with a least size in pixels (`--tb-wall-<step>-size`,
  `--tb-wall-<space>`; in Tailwind `text-wall-clock|count|title|lead|text|label` and
  `gap-wall-nudge|gap|pad`, as any spacing). So a wall looks the same on a television in HD
  and in 4K and is still a page on a phone. Use the wall scale only inside a `Wall`, and
  never a pixel size there.
- The other exception is the public website (`apps/www`), read once by somebody who has not met
  Tinbox: `site` of `tokens.ts`, steps that grow with the window between a least and a most
  (`clamp`), in Tailwind `text-site-hero|heading|price|lead|text`, `py-site-section` and
  `max-w-site-page|text`. Use it only on the website.
- Apps import `@tinbox/ui/styles.css` once, plus `@tinbox/ui/tailwind.css` after `@import "tailwindcss"`.
  An app that also uses Tailwind classes imports Grid into a layer
  (`@import "@tinbox/ui/styles.css" layer(components);`): CSS outside a layer beats every
  utility, so `text-text` on a link would lose to Grid's `a { color }`.
- What every screen is made of: `Frame` (sidebar + `TopBar` + `Page`; under 760 px the sidebar
  lies on top, folded to its `head`: a "Menu" button opens the rest, and a link that is followed
  or another address in `at` folds it again), `Trail` (where the screen is; its last step is the page's one `h1`), `Brand`,
  `Nav` with `NavGroup`s (the group's word is a heading in small capitals, not an item, and
  names a `role="group"` for screen readers; a `NavItem` takes an `icon` drawn before its words,
  muted, and in the link colour on the screen that is open), `Switcher` as the trigger of a `Menu` (`MenuItem`, `MenuChoice` for
  one of several, `MenuLabel`, `MenuSeparator`), `Initials` (square for a station, round for a
  person), `FormField` (label, hint or error, tied together for screen readers), `SelectField`
  (the same around the browser's own select, for one of a list too long or too open for a
  `SegmentedControl`), `CheckField` (the browser's own checkbox with its label, for what is so
  or is not, of several that may all be so), `FileField` (the browser's own file input as a
  field, for one file to send; the browser holds the file, so empty it by resetting its form),
  `FileDrop` (one file dropped on a box or chosen with its button, handed to `onFile` at once;
  every word on it is the app's, unlike the browser's own input, so it speaks the app's
  language: use it where a file is sent as soon as it is picked),
  `TextAreaField` (the browser's own textarea as a field, for a text of several lines such as
  an address or a note; three lines high unless `rows` says otherwise),
  `HourPicker` (the 24 hours of a day, any of which can be chosen: a Radix toggle group, so
  one stop for the Tab key and the arrow keys from hour to hour; 24 in a row, twelve under
  1100 px, six under 480; `marked` sets hours apart for something they lack and
  `markedWords` says what to a screen reader; a marked hour that is chosen reads as a
  warning, so say beside it what the marked hours lack),
  `EmptyState`,
  and `Stage` for a screen that stands alone (sign in). A screen never has an `h1` of its own
  besides the one of `Trail`, `Stage` or `Wall`. A field whose input is `disabled` stands back (muted
  text on the subtle ground): it keeps what it holds and is not asked for now.
- An `Alert` is read out by a screen reader the moment it shows (an error at once). One of a
  list the page is about, such as a station's open alerts, is `quiet`: content, not news.
- `Progress` (a thin track that fills, with `marks` along it), `HourBar` (an hour as a strip
  of parts in their content colours, with a line for now; `compact` in a list) and
  `ContentMark` are decorative (`aria-hidden`): say what they show in words and numbers beside
  them.
- `Waveform` is a file's sound as bars mirrored round a middle line (`levels` from the
  contract's `Waveform`, read with `levelBytes`; the peak lighter, the RMS solid, in the
  content colour of `type`), the whole file or `fromMs`..`toMs`. What lies outside `aired`
  and after `playedMs` is grey; `headMs` is a line (`live`: the on-air red). `marks` are
  flags on lines (`flagPlaces` puts a flag that would cover another on a second row, and one
  at the right edge to the left of its line); with `onMarkMove` each is a `slider` that is
  dragged or moved with the arrow keys (10 ms, Shift 100 ms, Page 1 s). `onSeek` is a press
  on the drawing; `scale` writes times under it. Heights go with `size` (96 or 48 px); the
  drawing follows its box's width (`ResizeObserver`, let go on unmount). It is a `group` with
  a name; the numbers it shows must stand beside it in words.
- `Meter` is a level on a scale as a track that fills (`value` from 0 to 1, or null for a
  level nobody measured: an empty track, never a zero; `ticks` name places along it). It is
  decorative like `Progress`: the number stands beside it in words.
- `Wall` is a whole screen for a wall, in place of `Frame`: a head with the title (the page's
  one `h1`), `lights` (badges that say how things stand) and a `clock`, then its parts, then a
  `foot` for the small things a person at the screen needs (the way out). `WallPart` is one
  part, a region named by its `title`, with an `aside` at the right of the title; the title is
  no heading, so a wall's headings are the station and what the part is about. `WallList` is a
  list of lines with a rule between them (`ordered` for what comes in an order). Inside a
  wall the badges, `Mono`, `ContentMark`, `Progress`, `HourBar` and `Meter` take the wall's
  sizes by themselves (`.tb-wall` in `components.css`); a component that is put on a wall for
  the first time needs its line there.
- `Stats` with `Stat` (a label, a figure, a note) are a row of numbers about one thing, a
  `<dl>`. `ChoiceList` with `Choice` is a list to pick one of that leads somewhere (the hours of
  a day): the chosen one carries `aria-current`, and `asChild` takes a router's link.
- `Tabs` with `Tab` are the pages of one screen (a station's clocks and its week, the open
  alerts and their history): a row of links under the trail, each its own address, the open one
  with `aria-current="page"` (`current`, or the router's link through `asChild`). A choice that
  changes what a list shows without leaving the page stays a `SegmentedControl`.

## contract

- Zod 4 schemas in `src/`. Rules that keep typify (Rust) happy: strict objects, unions discriminated
  on a literal `kind`, every exported type registered with `.meta({ id })`, no free-form unions.
- `bun run gen` writes `schema/box-v1.json`. Every top-level message has a golden fixture in
  `fixtures/` that both `bun test` and `cargo test -p tinbox-contract` round-trip.
- Incompatible change? Add `box-v2.ts` and `/box/v2`; keep v1 until every box has moved.
- `day-log.ts` is what the engine plays: `DayLog` (entries that `follow`, or start `fixed` or `soft`
  at an instant; a clip, or a bulletin slot with its freshness rule, fallback, intro and outro) and
  `FeedEdition`. Cue points are milliseconds of the decoded audio. The cloud makes every choice
  that needs the library; the box only keeps time. `@tinbox/playout` builds it.
- `box-v1.ts` is every message of `/box/v1`, in the order a box meets them: `EnrolRequest` (the
  code a person read out, the box's own Ed25519 public key) and `EnrolReply`; `ChallengeRequest`,
  `Challenge`, `TokenRequest` (the box signs `signInMessage(boxId, nonce)`) and `TokenReply`;
  `Manifest` (the coming days with the version of each log, the newest bulletin of every feed,
  the emergency list as `filler`, every file all of that needs, each once, and `devices`: what
  to read from the station's studio devices, a `DevicePlan` each with the address, the SNMP
  version and community, how often, and per reading a metric, an `Oid`, `scale`, `offset` and
  `step`; it carries communities, so neither side ever logs a manifest); `OutboxBatch`
  and `OutboxAck`. An outbox entry is `as_run` (one clip that went on air, reported when it has
  ended: which part of which log entry, for how long, how it ended), `on_air` (the same clip
  reported when it starts, without what is only known at its end; its `at` is the `at` of the
  `as_run` that follows, and may lie a moment ahead), `reading` or `alarm`. Sequence numbers count within
  the batch's `outboxId`, which a box draws anew when it starts counting again, so a new disk
  never writes over what the old one reported. A batch says when it left by the box's own clock
  (`sentAt`): the cloud reads that against its own clock, which is how a box's clock being off
  is seen. A reading is one number: a `source` (`BOX_SOURCE`, "box", for the machine itself; a
  studio device's id for what was read from it), a `metric` (small letters, digits,
  underscores) and a value. What the box measures about itself is the list `BoxMetric`; of a
  device it sends the plan's metrics and `ANSWERS_METRIC` ("answers": 1 when the device
  answers, 0 after three looks in a row without one). The box sends numbers and never judges
  them. Keys and signatures are base64url without padding.
  The fixtures `EnrolRequest.json` and `TokenRequest.json` are a real pair: the public key of the
  Ed25519 key whose 32 bytes are 1 to 32, and that key's signature over the request's own box id
  and nonce. The API's tests check that the cloud takes it and the agent's tests that the box
  makes it (`sign_in_message` in `box/crates/contract` is the Rust side of `signInMessage`), so
  change both fixtures together or not at all.
- `analysis.ts` is what the Rust analyser (`tinbox-analyze`) prints for a file. Its two golden
  fixtures are that program's real output for `box/crates/audio/tests/fixtures`; the Rust tests
  fail when the program and the fixture drift apart. A level of "no signal" is `null`, never a
  missing key. `AudioMeasurement.waveform` (`Waveform`: `pointMs`, `peak` and `rms` in base64,
  one byte a point, byte b = (b - 255) / 2 dBFS, 0 for silence) is the file's sound for a
  screen: points of at least 20 ms, never more than 20,000 a file (`ANALYSIS_VERSION` 2).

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
- `schema/audit.ts`: `audit_log`, who changed what with the values before and after. It only
  grows (`0002_audit_append_only` takes UPDATE and DELETE away from both roles), its ids are the
  order things were written in, and it is read newest first within one organisation
  (`audit_log_org_id_idx`) or for one thing (`audit_log_entity_idx`).
- `db.withSystem(reason, ...)` sees every organisation. Reasons are a closed list in `client.ts`.
- Two roles reach a deployed database. The owner runs the migrations and owns the tables, so
  row-level security does not apply to it: nothing but a release connects as it. The services
  log in as a role the release makes itself (`ensureLoginRole` of `src/login-role.ts`, run by
  `scripts/release.ts` after the migrations): a member of `tinbox_app` that may `SET ROLE
  tinbox_system` and nothing more. It is made with SQL and not through a cloud's console or
  API, where a new role is one of the provider's administrators. Its name and password are
  those of the `DATABASE_URL` the services are started with, so the two cannot differ; the
  password reaches the server only as its SCRAM verifier (`scramVerifier`), never in a
  statement. `release.ts` is safe to repeat and ends by logging in as the role and running
  `verifyRole()`.
- The `auth_*` tables (users, sessions, password hashes) carry only the system policy
  (`systemOnlyPolicies()`): a request can never read them. Better Auth reaches them through
  `db.systemHandle("sign-in")`. A request sees an `auth_user` only if that user is a member of its
  organisation.
- The app makes ids (`newId("station")` -> `stn_<ulid>`); add the prefix to `ID_PREFIXES`.
- Names people match on (artists, categories, titles) are stored twice: as typed, and as
  `nameKey(name)` (lower case, no accents) in a `*_key` column that carries the unique constraint
  and that searches use. Write both, always through `nameKey()`.
- `schema/boxes.ts`: `box` (one playout machine of a station: name, role `on_air` or `standby`,
  the public key it enrolled with, the hash of the enrolment code that is out, when it was last
  seen, `revoked_at`) and `box_entry` (everything a box reported, keyed on box, outbox id and
  sequence number, the contract's `OutboxEntry` in `body`). One box per station is on air and
  not revoked (a partial unique index), and no two boxes anywhere share a code. Neither a code
  nor a private key is ever stored. `box` also holds how far the box's clock was off at its last
  report (`clock_offset_ms`, ahead is positive, with `clock_checked_at`) and when it last told
  of a sound card on USB (`sound_card_seen_at`, empty until it has). `reading_now` is the
  newest reading per box, source and metric (the box itself, or a device's id): what the watch,
  the box's page and the device list read, so none searches `box_entry`. `box_entry` is trimmed by the API's watch (readings and `on_air` entries after 35 days, the
  rest after 400); `reading_now` and `play` are not.
- A feed (`schema/programming.ts`) also says how its bulletin arrives (`source`, the sealed
  `source_secret`, `check_every_min`), when one is good to air (`fresh_rule`, `max_age_min`,
  `lead_min`), what plays without one (`fallback`, `fallback_item_id`) and how the last look at
  its source went. What arrived is in `feed_edition` (`schema/bulletins.ts`).
- Programming (`schema/programming.ts`: feeds, break types, clocks, day templates, the week,
  special days, rules) and the schedule (`schema/schedule.ts`: hours, entries, the play log) belong
  to a station. Their foreign keys include `station_id` next to `org_id`, so a clock cannot use
  another station's feed. An hour is keyed by its instant; its `revision` goes up with every change.
  A `play` is of a library item or of a feed's bulletin (`feed_id`), never both; what its box
  said of it is its `part` and `ending` (`PLAY_PARTS`, `PLAY_ENDINGS`: the contract's `AirPart`
  and `AirEnding`, which a test of the API holds them to), empty for a play an importer brought.
  A box's play also keeps the entry of the day log it was a clip of (`entry_id`: a schedule
  entry's id, or `<entry>:<part>` in a break; empty for the emergency list; no foreign key,
  since the plan may change and what aired stays). `play_station_box_idx` is the station's
  plays by time without what importers brought (`source = 'box'`), for whoever asks about the
  box's own log.
  A feed that has been on air is kept by its plays, like an item: it is put away, not deleted.
- Ads (`schema/ads.ts`): sectors, advertisers, spots (a library item made an advertiser's spot)
  and campaigns belong to the organisation; a campaign's rules and the placements (a spot in a
  break) belong to a station and name its break types. A break is named by its hour, its type and
  which break of that type in the hour (`ordinal`), never by a minute. A break type is planned by
  Tinbox or fed by one `ad_source` (`break_type.ad_source_id`); `ad_source_break` maps the
  source's own break names onto the station's breaks. `ad_placement.rule_id` has no foreign key on
  purpose: rules are rewritten, what aired stays.
- What a station's boxes play (`schema/playout.ts`): `station_playout` holds the station's
  loudness target, peak ceiling and the category its emergency list is drawn from (no row = the
  defaults); `day_log` holds the newest log of every station day with its `version`,
  `content_hash`, the files it needs and what was left out. One row per day: older versions are
  not kept, a box only ever wants the newest.
- What is wrong at a station (`schema/monitoring.ts`): `alert` (one open alert per station,
  code, subject and `aspect`: a partial unique index; the aspect is empty except where one
  subject has several alerts of one code, as a device has one per reading; `detail` is the
  facts its words are made from, never the words), `alert_notice` (one row per person and event, written with the alert and sent
  afterwards; `user_id` has no foreign key on purpose, what was sent stays on record),
  `alert_recipient` (who hears about a station; no rows = its defaults) and `station_watch`
  (when the station was last looked at, so "no alerts" is never mistaken for "nobody looked").
  `stream` is a public stream of a station and what the last look at it found (`check_outcome`,
  `bad_in_row`, `bad_since`, the level and the coding last heard). The listener writes those
  columns and nobody else; a new address clears them. `device` is a studio device of a station
  that its box reads over SNMP: a name, the id of its driver (a file in `drivers/`, so no
  foreign key), an IP address and port, the SNMP version, how often, and the community sealed
  (`community_sealed`, opened only to make the box's manifest). What was read from it is in
  `reading_now` under the device's id as `source`.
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
  none and never replace imported or hand-set ones; `cuesForFile(item, cues, "keep" | "measure")`
  is the rule for a file a person gives an item (`measure`: the file's own, whatever was set).
  `pathKey(path)`: one spelling for a Windows path.

## media

Audio files as the cloud keeps them, for whoever takes one in: the worker's ingest, a bulletin
that is fetched or sent in.

- `MediaStore` (`diskStore(root)`: `<root>/<org id>/<2 hex>/<sha256>`, a disk or a mounted
  bucket) hashes what it writes and refuses anything else; `localPath` says where a file lies,
  for a program that reads a path (a store that is not a folder has none). `Analyzer` is the Rust program
  (`commandAnalyzer`, one process per file); `findAnalyzerBinary()` finds it.
- `takeFile(deps, orgId, file, { refuse })` is the one way in: hash, analyse unless today's
  analysis is stored, judge (`faultsOf`), ask `refuse` (a reason there stores nothing and throws
  `FileRefused`), copy into the store, save `media_file`. The same bytes again only hash.
  The waveform is kept in a column of its own (`media_file.waveform`, `analysedColumns`), so
  a list of files never reads it; `storedAnalysis` puts the two together again.
  `pretendWaveform(seed, ms)` of `@tinbox/media/testing` is a song's sound for tests.
- `DirectUploads` (`bucketUploads`, `src/uploads.ts`): uploads that go to the Cloud Storage
  bucket directly, by the JSON API's resumable uploads. `open` starts one for an object (never
  over one that is there: `ifGenerationMatch=0`) and a page's origin (without it the bucket
  answers a browser without CORS) and gives the session's address, which is the sender's
  permission for a week; `file` finds the object whole through the mount, `remove` takes it
  away. An object's name is folders of letters, digits, `_` and `-`. The token is the
  service's own from the metadata server (`metadataToken`: kept until a minute before it runs
  out, one asking at a time). Nothing is signed with a key.
- `@tinbox/media/testing`: `scratchFolder()`, `audioFixture()`, `standInBucket(root)` (Cloud
  Storage's resumable uploads as far as Tinbox uses them, writing into a folder as the mount
  shows it), `fakeAnalyzer()` (the contract's
  golden measurement instead of decoding) and `contentAnalyzer()` (judges by how the file starts:
  `<html` cannot be read, `silence` has nothing to hear), for tests that send bytes in.

## bulletins

News, weather and other feeds whose audio arrives again and again. The root export is pure (the
same lint rule as the scheduler); everything that touches the network, a disk or the database is
under `./ingest`.

- A feed's `source` (`source.ts`) is `upload`, `http` (also how a shared Dropbox or Google Drive
  file is read: `directUrl()` turns the share link into the file's own address) or `ftp`. A
  password is never in the source: it is sealed on its own (`ingest/secret.ts`, AES-256-GCM, bound
  to the organisation and the feed).
- `freshness.ts`: a bulletin's age counts from when Tinbox had it (`receivedAt`), never from a
  date its source claims. `airingStatus()` says how one airing stands (`fresh`/`fallback` behind
  us; `ready`/`waiting`/`late` ahead) and what the slot plays; `feedAlerts()` what someone must be
  told (`late`, and `source_failing` after three failed looks in a row). `bulletinOffsets()` reads
  a clock for hours without a schedule: a bulletin counts from the last fixed or soft start before
  it, so a deadline is never too late.
- An edition (`feed_edition`) is one arrival, pointing at a `media_file`. `takeEdition()` refuses
  a file without audio or with nothing to hear (nothing is stored), compares a fetched file with
  the last fetched one and an upload with the newest of all: the same bytes are not news, and a
  source that still has yesterday's file never pushes aside what a person sent in since.
- Reading a source (`ingest/http.ts`, `ingest/ftp.ts`) is closed against requests into our own
  network: `pin()` resolves the name, every address must be public (`isPublicAddress`), and the
  connection goes to the address that was checked. Every redirect hop is checked again; a password
  goes only to the address it was given for, over https; a file is cut off at `MAX_EDITION_BYTES`
  and a whole look at 120 s. A new way of fetching must go through `pin()` too.
- `checkFeed()` is one look: fetch, take the edition, write the look down on the feed
  (`checked_at`, outcome, failures in a row, what the source said for next time). A refused
  file's hash is remembered so it is not measured at every look. `checkDueFeeds()` claims the due
  feeds of all organisations in one statement (`for update skip locked`), so several workers
  never read one source at once.
- `@tinbox/bulletins/testing`: `scriptedFetcher()` (answers from a script, no network),
  `ftpTestServer()`, `localPolicy()` (lets a test reach the servers it starts itself, under a
  made-up name), `TEST_SECRET_KEY`.
- Not here yet: telling people about an alert (monitoring), giving the box an edition (box
  contract), removing old editions and their audio.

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
- Fit: close to a fixed or soft start, or to the end of an hour that ends with a cut, a pick is
  also judged by its length (`fitCost`): one that reaches the start loses what goes past it, a
  shorter one costs what a later pick will lose (a song that starts for a minute). The rotation's
  own pick stays unless another of the first tenth of the rotation (the spread's share when that
  is wider, sixty at most) loses over ten seconds less; then the longest rested of those plays
  and its `Why` says `fitted`. What follows the pick directly and is no pick (a jingle, a break)
  keeps its time. Reserve picks, named and pinned items, and the end of an hour that runs over
  are left to the rotation.
- Entries that start at or after the next fixed element or the end of the hour are `reserve`
  (no offset): the box plays them only when the hour runs short. Reserve picks are not counted as
  plays and never take a song's turn.
- An hour ends with a `cut` (the next hour starts with an element fixed at its top) or `overrun`
  (what is on air carries into the next hour as `carryInMs`).
- A break or bulletin without length is empty: it keeps its entry, stands in reserve and takes
  nothing over, so a fixed break without spots does not cut a song. The same holds for an element
  whose item or categories hold nothing. `retime()` follows the same rule.
- What a person holds on to: `pins` puts an item in a place of the clock, `added` puts one
  between the places (`after` an element's index; -1 first, past the end last; several after one
  place keep their order). An added item follows what stands before it, counts as a play, keeps
  its time free before a fixed start like any named item, and comes out with `element: null` and
  its index in `added`. A warning names a place of the clock by the clock's own index whatever
  was added; an added item that is gone is left out without one. An hour without a clock holds
  only what was added to it.
- `retime()` lays out an hour whose entries are known, after a person changed one. `calendar.ts`
  turns a station's date into its hours (23 or 25 on the days the clocks change), and
  `hourStartAt(at, zone)` says which hour of the station's wall clock an instant lies in.
- `pools.ts`: `poolSizes(library, sets)` says of each set of categories a slot may name how many
  items it picks from, their usual length (the middle one) and their kind, by `poolKey(ids)`.
  It walks the same tree as the generator (`treeOf`), so a screen that shows a clock counts
  what the generator would pick from.
- Example tests in `generate.test.ts` use the builders in `testing.ts`; `generate.property.test.ts`
  checks the invariants with fast-check. A new rule needs both.

## ads

Pure functions only, like the scheduler (the same lint rule): no I/O, no clock, a seed for every
choice. `model.ts` has every type.

- `planDay(input)` places one day's campaign plays in its breaks; each day is planned on its own,
  so a change replans only the days it touches. A rule gives break types, hours of the week, plays
  per weekday, a spread (`even`, `random`, `every_hour`), weeks and a position in the break.
- Never given up: break type, the rule's hours, the break's limits (most spots, most seconds). A
  play without such a place is `unplaced` with a reason. Given up mildest first when a break is
  full, and recorded on the spot as `dropped`: position, spread (another hour), voice, sector,
  advertiser separation. A new wish needs a cost in `COST`, an example test and the property tests.
- A rule's plays are spread over every hour of the day that has a break for it, also the hours
  that have started, so planning at noon leaves the afternoon as it was and a campaign booked at
  noon gets the afternoon's share. Plays that name their hour go first, then those with the fewest
  breaks to choose from; of equal plays the campaign booked first (`bookingOrder`) is placed
  first, so a later booking never takes an equal earlier one's place.
- Kept spots (locked, placed by hand, or in an hour that has started) stay in their break and
  place and count for their rule: for the play nearest to them, or for the hour they were moved
  from (`standsFor`). A kept spot whose break left the clock is an orphan.
- `numberedBreaks()` numbers an hour's breaks within their type; `breakLengthMs()` is a break on
  air (nothing when it has no spots: no jingles around silence).
- `parseOnAirSpots(bytes)` reads Caliope OnAir Spots' daily `.asc` file (Windows-1252, fixed
  columns); `fillFromSource()` lays any planner's day onto the station's breaks through the
  station's mapping and reports what cannot play. A new format needs only a parser that returns
  `SourceBreak[]`.
- `proofOfPlay(planned, aired, slack)` pairs planned spots with plays of the same item. A plan
  knows a spot's hour, not its minute: a play in that hour counts first, and only a spot still
  without one takes a play up to `slack` outside it, so a spot that did not air never takes the
  next hour's play.

## playout

Pure functions only (the same lint rule as the scheduler): no I/O, no clock. `model.ts` has every
type; `testing.ts` has the builders the tests use.

- `buildDayLog(input)` makes one station day (its 23, 24 or 25 scheduled hours, the spots of its
  breaks, its feeds) into the contract's `DayLog` without a version, plus the files a box needs
  for it and the `problems`: what was planned and cannot play, each with its entry and reason.
- The box never mends a log, so nothing doubtful goes in. An item that is put away (`archived`,
  asked first: it plays nowhere, also where it was planned or booked before), without a file,
  with a file that is unreadable or silent, without a length, or that is gone, is left out and
  named. When
  the entry left out had a fixed or soft start, the next entry that is not in reserve takes it
  over (the first one wins; it is dropped at the end of the hour).
- A day's first scheduled hour, and any hour after one that is not scheduled, has nothing before
  it to follow: its first entry that is not in reserve is fixed at the top of the hour (a soft
  start becomes fixed at its own time). An hour after a scheduled hour goes on from it.
- A break is opened up: the break type's opening tune, every spot that can play, its closing
  tune (`<entry>:open`, `<entry>:<placement>`, `<entry>:close`). The first clip takes the
  break's start. No spot that can play means no break and no tunes.
- A bulletin slot carries `freshFrom` (from `@tinbox/bulletins`, counted from the airing the
  schedule planned), what plays without a good edition (`skip`, `stale`, or a clip: an item
  fallback without a usable file becomes `skip` and a problem) and the feed's intro and outro.
- `clipOf(item, target)` is the one place a library item becomes a `Clip`: cue points clamped to
  the file's length, gain from the measured loudness towards the station's target (0 dB when not
  measured, never past -60 or +30), `flipRight` from the `flipped_channel` fault.
- `emergencyList()` and `newestEditions()` make the box's other two files; `emergencySeed()`
  names the week, so the list changes every Monday and not in between. A bulletin's segue is its
  cue out: nothing starts over speech.
- `onAirView(input)` (`on-air.ts`) is what a station plays now, for the On air screen: the
  hour's plan set against what the box on air said (a clip when it went on air, and again when
  it had left it). The box is believed and nothing is guessed: on air is the newest start
  without an end of that clip or a later one; an entry is `played`, `on_air` or `failed` by its
  clips (`<entry>` or `<entry>:<part>`), `skipped` once a later entry was heard of, `queued`
  otherwise; what aired without being planned is a row where it aired. Queued entries get an
  expected time by the engine's own rules (follow, fixed, soft, reserve), with the day log's
  rules for an entry that is left out and for an hour after a hole. A fixed start that went by
  while the box played something else (it has no log and plays the emergency list) cuts nothing
  any more. Its rules are listed at the top of the file; example tests in `on-air.test.ts`, invariants in
  `on-air.property.test.ts`.
- `airQuality(input)` (`quality.ts`) is how a station sounded over a number of days, for the
  on-air quality report: the box's plays (each with the entry it was a clip of) set against
  the scheduled hours. It finds the gaps (five seconds or more between the furthest end the
  log reached and the next start, `QUALITY_GAP_MS`; one gap however many days it crosses,
  counted on the day it began, each day with its share of the time), the stretches of the
  emergency list, bulletins that aired stale, a fallback clip in a bulletin's place and
  planned bulletins that are missing, timed starts that came late (`LATE_FIXED_MS`, ten
  seconds; `LATE_SOFT_MS`, five minutes) or not at all, and clips whose file broke on air.
  Nothing is held against a station where its log does not reach, and the plan is judged only
  for hours the log reaches over from start to end. Its rules are listed at the top of the
  file; example tests in `quality.test.ts`, invariants in `quality.property.test.ts`.
- `stableJson()` writes a value the same way every time (keys in order). A log's version goes up
  only when the hash of that text changes, so never put a time of making or anything random in
  a log.
- Example tests per rule in `day-log.test.ts`; `day-log.property.test.ts` checks with fast-check
  that every log is valid for the contract and names only files the day lists, that entries keep
  the schedule's order, that an hour with nothing before it never starts by following, and that
  the same input gives the same log. A new rule needs both.

## monitoring

The files in `src/` are pure functions only (the same lint rule as the scheduler): no I/O, no
clock. They know nothing of sockets, mail or the database: `apps/api` reads, writes and sends.
Listening to a public stream is the one thing with I/O, in `src/probe/` (below).

- A check gives a `Finding` about a subject (a box, a feed, a stream, a device) and a
  code: `ok`, `unknown`, or a severity (`warning`, `error`: the contract's and Grid's words)
  with the facts (`AlertDetail`, a Zod union on `code`). A new kind of trouble is a new member
  of that union, its check in `checks.ts` and its words in `words.ts`; nothing else changes.
- `reconcile()` turns the findings of one look into changes to the stored alerts. One open
  alert per code, subject and `aspect` (which of the subject's readings; empty for most codes). A worse finding raises its severity; a milder one never lowers
  it. `unknown` changes nothing: not knowing is neither trouble nor the end of it. A subject
  that is no longer looked for (a revoked box, an archived feed) ends its alert as `gone`, and
  nobody is told. `ok` ends it as `recovered`, after the code's settle time without a gap
  (`settleFor`), so a line that comes and goes is one alert.
- `checks.ts`: `boxFinding` (not heard from for two minutes; the box on air is an error, a
  standby a warning), `feedFindings` (`bulletin_late`, which stays open through the hours until
  a good bulletin is in, and `source_failing`), and `cloudIsDeaf`: with three boxes or more in
  all and not one heard from, the trouble is taken for the cloud's own and no box is called silent.
- Silence from a box says the cloud cannot see it, not that the station is off the air: the
  box plays on from its own disk. The words say so.
- `describe()` makes an alert's words from its code and facts, in the station's time zone, each
  time they are shown: nothing rendered is stored. An alert whose code or facts this version
  does not know still gets general words. Names pass through `oneLine()`: a name becomes part
  of a mail's subject, and must not be able to add a line to it.
- `stream.ts`: what a look at a public stream means. `lookOf()` judges the analyser's
  measurement of a few captured seconds (every channel under -50 dBFS for a second or more is
  silence; a capture with no decoder for it, AAC until its licence is taken, is "up, silence not
  known"). `streamFinding()` makes it a finding: two bad looks in a row before anyone is told,
  nothing said either way about a stream nobody listened to lately. Down and silent are one
  alert, `stream_off`, whose facts change: an encoder restarting while the stream was silent
  is not a second mail.
- `health.ts`: what a box's own numbers mean (`healthFindings`, one finding per code in
  `HEALTH_CODES` for every watched box). `DEFAULT_HEALTH_LIMITS`: disk under 10% free is a
  warning and under 4 GiB an error (`box_disk_low`), but a box that tells how many whole days
  its disk has room for (`audio_days_fit`) fills its disk on purpose and is judged by those: one
  day is a warning, none an error, and under 1 GiB free an error; memory under 10% and 4% (`box_memory_low`);
  85 and 95 degrees (`box_hot`); a clock 5 seconds and a minute off (`box_clock_off`); up for
  less than a quarter of an hour is `box_restarted`, a warning that is told once and ends by
  itself. Numbers older than a quarter of an hour, or from the future, are `unknown`: a box
  that stopped telling is `box_silent`'s to say, and its last numbers are not believed. A
  standby box is never more than a warning. The limits are the cloud's on purpose: changing one
  needs no box update. `box_sound_card_gone` is the one judged against what was: a box that
  counts no sound card on USB (`usb_sound_cards` of 0) after it told of one or more
  (`BoxHealth.soundCardSeenAt`, the `box` row's `sound_card_seen_at`) is an error, because a
  box plays out of nothing else and nobody hears it. A box that never told of a card has lost
  none, so a machine set up without one beside the system it will replace is no alert, and a
  box that does not say (older software) is `unknown`.
- `devices.ts`: studio devices. `Driver` is the schema of a file in `drivers/` (`parseDriver`
  answers with the driver or with what is wrong, a line a problem; an object id with a number
  past 32 bits is refused, because no box could ask for it); `planOf()` makes what the
  box is sent, the numbers without their meaning; `judge()` says what a value means (limits
  with `above`/`below`, the error first; a state by its value, and `unknown` for a value the
  driver has no meaning for). `deviceFindings()` gives, per watched device, one `device_silent`
  finding (the box says it does not answer: a warning, whatever the device is, because the box
  not seeing it is not the device being off) and one `device_reading` finding per reading the
  driver judges, each under the metric as its `aspect`: two readings out of bounds are two
  alerts. While a device does not answer, and when the box has not told about it for a
  quarter of an hour, its values are `unknown`: alerts neither open nor end. Settle time five
  minutes (`DEFAULT_DEVICE_LIMITS`).
- `whoToTell()` and `recipientsOf()` decide who hears; `noticeText()` writes the mail.
- Example tests per rule next to each file; `reconcile.property.test.ts` checks with fast-check
  against a small model of the store that there is never more than one open alert per subject
  and code, that severity never goes down, and that the same look twice changes nothing more.

### monitoring/probe: listening to a public stream (`@tinbox/monitoring/probe`)

- `createListener()` connects the way a player does and takes 64 KiB of sound or five seconds,
  whichever comes first. It speaks to the socket itself (`listen.ts`): a SHOUTcast server
  answers `ICY 200 OK`, which no HTTP library takes for an answer. It follows an address that
  sends on and an `.m3u` or `.pls` that names the stream; HLS is not listened to yet.
- A stream's address is typed by a customer and listened to from inside Tinbox's network, so
  every hop goes through `pin()` of `@tinbox/bulletins/ingest`: all addresses of the name must
  be public, and the connection is made to the address that was checked. Certificates are
  checked against the name. Never loosen either; tests pass their own policy and authority.
- `lookAtStream()` writes the capture to a folder of its own, has the analyser measure it and
  removes the folder. A stream that cannot be listened to is `down` with a `StreamDownReason`;
  anything else that fails (no analyser, no disk) is thrown, since it says nothing of the stream.
- `checkDueStreams()` claims the streams whose turn has come (`for update skip locked`, the next
  turn set in the same statement) and writes down what was heard. It makes no alert: the watch
  reads the row. Every limit is a number in `DEFAULT_LISTEN_LIMITS`: bytes, hops, the head's
  size, the time of a whole look.
- Tests: `listen.test.ts` against a stream server inside the test (`streamTestServer`, `plays`,
  `says` of `@tinbox/monitoring/testing`): ICY, chunks, redirects into the private network,
  playlists, every way a server can make no sense. `listen-tls.test.ts` makes its certificate
  with `openssl` when it runs, so no key lives in the repository. `scriptedListener` is the
  listener for everyone else's tests.
