//! Sample-accurate time arithmetic. Fixed items must start on the sample.

/// Output sample rate. One rate everywhere; files are resampled on load.
pub const SAMPLE_RATE: u32 = 48_000;

/// Milliseconds to a sample offset at [`SAMPLE_RATE`]. Exact for whole milliseconds.
#[must_use]
pub const fn ms_to_samples(ms: u64) -> u64 {
    ms * (SAMPLE_RATE as u64) / 1_000
}

/// Sample offset to whole milliseconds, rounded down.
#[must_use]
pub const fn samples_to_ms(samples: u64) -> u64 {
    samples * 1_000 / (SAMPLE_RATE as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whole_milliseconds_round_trip() {
        for ms in [0, 1, 999, 3_600_000, 86_400_000] {
            assert_eq!(samples_to_ms(ms_to_samples(ms)), ms);
        }
    }

    #[test]
    fn one_day_fits_comfortably() {
        assert_eq!(ms_to_samples(86_400_000), 4_147_200_000);
    }
}
