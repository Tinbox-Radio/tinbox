//! The keys a new system for boxes is signed with (`box/image/keys.sh`): a root that a
//! person keeps locked and off every server, and a signing key the root vouches for. A box
//! knows the root (its keyring), so a signing key can be replaced without a box knowing.
//!
//! These run the real `openssl`, and `rauc` where this machine has it; a machine without
//! `openssl` skips them (CI's Rust job has it).

#![allow(
    clippy::panic,
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "tests report problems by panicking"
)]

mod image;

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Command, Output},
};

use image::image;
use tinbox_testkit::Scratch;

const PASSPHRASE: &str = "a passphrase for a test";

fn has(program: &str) -> bool {
    Command::new(program).arg("version").output().is_ok()
        || Command::new(program).arg("--version").output().is_ok()
}

fn said(output: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

/// `keys.sh` with `words`, the root's passphrase given as a trial gives it.
fn keys(words: &[&str], passphrase: &str) -> Output {
    Command::new(image("keys.sh"))
        .args(words)
        .env("TINBOX_ROOT_PASSPHRASE", passphrase)
        .output()
        .unwrap()
}

fn path(folder: &Path, file: &str) -> String {
    folder.join(file).to_str().unwrap().to_owned()
}

/// `openssl verify` of `certificate` against `root`, for the purpose RAUC checks by default.
fn vouched(root: &str, certificate: &str) -> bool {
    Command::new("openssl")
        .args([
            "verify",
            "-purpose",
            "smimesign",
            "-CAfile",
            root,
            certificate,
        ])
        .output()
        .unwrap()
        .status
        .success()
}

#[test]
fn the_root_vouches_for_the_signing_key_and_for_no_other() {
    if !has("openssl") {
        eprintln!("skipped: no openssl here");
        return;
    }
    let scratch = Scratch::new("keys-chain").unwrap();
    let root = path(scratch.path(), "root");
    let signing = path(scratch.path(), "signing");
    let other = path(scratch.path(), "other");
    let stranger = path(scratch.path(), "stranger");
    for (words, what) in [
        (vec!["root", root.as_str()], "root"),
        (
            vec!["signing", root.as_str(), signing.as_str(), "--days", "30"],
            "signing",
        ),
        (vec!["root", other.as_str()], "another root"),
        (
            vec!["signing", other.as_str(), stranger.as_str()],
            "another's signing key",
        ),
    ] {
        let output = keys(&words, PASSPHRASE);
        assert!(output.status.success(), "{what}: {}", said(&output));
    }
    let root_pem = format!("{root}/root.pem");
    assert!(vouched(&root_pem, &format!("{signing}/signing.pem")));
    assert!(!vouched(&root_pem, &format!("{stranger}/signing.pem")));
    // The root is no signing key: a bundle signed with it would make the root a key that
    // is used, and it never is.
    let text = Command::new("openssl")
        .args([
            "x509",
            "-noout",
            "-text",
            "-in",
            &format!("{signing}/signing.pem"),
        ])
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&text.stdout);
    assert!(text.contains("CA:FALSE"), "{text}");
    assert!(text.contains("Digital Signature"), "{text}");
}

#[test]
fn the_root_key_is_locked_and_every_key_is_its_owners_alone() {
    if !has("openssl") {
        eprintln!("skipped: no openssl here");
        return;
    }
    let scratch = Scratch::new("keys-locked").unwrap();
    let root = path(scratch.path(), "root");
    let signing = path(scratch.path(), "signing");
    assert!(keys(&["root", &root], PASSPHRASE).status.success());
    assert!(
        keys(&["signing", &root, &signing], PASSPHRASE)
            .status
            .success()
    );
    let locked = fs::read_to_string(format!("{root}/root.key")).unwrap();
    assert!(
        locked.starts_with("-----BEGIN ENCRYPTED PRIVATE KEY-----"),
        "{locked}"
    );
    for (file, mode) in [
        ("root/root.key", 0o600),
        ("signing/signing.key", 0o600),
        ("root/root.pem", 0o644),
        ("signing/signing.pem", 0o644),
    ] {
        let found = fs::metadata(scratch.path().join(file))
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(found, mode, "{file}");
    }
}

