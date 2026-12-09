//! Asking a device for its numbers over SNMP, version 1 or 2c.
//!
//! This is the one file that knows the SNMP library (`async-snmp`): everything else asks
//! through [`crate::devices::Ask`]. A look is one question for all the numbers of a plan
//! (the library sends it in parts of ten), over a socket of its own that is closed when the
//! look ends, so nothing of one look is left for the next and nothing is held open for
//! months.
//!
//! Rules:
//!
//! - A question waits two seconds for its answer and is asked once more when none came: a
//!   packet gets lost on any network.
//! - A number the device does not have is left out, and the rest is read. Version 2c says
//!   so per number. Version 1 refuses the whole question when it does not know one name
//!   in it, so then every number is asked for alone.
//! - A number may come as text ("98.5"), as some devices send theirs.
//! - A plan without a number that can be asked for is still a question (for the device's
//!   uptime), so the cloud hears whether the device is there.
//! - Nothing a device or the library says in words is passed on: only which kind of
//!   trouble it was ([`Unanswered`]). The community is given to the library and to nobody
//!   else.

use std::time::Duration;

use async_snmp::{Auth, Client, Error, ErrorStatus, Oid, Retry, UdpHandle, Value};

use crate::devices::{Ask, Plan, Unanswered, Version};

/// A question waits this long for its answer.
pub const ANSWER_WITHIN: Duration = Duration::from_secs(2);

/// A question without an answer is asked this many times more.
const ONCE_MORE: u32 = 1;

/// The longest text that is still read as a number.
const MOST_DIGITS: usize = 32;

/// `sysUpTime.0`, which every device that speaks SNMP has.
const UP_TIME: &[u32] = &[1, 3, 6, 1, 2, 1, 1, 3, 0];

/// Asks devices over SNMP.
#[derive(Debug, Clone, Copy)]
pub struct Snmp {
    answer_within: Duration,
}

impl Default for Snmp {
    fn default() -> Self {
        Self {
            answer_within: ANSWER_WITHIN,
        }
    }
}

impl Snmp {
    /// One that waits `answer_within` for each answer, for a test that does not have two
    /// seconds for every question nobody answers.
    #[must_use]
    pub const fn answering_within(answer_within: Duration) -> Self {
        Self { answer_within }
    }

    async fn client(&self, plan: &Plan) -> Result<Client<UdpHandle>, Unanswered> {
        let address = plan.address.ok_or(Unanswered::NoAddress)?;
        let auth = match plan.version {
            Version::V1 => Auth::v1(plan.community.as_bytes()),
            Version::V2c => Auth::v2c(plan.community.as_bytes()),
        };
        Client::builder(address, auth)
            .request_timeout(self.answer_within)
            .retry(Retry::fixed(ONCE_MORE, Duration::ZERO).unwrap_or_else(|_| Retry::none()))
            .connect()
            .await
            .map_err(|error| unanswered(&error))
    }
}

/// A device's value as a number, when it is one.
fn number_of(value: &Value) -> Option<f64> {
    let number = match value {
        Value::OctetString(_) => {
            let text = value.as_str()?.trim();
            if text.len() > MOST_DIGITS {
                return None;
            }
            text.parse().ok()?
        }
        other => other.as_f64()?,
    };
    f64::is_finite(number).then_some(number)
}

/// The name of an SNMP error, as the standard writes it.
const fn status_name(status: ErrorStatus) -> &'static str {
    match status {
        ErrorStatus::TooBig => "tooBig",
        ErrorStatus::NoSuchName => "noSuchName",
        ErrorStatus::BadValue => "badValue",
        ErrorStatus::ReadOnly => "readOnly",
        ErrorStatus::GenErr => "genErr",
        ErrorStatus::NoAccess => "noAccess",
        _ => "an SNMP error",
    }
}

/// Which kind of trouble a library error is. Its own words are not passed on.
fn unanswered(error: &Error) -> Unanswered {
    match error.exchange_source() {
        Error::Timeout { .. } | Error::ConstructionTimeout { .. } => Unanswered::Silent,
        Error::Network { source, .. } => Unanswered::Network(source.kind()),
        Error::Snmp { status, .. } => Unanswered::Refused(status_name(*status)),
        _ => Unanswered::NotUnderstood,
    }
}

