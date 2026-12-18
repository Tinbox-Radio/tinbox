//! Reaching the box from afar: a tunnel to Tinbox's gate, and who may log in through it.
//!
//! A box sits behind the station's router, so nobody can call it. Root keeps a `WireGuard` tunnel
//! open from the box to the gate instead, and the box's SSH listens only in that tunnel
//! (`/usr/lib/tinbox/access` in the box's image). Root made the tunnel's key itself; the agent
//! only reads its public half ([`AccessFolders::key`]), sends it to the cloud every few
//! minutes ([`Cloud::access`]), and writes down what the cloud answered for root to put in place
//! ([`AccessFolders::write`]): the tunnel's address, the gate, and the keys that may log in.
//!
//! What the agent writes is a few lines of words root reads with nothing but a shell
//! ([`wanted_text`]); a cloud that says nothing changed changes nothing on disk, so root is
//! only woken for a change. When the cloud says there is no tunnel (it has no gate) the file
//! says so, and root closes the tunnel and stops SSH. When the cloud cannot be asked, or does
//! not know the question (an older cloud), what root has stays as it is: a box that is cut off
//! keeps the way in it had, for whenever the line comes back.

use std::{
    convert::Infallible,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use chrono::{DateTime, Utc};
use tinbox_contract::box_v1::{AccessReply, AccessRequest, TunnelKey};

use crate::{
    cloud::{Cloud, CloudError},
    session::Session,
};

/// How often the box asks how it is reached: a key taken away is gone from the box this long
/// after, at most.
pub const ASK_EVERY: Duration = Duration::from_mins(5);
/// After a question that got no answer, or while root has made no key yet.
pub const AGAIN_AFTER: Duration = Duration::from_mins(1);
/// The file the agent writes in its access folder, and root reads.
pub const WANTED: &str = "wanted";
/// The first line of that file: what it is, and which way it is written.
pub const HEADER: &str = "tinbox access 1";

/// Where the agent reads the tunnel's public key, and where it writes what root is to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessFolders {
    /// The tunnel's public key, as root's `wg pubkey` wrote it.
    key: PathBuf,
    /// The agent's own folder for it, which root reads.
    folder: PathBuf,
}

impl AccessFolders {
    pub fn new(key: impl Into<PathBuf>, folder: impl Into<PathBuf>) -> Self {
        Self {
            key: key.into(),
            folder: folder.into(),
        }
    }

    /// The tunnel's public key, or `None` while root has not made one (or it is not one).
    #[must_use]
    pub fn key(&self) -> Option<TunnelKey> {
        let text = fs::read_to_string(&self.key).ok()?;
        text.trim().parse().ok()
    }

    /// Writes `text` for root, whole or not at all. False when the file says that already, and
    /// then nothing is touched.
    pub fn write(&self, text: &str) -> io::Result<bool> {
        let path = self.folder.join(WANTED);
        if fs::read_to_string(&path).is_ok_and(|was| was == text) {
            return Ok(false);
        }
        let new = self.folder.join(format!("{WANTED}.new"));
        {
            let mut file = fs::File::create(&new)?;
            file.write_all(text.as_bytes())?;
            file.sync_all()?;
        }
        fs::rename(&new, &path)?;
        Ok(true)
    }

    /// The folder the agent writes in.
    #[must_use]
    pub fn folder(&self) -> &Path {
        &self.folder
    }

    /// The file the tunnel's public key is read from.
    #[must_use]
    pub fn key_path(&self) -> &Path {
        &self.key
    }
}

/// What root is to put in place, as root reads it: the header, then `address <ours>`,
/// `gate <key> <endpoint> <address>` and a line `ssh <key>` per key that may log in. Without a
/// tunnel there is the header alone: no tunnel and no SSH.
#[must_use]
pub fn wanted_text(reply: &AccessReply) -> String {
    let mut lines = vec![HEADER.to_owned()];
    if let Some(tunnel) = &reply.tunnel {
        lines.push(format!("address {}", tunnel.address.as_str()));
        lines.push(format!(
            "gate {} {} {}",
            tunnel.gate.public_key.as_str(),
            tunnel.gate.endpoint.as_str(),
            tunnel.gate.address.as_str()
        ));
        lines.extend(
            reply
                .ssh_keys
                .iter()
                .map(|key| format!("ssh {}", key.as_str())),
        );
    }
    let mut text = lines.join("\n");
    text.push('\n');
    text
}

/// What went wrong last, said once until it changes or goes well.
#[derive(Debug, Default)]
struct SaidOnce(Option<String>);

impl SaidOnce {
    fn say(&mut self, out: &mut dyn Write, what: String) -> io::Result<()> {
        if self.0.as_ref() != Some(&what) {
            writeln!(out, "{what}")?;
            self.0 = Some(what);
        }
        Ok(())
    }

