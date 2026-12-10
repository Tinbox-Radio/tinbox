#!/usr/bin/env bash
# Builds the disk a box starts from (mkosi.conf: Debian 13 with a kernel, GRUB, the sound
# server, mkosi.extra/) with the player's two programs in it. The file it leaves is what
# is written to a box's own disk.
#
#   cargo build --release --locked -p tinbox-agent -p tinbox-engine
#   box/image/build.sh [--output <file>] [--cloud <https://...>] [--version <text>]
#                      [--trial] [-- <words for mkosi>]
#
#   --output   where the disk is left. Default: box/image/out/tinbox-box-<version>.raw
#   --cloud    where the station's Tinbox is. A box from such a disk asks at its screen for
#              the code the web app shows and for nothing else. Without it the screen asks
#              for the address too.
#   --version  what the system calls itself: the first line of the box's screen, and
#              IMAGE_VERSION in its os-release. Digits, small letters, dots, dashes and
#              underscores. Default: the day (UTC) and the commit it is built from, with
#              "-changed" when files differ from that commit.
#   --trial    the disk box/image/try.sh starts: with the start-up test in it, and the
#              test as what the system starts for. Never a box's disk: it switches the
#              machine off when the test has run.
#
# What follows "--" goes to mkosi as it is, for a machine that cannot reach Debian's
# archive or keeps a copy of it:
#
#   box/image/build.sh -- --mirror=http://deb.debian.example/debian
#
# Writing the disk to a box (README.md, "A disk for a box"): start the box from any Linux
# on a USB stick and copy the file over the whole of its own disk. At its first start the
# box takes the rest of that disk into use.
#
# Needs mkosi (26 or newer, with systemd-repart, mtools and the mkfs tools it uses) and
# root for mkosi: it asks sudo when it is not root. What it builds is in a folder of its
# own that is removed when it ends; only the disk is left.
#
# TINBOX_PROGRAMS names the folder with tinbox-engine and tinbox-agent (default: target/release).
set -euo pipefail
# What is laid into the system is root's to write and everybody's to read, whoever builds it.
umask 022

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
programs=${TINBOX_PROGRAMS:-$repo/target/release}

say() { printf '\n== %s\n' "$1"; }
fail() {
  printf 'FAILED: %s\n' "$1" >&2
  exit 1
}
usage() {
  printf 'build.sh: %s\n' "$1" >&2
  printf 'usage: box/image/build.sh [--output <file>] [--cloud <https://...>] [--version <text>] [--trial] [-- <words for mkosi>]\n' >&2
  exit 2
}
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

output=""
cloud=""
version=""
trial=no
while [ "$#" -gt 0 ]; do
  case $1 in
  --output | --cloud | --version)
    [ "$#" -ge 2 ] || usage "$1 needs a value"
    case $1 in
    --output) output=$2 ;;
    --cloud) cloud=$2 ;;
    --version) version=$2 ;;
    esac
    shift 2
    ;;
  --trial)
    trial=yes
    shift
    ;;
  --)
    shift
    break
    ;;
  *) usage "unknown option: $1" ;;
  esac
done
# What is left of the words is mkosi's.

if [ -n "$cloud" ]; then
  # One address, as tinbox-enrol takes it: the box's screen hands it on as it is.
  case $cloud in
  *[[:space:]]*) usage "--cloud is one address, without spaces" ;;
  https://?*) ;;
  *) usage "--cloud is an address that starts with https://" ;;
  esac
  # A disk that tries itself enrols nowhere.
  [ "$trial" = no ] || usage "--cloud and --trial do not go together"
fi

if [ -z "$version" ]; then
  version=$(date --utc +%Y%m%d)
  if commit=$(git -C "$repo" rev-parse --short=7 HEAD 2>/dev/null); then
    version="$version.$commit"
    [ -z "$(git -C "$repo" status --porcelain 2>/dev/null)" ] || version="$version-changed"
  fi
fi
case $version in
*[!a-z0-9._-]*) usage "--version takes digits, small letters, dots, dashes and underscores" ;;
esac

mkosi=$(command -v mkosi) || fail "mkosi is not on this machine (https://github.com/systemd/mkosi)"
for program in tinbox-engine tinbox-agent; do
  [ -x "$programs/$program" ] ||
    fail "$programs/$program is not built: cargo build --release --locked -p tinbox-agent -p tinbox-engine"
done

[ -n "$output" ] || output="$here/out/tinbox-box-$version.raw"
mkdir -p "$(dirname "$output")"

work=$(mktemp -d "${TMPDIR:-/tmp}/tinbox-disk.XXXXXXXX")
cleanup() {
  # The built system belongs to root, like a box's.
  case $work in
  */tinbox-disk.????????) as_root rm -rf --one-file-system "$work" ;;
  esac
}
trap cleanup EXIT

say "What the disk is given on top of mkosi.extra/: the two programs as built here"
extra="$work/extra"
install -D -m 0755 "$programs/tinbox-engine" "$extra/usr/lib/tinbox/tinbox-engine"
install -D -m 0755 "$programs/tinbox-agent" "$extra/usr/lib/tinbox/tinbox-agent"
if [ -n "$cloud" ]; then
  # Read by the box's screen (usr/lib/tinbox/console).
  printf '%s\n' "$cloud" >"$extra/usr/lib/tinbox/cloud"
  chmod 0644 "$extra/usr/lib/tinbox/cloud"
fi
if [ "$trial" = yes ]; then
  # Only a system that is tried: the test, and the test as what it starts for.
  install -D -m 0755 "$here/test/startup-test" "$extra/usr/lib/tinbox-test/startup-test"
  install -D -m 0644 "$repo/box/crates/audio/tests/fixtures/tone.flac" "$extra/usr/lib/tinbox-test/tone.flac"
  for unit in tinbox-startup-test.service tinbox-startup-test.target; do
    install -D -m 0644 "$here/test/$unit" "$extra/usr/lib/systemd/system/$unit"
  done
  mkdir -p "$extra/etc/systemd/system"
  ln -s /usr/lib/systemd/system/tinbox-startup-test.target "$extra/etc/systemd/system/default.target"
fi
(cd "$extra" && find . ! -type d | sort)

say "The disk (mkosi.conf, mkosi.extra/), system $version"
"$mkosi" --version
as_root "$mkosi" --directory "$here" --output-directory "$work/out" --extra-tree "$extra" \
  --image-version "$version" "$@" build
[ -s "$work/out/tinbox-box.raw" ] || fail "mkosi left no disk at $work/out/tinbox-box.raw"
as_root mv "$work/out/tinbox-box.raw" "$output"
as_root chown "$(id -u)" "$output"
printf 'a disk of %s, of which %s are written: %s\n' \
  "$(du --apparent-size --human-readable "$output" | cut -f1)" "$(du --human-readable "$output" | cut -f1)" "$output"
if [ "$trial" = no ]; then
  # To know a copy of it by, wherever it is taken.
  printf 'sha256 %s\n' "$(sha256sum "$output" | cut -d' ' -f1)"
  if [ -n "$cloud" ]; then
    printf 'A box from this disk asks for the code of %s\n' "$cloud"
  else
    printf "A box from this disk asks where its Tinbox is, and for the web app's code\n"
  fi
fi
