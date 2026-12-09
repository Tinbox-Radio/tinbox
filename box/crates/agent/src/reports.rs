//! Telling the cloud what the box did and how it is doing: the engine's journal and the
//! box's own numbers go into the outbox, and the outbox goes to the cloud.
//!
//! [`Reports::step`] does a little and says what the caller should do next, like the step
//! of keeping in step, and next to it: its own session, its own waits. What it is given to
//! say is only what a person has to know. The line being down is said by the side that
//! keeps in step; here the entries wait, and when the cloud has them again that is said
//! once, with how many.
//!
//! Rules:
//!
//! - Entries go up in the order of their numbers, 500 at a time, and leave the outbox when
//!   the cloud's answer says it holds them. An answer that got lost costs a second
//!   sending, which changes nothing in the cloud.
//! - When the cloud says no to a batch, the next one is half as long, down to one entry;
//!   every batch it takes doubles the next again. An entry it refuses alone is set aside,
//!   and is dropped once the cloud takes an entry after it: then it was that entry.
//! - When it refuses more than three in a row alone, it is not the entries: nothing is
//!   dropped, it is said once, and everything is tried again later.
//! - A new outbox reports what airs from then on, not what the journal held before: that
//!   was another box's, or was reported under another name already.
//! - A clip is told twice: when it goes on air, at the next look at the journal, so the
//!   cloud knows what plays now; and when it has left the air, with how long it played.
//!   The first is a light entry that shares its room with the readings and goes before
//!   what aired does.
//! - The box's own numbers ([`crate::vitals`]) go in as readings, stamped with the time of
//!   day of the step that measured them. Every batch says when it left by the box's clock,
//!   which is how the cloud sees that clock being off.

use std::{fmt, path::PathBuf, time::Duration};

use chrono::{DateTime, Utc};
use tinbox_contract::{
    BOX_SOURCE,
    box_v1::{OutboxAck, OutboxBatch, OutboxEntry, Timestamp},
};
use tokio::{sync::mpsc, time::Instant};

use crate::{
    backoff::Backoff,
    cloud::{Cloud, CloudError},
    journal,
    outbox::{Outbox, OutboxError, Reading},
    session::Session,
    vitals::Health,
};

/// Entries in one request. The contract allows a thousand.
pub const BATCH: usize = 500;

/// Journal lines taken in at one step.
const TAKE: usize = 500;

/// The journal is looked at this often.
pub const LOOK_EVERY: Duration = Duration::from_secs(5);

/// Entries the cloud may refuse one after the other, each alone, before it is taken to
/// refuse everything.
const SET_ASIDE: usize = 3;

/// What the caller does after a step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pace {
    /// There is more to do at once.
    Again,
    /// Nothing to do for this long.
    Rest(Duration),
}

/// Something a person has to know, a line each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Note {
    /// The journal's files have lower numbers, or are shorter, than what was read.
    JournalNew,
    /// The engine removed files before the agent read them.
    Missed,
    /// Lines that are not what the engine writes, or that the contract has no entry for.
    Unreadable { lines: u64 },
    /// More entries than the outbox keeps.
    Overflow { dropped: u64 },
    /// More readings and clips that went on air than the outbox keeps: the oldest go, for
    /// as long as this lasts.
    ReadingsOverflow,
    /// Entries that could not be read back from the outbox.
    Lost { entries: u64 },
    /// Entries had to wait; the cloud has them now.
    CaughtUp { entries: u64 },
    /// The cloud refused these alone and took one after them.
    Dropped {
        entries: usize,
        status: u16,
        code: String,
    },
    /// The cloud refuses one entry after the other.
    Refusing { status: u16, code: String },
    /// The cloud answered a report with something that is not an answer to it.
    NotUnderstood(String),
    /// The cloud holds numbers of this outbox that the outbox never gave.
    Renewed,
    /// The journal or the outbox could not be read or written.
    Trouble(String),
}

