# box/image

The box as a system: Debian 13 with a kernel and a sound server, which runs the player (the
engine and the agent) as services, as a disk a machine starts from by itself.

`mkosi.conf` is the recipe mkosi builds the disk from (`mkosi.conf.d/` names the kernel).
`mkosi.extra/` is what the system is given on top of Debian, as the box sees it from its root.
`mkosi.finalize.chroot` is the build's last step inside the system: the initrd, the kernel
under one name, GRUB as one file. `build.sh` makes the disk, for a box and for the trial, and
the USB stick that puts the disk on a machine (`stick/` is what only the stick holds);
`try.sh` is the trial.

## The disk

| Partition     | Size         | What it holds                                                                   |
| ------------- | ------------ | ------------------------------------------------------------------------------- |
| `tinbox-esp`  | 512 MiB      | What the firmware starts: GRUB, `grub.cfg`, and what GRUB remembers (`grubenv`) |
| `system-a`    | 4 GiB        | A whole system but `/var`, with its own kernel and initrd. Mounted read-only    |
| `system-b`    | 4 GiB        | The place of the next system. Empty until a new system is written there         |
| `tinbox-data` | all the rest | `/var`: everything the box keeps from one start, and one system, to the next    |

- The firmware starts GRUB (`EFI/BOOT/BOOTX64.EFI`, the name every UEFI machine looks for, so
  nothing has to be set in the firmware). GRUB picks a system by what it remembers in `grubenv`,
  A first on a new disk (see "A new system"), and reads from the chosen system's own partition how that system is started
  (`/usr/lib/tinbox/boot/start.cfg`, with `vmlinuz` and `initrd.img` beside it). So the first
  partition never has to change when a system is renewed. A system partition that has nothing
  to start is passed over; when neither has, the machine starts again. GRUB never waits for
  a person.
- A system partition is the same on every box and is never written to. What makes a box this
  box is on the data partition: the player's folders under `/var/lib/tinbox`, the log, and the
  box's name for itself (`/var/lib/tinbox/system/machine-id`), which the initrd reads before
  systemd starts and lays over the system's empty `/etc/machine-id`.
- The data partition is checked and mended before every use, without a question to anybody.
  At every start the box looks whether its disk is larger than its partitions
  (`systemd-repart`, by the files in `usr/lib/repart.d`, from which mkosi makes the disk too)
  and gives the data partition the rest. That is how the disk built here, of some 9 GiB, fills
  a box's own.
- The log is kept on the data partition, one gibibyte or three months of it.

## Left alone

A box stands at a mast for months. It takes the network it is on without being told anything,
plays without one, keeps its clock right, and never waits for a person.

- Every wired card asks the station's network for an address (DHCP), and the router knows the
  box by its card. Names are asked of the name servers that network gave, and of nobody else.
  Nothing waits for the network: a cable put in a week later is taken into use then.
- The clock is chrony's, from one file (`etc/chrony/chrony.conf`). A clock more than a second
  off is set in the first three answers after a start, and after that only made to run faster
  or slower, so what is on air is never cut for a clock that drifted. The machine's own clock is
  kept right for a start without a network.
- It plays out of a sound card on USB, and out of nothing else. The machine's own sound (the
  HDMI of a screen, a headphone jack) is not used, with or without a card. A card that is
  pulled out leaves the engine playing to nobody, in time; put back, it is played out of
  again, and nothing is started again for it. The agent tells the cloud how many sound cards
  on USB the box has, within a minute or so of a change: a box that had one and has none is
  an alert in Tinbox.
- With two sound cards on USB it stays on the one it plays out of: a second card plugged in
  is not played out of, and takes over only when the first is pulled out or dies. It then stays
  on the second, also when the first comes back. Each start of the sound server chooses afresh
  (`usr/share/wireplumber/scripts/tinbox/keep-the-card.lua`).
- The machine's own watchdog (a timer in its hardware) starts the machine again when the whole
  system gave no sign of life for half a minute. A program that hangs is its own service's
  business and is back long before that.
