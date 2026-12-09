//! Who this box is: the key it made for itself, and what the cloud called it when it
//! enrolled.
//!
//! The key never leaves the box. The cloud holds only its public half, so nothing in the
//! cloud can sign in as this box. Everything is one small file that only the agent's user
//! may read, replaced in one move, so a box is either the old box or the new one.

use std::{
    fmt, fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use tinbox_contract::{
    box_v1::{BoxId, Nonce, PublicKey, Signature},
    sign_in_message,
};

/// The identity file's name in the agent's data folder.
pub const IDENTITY_FILE: &str = "identity.json";

const FORMAT: u32 = 1;

/// Why the box's identity could not be made, read or kept.
#[derive(Debug)]
pub enum IdentityError {
    /// The system gave no random bytes for a key.
    NoRandom(String),
    /// No identity file: the box has not enrolled.
    NotEnrolled(PathBuf),
    Io {
        path: PathBuf,
        error: io::Error,
    },
    /// The file is there and is not an identity this agent reads.
    Broken {
        path: PathBuf,
        why: String,
    },
}

impl fmt::Display for IdentityError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoRandom(why) => write!(f, "cannot make a key: {why}"),
            Self::NotEnrolled(path) => write!(
                f,
                "this box has not enrolled: there is no {}",
                path.display()
            ),
            Self::Io { path, error } => write!(f, "{}: {error}", path.display()),
            Self::Broken { path, why } => {
                write!(f, "{} is not a box's identity: {why}", path.display())
            }
        }
    }
}

impl std::error::Error for IdentityError {}

/// The box's Ed25519 key.
#[derive(Clone)]
pub struct Keys(SigningKey);

/// Never prints the key.
impl fmt::Debug for Keys {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Keys({})", self.public_text())
    }
}

impl Keys {
    /// A new key from the system's random source.
    pub fn generate() -> Result<Self, IdentityError> {
        let mut seed = [0_u8; 32];
        getrandom::fill(&mut seed).map_err(|e| IdentityError::NoRandom(e.to_string()))?;
        Ok(Self::from_seed(&seed))
    }

    /// The key that 32 bytes stand for.
    #[must_use]
    pub fn from_seed(seed: &[u8; 32]) -> Self {
        Self(SigningKey::from_bytes(seed))
    }

    fn public_text(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.0.verifying_key().to_bytes())
    }

    /// The public half, as the contract spells it.
    pub fn public_key(&self) -> Result<PublicKey, IdentityError> {
        self.public_text().parse().map_err(|e| broken_key(&e))
    }

    /// The answer to a challenge: this box's signature over it.
    pub fn sign_in(&self, box_id: &BoxId, nonce: &Nonce) -> Result<Signature, IdentityError> {
        let signature = self.0.sign(&sign_in_message(box_id, nonce));
        URL_SAFE_NO_PAD
            .encode(signature.to_bytes())
            .parse()
            .map_err(|e| broken_key(&e))
    }
}

/// 32 and 64 bytes in base64url are always 43 and 86 characters; this cannot happen.
fn broken_key(e: &dyn fmt::Display) -> IdentityError {
    IdentityError::NoRandom(format!("the key does not fit the contract: {e}"))
}

/// A box that has enrolled.
#[derive(Debug, Clone)]
pub struct Identity {
    /// Where the cloud is: the address the box enrolled at.
    pub cloud: String,
    pub box_id: BoxId,
    pub station_id: String,
    /// What people called this box.
    pub name: String,
    pub keys: Keys,
}

/// The identity file. Unknown fields are refused: a file from a newer agent is not guessed at.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Stored {
    format: u32,
    cloud: String,
    box_id: BoxId,
    station_id: String,
    name: String,
    /// The key's 32 bytes in base64url.
    secret_key: String,
}

