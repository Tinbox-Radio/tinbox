//! Listening in from afar: what the box plays, sent to the cloud while someone listens.
//!
//! A box sits behind the station's router, so nobody can call it. It asks instead: every few
//! seconds whether someone listens ([`Cloud::live`]); while someone does, it records what it
//! plays, has it made MP3 by a command of the box's own ([`Recorder`]), and sends it half a
//! second at a time ([`Cloud::live_part`]), each part with the moment its first byte came from
//! the encoder: when that sound played, by the box's clock. A listener's screen shows what they
//! hear by it, not what plays now. Each part's answer says whether to go on. Nothing is
//! recorded or sent while nobody listens.
//!
//! What is sent is late by a part and lost when the line is slow: a part that cannot be sent
//! is not sent again. The command is read on while a part is on its way, so that every byte is
//! stamped when it came; what comes meanwhile waits in a buffer of [`BEHIND_MOST`] bytes at
//! most. Listening never stands in the way of playing: the command
//! records the sound server's sink beside the engine, and the agent's side of it is one task
//! on its thread.

use std::{convert::Infallible, fmt, io, io::Write, pin::pin, process::Stdio, time::Duration};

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
/// A part is sent once this much has come: half a second of sound at 128 kbit/s.
pub const PART_BYTES: usize = 8 * 1024;
/// The header of a part that says when its first byte came from the encoder (RFC 3339, UTC).
/// The contract's `LIVE_PLAYED_AT_HEADER`.
pub const PLAYED_AT_HEADER: &str = "x-tinbox-played-at";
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

/// What came from the command and waits to be sent, with when its first byte came.
#[derive(Debug, Default)]
struct Waiting {
    bytes: Vec<u8>,
    /// None once the oldest bytes had to go: when the rest came is not known.
    first_at: Option<DateTime<Utc>>,
}

impl Waiting {
    fn take(&mut self, read: &[u8], at: DateTime<Utc>) {
        if self.bytes.is_empty() {
            self.first_at = Some(at);
        }
        self.bytes.extend_from_slice(read);
        if self.bytes.len() > BEHIND_MOST {
            // The line is too slow for the sound: what is oldest is the least worth hearing.
            let over = self.bytes.len() - BEHIND_MOST;
            self.bytes.drain(..over);
            self.first_at = None;
        }
    }

    /// A whole part, once one has come.
    fn part(&mut self) -> Option<(Vec<u8>, Option<DateTime<Utc>>)> {
        if self.bytes.len() < PART_BYTES {
            return None;
        }
        let bytes = std::mem::replace(&mut self.bytes, Vec::with_capacity(PART_BYTES));
        Some((bytes, self.first_at.take()))
    }
}

/// One read of the command, put with what waits. An end, an error or a long quiet ends it all.
async fn read_into<S: Sound>(
    sound: &mut S,
    piece: &mut [u8],
    waiting: &mut Waiting,
    wall: &dyn Fn() -> DateTime<Utc>,
) -> Result<(), Ended> {
    let read = match tokio::time::timeout(QUIET_MOST, sound.read(piece)).await {
        Err(_) => return Err(Ended::Recording("it made nothing for a while".into())),
        Ok(Err(e)) => return Err(Ended::Recording(e.to_string())),
        Ok(Ok(0)) => return Err(Ended::Recording("it ended".into())),
        Ok(Ok(read)) => read,
    };
    waiting.take(piece.get(..read).unwrap_or_default(), wall());
    Ok(())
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
    let mut waiting = Waiting::default();
    let mut piece = vec![0_u8; PART_BYTES];
    let mut failed = 0_u32;
    loop {
        let Some((part, played_at)) = waiting.part() else {
            if let Err(ended) = read_into(&mut sound, &mut piece, &mut waiting, wall).await {
                return ended;
            }
            continue;
        };
        // The command is read on while the part is on its way: what it makes meanwhile is
        // stamped when it came, not when the line was free again.
        let mut sending = pin!(session.ask(wall(), async |cloud, token| {
            cloud.live_part(token, part.clone(), played_at).await
        }));
        let sent = loop {
            tokio::select! {
                sent = &mut sending => break sent,
                read = read_into(&mut sound, &mut piece, &mut waiting, wall) => {
                    if let Err(ended) = read {
                        return ended;
                    }
                }
            }
        };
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
        /// When the next piece comes: kept, so that a read given up loses nothing, as a pipe's.
        next_at: Option<tokio::time::Instant>,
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
                next_at: None,
            })
        }
    }

    impl Sound for ScriptedSound {
        async fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
            if self.pieces.is_empty() {
                if self.then_quiet {
                    std::future::pending::<()>().await;
                }
                return Ok(0);
            }
            // A piece of sound takes its time to come, as the encoder's would.
            let at = *self
                .next_at
                .get_or_insert_with(|| tokio::time::Instant::now() + Duration::from_millis(250));
            tokio::time::sleep_until(at).await;
            self.next_at = None;
            let piece = self.pieces.pop_front().unwrap();
            into[..piece.len()].copy_from_slice(&piece);
            Ok(piece.len())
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
        // The box's clock goes with the test's.
        let started = tokio::time::Instant::now();
        let wall = || t0() + started.elapsed();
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
    async fn each_part_says_when_its_first_byte_came_also_while_the_one_before_is_on_its_way() {
        let (cloud, mut session) = rig();
        cloud.inner().listening = true;
        cloud.inner().live_part_takes = Duration::from_millis(600);
        let mut recorder = Scripted {
            pieces: quarters(9),
            then_quiet: true,
            ..Scripted::default()
        };
        run_for(&mut session, &mut recorder, 5).await;
        let at = |ms: i64| Some(t0() + chrono::TimeDelta::milliseconds(ms));
        // A quarter comes every 250 ms. The fifth came while the first part was on its way
        // (1000 ms to 1600 ms), and is stamped when it came, not when the line was free.
        assert_eq!(cloud.inner().live_played, [at(250), at(1250)]);
    }

    #[test]
    fn what_waits_after_its_oldest_bytes_went_is_not_stamped() {
        let mut waiting = Waiting::default();
        waiting.take(&vec![1; BEHIND_MOST], t0());
        waiting.take(&[2; 10], t0());
        let (bytes, played_at) = waiting.part().unwrap();
        assert_eq!(bytes.len(), BEHIND_MOST);
        assert_eq!(played_at, None);
        // What comes next is stamped again.
        waiting.take(&vec![3; PART_BYTES], t0());
        assert_eq!(waiting.part().unwrap().1, Some(t0()));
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