- A start that cannot go on (the data partition cannot be used, say) does not ask for a
  password: the box says what failed, on the screen and the serial port, and starts again after
  half a minute, for as long as it takes. It says so through the kernel's log, which is on both:
  systemd gives a service one console, and on a machine with a serial port that is not the
  screen.

## The box's own screen

Nobody logs in at a box, and root has no password to log in with. Where a PC asks who logs in,
the machine's first screen shows the box's own (`usr/lib/tinbox/console`, run by
`tinbox-console.service`), and looks again every ten seconds:

```
Tinbox box, system 20261211.e658f0a

This is Rack (box_...), a box of station stn_..., at https://tinbox.example.

Network   192.168.1.23 (enp1s0)
Clock     2026-12-11 08:14:02 UTC, kept right by time servers
Player    runs
Sound     runs
Cloud     the box's line to the cloud runs
```

What does not run is said in capitals, and a clock no time server has answered yet as the
machine's own. A person at the box can do three things there, each a word and Enter:

- On a machine that is nobody's box yet, Enter starts `tinbox-enrol`: it asks for the code the
  web app shows when a box is added (Settings, Boxes). A disk built for one Tinbox
  (`build.sh --cloud`) knows the address; any other asks for it first. An enrolment that did
  not work says why, and nothing has changed.
- `enrol` makes a machine that is a box already another station's box, or itself again with a
  new code. What it was is gone once the new code is taken.
- `reboot` starts the machine again in order: what is on air ends as cut and is written down.
- `fixed` gives the box a fixed address, for a network that gives none: its address with the
  length of its network, the way out and who answers names, each typed as numbers with spaces
  between them (`192 168 1 20 24`). It is in use at once and after every start. `dhcp` goes
  back to asking the network.

The box reads whatever keyboard is plugged into it as a US one and does not know which it is.
So what a person types there comes out the same on every keyboard: Enter, those two words (in
small letters or capitals) and the code, which is fifteen letters that a QWERTY, an AZERTY and
a QWERTZ keyboard have in the same place (`BKDFG HJXLN PRSTV`; the spaces may be left out).
Only an address has signs that are on other keys elsewhere, which is one more reason to build
a station's disk with `--cloud`; where it is asked for, `https://` may be left out and the
screen says how it reads the keyboard.

Nothing else that is typed does anything. No other screen (Alt and F2 to F6) asks who logs in,
and the three keys that start a PC again (Ctrl, Alt, Delete) start nothing, once or seven times
in a row. Once the system runs the kernel says only warnings and worse on a console, and it
keeps no audit records (which it would write there one by one), so the screen stays what the
box says; everything else is still in the log.

The serial port still has a prompt to log in, as Debian starts one where the kernel's console
is. Nobody has a password to answer it with.

## What the system is given

