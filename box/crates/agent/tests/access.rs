//! The way into a box from afar: the agent's side (`tinbox_agent::access`) and root's
//! (`usr/lib/tinbox/access`, its units and the box's SSH settings) held to each other on a
//! made-up box.
//!
//! The made-up box is a folder laid before `/var` and `/run`. `wg`, `ip`, `systemctl`,
//! `ssh-keygen` and `sshd` are stand-ins that write down what they were told and keep what
//! a real one would (the link, its peers, its addresses). Where the real `wg` and `sshd`
//! are on this machine they are asked too: a key `wg` makes is one the cloud takes, and
//! `sshd` takes the box's settings.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::{Command, Output},
};

use image::{in_tree, lines, one, read, settings};
use tinbox_agent::access::{AccessFolders, WANTED, wanted_text};
use tinbox_contract::box_v1::{AccessReply, Tunnel, TunnelGate, TunnelKey};
use tinbox_testkit::Scratch;

const SCRIPT: &str = "/usr/lib/tinbox/access";
const SSHD_CONFIG: &str = "/usr/lib/tinbox/sshd_config";
const KEY_UNIT: &str = "/usr/lib/systemd/system/tinbox-access-key.service";
const PATH_UNIT: &str = "/usr/lib/systemd/system/tinbox-access.path";
const SERVICE: &str = "/usr/lib/systemd/system/tinbox-access.service";
const SSH_UNIT: &str = "/usr/lib/systemd/system/tinbox-ssh.service";
const AGENT: &str = "/usr/lib/systemd/system/tinbox-agent.service";
const PRESET: &str = "/usr/lib/systemd/system-preset/80-tinbox.preset";

const PRIVATE: &str = "eM3qW5fmM0bPj3mZ3m4tJ3vT1x8j9WcU3Lr4jFfN3Ug=";
const PUBLIC: &str = "xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=";
const GATE: &str = "HIgo9xNzJMWLKASShiTqIybxZ0U3wGLiUeJ1PKf8ykw=";
const OTHER_GATE: &str = "9Rk2s0sHqzO3T6w8sdk8b5m2Ff3P5Wb9q7KXo0h4Hn0=";
const ADDRESS: &str = "fd5b:1f0e:7a3c:0:9c2e:41d7:a8f0:3b65";
const SUPPORT: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGkJ6Ex0oCq5DfZrgCmZ4T6bTzJ7mqtxJq5n0Zp8m3Qe support@tinbox";

