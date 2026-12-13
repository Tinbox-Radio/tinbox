//! Listening in from afar: what the box plays, sent to the cloud while someone listens.
//!
//! A box sits behind the station's router, so nobody can call it. It asks instead: every few
//! seconds whether someone listens ([`Cloud::live`]); while someone does, it records what it
//! plays, has it made MP3 by a command of the box's own ([`Recorder`]), and sends it a second
//! or so at a time ([`Cloud::live_part`]). Each part's answer says whether to go on. Nothing is
//! recorded or sent while nobody listens.
//!
//! What is sent is late by a part and lost when the line is slow: a part that cannot be sent
//! is not sent again, and what the command makes while a part is on its way waits in a buffer
//! of [`BEHIND_MOST`] bytes at most. Listening never stands in the way of playing: the command
//! records the sound server's sink beside the engine, and the agent's side of it is one task
//! on its thread.

use std::{convert::Infallible, fmt, io, io::Write, process::Stdio, time::Duration};

use chrono::{DateTime, Utc};
use tokio::{
    io::AsyncReadExt,
    process::{Child, ChildStdout, Command},
};

use crate::{
    cloud::{Cloud, CloudError},
    session::Session,
};

/// How often the box asks whether someone listens, while nobody does: about the time a
/// listener waits before the sound comes.
pub const ASK_EVERY: Duration = Duration::from_secs(5);
/// A part is sent once this much has come: a second of sound at 128 kbit/s.
pub const PART_BYTES: usize = 16 * 1024;
/// What waits to be sent while the line is slow: sixteen seconds. Beyond it the oldest goes.
pub const BEHIND_MOST: usize = 256 * 1024;
/// A command that gives nothing for this long has stopped making sound.
pub const QUIET_MOST: Duration = Duration::from_secs(10);
/// Parts in a row that cannot be sent before the box stops sending and asks again.
pub const FAILED_MOST: u32 = 3;
/// After the command could not start or stopped by itself, this long before it is tried again.
pub const AGAIN_AFTER: Duration = Duration::from_secs(30);

/// Starts what records the box's sound and makes it MP3.
pub trait Recorder {
    type Sound: Sound;
    fn start(&mut self) -> io::Result<Self::Sound>;
}

/// The MP3 as it comes. Dropping it stops the recording.
#[allow(
    async_fn_in_trait,
    reason = "the agent runs on one thread; nothing here is sent across threads"
)]
pub trait Sound {
    /// Puts what came next into `into` and says how much; 0 at the end.
    async fn read(&mut self, into: &mut [u8]) -> io::Result<usize>;
}

/// A command run by `sh`, whose standard output is the MP3, such as
/// `/usr/lib/tinbox/live-sound`.
#[derive(Debug, Clone)]
pub struct ShellRecorder {
    command: String,
}

impl ShellRecorder {
    pub fn new(command: impl Into<String>) -> Self {
        Self {
            command: command.into(),
        }
    }
}

impl Recorder for ShellRecorder {
    type Sound = ShellSound;

    fn start(&mut self) -> io::Result<ShellSound> {
        let mut command = Command::new("sh");
        command
            .arg("-c")
            // `exec`: the command takes the shell's place, so ending the child ends it.
            .arg(format!("exec {}", self.command))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            // A group of its own: whatever it starts goes with it.
            .process_group(0)
            .kill_on_drop(true);
        // What systemd says to its service is for the agent alone.
        for name in tinbox_system::ENVIRONMENT {
            command.env_remove(name);
        }
        let mut child = command.spawn()?;
        let out = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("the command has no output"))?;
        Ok(ShellSound { child, out })
    }
}

/// A running command and its output.
#[derive(Debug)]
pub struct ShellSound {
    child: Child,
    out: ChildStdout,
}

impl Sound for ShellSound {
    async fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        self.out.read(into).await
    }
}

impl Drop for ShellSound {
    fn drop(&mut self) {
        // The command's group, and so what it started too (`kill_on_drop` ends the command
        // itself and tokio collects it).
        if let Some(pid) = self
            .child
            .id()
            .and_then(|id| i32::try_from(id).ok())
            .and_then(rustix::process::Pid::from_raw)
        {
            let _ignored = rustix::process::kill_process_group(pid, rustix::process::Signal::KILL);
        }
    }
}

/// How a spell of sending ended.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Ended {
    /// Nobody listens any more.
    Unheard,
    /// The cloud took no part [`FAILED_MOST`] times in a row.
    Cloud(CloudError),
    /// The command could not start, ended, or went quiet.
    Recording(String),
}

impl fmt::Display for Ended {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unheard => f.write_str("nobody listens any more"),
            Self::Cloud(why) => write!(f, "the sound cannot be sent: {why}"),
            Self::Recording(why) => write!(f, "the sound cannot be recorded: {why}"),
        }
    }
}