| File                                                                                | What it is                                                               |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `usr/lib/systemd/system/tinbox-engine.service`                                      | The engine as a service: plays whatever else is down, never given up on  |
| `usr/lib/systemd/system/tinbox-agent.service`                                       | The agent as a service, once the machine is a station's box              |
| `usr/lib/systemd/system/tinbox-sound.socket`                                        | Where the engine finds the sound server, held by systemd                 |
| `usr/lib/systemd/system/tinbox-sound.service`                                       | The sound server (PipeWire) the engine plays into                        |
| `usr/lib/systemd/system/tinbox-sound-session.service`                               | Its session (WirePlumber): connects what plays to the sound card         |
| `usr/lib/systemd/system-preset/80-tinbox.preset`                                    | All of them run from the first start; no prompt to log in; no renewing   |
| `usr/lib/sysusers.d/tinbox.conf`                                                    | The user they run as                                                     |
| `usr/lib/tmpfiles.d/tinbox.conf`                                                    | The player's folders under `/var/lib/tinbox`, the sound server's socket  |
| `usr/share/pipewire/pipewire.conf.d/50-tinbox.conf`                                 | 48 kHz only, and a silent sink for when no sound card is there           |
| `usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf`                           | The session without a desktop, nothing remembered, cards on USB only     |
| `usr/share/wireplumber/scripts/tinbox/keep-the-card.lua`                            | The session stays on the card it plays out of                            |
| `usr/bin/tinbox-enrol`                                                              | A person's one step at the box: makes it a station's box                 |
| `usr/lib/repart.d/*.conf`                                                           | The disk's four partitions                                               |
| `usr/lib/tinbox/esp/EFI/BOOT/grub.cfg`                                              | GRUB's choice between the two systems (the first partition's content)    |
| `usr/lib/tinbox/boot/start.cfg`                                                     | How this system is started: its kernel and what the kernel is told       |
| `usr/share/initramfs-tools/scripts/local-bottom/tinbox-machine-id`                  | The initrd's step that gives the box its name                            |
| `usr/share/initramfs-tools/conf.d/tinbox.conf`                                      | An initrd for a machine that is not known when it is built               |
| `etc/fstab`                                                                         | `/var` is the data partition; `/efi` the firmware's, only when asked for |
| `etc/rauc/system.conf`                                                              | How a new system is put on the box: the two places, whose bundles count  |
| `etc/dbus-1/system.d/tinbox-rauc.conf`                                              | Only root asks RAUC for anything                                         |
| `usr/lib/tinbox/system-trial-begins`                                                | RAUC's step before it writes: the new system is put on trial             |
| `usr/lib/systemd/system/tinbox-system-trial.service`, `usr/lib/tinbox/system-trial` | A new system shows that it works, or the machine starts again            |
| `usr/lib/systemd/system/tinbox-system-back.service`, `usr/lib/tinbox/system-back`   | The system the box had gives up the one that did not work                |
| `usr/lib/systemd/journald.conf.d/50-tinbox.conf`                                    | The log is kept, and has an end                                          |
| `usr/lib/systemd/system/systemd-growfs@var.service.d/`                              | The data partition's file system grows after its partition               |
| `usr/lib/systemd/network/80-tinbox-wired.network`                                   | Every wired card asks the station's network for an address               |
| `usr/lib/systemd/resolved.conf.d/50-tinbox.conf`, `etc/resolv.conf`                 | Names are asked of the name servers the network gave                     |
| `etc/systemd/system/systemd-networkd-wait-online.service`                           | A link to nowhere: nothing waits for the network                         |
| `etc/chrony/chrony.conf`, `usr/lib/tmpfiles.d/tinbox-clock.conf`                    | The clock, and where it remembers how fast this machine's runs           |
| `usr/lib/systemd/system.conf.d/50-tinbox.conf`                                      | The machine's own watchdog: half a minute. Ctrl-Alt-Delete seven times   |
| `usr/lib/systemd/system/tinbox-watchdog.service`                                    | Asks for the watchdog's driver by name                                   |
| `usr/lib/systemd/system/emergency.service.d/`, `usr/lib/tinbox/start-again`         | A start that cannot go on says why and starts again                      |
| `usr/lib/systemd/system/tinbox-console.service`, `usr/lib/tinbox/console`           | The box's own screen, where a PC asks who logs in                        |
| `usr/lib/systemd/logind.conf.d/50-tinbox.conf`                                      | No screen starts a prompt to log in                                      |
| `etc/systemd/system/ctrl-alt-del.target`                                            | A link to nowhere: the three keys that start a PC again start nothing    |
| `usr/lib/sysctl.d/90-tinbox-screen.conf`                                            | The kernel says warnings and worse on a console, and no more             |
| `usr/lib/tinbox/installer`                                                          | Puts the system on a machine's disk, for a machine started from a stick  |
| `usr/share/initramfs-tools/hooks/tinbox-install`                                    | The installer and its four tools, laid into the initrd                   |
| `usr/share/initramfs-tools/scripts/tinbox-install`                                  | The initrd's start of the installer, only when the stick's GRUB asks     |

