//! The box's disk: the files under `box/image` that say which partitions it has, how GRUB
//! starts one of its two systems, and where the box keeps what it must not lose, held to
//! each other.
//!
//! These files name the same things in five languages (systemd-repart's, GRUB's, fstab's,
//! a shell script in the initrd, mkosi's): a partition, a path, a kernel argument. A name
//! that is one thing in one file and another in the next makes a disk no machine starts
//! from, or a box that forgets who it is. What only a started disk can show is the
//! image's start-up test, `box/image/test/startup-test`, which `box/image/try.sh` runs in
//! a virtual machine.

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    collections::BTreeMap,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

use image::{image, in_tree, lines, one, read, settings};
use tinbox_testkit::Scratch;

/// Where the box's name for itself is kept, as the running system sees it.
const KEPT_NAME: &str = "/var/lib/tinbox/system/machine-id";
/// Where a system partition keeps what starts it.
const BOOT: &str = "/usr/lib/tinbox/boot";

/// A size as systemd-repart reads it ("512M", "4G"), in mebibytes.
fn mebibytes(size: &str) -> u64 {
    let (number, unit) = size.split_at(size.len() - 1);
    let number: u64 = number
        .parse()
        .unwrap_or_else(|e| panic!("{size} is not a size: {e}"));
    match unit {
        "M" => number,
        "G" => number * 1024,
        other => panic!("{size}: sizes are told in M or G here, not in {other}"),
    }
}

/// The disk's partitions in the order they lie on it: the files of `repart.d`, by name.
fn partitions() -> Vec<BTreeMap<String, Vec<String>>> {
    let folder = in_tree("/usr/lib/repart.d");
    let mut files: Vec<PathBuf> = fs::read_dir(&folder)
        .unwrap_or_else(|e| panic!("{}: {e}", folder.display()))
        .map(|entry| entry.unwrap().path())
        .collect();
    files.sort();
    files
        .iter()
        .map(|file| settings(file, "Partition"))
        .collect()
}

/// The number GRUB and the kernel give the partition with this name (`gpt2`, `p2`).
fn number_of(label: &str) -> usize {
    1 + partitions()
        .iter()
        .position(|partition| one(partition, "Label") == label)
        .unwrap_or_else(|| panic!("no partition is called {label}"))
}

