#!/usr/bin/env bash
# Builds the disk a box starts from (mkosi.conf: Debian 13 with a kernel, GRUB, the sound
# server, mkosi.extra/) with the player's two programs in it. The file it leaves is what
# is written to a box's own disk.
#
#   cargo build --release --locked -p tinbox-agent -p tinbox-engine
#   box/image/build.sh [--output <file>] [--stick <file>] [--cloud <https://...>]
#                      [--version <text>] [--keyring <pem>]
#                      [--bundle <file> --cert <pem> --key <pem>]
#                      [--trial] [-- <words for mkosi>]
#
#   --output   where the disk is left. Default: box/image/out/tinbox-box-<version>.raw
#   --stick    also leaves a stick there: a file that is written to a USB stick as it is.
#              A machine started from that stick offers to put this disk on a disk of its
#              own (mkosi.extra/usr/lib/tinbox/installer), which is how a box is made.
#   --keyring  the certificate by which a box from this disk knows a new system as one
#              meant for it: it takes a bundle signed with a key that certificate vouches
#              for, and no other (mkosi.extra/etc/rauc/system.conf). A certificate, never
#              a key. Default: keyring.pem beside this script, when there is one. A box
#              from a disk without one takes no new system at all.
#   --bundle   also leaves the system there as a bundle: what RAUC puts on a box that
#              runs, into the system partition that box is not using (README.md, "A new
#              system"). It is this disk's system partition, bit for bit, signed with
#              --key, whose certificate is --cert. The key is handed to RAUC by its
#              file's name and is neither read nor shown here.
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
# The stick is one partition for a machine's firmware (stick/grub.cfg, with the GRUB, the
# kernel and the initrd of the system just built, which mkosi.finalize.chroot lays beside
# the disk) that also holds the disk, packed, and what it is: its version, its length
# and its SHA-256, which the installer holds what it wrote to.
#
# Making a box (README.md, "A stick for a box"): write the stick's file to a USB stick,
# start the machine from it and type the word the installer asks for. At its first start
# the box takes the rest of its disk into use.
#
# A bundle is the system partition as the disk holds it (cut out by where sfdisk says it
# lies), with a line of what it is (the kind of box, the version), packed and signed by
# RAUC in the format whose every block a box checks as it reads.
#
# Needs mkosi (26 or newer, with systemd-repart, mtools and the mkfs tools it uses) and
# root for mkosi: it asks sudo when it is not root. A stick also needs zstd; a bundle
# rauc (with squashfs-tools) and sfdisk. What it builds is in a folder of its own that is
# removed when it ends; only the disk, the stick and the bundle are left.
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
  printf 'usage: box/image/build.sh [--output <file>] [--stick <file>] [--cloud <https://...>] [--version <text>] [--keyring <pem>] [--bundle <file> --cert <pem> --key <pem>] [--trial] [-- <words for mkosi>]\n' >&2
  exit 2
}
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

output=""
stick=""
cloud=""
version=""
keyring=""
bundle=""
cert=""
key=""
trial=no
while [ "$#" -gt 0 ]; do
  case $1 in
  --output | --stick | --cloud | --version | --keyring | --bundle | --cert | --key)
    [ "$#" -ge 2 ] || usage "$1 needs a value"
    case $1 in
    --output) output=$2 ;;
    --stick) stick=$2 ;;
    --cloud) cloud=$2 ;;
    --version) version=$2 ;;
    --keyring) keyring=$2 ;;
    --bundle) bundle=$2 ;;
    --cert) cert=$2 ;;
    --key) key=$2 ;;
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

# Whose bundles a box from this disk takes.
[ -n "$keyring" ] || [ ! -e "$here/keyring.pem" ] || keyring=$here/keyring.pem
if [ -n "$keyring" ]; then
  [ -r "$keyring" ] || usage "--keyring: $keyring cannot be read"
  grep -q -e '-----BEGIN CERTIFICATE-----' "$keyring" ||
    usage "--keyring: $keyring holds no certificate (a PEM file)"
  # What is laid into a system is on every box and in every bundle.
  ! grep -q -e 'PRIVATE KEY-----' "$keyring" ||
    usage "--keyring: $keyring holds a key, and a key is never laid into a system"
fi
if [ -n "$bundle" ]; then
  if [ -z "$cert" ] || [ -z "$key" ]; then usage "--bundle needs --cert and --key: a bundle is signed"; fi
  # The system in a bundle brings its own certificate along. Without one, the box that
  # took the bundle would never take another.
  [ -n "$keyring" ] || usage "--bundle needs --keyring: a system without a certificate would be the last a box takes"
  [ -r "$cert" ] || usage "--cert: $cert cannot be read"
  [ -r "$key" ] || usage "--key: $key cannot be read"
  grep -q -e '-----BEGIN CERTIFICATE-----' "$cert" || usage "--cert: $cert holds no certificate (a PEM file)"