/// Asks whether someone listens and sends the sound while someone does, for as long as it is
/// polled. It ends only when what happens can no longer be printed.
pub async fn keep_live<C: Cloud, R: Recorder>(
    session: &mut Session<C>,
    recorder: &mut R,
    wall: &dyn Fn() -> DateTime<Utc>,
    out: &mut dyn Write,
) -> io::Result<Infallible> {
    // What went wrong last, said once until it changes or goes well.
    let mut said: Option<String> = None;
    loop {
        match session
            .ask(wall(), async |cloud, token| cloud.live(token).await)
            .await
        {
            Ok(asked) if asked.send => {
                writeln!(out, "live: someone listens; what the box plays is sent")?;
                said = None;
                let ended = send_while_heard(session, recorder, wall).await;
                match &ended {
                    Ended::Unheard => writeln!(out, "live: {ended}; sending stopped")?,
                    trouble => {
                        writeln!(
                            out,
                            "live: {trouble}; asked again in {} s",
                            AGAIN_AFTER.as_secs()
                        )?;
                        tokio::time::sleep(AGAIN_AFTER).await;
                    }
                }
            }
            Ok(_) => said = None,
            Err(e) => {
                let why = e.to_string();
                if said.as_ref() != Some(&why) {
                    writeln!(
                        out,
                        "live: {why}; asked again every {} s",
                        ASK_EVERY.as_secs()
                    )?;
                    said = Some(why);
                }
            }
        }
        tokio::time::sleep(ASK_EVERY).await;
    }
}