The two programs go to `/usr/lib/tinbox/`. The build writes what the system is made of to
`/usr/lib/tinbox/packages`.

## A stick for a box

```
cargo build --release --locked -p tinbox-agent -p tinbox-engine
box/image/build.sh --cloud https://<where the station's Tinbox is> --stick tinbox-stick.img
```

leaves two files, and says the SHA-256 of each. `box/image/out/tinbox-box-<version>.raw` is the
disk with the two programs in it, 9.5 GiB of which under a gibibyte is written.
`tinbox-stick.img` is the stick that puts that disk on a machine: over half a gigabyte, one
partition every machine's firmware reads, with the box's own GRUB, kernel and initrd, the disk
packed (`tinbox/disk.zst`) and what that disk is (`tinbox/disk.txt`: its version, its length,
its SHA-256).

The version is the day and the commit it was built from (`--version` names another); the box's
screen shows it, and it is `IMAGE_VERSION` in the system's `os-release`. With `--cloud` a box
from that disk asks at its screen for the web app's code and nothing else. Without it the disk
is any station's, and the screen asks where its Tinbox is first. `--output` names another place
for the disk, and what follows `--` goes to mkosi.

### A stick from GitHub

Nobody needs a Linux machine to get a stick. On GitHub, under Actions, the workflow "Box stick"
(`.github/workflows/box-stick.yml`) makes one when a person asks: "Run workflow", from `main`,
with the address of the station's Tinbox (left empty, the box asks for it at its screen) and the
days the stick is to stay. Nothing else starts it, and it runs for `main` alone.

The run builds the disk and its stick as above, and then tries the same code as `try.sh` does
(see "Trying it" below). Only when all of it held is the stick left with the run: one file,
`tinbox-stick-<version>.img`, under "Artifacts" on the run's page, fetched as it is by whoever may
read this repository. The run's page also says the file's SHA-256, to compare after fetching
(`shasum -a 256` on macOS, `sha256sum` on Linux). After the days asked for (1, 2, 3 or 7; 2 when
nothing is chosen) GitHub removes the file, and another run makes another.

It is not free, and it is cheap. The run is about a quarter of an hour of a GitHub machine
(0.6 cents a minute for a private repository in December 2026: about ten cents), and the stick
is half a gigabyte kept for the days asked for (0.25 dollars a gigabyte a month beyond what the
plan includes: under a cent for two days). CI never leaves a disk or a stick at GitHub by itself.

### Writing it to a USB stick

The stick's file is written over the whole of a USB stick of a gigabyte or more, as it is.
Everything on the stick is gone:

- Linux: `lsblk` names the stick, then
  `dd if=tinbox-stick.img of=/dev/sdX bs=4M conv=fsync status=progress`.
- macOS: `diskutil list` names it, then `diskutil unmountDisk /dev/diskN` and
  `sudo dd if=tinbox-stick.img of=/dev/rdiskN bs=4m`.
- Windows: any program that writes a disk's image to a stick as it is.

A machine becomes a box at its own screen and keyboard:

1. Secure Boot is off in the machine's firmware. The stick goes in and the machine is switched
   on; where it does not start from the stick by itself, the firmware's own menu chooses it.
2. The installer shows the disks built into the machine, one after the other, each with its
   name, its size, what its maker calls it and whether Tinbox, something else or nothing is on
   it now. The stick itself, a disk on USB, one that can be taken out and one that is too small
   are never offered, and those are named with the reason.
3. The word `tinbox` and Enter put the system on the disk shown. The disk is emptied, the
   system is written over its beginning, and what was written is read back from the disk and
   held to the SHA-256 the stick names. Only then is the box said to be made.
4. The installer asks for the stick. Once it is out the machine starts again by itself, from
   its own disk: the box names itself, takes the rest of its disk into use, and its screen says
   that it is nobody's box yet.

