# box/image

The box as a system: Debian 13 with a kernel and a sound server, which runs the player (the
engine and the agent) as services, as a disk a machine starts from by itself.

`mkosi.conf` is the recipe mkosi builds the disk from (`mkosi.conf.d/` names the kernel).
`mkosi.extra/` is what the system is given on top of Debian, as the box sees it from its root.
`mkosi.finalize.chroot` is the build's last step inside the system: the initrd, the kernel
under one name, GRUB as one file.

## The disk

| Partition     | Size         | What it holds                                                                   |
| ------------- | ------------ | ------------------------------------------------------------------------------- |
| `tinbox-esp`  | 512 MiB      | What the firmware starts: GRUB, `grub.cfg`, and what GRUB remembers (`grubenv`) |
| `system-a`    | 4 GiB        | A whole system but `/var`, with its own kernel and initrd. Mounted read-only    |
| `system-b`    | 4 GiB        | The place of the next system. Empty until an update is written there            |
| `tinbox-data` | all the rest | `/var`: everything the box keeps from one start, and one system, to the next    |

- The firmware starts GRUB (`EFI/BOOT/BOOTX64.EFI`, the name every UEFI machine looks for, so
  nothing has to be set in the firmware). GRUB picks a system by the order kept in `grubenv`,
  A first, and reads from the chosen system's own partition how that system is started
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
- The machine's own watchdog (a timer in its hardware) starts the machine again when the whole
  system gave no sign of life for half a minute. A program that hangs is its own service's
  business and is back long before that.
- A start that cannot go on (the data partition cannot be used, say) does not ask for a
  password: the box says what failed, on the screen and the serial port, and starts again after
  half a minute, for as long as it takes.

## What the system is given

| File                                                                        | What it is                                                              |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `usr/lib/systemd/system/tinbox-engine.service`                              | The engine as a service: plays whatever else is down, never given up on |
| `usr/lib/systemd/system/tinbox-agent.service`                               | The agent as a service, once the machine is a station's box             |
| `usr/lib/systemd/system/tinbox-sound.socket`                                | Where the engine finds the sound server, held by systemd                |
| `usr/lib/systemd/system/tinbox-sound.service`                               | The sound server (PipeWire) the engine plays into                       |
| `usr/lib/systemd/system/tinbox-sound-session.service`                       | Its session (WirePlumber): connects what plays to the sound card        |
| `usr/lib/systemd/system-preset/80-tinbox.preset`                            | All of them run from the first start; Debian's own renewing is off      |
| `usr/lib/sysusers.d/tinbox.conf`                                            | The user they run as                                                    |
| `usr/lib/tmpfiles.d/tinbox.conf`                                            | The player's folders under `/var/lib/tinbox`, the sound server's socket |
| `usr/share/pipewire/pipewire.conf.d/50-tinbox.conf`                         | 48 kHz only, and a silent sink for when no sound card is there          |
| `usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf`                   | The session without a desktop, and with nothing remembered              |
| `usr/bin/tinbox-enrol`                                                      | A person's one step at the box: makes it a station's box                |
| `usr/lib/repart.d/*.conf`                                                   | The disk's four partitions                                              |
| `usr/lib/tinbox/esp/EFI/BOOT/grub.cfg`                                      | GRUB's choice between the two systems (the first partition's content)   |
| `usr/lib/tinbox/boot/start.cfg`                                             | How this system is started: its kernel and what the kernel is told      |
| `usr/share/initramfs-tools/scripts/local-bottom/tinbox-machine-id`          | The initrd's step that gives the box its name                           |
| `usr/share/initramfs-tools/conf.d/tinbox.conf`                              | An initrd for a machine that is not known when it is built              |
| `etc/fstab`                                                                 | `/var` is the data partition                                            |
| `usr/lib/systemd/journald.conf.d/50-tinbox.conf`                            | The log is kept, and has an end                                         |
| `usr/lib/systemd/system/systemd-growfs@var.service.d/`                      | The data partition's file system grows after its partition              |
| `usr/lib/systemd/network/80-tinbox-wired.network`                           | Every wired card asks the station's network for an address              |
| `usr/lib/systemd/resolved.conf.d/50-tinbox.conf`, `etc/resolv.conf`         | Names are asked of the name servers the network gave                    |
| `etc/systemd/system/systemd-networkd-wait-online.service`                   | A link to nowhere: nothing waits for the network                        |
| `etc/chrony/chrony.conf`, `usr/lib/tmpfiles.d/tinbox-clock.conf`            | The clock, and where it remembers how fast this machine's runs          |
| `usr/lib/systemd/system.conf.d/50-tinbox.conf`                              | The machine's own watchdog: half a minute                               |
| `usr/lib/systemd/system/tinbox-watchdog.service`                            | Asks for the watchdog's driver by name                                  |
| `usr/lib/systemd/system/emergency.service.d/`, `usr/lib/tinbox/start-again` | A start that cannot go on says why and starts again                     |

The two programs go to `/usr/lib/tinbox/`. The build writes what the system is made of to
`/usr/lib/tinbox/packages`.

## Trying it

```
cargo build --release --locked -p tinbox-agent -p tinbox-engine
box/image/try.sh
```

builds the disk with the two programs in it and switches a virtual machine with that disk on
four times. The first two starts run `test/startup-test` on the started system: the disk is as
told above, the network gave an address and the clock asks its time servers, the services come
up, the engine plays a tone into the sound server and the tone arrives, an engine that is killed
and a sound server that hangs are back by themselves, a stop leaves nothing on air. After the
first start the power is cut with everything running; the second start must find the box's name,
its log and what went on air as they were. Then the test makes the whole system hang: the
machine's watchdog starts it again, and the test finds that it did. The third start is from a
copy of the disk with nothing on its system partition: GRUB says so and starts the machine
again. The fourth is from the disk with nothing on its data partition: the system says that its
start cannot go on, and starts the machine again.

It needs mkosi 26 or newer (with `systemd-repart`, `mtools` and the mkfs tools),
`qemu-system-x86_64` with OVMF, `sfdisk`, and root for mkosi, and reaches Debian's archive. It
is quick where `/dev/kvm` can be used and takes some eight minutes where it cannot. CI's job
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

A disk for a real box (today only the trial lays the two programs in), who logs in at the
console, a way in from outside (SSH, WireGuard), an address that is set by hand for a station
without DHCP, system updates (RAUC, which writes the next system to `system-b` and has GRUB
count its tries), Secure Boot, and a seal on the system partition (dm-verity): a system
partition is not checked for damage when it is started. A box whose data partition is lost for
good starts again once a minute and says why; nothing makes it a new one.

The rules these files follow are in `box/CLAUDE.md` under "The box as a system". The tests that
hold them to the programs and to each other are `box/crates/agent/tests/system.rs`, `disk.rs`
and `alone.rs`: `cargo test -p tinbox-agent --test system --test disk --test alone`.