#[test]
fn the_disk_has_a_place_for_grub_two_systems_and_what_the_box_keeps() {
    let partitions = partitions();
    let named: Vec<(&str, &str)> = partitions
        .iter()
        .map(|partition| (one(partition, "Type"), one(partition, "Label")))
        .collect();
    assert_eq!(
        named,
        [
            ("esp", "tinbox-esp"),
            ("root", "system-a"),
            ("root", "system-b"),
            ("linux-generic", "tinbox-data"),
        ]
    );
    let [esp, a, b, data] = partitions.as_slice() else {
        panic!("four partitions");
    };

    // The firmware's partition holds what the system keeps for it, and nothing else.
    assert_eq!(one(esp, "Format"), "vfat");
    assert_eq!(one(esp, "CopyFiles"), "/usr/lib/tinbox/esp:/");
    assert!(in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg").is_file());
    // Its file system is FAT32 in sectors of 4096 bytes, for disks that count in those as
    // well as in 512. With fewer than 65,525 clusters a machine's firmware does not take
    // it for FAT32 and finds no GRUB on it: under 260 MiB the disk starts nowhere. The
    // size is said outright, so that it does not depend on which systemd-repart builds.
    assert_eq!(
        one(esp, "SizeMinBytes"),
        one(esp, "SizeMaxBytes"),
        "the firmware's partition never grows"
    );
    let size = mebibytes(one(esp, "SizeMinBytes"));
    assert!(
        size >= 260,
        "{size} MiB is too small for the firmware to read"
    );

    // System A is the whole system but /var, which the data partition lies over. System B
    // is its place for the next one: as large, of a fixed size like A, and empty.
    assert_eq!(one(a, "Format"), "ext4");
    assert_eq!(one(a, "CopyFiles"), "/");
    assert_eq!(one(a, "ExcludeFiles"), "/var/");
    // What systemd starts before /var is mounted still finds a /var/tmp to give a service
    // a place of its own over (the resolver is such a service), and the system partition
    // is never written to: the folder is made with the partition.
    assert_eq!(one(a, "MakeDirectories"), "/var/tmp");
    for system in [a, b] {
        assert_eq!(
            one(system, "SizeMinBytes"),
            one(system, "SizeMaxBytes"),
            "a system partition never grows"
        );
        assert_eq!(one(system, "GrowFileSystem"), "no");
    }
    assert_eq!(one(a, "SizeMinBytes"), one(b, "SizeMinBytes"));
    assert!(!b.contains_key("Format") && !b.contains_key("CopyFiles"));

    // The data partition is the last one and has no largest size: on a box's own disk it
    // takes everything the systems leave.
    assert_eq!(one(data, "Format"), "ext4");
    assert!(data.contains_key("SizeMinBytes") && !data.contains_key("SizeMaxBytes"));
}

#[test]
fn mkosi_makes_the_disk_from_the_files_the_box_reads_at_every_start() {
    let recipe = image("mkosi.conf");
    let output = settings(&recipe, "Output");
    assert_eq!(one(&output, "Format"), "disk");
    assert_eq!(
        one(&output, "RepartDirectories"),
        "mkosi.extra/usr/lib/repart.d"
    );
    // The disk is all that the build hands out. Left to itself mkosi also lays the kernel
    // and the initrd next to it, and to find them it reads each kernel with a tool that
    // the machine that builds need not have.
    assert_eq!(output.get("SplitArtifacts"), Some(&Vec::new()));
    // mkosi's own boot loader and kernel image would be a second way to start the disk.
    let content = settings(&recipe, "Content");
    assert_eq!(one(&content, "Bootable"), "no");
    // What a disk of its own needs beyond the services: an initrd, GRUB and the tool for
    // what GRUB remembers, the tool that takes a larger disk into use, and the one that
    // checks the data partition.
    let packages = &content["Packages"];
    for needed in [
        "initramfs-tools",
        "grub-efi-amd64-bin",
        "grub-common",
        "systemd-repart",
        "e2fsprogs",
    ] {
        assert!(
            packages.iter().any(|package| package == needed),
            "{needed} is not among {packages:?}"
        );
    }
    // Debian's kernel is named where the distribution is.
    let debian = image("mkosi.conf.d/debian.conf");
    assert_eq!(
        one(&settings(&debian, "Match"), "Distribution"),
        one(&settings(&recipe, "Distribution"), "Distribution")
    );
    assert!(
        settings(&debian, "Content")["Packages"]
            .iter()
            .any(|package| package == "linux-image-amd64")
    );
    // The last step of the build is run, and inside the system it finishes.
    let last = image("mkosi.finalize.chroot");
    assert_ne!(fs::metadata(&last).unwrap().permissions().mode() & 0o111, 0);
}

/// What stands between the braces of the `menuentry` whose title begins with `title`.
fn entry<'a>(config: &'a str, title: &str) -> &'a str {
    let start = config
        .find(&format!("menuentry \"{title}"))
        .unwrap_or_else(|| panic!("no entry {title:?}"));
    let body = &config[start..];
    let open = body.find('{').unwrap();
    let close = body.find("\n}").unwrap();
    &body[open + 1..close]
}