/// Version 1's way of saying it does not know a name that was asked for.
fn unknown_name(error: &Error) -> bool {
    matches!(
        error.exchange_source(),
        Error::Snmp {
            status: ErrorStatus::NoSuchName,
            ..
        }
    )
}

impl Ask for Snmp {
    async fn ask(&mut self, plan: &Plan) -> Result<Vec<Option<f64>>, Unanswered> {
        let client = self.client(plan).await?;
        // Every number that can be asked for, with its place in the plan.
        let asked: Vec<(usize, Oid)> = plan
            .readings
            .iter()
            .enumerate()
            .filter_map(|(place, reading)| Some((place, Oid::from_slice(reading.oid.as_deref()?))))
            .collect();
        let mut numbers = vec![None; plan.readings.len()];
        if asked.is_empty() {
            // Nothing of the plan can be asked for. Whether the device is there is still
            // worth knowing: any answer about how long it has been running says so.
            return match client.get(&Oid::from_slice(UP_TIME)).await {
                Ok(_) => Ok(numbers),
                Err(error) if unknown_name(&error) => Ok(numbers),
                Err(error) => Err(unanswered(&error)),
            };
        }
        let oids: Vec<Oid> = asked.iter().map(|(_, oid)| oid.clone()).collect();
        match client.get_many(&oids).await {
            Ok(answer) => {
                // By name and not by place: a device may answer in another order.
                for varbind in &answer.varbinds {
                    if let Some((place, _)) = asked.iter().find(|(_, oid)| *oid == varbind.oid)
                        && let Some(number) = numbers.get_mut(*place)
                    {
                        *number = number_of(&varbind.value);
                    }
                }
            }
            Err(error) if plan.version == Version::V1 && unknown_name(&error) => {
                for (place, oid) in &asked {
                    let number = match client.get(oid).await {
                        Ok(answer) => answer
                            .varbinds
                            .iter()
                            .find(|varbind| varbind.oid == *oid)
                            .and_then(|varbind| number_of(&varbind.value)),
                        Err(error) if unknown_name(&error) => None,
                        Err(error) => return Err(unanswered(&error)),
                    };
                    if let Some(held) = numbers.get_mut(*place) {
                        *held = number;
                    }
                }
            }
            Err(error) => return Err(unanswered(&error)),
        }
        Ok(numbers)
    }
}

#[cfg(test)]
mod tests {
    use async_snmp::oid;

    use super::*;

    #[test]
    fn every_kind_of_number_a_device_sends_is_a_number() {
        assert_eq!(number_of(&Value::Integer(-12)), Some(-12.0));
        assert_eq!(number_of(&Value::Gauge32(975)), Some(975.0));
        assert_eq!(number_of(&Value::Counter32(4_000_000_000)), Some(4e9));
        assert_eq!(number_of(&Value::TimeTicks(8_640_000)), Some(8_640_000.0));
        assert_eq!(
            number_of(&Value::Counter64(1 << 40)),
            Some(1_099_511_627_776.0)
        );
    }

    #[test]
    fn a_number_sent_as_text_is_read_and_other_text_is_not() {
        let text = |text: &str| Value::from(text);
        assert_eq!(number_of(&text("98.5")), Some(98.5));
        assert_eq!(number_of(&text(" -3 ")), Some(-3.0));
        assert_eq!(number_of(&text("1e3")), Some(1000.0));
        assert_eq!(number_of(&text("98.5 W")), None);
        assert_eq!(number_of(&text("")), None);
        assert_eq!(number_of(&text("NaN")), None);
        assert_eq!(number_of(&text("inf")), None);
        assert_eq!(number_of(&text("0000000000000000000000000000000001")), None);
        assert_eq!(number_of(&Value::from(&[0xff_u8, 0xfe][..])), None);
    }

    #[test]
    fn what_is_not_a_number_is_none() {
        assert_eq!(number_of(&Value::Null), None);
        assert_eq!(number_of(&Value::NoSuchObject), None);
        assert_eq!(number_of(&Value::NoSuchInstance), None);
        assert_eq!(number_of(&Value::IpAddress([192, 168, 1, 1])), None);
        assert_eq!(number_of(&Value::ObjectIdentifier(oid!(1, 3, 6, 1))), None);
    }
}
