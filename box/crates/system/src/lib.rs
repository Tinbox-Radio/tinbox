//! What a program of the box says to the system that runs it.
//!
//! On the box the engine and the agent are services of systemd. A service of the kind
//! `notify` tells systemd three things, each a short text sent to the socket systemd names
//! in the service's environment (`sd_notify(3)`):
//!
//! - that it has started (`READY=1`), so that `systemctl start` knows when it runs;
//! - that it is still going (`WATCHDOG=1`), at least as often as the unit's `WatchdogSec`
//!   asks: a service that goes quiet is ended and started again;
//! - that it is stopping (`STOPPING=1`).
//!
//! [`Supervisor`] is that socket. A program that was started by hand has nobody to tell,
//! and every call does nothing. Nothing here waits: a message that finds no room is not
//! sent, and the next one says the same.

use std::{
    env,
    ffi::{OsStr, OsString},
    fmt, io,
    os::{
        linux::net::SocketAddrExt,
        unix::{
            ffi::OsStrExt,
            net::{SocketAddr, UnixDatagram},
        },
    },
    time::Duration,
};

/// Where systemd says its socket is.
pub const NOTIFY_SOCKET: &str = "NOTIFY_SOCKET";
/// How long systemd waits for a sign of life, in microseconds.
pub const WATCHDOG_USEC: &str = "WATCHDOG_USEC";
/// Whose sign of life it waits for.
pub const WATCHDOG_PID: &str = "WATCHDOG_PID";

/// The program has started.
pub const READY: &str = "READY=1";
/// The program is still going.
pub const ALIVE: &str = "WATCHDOG=1";
/// The program is stopping.
pub const STOPPING: &str = "STOPPING=1";

/// What systemd puts in a service's environment for [`Supervisor`]. A program that starts
/// other programs keeps these from them: they are meant for the service alone.
pub const ENVIRONMENT: [&str; 3] = [NOTIFY_SOCKET, WATCHDOG_USEC, WATCHDOG_PID];

/// The system that started this program and watches it, if there is one.
pub struct Supervisor {
    line: Option<(UnixDatagram, SocketAddr)>,
    watchdog: Option<Duration>,
}

impl fmt::Debug for Supervisor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Supervisor")
            .field("listens", &self.listens())
            .field("watchdog", &self.watchdog)
            .finish_non_exhaustive()
    }
}

impl Supervisor {
    /// Nobody to tell.
    #[must_use]
    pub const fn none() -> Self {
        Self {
            line: None,
            watchdog: None,
        }
    }

    /// The supervisor this process was started by, read from its environment.
    #[must_use]
    pub fn from_env() -> Self {
        let text = |name: &str| env::var(name).ok();
        Self::new(
            env::var_os(NOTIFY_SOCKET).as_deref(),
            text(WATCHDOG_USEC).as_deref(),
            text(WATCHDOG_PID).as_deref(),
            std::process::id(),
        )
    }

    /// From the three things systemd puts in the environment, for the process `pid`.
    ///
    /// `socket` is a path, or `@` and a name for a socket that has no file. Anything else
    /// (also a socket that cannot be made) is nobody to tell. The watchdog counts only
    /// when it is meant for this process: `watchdog_pid` is absent or is `pid`.
    #[must_use]
    pub fn new(
        socket: Option<&OsStr>,
        watchdog_usec: Option<&str>,
        watchdog_pid: Option<&str>,
        pid: u32,
    ) -> Self {
        let line = socket.and_then(|name| {
            let address = address(name)?;
            let socket = UnixDatagram::unbound().ok()?;
            socket.set_nonblocking(true).ok()?;
            Some((socket, address))
        });
        let for_this = watchdog_pid.is_none_or(|text| text.parse() == Ok(pid));
        let watchdog = watchdog_usec
            .filter(|_| line.is_some() && for_this)
            .and_then(|text| text.parse::<u64>().ok())
            .filter(|usec| *usec > 0)
            .map(Duration::from_micros);
        Self { line, watchdog }
    }

    /// There is somebody to tell.
    #[must_use]
    pub const fn listens(&self) -> bool {
        self.line.is_some()
    }

    /// How often [`alive`](Self::alive) is to be said: twice in the time the supervisor
    /// waits, so that one message late or lost changes nothing. `None`: it does not wait
    /// for any.
    #[must_use]
    pub fn alive_every(&self) -> Option<Duration> {
        self.watchdog.map(|wait| wait / 2)
    }

    /// The program has started and does its work.
    pub fn ready(&self) {
        let _ = self.tell(READY);
    }

    /// The program is still going.
    pub fn alive(&self) {
        let _ = self.tell(ALIVE);
    }

    /// The program is stopping, because it was told to.
    pub fn stopping(&self) {
        let _ = self.tell(STOPPING);
    }

    /// Sends one message. False when there is nobody to tell or it could not be sent:
    /// a program does nothing about either, and the next message says as much.
    #[must_use]
    pub fn tell(&self, message: &str) -> bool {
        let Some((socket, address)) = &self.line else {
            return false;
        };
        sent(socket.send_to_addr(message.as_bytes(), address), message)
    }
}

/// A message is sent when all of it went.
fn sent(outcome: io::Result<usize>, message: &str) -> bool {
    outcome.is_ok_and(|bytes| bytes == message.len())
}

/// The socket's address as systemd writes it.
fn address(name: &OsStr) -> Option<SocketAddr> {
    let bytes = name.as_bytes();
    match bytes.first()? {
        b'/' => SocketAddr::from_pathname(name).ok(),
        b'@' => SocketAddr::from_abstract_name(&bytes[1..]).ok(),
        _ => None,
    }
}