#[test]
fn nothing_is_written_over_and_a_wrong_passphrase_leaves_nothing() {
    if !has("openssl") {
        eprintln!("skipped: no openssl here");
        return;
    }
    let scratch = Scratch::new("keys-over").unwrap();
    let root = path(scratch.path(), "root");
    let signing = path(scratch.path(), "signing");
    assert!(keys(&["root", &root], PASSPHRASE).status.success());
    let before = fs::read(format!("{root}/root.key")).unwrap();
    let again = keys(&["root", &root], PASSPHRASE);
    assert_eq!(again.status.code(), Some(1), "{}", said(&again));
    assert!(said(&again).contains("nothing is written over"));
    assert_eq!(fs::read(format!("{root}/root.key")).unwrap(), before);

    let wrong = keys(&["signing", &root, &signing], "not the passphrase");
    assert_eq!(wrong.status.code(), Some(1), "{}", said(&wrong));
    assert!(said(&wrong).contains("is the passphrase right?"));
    let left: Vec<_> = fs::read_dir(&signing).unwrap().collect();
    assert!(left.is_empty(), "{left:?}");
    // And once it is right, the key is made where nothing was left in its way.
    assert!(
        keys(&["signing", &root, &signing], PASSPHRASE)
            .status
            .success()
    );
}

#[test]
fn what_is_asked_wrongly_is_refused_before_anything_is_made() {
    let scratch = Scratch::new("keys-words").unwrap();
    let root = path(scratch.path(), "root");
    let signing = path(scratch.path(), "signing");
    for words in [
        vec![],
        vec!["leaf", root.as_str()],
        vec!["root"],
        vec!["signing", root.as_str()],
        vec!["signing", root.as_str(), signing.as_str(), "--days", "0"],
        vec!["signing", root.as_str(), signing.as_str(), "--days", "ten"],
        vec!["signing", root.as_str(), signing.as_str(), "--days", "5000"],
    ] {
        let output = keys(&words, PASSPHRASE);
        assert_eq!(
            output.status.code(),
            Some(2),
            "{words:?}: {}",
            said(&output)
        );
    }
    assert!(!scratch.path().join("root").exists());
    assert!(!scratch.path().join("signing").exists());
}

#[test]
fn rauc_takes_a_bundle_signed_with_the_signing_key_and_refuses_a_strangers() {
    if !has("openssl") || !has("rauc") || !has("mksquashfs") {
        eprintln!("skipped: no openssl, rauc or mksquashfs here");
        return;
    }
    let scratch = Scratch::new("keys-rauc").unwrap();
    let at = |file: &str| path(scratch.path(), file);
    for words in [
        vec!["root".to_owned(), at("root")],
        vec!["signing".to_owned(), at("root"), at("signing")],
        vec!["root".to_owned(), at("other")],
        vec!["signing".to_owned(), at("other"), at("stranger")],
    ] {
        let words: Vec<&str> = words.iter().map(String::as_str).collect();
        assert!(keys(&words, PASSPHRASE).status.success(), "{words:?}");
    }
    let holds = scratch.path().join("holds");
    fs::create_dir(&holds).unwrap();
    // Noise: RAUC makes no bundle of what packs down to nothing.
    let noise: Vec<u8> = (0..1_048_576_u32)
        .map(|n| n.wrapping_mul(2_654_435_761).to_le_bytes()[1])
        .collect();
    fs::write(holds.join("system.ext4"), noise).unwrap();
    fs::write(
        holds.join("manifest.raucm"),
        "[update]\ncompatible=tinbox-box-amd64\nversion=1\n\n[bundle]\nformat=verity\n\n\
         [image.rootfs]\nfilename=system.ext4\n",
    )
    .unwrap();
    for (whose, bundle) in [("signing", "ours.raucb"), ("stranger", "theirs.raucb")] {
        let output = Command::new("rauc")
            .arg("bundle")
            .arg(format!("--cert={}/signing.pem", at(whose)))
            .arg(format!("--key={}/signing.key", at(whose)))
            .arg(&holds)
            .arg(at(bundle))
            .output()
            .unwrap();
        assert!(output.status.success(), "{whose}: {}", said(&output));
    }
    let info = |bundle: &str| {
        Command::new("rauc")
            .arg("info")
            .arg(format!("--keyring={}/root.pem", at("root")))
            .arg(at(bundle))
            .output()
            .unwrap()
    };
    let ours = info("ours.raucb");
    assert!(ours.status.success(), "{}", said(&ours));
    let theirs = info("theirs.raucb");
    assert!(!theirs.status.success(), "{}", said(&theirs));
}