#[test]
fn grub_starts_each_system_from_its_own_partition_with_its_own_kernel() {
    let config = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    let start = format!("{BOOT}/start.cfg");
    for (title, slot, label) in [
        ("Tinbox, system A", "A", "system-a"),
        ("Tinbox, system B", "B", "system-b"),
    ] {
        let body = lines(entry(&config, title));
        let number = number_of(label);
        assert_eq!(
            body,
            [
                format!("set tinbox_slot={slot}"),
                format!(
                    "set tinbox_trial=\"${{tinbox_tells_{}}}\"",
                    slot.to_lowercase()
                ),
                format!("set tinbox_root={label}"),
                format!("set root=\"${{tinbox_disk}},gpt{number}\""),
                format!("source {start}"),
            ],
            "{title}"
        );
    }
    // A is the first entry and B the second: `default` and `fallback` go by their place.
    assert!(
        config.find("menuentry \"Tinbox, system A").unwrap()
            < config.find("menuentry \"Tinbox, system B").unwrap()
    );
    // GRUB never waits for a person: when neither system starts, the machine starts again.
    let last = lines(entry(&config, "No system could be started"));
    assert_eq!(last.last(), Some(&"reboot"));

    // What the chosen system says about its own start: its kernel and initrd beside the
    // file, its own partition by name as a root nothing writes to.
    let system = read(&in_tree(&start));
    let said = lines(&system);
    let [linux, initrd] = said.as_slice() else {
        panic!("{start} is a kernel and an initrd: {said:?}");
    };
    let words: Vec<&str> = linux.split_whitespace().collect();
    assert_eq!(words[..2], ["linux", &format!("{BOOT}/vmlinuz")]);
    for needed in [
        "root=PARTLABEL=${tinbox_root}",
        "ro",
        "rauc.slot=${tinbox_slot}",
        // Which system is on trial, as GRUB's rule found it.
        "tinbox.trial=${tinbox_trial}",
        // Nobody is at a box to answer a question or to read a kernel's last words.
        "fsck.repair=yes",
        "panic=30",
        // Only what /etc/fstab says is mounted.
        "systemd.gpt_auto=0",
    ] {
        assert!(words.contains(&needed), "{needed} is not in {linux:?}");
    }
    assert_eq!(*initrd, format!("initrd {BOOT}/initrd.img"));

    // The build puts the kernel and the initrd where start.cfg says, and makes GRUB with
    // every command the two files use: the firmware's partition has no modules to load.
    let build = read(&image("mkosi.finalize.chroot"));
    assert!(build.contains(&format!("boot={BOOT}\n")));
    assert!(build.contains("\"$boot/vmlinuz\"") && build.contains("\"$boot/initrd.img\""));
    assert!(build.contains("esp=/usr/lib/tinbox/esp/EFI/BOOT\n"));
    assert!(build.contains("--prefix /EFI/BOOT"));
    let modules = grub_modules(&build);
    for (command, module) in [
        ("load_env ", "loadenv"),
        ("save_env ", "loadenv"),
        ("regexp ", "regexp"),
        ("if [ ", "test"),
        ("menuentry ", "normal"),
        ("source ", "configfile"),
        ("echo ", "echo"),
        ("sleep ", "sleep"),
        ("reboot", "reboot"),
    ] {
        assert!(
            config.contains(command),
            "grub.cfg no longer uses {command:?}"
        );
        assert!(
            modules.contains(&module),
            "{module} (for {command:?}) is not in {modules:?}"
        );
    }
    // The disk's table, the firmware's partition, a system partition, and Linux.
    for module in ["part_gpt", "fat", "ext2", "linux"] {
        assert!(modules.contains(&module), "{module} is not in {modules:?}");
    }
}

/// The lines of grub.cfg that choose the system, between their two marks.
fn the_rule() -> String {
    let config = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    let from = "# -- which system is started: from here\n";
    let to = "# -- which system is started: to here\n";
    let start = config.find(from).expect("the rule's first mark") + from.len();
    let end = config.find(to).expect("the rule's last mark");
    assert!(start < end);
    config[start..end].to_owned()
}

/// What GRUB's rule came to.
#[derive(Debug, PartialEq, Eq)]
struct Started {
    /// The entry that is started: 0 is system A, 1 system B.
    default: String,
    /// The entries tried after it, in order: 2 starts the machine again.
    fallback: String,
    /// What system A and system B are told about a system on trial, when started.
    tells: (String, String),
    /// What GRUB wrote back to grubenv.
    saved: Vec<String>,
}

fn started(system: (&str, &str), tells: (&str, &str), saved: &[&str]) -> Started {
    Started {
        default: system.0.to_owned(),
        fallback: system.1.to_owned(),
        tells: (tells.0.to_owned(), tells.1.to_owned()),
        saved: saved.iter().map(|&line| line.to_owned()).collect(),
    }
}

