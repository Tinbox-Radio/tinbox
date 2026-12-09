//! The buffer between the thread that renders and the thread that feeds the output.
//!
//! One writer, one reader, a fixed number of frames. Neither side ever waits for the
//! other, locks or allocates: a full ring takes no more, an empty one gives nothing. The
//! samples are atomic cells, so the two halves share them without `unsafe`; on the
//! machines the box runs on, a cell is read and written like a plain number.

use std::sync::{
    Arc,
    atomic::{AtomicU32, AtomicU64, Ordering},
};

use crate::timing::CHANNELS;

#[derive(Debug)]
struct Shared {
    /// Interleaved samples as their bits.
    cells: Box<[AtomicU32]>,
    /// Frames the ring holds at most.
    capacity: u64,
    /// Frames ever put in. Only the writer changes it.
    written: AtomicU64,
    /// Frames ever taken out. Only the reader changes it.
    read: AtomicU64,
}

impl Shared {
    /// The cell index of a frame that was the `frame`-th ever put in.
    fn cell(&self, frame: u64) -> usize {
        // The remainder is below the capacity, which came from a `usize`.
        usize::try_from(frame % self.capacity).unwrap_or(0) * CHANNELS
    }
}

/// The half that puts frames in.
#[derive(Debug)]
pub struct Writer {
    shared: Arc<Shared>,
}

/// The half that takes frames out.
#[derive(Debug)]
pub struct Reader {
    shared: Arc<Shared>,
}

/// A ring that holds `frames` frames of interleaved stereo (at least one).
#[must_use]
pub fn ring(frames: usize) -> (Writer, Reader) {
    let frames = frames.max(1);
    let cells = (0..frames * CHANNELS).map(|_| AtomicU32::new(0)).collect();
    let shared = Arc::new(Shared {
        cells,
        capacity: frames as u64,
        written: AtomicU64::new(0),
        read: AtomicU64::new(0),
    });
    (
        Writer {
            shared: Arc::clone(&shared),
        },
        Reader { shared },
    )
}

impl Writer {
    /// Frames that fit right now. The reader can only make it more.
    #[must_use]
    pub fn free(&self) -> usize {
        let written = self.shared.written.load(Ordering::Relaxed);
        let read = self.shared.read.load(Ordering::Acquire);
        let held = written.saturating_sub(read).min(self.shared.capacity);
        usize::try_from(self.shared.capacity - held).unwrap_or(0)
    }

    /// Frames ever put in.
    #[must_use]
    pub fn written(&self) -> u64 {
        self.shared.written.load(Ordering::Relaxed)
    }

    /// Frames the ring holds at most.
    #[must_use]
    pub fn capacity(&self) -> usize {
        usize::try_from(self.shared.capacity).unwrap_or(usize::MAX)
    }

    /// Puts in as many whole frames of `samples` as fit, from its start, and returns how
    /// many that was.
    pub fn push(&mut self, samples: &[f32]) -> usize {
        let frames = (samples.len() / CHANNELS).min(self.free());
        let written = self.shared.written.load(Ordering::Relaxed);
        let mut cell = self.shared.cell(written);
        for sample in &samples[..frames * CHANNELS] {
            if cell == self.shared.cells.len() {
                cell = 0;
            }
            if let Some(slot) = self.shared.cells.get(cell) {
                slot.store(sample.to_bits(), Ordering::Relaxed);
            }
            cell += 1;
        }
        // Publishing the count after the samples is what lets the reader see them whole.
        self.shared
            .written
            .store(written + frames as u64, Ordering::Release);
        frames
    }
}

impl Reader {
    /// Frames waiting right now. The writer can only make it more.
    #[must_use]
    pub fn available(&self) -> usize {
        let written = self.shared.written.load(Ordering::Acquire);
        let read = self.shared.read.load(Ordering::Relaxed);
        usize::try_from(written.saturating_sub(read).min(self.shared.capacity)).unwrap_or(0)
    }

    /// Frames ever taken out.
    #[must_use]
    pub fn read(&self) -> u64 {
        self.shared.read.load(Ordering::Relaxed)
    }

