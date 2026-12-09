# apps/worker

Work that is not a request. Today that is the audio ingest and reading the sources of news and
weather feeds; generated days, imports and reports follow as pg-boss jobs on Cloud Run.

## Bringing a library's audio in

After the Caliope import, every item knows the path its file had on the old system. The ingest
finds those files, stores them under their SHA-256, analyses them and links them:

    cargo build --release -p tinbox-analyze
    DATABASE_URL=postgres://... bun apps/worker/scripts/ingest-folder.ts \
      --org org_... --root /path/to/the/old/library --store /path/to/tinbox/media

It prints what it stored, what it linked, which items name a file it did not find, and how many
files have each fault. Stop it whenever you like and run it again: what is done is only hashed.

## Keeping bulletins coming

A feed whose bulletin Tinbox reads itself (a web address, a shared Dropbox or Google Drive file,
an FTP server) is looked at in its own rhythm. One process does that for every station:

    DATABASE_URL=postgres://... TINBOX_MEDIA_ROOT=/path/to/tinbox/media TINBOX_SECRET_KEY=... \
      bun apps/worker/scripts/check-feeds.ts

It prints a line for every round that looked at something, and stops on SIGTERM or Ctrl-C after
the look in hand. Several may run side by side: a due feed is taken by one of them. `--once`
makes one round and stops; `--rest 30` is the number of seconds between rounds.
`TINBOX_SECRET_KEY` and `TINBOX_MEDIA_ROOT` are the API's own: the key opens the passwords the
API sealed, and what the worker stores is what the API lists.
