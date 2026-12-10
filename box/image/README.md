# box/image

The box as a system: Debian 13 with a sound server, which runs the player (the engine and the
agent) as services, with everything the player keeps on a data partition.

`mkosi.conf` is the recipe mkosi builds the system from. `mkosi.extra/` is what the system is
given on top of Debian, as the box sees it from its root:

| File                                                      | What it is                                                              |
| --------------------------------------------------------- | ----------------------------------------------------------------------- |
| `usr/lib/systemd/system/tinbox-engine.service`            | The engine as a service: plays whatever else is down, never given up on |
| `usr/lib/systemd/system/tinbox-agent.service`             | The agent as a service, once the machine is a station's box             |
| `usr/lib/systemd/system/tinbox-sound.socket`              | Where the engine finds the sound server, held by systemd                |
| `usr/lib/systemd/system/tinbox-sound.service`             | The sound server (PipeWire) the engine plays into                       |
| `usr/lib/systemd/system/tinbox-sound-session.service`     | Its session (WirePlumber): connects what plays to the sound card        |
| `usr/lib/systemd/system-preset/80-tinbox.preset`          | All of them run from the first start                                    |
| `usr/lib/sysusers.d/tinbox.conf`                          | The user they run as                                                    |
| `usr/lib/tmpfiles.d/tinbox.conf`                          | The player's folders under `/var/lib/tinbox`, the sound server's socket |
| `usr/share/pipewire/pipewire.conf.d/50-tinbox.conf`       | 48 kHz only, and a silent sink for when no sound card is there          |
| `usr/share/wireplumber/wireplumber.conf.d/50-tinbox.conf` | The session without a desktop, and with nothing remembered              |
| `usr/bin/tinbox-enrol`                                    | A person's one step at the box: makes it a station's box                |

The two programs go to `/usr/lib/tinbox/`.

## Trying it

```
cargo build --release --locked -p tinbox-agent -p tinbox-engine
box/image/try.sh
```

builds the system with the two programs in it, starts it as a container (`systemd-nspawn`) and
lets it run `test/startup-test` on itself: the services come up, the engine plays a tone into the
sound server and the tone arrives, an engine that is killed and a sound server that hangs are
back by themselves, a stop leaves nothing on air. It needs mkosi 26 or newer, `systemd-nspawn`
and root, and reaches Debian's archive; what follows the script's name goes to mkosi (a mirror,
for one). CI's job "Box" runs it for every change. `test/` is given to a system that is being
tried and never to a box.

Today mkosi makes a tree of files. What a box needs to start from its own disk (partitions, a
kernel, a boot loader, a root that is read-only) and system updates (RAUC) are to come.

The rules these files follow are in `box/CLAUDE.md` under "The box as a system". The tests that
hold them to the programs are `box/crates/agent/tests/system.rs`:
`cargo test -p tinbox-agent --test system`.
