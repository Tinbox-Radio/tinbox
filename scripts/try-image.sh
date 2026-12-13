#!/usr/bin/env bash
# Tries a built image the way a release uses it, against a Postgres 18 of this machine: what a
# release does to the database (twice: it must be safe to repeat), the API with the web app, one
# round of each loop, the loops together, and the analyser. Nothing here is a cloud's: it is the
# image alone, so that what breaks in the image breaks before anything is deployed.
#
#   docker build -t tinbox . && scripts/try-image.sh tinbox
#
# TINBOX_TEST_DATABASE_URL names a superuser connection, as for the tests (default: the compose
# file's database). The containers use the machine's own network, so that address is theirs too.
# The superuser only sets the scene: the release itself runs as an owner like the one a managed
# Postgres hands out (Cloud SQL: no superuser, may make roles, a member of the group that owns the
# database), so that a migration which needs more than that fails here and not in a deployment.
set -euo pipefail

image=${1:?"usage: scripts/try-image.sh <image>"}
admin_url=${TINBOX_TEST_DATABASE_URL:-postgres://postgres:postgres@127.0.0.1:5432/postgres}
port=${TINBOX_TRY_PORT:-18080}
here=$(cd "$(dirname "$0")/.." && pwd)

# Names of this run alone: two runs side by side never meet.
run=$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')
database="tinbox_image_${run}"
role="tinbox_image_login_${run}"
owner="tinbox_image_owner_${run}"
admins="tinbox_image_admins_${run}"
api="tinbox-try-api-${run}"
loops="tinbox-try-loops-${run}"
password=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
owner_password=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')

with_database() { printf '%s' "$1" | sed -E "s#/[^/?]*(\?.*)?\$#/${database}\1#"; }
as_role() { printf '%s' "$1" | sed -E "s#://[^@]*@#://$2:$3@#"; }
owner_url=$(as_role "$(with_database "$admin_url")" "$owner" "$owner_password")
login_url=$(as_role "$owner_url" "$role" "$password")

psql_admin() { docker run --rm --network host postgres:18 psql "$admin_url" -v ON_ERROR_STOP=1 -qtA "$@"; }
say() { printf '\n== %s\n' "$1"; }
fail() {
  printf 'FAILED: %s\n' "$1" >&2
  exit 1
}

cleanup() {
  docker rm -f "$api" "$loops" >/dev/null 2>&1 || true
  psql_admin -c "drop database if exists ${database} with (force)" -c "drop role if exists ${role}" \
    -c "drop role if exists ${owner}" -c "drop role if exists ${admins}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

settings=(
  --network host
  -e "DATABASE_URL=${login_url}"
  -e "AUTH_SECRET=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  -e "PUBLIC_URL=http://127.0.0.1:${port}"
  -e "PORT=${port}"
  -e "TINBOX_MEDIA_ROOT=/media"
  -e "TINBOX_SECRET_KEY=$(head -c 32 /dev/urandom | base64)"
  --tmpfs "/media:uid=1000,gid=1000"
)

say "The image runs as somebody who is not root"
[ "$(docker run --rm "$image" id -u)" != "0" ] || fail "the image runs as root"

say "A release: migrations and the login role, and once more to see that it can be repeated"
psql_admin -c "create role ${admins} nologin createrole createdb" \
  -c "create role ${owner} login createrole createdb password '${owner_password}' in role ${admins}" \
  -c "create database ${database} owner ${admins}"
# Tinbox's two roles belong to the whole server. Where a superuser's run made them before (a
# machine the tests ran on), this owner gets the say over them that it has where it makes them
# itself (a new server, as in CI and in a deployment).
for shared in tinbox_app tinbox_system; do
  if [ "$(psql_admin -c "select count(*) from pg_roles where rolname = '${shared}'")" = "1" ]; then
    psql_admin -c "grant ${shared} to ${owner} with admin true, inherit false, set false"
  fi
done
for _ in first second; do
  docker run --rm --network host -e "DATABASE_OWNER_URL=${owner_url}" -e "DATABASE_URL=${login_url}" "$image" \
    bun packages/db/scripts/release.ts
done

say "The API starts, and says which commit it is"
docker run -d --name "$api" "${settings[@]}" "$image" >/dev/null
health=""
for _ in $(seq 1 60); do
  health=$(curl -fsS "http://127.0.0.1:${port}/health" 2>/dev/null || true)
  [ -n "$health" ] && break
  docker inspect -f '{{.State.Running}}' "$api" 2>/dev/null | grep -q true || break
  sleep 0.5
done
if [ -z "$health" ]; then
  docker logs "$api" >&2 || true
  fail "the API did not answer at /health"
fi
echo "$health"
revision=$(docker run --rm "$image" printenv TINBOX_REVISION)
case "$health" in *"\"revision\":\"${revision}\""*) ;; *) fail "/health does not name the image's commit (${revision})" ;; esac

say "It hands out the web app: the page, the script the page names, and what a page may load"
page=$(curl -fsS -D /tmp/tinbox-try-head-"$run" "http://127.0.0.1:${port}/o/somewhere/s/some-station/schedule")
printf '%s' "$page" | grep -q '<div id="root">' || fail "a screen's address did not answer with the app's page"
grep -qi "^content-security-policy: .*script-src 'self'" /tmp/tinbox-try-head-"$run" || fail "the page carries no policy"
rm -f /tmp/tinbox-try-head-"$run"
script=$(printf '%s' "$page" | grep -o '/assets/[A-Za-z0-9_.-]*\.js' | head -1)
[ -n "$script" ] || fail "the page names no script"
curl -fsS -o /dev/null -D - "http://127.0.0.1:${port}${script}" | grep -qi "^cache-control: public, max-age=31536000, immutable" ||
  fail "the script is not handed out as a file a browser may keep"
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/assets/nothing.js")" = "404" ] || fail "a missing file is not a 404"

say "Its own paths answer as the API: nobody is signed in, and a box without a token is refused"
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/api/me")" = "401" ] || fail "/api/me is not a 401"
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/box/v1/manifest")" = "401" ] || fail "/box/v1/manifest is not a 401"

say "It stops when asked"
docker stop -t 10 "$api" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$api")" = "0" ] || fail "the API did not end well when asked to stop"

say "One round of each loop"
docker run --rm "${settings[@]}" "$image" bun apps/api/scripts/watch.ts --once
docker run --rm "${settings[@]}" "$image" bun apps/worker/scripts/check-feeds.ts --once
docker run --rm "${settings[@]}" "$image" bun apps/worker/scripts/check-streams.ts --once
docker run --rm "${settings[@]}" "$image" bun apps/worker/scripts/analyse-again.ts --once

say "The four loops together, and stopped as one"
docker run -d --name "$loops" "${settings[@]}" "$image" bun apps/worker/scripts/loops.ts >/dev/null
sleep 5
docker inspect -f '{{.State.Running}}' "$loops" | grep -q true || {
  docker logs "$loops" >&2 || true
  fail "the loops did not stay up"
}
docker stop -t 10 "$loops" >/dev/null
docker logs "$loops"
[ "$(docker inspect -f '{{.State.ExitCode}}' "$loops")" = "0" ] || fail "the loops did not end well when asked to stop"

say "The analyser measures a file"
docker run --rm -v "${here}/box/crates/audio/tests/fixtures:/fixtures:ro" "$image" tinbox-analyze /fixtures/tone.mp3 |
  grep -q '"sha256"' || fail "the analyser did not measure the fixture"

say "The image does what a release needs of it."
