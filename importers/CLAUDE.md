# importers/

One package per system a station can move from. `caliope/` is the first and the template.

- Three layers, each tested alone: `source.ts` reads the old system (on a read-only connection,
  every row validated with Zod), `map.ts` is pure mapping with no I/O, `load.ts` writes into Tinbox.
- An import runs in one `db.withOrg()` transaction: all of it or none. `--dry-run` does everything
  and rolls back.
- Running it again must change nothing. Find what was imported before through `import_link`
  (`source`, `kind`, the old system's id), never by guessing; take over a row the station already
  made under the same name instead of doubling it.
- Until the station has switched, the old system is the master for the fields the import fills.
  Leave alone what Tinbox itself decided: an item's audio, cue points set by a person or by analysis.
- Odd data is noted in the report with a count and a few examples, not thrown: one bad row must
  not stop a library of 26,000.
- A mapping rule that rests on a guess about the old system is checked against its real data
  first, and the check is written next to the rule (see `cuesOf` in `caliope/src/map.ts`).
- Tests never need the real database: `caliope/src/fixture.ts` builds a small one in a schema of
  the test database. Queries on one connection run one at a time (`inOrder` from `@tinbox/db`).