elif [ -n "$cert$key" ]; then
  usage "--cert and --key go with --bundle"
fi

mkosi=$(command -v mkosi) || fail "mkosi is not on this machine (https://github.com/systemd/mkosi)"
if [ -n "$stick" ]; then
  zstd=$(command -v zstd) || fail "zstd is not on this machine, and a stick holds the disk packed by it"
  repart=$(command -v systemd-repart) || fail "systemd-repart is not on this machine, and it makes the stick"
fi
if [ -n "$bundle" ]; then
  rauc=$(command -v rauc) || fail "rauc is not on this machine, and it packs and signs a bundle"
  sfdisk=$(command -v sfdisk) || fail "sfdisk is not on this machine (the package fdisk), and it says where the system lies on the disk"
fi
for program in tinbox-engine tinbox-agent; do
  [ -x "$programs/$program" ] ||
    fail "$programs/$program is not built: cargo build --release --locked -p tinbox-agent -p tinbox-engine"
done

[ -n "$output" ] || output="$here/out/tinbox-box-$version.raw"
mkdir -p "$(dirname "$output")"
[ -z "$stick" ] || mkdir -p "$(dirname "$stick")"
[ -z "$bundle" ] || mkdir -p "$(dirname "$bundle")"

work=$(mktemp -d "${TMPDIR:-/tmp}/tinbox-disk.XXXXXXXX")
cleanup() {
  # The built system belongs to root, like a box's.
  case $work in
  */tinbox-disk.????????) as_root rm -rf --one-file-system "$work" ;;
  esac
}
trap cleanup EXIT
# systemd-repart is told where the stick's files lie in a line that a space or a colon ends.
case $work in
*[[:space:]:]*) fail "the folder to build in ($work) has a space or a colon in its name: set TMPDIR to one without" ;;
esac

say "What the disk is given on top of mkosi.extra/: the two programs as built here"
extra="$work/extra"
install -D -m 0755 "$programs/tinbox-engine" "$extra/usr/lib/tinbox/tinbox-engine"
install -D -m 0755 "$programs/tinbox-agent" "$extra/usr/lib/tinbox/tinbox-agent"
if [ -n "$cloud" ]; then
  # Read by the box's screen (usr/lib/tinbox/console).
  printf '%s\n' "$cloud" >"$extra/usr/lib/tinbox/cloud"
  chmod 0644 "$extra/usr/lib/tinbox/cloud"
fi
if [ -n "$keyring" ]; then
  # Read by RAUC (mkosi.extra/etc/rauc/system.conf).
  install -D -m 0644 "$keyring" "$extra/usr/lib/tinbox/keyring.pem"
fi
if [ "$trial" = yes ]; then
  # Only a system that is tried: the test, and the test as what it starts for.
  install -D -m 0755 "$here/test/startup-test" "$extra/usr/lib/tinbox-test/startup-test"
  install -D -m 0644 "$repo/box/crates/audio/tests/fixtures/tone.flac" "$extra/usr/lib/tinbox-test/tone.flac"
  for unit in tinbox-startup-test.service tinbox-startup-test.target; do
    install -D -m 0644 "$here/test/$unit" "$extra/usr/lib/systemd/system/$unit"
  done
  # The test starts the machine again itself after it asked for a new system.
  install -D -m 0644 "$here/test/tinbox-system-install-test.conf" \
    "$extra/usr/lib/systemd/system/tinbox-system-install.service.d/tinbox-test.conf"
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
sum=""
if [ "$trial" = no ] || [ -n "$stick" ]; then
  # To know a copy of it by, wherever it is taken, and what an installer holds a box's
  # disk to.
  sum=$(sha256sum "$output" | cut -d' ' -f1)
fi
if [ "$trial" = no ]; then
  printf 'sha256 %s\n' "$sum"
  if [ -n "$cloud" ]; then
    printf 'A box from this disk asks for the code of %s\n' "$cloud"
  else
    printf "A box from this disk asks where its Tinbox is, and for the web app's code\n"
  fi
  if [ -n "$keyring" ]; then
    printf 'A box from this disk takes a new system signed for %s\n' "$keyring"
  else
    printf 'A box from this disk takes no new system: it was given no certificate to know one by (--keyring)\n'
  fi
fi

