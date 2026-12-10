#!/usr/bin/env bash
# Builds the box's system (mkosi.conf: Debian 13, the sound server, mkosi.extra/) with the two
# programs in it, starts it as a container and lets it run the start-up test on itself
# (test/startup-test): the services come up by themselves, the engine plays into the sound
# server, and what ends or hangs is started again. Nothing of it is a box's disk yet: it is
# the system alone, so that what breaks in it breaks here and not at a mast.
#
#   cargo build --release --locked -p tinbox-agent -p tinbox-engine && box/image/try.sh
#
# Needs mkosi (26 or newer) and systemd-nspawn (Debian, Ubuntu: the package systemd-container),
# and root for both: it asks sudo when it is not root. What it builds and starts is in a folder
# of its own that is removed when it ends. Whatever follows the script's name goes to mkosi as
# it is, for a machine that cannot reach Debian's archive or keeps a copy of it:
#
#   box/image/try.sh --mirror=http://deb.debian.example/debian
#
# TINBOX_PROGRAMS names the folder with tinbox-engine and tinbox-agent (default: target/release).
set -euo pipefail
# What is laid into the system is root's to write and everybody's to read, whoever builds it.
umask 022

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
programs=${TINBOX_PROGRAMS:-$repo/target/release}
# How long the started system may take before it is ended from outside: the test's own limit
# is five minutes (tinbox-startup-test.service), a start takes seconds.
at_most=${TINBOX_TRY_SECONDS:-480}

say() { printf '\n== %s\n' "$1"; }
fail() {
  printf 'FAILED: %s\n' "$1" >&2
  exit 1
}
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
tool() { command -v "$1" || fail "$1 is not on this machine ($2)"; }

mkosi=$(tool mkosi "https://github.com/systemd/mkosi")
nspawn=$(tool systemd-nspawn "the package systemd-container")
for program in tinbox-engine tinbox-agent; do
  [ -x "$programs/$program" ] ||
    fail "$programs/$program is not built: cargo build --release --locked -p tinbox-agent -p tinbox-engine"
done

work=$(mktemp -d "${TMPDIR:-/tmp}/tinbox-box.XXXXXXXX")
cleanup() {
  # The built system belongs to root, like a box's.
  case $work in
  */tinbox-box.????????) as_root rm -rf --one-file-system "$work" ;;
  esac
}
trap cleanup EXIT

say "What only a system that is tried is given: the two programs as built here, and the test"
extra="$work/extra"
install -D -m 0755 "$programs/tinbox-engine" "$extra/usr/lib/tinbox/tinbox-engine"
install -D -m 0755 "$programs/tinbox-agent" "$extra/usr/lib/tinbox/tinbox-agent"
install -D -m 0755 "$here/test/startup-test" "$extra/usr/lib/tinbox-test/startup-test"
install -D -m 0644 "$repo/box/crates/audio/tests/fixtures/tone.flac" "$extra/usr/lib/tinbox-test/tone.flac"
install -D -m 0644 "$here/test/tinbox-startup-test.service" \
  "$extra/usr/lib/systemd/system/tinbox-startup-test.service"
(cd "$extra" && find . -type f | sort)

say "The system (mkosi.conf, mkosi.extra/)"
"$mkosi" --version
as_root "$mkosi" --directory "$here" --output-directory "$work/out" --extra-tree "$extra" "$@" build
root="$work/out/tinbox-box"
[ -d "$root/usr/lib/systemd" ] || fail "mkosi left no system at $root"
printf '%s as files\n' "$(as_root du --summarize --human-readable "$root" | cut -f1)"

say "Started, with the start-up test as its goal"
"$nspawn" --version | head -n 1
# No network but its own, nothing of this machine's settings, and its log stays its own. The
# exit status is the test's (the unit ends the system with it).
status=0
as_root timeout --kill-after=30 "$at_most" "$nspawn" --quiet --boot --directory "$root" \
  --machine "tinbox-try-$$" --register=no --settings=no --private-network \
  --resolv-conf=off --timezone=off --link-journal=no \
  systemd.unit=tinbox-startup-test.service 2>&1 | tee "$work/said" || status=${PIPESTATUS[0]}

[ "$status" = 0 ] || fail "the started system ended with $status"
grep -q 'all of it held' "$work/said" || fail "the start-up test did not get to its end"
say "The box's system starts, plays and mends itself"
