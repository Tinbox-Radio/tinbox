# importers/caliope

Reads a Caliope OnAir database (schema 1.2.5, as Radio Beach runs it) and brings it into one Tinbox
organisation. It is the template for importers from other systems.

```
CALIOPE_URL=postgres://... DATABASE_URL=postgres://... \
  bun importers/caliope/scripts/import.ts --org org_... [--dry-run]
```

- `src/source.ts` reads Caliope, on a connection that refuses writes. `src/model.ts` is what it
  reads, as plain data; every row is validated.
- `src/map.ts` is the pure mapping: Caliope's types to kinds, its cue values to positions from the
  start of the file, its folders to source paths. Each rule has a test with rows from the real library.
- `src/load.ts` writes into Tinbox in one transaction and reports what it did. Running it again
  changes only what changed in Caliope; `import_link` remembers what came from where.

Imported so far: items with artists, categories, attributes (Caliope's grids), day parts and cue
points. Next: clocks and templates, play history, and the OnAir Spots logs.

What it leaves alone: an item's audio, and cue points a person or Tinbox's analysis set.
