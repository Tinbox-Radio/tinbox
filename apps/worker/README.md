# apps/worker

Work that is not a request. Today that is the audio ingest; generated days, imports and reports
follow as pg-boss jobs on Cloud Run.

## Bringing a library's audio in

After the Caliope import, every item knows the path its file had on the old system. The ingest
finds those files, stores them under their SHA-256, analyses them and links them:

    cargo build --release -p tinbox-analyze
    DATABASE_URL=postgres://... bun apps/worker/scripts/ingest-folder.ts \
      --org org_... --root /path/to/the/old/library --store /path/to/tinbox/media

It prints what it stored, what it linked, which items name a file it did not find, and how many
files have each fault. Stop it whenever you like and run it again: what is done is only hashed.
