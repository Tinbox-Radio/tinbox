#!/usr/bin/env bash
# Builds the box's disk (mkosi.conf: Debian 13 with a kernel, GRUB, the sound server,
# mkosi.extra/) with the two programs in it, and starts a virtual machine from that disk
# three times. The first two run the start-up test (test/startup-test) on the started system:
#
#   1. The first start of a disk that is a gibibyte larger than the one built: the box
#      names itself, takes the whole disk into use, plays, and mends what ends or hangs.
#      When all of that held, the power is cut, with everything running.
#   2. The second start, from the disk as the power cut left it: all of it again, and what
#      a box must still have after a cut. Then the system switches itself off in order.
#   3. A copy of the disk whose system partition was wiped: GRUB finds nothing to start,
#      says so, and starts the machine again. It never waits for a person.
#
# What breaks in a box's system breaks here and not at a mast.
#
#   cargo build --release --locked -p tinbox-agent -p tinbox-engine && box/image/try.sh
#
# Needs mkosi (26 or newer, with systemd-repart, mtools and the mkfs tools it uses),
# qemu-system-x86_64 and UEFI firmware for it (Debian, Ubuntu: qemu-system-x86, ovmf),
# sfdisk (fdisk), and root for mkosi: it asks sudo when it is not root. The machine is quick
# where /dev/kvm can be used and correct where it cannot. What it builds and starts is in a
# folder of its own that is removed when it ends. Whatever follows the script's name goes
# to mkosi as it is, for a machine that cannot reach Debian's archive or keeps a copy of it:
#
#   box/image/try.sh --mirror=http://deb.debian.example/debian
#
# TINBOX_PROGRAMS names the folder with tinbox-engine and tinbox-agent (default: target/release).
# TINBOX_FIRMWARE names the folder with OVMF_CODE_4M.fd and OVMF_VARS_4M.fd (default: /usr/share/OVMF).
set -euo pipefail
# What is laid into the system is root's to write and everybody's to read, whoever builds it.
umask 022

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
programs=${TINBOX_PROGRAMS:-$repo/target/release}
firmware=${TINBOX_FIRMWARE:-/usr/share/OVMF}
# How long one start may take before the machine is ended from outside: the test's own
# limit is ten minutes (tinbox-startup-test.service). With /dev/kvm a start and its test
# take about a minute and a half.
at_most=${TINBOX_TRY_SECONDS:-900}

say() { printf '\n== %s\n' "$1"; }
fail() {
  printf 'FAILED: %s\n' "$1" >&2
  exit 1
}
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
tool() { command -v "$1" || fail "$1 is not on this machine ($2)"; }

mkosi=$(tool mkosi "https://github.com/systemd/mkosi")
qemu=$(tool qemu-system-x86_64 "the package qemu-system-x86")
sfdisk=$(tool sfdisk "the package fdisk")
for file in OVMF_CODE_4M.fd OVMF_VARS_4M.fd; do
  [ -r "$firmware/$file" ] || fail "$firmware/$file is not there (the package ovmf, or TINBOX_FIRMWARE)"
done
for program in tinbox-engine tinbox-agent; do
  [ -x "$programs/$program" ] ||
    fail "$programs/$program is not built: cargo build --release --locked -p tinbox-agent -p tinbox-engine"
done

work=$(mktemp -d "${TMPDIR:-/tmp}/tinbox-box.XXXXXXXX")
machine=""
cleanup() {
  [ -z "$machine" ] || as_root kill -KILL "$machine" 2>/dev/null || true
  # The built system belongs to root, like a box's.
  case $work in
  */tinbox-box.????????) as_root rm -rf --one-file-system "$work" ;;
  esac
}
trap cleanup EXIT

say "What only a system that is tried is given: the two programs as built here, and the test as what it starts for"
extra="$work/extra"
install -D -m 0755 "$programs/tinbox-engine" "$extra/usr/lib/tinbox/tinbox-engine"
install -D -m 0755 "$programs/tinbox-agent" "$extra/usr/lib/tinbox/tinbox-agent"
install -D -m 0755 "$here/test/startup-test" "$extra/usr/lib/tinbox-test/startup-test"
install -D -m 0644 "$repo/box/crates/audio/tests/fixtures/tone.flac" "$extra/usr/lib/tinbox-test/tone.flac"
for unit in tinbox-startup-test.service tinbox-startup-test.target; do
  install -D -m 0644 "$here/test/$unit" "$extra/usr/lib/systemd/system/$unit"
done
mkdir -p "$extra/etc/systemd/system"
ln -s /usr/lib/systemd/system/tinbox-startup-test.target "$extra/etc/systemd/system/default.target"
(cd "$extra" && find . ! -type d | sort)

say "The disk (mkosi.conf, mkosi.extra/)"
"$mkosi" --version
as_root "$mkosi" --directory "$here" --output-directory "$work/out" --extra-tree "$extra" "$@" build
disk="$work/disk.raw"
[ -s "$work/out/tinbox-box.raw" ] || fail "mkosi left no disk at $work/out/tinbox-box.raw"
as_root mv "$work/out/tinbox-box.raw" "$disk"
as_root chown "$(id -u)" "$disk"
printf 'a disk of %s, of which %s are written\n' \
  "$(du --apparent-size --human-readable "$disk" | cut -f1)" "$(du --human-readable "$disk" | cut -f1)"
