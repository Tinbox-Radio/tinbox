//! Outbox acknowledgement: the cloud replies with the highest sequence it holds and the
//! box deletes everything up to and including it. Replays after an outage are harmless.

use tinbox_contract::box_v1::OutboxAck;

/// Sequence numbers still to send after an ack, given those currently queued (ascending).
#[must_use]
pub fn remaining_after_ack(queued: &[u64], ack: &OutboxAck) -> Vec<u64> {
    queued
        .iter()
        .copied()
        .filter(|&seq| seq > ack.highest_seq)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ack_drops_everything_up_to_the_highest_sequence() {
        let ack = OutboxAck { highest_seq: 1002 };
        assert_eq!(
            remaining_after_ack(&[1001, 1002, 1003, 1004], &ack),
            vec![1003, 1004]
        );
    }

    #[test]
    fn a_stale_ack_after_a_replay_drops_nothing_new() {
        let ack = OutboxAck { highest_seq: 900 };
        assert_eq!(remaining_after_ack(&[1001], &ack), vec![1001]);
    }
}
