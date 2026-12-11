#!/usr/bin/env bash
# Builds the box's disk as a box's is built (build.sh: mkosi.conf, mkosi.extra/, the two
# programs), with the start-up test in it, and the stick that puts that disk on a machine.
# Then a virtual machine is made a box the way a real one is, and switched on four more
# times. The first two of those run the start-up test (test/startup-test) on the started
# system:
#
#   0. A machine with an empty disk, a gibibyte larger than the one built, is started from
#      the stick. The installer shows the disk; the word tinbox is typed on the machine's
#      keyboard; the system is written and read back; the stick is taken out, and the
#      machine starts again by itself.
#   1. The first start of the disk the installer wrote, in a machine with a sound card
#      on USB and with sound of its own, as a PC has: the box names itself, takes the
#      whole disk into use, is given an address by the network, plays out of the card on
#      USB and never out of the machine's own sound, and mends what ends or hangs. With
#      the engine on air the card is pulled out and put back. When all of that held,
#      the power is cut, with everything running.
#   2. The second start, from the disk as the power cut left it, without the sound card,
#      and with the stick put back in and first in line, as somebody may leave it: the
#      stick starts the box from its own disk when nobody is there. All of the test
#      again, with the sound going to nobody, and what a box must still have after a
#      cut. Then the test makes the whole system hang. The machine's own watchdog starts
#      it again, past the stick once more, the test finds that this happened, and the
#      system switches itself off in order.
#   3. A copy of the disk whose system partition was wiped: GRUB finds nothing to start,
#      says so, and starts the machine again.
#   4. The disk with its data partition wiped: the system cannot go on without it, says
#      so, and starts the machine again. A box never waits for a person.
#
# What breaks in a box's system, or on the way to one, breaks here and not at a mast.
#
#   cargo build --release --locked -p tinbox-agent -p tinbox-engine && box/image/try.sh
#
# Needs what build.sh needs (mkosi and root for it, zstd), qemu-system-x86_64 and UEFI firmware
# for it (Debian, Ubuntu: qemu-system-x86, ovmf) and sfdisk (fdisk). The machine is quick
# where /dev/kvm can be used and correct where it cannot. What it builds and starts is in a
# folder of its own that is removed when it ends. Whatever follows the script's name goes
# to mkosi as it is, for a machine that cannot reach Debian's archive or keeps a copy of it:
#
#   box/image/try.sh --mirror=http://deb.debian.example/debian
#
# TINBOX_PROGRAMS names the folder with tinbox-engine and tinbox-agent (default: target/release).
# TINBOX_FIRMWARE names the folder with OVMF_CODE_4M.fd and OVMF_VARS_4M.fd (default: /usr/share/OVMF).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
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

qemu=$(tool qemu-system-x86_64 "the package qemu-system-x86")
sfdisk=$(tool sfdisk "the package fdisk")
for file in OVMF_CODE_4M.fd OVMF_VARS_4M.fd; do
  [ -r "$firmware/$file" ] || fail "$firmware/$file is not there (the package ovmf, or TINBOX_FIRMWARE)"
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

say "The disk, built as a box's is, and given what only a system that is tried is given: the test as what it starts for. And the stick that puts it on a machine"
built="$work/built.raw"
stick="$work/stick.img"
"$here/build.sh" --trial --output "$built" --stick "$stick" -- "$@"
# The machine's own disk: nothing on it, and a gibibyte larger than the disk built here.
# A box must take all of it.
disk="$work/disk.raw"
truncate --size="$(($(stat --format %s "$built") + 1024 * 1024 * 1024))" "$disk"
# From here on the system is only what the stick holds.
as_root rm -f "$built"
cp "$firmware/OVMF_VARS_4M.fd" "$work/firmware-settings.fd"
# What the machine is told from outside: a key pressed, a stick taken out.
mkfifo "$work/monitor.in" "$work/monitor.out"

# What a sound card on USB is to the machine: put in when it starts, and again when the
# card that was pulled out is put back.
card="usb-audio,audiodev=card,bus=usb.0,id=card-in"