impl Identity {
    /// Reads the identity from the agent's data folder.
    pub fn load(data: &Path) -> Result<Self, IdentityError> {
        let path = data.join(IDENTITY_FILE);
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Err(IdentityError::NotEnrolled(path));
            }
            Err(error) => return Err(IdentityError::Io { path, error }),
        };
        let broken = |why: String| IdentityError::Broken {
            path: path.clone(),
            why,
        };
        let stored: Stored = serde_json::from_str(&text).map_err(|e| broken(e.to_string()))?;
        if stored.format != FORMAT {
            return Err(broken(format!("format {} is not known", stored.format)));
        }
        let seed: [u8; 32] = URL_SAFE_NO_PAD
            .decode(&stored.secret_key)
            .ok()
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or_else(|| broken("the key is not 32 bytes".into()))?;
        Ok(Self {
            cloud: stored.cloud,
            box_id: stored.box_id,
            station_id: stored.station_id,
            name: stored.name,
            keys: Keys::from_seed(&seed),
        })
    }

    /// Keeps the identity in the agent's data folder, in place of any that was there. The
    /// file is written under another name, readable by its owner only, and then moved.
    pub fn save(&self, data: &Path) -> Result<(), IdentityError> {
        let path = data.join(IDENTITY_FILE);
        let io = |path: &Path| {
            let path = path.to_path_buf();
            move |error| IdentityError::Io { path, error }
        };
        fs::create_dir_all(data).map_err(io(data))?;
        let stored = Stored {
            format: FORMAT,
            cloud: self.cloud.clone(),
            box_id: self.box_id.clone(),
            station_id: self.station_id.clone(),
            name: self.name.clone(),
            secret_key: URL_SAFE_NO_PAD.encode(self.keys.0.to_bytes()),
        };
        let text = serde_json::to_string_pretty(&stored).map_err(|e| IdentityError::Broken {
            path: path.clone(),
            why: e.to_string(),
        })?;
        let scratch = data.join(format!("{IDENTITY_FILE}.new"));
        // Left over from a write that was cut off: it may hold another key.
        match fs::remove_file(&scratch) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(io(&scratch)(e)),
            _ => {}
        }
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&scratch).map_err(io(&scratch))?;
        file.write_all(text.as_bytes())
            .and_then(|()| file.sync_all())
            .map_err(io(&scratch))?;
        fs::rename(&scratch, &path).map_err(io(&path))
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use std::path::PathBuf;

    use ed25519_dalek::{Signature as RawSignature, Verifier, VerifyingKey};
    use tinbox_testkit::Scratch;

    use super::*;

    /// The key behind the contract's golden fixtures: the bytes 1 to 32.
    fn golden_keys() -> Keys {
        let mut seed = [0_u8; 32];
        for (index, byte) in (1_u8..).zip(seed.iter_mut()) {
            *byte = index;
        }
        Keys::from_seed(&seed)
    }

    fn fixture(name: &str) -> serde_json::Value {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join(format!("../../../packages/contract/fixtures/{name}.json"));
        serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
    }

    fn scratch(name: &str) -> Scratch {
        Scratch::new(&format!("agent-identity-{name}")).unwrap()
    }

    fn enrolled(keys: Keys) -> Identity {
        Identity {
            cloud: "https://cloud.tinbox.test".into(),
            box_id: "box_01jeb7k4tq9v3m2x8c5n0p6r1a".parse().unwrap(),
            station_id: "stn_01jeb7k4tq9v3m2x8c5n0p6r1b".into(),
            name: "Rack at the mast".into(),
            keys,
        }
    }

    #[test]
    fn the_golden_key_signs_the_golden_challenge_as_the_cloud_expects() {
        let keys = golden_keys();
        let enrol = fixture("EnrolRequest");
        let token = fixture("TokenRequest");
        assert_eq!(keys.public_key().unwrap().as_str(), enrol["publicKey"]);
        let box_id: BoxId = token["boxId"].as_str().unwrap().parse().unwrap();
        let nonce: Nonce = token["nonce"].as_str().unwrap().parse().unwrap();
        assert_eq!(
            keys.sign_in(&box_id, &nonce).unwrap().as_str(),
            token["signature"]
        );
    }

    #[test]
    fn a_new_key_signs_what_its_public_half_verifies() {
        let keys = Keys::generate().unwrap();
        let other = Keys::generate().unwrap();
        assert_ne!(keys.public_text(), other.public_text());
        let box_id: BoxId = "box_01jeb7k4tq9v3m2x8c5n0p6r1a".parse().unwrap();
        let nonce: Nonce = "c1.1799647030.c2FsdA.bWFj".parse().unwrap();
        let signature = keys.sign_in(&box_id, &nonce).unwrap();

        let public: [u8; 32] = URL_SAFE_NO_PAD
            .decode(keys.public_key().unwrap().as_str())
            .unwrap()
            .try_into()
            .unwrap();
        let raw: [u8; 64] = URL_SAFE_NO_PAD
            .decode(signature.as_str())
            .unwrap()
            .try_into()
            .unwrap();
        let verifier = VerifyingKey::from_bytes(&public).unwrap();
        let message = sign_in_message(&box_id, &nonce);
        assert!(
            verifier
                .verify(&message, &RawSignature::from_bytes(&raw))
                .is_ok()
        );
        // Another box, or another challenge, is another message.
        let elsewhere = sign_in_message("box_01jeb7k4tq9v3m2x8c5n0p6r1z", &nonce);
        assert!(
            verifier
                .verify(&elsewhere, &RawSignature::from_bytes(&raw))
                .is_err()
        );
    }

    #[test]
    fn an_identity_is_kept_and_read_back_and_only_its_owner_may_read_it() {
        let scratch = scratch("kept");
        let dir = scratch.path();
        let identity = enrolled(golden_keys());
        identity.save(dir).unwrap();
        let back = Identity::load(dir).unwrap();
        assert_eq!(back.cloud, identity.cloud);
        assert_eq!(back.box_id, identity.box_id);
        assert_eq!(back.station_id, identity.station_id);
        assert_eq!(back.name, identity.name);
        assert_eq!(back.keys.public_text(), identity.keys.public_text());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.join(IDENTITY_FILE))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn enrolling_again_replaces_the_identity_in_one_move() {
        let scratch = scratch("again");
        let dir = scratch.path();
        enrolled(golden_keys()).save(dir).unwrap();
        // A write that was cut off left its scratch file behind.
        fs::write(dir.join(format!("{IDENTITY_FILE}.new")), "half a file").unwrap();
        let next = enrolled(Keys::generate().unwrap());
        next.save(dir).unwrap();
        assert_eq!(
            Identity::load(dir).unwrap().keys.public_text(),
            next.keys.public_text()
        );
        assert!(!dir.join(format!("{IDENTITY_FILE}.new")).exists());
    }

    #[test]
    fn a_box_that_has_not_enrolled_says_so() {
        let scratch = scratch("none");
        let dir = scratch.join("nothing-here");
        assert!(matches!(
            Identity::load(&dir),
            Err(IdentityError::NotEnrolled(_))
        ));
    }

    #[test]
    fn a_file_that_is_not_an_identity_is_refused_not_guessed_at() {
        let scratch = scratch("broken");
        let dir = scratch.path();
        let good = serde_json::json!({
            "format": 1,
            "cloud": "https://cloud.tinbox.test",
            "boxId": "box_01jeb7k4tq9v3m2x8c5n0p6r1a",
            "stationId": "stn_1",
            "name": "Rack",
            "secretKey": URL_SAFE_NO_PAD.encode([7_u8; 32]),
        });
        let with = |change: &dyn Fn(&mut serde_json::Value)| {
            let mut value = good.clone();
            change(&mut value);
            fs::write(dir.join(IDENTITY_FILE), value.to_string()).unwrap();
            Identity::load(dir)
        };
        assert!(with(&|_| {}).is_ok());
        for broken in [
            with(&|v| v["format"] = 2.into()),
            with(&|v| v["secretKey"] = "c2hvcnQ".into()),
            with(&|v| v["secretKey"] = "not base64!".into()),
            with(&|v| v["boxId"] = "someone".into()),
            with(&|v| v["extra"] = true.into()),
        ] {
            assert!(matches!(broken, Err(IdentityError::Broken { .. })));
        }
        fs::write(dir.join(IDENTITY_FILE), "{").unwrap();
        assert!(matches!(
            Identity::load(dir),
            Err(IdentityError::Broken { .. })
        ));
    }

    #[test]
    fn printing_a_key_never_shows_it() {
        let keys = golden_keys();
        let shown = format!("{:?}", enrolled(golden_keys()));
        assert!(shown.contains(&keys.public_text()));
        assert!(!shown.contains(&URL_SAFE_NO_PAD.encode(keys.0.to_bytes())));
    }
}