/// GRUB's rule run on what grubenv holds (`None`: a grubenv that cannot be read), by a
/// GRUB that can write to grubenv or one that cannot.
///
/// The rule's lines are run as they stand, by `sh`: they are written in the part of
/// GRUB's language that a shell reads the same way (`a_rule_a_shell_reads_as_grub_does`).
/// `load_env` and `save_env` are GRUB's own, and stand-ins here: the first takes the
/// names it is told from the file, the second says what it would write.
fn which_system_when(name: &str, grubenv: Option<&str>, can_write: bool) -> Started {
    let scratch = Scratch::new(name).unwrap();
    let kept = scratch.join("grubenv");
    if let Some(text) = grubenv {
        fs::write(&kept, text).unwrap();
    }
    let script = format!(
        r#"prefix=/EFI/BOOT
asked() {{
    [ "$1 $2" = "--file /EFI/BOOT/grubenv" ] || {{ echo "told: $*"; exit 9; }}
}}
load_env() {{
    asked "$@"; shift 2
    [ -r "$KEPT" ] || return 1
    for name in "$@"; do
        while IFS= read -r line; do
            case $line in "$name="*) eval "$name=\${{line#*=}}" ;; esac
        done <"$KEPT"
    done
}}
save_env() {{
    asked "$@"; shift 2
    [ "$CAN_WRITE" = yes ] || return 1
    for name in "$@"; do eval "printf 'saved %s=%s\n' $name \"\$$name\""; done
}}
{rule}
printf 'default %s\nfallback %s\n' "$default" "$fallback"
printf 'tells_a %s\ntells_b %s\n' "$tinbox_tells_a" "$tinbox_tells_b"
"#,
        rule = the_rule()
    );
    let output = Command::new("sh")
        .args(["-u", "-c", &script])
        .env("KEPT", &kept)
        .env("CAN_WRITE", if can_write { "yes" } else { "no" })
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout).into_owned();
    assert!(
        output.status.success(),
        "{name}: {said}{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let of = |word: &str| -> String {
        said.lines()
            .find_map(|line| line.strip_prefix(word))
            .unwrap_or_else(|| panic!("{name}: no {word} in {said:?}"))
            .trim()
            .to_owned()
    };
    Started {
        default: of("default"),
        fallback: of("fallback"),
        tells: (of("tells_a"), of("tells_b")),
        saved: said
            .lines()
            .filter_map(|line| line.strip_prefix("saved "))
            .map(str::to_owned)
            .collect(),
    }
}

fn which_system(name: &str, grubenv: Option<&str>) -> Started {
    which_system_when(name, grubenv, true)
}

/// The entry that is started and what is tried after it: system A, system B.
const A: (&str, &str) = ("0", "1 2");
const B: (&str, &str) = ("1", "0 2");
/// What the two systems are told: nothing, that A is on trial, that B is.
const NO_TRIAL: (&str, &str) = ("", "");
const A_ON_TRIAL: (&str, &str) = ("this", "other");
const B_ON_TRIAL: (&str, &str) = ("other", "this");

