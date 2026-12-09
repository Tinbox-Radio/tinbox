# importers/caliope

Reads a Caliope OnAir database (schema 1.2.5, as Radio Beach runs it) and brings it into Tinbox:
the library into one organisation and, with `--station`, the programming into one of its stations.
It also reads an export of OnAir Spots, Caliope's ad planner (below). It is the template for
importers from other systems.

```
CALIOPE_URL=postgres://... DATABASE_URL=postgres://... \
  bun importers/caliope/scripts/import.ts --org org_... [--station stn_...] [--dry-run] \
    [--history-days 90] [--break "3=Top of hour"]
```

- `src/source.ts` reads Caliope, on a connection that refuses writes. `src/model.ts` is what it
  reads, as plain data; every row is validated.
- `src/map.ts` (library) and `src/map-programming.ts` (clocks, templates, week) are the pure
  mapping. Each rule has a test with rows shaped like the real ones.
- `src/load.ts` (library) and `src/load-programming.ts` (a station's programming and plays) write
  into Tinbox, each in one transaction, and report what they did. Running them again changes only
  what changed in Caliope; `import_link` remembers what came from where (`src/links.ts`).

## What comes over

- Library: items with artists, categories, attributes (Caliope's grids), day parts and cue points.
- Clocks: a line with an item or a category becomes an element. A "Fixed break" is not an element:
  it makes the next one start at its minute. A news track becomes a bulletin of a feed; the jingles
  that Caliope drops together with a missing news file become the feed's intro and outro. "Start
  edition player" becomes an ad break, with one break type per block unless `--break` names them.
  A slot on a category that has sub-categories draws from the sub-categories only, as Caliope does.
- Day templates (the clock of each hour) and the week.
- Rules, once, for a station that has none: strict rotation and no day parts, as Caliope plays;
  Tinbox's own separations (the unit of Caliope's is not known).
- Plays: every play of the last `--history-days` days and, before that, each item's last play, so
  the rotation carries on where Caliope left off. Of spots and promos every play comes over,
  however old: an advertiser's proof of play. Caliope logs in the station's wall-clock time.

One Caliope database programmes one station. Commands Tinbox has nothing for yet (voice tracks,
RDS, relays) are left out and listed in the report.

What it leaves alone: an item's audio, cue points a person or Tinbox's analysis set, and rules the
station has set itself.

## OnAir Spots: clients and campaigns

OnAir Spots is Caliope's ad planner, with a database of its own (SQL Server). The import reads an
export of it: a folder with one CSV per table, as PowerShell's `Export-Csv` writes them (the
folder itself or its `tables/`). It needs the library first, and the station's break types.

```
DATABASE_URL=postgres://... bun apps/api/scripts/import-onair-spots.ts \
  --org org_... --station stn_... --export <folder> [--dry-run] [--break "14=Mid-hour"]
```

- `src/spots-source.ts` reads the files (`spots-model.ts` is what it reads). Dates are in the PC's
  own format; the order of day and month is found from the data, and a file that does not say is
  refused. An error names the file, the line and the column.
- `src/spots-map.ts` is the pure mapping; the checks on Radio Beach's export are written next to
  each rule. `src/spots-load.ts` writes into Tinbox (`importSpots`), linked under the source
  `onair-spots`.

What comes over:

- Branches as sectors, accounts as advertisers (name, Spots' number as the reference, sector).
- Commercials as the advertiser's spots, found in the library by their code (`CP00000123`, the
  name of the file). A commercial the library does not have is reported; its campaign comes in
  without it.
- Campaigns with their rules. A rule's ad blocks become break types: through the break types the
  Caliope import made for those blocks, or by name with `--break`. "Specific hours" plays in each
  named hour; "Equal spread" spreads the day's plays evenly over the rule's hours. A commercial
  that replaced another takes over on its day. Cancelled campaigns come in cancelled, so does one
  that was never approved.
- A break type takes the limits of the widest ad block it stands for (spots and seconds), and,
  when it has no jingles of its own, the tunes Spots plays before and after every block (its
  `edition`), found in the library by the name of their file.

Then the days that changed are planned, in the same transaction; the script lives in `apps/api`
because planning does. Until the station has switched, Spots is the master of what it holds: a
campaign that left Spots is cancelled, a client that left is archived. Campaigns made in Tinbox
are left alone. Not read: weeks of the month and named weeks, the third and fourth place in a
block (both noted in the report), prices and contracts.
