//! A new system for the box: the bundle the cloud offers, fetched ahead of time, and the
//! moment the box is asked to take it.
//!
//! The agent runs as the player's user and may not talk to RAUC. It fetches the bundle into a
//! folder of its own (`bundles/`, laid out as the media folder is) and, at the offer's
//! `installAt`, writes a request: the file `install`, one line `<sha256> <version>`. A unit of
//! root's watches for that file (`tinbox-system-install.path`). It checks the request and the
//! bundle, writes down in a folder of root's what it is about to install (`tried`: the line,
//! this start of the machine's boot id and `installing`), takes the request away and has RAUC
//! install the bundle; the machine then starts again into the new system, which is on trial
//! (see `box/image/README.md`, "A new system"). When RAUC will not take the bundle, `tried`
//! says `refused` instead.
//!
//! While root's unit installs, `tried` names this start of the machine, and nothing is asked
//! again. A system that did not work leaves the box on the system it had, after another start,
//! with `tried` still naming the other one. The agent then writes that bundle down under its
//! own `refused/` and never asks for it again, as it does for a bundle RAUC refused: a box that
//! went back is not sent round in circles.
//!
//! Each start of the machine in which the cloud answered is written down (`reached`: the boot
//! id). A new system on trial is kept only once its agent has reached the cloud from it, on a
//! machine that is a station's box: a box that took a system from which it can no longer reach
//! its cloud would never get another.

use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};

use tinbox_contract::box_v1::{Sha256, SystemOffer, SystemVersion};

use crate::store::Media;

/// The request root's unit acts on.
pub const REQUEST: &str = "install";
/// What root's unit installed last, in root's own folder.
pub const TRIED: &str = "/var/lib/tinbox/system/tried";
/// Bundles that will not be asked for again, by name; each holds the version it was.
pub const REFUSED: &str = "refused";
/// The bundles, as the media folder holds audio.
pub const BUNDLES: &str = "bundles";
/// Beside `TRIED`: the boot id of the start in which `system-trial` kept the system it was on.
pub const KEPT: &str = "kept";
/// The boot id of the start of the machine in which the agent last heard the cloud answer.
/// A new system on trial is kept only once this names its start (`system-trial`).
pub const REACHED: &str = "reached";

/// The box's folder of new systems, and the system it runs.
#[derive(Debug, Clone)]
pub struct NewSystems {
    folder: PathBuf,
    /// What root's unit installed last (`TRIED` on a box).
    tried: PathBuf,
    bundles: Media,
    running: Option<SystemVersion>,
    /// This start of the machine (`/proc/sys/kernel/random/boot_id`).
    boot: String,
    /// Whether `reached` was written in this start.
    told_reached: bool,
    /// Whether the machine started on trial of the system it runs (`tinbox.trial=this`).
    on_trial: bool,
}

/// Where the box is with a new system, as `system_step` says it to the cloud (the contract's
/// `BoxMetric`); the number is the step's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemStep {
    Nothing = 0,
    Fetching = 1,
    /// The bundle is here and waits for its moment.
    Waiting = 2,
    /// Asked for: root's unit puts it on, then the machine starts again.
    Installing = 3,
    OnTrial = 4,
    Kept = 5,
    /// It did not work or would not go on: the box is back on the system it had.
    GivenUp = 6,
}

impl SystemStep {
    #[must_use]
    pub fn number(self) -> f64 {
        f64::from(self as u8)
    }
}

/// A step, and the bundle it is about while it is fetched or waits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemProgress {
    pub step: SystemStep,
    /// The bundle and how big it is: how much of it is here is looked up as it is told.
    pub bundle: Option<(Sha256, u64)>,
}

/// What a line of `install` or `trying` says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Named {
    pub sha256: Sha256,
    pub version: SystemVersion,
}