impl fmt::Display for Note {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::JournalNew => f.write_str(
                "reports: the engine's journal is not the one read before; it is read from its start",
            ),
            Self::Missed => f.write_str(
                "reports: part of the engine's journal was removed before it was read; \
                 what aired then is not reported",
            ),
            Self::Unreadable { lines } => write!(
                f,
                "reports: lines of the engine's journal that could not be read, and are left out: {lines}"
            ),
            Self::Overflow { dropped } => write!(
                f,
                "reports: the outbox is full; oldest entries dropped: {dropped}"
            ),
            Self::ReadingsOverflow => f.write_str(
                "reports: the outbox holds as many readings and starts of clips as it keeps; \
                 the oldest go as new ones come, what aired stays",
            ),
            Self::Lost { entries } => write!(
                f,
                "reports: entries of the outbox that could not be read back, and are gone: {entries}"
            ),
            Self::CaughtUp { entries } => write!(
                f,
                "reports: the cloud has what was waiting; entries sent: {entries}"
            ),
            Self::Dropped {
                entries,
                status,
                code,
            } => write!(
                f,
                "reports: the cloud refuses entries ({status} {code}) and takes what comes \
                 after them; dropped: {entries}"
            ),
            Self::Refusing { status, code } => write!(
                f,
                "reports: the cloud refuses what this box reports ({status} {code}); \
                 it is kept and tried again"
            ),
            Self::NotUnderstood(why) => write!(
                f,
                "reports: the cloud's answer is not understood ({why}); \
                 what was sent is kept and tried again"
            ),
            Self::Renewed => f.write_str(
                "reports: the cloud holds entries of this outbox that it never sent; \
                 the outbox goes on under a new name",
            ),
            Self::Trouble(what) => write!(f, "reports: {what}"),
        }
    }
}

/// Says a note unless it is the one said last in this place.
fn once(said: &mut Option<String>, note: Note, say: &mut dyn FnMut(Note)) {
    let text = note.to_string();
    if said.as_deref() != Some(text.as_str()) {
        *said = Some(text);
        say(note);
    }
}

/// How a try to send ended.
enum Sent {
    /// There was nothing to send, or the outbox is empty now.
    Nothing,
    /// There is more to send at once.
    More,
    /// It did not work; later.
    Failed,
}

/// The box's reports on their way to the cloud.
#[derive(Debug)]
pub struct Reports<C> {
    session: Session<C>,
    outbox: Outbox,
    /// Where the engine writes what it played; `None` when nothing of that is reported.
    journal: Option<PathBuf>,
    /// The box's own numbers; `None` when it does not measure itself.
    health: Option<Health>,
    /// Where the numbers read from the station's devices come in; `None` when none are read.
    devices: Option<mpsc::Receiver<Reading>>,
    /// Readings are being dropped for want of room: said when it begins.
    readings_overflow: bool,
    /// As many entries go in the next batch.
    limit: usize,
    /// Entries the cloud refused when they came alone: the lowest numbers in the outbox.
    set_aside: Vec<u64>,
    /// What the cloud said to them.
    refusal: Option<(u16, String)>,
    backoff: Backoff,
    /// Nothing is sent before this.
    not_before: Option<Instant>,
    /// Entries sent since they first had to wait; `None` while nothing waits.
    behind: Option<u64>,
    said_here: Option<String>,
    said_cloud: Option<String>,
}

impl<C: Cloud> Reports<C> {
    /// `journal` is the folder the engine writes what it played to; without one, nothing
    /// of what aired is reported.
    pub fn new(session: Session<C>, outbox: Outbox, journal: Option<PathBuf>) -> Self {
        // What an earlier run left in the outbox has been waiting.
        let behind = outbox.waiting().ok().filter(|left| *left > 0).map(|_| 0);
        Self {
            session,
            outbox,
            journal,
            health: None,
            devices: None,
            readings_overflow: false,
            limit: BATCH,
            set_aside: Vec::new(),
            refusal: None,
            backoff: Backoff::default(),
            not_before: None,
            behind,
            said_here: None,
            said_cloud: None,
        }
    }

    /// From now on, how the box itself is doing is reported too.
    pub fn watch_health(&mut self, health: Health) {
        self.health = Some(health);
    }

    /// From now on, the readings that come in here go into the outbox too: what was read
    /// from the station's devices ([`crate::devices`]).
    pub fn take_readings(&mut self, from: mpsc::Receiver<Reading>) {
        self.devices = Some(from);
    }

    pub const fn outbox(&self) -> &Outbox {
        &self.outbox
    }

    /// Sending did not work the last time and waits for its next try.
    #[must_use]
    pub const fn held_up(&self) -> bool {
        self.not_before.is_some()
    }

