//! The cloud over HTTP, against a small server on this machine that answers what a test
//! tells it to. These tests use real sockets and so real time, though none waits for it.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests report problems by panicking"
)]

mod common;

use std::net::TcpListener;

use common::{Answer, Server};
use serde_json::{Value, json};
use tinbox_agent::{
    cloud::{Body, Cloud, CloudError, FileReply, ManifestReply},
    http::{AddressError, HttpCloud},
};
use tinbox_contract::box_v1::Sha256;

const BOX: &str = "box_01jeb7k4tq9v3m2x8c5n0p6r1a";
const KEY: &str = "ebVWLo_mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ";
const TOKEN: &str = "t1.made-up-token";

fn name_of(fill: char) -> Sha256 {
    fill.to_string().repeat(64).parse().unwrap()
}

fn manifest() -> Value {
    json!({
        "stationId": "stn_01jeb7k4tq9v3m2x8c5n0p6r1b",
        "playerVersion": null,
        "days": [{ "date": "2027-01-11", "version": 3 }],
        "editions": [],
        "filler": [],
        "files": [{ "sha256": name_of('a'), "sizeBytes": 5 }],
        "devices": [],
        "system": null,
    })
}

fn day() -> Value {
    json!({
        "stationId": "stn_01jeb7k4tq9v3m2x8c5n0p6r1b",
        "date": "2027-01-11",
        "version": 3,
        "startsAt": "2027-01-11T00:00:00Z",
        "endsAt": "2027-01-12T00:00:00Z",
        "entries": [],
    })
}

async fn all_of(mut body: impl Body) -> Result<Vec<u8>, CloudError> {
    let (mut all, mut piece) = (Vec::new(), Vec::new());
    while body.chunk(&mut piece).await? {
        all.extend_from_slice(&piece);
    }
    Ok(all)
}