#[test]
fn a_new_system_is_started_once_and_a_system_that_worked_however_often() {
    let none: [&str; 0] = [];
    for (name, grubenv, system, tells, saved) in [
        // A disk as it is built: its one system, and an empty place.
        (
            "built",
            "ORDER=A B\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\n",
            A,
            NO_TRIAL,
            &none[..],
        ),
        // A new system was put in the second place: it is started, and that it was is
        // written down before it runs.
        (
            "new",
            "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=B\n",
            B,
            B_ON_TRIAL,
            &["B_TRY=1"][..],
        ),
        // It never said that it works: the box is back on the system it had, which is
        // told so.
        (
            "passed-over",
            "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=1\nTRIAL=B\n",
            A,
            B_ON_TRIAL,
            &none[..],
        ),
        // The system the box had gave it up.
        (
            "given-up",
            "ORDER=B A\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\n",
            A,
            NO_TRIAL,
            &none[..],
        ),
        // It said that it works: it is the box's system, whatever was once written of
        // its starts, and nothing is written at a start any more.
        (
            "kept",
            "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=\n",
            B,
            NO_TRIAL,
            &none[..],
        ),
        (
            "kept-and-a-start-once-counted",
            "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=1\nB_TRY=1\n",
            B,
            NO_TRIAL,
            &none[..],
        ),
        // The next new system goes into the first place again.
        (
            "new-in-the-first-place",
            "ORDER=A B\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=A\n",
            A,
            A_ON_TRIAL,
            &["A_TRY=1"][..],
        ),
        (
            "passed-over-in-the-first-place",
            "ORDER=A B\nA_OK=1\nB_OK=1\nA_TRY=1\nB_TRY=0\nTRIAL=A\n",
            B,
            A_ON_TRIAL,
            &none[..],
        ),
        // A system that is being written (RAUC marks its place first) is not started,
        // whatever the order says.
        (
            "half-written",
            "ORDER=B A\nA_OK=1\nB_OK=0\nA_TRY=0\nB_TRY=0\nTRIAL=B\n",
            A,
            B_ON_TRIAL,
            &none[..],
        ),
    ] {
        assert_eq!(
            which_system(name, Some(grubenv)),
            started(system, tells, saved),
            "{name}"
        );
    }
}

/// A system on trial is started only when that start can be written down: one that
/// never says that it works would otherwise be started for ever.
#[test]
fn a_start_that_cannot_be_written_down_is_not_given() {
    for (name, grubenv, system, tells) in [
        (
            "b",
            "ORDER=B A\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=B\n",
            A,
            B_ON_TRIAL,
        ),
        (
            "a",
            "ORDER=A B\nA_OK=1\nB_OK=1\nA_TRY=0\nB_TRY=0\nTRIAL=A\n",
            B,
            A_ON_TRIAL,
        ),
    ] {
        assert_eq!(
            which_system_when(name, Some(grubenv), false),
            started(system, tells, &[]),
            "{name}"
        );
    }
    // A GRUB that cannot write starts a system that is not on trial as ever.
    assert_eq!(
        which_system_when("kept", Some("ORDER=B A\nA_OK=1\nB_OK=1\n"), false),
        started(B, NO_TRIAL, &[])
    );
}

#[test]
fn grub_starts_something_whatever_it_remembers() {
    // A grubenv that is gone or cannot be read says nothing: A, then B, then again.
    assert_eq!(which_system("gone", None), started(A, NO_TRIAL, &[]));
    assert_eq!(which_system("empty", Some("")), started(A, NO_TRIAL, &[]));
    for (name, grubenv, system, tells) in [
        // Only the order is known: the first in it.
        ("order-only", "ORDER=B A\n", B, NO_TRIAL),
        // No system may be started: they are tried all the same.
        ("none-ok", "ORDER=B A\nA_OK=0\nB_OK=0\n", A, NO_TRIAL),
        // A system on trial whose start is used, and the other given up: tried all the same.
        (
            "only-a-used-trial",
            "ORDER=B A\nA_OK=0\nB_OK=1\nB_TRY=1\nTRIAL=B\n",
            A,
            B_ON_TRIAL,
        ),
        // Words nobody wrote there are not handed on to a kernel, nor started.
        (
            "other-words",
            "ORDER=C D\nTRIAL=x y\nA_OK=yes\n",
            A,
            NO_TRIAL,
        ),
        ("order-of-one", "ORDER=B\nB_OK=1\n", B, NO_TRIAL),
    ] {
        assert_eq!(
            which_system(name, Some(grubenv)),
            started(system, tells, &[]),
            "{name}"
        );
    }
}

