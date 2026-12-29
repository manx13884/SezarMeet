use serde_json::json;
use sezarmeet_core::crypto::E2eeKeySize;
use sezarmeet_core::net::ApiClient;

#[tokio::test]
async fn live_server_auth_cipher_and_bearer_events_ws() {
    let Ok(base_url) = std::env::var("SEZAR_TEST_URL") else {
        eprintln!("Skipping live_server_auth_cipher_and_bearer_events_ws (SEZAR_TEST_URL not set)");
        return;
    };
    let expected_bits: u32 = std::env::var("SEZAR_TEST_KEY_SIZE")
        .unwrap_or_else(|_| "256".into())
        .parse()
        .expect("valid SEZAR_TEST_KEY_SIZE");
    let expected = E2eeKeySize::from_bits(expected_bits).unwrap();

    let client = ApiClient::new(&base_url).unwrap();
    let cfg = client.fetch_config().await.expect("fetch /api/config");
    assert_eq!(cfg.validated_key_size().unwrap(), expected);

    // Zero-knowledge guard refuses outbound room passphrases before hitting network
    let bad = client
        .request_turn_session(None, json!({ "room": "x", "e2eeKey": "must-never-send" }))
        .await;
    assert!(bad.is_err());

    let session = client
        .login("admin", "TestPassword123!")
        .await
        .expect("login as admin");
    let me = client.me(&session.session_token).await.expect("fetch /api/auth/me");
    assert_eq!(me["user"]["username"], "admin");

    let (_turn_sess, room_ks) = client
        .request_turn_session(
            Some(&session.session_token),
            json!({ "room": "rust-live-room", "name": "RustAdmin", "role": "host" }),
        )
        .await
        .expect("request /api/turn/session");
    assert_eq!(room_ks, expected);

    let ws_url = session
        .events_ws_url
        .clone()
        .unwrap_or_else(|| format!("{}/events", base_url.replace("http://", "ws://")));
    let mut rx = client
        .connect_events_ws(&ws_url, &session.session_token)
        .await
        .expect("connect /events via Authorization: Bearer");
    let first = tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv())
        .await
        .expect("timeout waiting for presence:snapshot")
        .expect("channel closed");
    assert_eq!(first["t"], "presence:snapshot");
    client.logout(&session.session_token).await.expect("logout");
}