```
Tinbox installer, system 20261211.ebad4a5

This puts Tinbox on a disk built into this machine. Everything on that disk is
lost. Nothing is written before the word tinbox is typed.

Not offered:
  sdb, 2000 GB, Elements 2620: it is on USB

Disk 1 of 1: nvme0n1, 256 GB, Samsung SSD 980
  It has no partitions now.
  To put Tinbox on this disk: type tinbox and press Enter.
  To look at the machine's disks again: press Enter alone.
  To switch the machine off: type off and press Enter.
>
```

- A person types Enter, the word `tinbox` or the word `off`, and nothing else does anything.
  All three come out the same on a keyboard laid out as QWERTY, AZERTY or QWERTZ: the installer
  does not know which keyboard the machine has. A wrong disk, a wrong word or a stick that was
  not written whole leaves every disk as it was.
- The installer (`usr/lib/tinbox/installer`) runs in the box's own initrd, which the stick's
  GRUB starts with `boot=tinbox-install`. So a stick has no system of its own that could differ
  from the one it installs, and a box that starts from its own disk never runs any of it.
- A stick is also what somebody forgets in a box, and after a power cut such a box may start
  from it. The stick's GRUB (`stick/grub.cfg`) looks for a disk that has Tinbox on it (by
  `grubenv` on its first partition) and starts the machine from that disk when nobody presses
  a key for ten seconds. There the installer is what a person chooses, with the down arrow and
  Enter. Only a machine without a Tinbox disk goes to the installer by itself.

The trial's disk and stick are made by the same script (`--trial` adds the start-up test), so
what is tried is what a box gets.

## A new system

A box is renewed as a whole: a new system is written into the place the running system is not
in, and the box starts from it the next time. RAUC does the writing. It takes a bundle, which is
a system partition packed into one file and signed, and only one that says it is for this kind
of box and whose signature the box's certificate (`/usr/lib/tinbox/keyring.pem`) vouches for.
Only root can ask it.

```
box/image/build.sh --keyring boxes.pem --bundle tinbox-<version>.raucb --cert signer.pem --key signer.key
```

builds the disk and, of the same system, the bundle. `--keyring` is the certificate a box from
this disk knows a new system by; a disk built without one makes a box that takes none.
`--cert` and `--key` sign the bundle, and the script hands it out only when it verifies
against the keyring. The key is named by its file and is never read or shown by the script.
`keyring.pem` in this folder is what `build.sh` takes when nothing else is said: the
certificate of the root real boxes know a new system by (see below), committed on 14 Dec 2026.
A disk built before then takes no new system: such a box needs a disk built again.

A box takes a new system from its cloud by itself. The cloud offers the newest one released
(`apps/api/scripts/release-system.ts`) to a box that runs another; the agent fetches the
bundle into `/var/lib/tinbox/systems/bundles` once everything that plays is there, and at the
moment the cloud gives (04:00 at the station a week after the release, or at once when someone
presses "Update now" in the web app) asks for it by writing `/var/lib/tinbox/systems/install`.
The agent runs as the player's user and may not ask RAUC: root's `tinbox-system-install.path`
watches for that file and `usr/lib/tinbox/system-install` checks the request and the bundle,
writes down what it tries (`/var/lib/tinbox/system/tried`), has RAUC install it and starts the
machine again. A bundle RAUC refuses, or a system the box came back from, is never asked for
again.

On a box, as root, `rauc install <file>` writes one by hand. The engine plays on meanwhile, and what is
on air is cut only by the start that follows. What happens then is the box's own rule, and no
person is needed for any of it:

- Before RAUC writes, the new system is put on trial (`TRIAL` in `grubenv`). GRUB gives a
  system on trial one start, and writes that down before the system runs.
- A system that was started on trial must show that it works: within three minutes the sound
  server, its session and the engine must each have run for a minute without being started
  again, and on a station's box its agent must have reached the cloud from it within ten
  minutes (a box that kept a system from which it cannot reach its cloud would never get
  another). Then it is kept, and it is the box's system from then on.