/// The rule is run by a shell in these tests and by GRUB on a box. Its lines are of the
/// few kinds both read the same way: a name given a value (never GRUB's `set`, which a
/// shell takes for something else), `if` and `for` over GRUB's own `[`, and the two
/// commands that read and write grubenv.
#[test]
fn a_rule_a_shell_reads_as_grub_does() {
    let rule = the_rule();
    let said = lines(&rule);
    assert!(said.len() > 20, "{said:?}");
    let names = "ORDER A_OK B_OK A_TRY B_TRY TRIAL";
    for line in &said {
        let words = line.split_whitespace().count();
        let fine = match line.split_whitespace().next().unwrap() {
            "if" if line.contains("save_env") => {
                *line == "if save_env --file \"${prefix}/grubenv\" A_TRY; then"
                    || *line == "if save_env --file \"${prefix}/grubenv\" B_TRY; then"
            }
            "if" => line.starts_with("if [ \"${") && line.ends_with(" ]; then"),
            "for" => *line == "for slot in ${ORDER}; do",
            "fi" | "done" | "break" => words == 1,
            "load_env" => *line == format!("load_env --file \"${{prefix}}/grubenv\" {names}"),
            word => word.split_once('=').is_some_and(|(name, value)| {
                let plain = !value.contains(['$', '`']) || value.starts_with("\"${");
                let a_word =
                    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
                a_word && plain && words <= 2
            }),
        };
        assert!(fine, "{line:?} is not a line a shell and GRUB read alike");
    }
    // Each system is told what the rule found for it, by its own entry.
    let config = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    for (title, tells) in [
        ("Tinbox, system A", "tinbox_tells_a"),
        ("Tinbox, system B", "tinbox_tells_b"),
    ] {
        let told = format!("set tinbox_trial=\"${{{tells}}}\"");
        assert!(
            lines(entry(&config, title)).contains(&told.as_str()),
            "{title}"
        );
    }
    // What the build writes into grubenv is what the rule reads, and nothing else is
    // kept there by the disk itself.
    let build = read(&image("mkosi.finalize.chroot"));
    assert!(build.contains(
        "grub-editenv \"$esp/grubenv\" set ORDER=\"A B\" A_OK=1 B_OK=0 A_TRY=0 B_TRY=0\n"
    ));
}

/// GRUB's modules, as the build makes them into the one file a disk and a stick start from.
fn grub_modules(build: &str) -> Vec<&str> {
    build
        .lines()
        .find(|line| line.trim_start().starts_with("part_gpt "))
        .expect("the line of GRUB's modules")
        .split_whitespace()
        .collect()
}

/// The lines between the braces of the `menuentry` whose title begins with `title`,
/// wherever in the file it stands.
fn entry_lines<'a>(config: &'a str, title: &str) -> Vec<&'a str> {
    let mut found = config.lines().skip_while(|line| {
        !line
            .trim_start()
            .starts_with(&format!("menuentry \"{title}"))
    });
    assert!(found.next().is_some(), "no entry {title:?}");
    found
        .map(str::trim)
        .take_while(|line| *line != "}")
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect()
}

