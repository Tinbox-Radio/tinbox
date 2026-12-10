//! Reading the files under `box/image` as the programs that take them do: by line, and by
//! `Key=value` under a heading. Shared by the tests that hold those files to each other.

#![allow(
    dead_code,
    clippy::panic,
    reason = "test support: no test uses all of it, and problems are reported by panicking"
)]

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

/// The image's folder: its recipe, and the tree it is given on top of Debian.
const IMAGE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image");

pub fn image(path: &str) -> PathBuf {
    Path::new(IMAGE).join(path)
}

pub fn in_tree(path: &str) -> PathBuf {
    image("mkosi.extra").join(path.trim_start_matches('/'))
}

pub fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The lines of a file that say something: no comments, nothing empty.
pub fn lines(text: &str) -> Vec<&str> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect()
}

/// A settings file of the `Key=value` kind under one heading: every key with its values,
/// in the order they stand. A value that goes on over indented lines is one value per line.
pub fn settings(path: &Path, heading: &str) -> BTreeMap<String, Vec<String>> {
    let text = read(path);
    let mut found: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut inside = false;
    let mut going_on: Option<String> = None;
    for line in text.lines() {
        if line.starts_with([' ', '\t']) && !line.trim().is_empty() {
            if let Some(key) = &going_on {
                found
                    .entry(key.clone())
                    .or_default()
                    .push(line.trim().to_owned());
            }
            continue;
        }
        going_on = None;
        let line = line.trim();
        if line.starts_with('[') {
            inside = line == format!("[{heading}]");
        } else if inside
            && !line.starts_with('#')
            && let Some((key, value)) = line.split_once('=')
        {
            if value.is_empty() {
                going_on = Some(key.to_owned());
                found.entry(key.to_owned()).or_default();
            } else {
                found
                    .entry(key.to_owned())
                    .or_default()
                    .push(value.to_owned());
            }
        }
    }
    found
}

/// One setting that is there exactly once.
pub fn one<'a>(settings: &'a BTreeMap<String, Vec<String>>, key: &str) -> &'a str {
    match settings.get(key).map(Vec::as_slice) {
        Some([value]) => value,
        other => panic!("{key} is {other:?}, not one value"),
    }
}
