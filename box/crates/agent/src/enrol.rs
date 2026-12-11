//! Enrolling: a person types the code the web app showed, once, and from then on this
//! machine is that box.
//!
//! The box makes its key here and sends the public half with the code. The cloud's answer
//! says which box this is; only then is anything written, so a refused code leaves a box as
//! it was.

use std::{fmt, path::Path};

use tinbox_contract::box_v1::EnrolRequest;

use crate::{
    AGENT_VERSION,
    cloud::{Cloud, CloudError},
    identity::{Identity, IdentityError, Keys},
};

/// Why the box did not enrol.
#[derive(Debug)]
pub enum EnrolError {
    /// The box is somebody already. Enrolling again throws that away, so it is asked for.
    Enrolled {
        name: String,
        box_id: String,
    },
    /// What was typed cannot be a code.
    NotACode,
    /// The cloud does not take the code: wrong, used, or older than a day.
    CodeRefused,
    Cloud(CloudError),
    Identity(IdentityError),
}

impl fmt::Display for EnrolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Enrolled { name, box_id } => write!(
                f,
                "this box is enrolled already, as {name} ({box_id}); \
                 to make it another box, enrol with --replace"
            ),
            Self::NotACode => f.write_str("that is not an enrolment code"),
            Self::CodeRefused => f.write_str(
                "the cloud does not take this code: it is wrong, was used already, or is \
                 older than a day. A new one is made in the web app, under the station's boxes",
            ),
            Self::Cloud(e) => e.fmt(f),
            Self::Identity(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for EnrolError {}

impl From<IdentityError> for EnrolError {
    fn from(e: IdentityError) -> Self {
        Self::Identity(e)
    }
}

/// Enrols this machine with `code` at the cloud of `address`, and keeps who it now is in
/// the data folder. A box that is enrolled is left alone unless `replace` says otherwise.
pub async fn enrol<C: Cloud>(
    cloud: &C,
    address: &str,
    code: &str,
    data: &Path,
    replace: bool,
) -> Result<Identity, EnrolError> {
    if !replace {
        match Identity::load(data) {
            Ok(identity) => {
                return Err(EnrolError::Enrolled {
                    name: identity.name,
                    box_id: identity.box_id.to_string(),
                });
            }
            Err(IdentityError::NotEnrolled(_)) => {}
            // A file that cannot be read may be a box's identity all the same.
            Err(other) => return Err(other.into()),
        }
    }
    let keys = Keys::generate()?;
    let request = EnrolRequest {
        agent_version: AGENT_VERSION
            .parse()
            .map_err(|_| EnrolError::Cloud(CloudError::Broken("the agent's version".into())))?,
        code: code.trim().parse().map_err(|_| EnrolError::NotACode)?,
        public_key: keys.public_key()?,
    };
    let reply = match cloud.enrol(&request).await {
        Ok(reply) => reply,
        // The cloud gives one answer to every code it does not take.
        Err(CloudError::Unauthorised | CloudError::Refused { .. }) => {
            return Err(EnrolError::CodeRefused);
        }
        Err(other) => return Err(EnrolError::Cloud(other)),
    };
    let identity = Identity {
        cloud: address.trim_end_matches('/').to_owned(),
        box_id: reply.box_id,
        station_id: reply.station_id.into(),
        name: reply.name.into(),
        keys,
    };
    identity.save(data)?;
    Ok(identity)
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use tinbox_testkit::Scratch;

    use super::*;
    use crate::{
        session::Session,
        testing::{BOX, FakeCloud, Fault, STATION, manifest, t0},
    };

    const CODE: &str = "BKDFG HJXLN PRSTV";
    const ADDRESS: &str = "https://cloud.tinbox.test";

    fn cloud_with_code() -> FakeCloud {
        let cloud = FakeCloud::default();
        cloud.inner().codes.insert(CODE.into(), BOX.into());
        cloud
    }

    #[tokio::test]
    async fn a_box_enrols_with_a_code_and_can_sign_in_with_the_key_it_made() {
        let scratch = Scratch::new("agent-enrol").unwrap();
        let cloud = cloud_with_code();
        let identity = enrol(
            &cloud,
            "https://cloud.tinbox.test/",
            CODE,
            scratch.path(),
            false,
        )
        .await
        .unwrap();
        assert_eq!(identity.box_id.as_str(), BOX);
        assert_eq!(identity.station_id, STATION);
        assert_eq!(identity.name, "Rack");
        // The address is kept without the slash a person may have typed.
        assert_eq!(identity.cloud, ADDRESS);

        // What is on the disk is the same box, and the cloud takes its signature.
        let kept = Identity::load(scratch.path()).unwrap();
        assert_eq!(kept.cloud, ADDRESS);
        cloud.publish(manifest(&[], &[], &[], &[]));
        let mut session = Session::new(cloud.clone(), kept);
        session
            .ask(t0(), async |cloud, token| cloud.manifest(token, None).await)
            .await
            .unwrap();
        assert_eq!(cloud.calls(), ["enrol", "challenge", "token", "manifest"]);
    }

    #[tokio::test]
    async fn a_code_the_cloud_does_not_take_leaves_nothing_behind() {
        let scratch = Scratch::new("agent-enrol-refused").unwrap();
        let cloud = cloud_with_code();
        let refused = enrol(&cloud, ADDRESS, "BBBBB CCCCC DDDDD", scratch.path(), false).await;
        assert!(
            matches!(refused, Err(EnrolError::CodeRefused)),
            "{refused:?}"
        );
        assert!(matches!(
            Identity::load(scratch.path()),
            Err(IdentityError::NotEnrolled(_))
        ));
        // And a code works once.
        enrol(&cloud, ADDRESS, CODE, scratch.path(), false)
            .await
            .unwrap();
        let again = enrol(&cloud, ADDRESS, CODE, scratch.path(), true).await;
        assert!(matches!(again, Err(EnrolError::CodeRefused)), "{again:?}");
    }

    #[tokio::test]
    async fn what_cannot_be_a_code_is_not_sent() {
        let scratch = Scratch::new("agent-enrol-not-a-code").unwrap();
        let cloud = cloud_with_code();
        let refused = enrol(&cloud, ADDRESS, "  abc ", scratch.path(), false).await;
        assert!(matches!(refused, Err(EnrolError::NotACode)), "{refused:?}");
        assert_eq!(cloud.calls(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn a_box_that_is_enrolled_stays_that_box_unless_told_to_replace() {
        let scratch = Scratch::new("agent-enrol-again").unwrap();
        let cloud = cloud_with_code();
        let first = enrol(&cloud, ADDRESS, CODE, scratch.path(), false)
            .await
            .unwrap();
        let first_key = first.keys.public_key().unwrap();

        cloud
            .inner()
            .codes
            .insert("NNNNN PPPPP RRRRR".into(), BOX.into());
        let refused = enrol(&cloud, ADDRESS, "NNNNN PPPPP RRRRR", scratch.path(), false).await;
        let Err(EnrolError::Enrolled { name, box_id }) = refused else {
            panic!("{refused:?}");
        };
        assert_eq!((name.as_str(), box_id.as_str()), ("Rack", BOX));
        // Nothing was asked of the cloud, so the code still works.
        assert_eq!(cloud.calls(), ["enrol"]);
        assert_eq!(
            Identity::load(scratch.path())
                .unwrap()
                .keys
                .public_key()
                .unwrap(),
            first_key
        );

        let second = enrol(&cloud, ADDRESS, "NNNNN PPPPP RRRRR", scratch.path(), true)
            .await
            .unwrap();
        // A new key: whoever holds the old one is no longer this box.
        assert_ne!(second.keys.public_key().unwrap(), first_key);
        assert_eq!(
            Identity::load(scratch.path())
                .unwrap()
                .keys
                .public_key()
                .unwrap(),
            second.keys.public_key().unwrap()
        );
    }

    #[tokio::test]
    async fn a_cloud_out_of_reach_is_said_as_that_and_the_code_can_be_tried_again() {
        let scratch = Scratch::new("agent-enrol-offline").unwrap();
        let cloud = cloud_with_code();
        cloud.fail("enrol", Fault::Unreachable);
        let failed = enrol(&cloud, ADDRESS, CODE, scratch.path(), false).await;
        assert!(
            matches!(failed, Err(EnrolError::Cloud(CloudError::Unreachable(_)))),
            "{failed:?}"
        );
        enrol(&cloud, ADDRESS, CODE, scratch.path(), false)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn an_identity_file_that_cannot_be_read_is_not_written_over_unasked() {
        let scratch = Scratch::new("agent-enrol-broken-file").unwrap();
        std::fs::write(scratch.join("identity.json"), "{ not json").unwrap();
        let cloud = cloud_with_code();
        let refused = enrol(&cloud, ADDRESS, CODE, scratch.path(), false).await;
        assert!(
            matches!(
                refused,
                Err(EnrolError::Identity(IdentityError::Broken { .. }))
            ),
            "{refused:?}"
        );
        assert_eq!(cloud.calls(), Vec::<String>::new());
        enrol(&cloud, ADDRESS, CODE, scratch.path(), true)
            .await
            .unwrap();
    }
}