/// What a supervisor heard, for tests: a socket to be told on, with its name as systemd
/// would put it in the environment.
#[derive(Debug)]
pub struct Listener {
    socket: UnixDatagram,
    name: OsString,
}

impl Listener {
    /// Listens at a path. The file is the caller's to remove.
    pub fn at(path: impl AsRef<std::path::Path>) -> io::Result<Self> {
        let socket = UnixDatagram::bind(path.as_ref())?;
        Ok(Self {
            socket,
            name: path.as_ref().as_os_str().to_owned(),
        })
    }

    /// The value of [`NOTIFY_SOCKET`] for a program that is to tell this listener.
    #[must_use]
    pub fn name(&self) -> &OsStr {
        &self.name
    }

    /// The next message, waited for `wait` at most. `None` when none came in that time.
    pub fn next(&self, wait: Duration) -> io::Result<Option<String>> {
        self.socket.set_read_timeout(Some(wait))?;
        let mut bytes = [0_u8; 512];
        match self.socket.recv(&mut bytes) {
            Ok(got) => Ok(Some(String::from_utf8_lossy(&bytes[..got]).into_owned())),
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "tests report problems by panicking")]

    use super::*;
    use tinbox_testkit::Scratch;

    const SOON: Duration = Duration::from_secs(2);

    fn told(listener: &Listener) -> String {
        listener.next(SOON).unwrap().unwrap()
    }

    #[test]
    fn the_three_messages_arrive_as_systemd_reads_them() {
        let scratch = Scratch::new("system-notify").unwrap();
        let listener = Listener::at(scratch.join("notify")).unwrap();
        let supervisor = Supervisor::new(Some(listener.name()), None, None, 7);
        assert!(supervisor.listens());

        supervisor.ready();
        assert_eq!(told(&listener), "READY=1");
        supervisor.alive();
        assert_eq!(told(&listener), "WATCHDOG=1");
        supervisor.stopping();
        assert_eq!(told(&listener), "STOPPING=1");
        assert_eq!(listener.next(Duration::from_millis(20)).unwrap(), None);
    }

    #[test]
    fn a_socket_without_a_file_is_told_too() {
        let name = format!("tinbox-system-test-{}", std::process::id());
        let socket =
            UnixDatagram::bind_addr(&SocketAddr::from_abstract_name(name.as_bytes()).unwrap())
                .unwrap();
        let supervisor = Supervisor::new(Some(OsStr::new(&format!("@{name}"))), None, None, 7);
        assert!(supervisor.tell(READY));
        let mut bytes = [0_u8; 32];
        socket.set_read_timeout(Some(SOON)).unwrap();
        let got = socket.recv(&mut bytes).unwrap();
        assert_eq!(&bytes[..got], b"READY=1");
    }

    #[test]
    fn a_program_started_by_hand_tells_nobody() {
        for supervisor in [
            Supervisor::none(),
            Supervisor::new(None, Some("10000000"), None, 7),
            // Neither a path nor a name: not a socket this program knows how to reach.
            Supervisor::new(Some(OsStr::new("vsock:2:1234")), Some("10000000"), None, 7),
            Supervisor::new(Some(OsStr::new("")), None, None, 7),
        ] {
            assert!(!supervisor.listens());
            for message in [READY, ALIVE, STOPPING] {
                assert!(!supervisor.tell(message));
            }
            supervisor.ready();
            supervisor.alive();
            supervisor.stopping();
            // Without anybody to tell there is no watchdog either.
            assert_eq!(supervisor.alive_every(), None);
        }
    }

    #[test]
    fn a_socket_nobody_listens_on_costs_nothing() {
        let scratch = Scratch::new("system-notify-gone").unwrap();
        let path = scratch.join("nobody");
        let supervisor = Supervisor::new(Some(path.as_os_str()), None, None, 7);
        assert!(supervisor.listens());
        assert!(!supervisor.tell(READY));
        supervisor.alive();
    }

    #[test]
    fn a_listener_that_reads_nothing_never_keeps_the_program_waiting() {
        let scratch = Scratch::new("system-notify-full").unwrap();
        let listener = Listener::at(scratch.join("notify")).unwrap();
        let supervisor = Supervisor::new(Some(listener.name()), None, None, 7);
        // Far more than the socket holds: the ones that find no room are not sent.
        let sent = (0..100_000).filter(|_| supervisor.tell(ALIVE)).count();
        assert!(sent > 0);
        assert!(sent < 100_000, "all {sent} found room");
        // And what is read makes room again.
        assert_eq!(told(&listener), "WATCHDOG=1");
        assert!(supervisor.tell(ALIVE));
    }

    #[test]
    fn the_sign_of_life_is_due_twice_in_the_time_the_supervisor_waits() {
        let scratch = Scratch::new("system-notify-watchdog").unwrap();
        let listener = Listener::at(scratch.join("notify")).unwrap();
        let with = |usec: Option<&str>, pid: Option<&str>| {
            Supervisor::new(Some(listener.name()), usec, pid, 4_321).alive_every()
        };
        assert_eq!(with(Some("10000000"), None), Some(Duration::from_secs(5)));
        assert_eq!(
            with(Some("10000000"), Some("4321")),
            Some(Duration::from_secs(5))
        );
        assert_eq!(with(Some("300000"), None), Some(Duration::from_millis(150)));
        // Meant for another process, switched off, or not a number: no watchdog.
        assert_eq!(with(Some("10000000"), Some("1")), None);
        assert_eq!(with(Some("10000000"), Some("soon")), None);
        assert_eq!(with(Some("0"), None), None);
        assert_eq!(with(Some("ten"), None), None);
        assert_eq!(with(Some("-5"), None), None);
        assert_eq!(with(None, None), None);
    }
}
