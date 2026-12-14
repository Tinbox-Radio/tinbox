# importers/

One package per system a station can move from. `caliope/` is the first and the template.

- Three layers, each tested alone: `source.ts` reads the old system (on a read-only connection,
  every row validated with Zod), `map*.ts` is pure mapping with no I/O, `load*.ts` writes into
  Tinbox. The library goes into the organisation (`load.ts`); clocks, templates, the week and
  plays go into one station (`load-programming.ts`) and need the library first.
- An import runs in one `db.withOrg()` transaction: all of it or none. `--dry-run` does everything
  and rolls back.
- Running it again must change nothing. Find what was imported before through `import_link`
  (`source`, `kind`, the old system's id), never by guessing; take over a row the station already
  made under the same name instead of doubling it.
- Until the station has switched, the old system is the master for the fields the import fills.
  Leave alone what Tinbox itself decided: an item's audio, cue points set by a person or by
  analysis, a station's own rules. What the old system no longer has is archived, not deleted.
- Times in an old system are often wall-clock times: convert them with the station's time zone at
  the source (`readCaliopePlays`).
- One recording is one item. Caliope puts an item in one category, so a station that wanted a
  song in two made a second item on the same file. `keepersOf` (`caliope/src/map.ts`) groups songs
  by file and by the audio Tinbox stores; the import makes each group one item in the categories
  of its copies, links every Caliope id to it, and joins items an earlier run made apart
  (`joinItems` in `load.ts`: whatever named the one that goes names the one that stays). Spots
  stay apart: each belongs to its campaign.
- Odd data is noted in the report with a count and a few examples, not thrown: one bad row must
  not stop a library of 26,000.
- A mapping rule that rests on a guess about the old system is checked against its real data
  first, and the check is written next to the rule (see `cuesOf` in `caliope/src/map.ts`).
- Tests never need the real database: `caliope/src/fixture.ts` builds a small one in a schema of
  the test database. Queries on one connection run one at a time (`inOrder` from `@tinbox/db`;
  `readInChunks` in `links.ts` for reads by a long list of keys).
- OnAir Spots (Caliope's ad planner) follows the same three layers on an export folder of CSV
  files: `spots-source.ts`, `spots-map.ts`, `spots-load.ts` (`importSpots`), links under the source
  `onair-spots`. An importer never depends on `apps/api`: what must happen after it (planning the
  days whose ads changed, laying stored hours out again when break types got jingles) is passed
  in as a callback (`SpotsOptions.replan`), and `apps/api/src/services/import-spots.ts` wires it
  to `replanAds`.
- The play log comes over for the rotation (a window of days plus each item's last play) and,
  for spots and promos, in full: `readCaliopePlays(..., { everyPlayOf })`. Proof of play is asked
  for years later.
- Fixtures hold invented names only. A customer's export (clients, campaigns) never goes into the
  repository; `spots-fixture.ts` has rows shaped like the real ones, and `spotsFixture(days)` moves
  its two live campaigns for tests that plan against today's date.
