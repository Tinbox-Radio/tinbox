# The cloud's one image: the API (which also hands out the web app), the loops that are not
# requests, and what a release does to the database. What a container does is its command:
#
#   bun apps/api/src/server.ts           the API and the web app (the default)
#   bun apps/worker/scripts/loops.ts     the watch, the feed reader, the stream listener, analyses again
#   bun packages/db/scripts/release.ts   pending migrations and the services' login role
#
# Built from the repository's root: docker build -t tinbox .
# The box's programs are not in it: they are built into the box's own image.

ARG BUN_VERSION=1.4.4
ARG RUST_VERSION=1.97.0

# --- The analyser. Built on an older Debian than it runs on, so its C library is never too new.
FROM rust:${RUST_VERSION}-slim-bookworm AS analyser
WORKDIR /src
# rust-toolchain.toml stays out: this image is that toolchain, and naming it would have
# rustup fetch the lint tools nobody runs here.
COPY Cargo.toml Cargo.lock ./
COPY box ./box
# The contract crate is generated from this schema when it is built.
COPY packages/contract/schema ./packages/contract/schema
RUN cargo build --release --locked -p tinbox-analyze

# --- Only the files that say what to install, so that a change to the code installs nothing anew.
FROM oven/bun:${BUN_VERSION}-slim AS manifests
WORKDIR /src
COPY . .
RUN find . -type f ! -name package.json ! -name bun.lock ! -name bunfig.toml -delete \
  && find . -type d -empty -delete

# --- The web app, built with everything installed.
FROM oven/bun:${BUN_VERSION}-slim AS web
WORKDIR /app
COPY --from=manifests /src ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run --filter @tinbox/web build

# --- What runs: the code as it is (Bun runs TypeScript), with only what it needs to run.
FROM oven/bun:${BUN_VERSION}-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=manifests /src ./
RUN bun install --frozen-lockfile --production
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
COPY packages ./packages
COPY importers ./importers
COPY drivers ./drivers
COPY --from=web /app/apps/web/dist ./apps/web/dist
COPY --from=analyser /src/target/release/tinbox-analyze /usr/local/bin/tinbox-analyze

# Which commit this is; the API says it at /health, so a release can see that it is the one answering.
ARG TINBOX_REVISION=unknown
ENV TINBOX_REVISION=${TINBOX_REVISION} \
  TINBOX_ANALYZE_BIN=/usr/local/bin/tinbox-analyze \
  TINBOX_WEB_DIST=/app/apps/web/dist \
  PORT=8080
LABEL org.opencontainers.image.title="tinbox" \
  org.opencontainers.image.revision="${TINBOX_REVISION}"

# Never root: nothing here needs it, and a mounted bucket is given to this user.
USER bun
EXPOSE 8080
CMD ["bun", "apps/api/src/server.ts"]