# start <name> <disk> [again] [stick] [card] [own]: a machine with that disk is switched
# on. What it says on its serial port goes to $work/<name>.said and from there to this
# script's output. A machine that starts itself again ends instead, so that nothing here
# goes round in circles, unless "again" says that starting again is what is tried. With
# "stick" the stick is in, and the machine's firmware starts from it before the disk.
# With "card" it has a sound card on USB, and with "own" the sound a PC has of its own
# (as its HDMI and its headphone jack are): what each is given to play is written to
# $work/<name>-card.wav and $work/<name>-own.wav.
start() {
  said="$work/$1.said"
  : >"$said"
  once=(-no-reboot)
  with_stick=()
  sound=()
  for word in "${@:3}"; do
    case $word in
    again) once=() ;;
    stick)
      with_stick=(-drive "if=none,id=stick,format=raw,readonly=on,file=$stick"
        -device "usb-storage,bus=usb.0,drive=stick,id=stick-in,removable=on,bootindex=0")
      ;;
    card)
      sound+=(-audiodev "wav,id=card,path=$work/$1-card.wav,out.frequency=48000" -device "$card")
      ;;
    own)
      sound+=(-audiodev "wav,id=own,path=$work/$1-own.wav,out.frequency=48000"
        -device ich9-intel-hda -device "hda-output,audiodev=own")
      ;;
    esac
  done
  # An NVMe disk, as a box has, that gives back what is written as nothing and what is
  # thrown away, so that a system mostly of nothing stays small here. A network as a
  # station's router makes it: the machine is given an address, the way out and a name
  # server. Nothing that is tried depends on what is beyond that router. The chipset's
  # watchdog, as a PC has it, allowed to start the machine again. USB, for a stick and a
  # sound card, and the keyboard every PC has.
  "$qemu" -machine q35,accel=kvm:tcg -cpu max -smp 2 -m 2048 \
    -drive "if=pflash,format=raw,unit=0,readonly=on,file=$firmware/OVMF_CODE_4M.fd" \
    -drive "if=pflash,format=raw,unit=1,file=$work/firmware-settings.fd" \
    -drive "if=none,id=disk,format=raw,file=$2,discard=unmap,detect-zeroes=unmap" \
    -device nvme,drive=disk,serial=tinbox-try,bootindex=1 \
    -device qemu-xhci,id=usb "${with_stick[@]}" "${sound[@]}" \
    -nic user,model=virtio-net-pci \
    -global ICH9-LPC.noreboot=off \
    -device virtio-rng-pci -display none -monitor "pipe:$work/monitor" "${once[@]}" \
    -serial "file:$said" -pidfile "$work/machine.pid" -daemonize
  machine=$(cat "$work/machine.pid")
  # Without the screen's colours and cursor moves, which a log cannot show.
  tail --follow --pid="$machine" --lines=+1 "$said" 2>/dev/null |
    sed --unbuffered -e 's/\x1b\[[0-9;?]*[A-Za-z]//g' -e 's/\x1b\][^\x07\x1b]*\(\x07\|\x1b\\\)//g' -e 's/\r//g' &
  shown=$!
}
runs() { [ -n "$machine" ] && [ -d "/proc/$machine" ]; }
# tell <words>: the machine is told from outside. A machine that is gone hears nothing,
# and nothing here waits for it.
tell() {
  runs || return 1
  # shellcheck disable=SC2016  # the words are the inner shell's to fill in
  timeout 5 bash -c 'printf "%s\n" "$1" >"$2"' tell "$1" "$work/monitor.in"
}
# type_word <word>: its letters on the machine's keyboard, one after the other, and Enter.
type_word() {
  word=$1
  while [ -n "$word" ]; do
    tell "sendkey ${word:0:1}"
    word=${word:1}
    sleep 0.3
  done
  tell "sendkey ret"
}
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
# sounded <file>: how many bytes of what a card was given to play are not silence. The
# file begins with 44 bytes that say what it is; a card nothing was played out of has
# left nothing, or nothing but those.
sounded() {
  if [ -s "$1" ]; then tail --bytes=+45 "$1" | tr --delete '\000' | wc --bytes; else printf '0\n'; fi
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

say "A machine with an empty disk is started from the stick"
"$qemu" --version | head -n 1
start install "$disk" stick
found=0
until_said 'type tinbox and press Enter' || found=$?
case $found in
1)
  cut_the_power
  fail "the machine started from the stick ended before its installer asked anything"
  ;;
2)
  cut_the_power
  fail "the machine started from the stick showed no installer in $at_most seconds"
  ;;
esac
grep --quiet --text 'Disk 1 of 1: nvme0n1' "$work/install.said" ||
  fail "the installer did not offer the machine's one disk"
grep --quiet --text 'It has no partitions now' "$work/install.said" ||
  fail "the installer did not say that the disk is empty"
say "The word tinbox is typed on the machine's keyboard"
# As a person does: not in the very second the question is on the screen. The kernel may
# still be taking the keyboard into use then, and a letter it missed is not typed again.
sleep 3
type_word tinbox || fail "the machine could not be typed to"
found=0
until_said 'Take the stick out now' || found=$?
if [ "$found" != 0 ]; then
  cut_the_power
  fail "the installer did not put the system on the disk"
fi
grep --quiet --text 'What was read back from it is what was built' "$work/install.said" ||
  fail "the installer did not read back what it wrote"
say "The stick is taken out"
tell "device_del stick-in" || fail "the stick could not be taken out"
# It says so and starts again, which ends this machine (-no-reboot).
ends=$(($(date +%s) + 120))
while runs && [ "$(date +%s)" -lt "$ends" ]; do sleep 1; done
still=0
runs && still=1
cut_the_power
[ "$still" = 0 ] || fail "with the stick out, the installer did not start the machine again"
grep --quiet --text 'The machine starts again' "$work/install.said" ||
  fail "the installer did not say that the machine starts again"
