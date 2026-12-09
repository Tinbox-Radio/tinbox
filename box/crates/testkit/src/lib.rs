//! Test support for the box crates.
//!
//! Planned here (see the stack doc's Testing section): a fake cloud for the agent,
//! a day renderer that plays a log into a file, and the soak harness. Tests never
//! sleep on the wall clock; they advance a [`SimClock`].

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

/// A monotonic clock in milliseconds that only moves when a test advances it.
#[derive(Debug, Clone, Default)]
pub struct SimClock {
    now_ms: Arc<AtomicU64>,
}

impl SimClock {
    #[must_use]
    pub fn new(start_ms: u64) -> Self {
        Self {
            now_ms: Arc::new(AtomicU64::new(start_ms)),
        }
    }

    #[must_use]
    pub fn now_ms(&self) -> u64 {
        self.now_ms.load(Ordering::SeqCst)
    }

    pub fn advance_ms(&self, ms: u64) {
        self.now_ms.fetch_add(ms, Ordering::SeqCst);
    }
}

/// A scratch folder of its own for one test, made empty and removed when the test ends.
#[derive(Debug)]
pub struct Scratch(PathBuf);

impl Scratch {
    /// `name` must be the test's own: two tests with one name would share a folder.
    pub fn new(name: &str) -> io::Result<Self> {
        let path = std::env::temp_dir().join(format!("tinbox-{name}-{}", std::process::id()));
        match fs::remove_dir_all(&path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        fs::create_dir_all(&path)?;
        Ok(Self(path))
    }

    #[must_use]
    pub fn path(&self) -> &Path {
        &self.0
    }

    /// A path below the folder.
    #[must_use]
    pub fn join(&self, below: impl AsRef<Path>) -> PathBuf {
        self.0.join(below)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::{Scratch, SimClock};

    #[test]
    fn a_scratch_folder_is_empty_and_gone_after_the_test() -> std::io::Result<()> {
        let path = {
            let scratch = Scratch::new("testkit-scratch")?;
            std::fs::write(scratch.join("left.txt"), "x")?;
            let again = Scratch::new("testkit-scratch")?;
            assert!(!again.join("left.txt").exists());
            again.path().to_path_buf()
        };
        assert!(!path.exists());
        Ok(())
    }

    #[test]
    fn clones_share_time() {
        let a = SimClock::new(1_000);
        let b = a.clone();
        a.advance_ms(500);
        assert_eq!(b.now_ms(), 1_500);
    }
}