impl NewSystems {
    /// `running` is the system this box started: none on a machine that is not a Tinbox disk,
    /// which is offered nothing and takes nothing.
    /// `tried` is where root's unit writes down what it installed last, and `boot` names this
    /// start of the machine as root's unit writes it there.
    pub fn new(
        folder: impl Into<PathBuf>,
        tried: impl Into<PathBuf>,
        running: Option<SystemVersion>,
        boot: impl Into<String>,
    ) -> Self {
        let folder = folder.into();
        Self {
            bundles: Media::new(folder.join(BUNDLES)),
            folder,
            tried: tried.into(),
            running,
            boot: boot.into(),
            told_reached: false,
            on_trial: false,
        }
    }

    /// The machine started on trial of the system it runs, as GRUB told the kernel.
    #[must_use]
    pub const fn with_trial(mut self, on_trial: bool) -> Self {
        self.on_trial = on_trial;
        self
    }

    /// Where the box is with a new system, given what the cloud offers. An offer for this
    /// box comes first: fetched, waiting, asked. Then one it gave up. Then the system it
    /// runs, when root's unit last put that one on: on trial until `system-trial` kept it
    /// in this start.
    #[must_use]
    pub fn progress(&self, offered: Option<&SystemOffer>) -> SystemProgress {
        let bare = |step| SystemProgress { step, bundle: None };
        if let Some(offer) = offered {
            let bundle = Some((offer.file.sha256.clone(), offer.file.size_bytes));
            if self.wants(offer) {
                let step = if self.asked() {
                    SystemStep::Installing
                } else if self.bundles.size_of(&offer.file.sha256) == Some(offer.file.size_bytes) {
                    SystemStep::Waiting
                } else {
                    SystemStep::Fetching
                };
                return SystemProgress { step, bundle };
            }
            if self.running.as_ref() != Some(&offer.version) && self.is_refused(&offer.file.sha256)
            {
                return bare(SystemStep::GivenUp);
            }
        }
        let put_on = read_tried(&self.tried).is_some_and(|tried| {
            tried.outcome == Outcome::Installing
                && self.running.as_ref() == Some(&tried.named.version)
        });
        if !put_on {
            return bare(SystemStep::Nothing);
        }
        let kept = fs::read_to_string(self.tried.with_file_name(KEPT))
            .is_ok_and(|boot| boot.trim() == self.boot);
        bare(if self.on_trial && !kept {
            SystemStep::OnTrial
        } else {
            SystemStep::Kept
        })
    }

    #[must_use]
    pub fn bundles(&self) -> &Media {
        &self.bundles
    }

    #[must_use]
    pub fn running(&self) -> Option<&SystemVersion> {
        self.running.as_ref()
    }

    /// Whether this offer is one for this box to take: it runs from a Tinbox disk, runs
    /// another system, and has not refused that bundle before.
    #[must_use]
    pub fn wants(&self, offer: &SystemOffer) -> bool {
        self.running
            .as_ref()
            .is_some_and(|running| *running != offer.version)
            && !self.is_refused(&offer.file.sha256)
    }

    #[must_use]
    pub fn is_refused(&self, sha256: &Sha256) -> bool {
        self.folder.join(REFUSED).join(sha256.as_str()).exists()
    }

    /// Whether a request waits for root's unit, or root's unit is at it since this start of
    /// the machine.
    #[must_use]
    pub fn asked(&self) -> bool {
        self.folder.join(REQUEST).exists()
            || read_tried(&self.tried).is_some_and(|tried| {
                tried.outcome == Outcome::Installing && tried.boot == self.boot
            })
    }

    /// Asks root's unit to install the bundle and start the machine again from it.
    pub fn ask(&self, offer: &SystemOffer) -> io::Result<()> {
        write_line(
            &self.folder.join(REQUEST),
            &format!("{} {}", offer.file.sha256.as_str(), offer.version.as_str()),
        )
    }

    /// The cloud answered in this start of the machine: it has the system the box runs,
    /// which the agent tells it as it signs in. Written once.
    pub fn reached(&mut self) -> io::Result<()> {
        if !self.told_reached {
            write_line(&self.folder.join(REACHED), &self.boot)?;
            self.told_reached = true;
        }
        Ok(())
    }

