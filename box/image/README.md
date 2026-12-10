# box/image

The box as a system: a read-only Debian 13 that runs the player (the engine and the agent) as
services, with everything the player keeps on a data partition.

`mkosi.extra/` is what the image is given on top of Debian, as the box sees it from its root:

| File                                             | What it is                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| `usr/lib/systemd/system/tinbox-engine.service`   | The engine as a service: plays whatever else is down, never given up on |
| `usr/lib/systemd/system/tinbox-agent.service`    | The agent as a service, once the machine is a station's box             |
| `usr/lib/systemd/system-preset/80-tinbox.preset` | Both run from the first start                                           |
| `usr/lib/sysusers.d/tinbox.conf`                 | The user both run as                                                    |
| `usr/lib/tmpfiles.d/tinbox.conf`                 | The player's folders under `/var/lib/tinbox`                            |
| `usr/bin/tinbox-enrol`                           | A person's one step at the box: makes it a station's box                |

The two programs go to `/usr/lib/tinbox/`. The rules these files follow, and what is not there yet
(the image itself with mkosi, the sound server, system updates with RAUC), are in `box/CLAUDE.md`
under "The box as a system". The tests that hold them to the programs are
`box/crates/agent/tests/system.rs`: `cargo test -p tinbox-agent --test system`.