# The box's own disk is larger than the one built here, and it must take all of it.
truncate --size=+1G "$disk"
cp "$firmware/OVMF_VARS_4M.fd" "$work/firmware-settings.fd"

# start <name> <disk>: a machine with that disk and nothing else is switched on. What it
# says on its serial port goes to $work/<name>.said and from there to this script's output.
start() {
  said="$work/$1.said"
  : >"$said"
  # An NVMe disk, as a box has. No network: the engine has none and the agent is not
  # started on a machine that is nobody's box. A machine that starts itself again (a
  # kernel that gave up) ends instead, so that nothing here goes round in circles.
  "$qemu" -machine q35,accel=kvm:tcg -cpu max -smp 2 -m 2048 \
    -drive "if=pflash,format=raw,unit=0,readonly=on,file=$firmware/OVMF_CODE_4M.fd" \
    -drive "if=pflash,format=raw,unit=1,file=$work/firmware-settings.fd" \
    -drive "if=none,id=disk,format=raw,file=$2" \
    -device nvme,drive=disk,serial=tinbox-try \
    -device virtio-rng-pci -nic none -display none -monitor none -no-reboot \
    -serial "file:$said" -pidfile "$work/machine.pid" -daemonize
  machine=$(cat "$work/machine.pid")
  # Without the screen's colours and cursor moves, which a log cannot show.
  tail --follow --pid="$machine" --lines=+1 "$said" 2>/dev/null |
    sed --unbuffered -e 's/\x1b\[[0-9;?]*[A-Za-z]//g' -e 's/\x1b\][^\x07\x1b]*\(\x07\|\x1b\\\)//g' -e 's/\r//g' &
  shown=$!
}
runs() { [ -n "$machine" ] && [ -d "/proc/$machine" ]; }
# until_said <words>: 0 once the machine said them, 1 when it ended without, 2 when the
# time for a start was up. A machine whose firmware finds nothing on the disk that it can
# start says so and then waits for a person for ever: that ends the trial at once.
until_said() {
  ends=$(($(date +%s) + at_most))
  while :; do
    if grep --quiet --text -- "$1" "$said"; then return 0; fi
    if grep --quiet --text -e 'UEFI Interactive Shell' -e 'No bootable option or device' "$said"; then
      fail "the machine's firmware found nothing on the disk that it can start"
    fi
    if ! runs; then
      if grep --quiet --text -- "$1" "$said"; then return 0; else return 1; fi
    fi
    [ "$(date +%s)" -lt "$ends" ] || return 2
    sleep 1
  done
}
# The test's last word when everything held, as the kernel puts it on the console
# (test/startup-test, last_word).
held='tinbox-startup-test: all of it held'
# The machine loses its power: nothing in it is told.
cut_the_power() {
  if runs; then kill -KILL "$machine" 2>/dev/null || as_root kill -KILL "$machine"; fi
  while runs; do sleep 0.2; done
  machine=""
  wait "$shown" 2>/dev/null || true
}

say "The first start, from a disk nobody has started before"
"$qemu" --version | head -n 1
start first "$disk"
found=0
until_said 'the power may be cut now' || found=$?
cut_the_power
case $found in
1) fail "the first start ended before the start-up test held" ;;
2) fail "the first start took more than $at_most seconds" ;;
esac
grep --quiet --text "$held" "$work/first.said" || fail "the first start-up test did not hold"
say "The power was cut, with the engine on air"

say "The second start, from the disk as the power cut left it"
start second "$disk"
found=0
until_said 'reboot: Power down' || found=$?
cut_the_power
[ "$found" != 2 ] || fail "the second start took more than $at_most seconds"
grep --quiet --text '== after a power cut' "$work/second.said" ||
  fail "the second start did not find what the first left on the data partition"
grep --quiet --text "$held" "$work/second.said" || fail "the second start-up test did not hold"
[ "$found" = 0 ] || fail "the system did not switch itself off in order after the test"

say "A start from a disk whose system partition holds nothing"
empty="$work/empty.raw"
cp --sparse=always "$disk" "$empty"
# The first mebibytes of system A, where its file system says what it is.
at=$("$sfdisk" --dump "$empty" | sed -n 's/.*start= *\([0-9]*\),.*name="system-a".*/\1/p')
[ -n "$at" ] || fail "the disk has no partition called system-a"
dd if=/dev/zero of="$empty" bs=512 seek="$at" count=16384 conv=notrunc status=none
start empty "$empty"
found=0
until_said 'The machine starts again' || found=$?
# It says so, waits ten seconds and starts again, which ends this machine (-no-reboot).
ends=$(($(date +%s) + 60))
while runs && [ "$(date +%s)" -lt "$ends" ]; do sleep 1; done
still=0
runs && still=1
cut_the_power
[ "$found" = 0 ] || fail "with nothing to start, GRUB did not say that it starts the machine again"
[ "$still" = 0 ] || fail "with nothing to start, GRUB did not start the machine again"

say "The box's disk starts by itself, plays, mends itself, comes back after a power cut, and waits for nobody"
