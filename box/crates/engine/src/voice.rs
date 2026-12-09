//! One clip sounding: its source, its level, and how far it is.

use std::fmt;

use crate::{
    log::Clip,
    source::{ClipSource, SourceError},
    timing::CHANNELS,
};

/// The last frames of a clip are faded, so that a cue out in the middle of sound does not
/// click. Five milliseconds.
pub const END_FADE: u64 = 240;

/// A cut that is coming: what would still sound on it fades towards it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cut {
    /// Frames from the first frame of this mix to the cut.
    pub frames_until: u64,
    /// How long the fade is; it ends on the cut.
    pub fade: u64,
}

/// A clip that is playing.
pub struct Voice {
    source: Box<dyn ClipSource>,
    gain: f32,
    flip_right: bool,
    /// Frames played.
    played: u64,
    /// Frames from the start to the segue point, and to the end.
    until_segue: u64,
    length: u64,
    /// Being faded out early: frames of the fade left, and its whole length.
    fading: Option<(u64, u64)>,
    /// The level that fade starts from.
    fade_from: f32,
    /// How far the fade towards a cut had brought the voice down after the last frame
    /// mixed: one when no cut was near.
    toward_cut: f32,
    ended: bool,
    failure: Option<SourceError>,
}

impl fmt::Debug for Voice {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Voice")
            .field("played", &self.played)
            .field("until_segue", &self.until_segue)
            .field("length", &self.length)
            .field("fading", &self.fading)
            .field("ended", &self.ended)
            .field("failure", &self.failure)
            .finish_non_exhaustive()
    }
}

impl Voice {
    #[must_use]
    pub fn new(clip: &Clip, source: Box<dyn ClipSource>) -> Self {
        Self {
            source,
            gain: clip.gain,
            flip_right: clip.flip_right,
            played: 0,
            until_segue: clip.until_segue(),
            length: clip.length(),
            fading: None,
            fade_from: 1.0,
            toward_cut: 1.0,
            ended: clip.length() == 0,
            failure: None,
        }
    }

    /// Frames played so far.
    #[must_use]
    pub const fn played(&self) -> u64 {
        self.played
    }

    /// Frames until the next entry starts. Zero once the segue point is reached or the
    /// audio has ended before it.
    #[must_use]
    pub const fn frames_to_segue(&self) -> u64 {
        if self.ended {
            0
        } else {
            self.until_segue.saturating_sub(self.played)
        }
    }

    /// The next entry may start.
    #[must_use]
    pub const fn at_segue(&self) -> bool {
        self.frames_to_segue() == 0
    }

    /// Nothing more will sound.
    #[must_use]
    pub const fn finished(&self) -> bool {
        self.ended
    }

    /// The source broke while playing.
    #[must_use]
    pub const fn failure(&self) -> Option<&SourceError> {
        self.failure.as_ref()
    }

    /// Fades the voice out over `frames` from where it is and ends it there.
    pub fn fade_out(&mut self, frames: u64) {
        if frames == 0 {
            self.ended = true;
        } else if self.fading.is_none() {
            self.fading = Some((frames, frames));
        }
    }

    /// The cut this voice was fading towards has passed without the voice being stopped
    /// on it: fades the rest out over `frames`, from the level the fade towards the cut
    /// had brought it down to. A voice that had not been turned down fades from its full
    /// level.
    pub fn fade_out_after_cut(&mut self, frames: u64) {
        if self.fading.is_none() {
            self.fade_from = self.toward_cut;
        }
        self.fade_out(if self.toward_cut > 0.0 { frames } else { 0 });
    }