if [ -n "$stick" ]; then
  say "The stick that puts this disk on a machine"
  # The system's own GRUB, kernel and initrd, as its build laid them beside the disk.
  parts="$work/out/stick"
  for part in BOOTX64.EFI vmlinuz initrd.img; do
    [ -s "$parts/$part" ] ||
      fail "mkosi left no $part for the stick (mkosi.finalize.chroot lays it beside the disk)"
  done
  tree="$work/stick"
  install -D -m 0644 "$parts/BOOTX64.EFI" "$tree/EFI/BOOT/BOOTX64.EFI"
  install -D -m 0644 "$here/stick/grub.cfg" "$tree/EFI/BOOT/grub.cfg"
  install -D -m 0644 "$here/stick/README.txt" "$tree/README.txt"
  install -D -m 0644 "$parts/vmlinuz" "$tree/tinbox/vmlinuz"
  install -D -m 0644 "$parts/initrd.img" "$tree/tinbox/initrd.img"
  "$zstd" --quiet -T0 -10 "$output" -o "$tree/tinbox/disk.zst"
  packed=$(stat --format %s "$tree/tinbox/disk.zst")
  # The stick's file system is FAT: every machine's firmware reads it, and no file on it
  # is 4 GiB or more.
  [ "$packed" -lt 4294967295 ] ||
    fail "the packed disk is $packed bytes, and a stick holds no file of 4 GiB or more"
  # What the installer reads before it offers anything (mkosi.extra/usr/lib/tinbox/installer).
  {
    printf 'version %s\n' "$version"
    printf 'bytes %s\n' "$(stat --format %s "$output")"
    printf 'sha256 %s\n' "$sum"
    [ -z "$cloud" ] || printf 'cloud %s\n' "$cloud"
  } >"$tree/tinbox/disk.txt"
  (cd "$tree" && find . ! -type d | sort)

  # One partition for all of it, with room to spare, and never under half a gibibyte: a
  # smaller one is not FAT32 to every firmware (mkosi.extra/usr/lib/repart.d/10-esp.conf).
  size=$(($(du --summarize --apparent-size --block-size=1M "$tree" | cut -f1) + 64))
  [ "$size" -ge 512 ] || size=512
  mkdir "$work/stick.repart.d"
  cat >"$work/stick.repart.d/10-stick.conf" <<DEFINITION
[Partition]
Type=esp
Label=tinbox-stick
Format=vfat
CopyFiles=$tree:/
SizeMinBytes=${size}M
SizeMaxBytes=${size}M
DEFINITION
  as_root "$repart" --empty=create --size=auto --dry-run=no --offline=yes \
    --seed=3b1c6f0a-92d4-4e7b-8a15-6d0e4c2f7b93 --definitions="$work/stick.repart.d" "$work/stick.img"
  [ -s "$work/stick.img" ] || fail "systemd-repart left no stick at $work/stick.img"
  as_root mv "$work/stick.img" "$stick"
  as_root chown "$(id -u)" "$stick"
  printf 'a stick of %s: %s\n' "$(du --apparent-size --human-readable "$stick" | cut -f1)" "$stick"
  printf 'sha256 %s\n' "$(sha256sum "$stick" | cut -d' ' -f1)"
  printf 'Written to a USB stick as it is, it puts system %s on the machine started from it\n' "$version"
fi

if [ -n "$bundle" ]; then
  say "The bundle that puts this system on a box that runs"
  # The first system partition, as the disk holds it: what a stick writes to a machine
  # and what a bundle writes to a box are the same bytes.
  table=$("$sfdisk" --dump "$output") || fail "sfdisk could not read the disk's partitions"
  at=$(printf '%s\n' "$table" | sed -n 's/.*start= *\([0-9]*\),.*name="system-a".*/\1/p')
  size=$(printf '%s\n' "$table" | sed -n 's/.*size= *\([0-9]*\),.*name="system-a".*/\1/p')
  if [ -z "$at" ] || [ -z "$size" ]; then fail "the disk has no partition called system-a"; fi
  holds="$work/bundle"
  mkdir "$holds"
  dd if="$output" of="$holds/system.ext4" bs=1M iflag=skip_bytes,count_bytes \
    skip="$((at * 512))" count="$((size * 512))" conv=sparse status=none
  [ "$(stat --format %s "$holds/system.ext4")" = "$((size * 512))" ] ||
    fail "the system partition could not be read whole from the disk"
  # What a box holds a bundle to before it writes anything (mkosi.extra/etc/rauc/system.conf):
  # that it is for this kind of box, and in the format whose every block is checked.
  cat >"$holds/manifest.raucm" <<MANIFEST
[update]
compatible=tinbox-box-amd64
version=$version

[bundle]
format=verity

[image.rootfs]
filename=system.ext4
MANIFEST
  "$rauc" bundle --cert="$cert" --key="$key" "$holds" "$work/system.raucb"
  [ -s "$work/system.raucb" ] || fail "rauc left no bundle at $work/system.raucb"
  # A bundle that a box from this very disk would refuse is not handed out.
  "$rauc" info --keyring="$keyring" "$work/system.raucb" >/dev/null ||
    fail "the bundle is not signed for $keyring: a box from this disk would refuse it"
  mv "$work/system.raucb" "$bundle"
  printf 'a bundle of %s: %s\n' "$(du --apparent-size --human-readable "$bundle" | cut -f1)" "$bundle"
  printf 'sha256 %s\n' "$(sha256sum "$bundle" | cut -d' ' -f1)"
  printf 'A box that takes a new system signed for %s takes this one: system %s\n' "$keyring" "$version"
fi
