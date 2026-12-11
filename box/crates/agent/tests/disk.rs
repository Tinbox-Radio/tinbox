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
};

use image::{image, in_tree, lines, one, read, settings};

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
                format!("set tinbox_root={label}"),
                format!("set root=\"${{tinbox_disk}},gpt{number}\""),
                format!("source {start}"),
            ],
            "{title}"
        );
    }
    // A is the first entry and B the second: `default` and `fallback` go by their place.
    assert!(config.find("system A").unwrap() < config.find("system B").unwrap());
    // GRUB never waits for a person: when neither system starts, the machine starts again.
    let last = lines(entry(&config, "No system could be started"));
    assert_eq!(last.last(), Some(&"reboot"));
    assert!(config.contains("set fallback=\"1 2\"") && config.contains("set fallback=\"0 2\""));
    // Only the order is taken from what GRUB remembers.
    assert!(config.contains("load_env --file \"${prefix}/grubenv\" ORDER\n"));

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
    assert!(own_config.contains("load_env --file \"${prefix}/grubenv\" ORDER\n"));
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

    // /var is the data partition and nothing else is mounted by name: checked before it is
    // used, grown with its partition, and no way into the system for what lies on it.
    let table = read(&in_tree("/etc/fstab"));
    let mounts: Vec<Vec<&str>> = lines(&table)
        .iter()
        .map(|line| line.split_whitespace().collect())
        .collect();
    let [var] = mounts.as_slice() else {
        panic!("one mount: {mounts:?}");
    };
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