#[test]
fn a_stick_starts_the_installer_and_a_box_it_was_left_in_from_the_boxs_own_disk() {
    let config = read(&image("stick/grub.cfg"));
    let build = read(&image("build.sh"));
    let last = read(&image("mkosi.finalize.chroot"));

    // A machine's own Tinbox disk is known by what GRUB keeps on that disk's first
    // partition, where the build puts it. A stick is given no such file.
    let esp = number_of("tinbox-esp");
    assert_eq!(esp, 1);
    assert!(config.contains(&format!("-f \"(${{disk}},gpt{esp})/EFI/BOOT/grubenv\" ]")));
    assert!(config.contains(&format!("set own=\"${{disk}},gpt{esp}\"\n")));
    assert!(last.contains("grub-editenv \"$esp/grubenv\" create"));
    assert!(!build.contains("grubenv"));

    // Such a machine starts from its own disk when nobody is there, and says so where
    // the trial hears it: the disk's own grub.cfg is read as if GRUB had been started
    // from that disk, which is what that file goes by to find its two systems and what
    // it remembers. A machine without a Tinbox disk has nothing to wait for.
    assert_eq!(
        entry_lines(&config, "Start this machine from its own disk"),
        [
            "echo \"Tinbox: this machine starts from its own disk.\"",
            "set root=\"${own}\"",
            "set prefix=\"(${own})/EFI/BOOT\"",
            "configfile \"${prefix}/grub.cfg\"",
        ]
    );
    let own_config = read(&in_tree("/usr/lib/tinbox/esp/EFI/BOOT/grub.cfg"));
    assert!(own_config.contains("regexp --set=1:tinbox_disk '^([^,]+),' \"${root}\"\n"));
    // What the disk's file reads and writes of what it remembers goes by `prefix` too.
    assert!(own_config.contains("load_env --file \"${prefix}/grubenv\" ORDER "));
    assert_eq!(
        own_config
            .matches("env --file \"${prefix}/grubenv\" ")
            .count(),
        own_config.matches("_env ").count()
    );
    assert_eq!(
        one(&partitions()[0], "CopyFiles"),
        "/usr/lib/tinbox/esp:/",
        "the disk's grub.cfg lies where the stick looks for it"
    );
    let said: Vec<&str> = lines(&config);
    let own = said
        .iter()
        .position(|line| *line == "if [ -n \"${own}\" ]; then");
    let own = own.expect("what a machine with a Tinbox disk does");
    assert_eq!(said[own + 1], "set timeout=10");
    let other = said.iter().position(|line| *line == "else").unwrap();
    assert_eq!(said[other + 1], "set timeout=0");
    assert!(said.contains(&"set default=0"));
    assert!(
        config.find("Start this machine from its own disk").unwrap()
            < config.find("Put Tinbox on this machine").unwrap(),
        "the first entry is the one that starts by itself"
    );
    let trial = read(&image("try.sh"));
    assert!(trial.contains("'Tinbox: this machine starts from its own disk'"));

    // The installer is the system's own kernel and initrd, told to run it. The screen is
    // the last console the kernel is told: the one a person answers on.
    let [linux, initrd] = entry_lines(&config, "Put Tinbox on this machine")[..] else {
        panic!("the installer's entry is a kernel and an initrd");
    };
    let words: Vec<&str> = linux.split_whitespace().collect();
    assert_eq!(words[..2], ["linux", "/tinbox/vmlinuz"]);
    assert!(words.contains(&"boot=tinbox-install") && words.contains(&"panic=30"));
    assert!(!words.iter().any(|word| word.starts_with("root=")));
    let consoles: Vec<&&str> = words.iter().filter(|w| w.starts_with("console=")).collect();
    assert_eq!(consoles.last(), Some(&&"console=tty0"));
    assert!(consoles.contains(&&"console=ttyS0,115200"));
    assert_eq!(initrd, "initrd /tinbox/initrd.img");

    // The build lays those three beside the disk, and build.sh lays them on the stick
    // where the stick's GRUB looks for them, with the stick's own grub.cfg.
    assert!(last.contains(
        "cp \"$esp/BOOTX64.EFI\" \"$boot/vmlinuz\" \"$boot/initrd.img\" \"$OUTPUTDIR/stick/\""
    ));
    for laid in [
        "\"$parts/BOOTX64.EFI\" \"$tree/EFI/BOOT/BOOTX64.EFI\"",
        "\"$here/stick/grub.cfg\" \"$tree/EFI/BOOT/grub.cfg\"",
        "\"$parts/vmlinuz\" \"$tree/tinbox/vmlinuz\"",
        "\"$parts/initrd.img\" \"$tree/tinbox/initrd.img\"",
    ] {
        assert!(build.contains(laid), "{laid}");
    }
    assert!(build.contains("parts=\"$work/out/stick\"\n"));
    // GRUB is one file here too: every command of the stick's file has its module in it.
    let modules = grub_modules(&last);
    for (command, module) in [
        ("configfile ", "configfile"),
        ("for disk in ", "normal"),
        ("if [ ", "test"),
        ("echo ", "echo"),
        ("linux ", "linux"),
        ("menuentry ", "normal"),
    ] {
        assert!(
            config.contains(command),
            "the stick no longer uses {command:?}"
        );
        assert!(
            modules.contains(&module),
            "{module} (for {command:?}) is not in {modules:?}"
        );
    }
    // A stick's partition is FAT under a table like the disk's.
    assert!(modules.contains(&"fat") && modules.contains(&"part_gpt"));
}