#[tokio::test]
async fn enrolling_and_signing_in_are_posts_of_json_that_need_no_token() {
    let server = Server::with(vec![
        Answer::json(
            200,
            &json!({ "boxId": BOX, "stationId": "stn_1", "name": "Rack" }),
        ),
        Answer::json(
            200,
            &json!({ "nonce": "c1.made-up-nonce-0123456789", "expiresAt": "2027-01-11T06:02:00Z" }),
        ),
        Answer::json(
            200,
            &json!({ "token": TOKEN, "expiresAt": "2027-01-11T06:50:00Z" }),
        ),
    ]);
    let cloud = server.cloud();

    let enrolled = cloud
        .enrol(
            &serde_json::from_value(
                json!({ "code": "BKDFG HJXLN PRSTV", "publicKey": KEY, "agentVersion": "0.0.0" }),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(enrolled.box_id.as_str(), BOX);
    let challenge = cloud
        .challenge(&serde_json::from_value(json!({ "boxId": BOX })).unwrap())
        .await
        .unwrap();
    assert_eq!(challenge.nonce.as_str(), "c1.made-up-nonce-0123456789");
    let signature = "A".repeat(86);
    let token = cloud
        .token(
            &serde_json::from_value(json!({
                "boxId": BOX,
                "nonce": challenge.nonce,
                "signature": signature,
                "agentVersion": "0.0.0",
            }))
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(token.token.as_str(), TOKEN);

    let asked = server.asked();
    assert_eq!(
        asked
            .iter()
            .map(|asked| format!("{} {}", asked.method, asked.path))
            .collect::<Vec<_>>(),
        [
            "POST /box/v1/enrol",
            "POST /box/v1/challenge",
            "POST /box/v1/token"
        ]
    );
    for request in &asked {
        assert_eq!(request.header("content-type"), Some("application/json"));
        assert_eq!(request.header("authorization"), None);
        assert_eq!(
            request.header("user-agent"),
            Some(concat!("tinbox-agent/", env!("CARGO_PKG_VERSION")))
        );
    }
    assert_eq!(
        asked[0].json(),
        json!({ "code": "BKDFG HJXLN PRSTV", "publicKey": KEY, "agentVersion": "0.0.0" })
    );
    assert_eq!(asked[1].json(), json!({ "boxId": BOX }));
    assert_eq!(asked[2].json()["signature"], signature);
}

#[tokio::test]
async fn the_manifest_is_asked_for_with_the_tag_of_the_one_the_box_has() {
    let server = Server::with(vec![
        Answer::json(200, &manifest()).header("etag", "\"v7\""),
        Answer::new(304),
        // A cloud that gives no tag is asked for the whole manifest every time.
        Answer::json(200, &manifest()),
    ]);
    let cloud = server.cloud();
    let ManifestReply::New { manifest, etag } = cloud.manifest(TOKEN, None).await.unwrap() else {
        panic!("not a new manifest");
    };
    assert_eq!(manifest.files[0].size_bytes, 5);
    assert_eq!(etag.as_deref(), Some("\"v7\""));
    assert!(matches!(
        cloud.manifest(TOKEN, etag.as_deref()).await.unwrap(),
        ManifestReply::Same
    ));
    let ManifestReply::New { etag, .. } = cloud.manifest(TOKEN, None).await.unwrap() else {
        panic!("not a new manifest");
    };
    assert_eq!(etag, None);

    let asked = server.asked();
    assert_eq!(asked[0].path, "/box/v1/manifest");
    assert_eq!(
        asked[0].header("authorization"),
        Some(format!("Bearer {TOKEN}").as_str())
    );
    assert_eq!(asked[0].header("if-none-match"), None);
    assert_eq!(asked[1].header("if-none-match"), Some("\"v7\""));
}

#[tokio::test]
async fn a_day_is_its_log_or_not_there() {
    let server = Server::with(vec![
        Answer::json(200, &day()),
        Answer::json(
            404,
            &json!({ "error": { "code": "not_found", "message": "No such day." } }),
        ),
    ]);
    let cloud = server.cloud();
    let date = "2027-01-11".parse().unwrap();
    let log = cloud.day(TOKEN, date).await.unwrap().unwrap();
    assert_eq!(log.version.get(), 3);
    assert!(cloud.day(TOKEN, date).await.unwrap().is_none());
    let asked = server.asked();
    assert_eq!(asked[0].path, "/box/v1/days/2027-01-11");
    assert_eq!(
        asked[0].header("authorization"),
        Some(format!("Bearer {TOKEN}").as_str())
    );
}

#[tokio::test]
async fn a_file_comes_whole_or_from_where_the_box_stopped() {
    let server = Server::with(vec![
        Answer::new(200).body(b"hello".to_vec()),
        Answer::new(206)
            .header("content-range", "bytes 2-4/5")
            .body(b"llo".to_vec()),
        // Asked for the rest, a server that knows no ranges sends everything.
        Answer::new(200).body(b"hello".to_vec()),
        Answer::new(404),
        Answer::new(416).header("content-range", "bytes */5"),
        // The rest of something else than what was asked for.
        Answer::new(206)
            .header("content-range", "bytes 0-4/5")
            .body(b"hello".to_vec()),
    ]);
    let cloud = server.cloud();
    let name = name_of('a');

    let FileReply::Whole(body) = cloud.file(TOKEN, &name, 0).await.unwrap() else {
        panic!("not whole");
    };
    assert_eq!(all_of(body).await.unwrap(), b"hello");
    let FileReply::Rest(body) = cloud.file(TOKEN, &name, 2).await.unwrap() else {
        panic!("not the rest");
    };
    assert_eq!(all_of(body).await.unwrap(), b"llo");
    let FileReply::Whole(body) = cloud.file(TOKEN, &name, 2).await.unwrap() else {
        panic!("not whole");
    };
    assert_eq!(all_of(body).await.unwrap(), b"hello");
    assert!(matches!(
        cloud.file(TOKEN, &name, 0).await.unwrap(),
        FileReply::Missing
    ));
    assert!(matches!(
        cloud.file(TOKEN, &name, 9).await.unwrap(),
        FileReply::PastEnd
    ));
    let wrong_part = cloud.file(TOKEN, &name, 2).await;
    assert!(
        matches!(wrong_part, Err(CloudError::Broken(_))),
        "{:?}",
        wrong_part.err()
    );

    let asked = server.asked();
    assert_eq!(asked[0].path, format!("/box/v1/files/{}", name.as_str()));
    assert_eq!(asked[0].header("range"), None);
    assert_eq!(asked[1].header("range"), Some("bytes=2-"));
    assert_eq!(asked[4].header("range"), Some("bytes=9-"));
    assert!(asked.iter().all(|asked| {
        asked.header("authorization") == Some(format!("Bearer {TOKEN}").as_str())
    }));
}

#[tokio::test]
async fn a_file_that_stops_before_its_end_is_a_line_that_broke() {
    let server = Server::with(vec![
        Answer::new(200)
            .body(b"only the start".to_vec())
            .claiming(1_000_000),
    ]);
    let FileReply::Whole(body) = server.cloud().file(TOKEN, &name_of('a'), 0).await.unwrap() else {
        panic!("not whole");
    };
    assert_eq!(
        all_of(body).await.unwrap_err(),
        CloudError::Unreachable("the connection broke".into())
    );
}

#[tokio::test]
async fn every_answer_that_is_not_the_hoped_for_one_has_its_meaning() {
    let refused =
        json!({ "error": { "code": "code_not_valid", "message": "This code does not work." } });
    let server = Server::with(vec![
        Answer::json(
            401,
            &json!({ "error": { "code": "unauthorised", "message": "Sign in." } }),
        ),
        Answer::new(500),
        Answer::new(503),
        Answer::new(429),
        Answer::json(400, &refused),
        Answer::new(403).body(b"<html>a proxy's page</html>".to_vec()),
        Answer::new(200).body(b"{ not json".to_vec()),
        Answer::json(200, &json!({ "unknown": "shape" })),
        Answer::new(204),
    ]);
    let cloud = server.cloud();
    let mut answers = Vec::new();
    for _ in 0..9 {
        answers.push(cloud.manifest(TOKEN, None).await.unwrap_err());
    }
    assert_eq!(answers[0], CloudError::Unauthorised);
    assert_eq!(
        answers[1],
        CloudError::Unreachable("it answered 500".into())
    );
    assert_eq!(
        answers[2],
        CloudError::Unreachable("it answered 503".into())
    );
    assert_eq!(
        answers[3],
        CloudError::Unreachable("it answered 429".into())
    );
    assert_eq!(
        answers[4],
        CloudError::Refused {
            status: 400,
            code: "code_not_valid".into()
        }
    );
    assert_eq!(
        answers[5],
        CloudError::Refused {
            status: 403,
            code: String::new()
        }
    );
    for broken in &answers[6..] {
        assert!(matches!(broken, CloudError::Broken(_)), "{broken:?}");
    }
}

#[tokio::test]
async fn the_token_follows_no_redirect() {
    let elsewhere = Server::with(vec![Answer::json(200, &manifest())]);
    let server = Server::with(vec![Answer::new(302).header(
        "location",
        &format!("{}/box/v1/manifest", elsewhere.address),
    )]);
    let answer = server.cloud().manifest(TOKEN, None).await;
    assert!(
        matches!(answer, Err(CloudError::Broken(_))),
        "{:?}",
        answer.err()
    );
    assert_eq!(server.asked().len(), 1);
    assert_eq!(elsewhere.asked().len(), 0);
}

#[tokio::test]
async fn nobody_listening_is_no_connection() {
    // A port that was this machine's a moment ago and is nobody's now.
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let cloud = HttpCloud::new(&format!("http://127.0.0.1:{port}")).unwrap();
    assert_eq!(
        cloud.manifest(TOKEN, None).await.unwrap_err(),
        CloudError::Unreachable("no connection".into())
    );
}

#[tokio::test]
async fn an_answer_too_large_to_be_a_day_is_not_read_into_memory() {
    // The engine takes no log over 16 MiB; neither does the agent.
    let server = Server::with(vec![Answer::new(200).body(vec![b' '; 17 * 1024 * 1024])]);
    let answer = server
        .cloud()
        .day(TOKEN, "2027-01-11".parse().unwrap())
        .await;
    let Err(CloudError::Broken(why)) = answer else {
        panic!("{answer:?}");
    };
    assert_eq!(why, "an answer of more than 16777216 bytes");
}

#[tokio::test]
async fn an_address_with_a_path_keeps_it() {
    let server = Server::with(vec![Answer::new(304)]);
    let cloud = HttpCloud::new(&format!("{}/tinbox/", server.address)).unwrap();
    assert!(matches!(
        cloud.manifest(TOKEN, Some("\"v1\"")).await.unwrap(),
        ManifestReply::Same
    ));
    assert_eq!(server.asked()[0].path, "/tinbox/box/v1/manifest");
}

#[test]
fn the_cloud_is_https_unless_it_is_this_machine() {
    for address in [
        "https://app.tinbox.example",
        "https://app.tinbox.example/",
        "https://app.tinbox.example:8443/tinbox",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://[::1]:3000",
    ] {
        assert!(HttpCloud::new(address).is_ok(), "{address}");
    }
    for address in [
        "http://app.tinbox.example",
        "http://192.168.1.20:3000",
        "http://localhost.example.com",
        "ftp://app.tinbox.example",
        "file:///etc/passwd",
    ] {
        assert!(
            matches!(HttpCloud::new(address), Err(AddressError::NotSecure(_))),
            "{address}"
        );
    }
    for address in [
        "app.tinbox.example",
        "",
        "https://",
        "https://someone:secret@app.tinbox.example",
        "https://app.tinbox.example/?next=elsewhere",
        "https://app.tinbox.example/#part",
    ] {
        assert!(
            matches!(HttpCloud::new(address), Err(AddressError::NotAnAddress(_))),
            "{address}"
        );
    }
}

#[tokio::test]
async fn an_outbox_batch_is_a_post_with_the_token_and_the_answer_is_what_the_cloud_holds() {
    // The batch of the contract's fixture, as the cloud's own tests read it.
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../packages/contract/fixtures/OutboxBatch.json"
    ))
    .unwrap();
    let batch = serde_json::from_value(fixture.clone()).unwrap();
    let server = Server::with(vec![
        Answer::json(200, &json!({ "highestSeq": 1005 })),
        Answer::json(
            400,
            &json!({ "error": { "code": "other_box", "message": "Not this box's outbox." } }),
        ),
        Answer::new(401),
        Answer::new(503),
        Answer::json(
            413,
            &json!({ "error": { "code": "too_large", "message": "Too large." } }),
        ),
        Answer::json(200, &json!({ "highest": 1005 })),
    ]);
    let cloud = server.cloud();

    let ack = cloud.outbox(TOKEN, &batch).await.unwrap();
    assert_eq!(ack.highest_seq, 1005);
    assert_eq!(
        cloud.outbox(TOKEN, &batch).await.unwrap_err(),
        CloudError::Refused {
            status: 400,
            code: "other_box".into()
        }
    );
    assert_eq!(
        cloud.outbox(TOKEN, &batch).await.unwrap_err(),
        CloudError::Unauthorised
    );
    assert!(matches!(
        cloud.outbox(TOKEN, &batch).await.unwrap_err(),
        CloudError::Unreachable(_)
    ));
    assert_eq!(
        cloud.outbox(TOKEN, &batch).await.unwrap_err(),
        CloudError::Refused {
            status: 413,
            code: "too_large".into()
        }
    );
    assert!(matches!(
        cloud.outbox(TOKEN, &batch).await.unwrap_err(),
        CloudError::Broken(_)
    ));

    let asked = server.asked();
    assert_eq!(asked.len(), 6);
    for request in &asked {
        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/box/v1/outbox");
        assert_eq!(
            request.header("authorization"),
            Some(format!("Bearer {TOKEN}").as_str())
        );
        assert_eq!(request.header("content-type"), Some("application/json"));
    }
    // What goes over the line is the fixture, entry for entry. An instant may be
    // written another way (the same instant).
    let sent = asked[0].json();
    assert_eq!(sent["boxId"], fixture["boxId"]);
    assert_eq!(sent["outboxId"], fixture["outboxId"]);
    let (sent, wanted) = (
        sent["entries"].as_array().unwrap(),
        fixture["entries"].as_array().unwrap(),
    );
    assert_eq!(sent.len(), wanted.len());
    for (sent, wanted) in sent.iter().zip(wanted) {
        for (field, value) in wanted.as_object().unwrap() {
            if field == "at" {
                let instant = |text: &Value| {
                    chrono::DateTime::parse_from_rfc3339(text.as_str().unwrap()).unwrap()
                };
                assert_eq!(instant(&sent[field]), instant(value));
            } else {
                assert_eq!(&sent[field], value, "{field}");
            }
        }
        assert_eq!(
            sent.as_object().unwrap().len(),
            wanted.as_object().unwrap().len()
        );
    }
}
