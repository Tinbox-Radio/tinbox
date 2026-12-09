//! What the engine and the agent say to each other on the box: the messages of the engine's
//! local control socket (newline-delimited JSON over a Unix socket) and the lines of its
//! as-run journal ([`journal`]).
//!
//! The engine never depends on the agent: if the agent stops, the engine keeps playing
//! its queue. Every request has a bounded response; there are no streams without limits.

use serde::{Deserialize, Serialize};

pub mod journal;

/// Protocol version; bump on any incompatible change and support N-1 during a handover.
pub const CONTROL_PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    /// Liveness and version check. Struct variants (`{}`) so unknown fields are rejected.
    Ping {},
    /// Load a new day log version (already on disk, hashes checked by the agent).
    LoadDay { date: String, version: u32 },
    /// Current and next item, for the On air screen.
    Status {},
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Response {
    Pong {
        protocol: u32,
        engine_version: String,
    },
    Loaded {
        date: String,
        version: u32,
    },
    Status {
        now_playing: Option<String>,
        next: Option<String>,
    },
    Error {
        message: String,
    },
}

/// Encode one message as a single line (no embedded newlines; `serde_json` never emits them).
pub fn encode<T: Serialize>(msg: &T) -> Result<String, serde_json::Error> {
    let mut line = serde_json::to_string(msg)?;
    line.push('\n');
    Ok(line)
}

pub fn decode<'a, T: Deserialize<'a>>(line: &'a str) -> Result<T, serde_json::Error> {
    serde_json::from_str(line.trim_end_matches('\n'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_round_trip_as_single_lines() -> Result<(), serde_json::Error> {
        for req in [
            Request::Ping {},
            Request::Status {},
            Request::LoadDay {
                date: "2026-12-09".into(),
                version: 3,
            },
        ] {
            let line = encode(&req)?;
            assert_eq!(line.matches('\n').count(), 1);
            assert_eq!(decode::<Request>(&line)?, req);
        }
        Ok(())
    }

    #[test]
    fn wire_format_is_tagged_snake_case() -> Result<(), serde_json::Error> {
        let line = encode(&Request::LoadDay {
            date: "2026-12-09".into(),
            version: 3,
        })?;
        assert_eq!(
            line,
            "{\"kind\":\"load_day\",\"date\":\"2026-12-09\",\"version\":3}\n"
        );
        Ok(())
    }

    #[test]
    fn unknown_fields_are_rejected() {
        assert!(decode::<Request>("{\"kind\":\"ping\",\"extra\":1}").is_err());
    }
}
