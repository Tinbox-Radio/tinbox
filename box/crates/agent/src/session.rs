//! Staying signed in.
//!
//! A token is good for under an hour. The session holds one, gets a new one a little before
//! the old one runs out, and gets a new one at once when the cloud refuses the one it has.
//! Nothing else in the agent knows about tokens.

use std::time::Duration;

use chrono::{DateTime, Utc};
use tinbox_contract::box_v1::{AgentVersion, ChallengeRequest, SystemVersion, TokenRequest};
use tokio::time::Instant;

use crate::{
    AGENT_VERSION,
    cloud::{Cloud, CloudError},
    identity::Identity,
};

/// A token is used for at least this long, also when the box's clock says it ran out
/// already: a wrong clock must not make the box sign in before every request.
const SHORTEST: Duration = Duration::from_mins(1);
/// And for no longer than this, whatever its expiry says.
const LONGEST: Duration = Duration::from_hours(12);

#[derive(Debug)]
struct Held {
    token: String,
    /// By the clock that only counts: a clock that is set changes nothing here.
    renew_at: Instant,
}

/// The cloud, and this box signed in to it.
#[derive(Debug)]
pub struct Session<C> {
    cloud: C,
    identity: Identity,
    /// The system this box started, told at every sign-in; None on a machine that names none.
    system: Option<SystemVersion>,
    held: Option<Held>,
}

impl<C: Cloud> Session<C> {
    pub fn new(cloud: C, identity: Identity) -> Self {
        Self {
            cloud,
            identity,
            system: None,
            held: None,
        }
    }

    /// Tells the cloud at every sign-in that this box started `system`.
    #[must_use]
    pub fn with_system(mut self, system: Option<SystemVersion>) -> Self {
        self.system = system;
        self
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }

    /// Makes a request that needs a token. Signs in first when there is no token or it is
    /// old. When the cloud refuses the token, signs in once more and asks again; a second
    /// refusal is the answer.
    pub async fn ask<T>(
        &mut self,
        wall: DateTime<Utc>,
        request: impl AsyncFn(&C, &str) -> Result<T, CloudError>,
    ) -> Result<T, CloudError> {
        let token = self.token(wall).await?;
        match request(&self.cloud, &token).await {
            Err(CloudError::Unauthorised) => {
                self.held = None;
                let token = self.token(wall).await?;
                request(&self.cloud, &token).await
            }
            other => other,
        }
    }