#[test]
fn what_the_box_keeps_is_on_the_data_partition() {
    let data = number_of("tinbox-data");
    assert_eq!(data, partitions().len(), "the data partition is the last");

    // /var is the data partition, and nothing else is mounted at a start: checked before
    // it is used, grown with its partition, and no way into the system for what lies on
    // it. The one other line is the firmware's partition, which is mounted when it is
    // asked for and at no start (`new_system.rs` holds that line to what asks for it).
    let table = read(&in_tree("/etc/fstab"));
    let mounts: Vec<Vec<&str>> = lines(&table)
        .iter()
        .map(|line| line.split_whitespace().collect())
        .collect();
    let [var, firmware] = mounts.as_slice() else {
        panic!("two lines: {mounts:?}");
    };
    assert_eq!(firmware[..2], ["PARTLABEL=tinbox-esp", "/efi"]);
    assert!(firmware[3].split(',').any(|option| option == "noauto"));
    assert_eq!(var[..3], ["PARTLABEL=tinbox-data", "/var", "ext4"]);
    let options: Vec<&str> = var[3].split(',').collect();
    for needed in [
        "rw",
        "nosuid",
        "nodev",
        "errors=remount-ro",
        "x-systemd.growfs",
    ] {
        assert!(options.contains(&needed), "{needed} is not in {options:?}");
    }
    assert_eq!(var[4..], ["0", "2"]);
    // The file system grows after its partition has.
    let growing = in_tree("/usr/lib/systemd/system/systemd-growfs@var.service.d/50-tinbox.conf");
    assert_eq!(
        one(&settings(&growing, "Unit"), "After"),
        "systemd-repart.service"
    );

    // The box's name: the initrd reads it from the data partition, at the place the
    // running system knows it by, and lays it over the system's own empty one.
    let script = in_tree("/usr/share/initramfs-tools/scripts/local-bottom/tinbox-machine-id");
    assert_ne!(
        fs::metadata(&script).unwrap().permissions().mode() & 0o111,
        0
    );
    let script = read(&script);
    assert!(script.contains("data=/dev/disk/by-partlabel/tinbox-data\n"));
    let under_var = KEPT_NAME.strip_prefix("/var").unwrap();
    assert!(script.contains(&format!("kept=\"$at{under_var}\"\n")));
    assert!(script.contains("target=\"${rootmnt}/etc/machine-id\"\n"));
    assert!(script.contains("mount -o bind /run/machine-id \"$target\""));
    // The folder it lies in is root's on every start.
    let folder = Path::new(KEPT_NAME).parent().unwrap().display().to_string();
    let folders = read(&in_tree("/usr/lib/tmpfiles.d/tinbox.conf"));
    assert!(
        lines(&folders).iter().any(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            words[..5] == ["d", folder.as_str(), "0755", "root", "root"]
        }),
        "{folder} is not made as root's"
    );
}

#[test]
fn the_log_is_kept_and_has_an_end() {
    let journal = settings(
        &in_tree("/usr/lib/systemd/journald.conf.d/50-tinbox.conf"),
        "Journal",
    );
    assert_eq!(one(&journal, "Storage"), "persistent");
    // The data partition is the audio's too: the log never takes more than this.
    assert_eq!(one(&journal, "SystemMaxUse"), "1G");
    assert!(journal.contains_key("MaxRetentionSec"));
}

#[test]
fn what_debian_starts_to_renew_itself_package_by_package_is_off() {
    let preset = read(&in_tree("/usr/lib/systemd/system-preset/80-tinbox.preset"));
    let preset = lines(&preset);
    for unit in [
        "apt-daily.timer",
        "apt-daily-upgrade.timer",
        "dpkg-db-backup.timer",
    ] {
        assert!(
            preset.contains(&format!("disable {unit}").as_str()),
            "{unit}"
        );
    }
}