/// Records and sends until nobody listens or something is in the way.
async fn send_while_heard<C: Cloud, R: Recorder>(
    session: &mut Session<C>,
    recorder: &mut R,
    wall: &dyn Fn() -> DateTime<Utc>,
) -> Ended {
    let mut sound = match recorder.start() {
        Ok(sound) => sound,
        Err(e) => return Ended::Recording(e.to_string()),
    };
    let mut waiting: Vec<u8> = Vec::with_capacity(PART_BYTES);
    let mut piece = vec![0_u8; PART_BYTES];
    let mut failed = 0_u32;
    loop {
        let read = match tokio::time::timeout(QUIET_MOST, sound.read(&mut piece)).await {
            Err(_) => return Ended::Recording("it made nothing for a while".into()),
            Ok(Err(e)) => return Ended::Recording(e.to_string()),
            Ok(Ok(0)) => return Ended::Recording("it ended".into()),
            Ok(Ok(read)) => read,
        };
        waiting.extend_from_slice(piece.get(..read).unwrap_or_default());
        if waiting.len() > BEHIND_MOST {
            // The line is too slow for the sound: what is oldest is the least worth hearing.
            let over = waiting.len() - BEHIND_MOST;
            waiting.drain(..over);
        }
        if waiting.len() < PART_BYTES {
            continue;
        }
        let part = std::mem::replace(&mut waiting, Vec::with_capacity(PART_BYTES));
        let sent = session
            .ask(wall(), async |cloud, token| {
                cloud.live_part(token, part.clone()).await
            })
            .await;
        match sent {
            Ok(asked) if asked.send => failed = 0,
            Ok(_) => return Ended::Unheard,
            Err(e) => {
                failed += 1;
                if failed >= FAILED_MOST {
                    return Ended::Cloud(e);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "tests")]

    use std::collections::VecDeque;

    use super::*;
    use crate::testing::{FakeCloud, Fault, t0};

    /// Sound that comes as the test says: pieces, then the end or nothing at all.
    #[derive(Debug, Default)]
    struct Scripted {
        starts: u32,
        refuse: bool,
        pieces: VecDeque<Vec<u8>>,
        /// After the pieces: true keeps quiet for good, false ends.
        then_quiet: bool,
    }

    struct ScriptedSound {
        pieces: VecDeque<Vec<u8>>,
        then_quiet: bool,
    }

    impl Recorder for Scripted {
        type Sound = ScriptedSound;
        fn start(&mut self) -> io::Result<ScriptedSound> {
            self.starts += 1;
            if self.refuse {
                return Err(io::Error::other("no sound server"));
            }
            Ok(ScriptedSound {
                pieces: self.pieces.clone(),
                then_quiet: self.then_quiet,
            })
        }
    }

    impl Sound for ScriptedSound {
        async fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
            match self.pieces.pop_front() {
                Some(piece) => {
                    // A piece of sound takes its time to come, as the encoder's would.
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    into[..piece.len()].copy_from_slice(&piece);
                    Ok(piece.len())
                }
                None if self.then_quiet => std::future::pending().await,
                None => Ok(0),
            }
        }
    }

    fn rig() -> (FakeCloud, Session<FakeCloud>) {
        let (cloud, identity) = FakeCloud::with_box();
        let session = Session::new(cloud.clone(), identity);
        (cloud, session)
    }

    /// Runs the live side for `secs` seconds of the paused clock, and says what it printed.
    async fn run_for(
        session: &mut Session<FakeCloud>,
        recorder: &mut Scripted,
        secs: u64,
    ) -> Vec<String> {
        let mut out = Vec::new();
        let wall = || t0();
        tokio::select! {
            ended = keep_live(session, recorder, &wall, &mut out) => match ended {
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

    fn quarters(n: u8) -> VecDeque<Vec<u8>> {
        (0..n).map(|i| vec![i; PART_BYTES / 4]).collect()
    }

    #[tokio::test(start_paused = true)]
    async fn while_nobody_listens_it_only_asks_and_records_nothing() {
        let (cloud, mut session) = rig();
        let mut recorder = Scripted::default();
        let said = run_for(&mut session, &mut recorder, 31).await;
        assert!(said.is_empty(), "{said:?}");
        assert_eq!(recorder.starts, 0);
        let asked = cloud.calls().iter().filter(|call| *call == "live?").count();
        assert_eq!(asked, 7, "every five seconds: {:?}", cloud.calls());
        assert!(cloud.inner().live_parts.is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn while_someone_listens_the_sound_goes_up_a_part_at_a_time_in_order() {
        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        let mut recorder = Scripted {
            pieces: quarters(9),
            then_quiet: true,
            ..Scripted::default()
        };
        let said = run_for(&mut session, &mut recorder, 5).await;
        assert_eq!(said, ["live: someone listens; what the box plays is sent"]);
        let parts = cloud.inner().live_parts.clone();
        // Nine quarters make two whole parts; the ninth waits for more.
        assert_eq!(parts.len(), 2);
        assert!(parts.iter().all(|part| part.len() == PART_BYTES));
        assert_eq!(parts[0][0], 0);
        assert_eq!(parts[1][0], 4);
        assert_eq!(parts[1][PART_BYTES - 1], 7);
    }

    #[tokio::test(start_paused = true)]
    async fn when_nobody_listens_any_more_the_recording_stops_and_it_asks_again() {
        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        let mut recorder = Scripted {
            pieces: quarters(40),
            then_quiet: true,
            ..Scripted::default()
        };
        let cloud_later = cloud.clone();
        let quiet = async move {
            tokio::time::sleep(Duration::from_millis(2600)).await;
            cloud_later.inner().listening = false;
            std::future::pending::<()>().await;
        };
        let said = tokio::select! {
            said = run_for(&mut session, &mut recorder, 20) => said,
            () = quiet => unreachable!(),
        };
        assert_eq!(
            said,
            [
                "live: someone listens; what the box plays is sent",
                "live: nobody listens any more; sending stopped",
            ]
        );
        assert_eq!(recorder.starts, 1);
        // A part that came after nobody listened was not kept.
        assert_eq!(cloud.inner().live_parts.len(), 2);
        assert!(
            cloud
                .calls()
                .iter()
                .rev()
                .take(3)
                .all(|call| call == "live?")
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_command_that_cannot_record_is_said_and_tried_again_after_a_while() {
        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        let mut recorder = Scripted {
            refuse: true,
            ..Scripted::default()
        };
        let said = run_for(&mut session, &mut recorder, 40).await;
        assert_eq!(
            said[..2],
            [
                "live: someone listens; what the box plays is sent",
                "live: the sound cannot be recorded: no sound server; asked again in 30 s",
            ]
        );
        assert_eq!(recorder.starts, 2, "at 0 s and after 35 s");
    }

    #[tokio::test(start_paused = true)]
    async fn a_command_that_goes_quiet_is_stopped() {
        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        let mut recorder = Scripted {
            pieces: quarters(2),
            then_quiet: true,
            ..Scripted::default()
        };
        let said = run_for(&mut session, &mut recorder, 12).await;
        assert_eq!(
            said[1],
            "live: the sound cannot be recorded: it made nothing for a while; asked again in 30 s"
        );
        assert!(cloud.inner().live_parts.is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_part_that_cannot_be_sent_is_let_go_and_three_in_a_row_stop_the_sending() {
        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        cloud.fail("live part", Fault::Unreachable);
        let mut recorder = Scripted {
            pieces: quarters(12),
            then_quiet: true,
            ..Scripted::default()
        };
        let said = run_for(&mut session, &mut recorder, 4).await;
        assert_eq!(said.len(), 1, "{said:?}");
        // The first part was lost; the two after it arrived.
        let parts = cloud.inner().live_parts.clone();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0][0], 4);

        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        for _ in 0..3 {
            cloud.fail("live part", Fault::Unreachable);
        }
        let mut recorder = Scripted {
            pieces: quarters(12),
            then_quiet: true,
            ..Scripted::default()
        };
        let said = run_for(&mut session, &mut recorder, 4).await;
        assert_eq!(
            said[1],
            "live: the sound cannot be sent: the cloud cannot be reached: no connection; \
             asked again in 30 s"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_cloud_that_cannot_be_asked_is_said_once() {
        let (cloud, mut session) = rig();
        for _ in 0..4 {
            cloud.fail("live?", Fault::Unreachable);
        }
        let mut recorder = Scripted::default();
        let said = run_for(&mut session, &mut recorder, 31).await;
        assert_eq!(
            said,
            ["live: the cloud cannot be reached: no connection; asked again every 5 s"]
        );
    }
}