- One that does not show it starts the machine again: after the three minutes, or at once
  when systemd has started one of those three again ten times (an engine that ends at once
  is started again every fifth of a second, and the box is back on the air sooner). One that cannot be started at all, or
  whose kernel gives up, or that hangs, is passed over by GRUB after its one start. Either
  way the box is back on the system it had, which gives the other one up and says so on the
  screen.
- A system that is not on trial is started however often the power goes: a station whose
  power comes and goes never loses a system that works.
- While a new system is on trial, the place of the system the box had is not written to.

`rauc status` says which system runs and what is in each place. What GRUB remembers is
`/efi/EFI/BOOT/grubenv` (`grub-editenv /efi/EFI/BOOT/grubenv list`); `/efi` is mounted when it
is asked for and put away half a minute later.

How a new system reaches a box from the cloud: the bundle the Box release workflow signed is
released with `bun apps/api/scripts/release-system.ts --bundle <file> --version <version>`
(`DATABASE_URL` and `TINBOX_MEDIA_ROOT` of the environment). From then on every box that runs
from a Tinbox disk finds it in its manifest (`system`: the version, the bundle as a file, and
`installAt`) and may fetch it at once. It takes it at `installAt`: when a person pressed
"Update now" at the box in the web app's settings, or by itself at 04:00 of its station's night
once a week has gone by since the release (`apps/api/src/services/systems.ts`). The box's side
of that (fetching, checking and installing at its moment) is not built yet.

## Who signs a new system

Two keys, so that the one that is used can be replaced without visiting a single box:

- **The root** vouches for signing keys and for nothing else. Its key is locked with a
  passphrase and kept off every server by the person who keeps it (with a copy somewhere
  else). Its certificate is what every box knows a new system by: it is `keyring.pem` here, and
  every disk built from then on has it.
- **The signing key** is what a new system is signed with. The root vouches for it for two
  years. It lives only in GitHub, as two secrets of the environment `box-release`, and is used
  only by the workflow "Box release" when the environment's reviewer approves a run.

Once, on the keeper's own machine (with openssl):

```
box/image/keys.sh root ~/tinbox-root              # asks for a passphrase twice
box/image/keys.sh signing ~/tinbox-root ~/tinbox-signing
```

Then:

1. Commit `~/tinbox-root/root.pem` as `box/image/keyring.pem` (a certificate: it holds no secret).
2. In GitHub, Settings, Environments, make `box-release`: required reviewer the keeper,
   deployment branches `main` only, and the secrets `BOX_SIGNING_KEY` (the whole of
   `~/tinbox-signing/signing.key`) and `BOX_SIGNING_CERT` (`signing.pem`).
3. Remove `~/tinbox-signing/signing.key` from the machine. Keep `~/tinbox-root/root.key` and
   its passphrase apart, both backed up.

A new system: Actions, "Box release", Run workflow, then approve the run. It builds the disk
and the bundle of `main` with the signing key, tries the same code as CI's job "Box", and leaves
the bundle with the run for the days asked for.

Unless "test" is unticked, the run then offers the bundle to the boxes of the test environment
(`infra/`), its own box among them: it lays the bundle where the cloud keeps a released system
(`systems/<two hex digits>/<sha256>` in the media bucket) and runs
`apps/api/scripts/release-system.ts` in the job `tinbox-operator`. A box takes it when somebody
presses Update now (Settings, Boxes), or by itself at 04:00 a week on. Only a box from a disk
built with this `keyring.pem` takes it: a disk built before the keyring was committed takes no new
system, and has to be built again.

When the signing key leaks or runs out: make a new one with `keys.sh signing` from the root and
put it in place of the two secrets. Boxes need nothing new. When the root's key leaks, every box
needs a disk with a new root's certificate: that is what the passphrase and the copy guard.

## Trying it

```
cargo build --release --locked -p tinbox-agent -p tinbox-engine
box/image/try.sh
```