    /// Adds the next frames of the voice to `out` (interleaved stereo) and returns how many
    /// it added. Fewer than `out` holds means the voice has ended. `scratch` must be at
    /// least as long as `out`.
    pub fn mix(&mut self, out: &mut [f32], scratch: &mut [f32], cut: Option<Cut>) -> usize {
        if self.ended {
            return 0;
        }
        let mut want = (out.len().min(scratch.len()) / CHANNELS) as u64;
        want = want.min(self.length.saturating_sub(self.played));
        if let Some((left, _)) = self.fading {
            want = want.min(left);
        }
        let want = usize::try_from(want).unwrap_or(usize::MAX);
        let got = match self.source.read(&mut scratch[..want * CHANNELS]) {
            Ok(frames) => frames.min(want),
            Err(e) => {
                self.failure = Some(e);
                self.ended = true;
                return 0;
            }
        };

        let to_end = self.length.saturating_sub(self.played);
        let frames = got as u64;
        // Only what would still sound at the cut fades towards it: a time signal that ends
        // on the hour is not turned down.
        let cut = cut.filter(|cut| to_end > cut.frames_until);
        let plain = self.fading.is_none()
            && to_end.saturating_sub(frames) >= END_FADE
            && cut.is_none_or(|cut| cut.frames_until.saturating_sub(frames) >= cut.fade);
        let right = if self.flip_right { -1.0 } else { 1.0 };
        let pairs = out
            .chunks_exact_mut(CHANNELS)
            .zip(scratch.chunks_exact(CHANNELS));
        if plain {
            for (into, from) in pairs.take(got) {
                into[0] += from[0] * self.gain;
                into[1] += from[1] * self.gain * right;
            }
        } else {
            for ((into, from), n) in pairs.take(got).zip(0u64..) {
                let mut gain = self.gain;
                gain *= ramp(to_end.saturating_sub(n), END_FADE);
                if let Some(cut) = cut {
                    gain *= ramp(cut.frames_until.saturating_sub(n), cut.fade);
                }
                if let Some((left, whole)) = self.fading {
                    gain *= self.fade_from * ramp(left.saturating_sub(n), whole);
                }
                into[0] += from[0] * gain;
                into[1] += from[1] * gain * right;
            }
        }

        self.played += frames;
        self.toward_cut = cut.map_or(1.0, |cut| {
            ramp(cut.frames_until.saturating_sub(frames), cut.fade)
        });
        if let Some((left, whole)) = self.fading {
            self.fading = Some((left.saturating_sub(frames), whole));
        }
        let faded = self.fading.is_some_and(|(left, _)| left == 0);
        if got < want || self.played >= self.length || faded {
            self.ended = true;
        }
        got
    }
}

