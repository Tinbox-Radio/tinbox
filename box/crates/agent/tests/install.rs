//! The installer on a Tinbox stick: `usr/lib/tinbox/installer` under `box/image`, which a
//! machine started from the stick runs in its initrd, run here on a made-up machine.
//!
//! The machine is a folder laid before `/sys`, `/dev`, `/proc` and `/run`: its disks are
//! files, and what the kernel would say of them is written by the test. The installer is
//! given nothing to call but what an initrd has: a shell, the small tools every initrd
//! holds, and the four the initrd's hook lays in for it. Unpacking, emptying a disk,
//! mounting and everything that ends a machine are stand-ins that write down what they
//! were told; writing a disk, reading it back and its SHA-256 are the real `dd` and
//! `sha256sum`, on those files. A real stick in a real (virtual) machine is the trial,
//! `box/image/try.sh`.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    collections::BTreeSet,
    fmt::Write as _,
    fs,
    io::Write,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use image::{image, in_tree, lines, read};
use sha2::{Digest, Sha256};
use tinbox_testkit::Scratch;

const INSTALLER: &str = "/usr/lib/tinbox/installer";
const HOOK: &str = "/usr/share/initramfs-tools/hooks/tinbox-install";
const BOOT_SCRIPT: &str = "/usr/share/initramfs-tools/scripts/tinbox-install";
const VERSION: &str = "20261211.abc1234";
const CLOUD: &str = "https://tinbox.example";
const MIB: usize = 1024 * 1024;
/// What a disk holds before anything is written to it.
const OLD: u8 = 0xEE;

/// What every initrd has for a script to call, whichever distribution made it.
const IN_EVERY_INITRD: [&str; 7] = [
    "mkdir", "mount", "umount", "sleep", "sync", "reboot", "poweroff",
];
/// What the initrd's hook lays in for the installer.
const LAID_IN: [&str; 4] = ["dd", "sha256sum", "zstd", "blkdiscard"];
/// Of those, the ones that are the machine's real ones here. The rest are stand-ins.
const REAL: [&str; 3] = ["mkdir", "dd", "sha256sum"];