    /// Looks at what root's unit tried last. When RAUC refused it, or the box runs another
    /// system than that one in a later start (the new system did not work and the box went
    /// back), the bundle is written down as refused and its name is given, once.
    pub fn look_back(&self) -> io::Result<Option<Named>> {
        let Some(tried) = read_tried(&self.tried) else {
            return Ok(None);
        };
        let given_up = match tried.outcome {
            Outcome::Refused => true,
            // Being installed, or the new system runs (on trial, or kept): nothing to say.
            Outcome::Installing => {
                tried.boot != self.boot && self.running.as_ref() != Some(&tried.named.version)
            }
        };
        if !given_up || self.is_refused(&tried.named.sha256) {
            return Ok(None);
        }
        write_line(
            &self.folder.join(REFUSED).join(tried.named.sha256.as_str()),
            tried.named.version.as_str(),
        )?;
        Ok(Some(tried.named))
    }

    /// Keeps the bundle of this offer and nothing else: a box holds one new system at most.
    pub fn keep_only(&self, offer: Option<&Sha256>) -> io::Result<()> {
        for held in self.bundles.held()? {
            if Some(&held.sha256) != offer {
                self.bundles.remove(&held.sha256)?;
            }
        }
        let keep = offer.into_iter().collect();
        self.bundles.sweep_parts(&keep)?;
        Ok(())
    }
}

/// How root's unit came on with a bundle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    /// Handed to RAUC; the machine starts again into it once RAUC has written it.
    Installing,
    /// RAUC would not take it.
    Refused,
}

/// What root's unit wrote down: the bundle, the start of the machine it was tried in, and how
/// that went.
struct Tried {
    named: Named,
    boot: String,
    outcome: Outcome,
}

/// `<sha256> <version> <boot id> <installing|refused>`, as root's unit writes `tried`; none
/// when it is not that.
fn read_tried(path: &Path) -> Option<Tried> {
    let text = fs::read_to_string(path).ok()?;
    let words: Vec<&str> = text.split_whitespace().collect();
    let [sha256, version, boot, outcome] = words[..] else {
        return None;
    };
    Some(Tried {
        named: Named {
            sha256: sha256.parse().ok()?,
            version: version.parse().ok()?,
        },
        boot: boot.to_owned(),
        outcome: match outcome {
            "installing" => Outcome::Installing,
            "refused" => Outcome::Refused,
            _ => return None,
        },
    })
}