    async fn token(&mut self, wall: DateTime<Utc>) -> Result<String, CloudError> {
        if let Some(held) = &self.held
            && Instant::now() < held.renew_at
        {
            return Ok(held.token.clone());
        }
        self.held = None;
        let broken = |e: &dyn std::fmt::Display| CloudError::Broken(e.to_string());
        let box_id = self.identity.box_id.clone();
        let agent_version: AgentVersion = AGENT_VERSION.parse().map_err(|e| broken(&e))?;
        let challenge = self
            .cloud
            .challenge(&ChallengeRequest {
                box_id: box_id.clone(),
            })
            .await?;
        let signature = self
            .identity
            .keys
            .sign_in(&box_id, &challenge.nonce)
            .map_err(|e| broken(&e))?;
        let reply = self
            .cloud
            .token(&TokenRequest {
                agent_version,
                box_id,
                nonce: challenge.nonce,
                signature,
                system_version: self.system.clone(),
            })
            .await?;
        let lifetime = (*reply.expires_at - wall)
            .to_std()
            .unwrap_or(Duration::ZERO)
            .clamp(SHORTEST, LONGEST);
        self.held = Some(Held {
            token: reply.token.to_string(),
            // A tenth before the end: five minutes of a token of fifty.
            renew_at: Instant::now() + lifetime.mul_f64(0.9),
        });
        Ok(reply.token.to_string())
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        reason = "tests report problems by panicking"
    )]

    use chrono::TimeDelta;

    use super::*;
    use crate::{
        identity::Keys,
        testing::{FakeCloud, Fault, manifest, t0},
    };

    /// A request that needs a token: asking for the manifest.
    async fn ask(session: &mut Session<FakeCloud>, wall: DateTime<Utc>) -> Result<(), CloudError> {
        session
            .ask(wall, async |cloud, token| cloud.manifest(token, None).await)
            .await
            .map(|_| ())
    }

    fn signed_up() -> (FakeCloud, Session<FakeCloud>) {
        let (cloud, identity) = FakeCloud::with_box();
        cloud.publish(manifest(&[], &[], &[], &[]));
        (cloud.clone(), Session::new(cloud, identity))
    }

    #[tokio::test(start_paused = true)]
    async fn every_sign_in_tells_the_system_the_box_started_and_a_machine_without_one_tells_none() {
        let (cloud, identity) = FakeCloud::with_box();
        cloud.publish(manifest(&[], &[], &[], &[]));
        let mut plain = Session::new(cloud.clone(), identity.clone());
        ask(&mut plain, t0()).await.unwrap();
        let system = "20261211.d430157".parse().unwrap();
        let mut boxed = Session::new(cloud.clone(), identity).with_system(Some(system));
        ask(&mut boxed, t0()).await.unwrap();
        assert_eq!(
            cloud.inner().systems,
            [None, Some("20261211.d430157".to_owned())]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_first_request_signs_in_and_the_next_use_the_same_token() {
        let (cloud, mut session) = signed_up();
        ask(&mut session, t0()).await.unwrap();
        assert_eq!(cloud.take_calls(), ["challenge", "token", "manifest"]);
        ask(&mut session, t0()).await.unwrap();
        ask(&mut session, t0()).await.unwrap();
        assert_eq!(cloud.take_calls(), ["manifest", "manifest"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_token_is_renewed_a_little_before_it_runs_out() {
        let (cloud, mut session) = signed_up();
        ask(&mut session, t0()).await.unwrap();
        cloud.take_calls();
        // Fifty minutes: still the old token after 44, a new one after 45.
        tokio::time::advance(Duration::from_mins(44)).await;
        ask(&mut session, t0() + TimeDelta::minutes(44))
            .await
            .unwrap();
        assert_eq!(cloud.take_calls(), ["manifest"]);
        tokio::time::advance(Duration::from_mins(1)).await;
        ask(&mut session, t0() + TimeDelta::minutes(45))
            .await
            .unwrap();
        assert_eq!(cloud.take_calls(), ["challenge", "token", "manifest"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_token_the_cloud_refuses_is_replaced_once_and_the_request_made_again() {
        let (cloud, mut session) = signed_up();
        ask(&mut session, t0()).await.unwrap();
        cloud.take_calls();
        cloud.end_tokens();
        ask(&mut session, t0()).await.unwrap();
        assert_eq!(
            cloud.take_calls(),
            ["manifest", "challenge", "token", "manifest"]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_box_the_cloud_no_longer_knows_is_told_so_without_asking_forever() {
        let (cloud, mut session) = signed_up();
        ask(&mut session, t0()).await.unwrap();
        cloud.take_calls();
        // Taken away: its tokens are dead and its signature counts for nothing.
        cloud.end_tokens();
        cloud.inner().boxes.clear();
        assert_eq!(ask(&mut session, t0()).await, Err(CloudError::Unauthorised));
        assert_eq!(cloud.take_calls(), ["manifest", "challenge", "token"]);
        // A token that is refused twice in a row is the answer too.
        let (cloud, mut session) = signed_up();
        cloud.fail("manifest", Fault::Unauthorised);
        cloud.fail("manifest", Fault::Unauthorised);
        assert_eq!(ask(&mut session, t0()).await, Err(CloudError::Unauthorised));
        assert_eq!(
            cloud.take_calls(),
            [
                "challenge",
                "token",
                "manifest",
                "challenge",
                "token",
                "manifest"
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_key_the_cloud_does_not_hold_signs_nobody_in() {
        let (cloud, identity) = FakeCloud::with_box();
        cloud.publish(manifest(&[], &[], &[], &[]));
        let stranger = crate::identity::Identity {
            keys: Keys::generate().unwrap(),
            ..identity
        };
        let mut session = Session::new(cloud.clone(), stranger);
        assert_eq!(ask(&mut session, t0()).await, Err(CloudError::Unauthorised));
        assert_eq!(cloud.take_calls(), ["challenge", "token"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_cloud_that_cannot_be_reached_is_an_error_and_nothing_is_held() {
        let (cloud, mut session) = signed_up();
        cloud.fail("challenge", Fault::Unreachable);
        assert!(matches!(
            ask(&mut session, t0()).await,
            Err(CloudError::Unreachable(_))
        ));
        cloud.fail("token", Fault::Unreachable);
        assert!(matches!(
            ask(&mut session, t0()).await,
            Err(CloudError::Unreachable(_))
        ));
        cloud.take_calls();
        ask(&mut session, t0()).await.unwrap();
        assert_eq!(cloud.take_calls(), ["challenge", "token", "manifest"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_box_whose_clock_is_wrong_still_keeps_a_token_for_a_while() {
        let (cloud, mut session) = signed_up();
        // The box thinks it is a day later: by its clock every token has run out.
        let wrong = t0() + TimeDelta::days(1);
        ask(&mut session, wrong).await.unwrap();
        cloud.take_calls();
        tokio::time::advance(Duration::from_secs(50)).await;
        ask(&mut session, wrong).await.unwrap();
        assert_eq!(cloud.take_calls(), ["manifest"]);
        tokio::time::advance(Duration::from_secs(10)).await;
        ask(&mut session, wrong).await.unwrap();
        assert_eq!(cloud.take_calls(), ["challenge", "token", "manifest"]);

        // And one that thinks it is a year earlier does not keep a token for a year.
        let (cloud, mut session) = signed_up();
        let early = t0() - TimeDelta::days(365);
        ask(&mut session, early).await.unwrap();
        cloud.take_calls();
        tokio::time::advance(Duration::from_hours(11)).await;
        ask(&mut session, early).await.unwrap();
        assert_eq!(cloud.take_calls(), ["challenge", "token", "manifest"]);
    }
}