/// The level of a fade with `left` frames to go out of `whole`: one before the fade, down
/// to nothing at its end.
fn ramp(left: u64, whole: u64) -> f32 {
    if left >= whole {
        return 1.0;
    }
    #[expect(
        clippy::cast_precision_loss,
        reason = "fades are a few seconds of frames, exact in f32"
    )]
    let level = left as f32 / whole as f32;
    level
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::testing::{Signal, Tone};

    fn clip(cue_in: u64, segue: u64, cue_out: u64) -> Clip {
        Clip {
            item_id: Arc::from("itm"),
            sha256: Arc::from("sha"),
            cue_in,
            segue,
            cue_out,
            gain: 1.0,
            flip_right: false,
        }
    }

    fn voice(clip: &Clip, tone: Tone) -> Voice {
        Voice::new(clip, Box::new(tone.source(clip.cue_in)))
    }

    fn mix(voice: &mut Voice, frames: usize, cut: Option<Cut>) -> (Vec<f32>, usize) {
        let mut out = vec![0.0; frames * 2];
        let mut scratch = vec![0.0; frames * 2];
        let got = voice.mix(&mut out, &mut scratch, cut);
        (out, got)
    }

    #[test]
    fn a_voice_plays_its_window_and_ends_with_a_short_fade() {
        let clip = clip(100, 700, 1_100);
        let mut voice = voice(&clip, Tone::new(Signal::Level(0.5), 5_000));
        assert_eq!(voice.frames_to_segue(), 600);

        let (out, got) = mix(&mut voice, 600, None);
        assert_eq!(got, 600);
        assert!(
            out.iter()
                .all(|sample| sample.to_bits() == 0.5f32.to_bits())
        );
        assert!(voice.at_segue());
        assert!(!voice.finished());

        // 400 frames are left, of which the last 240 fade.
        let (out, got) = mix(&mut voice, 500, None);
        assert_eq!(got, 400);
        assert!(voice.finished());
        assert!(
            out[..2 * 161]
                .iter()
                .all(|sample| sample.to_bits() == 0.5f32.to_bits())
        );
        assert!((out[2 * 161] - 0.5 * 239.0 / 240.0).abs() < 1e-6);
        assert!((out[2 * 399] - 0.5 / 240.0).abs() < 1e-6);
        assert!(out[2 * 400..].iter().all(|sample| *sample == 0.0));
        assert_eq!(voice.played(), 1_000);
        assert_eq!(mix(&mut voice, 10, None).1, 0);
    }

    #[test]
    fn gain_and_a_turned_right_channel_are_applied() {
        let mut clip = clip(0, 1_000, 1_000);
        clip.gain = 0.5;
        clip.flip_right = true;
        let mut voice = voice(&clip, Tone::new(Signal::Level(0.5), 5_000));
        let (out, _) = mix(&mut voice, 4, None);
        assert_eq!(out, [0.25, -0.25, 0.25, -0.25, 0.25, -0.25, 0.25, -0.25]);
    }

    #[test]
    fn a_voice_adds_to_what_is_there() {
        let clip = clip(0, 1_000, 1_000);
        let mut voice = voice(&clip, Tone::new(Signal::Level(0.25), 5_000));
        let mut out = vec![0.5; 8];
        let mut scratch = vec![0.0; 8];
        voice.mix(&mut out, &mut scratch, None);
        assert_eq!(out, [0.75; 8]);
    }

    #[test]
    fn the_source_starts_at_the_cue_in() {
        let clip = clip(300, 5_000, 5_000);
        let mut voice = voice(&clip, Tone::new(Signal::Count, 5_000));
        let (out, _) = mix(&mut voice, 3, None);
        assert_eq!(out[0].to_bits(), Signal::count(300).to_bits());
        assert_eq!(out[4].to_bits(), Signal::count(302).to_bits());
    }

    #[test]
    fn a_file_shorter_than_its_cue_points_ends_where_the_audio_ends() {
        let clip = clip(0, 900, 1_000);
        let mut voice = voice(&clip, Tone::new(Signal::Level(0.5), 300));
        let (out, got) = mix(&mut voice, 500, None);
        assert_eq!(got, 300);
        assert!(voice.finished());
        assert!(voice.at_segue());
        assert!(voice.failure().is_none());
        assert_eq!(out[2 * 299].to_bits(), 0.5f32.to_bits());
    }

    #[test]
    fn a_source_that_breaks_ends_the_voice_and_says_why() {
        let clip = clip(0, 900, 1_000);
        let mut voice = voice(&clip, Tone::new(Signal::Level(0.5), 5_000).breaking_at(200));
        assert_eq!(mix(&mut voice, 200, None).1, 200);
        assert!(!voice.finished());
        assert_eq!(mix(&mut voice, 200, None).1, 0);
        assert!(voice.finished());
        assert!(voice.at_segue());
        assert!(matches!(voice.failure(), Some(SourceError::Missing)));
    }

    #[test]
    fn everything_fades_towards_a_cut_and_is_silent_on_it() {
        let clip = clip(0, 100_000, 100_000);
        let mut voice = voice(&clip, Tone::new(Signal::Level(1.0), 100_000));
        // The cut is 150 frames away and the fade is 100 long: 50 frames at full level.
        let cut = Cut {
            frames_until: 150,
            fade: 100,
        };
        let (out, got) = mix(&mut voice, 150, Some(cut));
        assert_eq!(got, 150);
        assert!(
            out[..100]
                .iter()
                .all(|sample| sample.to_bits() == 1f32.to_bits())
        );
        assert!((out[2 * 50] - 1.0).abs() < 1e-6);
        assert!((out[2 * 51] - 0.99).abs() < 1e-6);
        assert!((out[2 * 100] - 0.5).abs() < 1e-6);
        assert!((out[2 * 149] - 0.01).abs() < 1e-6);
        // A frame on the cut itself would be silent.
        let on_the_cut = Cut {
            frames_until: 0,
            fade: 100,
        };
        let (out, _) = mix(&mut voice, 1, Some(on_the_cut));
        assert_eq!(out, [0.0, 0.0]);
    }

    #[test]
    fn a_voice_that_ends_by_the_cut_is_not_turned_down() {
        let clip = clip(0, 1_000, 1_000);
        let mut voice = voice(&clip, Tone::new(Signal::Level(1.0), 1_000));
        // The cut comes exactly when the clip ends: all of it plays at full level, up to
        // its own last five milliseconds.
        let cut = Cut {
            frames_until: 1_000,
            fade: 600,
        };
        let (out, got) = mix(&mut voice, 1_000, Some(cut));
        assert_eq!(got, 1_000);
        assert!(
            out[..2 * 761]
                .iter()
                .all(|sample| sample.to_bits() == 1f32.to_bits())
        );
        assert!(voice.finished());

        // One frame longer and it would be cut: it fades.
        let longer = super::tests::clip(0, 1_001, 1_001);
        let mut voice = Voice::new(
            &longer,
            Box::new(Tone::new(Signal::Level(1.0), 2_000).source(0)),
        );
        let (out, _) = mix(&mut voice, 1_000, Some(cut));
        assert!((out[2 * 700] - 0.5).abs() < 1e-6);
    }

    #[test]
    fn a_voice_told_to_fade_out_does_and_ends() {
        let clip = clip(0, 100_000, 100_000);
        let mut voice = voice(&clip, Tone::new(Signal::Level(1.0), 100_000));
        voice.fade_out(4);
        voice.fade_out(1_000);
        let (out, got) = mix(&mut voice, 10, None);
        assert_eq!(got, 4);
        assert_eq!(&out[..8], [1.0, 1.0, 0.75, 0.75, 0.5, 0.5, 0.25, 0.25]);
        assert!(voice.finished());

        let mut voice = Voice::new(&clip, Box::new(Tone::new(Signal::Level(1.0), 10).source(0)));
        voice.fade_out(0);
        assert!(voice.finished());
    }

    #[test]
    fn a_voice_left_playing_past_its_cut_fades_out_from_where_the_cut_had_brought_it() {
        let clip = clip(0, 100_000, 100_000);
        let cut = Cut {
            frames_until: 150,
            fade: 100,
        };
        // Half of the fade towards the cut has played: the voice is at half its level.
        let mut voice = voice(&clip, Tone::new(Signal::Level(1.0), 100_000));
        mix(&mut voice, 100, Some(cut));
        voice.fade_out_after_cut(4);
        let (out, got) = mix(&mut voice, 10, None);
        assert_eq!(got, 4);
        assert_eq!(
            &out[..8],
            [0.5, 0.5, 0.375, 0.375, 0.25, 0.25, 0.125, 0.125]
        );
        assert!(voice.finished());

        // The cut had brought it down to nothing: it ends without a sound.
        let mut silent = Voice::new(
            &clip,
            Box::new(Tone::new(Signal::Level(1.0), 100_000).source(0)),
        );
        mix(&mut silent, 150, Some(cut));
        silent.fade_out_after_cut(4);
        assert!(silent.finished());

        // It was not being turned down: it fades from its full level.
        let mut full = Voice::new(
            &clip,
            Box::new(Tone::new(Signal::Level(1.0), 100_000).source(0)),
        );
        mix(&mut full, 10, None);
        full.fade_out_after_cut(4);
        let (out, _) = mix(&mut full, 10, None);
        assert_eq!(&out[..8], [1.0, 1.0, 0.75, 0.75, 0.5, 0.5, 0.25, 0.25]);
    }

    #[test]
    fn a_clip_of_no_length_has_ended_before_it_starts() {
        let clip = clip(500, 500, 500);
        let mut voice = voice(&clip, Tone::new(Signal::Level(1.0), 10_000));
        assert!(voice.finished());
        assert!(voice.at_segue());
        assert_eq!(mix(&mut voice, 10, None).1, 0);
    }
}
