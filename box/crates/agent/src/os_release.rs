//! Which system this box started.
//!
//! A Tinbox disk names its version in os-release (`IMAGE_VERSION=...`, written by
//! `box/image/build.sh`). The agent tells the cloud that name when it signs in; a machine that
//! is not a Tinbox disk names none.

use std::path::Path;

use tinbox_contract::box_v1::SystemVersion;

/// Where os-release is read, in the order systemd reads it.
const PLACES: [&str; 2] = ["etc/os-release", "usr/lib/os-release"];

/// The system's version in the text of an os-release file, if it names a good one.
#[must_use]
pub fn image_version(text: &str) -> Option<SystemVersion> {
    text.lines().find_map(|line| {
        let value = line.trim().strip_prefix("IMAGE_VERSION=")?;
        let value = unquote(value.trim());
        value.parse().ok()
    })
}

/// The version of the system under `root` (`/` on a box), read from the first os-release
/// there is. None when there is none, it cannot be read or it names no good version.
#[must_use]
pub fn system_version(root: &Path) -> Option<SystemVersion> {
    let text = PLACES
        .iter()
        .find_map(|place| std::fs::read_to_string(root.join(place)).ok())?;
    image_version(&text)
}

fn unquote(value: &str) -> &str {
    for quote in ['"', '\''] {
        if let Some(inner) = value
            .strip_prefix(quote)
            .and_then(|rest| rest.strip_suffix(quote))
        {
            return inner;
        }
    }
    value
}

#[cfg(test)]
mod tests {
    use tinbox_testkit::Scratch;

    use super::*;

    #[test]
    fn the_version_is_read_bare_or_in_quotes() {
        for text in [
            "ID=debian\nIMAGE_VERSION=20261211.d430157\n",
            "IMAGE_VERSION=\"20261211.d430157\"\nID=debian\n",
            "  IMAGE_VERSION='20261211.d430157'  \n",
        ] {
            assert_eq!(
                image_version(text).map(|v| v.as_str().to_owned()),
                Some("20261211.d430157".to_owned()),
                "{text}"
            );
        }
    }

    #[test]
    fn a_system_without_a_good_version_names_none() {
        assert!(image_version("ID=ubuntu\nVERSION_ID=\"24.04\"\n").is_none());
        assert!(image_version("IMAGE_VERSION=\n").is_none());
        assert!(image_version("IMAGE_VERSION=\"has spaces in it\"\n").is_none());
        assert!(image_version("#IMAGE_VERSION=20261211.d430157\n").is_none());
    }

    #[test]
    fn etc_is_read_before_usr_lib_and_a_machine_without_either_names_none() {
        let scratch = Scratch::new("os-release").expect("scratch");
        assert!(system_version(scratch.path()).is_none());
        std::fs::create_dir_all(scratch.path().join("usr/lib")).expect("usr/lib");
        std::fs::write(
            scratch.path().join("usr/lib/os-release"),
            "IMAGE_VERSION=1.lib\n",
        )
        .expect("lib");
        assert_eq!(
            system_version(scratch.path())
                .map(|v| v.as_str().to_owned())
                .as_deref(),
            Some("1.lib")
        );
        std::fs::create_dir_all(scratch.path().join("etc")).expect("etc");
        std::fs::write(
            scratch.path().join("etc/os-release"),
            "IMAGE_VERSION=2.etc\n",
        )
        .expect("etc");
        assert_eq!(
            system_version(scratch.path())
                .map(|v| v.as_str().to_owned())
                .as_deref(),
            Some("2.etc")
        );
    }
}