    fn clear(&mut self) {
        self.0 = None;
    }
}

/// How one round went, in words for the box's log, or `None` when there is nothing new to say.
fn said_of(reply: &AccessReply) -> String {
    match &reply.tunnel {
        Some(tunnel) => format!(
            "access: a tunnel as {} to the gate at {}, {} key(s) may log in",
            tunnel.address.as_str(),
            tunnel.gate.endpoint.as_str(),
            reply.ssh_keys.len()
        ),
        None => "access: the cloud has no gate; no tunnel and no SSH".to_owned(),
    }
}

/// Asks how the box is reached, now and every [`ASK_EVERY`], and writes it down for root when
/// it changed. Ends only when its output cannot be written.
pub async fn keep_access<C: Cloud>(
    session: &mut Session<C>,
    folders: &AccessFolders,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<Infallible> {
    // What went wrong last, said once until it changes or goes well.
    let mut said = SaidOnce::default();
    loop {
        let Some(key) = folders.key() else {
            said.say(out, "access: the tunnel has no key yet".to_owned())?;
            tokio::time::sleep(AGAIN_AFTER).await;
            continue;
        };
        let request = AccessRequest { tunnel_key: key };
        let wait = match session
            .ask(wall(), async |cloud, token| {
                cloud.access(token, &request).await
            })
            .await
        {
            Ok(reply) => match folders.write(&wanted_text(&reply)) {
                Ok(true) => {
                    writeln!(out, "{}", said_of(&reply))?;
                    said.clear();
                    ASK_EVERY
                }
                Ok(false) => {
                    said.clear();
                    ASK_EVERY
                }
                Err(e) => {
                    said.say(
                        out,
                        format!(
                            "access: {} cannot be written: {e}",
                            folders.folder().join(WANTED).display()
                        ),
                    )?;
                    AGAIN_AFTER
                }
            },
            Err(CloudError::Refused { status: 404, .. }) => {
                said.say(
                    out,
                    "access: the cloud offers no way in from afar".to_owned(),
                )?;
                ASK_EVERY
            }
            Err(e) => {
                said.say(
                    out,
                    format!("access: {e}; asked again in {} s", AGAIN_AFTER.as_secs()),
                )?;
                AGAIN_AFTER
            }
        };
        tokio::time::sleep(wait).await;
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "tests")]

    use tinbox_contract::box_v1::{AccessReply, Tunnel, TunnelGate};
    use tinbox_testkit::Scratch;

    use super::*;
    use crate::testing::{FakeCloud, Fault, t0};

    const KEY: &str = "xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=";
    const GATE: &str = "HIgo9xNzJMWLKASShiTqIybxZ0U3wGLiUeJ1PKf8ykw=";
    const SUPPORT: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGkJ6Ex0oCq5DfZrgCmZ4T6bTzJ7mqtxJq5n0Zp8m3Qe support@tinbox";

    fn reply(keys: &[&str]) -> AccessReply {
        AccessReply {
            tunnel: Some(Tunnel {
                address: "fd5b:1f0e:7a3c:0:9c2e:41d7:a8f0:3b65".parse().unwrap(),
                gate: TunnelGate {
                    public_key: GATE.parse().unwrap(),
                    endpoint: "203.0.113.7:51820".parse().unwrap(),
                    address: "fd5b:1f0e:7a3c::1".parse().unwrap(),
                },
            }),
            ssh_keys: keys.iter().map(|key| key.parse().unwrap()).collect(),
        }
    }

    struct Rig {
        cloud: FakeCloud,
        session: Session<FakeCloud>,
        folders: AccessFolders,
        scratch: Scratch,
    }

    fn rig(name: &str, key: bool) -> Rig {
        let (cloud, identity) = FakeCloud::with_box();
        let session = Session::new(cloud.clone(), identity);
        let scratch = Scratch::new(&format!("access-{name}")).unwrap();
        let folder = scratch.path().join("access");
        fs::create_dir_all(&folder).unwrap();
        if key {
            fs::write(scratch.path().join("public"), format!("{KEY}\n")).unwrap();
        }
        let folders = AccessFolders::new(scratch.path().join("public"), folder);
        Rig {
            cloud,
            session,
            folders,
            scratch,
        }
    }

    impl Rig {
        /// Runs the access side for `secs` seconds of the paused clock, and says what it printed.
        async fn run_for(&mut self, secs: u64) -> Vec<String> {
            let mut out = Vec::new();
            let started = tokio::time::Instant::now();
            let wall = || t0() + started.elapsed();
            tokio::select! {
                ended = keep_access(&mut self.session, &self.folders, &wall, &mut out) => match ended {
                    Err(e) => panic!("{e}"),
                },
                () = tokio::time::sleep(Duration::from_secs(secs)) => {}
            }
            String::from_utf8(out)
                .unwrap()
                .lines()
                .map(str::to_owned)
                .collect()
        }

        fn wanted(&self) -> Option<String> {
            fs::read_to_string(self.scratch.path().join("access").join(WANTED)).ok()
        }

        fn asked(&self) -> usize {
            self.cloud
                .calls()
                .iter()
                .filter(|call| call.starts_with("access "))
                .count()
        }
    }

    #[test]
    fn what_root_reads_is_a_line_per_thing_and_nothing_without_a_tunnel() {
        assert_eq!(
            wanted_text(&reply(&[SUPPORT])),
            format!(
                "tinbox access 1\naddress fd5b:1f0e:7a3c:0:9c2e:41d7:a8f0:3b65\n\
                 gate {GATE} 203.0.113.7:51820 fd5b:1f0e:7a3c::1\nssh {SUPPORT}\n"
            )
        );
        let none = AccessReply {
            tunnel: None,
            ssh_keys: vec![SUPPORT.parse().unwrap()],
        };
        assert_eq!(wanted_text(&none), "tinbox access 1\n");
    }

    #[tokio::test(start_paused = true)]
    async fn the_box_sends_its_key_and_writes_down_its_tunnel_once_until_it_changes() {
        let mut rig = rig("once", true);
        rig.cloud.inner().access = Some(reply(&[SUPPORT]));
        let said = rig.run_for(11 * 60).await;
        assert_eq!(
            said,
            [
                "access: a tunnel as fd5b:1f0e:7a3c:0:9c2e:41d7:a8f0:3b65 to the gate at \
              203.0.113.7:51820, 1 key(s) may log in"
            ]
        );
        // At once, after five minutes and after ten.
        assert_eq!(rig.asked(), 3);
        assert_eq!(rig.cloud.inner().tunnel_keys, [KEY, KEY, KEY]);
        assert_eq!(rig.wanted().unwrap(), wanted_text(&reply(&[SUPPORT])));

        // A key taken away is gone at the next ask.
        rig.cloud.inner().access = Some(reply(&[]));
        let said = rig.run_for(60).await;
        assert_eq!(said.len(), 1, "{said:?}");
        assert!(!rig.wanted().unwrap().contains("ssh "));
    }

    #[tokio::test(start_paused = true)]
    async fn without_a_gate_the_file_says_there_is_no_tunnel() {
        let mut rig = rig("no-gate", true);
        rig.cloud.inner().access = Some(AccessReply {
            tunnel: None,
            ssh_keys: vec![],
        });
        let said = rig.run_for(10).await;
        assert_eq!(
            said,
            ["access: the cloud has no gate; no tunnel and no SSH"]
        );
        assert_eq!(rig.wanted().unwrap(), "tinbox access 1\n");
    }

    #[tokio::test(start_paused = true)]
    async fn before_root_made_a_key_nothing_is_asked() {
        let mut rig = rig("no-key", false);
        rig.cloud.inner().access = Some(reply(&[SUPPORT]));
        let said = rig.run_for(150).await;
        assert_eq!(said, ["access: the tunnel has no key yet"]);
        assert_eq!(rig.asked(), 0);
        assert_eq!(rig.wanted(), None);

        // Once it is there, it is sent within a minute.
        fs::write(rig.scratch.path().join("public"), KEY).unwrap();
        rig.run_for(61).await;
        assert_eq!(rig.asked(), 1);
        assert!(rig.wanted().is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn a_cloud_that_cannot_be_asked_or_offers_nothing_leaves_what_root_has() {
        let mut rig = rig("cut-off", true);
        rig.cloud.inner().access = Some(reply(&[SUPPORT]));
        rig.run_for(10).await;
        let had = rig.wanted().unwrap();

        // An older cloud: 404, said once, asked again every five minutes.
        rig.cloud.inner().access = None;
        let said = rig.run_for(11 * 60).await;
        assert_eq!(said, ["access: the cloud offers no way in from afar"]);
        assert_eq!(rig.wanted().unwrap(), had);

        // No line: said once, asked again every minute.
        rig.cloud.inner().access = Some(reply(&[]));
        for _ in 0..3 {
            rig.cloud.fail("access", Fault::Unreachable);
        }
        let before = rig.asked();
        let said = rig.run_for(150).await;
        assert_eq!(
            said,
            ["access: the cloud cannot be reached: no connection; asked again in 60 s"]
        );
        assert_eq!(rig.asked() - before, 3);
        assert_eq!(rig.wanted().unwrap(), had);
    }
}