fn program(path: &Path, script: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn said(output: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

/// What the cloud answers, with these keys and this gate.
fn reply(gate: &str, keys: &[&str]) -> AccessReply {
    AccessReply {
        tunnel: Some(Tunnel {
            address: ADDRESS.parse().unwrap(),
            gate: TunnelGate {
                public_key: gate.parse().unwrap(),
                endpoint: "203.0.113.7:51820".parse().unwrap(),
                address: "fd5b:1f0e:7a3c::1".parse().unwrap(),
            },
        }),
        ssh_keys: keys.iter().map(|key| key.parse().unwrap()).collect(),
    }
}

/// A made-up box. The stand-ins keep the tunnel as files under `net/`: `link` while it is
/// there, `peers` one a line, `addresses`; every call is a line of `calls`.
struct Box_ {
    scratch: Scratch,
}

impl Box_ {
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(&format!("access-{name}")).unwrap();
        let bin = scratch.join("bin");
        let log = "printf '%s\\n' \"$(basename \"$0\") $*\" >>\"$TEST_ROOT/calls\"";
        program(
            &bin.join("wg"),
            &format!(
                "{log}\nnet=$TEST_ROOT/net\n\
                 case $1 in\n\
                 genkey) echo {PRIVATE} ;;\n\
                 pubkey) read -r key; [ \"$key\" = {PRIVATE} ] && echo {PUBLIC} ;;\n\
                 show) cat \"$net/peers\" 2>/dev/null ;;\n\
                 set) [ -e \"$net/link\" ] || exit 1\n\
                   shift 2\n\
                   while [ $# -gt 0 ]; do\n\
                     case $1 in\n\
                     peer) peer=$2; shift 2\n\
                       if [ \"${{1:-}}\" = remove ]; then grep -v \"^$peer\\$\" \"$net/peers\" >\"$net/p\"; mv \"$net/p\" \"$net/peers\"; shift\n\
                       else grep -q \"^$peer\\$\" \"$net/peers\" 2>/dev/null || echo \"$peer\" >>\"$net/peers\"; fi ;;\n\
                     *) shift 2 ;;\n\
                     esac\n\
                   done ;;\n\
                 esac"
            ),
        );
        program(
            &bin.join("ip"),
            &format!(
                "{log}\nnet=$TEST_ROOT/net\nmkdir -p \"$net\"\n\
                 case \"$*\" in\n\
                 'link show dev tinbox-tunnel') [ -e \"$net/link\" ] ;;\n\
                 'link add dev tinbox-tunnel type wireguard') : >\"$net/link\" ;;\n\
                 'link delete dev tinbox-tunnel') rm -f \"$net/link\" \"$net/peers\" \"$net/addresses\" ;;\n\
                 '-6 -o address show dev tinbox-tunnel scope global')\n\
                   while read -r a; do echo \"9: tinbox-tunnel inet6 $a scope global\"; done <\"$net/addresses\" 2>/dev/null ;;\n\
                 '-6 address delete '*) grep -v \"^$4\\$\" \"$net/addresses\" >\"$net/a\"; mv \"$net/a\" \"$net/addresses\" ;;\n\
                 '-6 address replace '*) grep -q \"^$4\\$\" \"$net/addresses\" 2>/dev/null || echo \"$4\" >>\"$net/addresses\" ;;\n\
                 esac"
            ),
        );
        program(&bin.join("systemctl"), log);
        program(
            &bin.join("ssh-keygen"),
            &format!(
                "{log}\nwhile [ $# -gt 0 ]; do [ \"$1\" = -f ] && file=$2; shift; done\n\
                 echo KEY >\"$file\""
            ),
        );
        program(
            &bin.join("sshd"),
            &format!("{log}\nprintf '%s\\n' \"$@\" >\"$TEST_ROOT/sshd.words\""),
        );
        for folder in ["var/lib/tinbox/access", "run"] {
            fs::create_dir_all(scratch.join(folder)).unwrap();
        }
        Self { scratch }
    }

    fn path(&self, path: &str) -> PathBuf {
        self.scratch.join(path.trim_start_matches('/'))
    }

    fn run(&self, word: &str) -> Output {
        let bin = self.scratch.join("bin");
        Command::new("sh")
            .arg(in_tree(SCRIPT))
            .arg(word)
            .env("TINBOX_ACCESS_ROOT", self.scratch.path())
            .env("TINBOX_SSHD", bin.join("sshd"))
            .env("TEST_ROOT", self.scratch.path())
            .env(
                "PATH",
                format!("{}:{}", bin.display(), std::env::var("PATH").unwrap()),
            )
            .output()
            .unwrap()
    }

    /// What the agent does with the cloud's answer, with its own code.
    fn agent_writes(&self, reply: &AccessReply) -> bool {
        let folders = AccessFolders::new(
            self.path("/var/lib/tinbox/tunnel/public"),
            self.path("/var/lib/tinbox/access"),
        );
        folders.write(&wanted_text(reply)).unwrap()
    }

    fn calls(&self) -> Vec<String> {
        fs::read_to_string(self.scratch.join("calls"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn forget_calls(&self) {
        let _ = fs::remove_file(self.scratch.join("calls"));
    }

    fn net(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.scratch.join("net").join(name)).ok()
    }
}

#[test]
fn root_makes_the_tunnel_s_key_once_and_the_agent_reads_its_public_half() {
    let machine = Box_::new("key");
    let made = machine.run("key");
    assert!(made.status.success(), "{}", said(&made));
    let private = machine.path("/var/lib/tinbox/tunnel/private");
    assert_eq!(read(&private).trim(), PRIVATE);
    assert_eq!(
        fs::metadata(&private).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let public = machine.path("/var/lib/tinbox/tunnel/public");
    assert_eq!(
        fs::metadata(&public).unwrap().permissions().mode() & 0o777,
        0o644
    );
    let folders = AccessFolders::new(&public, machine.path("/var/lib/tinbox/access"));
    assert_eq!(folders.key().unwrap().as_str(), PUBLIC);

    // A key that is there is kept: the box stays the same peer to the gate.
    machine.forget_calls();
    assert!(machine.run("key").status.success());
    assert_eq!(machine.calls(), Vec::<String>::new());
}

#[test]
fn a_key_made_by_the_real_wireguard_is_one_the_cloud_takes() {
    let Ok(private) = Command::new("wg").arg("genkey").output() else {
        assert!(
            std::env::var_os("TINBOX_REQUIRE_WG").is_none(),
            "wg is not on this machine"
        );
        eprintln!("skipped: wg is not on this machine");
        return;
    };
    let mut pubkey = Command::new("wg")
        .arg("pubkey")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(pubkey.stdin.as_mut().unwrap(), &private.stdout).unwrap();
    let public = String::from_utf8(pubkey.wait_with_output().unwrap().stdout).unwrap();
    assert!(public.trim().parse::<TunnelKey>().is_ok(), "{public}");
}

#[test]
fn what_the_agent_writes_becomes_a_tunnel_to_the_gate_and_ssh_on_it_alone() {
    let machine = Box_::new("apply");
    assert!(machine.run("key").status.success());
    assert!(machine.agent_writes(&reply(GATE, &[SUPPORT])));
    machine.forget_calls();
    let applied = machine.run("apply");
    assert!(applied.status.success(), "{}", said(&applied));
    assert!(
        said(&applied).contains("SSH listens there"),
        "{}",
        said(&applied)
    );

    let calls = machine.calls();
    assert!(
        calls.contains(&format!(
            "wg set tinbox-tunnel private-key {} peer {GATE} endpoint 203.0.113.7:51820 \
             allowed-ips fd5b:1f0e:7a3c::1/128 persistent-keepalive 25",
            machine.path("/var/lib/tinbox/tunnel/private").display()
        )),
        "{calls:#?}"
    );
    assert!(calls.contains(&"ip link set dev tinbox-tunnel up".to_owned()));
    assert!(
        calls.contains(&"ip -6 route replace fd5b:1f0e:7a3c::1/128 dev tinbox-tunnel".to_owned())
    );
    assert_eq!(machine.net("peers").unwrap(), format!("{GATE}\n"));
    assert_eq!(
        machine.net("addresses").unwrap(),
        format!("{ADDRESS}/128\n")
    );
    // The address is the box's at once, so SSH can listen on it.
    assert!(calls.contains(&format!(
        "ip -6 address replace {ADDRESS}/128 dev tinbox-tunnel nodad"
    )));

    // Who may log in: root's file, for SSH to read, and the address it listens on.
    let keys = machine.path("/run/tinbox-access/keys/root");
    assert_eq!(read(&keys), format!("{SUPPORT}\n"));
    assert_eq!(
        fs::metadata(&keys).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(
        read(&machine.path("/run/tinbox-access/listen")),
        format!("{ADDRESS}\n")
    );
    assert_eq!(
        calls.last().unwrap(),
        "systemctl restart tinbox-ssh.service"
    );

    // SSH: the box's own host key, made once, and the tunnel's address alone.
    let sshd = machine.run("sshd");
    assert!(sshd.status.success(), "{}", said(&sshd));
    assert_eq!(
        read(&machine.scratch.join("sshd.words"))
            .lines()
            .collect::<Vec<_>>(),
        [
            "-D",
            "-e",
            "-f",
            "/usr/lib/tinbox/sshd_config",
            "-o",
            &format!("ListenAddress=[{ADDRESS}]:22")
        ]
    );
    let host = machine.path("/var/lib/tinbox/ssh/ssh_host_ed25519_key");
    assert!(host.exists());
    machine.forget_calls();
    assert!(machine.run("sshd").status.success());
    assert!(
        !machine
            .calls()
            .iter()
            .any(|call| call.starts_with("ssh-keygen"))
    );

    // The same again changes nothing that is on: SSH goes on as it runs.
    machine.forget_calls();
    assert!(machine.run("apply").status.success());
    let again = machine.calls();
    assert_eq!(again.last().unwrap(), "systemctl start tinbox-ssh.service");
    assert!(!again.iter().any(|call| call.contains("link add")));
}

#[test]
fn a_new_gate_takes_the_old_one_s_place_and_a_key_taken_away_is_gone() {
    let machine = Box_::new("change");
    assert!(machine.run("key").status.success());
    machine.agent_writes(&reply(GATE, &[SUPPORT]));
    assert!(machine.run("apply").status.success());

    machine.agent_writes(&reply(OTHER_GATE, &[]));
    machine.forget_calls();
    let applied = machine.run("apply");
    assert!(applied.status.success(), "{}", said(&applied));
    assert_eq!(machine.net("peers").unwrap(), format!("{OTHER_GATE}\n"));
    assert!(
        machine
            .calls()
            .contains(&format!("wg set tinbox-tunnel peer {GATE} remove"))
    );
    // No key may log in: nothing in the file, and SSH does not run.
    assert_eq!(read(&machine.path("/run/tinbox-access/keys/root")), "");
    assert!(!machine.path("/run/tinbox-access/listen").exists());
    assert_eq!(
        machine.calls().last().unwrap(),
        "systemctl stop tinbox-ssh.service"
    );
}

#[test]
fn without_a_tunnel_or_without_a_word_from_the_agent_the_tunnel_is_closed() {
    for (name, wanted) in [("closed", Some("tinbox access 1\n")), ("none", None)] {
        let machine = Box_::new(name);
        assert!(machine.run("key").status.success());
        machine.agent_writes(&reply(GATE, &[SUPPORT]));
        assert!(machine.run("apply").status.success());
        let file = machine.path("/var/lib/tinbox/access").join(WANTED);
        match wanted {
            Some(text) => fs::write(&file, text).unwrap(),
            None => fs::remove_file(&file).unwrap(),
        }
        machine.forget_calls();
        let applied = machine.run("apply");
        assert!(applied.status.success(), "{}", said(&applied));
        assert!(
            said(&applied).contains("the tunnel is closed"),
            "{}",
            said(&applied)
        );
        assert_eq!(
            machine.calls(),
            [
                "systemctl stop tinbox-ssh.service",
                "ip link show dev tinbox-tunnel",
                "ip link delete dev tinbox-tunnel"
            ]
        );
        assert!(!machine.path("/run/tinbox-access").exists());
    }
}

#[test]
fn what_is_not_the_agent_s_words_changes_nothing() {
    let header = "tinbox access 1";
    let gate = format!("gate {GATE} 203.0.113.7:51820 fd5b:1f0e:7a3c::1");
    let address = format!("address {ADDRESS}");
    let bad = [
        // Another header, or none.
        format!("tinbox access 2\n{address}\n{gate}\n"),
        String::new(),
        // An address that is not one of the tunnels', or not an address.
        format!("{header}\naddress 10.0.0.1\n{gate}\n"),
        format!("{header}\naddress fd5b::1;reboot\n{gate}\n"),
        // A gate whose key, place or address is not one.
        format!("{header}\n{address}\ngate {GATE}x 203.0.113.7:51820 fd5b:1f0e:7a3c::1\n"),
        format!("{header}\n{address}\ngate {GATE} gate.example:51820 fd5b:1f0e:7a3c::1\n"),
        format!("{header}\n{address}\ngate {GATE} 203.0.113.7:51820 2001:db8::1\n"),
        // Two of what there is one of.
        format!("{header}\n{address}\n{address}\n{gate}\n"),
        // A key with options in front, of another kind, or with a name that is more.
        format!("{header}\n{address}\n{gate}\nssh command=\"reboot\" {SUPPORT}\n"),
        format!("{header}\n{address}\n{gate}\nssh ssh-dss AAAAB3NzaC1kc3MAAACBAP\n"),
        format!("{header}\n{address}\n{gate}\nssh {SUPPORT} and more\n"),
        format!(
            "{header}\n{address}\n{gate}\nssh ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA $(reboot)\n"
        ),
        // A word nobody knows.
        format!("{header}\n{address}\n{gate}\nlisten 0.0.0.0\n"),
    ];
    for (n, text) in bad.iter().enumerate() {
        let machine = Box_::new(&format!("bad-{n}"));
        assert!(machine.run("key").status.success());
        machine.agent_writes(&reply(GATE, &[SUPPORT]));
        assert!(machine.run("apply").status.success());
        let had = machine.net("peers");
        fs::write(machine.path("/var/lib/tinbox/access").join(WANTED), text).unwrap();
        machine.forget_calls();
        let applied = machine.run("apply");
        assert!(applied.status.success(), "{text:?}: {}", said(&applied));
        assert!(
            said(&applied).contains("nothing is changed"),
            "{text:?}: {}",
            said(&applied)
        );
        assert_eq!(machine.calls(), Vec::<String>::new(), "{text:?}");
        assert_eq!(machine.net("peers"), had);
        assert_eq!(
            read(&machine.path("/run/tinbox-access/keys/root")),
            format!("{SUPPORT}\n")
        );
    }

    // Nothing is read through a link the agent's user laid there.
    let machine = Box_::new("link");
    assert!(machine.run("key").status.success());
    let file = machine.path("/var/lib/tinbox/access").join(WANTED);
    symlink(machine.path("/var/lib/tinbox/tunnel/private"), &file).unwrap();
    machine.forget_calls();
    let applied = machine.run("apply");
    assert!(
        said(&applied).contains("nothing is changed"),
        "{}",
        said(&applied)
    );
    assert_eq!(machine.calls(), Vec::<String>::new());
}

#[test]
fn ssh_without_an_address_to_listen_on_does_not_start() {
    let machine = Box_::new("no-address");
    let sshd = machine.run("sshd");
    assert!(!sshd.status.success());
    assert!(said(&sshd).contains("no address"), "{}", said(&sshd));
    assert!(!machine.scratch.join("sshd.words").exists());
}

#[test]
fn the_units_hold_root_and_the_agent_to_the_same_files() {
    // The agent's command runs over several lines, each ending in a backslash.
    let unit = read(&in_tree(AGENT)).replace("\\\n", " ");
    let command: Vec<String> = unit
        .lines()
        .find_map(|line| line.strip_prefix("ExecStart="))
        .unwrap()
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    let told = |flag: &str| {
        let at = command.iter().position(|word| word == flag).unwrap();
        command[at + 1].clone()
    };
    assert_eq!(told("--access"), "/var/lib/tinbox/access");
    assert_eq!(told("--tunnel-key"), "/var/lib/tinbox/tunnel/public");
    let script = read(&in_tree(SCRIPT));
    assert!(script.contains("tunnel=$root/var/lib/tinbox/tunnel\n"));
    assert!(script.contains("wanted=$root/var/lib/tinbox/access/wanted\n"));

    // Root watches the file the agent writes, and puts it in place at every start too.
    let path = settings(&in_tree(PATH_UNIT), "Path");
    assert_eq!(one(&path, "PathChanged"), "/var/lib/tinbox/access/wanted");
    assert_eq!(one(&path, "Unit"), "tinbox-access.service");
    let service = settings(&in_tree(SERVICE), "Service");
    assert_eq!(one(&service, "ExecStart"), "/usr/lib/tinbox/access apply");
    assert_eq!(one(&service, "Type"), "oneshot");
    let key = settings(&in_tree(KEY_UNIT), "Service");
    assert_eq!(one(&key, "ExecStart"), "/usr/lib/tinbox/access key");
    // Before the agent, which reads the key.
    let key_unit = settings(&in_tree(KEY_UNIT), "Unit");
    assert_eq!(one(&key_unit, "Before"), "tinbox-agent.service");

    // SSH is root's to start and stop: never enabled, Debian's own never at all.
    let ssh = read(&in_tree(SSH_UNIT));
    assert!(!ssh.contains("[Install]"), "{ssh}");
    assert_eq!(
        one(&settings(&in_tree(SSH_UNIT), "Service"), "ExecStart"),
        "/usr/lib/tinbox/access sshd"
    );
    let preset = read(&in_tree(PRESET));
    let preset = lines(&preset);
    for line in [
        "enable tinbox-access-key.service",
        "enable tinbox-access.service",
        "enable tinbox-access.path",
        "disable ssh.service",
        "disable ssh.socket",
    ] {
        assert!(preset.contains(&line), "{line}");
    }
    assert!(!preset.iter().any(|line| line.contains("tinbox-ssh")));
}

#[test]
fn ssh_lets_in_root_with_a_listed_key_and_nothing_else() {
    let config = read(&in_tree(SSHD_CONFIG));
    let said: Vec<(&str, &str)> = lines(&config)
        .iter()
        .map(|line| line.split_once(' ').unwrap())
        .collect();
    let value = |key: &str| {
        let found: Vec<&str> = said
            .iter()
            .filter(|(k, _)| *k == key)
            .map(|(_, v)| *v)
            .collect();
        assert_eq!(found.len(), 1, "{key}");
        found[0]
    };
    assert_eq!(value("AuthorizedKeysFile"), "/run/tinbox-access/keys/%u");
    assert_eq!(value("HostKey"), "/var/lib/tinbox/ssh/ssh_host_ed25519_key");
    assert_eq!(value("AllowUsers"), "root");
    assert_eq!(value("PermitRootLogin"), "prohibit-password");
    for key in [
        "PasswordAuthentication",
        "KbdInteractiveAuthentication",
        "UsePAM",
        "AllowTcpForwarding",
        "AllowAgentForwarding",
        "PermitTunnel",
        "X11Forwarding",
    ] {
        assert_eq!(value(key), "no", "{key}");
    }
    // It names no address: only the one the script gives it.
    assert!(!said.iter().any(|(key, _)| *key == "ListenAddress"));

    // And the real sshd, where there is one, takes it.
    let sshd = Path::new("/usr/sbin/sshd");
    if !sshd.exists() {
        eprintln!("skipped: no sshd on this machine");
        return;
    }
    let scratch = Scratch::new("access-sshd").unwrap();
    let host = scratch.join("host");
    let made = Command::new("ssh-keygen")
        .args(["-q", "-t", "ed25519", "-N", "", "-f"])
        .arg(&host)
        .output()
        .unwrap();
    assert!(made.status.success());
    let tried = scratch.join("sshd_config");
    fs::write(
        &tried,
        config.replace(
            "/var/lib/tinbox/ssh/ssh_host_ed25519_key",
            host.to_str().unwrap(),
        ),
    )
    .unwrap();
    let checked = Command::new(sshd)
        .arg("-t")
        .arg("-f")
        .arg(&tried)
        .args([
            "-o",
            "ListenAddress=[fd5b:1f0e:7a3c:0:9c2e:41d7:a8f0:3b65]:22",
        ])
        .output()
        .unwrap();
    let words = String::from_utf8_lossy(&checked.stderr);
    // Only root may run it whole; anybody else hears about the folder sshd wants.
    assert!(
        checked.status.success() || words.contains("privilege separation"),
        "{words}"
    );
}

#[test]
fn the_image_brings_wireguard_and_ssh_and_no_host_key_of_its_own() {
    let recipe = read(&image::image("mkosi.conf"));
    for package in ["wireguard-tools", "openssh-server"] {
        assert!(
            recipe.lines().any(|line| line.trim() == package),
            "{package}"
        );
    }
    let finalize = read(&image::image("mkosi.finalize.chroot"));
    assert!(finalize.contains("rm -f /etc/ssh/ssh_host_*"));
}