/// A file that can be run and does `script` (for `sh`).
fn program(path: &Path, script: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn said(output: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

fn sha256(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

/// The system's disk as a stick holds it: bytes with no pattern to them, and not a whole
/// number of mebibytes, so the last step of writing and of reading back is a short one.
fn system() -> Vec<u8> {
    let mut state: u32 = 0x2026_1211;
    (0..3 * MIB + 409_600)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            state.to_be_bytes()[0]
        })
        .collect()
}

/// A machine that was started from a stick, as the installer finds it.
struct Machine {
    scratch: Scratch,
}

impl Machine {
    fn new(name: &str) -> Self {
        let scratch = Scratch::new(name).unwrap();
        let machine = Self { scratch };
        let bin = machine.scratch.join("bin");
        for name in ["mount", "umount", "sync", "poweroff"] {
            program(
                &bin.join(name),
                &format!(
                    "printf '%s\\n' \"$*\" >> \"$TEST_NOTES/{name}.words\"\n\
                     exit \"${{TEST_{}_ENDS:-0}}\"",
                    name.to_uppercase()
                ),
            );
        }
        // Says whether the stick was still in when the machine was started again.
        program(
            &bin.join("reboot"),
            "printf '%s\\n' \"$*\" >> \"$TEST_NOTES/reboot.words\"\n\
             if [ -e \"$TINBOX_INSTALL_ROOT/sys/block/sda\" ]; then echo in; else echo out; fi \
             >> \"$TEST_NOTES/reboot.stick\"",
        );
        // Says what the disk began with when it was emptied: nothing was written before.
        program(
            &bin.join("blkdiscard"),
            "printf '%s\\n' \"$*\" >> \"$TEST_NOTES/blkdiscard.words\"\n\
             /usr/bin/od -An -tx1 -N1 \"$2\" >> \"$TEST_NOTES/blkdiscard.words\"",
        );
        // The stick's system is laid down unpacked: unpacking is handing it on. A stick
        // that cannot be read to its end gives its first TEST_ZSTD_GIVES bytes and fails.
        program(
            &bin.join("zstd"),
            "[ \"$1 $2\" = '-d -c' ] || exit 2\n\
             if [ -n \"${TEST_ZSTD_GIVES:-}\" ]; then\n\
             /usr/bin/head -c \"$TEST_ZSTD_GIVES\" \"$3\"; exit 1\n\
             fi\n\
             /bin/cat \"$3\"",
        );
        // Nothing here waits. What happens to the machine while the installer waits is
        // the test's to say (`on-sleep`, told how often it has been waited). An installer
        // that waits for ever is ended.
        program(
            &bin.join("sleep"),
            "printf '%s\\n' \"$*\" >> \"$TEST_NOTES/sleep.words\"\n\
             n=$(/usr/bin/wc -l < \"$TEST_NOTES/sleep.words\")\n\
             if [ \"$n\" -gt 200 ]; then kill -KILL \"$PPID\"; fi\n\
             if [ -x \"$TEST_NOTES/on-sleep\" ]; then \"$TEST_NOTES/on-sleep\" \"$n\"; fi",
        );
        for name in REAL.iter().chain(&["sh"]) {
            let real = ["/usr/bin", "/bin"]
                .iter()
                .map(|folder| Path::new(folder).join(name))
                .find(|path| path.exists())
                .unwrap_or_else(|| panic!("this machine has no {name}"));
            fs::create_dir_all(machine.scratch.join("tools")).unwrap();
            symlink(real, machine.scratch.join("tools").join(name)).unwrap();
        }
        for folder in ["sys/block", "dev", "proc/sys/vm", "proc/sys/kernel", "run"] {
            fs::create_dir_all(machine.root().join(folder)).unwrap();
        }
        // The first serial port is there. Whether the kernel talks on it is its words'.
        machine.lay("dev/ttyS0", b"");
        machine.lay("proc/cmdline", b"boot=tinbox-install console=tty0\n");
        machine
    }

    fn root(&self) -> PathBuf {
        self.scratch.join("root")
    }

    fn lay(&self, path: &str, bytes: &[u8]) {
        let path = self.root().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    /// A disk the kernel found, with what it says of it.
    fn disk(&self, name: &str, bytes: usize, removable: bool, model: &str) {
        let about = format!("sys/block/{name}");
        self.lay(
            &format!("{about}/size"),
            format!("{}\n", bytes / 512).as_bytes(),
        );
        self.lay(
            &format!("{about}/removable"),
            if removable { b"1\n" } else { b"0\n" },
        );
        self.lay(&format!("{about}/ro"), b"0\n");
        // As the kernel says it: filled up with spaces.
        self.lay(
            &format!("{about}/device/model"),
            format!("{model:<16}\n").as_bytes(),
        );
        self.lay(&format!("dev/{name}"), &vec![OLD; bytes]);
    }

    /// A partition of a disk, by the name its table gives it.
    fn partition(&self, disk: &str, part: &str, label: &str) {
        let about = format!("sys/block/{disk}/{part}");
        self.lay(&format!("{about}/partition"), b"1\n");
        self.lay(
            &format!("{about}/uevent"),
            format!("MAJOR=8\nDEVNAME={part}\nDEVTYPE=partition\nPARTNAME={label}\n").as_bytes(),
        );
    }

    /// The stick the machine was started from, holding `system` and saying that it does.
    fn stick(&self, system: &[u8]) {
        self.stick_saying(
            system,
            &format!(
                "version {VERSION}\nbytes {}\nsha256 {}\ncloud {CLOUD}\n",
                system.len(),
                sha256(system)
            ),
        );
    }

    fn stick_saying(&self, system: &[u8], about: &str) {
        self.disk("sda", 512 * MIB, true, "Flash Disk");
        self.partition("sda", "sda1", "tinbox-stick");
        self.lay("run/tinbox-stick/tinbox/disk.zst", system);
        self.lay("run/tinbox-stick/tinbox/disk.txt", about.as_bytes());
    }

    /// The person takes the stick out while the installer waits for the `n`th time.
    fn stick_comes_out_at(&self, n: usize) {
        program(
            &self.scratch.join("on-sleep"),
            &format!(
                "[ \"$1\" -lt {n} ] || /bin/mv \"$TINBOX_INSTALL_ROOT/sys/block/sda\" \
                 \"$TINBOX_INSTALL_ROOT/sys/taken-out\" 2>/dev/null"
            ),
        );
    }

    fn command(&self) -> Command {
        let mut command = Command::new("/bin/sh");
        command
            .arg(in_tree(INSTALLER))
            .env_clear()
            .env(
                "PATH",
                format!(
                    "{}:{}",
                    self.scratch.join("bin").display(),
                    self.scratch.join("tools").display()
                ),
            )
            .env("TEST_NOTES", self.scratch.path())
            .env("TINBOX_INSTALL_ROOT", self.root())
            .env("TINBOX_INSTALL_STEP", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        command
    }

    /// Runs the installer with `typed` on its keyboard, until nothing more is typed.
    fn run(&self, typed: &str) -> Output {
        Self::run_this(self.command(), typed)
    }

    fn run_this(mut command: Command, typed: &str) -> Output {
        let mut child = command.spawn().unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(typed.as_bytes())
            .unwrap();
        child.wait_with_output().unwrap()
    }

    fn words(&self, name: &str) -> Option<Vec<String>> {
        fs::read_to_string(self.scratch.join(name))
            .ok()
            .map(|text| text.lines().map(|line| line.trim().to_owned()).collect())
    }

    fn on_disk(&self, name: &str) -> Vec<u8> {
        fs::read(self.root().join("dev").join(name)).unwrap()
    }

    /// Nothing was written to the disk, and nothing was asked to empty it.
    fn is_untouched(&self, name: &str) -> bool {
        self.on_disk(name).iter().all(|byte| *byte == OLD)
    }
}

#[test]
fn the_word_tinbox_puts_the_system_on_the_disk_and_reads_it_back() {
    let machine = Machine::new("install-whole");
    let system = system();
    machine.stick(&system);
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    machine.partition("nvme0n1", "nvme0n1p2", "system-a");
    machine.stick_comes_out_at(3);
    let output = machine.run("tinbox\n");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);

    // The disk is named with what it is and what it holds, before anything is asked.
    assert!(shown.contains("Tinbox installer, system 20261211.abc1234"));
    assert!(shown.contains("Disk 1 of 1: nvme0n1, 0 GB, Samsung SSD 980\n  Tinbox is on it now."));
    assert!(
        shown.contains("Everything on that disk is\nlost."),
        "{shown}"
    );

    // The stick was mounted to be read and never to be written.
    let root = machine.root();
    assert_eq!(
        machine.words("mount.words").unwrap(),
        [format!(
            "-t vfat -o ro {0}/dev/sda1 {0}/run/tinbox-stick",
            root.display()
        )]
    );
    // The disk was emptied first, while it still held what it held.
    assert_eq!(
        machine.words("blkdiscard.words").unwrap(),
        [
            format!("-f {}/dev/nvme0n1", root.display()),
            "ee".to_owned()
        ]
    );
    // The whole system is on the disk's beginning, and the disk is as long as it was.
    let disk = machine.on_disk("nvme0n1");
    assert_eq!(disk.len(), 8 * MIB);
    assert!(disk.starts_with(&system), "not the system");
    assert!(disk[system.len()..].iter().all(|byte| *byte == OLD));
    assert!(shown.contains("written: 100 %") && shown.contains("read back: 100 %"));
    // It was read back from the disk itself: what the kernel remembered was let go.
    assert!(machine.words("sync.words").is_some());
    assert_eq!(read(&root.join("proc/sys/vm/drop_caches")), "3\n");

    // What is on the disk is said as what the build said of it.
    assert!(shown.contains("Tinbox is on nvme0n1. What was read back from it is what was built:"));
    assert!(shown.contains(&format!(
        "  system {VERSION}\n  sha256 {}\n",
        sha256(&system)
    )));
    assert!(shown.contains(&format!("asks for the code that {CLOUD} shows")));

    // The stick is let go of and asked for. The machine starts again when it is out, not
    // before: three times the installer found it still in and waited a second.
    assert!(
        machine
            .words("umount.words")
            .unwrap()
            .contains(&format!("{}/run/tinbox-stick", root.display()))
    );
    assert!(shown.contains("Take the stick out now."));
    assert_eq!(machine.words("reboot.words").unwrap(), ["-f"]);
    assert_eq!(machine.words("reboot.stick").unwrap(), ["out"]);
    assert_eq!(machine.words("sleep.words").unwrap(), ["1", "1", "1", "60"]);
    assert_eq!(machine.words("poweroff.words"), None);
    // Meanwhile the kernel kept what is less than an error off the screen.
    assert_eq!(read(&root.join("proc/sys/kernel/printk")), "4\n");
}

#[test]
fn nothing_is_written_before_the_word_tinbox() {
    let machine = Machine::new("install-not-asked");
    machine.stick(&system());
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    // Enter alone, a number, other words: what a person might try at an installer.
    let output = machine.run("\n1\nyes\ninstall\ntinbox please\n");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(machine.is_untouched("nvme0n1"));
    assert_eq!(machine.words("blkdiscard.words"), None);
    assert_eq!(machine.words("reboot.words"), None);
    assert_eq!(machine.words("poweroff.words"), None);
    assert_eq!(
        shown
            .matches("Nothing was written: that was neither tinbox nor off.")
            .count(),
        4
    );
    // Every word it asks for is spelled with letters that a QWERTY, an AZERTY and a QWERTZ
    // keyboard have in the same place: the installer does not know which keyboard this is.
    let asked: Vec<&str> = shown
        .split("type ")
        .skip(1)
        .filter_map(|rest| rest.split_whitespace().next())
        .collect();
    assert!(
        asked.contains(&"tinbox") && asked.contains(&"off"),
        "{asked:?}"
    );
    for word in asked {
        assert!(
            word.chars()
                .all(|letter| "bcdefghijklnoprstuvx".contains(letter)),
            "{word} is not the same on every keyboard"
        );
    }
    // A disk that holds no partitions is said as that, and Enter alone looked again.
    assert!(shown.contains("It has no partitions now."));
    assert!(shown.contains("To look at the machine's disks again: press Enter alone."));
    assert_eq!(shown.matches("Tinbox installer, system").count(), 2);

    // The word is taken however the keyboard's locks stand, and with spaces around it.
    for typed in ["TINBOX\n", "  Tinbox \n"] {
        let machine = Machine::new("install-word");
        machine.stick(&system());
        machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
        machine.stick_comes_out_at(1);
        let output = machine.run(typed);
        assert!(!machine.is_untouched("nvme0n1"), "{typed:?}");
        assert_eq!(machine.words("reboot.words").unwrap(), ["-f"], "{typed:?}");
        assert!(output.status.success());
    }
}

#[test]
fn only_disks_built_into_the_machine_are_offered_one_after_the_other() {
    let machine = Machine::new("install-disks");
    let system = system();
    machine.stick(&system);
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    machine.partition("nvme0n1", "nvme0n1p1", "Microsoft reserved partition");
    machine.disk("sdd", 6 * MIB, false, "CT500MX500SSD1");
    // What is not a disk of the machine's own: a second stick, a reader with a card and
    // one without, a disk on USB that says it cannot be taken out, a disk that cannot be
    // written to, one that is too small, and what the kernel makes up for itself.
    machine.disk("sdb", 8 * MIB, true, "Other Stick");
    machine.disk("mmcblk0", 8 * MIB, true, "SD16G");
    machine.disk("sdc", 0, true, "Card Reader");
    machine.disk("sde", 8 * MIB, false, "Backup Plus");
    let on_usb = machine.root().join("sys/devices/pci0000:00/usb2/2-1/block");
    fs::create_dir_all(&on_usb).unwrap();
    fs::rename(machine.root().join("sys/block/sde"), on_usb.join("sde")).unwrap();
    symlink(on_usb.join("sde"), machine.root().join("sys/block/sde")).unwrap();
    machine.disk("sdf", 8 * MIB, false, "Locked");
    machine.lay("sys/block/sdf/ro", b"1\n");
    machine.disk("sdg", 2 * MIB, false, "Small");
    machine.disk("loop0", 8 * MIB, false, "");
    machine.disk("zram0", 8 * MIB, false, "");
    machine.stick_comes_out_at(1);

    // Enter alone at the first disk, the word at the second.
    let output = machine.run("\ntinbox\n");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(
        shown.contains(
            "Disk 1 of 2: nvme0n1, 0 GB, Samsung SSD 980\n  Something else is on it now."
        )
    );
    assert!(shown.contains("  For the next disk: press Enter alone."));
    assert!(shown.contains("Disk 2 of 2: sdd, 0 GB, CT500MX500SSD1\n"));
    let not_offered = shown.split("Not offered:").nth(1).unwrap();
    let not_offered: Vec<&str> = not_offered
        .lines()
        .skip(1)
        .take_while(|line| !line.is_empty())
        .collect();
    assert_eq!(
        not_offered,
        [
            "  mmcblk0, 0 GB, SD16G: it can be taken out of the machine",
            "  sdb, 0 GB, Other Stick: it can be taken out of the machine",
            "  sde, 0 GB, Backup Plus: it is on USB",
            "  sdf, 0 GB, Locked: it cannot be written to",
            "  sdg, 0 GB, Small: it is too small, Tinbox needs 1 GB",
        ]
    );

    // The system went on the disk that was shown when the word was typed, and nowhere else.
    assert!(machine.on_disk("sdd").starts_with(&system));
    for other in [
        "nvme0n1", "sda", "sdb", "mmcblk0", "sde", "sdf", "sdg", "loop0",
    ] {
        assert!(machine.is_untouched(other), "{other}");
    }
    assert_eq!(
        machine.words("blkdiscard.words").unwrap()[0],
        format!("-f {}/dev/sdd", machine.root().display())
    );
}

#[test]
fn a_machine_without_a_disk_for_tinbox_is_told_so_and_can_be_switched_off() {
    let machine = Machine::new("install-no-disk");
    machine.stick(&system());
    machine.disk("sdg", 2 * MIB, false, "Small");
    // Enter looks again; the word that puts Tinbox on a disk has no disk to mean.
    let output = machine.run("\ntinbox\noff\n");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert_eq!(
        shown
            .matches("This machine has no disk that Tinbox can go on.")
            .count(),
        3
    );
    assert!(shown.contains("sdg, 0 GB, Small: it is too small"));
    assert!(shown.contains("The machine switches off."));
    assert_eq!(machine.words("poweroff.words").unwrap(), ["-f"]);
    assert_eq!(machine.words("reboot.words"), None);
    assert!(machine.is_untouched("sdg"));

    // Off is taken at a disk too.
    let machine = Machine::new("install-off");
    machine.stick(&system());
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    let output = machine.run("off\n");
    assert!(output.status.success(), "{}", said(&output));
    assert_eq!(machine.words("poweroff.words").unwrap(), ["-f"]);
    assert!(machine.is_untouched("nvme0n1"));
}

#[test]
fn a_system_that_did_not_arrive_whole_is_said_and_the_machine_is_not_started_from_it() {
    // The stick cannot be read to its end.
    let machine = Machine::new("install-short");
    machine.stick(&system());
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    let mut command = machine.command();
    command.env("TEST_ZSTD_GIVES", (MIB + 4096).to_string());
    let output = Machine::run_this(command, "tinbox\n\n");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("It did not work: the stick could not be read to its end."));
    assert!(shown.contains("What is on nvme0n1 now is not a system a machine starts from."));
    assert!(shown.contains("  To choose again: press Enter."));
    assert!(!shown.contains("Take the stick out"));
    assert_eq!(machine.words("reboot.words"), None);
    // And the disks are shown again.
    assert_eq!(shown.matches("Disk 1 of 1: nvme0n1").count(), 2);

    // What comes off the stick is whole, and is not what the stick says it holds: the
    // disk gives back something else than was built.
    let machine = Machine::new("install-other");
    let system = system();
    machine.stick_saying(
        &system,
        &format!(
            "version {VERSION}\nbytes {}\nsha256 {}\n",
            system.len(),
            sha256(b"what was built")
        ),
    );
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    let output = machine.run("tinbox\noff\n");
    let shown = said(&output);
    assert!(
        shown.contains("what was read back from nvme0n1 is not what was written"),
        "{shown}"
    );
    assert!(!shown.contains("Take the stick out"));
    assert_eq!(machine.words("reboot.words"), None);
    // Off is taken where Enter is asked for.
    assert_eq!(machine.words("poweroff.words").unwrap(), ["-f"]);

    // The disk takes nothing.
    let machine = Machine::new("install-no-write");
    machine.stick(&system);
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    fs::remove_file(machine.root().join("dev/nvme0n1")).unwrap();
    fs::create_dir(machine.root().join("dev/nvme0n1")).unwrap();
    let output = machine.run("tinbox\n");
    let shown = said(&output);
    assert!(
        shown.contains("It did not work: the disk could not be written to."),
        "{shown}"
    );
    assert_eq!(machine.words("reboot.words"), None);
}

#[test]
fn a_stick_that_does_not_say_what_it_holds_installs_nothing() {
    let system = system();
    let whole = format!(
        "version {VERSION}\nbytes {}\nsha256 {}\n",
        system.len(),
        sha256(&system)
    );
    for (what, about) in [
        ("no length", whole.replace("bytes ", "octets ")),
        (
            "a length that is no number",
            whole.replace("bytes ", "bytes 0x"),
        ),
        ("no SHA-256", whole.replace("sha256 ", "md5 ")),
        ("half a SHA-256", whole[..whole.len() - 33].to_owned()),
        ("no version", whole.replace("version ", "release ")),
        ("nothing", String::new()),
    ] {
        let machine = Machine::new("install-unsaid");
        machine.stick_saying(&system, &about);
        machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
        let output = machine.run("tinbox\n");
        assert!(output.status.success(), "{what}: {}", said(&output));
        let shown = said(&output);
        assert!(
            shown.contains("The stick holds no Tinbox system that can be read"),
            "{what}: {shown}"
        );
        assert!(!shown.contains("Disk 1 of"), "{what}");
        assert!(machine.is_untouched("nvme0n1"), "{what}");
    }

    // A stick that cannot be mounted, or holds no system at all, is the same to a person.
    let machine = Machine::new("install-no-mount");
    machine.stick(&system);
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    let mut command = machine.command();
    command.env("TEST_MOUNT_ENDS", "32");
    let shown = said(&Machine::run_this(command, "tinbox\n"));
    assert!(shown.contains("The stick holds no Tinbox system that can be read"));
    assert!(machine.is_untouched("nvme0n1"));

    let machine = Machine::new("install-no-system");
    machine.stick(&system);
    fs::remove_file(machine.root().join("run/tinbox-stick/tinbox/disk.zst")).unwrap();
    let shown = said(&machine.run("\noff\n"));
    assert_eq!(
        shown
            .matches("The stick holds no Tinbox system that can be read")
            .count(),
        2
    );
    assert_eq!(machine.words("poweroff.words").unwrap(), ["-f"]);
}

#[test]
fn the_stick_is_waited_for_half_a_minute_and_found_by_its_partitions_name() {
    // A machine whose stick the kernel never finds: a disk of another name is not it.
    let machine = Machine::new("install-no-stick");
    machine.disk("sda", 512 * MIB, true, "Flash Disk");
    machine.partition("sda", "sda1", "EFI System Partition");
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    let output = machine.run("");
    assert!(output.status.success(), "{}", said(&output));
    let shown = said(&output);
    assert!(shown.contains("The stick this machine was started from is not found."));
    assert_eq!(machine.words("sleep.words").unwrap().len(), 30);
    assert_eq!(machine.words("mount.words"), None);
    assert!(machine.is_untouched("nvme0n1"));

    // A stick the kernel finds after a while, as USB is: the installer goes on with it.
    let machine = Machine::new("install-late-stick");
    machine.stick(&system());
    let root = machine.root();
    fs::rename(root.join("sys/block/sda"), root.join("sys/not-yet")).unwrap();
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    program(
        &machine.scratch.join("on-sleep"),
        "[ \"$1\" != 4 ] || /bin/mv \"$TINBOX_INSTALL_ROOT/sys/not-yet\" \
         \"$TINBOX_INSTALL_ROOT/sys/block/sda\"",
    );
    let output = machine.run("");
    let shown = said(&output);
    assert!(shown.contains("Disk 1 of 1: nvme0n1"), "{shown}");
    assert!(!shown.contains("is not found"));
    assert_eq!(machine.words("sleep.words").unwrap().len(), 4);
    assert_eq!(
        machine.words("mount.words").unwrap()[0],
        format!(
            "-t vfat -o ro {0}/dev/sda1 {0}/run/tinbox-stick",
            root.display()
        )
    );
}

#[test]
fn what_it_says_goes_to_the_serial_port_too_when_the_kernel_talks_there() {
    let machine = Machine::new("install-serial");
    machine.stick(&system());
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    machine.lay(
        "proc/cmdline",
        b"boot=tinbox-install panic=30 console=ttyS0,115200 console=tty0\n",
    );
    machine.stick_comes_out_at(1);
    let output = machine.run("tinbox\n");
    assert!(output.status.success(), "{}", said(&output));
    let serial = read(&machine.root().join("dev/ttyS0"));
    let serial: Vec<&str> = serial.split("\r\n").collect();
    // What the trial waits for before it types, and before it takes the stick out.
    for line in [
        "Tinbox installer, system 20261211.abc1234",
        "Disk 1 of 1: nvme0n1, 0 GB, Samsung SSD 980",
        "  To put Tinbox on this disk: type tinbox and press Enter.",
        "Tinbox goes on nvme0n1 now. Do not switch the machine off.",
        "  written: 100 %",
        "  read back: 100 %",
        "Take the stick out now. The machine then starts by itself, as a Tinbox box.",
        "The machine starts again.",
    ] {
        assert!(serial.contains(&line), "{line:?} is not in {serial:?}");
    }
    // A line for every tenth at most, where the screen counts every step.
    let steps = said(&output).matches("\r  written: ").count();
    let tenths = serial
        .iter()
        .filter(|l| l.starts_with("  written: "))
        .count();
    assert_eq!(steps, 4);
    assert!(tenths <= steps && tenths >= 2, "{tenths}");

    // A kernel that does not talk there is not talked over.
    let machine = Machine::new("install-no-serial");
    machine.stick(&system());
    machine.disk("nvme0n1", 8 * MIB, false, "Samsung SSD 980");
    let output = machine.run("");
    assert!(said(&output).contains("Disk 1 of 1"));
    assert_eq!(read(&machine.root().join("dev/ttyS0")), "");
}

#[test]
fn the_initrd_holds_what_the_installer_calls_and_runs_it_only_when_asked() {
    // The installer here was given a shell and these, and nothing else to call.
    let machine = Machine::new("install-tools");
    let mut given = BTreeSet::new();
    for folder in ["bin", "tools"] {
        for entry in fs::read_dir(machine.scratch.join(folder)).unwrap() {
            given.insert(entry.unwrap().file_name().into_string().unwrap());
        }
    }
    let mut known: BTreeSet<String> = IN_EVERY_INITRD
        .iter()
        .chain(&LAID_IN)
        .map(|name| (*name).to_owned())
        .collect();
    known.insert("sh".to_owned());
    assert_eq!(given, known);

    // The hook lays the installer and its four tools into the initrd, the tools in a
    // folder of their own, which the installer looks in before anywhere else.
    let hook = in_tree(HOOK);
    assert_ne!(fs::metadata(&hook).unwrap().permissions().mode() & 0o111, 0);
    let hook = read(&hook);
    assert!(hook.contains(&format!("copy_file script {INSTALLER} ")));
    assert!(hook.contains(&format!("for tool in {}; do\n", LAID_IN.join(" "))));
    assert!(hook.contains("copy_exec \"$from\" \"/usr/lib/tinbox/tools/$tool\""));
    let installer = in_tree(INSTALLER);
    assert_ne!(
        fs::metadata(&installer).unwrap().permissions().mode() & 0o111,
        0
    );
    let installer = read(&installer);
    assert!(installer.starts_with("#!/bin/sh\n"));
    assert!(installer.contains("\nPATH=/usr/lib/tinbox/tools:$PATH\n"));
    // A stick is FAT and comes over USB. The keyboard does too, or is the one a PC had
    // before USB (which is also the keyboard of the trial's machine).
    let modules: Vec<&str> = lines(&hook)
        .iter()
        .filter_map(|line| line.strip_prefix("manual_add_modules "))
        .flat_map(str::split_whitespace)
        .collect();
    for needed in [
        "vfat",
        "nls_cp437",
        "usb-storage",
        "usbhid",
        "i8042",
        "atkbd",
    ] {
        assert!(modules.contains(&needed), "{needed} is not in {modules:?}");
    }

    // The initrd reads the installer's start only when the kernel was told to: the name
    // of the file is the word. It mounts no system and hands the screen to the installer.
    let script = read(&in_tree(BOOT_SCRIPT));
    for needed in [
        "mountroot() {",
        "mount_top() { :; }",
        "mount_premount() { :; }",
        "mount_bottom() { :; }",
    ] {
        assert!(script.contains(needed), "{needed}");
    }
    assert!(script.contains(&format!("{INSTALLER} </dev/console >/dev/console 2>&1")));
    let word = Path::new(BOOT_SCRIPT)
        .file_name()
        .unwrap()
        .to_str()
        .unwrap();
    let stick = read(&image("stick/grub.cfg"));
    assert!(stick.contains(&format!(" boot={word} ")), "{stick}");
    // A box's own start never says that word.
    let own = read(&in_tree("/usr/lib/tinbox/boot/start.cfg"));
    assert!(!own.contains("boot="));

    // The installer knows the stick by the name the build gives its partition.
    let build = read(&image("build.sh"));
    assert!(build.contains("Label=tinbox-stick\n"));
    assert!(installer.contains("label=\"tinbox-stick\"\n"));
}