    /// Takes in what the engine wrote, sends what the outbox holds, and says what to do
    /// next. `random` spreads the wait after a failure.
    pub async fn step(
        &mut self,
        wall: DateTime<Utc>,
        random: u32,
        say: &mut dyn FnMut(Note),
    ) -> Pace {
        let measured = self.measure(wall, say);
        let read = self.take_read(say);
        let taken = self.take_in(say);
        let more = *taken.as_ref().unwrap_or(&false) || *read.as_ref().unwrap_or(&false);
        match measured.err().or(read.err()).or(taken.err()) {
            Some(what) => once(&mut self.said_here, Note::Trouble(what), say),
            None => self.said_here = None,
        }
        let now = Instant::now();
        if let Some(at) = self.not_before
            && now < at
        {
            return if more {
                Pace::Again
            } else {
                Pace::Rest((at - now).min(LOOK_EVERY))
            };
        }
        let sent = match self.send(wall, say).await {
            Ok(sent) => sent,
            Err(e) => {
                once(&mut self.said_here, Note::Trouble(e.to_string()), say);
                Sent::Failed
            }
        };
        match sent {
            Sent::More => Pace::Again,
            Sent::Nothing if more => Pace::Again,
            Sent::Nothing => Pace::Rest(LOOK_EVERY),
            Sent::Failed => {
                let wait = self.backoff.next(random);
                self.not_before = Some(Instant::now() + wait);
                if more {
                    Pace::Again
                } else {
                    Pace::Rest(wait.min(LOOK_EVERY))
                }
            }
        }
    }

    /// Looks at the box when it is time, and makes the numbers worth sending entries,
    /// measured at `wall`.
    fn measure(&mut self, wall: DateTime<Utc>, say: &mut dyn FnMut(Note)) -> Result<(), String> {
        let Some(health) = self.health.as_mut() else {
            return Ok(());
        };
        let now = Instant::now();
        let due = health.due(now);
        if due.is_empty() {
            return Ok(());
        }
        let readings: Vec<Reading> = due
            .iter()
            .filter_map(|(metric, value)| {
                Some(Reading {
                    at: wall,
                    source: BOX_SOURCE.parse().ok()?,
                    metric: metric.to_string().parse().ok()?,
                    value: *value,
                })
            })
            .collect();
        match self.outbox.put(&readings) {
            Ok(put) => {
                health.sent(&due, now);
                self.note_overflow(put.dropped, say);
                Ok(())
            }
            Err(e) => {
                // Not kept: the same look is due at the next step.
                health.look_again();
                Err(e.to_string())
            }
        }
    }

    /// Says that light entries (readings, what went on air) are being dropped for want of
    /// room, when that begins. `dropped` is how many went when the last ones came.
    fn note_overflow(&mut self, dropped: u64, say: &mut dyn FnMut(Note)) {
        let overflow = dropped > 0;
        if overflow && !self.readings_overflow {
            say(Note::ReadingsOverflow);
        }
        self.readings_overflow = overflow;
    }

    /// Makes what was read from the station's devices entries, as they were stamped. True
    /// when more is waiting. Readings the outbox does not take are gone: every number comes
    /// again within five minutes.
    fn take_read(&mut self, say: &mut dyn FnMut(Note)) -> Result<bool, String> {
        let Some(devices) = self.devices.as_mut() else {
            return Ok(false);
        };
        let mut readings = Vec::new();
        while readings.len() < TAKE
            && let Ok(reading) = devices.try_recv()
        {
            readings.push(reading);
        }
        if readings.is_empty() {
            return Ok(false);
        }
        let more = readings.len() == TAKE;
        let put = self.outbox.put(&readings).map_err(|e| e.to_string())?;
        self.note_overflow(put.dropped, say);
        Ok(more)
    }

    /// Makes the journal's new lines entries. True when the journal has more.
    fn take_in(&mut self, say: &mut dyn FnMut(Note)) -> Result<bool, String> {
        let Some(journal) = self.journal.as_deref() else {
            return Ok(false);
        };
        let journal_error = |e: std::io::Error| format!("cannot read the engine's journal: {e}");
        let Some(from) = self.outbox.cursor().map_err(|e| e.to_string())? else {
            // A new outbox: what airs from now on.
            let end = journal::end(journal).map_err(journal_error)?;
            self.outbox.place(end).map_err(|e| e.to_string())?;
            return Ok(false);
        };
        let found = journal::read(journal, from, TAKE).map_err(journal_error)?;
        if found.cursor == from {
            return Ok(false);
        }
        let taken = self
            .outbox
            .take_in(&found.lines, found.cursor)
            .map_err(|e| e.to_string())?;
        if found.made_new {
            say(Note::JournalNew);
        }
        if found.missed {
            say(Note::Missed);
        }
        let unreadable = found.unreadable + taken.unfit;
        if unreadable > 0 {
            say(Note::Unreadable { lines: unreadable });
        }
        if taken.dropped > 0 {
            say(Note::Overflow {
                dropped: taken.dropped,
            });
        }
        // What went on air shares its room with the readings. Lines that only ended say
        // nothing about that room.
        if taken.dropped_light > 0 {
            self.note_overflow(taken.dropped_light, say);
        }
        Ok(found.more)
    }