    /// Takes out as many whole frames as wait and fit in `samples`, to its start, and
    /// returns how many that was. The rest of `samples` is left as it is.
    pub fn pop(&mut self, samples: &mut [f32]) -> usize {
        let frames = (samples.len() / CHANNELS).min(self.available());
        let read = self.shared.read.load(Ordering::Relaxed);
        let mut cell = self.shared.cell(read);
        for sample in &mut samples[..frames * CHANNELS] {
            if cell == self.shared.cells.len() {
                cell = 0;
            }
            if let Some(slot) = self.shared.cells.get(cell) {
                *sample = f32::from_bits(slot.load(Ordering::Relaxed));
            }
            cell += 1;
        }
        self.shared
            .read
            .store(read + frames as u64, Ordering::Release);
        frames
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The frame that is the `n`-th of a test's stream: its number left, the negative
    /// right. Exact in `f32` below 2^24.
    #[expect(clippy::cast_precision_loss, reason = "the tests stay below 2^24")]
    fn frame(n: u64) -> [f32; 2] {
        [n as f32, -(n as f32)]
    }

    fn frames(from: u64, count: u64) -> Vec<f32> {
        (from..from + count).flat_map(frame).collect()
    }

    #[test]
    fn frames_come_out_as_they_went_in() {
        let (mut writer, mut reader) = ring(8);
        assert_eq!(writer.capacity(), 8);
        assert_eq!(writer.free(), 8);
        assert_eq!(reader.available(), 0);

        assert_eq!(writer.push(&frames(0, 5)), 5);
        assert_eq!(writer.free(), 3);
        assert_eq!(reader.available(), 5);

        let mut out = vec![0.0; 3 * CHANNELS];
        assert_eq!(reader.pop(&mut out), 3);
        assert_eq!(out, frames(0, 3));
        assert_eq!(reader.read(), 3);
        assert_eq!(writer.written(), 5);
    }

    #[test]
    fn a_full_ring_takes_no_more_and_an_empty_one_gives_nothing() {
        let (mut writer, mut reader) = ring(4);
        assert_eq!(writer.push(&frames(0, 6)), 4);
        assert_eq!(writer.push(&frames(4, 1)), 0);

        let mut out = vec![9.0; 6 * CHANNELS];
        assert_eq!(reader.pop(&mut out), 4);
        assert_eq!(out[..8], frames(0, 4));
        // What was not filled is left alone.
        assert!(
            out[8..]
                .iter()
                .all(|sample| sample.to_bits() == 9f32.to_bits())
        );
        assert_eq!(reader.pop(&mut out), 0);
    }

    #[test]
    fn the_ring_goes_round() {
        let (mut writer, mut reader) = ring(5);
        let mut next_in = 0;
        let mut next_out = 0;
        let mut out = vec![0.0; 3 * CHANNELS];
        for _ in 0..1_000 {
            next_in += writer.push(&frames(next_in, 3)) as u64;
            let got = reader.pop(&mut out);
            assert_eq!(out[..got * CHANNELS], frames(next_out, got as u64));
            next_out += got as u64;
        }
        assert!(next_out > 2_000);
        assert_eq!(writer.written(), next_in);
    }

    #[test]
    fn half_a_frame_is_never_taken() {
        let (mut writer, mut reader) = ring(4);
        assert_eq!(writer.push(&[1.0, 2.0, 3.0]), 1);
        let mut out = [0.0; 3];
        assert_eq!(reader.pop(&mut out), 1);
        assert_eq!(out[..2], [1.0, 2.0]);
    }

    #[test]
    fn a_ring_of_nothing_still_holds_a_frame() {
        let (writer, _reader) = ring(0);
        assert_eq!(writer.capacity(), 1);
    }

    #[test]
    fn two_threads_pass_a_long_stream_without_losing_or_tearing_a_frame() {
        const FRAMES: u64 = 2_000_000;
        // Sizes that do not divide each other, so the two sides meet at every offset.
        let (mut writer, mut reader) = ring(1_021);

        let producer = std::thread::spawn(move || {
            let mut next = 0;
            while next < FRAMES {
                let count = (FRAMES - next).min(337);
                let pushed = writer.push(&frames(next, count));
                next += pushed as u64;
                if pushed == 0 {
                    std::thread::yield_now();
                }
            }
        });

        let mut out = vec![0.0; 211 * CHANNELS];
        let mut next = 0;
        while next < FRAMES {
            let got = reader.pop(&mut out);
            for (pair, n) in out[..got * CHANNELS].chunks_exact(CHANNELS).zip(next..) {
                assert_eq!(
                    [pair[0].to_bits(), pair[1].to_bits()],
                    frame(n).map(f32::to_bits)
                );
            }
            next += got as u64;
            if got == 0 {
                std::thread::yield_now();
            }
        }
        producer.join().unwrap();
        assert_eq!(reader.read(), FRAMES);
        assert_eq!(reader.available(), 0);
    }
}