builds the disk as a box's is built, with the start-up test in it, and the stick. A virtual
machine with an empty disk is started from the stick: the installer shows that disk, the word
`tinbox` is typed on the machine's keyboard, the system is written and read back, the stick is
taken out and the machine starts again. The machine is then switched on five more times. The
first two of those starts run `test/startup-test` on the started system: the disk is as told above, the network gave an address and the clock asks its
time servers, the services come up, the box's own screen says what is true of this machine,
its keyboard is read as a US one and
no screen asks who logs in, the engine plays a tone into the sound server and the tone arrives,
an engine that is killed and a sound server that hangs are back by themselves, a stop leaves
nothing on air. The machine of the first start has a sound card on USB and sound of its own, and
each writes what it is given to play to a file: the tone must arrive at the card on USB, the
card is pulled out and put back with the engine on air, and nothing at all may have been played
out of the machine's own sound. The agent, asked from inside its own service, must count one
card, none and one again. Then a second card of the same kind is plugged in: the box must stay
on the first, take the second when the first is pulled out, and stay on the second when the
first is put back; the second card's file must have the tone. After the
first start the power is cut with everything running; the second start, without the card, must
find the box's name, its log and what went on air as they were, and plays to nobody. The stick is back in for that start and first in
line, as somebody may leave it: the box must start from its own disk all the same. Then the
test makes the whole system hang: the machine's watchdog starts it again, past the stick once
more, and the test finds that it did. The third start is from a
copy of the disk with nothing on its system partition: GRUB says so and starts the machine
again. For the fourth the machine is also given a small disk of bundles, which the trial makes
and signs with keys of its own that are gone when it ends, made as a real box's are: a root
(the disk's keyring) and a signing key it vouches for (`keys.sh`). The test puts new systems on the box
from it and starts the machine again after each: a bundle signed by a stranger and one for
another kind of machine are refused and leave nothing behind; a system with nothing in it, and
then the built system without its engine, are each given their one start, and each time the box
is back on the system it had and has given the other up; the built system itself is kept, and
all of the test holds in it. The fifth is from the disk with nothing on its data partition: the
system says that its start cannot go on, and starts the machine again.

It needs mkosi 26 or newer (with `systemd-repart`, `mtools` and the mkfs tools), `zstd`,
`qemu-system-x86_64` with OVMF, `sfdisk`, `rauc` with `squashfs-tools`, `openssl`, `debugfs`,
and root for mkosi, and reaches Debian's archive. It
is quick where `/dev/kvm` can be used and takes some forty minutes where it cannot. CI's job
"Box" runs it for every change. `test/` is given to a system that is being tried and never to a
box.

Where Debian's archive cannot be reached the recipe can be tried on another distribution that
can: what follows the script's name goes to mkosi, and `mkosi.conf.d/` names only Debian's
kernel.

```
box/image/try.sh --distribution=ubuntu --release=resolute --repositories=main,universe \
  --package=linux-image-virtual
```

## Not there yet

Keyboards as they are laid out (a disk that was not built for one Tinbox asks for an address,
and its dots are on another key on a keyboard that is not a US one), a way in from outside
(SSH, WireGuard), a fixed address for one of several wired cards (it is every card's), Secure Boot,
and a seal on the system partition (dm-verity): a system partition is not checked for damage
when it is started. A box whose data partition is lost for good starts again once a minute and
says why; nothing makes it a new one. What the power button does is systemd's own choice: it
switches the box off in order, and the box stays off.

The rules these files follow are in `box/CLAUDE.md` under "The box as a system". The tests that
hold them to the programs and to each other are `box/crates/agent/tests/system.rs`, `disk.rs`,
`alone.rs`, `screen.rs` (the box's screen, run against stand-ins for what it calls),
`install.rs` (the installer, run against a made-up machine: its disks as the kernel tells
them, files for the disks themselves), `build_disk.rs` (`build.sh` against stand-ins for
mkosi, zstd, systemd-repart and rauc) and `new_system.rs` (the three scripts of a new system,
run on a made-up box):
`cargo test -p tinbox-agent --test system --test disk --test alone --test screen --test install --test build_disk --test new_system`.