    /// Asks the cloud to take these entries.
    async fn offer(
        &mut self,
        wall: DateTime<Utc>,
        entries: Vec<OutboxEntry>,
    ) -> Result<OutboxAck, CloudError> {
        let (box_id, outbox_id) = (
            self.session.identity().box_id.clone(),
            self.outbox.id().clone(),
        );
        let asked = Instant::now();
        self.session
            .ask(wall, async |cloud, token| {
                // Stamped as the request leaves: signing in first may have taken a while,
                // and the cloud reads this against its own clock.
                let waited = chrono::Duration::from_std(asked.elapsed()).unwrap_or_default();
                let request = OutboxBatch {
                    box_id: box_id.clone(),
                    outbox_id: outbox_id.clone(),
                    sent_at: Timestamp(wall + waited),
                    entries: entries.clone(),
                };
                cloud.outbox(token, &request).await
            })
            .await
    }

    /// Sends the next batch and takes the answer in.
    async fn send(
        &mut self,
        wall: DateTime<Utc>,
        say: &mut dyn FnMut(Note),
    ) -> Result<Sent, OutboxError> {
        let after = self.set_aside.last().copied().unwrap_or(0);
        let batch = self.outbox.batch(after, self.limit)?;
        if batch.unreadable > 0 {
            say(Note::Lost {
                entries: batch.unreadable,
            });
        }
        let Some(last) = batch.last else {
            return Ok(Sent::Nothing);
        };
        let count = batch.entries.len();
        let answer = self.offer(wall, batch.entries).await;
        match answer {
            Ok(ack) if ack.highest_seq > self.outbox.highest_given()? => {
                // Numbers this outbox never gave: its name was used before (a disk that
                // was copied). What the cloud holds under it is not what is here.
                self.outbox.renew()?;
                self.set_aside.clear();
                self.refusal = None;
                self.limit = BATCH;
                say(Note::Renewed);
                Ok(Sent::More)
            }
            Ok(ack) if ack.highest_seq < last => {
                self.behind.get_or_insert(0);
                once(
                    &mut self.said_cloud,
                    Note::NotUnderstood("it took entries and does not hold them".into()),
                    say,
                );
                Ok(Sent::Failed)
            }
            Ok(ack) => {
                self.outbox.acked(ack.highest_seq)?;
                if let Some((status, code)) = self.refusal.take()
                    && !self.set_aside.is_empty()
                {
                    say(Note::Dropped {
                        entries: self.set_aside.len(),
                        status,
                        code,
                    });
                }
                self.set_aside.clear();
                self.said_cloud = None;
                self.backoff.reset();
                self.not_before = None;
                self.limit = self.limit.saturating_mul(2).min(BATCH);
                let left = self.outbox.waiting()?;
                if let Some(sent) = self.behind.as_mut() {
                    *sent += count as u64;
                }
                if left == 0 {
                    if let Some(entries) = self.behind.take() {
                        say(Note::CaughtUp { entries });
                    }
                    Ok(Sent::Nothing)
                } else {
                    Ok(Sent::More)
                }
            }
            Err(CloudError::Refused { .. }) if count > 1 => {
                self.limit = (count / 2).max(1);
                Ok(Sent::More)
            }
            Err(CloudError::Refused { status, code }) => {
                if self.set_aside.len() < SET_ASIDE {
                    self.set_aside.push(last);
                    self.refusal = Some((status, code));
                    return Ok(Sent::More);
                }
                self.set_aside.clear();
                self.refusal = None;
                self.behind.get_or_insert(0);
                once(&mut self.said_cloud, Note::Refusing { status, code }, say);
                Ok(Sent::Failed)
            }
            Err(CloudError::Broken(why)) => {
                self.behind.get_or_insert(0);
                once(&mut self.said_cloud, Note::NotUnderstood(why), say);
                Ok(Sent::Failed)
            }
            // No line, or a box the cloud does not know (any more): said where the box is
            // kept in step. Here it only waits.
            Err(CloudError::Unreachable(_) | CloudError::Unauthorised) => {
                self.behind.get_or_insert(0);
                Ok(Sent::Failed)
            }
        }
    }
}

#[cfg(test)]
mod tests;