/// A line under another name, moved into place: root's unit never reads half of one.
fn write_line(path: &Path, line: &str) -> io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let mut scratch = path.as_os_str().to_owned();
    scratch.push(".new");
    let scratch = PathBuf::from(scratch);
    let mut file = File::create(&scratch)?;
    file.write_all(line.as_bytes())?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    fs::rename(&scratch, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tinbox_testkit::Scratch;

    const BOOT: &str = "6c1d7c1e-0000-4000-8000-000000000002";
    const EARLIER: &str = "6c1d7c1e-0000-4000-8000-000000000001";

    fn offer(sha: char, version: &str) -> SystemOffer {
        serde_json::from_value(serde_json::json!({
            "version": version,
            "file": { "sha256": sha.to_string().repeat(64), "sizeBytes": 10 },
            "installAt": "2026-12-23T03:00:00Z",
        }))
        .unwrap()
    }

    fn version(text: &str) -> SystemVersion {
        text.parse().unwrap()
    }

    fn systems(scratch: &Scratch, running: Option<&str>) -> NewSystems {
        NewSystems::new(
            scratch.join("systems"),
            scratch.join("tried"),
            running.map(version),
            BOOT,
        )
    }

    /// What root's unit writes down.
    fn root_tried(scratch: &Scratch, sha: char, boot: &str, outcome: &str) {
        fs::write(
            scratch.join("tried"),
            format!(
                "{} 20261218.bbbbbbb {boot} {outcome}\n",
                sha.to_string().repeat(64)
            ),
        )
        .unwrap();
    }

    fn sha(c: char) -> Sha256 {
        c.to_string().repeat(64).parse().unwrap()
    }

    #[test]
    fn only_a_tinbox_disk_running_another_system_takes_one() {
        let scratch = Scratch::new("agent-systems-1").unwrap();
        assert!(!systems(&scratch, None).wants(&offer('a', "20261218.bbbbbbb")));
        let boxed = systems(&scratch, Some("20261201.aaaaaaa"));
        assert!(boxed.wants(&offer('a', "20261218.bbbbbbb")));
        assert!(!boxed.wants(&offer('a', "20261201.aaaaaaa")));
    }

    #[test]
    fn a_request_is_one_line_root_can_read() {
        let scratch = Scratch::new("agent-systems-2").unwrap();
        let systems = systems(&scratch, Some("20261201.aaaaaaa"));
        assert!(!systems.asked());
        systems.ask(&offer('b', "20261218.bbbbbbb")).unwrap();
        assert!(systems.asked());
        assert_eq!(
            fs::read_to_string(scratch.join("systems").join(REQUEST)).unwrap(),
            format!("{} 20261218.bbbbbbb\n", "b".repeat(64))
        );
        assert!(!scratch.join("systems/install.new").exists());
    }

    #[test]
    fn a_system_that_did_not_work_is_never_asked_for_again() {
        let scratch = Scratch::new("agent-systems-3").unwrap();
        root_tried(&scratch, 'b', EARLIER, "installing");

        // In the new system, on trial or kept: nothing is said and nothing changes.
        let new = systems(&scratch, Some("20261218.bbbbbbb"));
        assert_eq!(new.look_back().unwrap(), None);
        assert!(!new.is_refused(&sha('b')));

        // Back on the system it had: the bundle is refused, said once.
        let back = systems(&scratch, Some("20261201.aaaaaaa"));
        assert_eq!(
            back.look_back().unwrap(),
            Some(Named {
                sha256: sha('b'),
                version: version("20261218.bbbbbbb"),
            })
        );
        assert_eq!(back.look_back().unwrap(), None);
        assert!(back.is_refused(&sha('b')));
        assert!(!back.wants(&offer('b', "20261218.bbbbbbb")));
        // Another bundle, even under the same version, may still be taken.
        assert!(back.wants(&offer('c', "20261218.bbbbbbb")));
    }

    #[test]
    fn a_bundle_rauc_refused_is_never_asked_for_again() {
        let scratch = Scratch::new("agent-systems-7").unwrap();
        root_tried(&scratch, 'b', BOOT, "refused");
        let systems = systems(&scratch, Some("20261201.aaaaaaa"));
        assert!(!systems.asked());
        assert_eq!(
            systems.look_back().unwrap().map(|named| named.sha256),
            Some(sha('b'))
        );
        assert_eq!(systems.look_back().unwrap(), None);
        assert!(!systems.wants(&offer('b', "20261218.bbbbbbb")));
    }

    #[test]
    fn while_root_installs_nothing_is_asked_again_or_given_up() {
        let scratch = Scratch::new("agent-systems-6").unwrap();
        root_tried(&scratch, 'b', BOOT, "installing");
        let systems = systems(&scratch, Some("20261201.aaaaaaa"));
        assert!(systems.asked());
        assert_eq!(systems.look_back().unwrap(), None);
        assert!(!systems.is_refused(&sha('b')));
    }

    #[test]
    fn the_start_in_which_the_cloud_answered_is_written_down() {
        let scratch = Scratch::new("agent-systems-8").unwrap();
        systems(&scratch, Some("20261201.aaaaaaa"))
            .reached()
            .unwrap();
        assert_eq!(
            fs::read_to_string(scratch.join("systems").join(REACHED)).unwrap(),
            format!("{BOOT}\n")
        );
    }

    #[test]
    fn a_line_that_is_not_one_is_nothing() {
        let scratch = Scratch::new("agent-systems-4").unwrap();
        for line in [
            "not a line\n",
            &format!("{} 1 {BOOT} maybe\n", "b".repeat(64)),
        ] {
            fs::write(scratch.join("tried"), line).unwrap();
            let systems = systems(&scratch, Some("20261201.aaaaaaa"));
            assert_eq!(systems.look_back().unwrap(), None);
            assert!(!systems.asked());
        }
    }

    #[test]
    fn the_box_holds_the_bundle_it_is_offered_and_no_other() {
        let scratch = Scratch::new("agent-systems-5").unwrap();
        let systems = systems(&scratch, Some("20261201.aaaaaaa"));
        let (old, new) = (sha('a'), sha('b'));
        for sha in [&old, &new] {
            let path = systems.bundles().path_of(sha);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"bundle").unwrap();
        }
        systems.keep_only(Some(&new)).unwrap();
        assert_eq!(systems.bundles().size_of(&old), None);
        assert_eq!(systems.bundles().size_of(&new), Some(6));
        systems.keep_only(None).unwrap();
        assert_eq!(systems.bundles().size_of(&new), None);
    }

    #[test]
    fn where_the_box_is_with_a_new_system_is_told_step_by_step() {
        let scratch = Scratch::new("agent-systems-progress").unwrap();
        let systems = systems(&scratch, Some("20261201.aaaaaaa"));
        let next = offer('c', "20261218.bbbbbbb");
        let fetching = SystemProgress {
            step: SystemStep::Fetching,
            bundle: Some((sha('c'), 10)),
        };
        assert_eq!(systems.progress(None).step, SystemStep::Nothing);
        assert_eq!(systems.progress(Some(&next)), fetching);
        // Half of it here is still fetching; all of it waits for its moment.
        let mut partial = systems.bundles().resume(&sha('c')).unwrap();
        partial.write(b"01234").unwrap();
        assert_eq!(systems.progress(Some(&next)), fetching);
        partial.write(b"56789").unwrap();
        systems.bundles().commit(partial).unwrap();
        assert_eq!(systems.progress(Some(&next)).step, SystemStep::Waiting);
        systems.ask(&next).unwrap();
        assert_eq!(systems.progress(Some(&next)).step, SystemStep::Installing);
        // Root's unit took the request and put it on in this start.
        fs::remove_file(scratch.join("systems").join(REQUEST)).unwrap();
        root_tried(&scratch, 'c', BOOT, "installing");
        assert_eq!(systems.progress(Some(&next)).step, SystemStep::Installing);

        // The next start is from it, on trial; kept once system-trial says so for this start.
        let started = NewSystems::new(
            scratch.join("systems"),
            scratch.join("tried"),
            Some(version("20261218.bbbbbbb")),
            EARLIER,
        )
        .with_trial(true);
        root_tried(&scratch, 'c', BOOT, "installing");
        assert_eq!(started.progress(None).step, SystemStep::OnTrial);
        fs::write(scratch.join(KEPT), format!("{BOOT}\n")).unwrap();
        assert_eq!(started.progress(None).step, SystemStep::OnTrial);
        fs::write(scratch.join(KEPT), format!("{EARLIER}\n")).unwrap();
        assert_eq!(started.progress(None).step, SystemStep::Kept);
        // A later start, not on trial, still runs what was put on: kept.
        let later = NewSystems::new(
            scratch.join("systems"),
            scratch.join("tried"),
            Some(version("20261218.bbbbbbb")),
            "6c1d7c1e-0000-4000-8000-000000000003",
        );
        assert_eq!(later.progress(None).step, SystemStep::Kept);
    }

    #[test]
    fn a_system_given_up_is_told_while_it_is_still_offered() {
        let scratch = Scratch::new("agent-systems-given-up").unwrap();
        let back = NewSystems::new(
            scratch.join("systems"),
            scratch.join("tried"),
            Some(version("20261201.aaaaaaa")),
            BOOT,
        );
        root_tried(&scratch, 'd', EARLIER, "installing");
        assert!(back.look_back().unwrap().is_some());
        let offered = offer('d', "20261218.bbbbbbb");
        assert_eq!(back.progress(Some(&offered)).step, SystemStep::GivenUp);
        // A system that did not run is never told as kept.
        assert_eq!(back.progress(None).step, SystemStep::Nothing);
        assert!((SystemStep::GivenUp.number() - 6.0).abs() < f64::EPSILON);
    }
}