printf 'the disk the installer wrote: %s of %s are written\n' \
  "$(du --human-readable "$disk" | cut -f1)" "$(du --apparent-size --human-readable "$disk" | cut -f1)"

say "The first start, from the disk the installer wrote, with a sound card on USB and the machine's own sound"
start first "$disk" card own
# The test says when the card is to go and when it is to come back (test/startup-test). A
# test that ended before it said so is told about below, by what it did say.
if until_said 'the sound card is taken out now'; then
  say "The sound card is pulled out, with the engine on air"
  tell "device_del card-in" || fail "the sound card could not be pulled out"
  if until_said 'the sound card is put back now'; then
    say "The sound card is put back"
    tell "device_add $card" || fail "the sound card could not be put back"
  fi
fi
found=0
until_said 'the power may be cut now' || found=$?
cut_the_power
case $found in
1) fail "the first start ended before the start-up test held" ;;
2) fail "the first start took more than $at_most seconds" ;;
esac
grep --quiet --text "$held" "$work/first.said" || fail "the first start-up test did not hold"
say "The power was cut, with the engine on air"
# What the machine's two cards were given to play, as the machine itself wrote it down:
# the box's own word for where its sound goes is not taken for it.
heard=$(sounded "$work/first-card.wav")
printf 'the sound card on USB was given %s bytes that are not silence, the machine'"'"'s own sound %s\n' \
  "$heard" "$(sounded "$work/first-own.wav")"
[ "$heard" -gt 100000 ] || fail "nothing was played out of the sound card on USB"
[ "$(sounded "$work/first-own.wav")" = 0 ] || fail "the box played out of the machine's own sound"

say "The second start, from the disk as the power cut left it, with the stick left in and without the sound card"
start second "$disk" again stick own
found=0
until_said 'the system hangs now' || found=$?
case $found in
1)
  cut_the_power
  fail "the second start ended before the start-up test held"
  ;;
2)
  cut_the_power
  fail "the second start took more than $at_most seconds"
  ;;
esac
grep --quiet --text '== after a power cut' "$work/second.said" ||
  fail "the second start did not find what the first left on the data partition"
grep --quiet --text 'Tinbox: this machine starts from its own disk' "$work/second.said" ||
  fail "the machine did not start from the stick that was left in it"
say "The system hangs, with the engine on air: only the machine's own watchdog can start it again"
found=0
until_said 'reboot: Power down' || found=$?
cut_the_power
[ "$found" != 2 ] || fail "the machine did not start again and end its test in $at_most seconds"
grep --quiet --text '== after a hang' "$work/second.said" ||
  fail "the machine was not started again after the system hung"
[ "$(grep --count --text "$held" "$work/second.said")" = 2 ] ||
  fail "the start-up test did not hold after the hang"
[ "$(grep --count --text 'Tinbox: this machine starts from its own disk' "$work/second.said")" = 2 ] ||
  fail "after the hang the machine did not start past the stick again"
[ "$found" = 0 ] || fail "the system did not switch itself off in order after the test"
# Twice the engine was on air in a machine without a sound card on USB.
[ "$(sounded "$work/second-own.wav")" = 0 ] ||
  fail "without a sound card on USB, the box played out of the machine's own sound"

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

say "A start from the disk with nothing on its data partition"
# All of the partition: a file system that only lost its beginning is mended from its copies.
at=$("$sfdisk" --dump "$disk" | sed -n 's/.*start= *\([0-9]*\),.*name="tinbox-data".*/\1/p')
size=$("$sfdisk" --dump "$disk" | sed -n 's/.*size= *\([0-9]*\),.*name="tinbox-data".*/\1/p')
if [ -z "$at" ] || [ -z "$size" ]; then fail "the disk has no partition called tinbox-data"; fi
fallocate --punch-hole --offset "$((at * 512))" --length "$((size * 512))" "$disk" 2>/dev/null ||
  dd if=/dev/zero of="$disk" bs=1M seek="$((at * 512))" count="$((size * 512))" \
    oflag=seek_bytes iflag=count_bytes conv=notrunc status=none
start lost "$disk"
found=0
until_said 'The machine starts again' || found=$?
# It says so, waits half a minute and starts again, which ends this machine (-no-reboot).
ends=$(($(date +%s) + 120))
while runs && [ "$(date +%s)" -lt "$ends" ]; do sleep 1; done
still=0
runs && still=1
cut_the_power
[ "$found" = 0 ] || fail "without its data partition, the system did not say that it starts the machine again"
grep --quiet --text 'this start cannot go on' "$work/lost.said" ||
  fail "without its data partition, the system did not say that its start cannot go on"
[ "$still" = 0 ] || fail "without its data partition, the system did not start the machine again"

say "The stick makes a machine a box. The box's disk starts by itself, plays, mends itself, comes back after a power cut and after a hang, also with a stick left in it, and waits for nobody"
