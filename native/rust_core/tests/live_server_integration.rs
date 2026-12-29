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

#[tokio::test]
async fn phase1_and_phase2_full_api_and_rbac_flow() {
    let Ok(base_url) = std::env::var("SEZAR_PHASE2_URL") else {
        eprintln!("Skipping phase1_and_phase2_full_api_and_rbac_flow (SEZAR_PHASE2_URL not set)");
        return;
    };
    let pairing_code = std::env::var("SEZAR_PHASE2_PAIRING").unwrap_or_default();
    let client = ApiClient::new(&base_url).unwrap();

    // 1. First-run config -> Setup Admin
    let cfg = client.fetch_config().await.expect("fetch config");
    assert!(cfg.needs_admin_setup);
    let admin = client
        .setup_admin(&pairing_code, "alice", "AlicePass123!", "Alice Admin")
        .await
        .expect("setup admin");
    let mut admin_tok = admin.session_token.clone();

    // 2. Self Reset PW returns fresh sessionToken keeping admin signed in
    let reset = client
        .admin_reset_password(&admin_tok, &admin.user.id, "AliceNewPass123!")
        .await
        .expect("self reset pw");
    if let Some(nt) = reset["sessionToken"].as_str() {
        admin_tok = nt.to_string();
    }
    let me = client.me(&admin_tok).await.expect("me after self reset pw");
    assert_eq!(me["user"]["username"], "alice");

    // 3. Create Bob & Carol + rotate pairing code
    let bob_res = client
        .admin_create_user(&admin_tok, json!({ "username": "bob", "password": "BobPassword123!", "displayName": "Bob Ops", "role": "user" }))
        .await
        .expect("create bob");
    let bob_id = bob_res["user"]["id"].as_str().unwrap().to_string();
    let carol_res = client
        .admin_create_user(&admin_tok, json!({ "username": "carol", "password": "CarolPassword123!", "displayName": "Carol QA", "role": "user" }))
        .await
        .expect("create carol");
    let carol_id = carol_res["user"]["id"].as_str().unwrap().to_string();
    let rot = client.admin_rotate_pairing(&admin_tok).await.expect("rotate pairing");
    assert!(rot["pairingCode"].as_str().unwrap().len() >= 6);

    // 4. Avatar upload (minimal valid PNG header) + download + delete
    let png_bytes: Vec<u8> = vec![
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D', b'R',
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89,
    ];
    let up = client.upload_avatar(&admin_tok, png_bytes.clone(), "image/png").await.expect("upload avatar");
    assert!(up["avatarUpdatedAt"].as_u64().unwrap() > 0);
    let (dl, mime) = client.download_avatar(&admin_tok, &admin.user.id).await.expect("download avatar");
    assert_eq!(dl, png_bytes);
    assert!(mime.contains("png"));
    client.delete_avatar(&admin_tok).await.expect("delete avatar");

    // 5. Bob logs in & tests creator-only RBAC (403!)
    let bob = client.login("bob", "BobPassword123!").await.expect("bob login");
    let room_res = client
        .create_room(
            &admin_tok,
            json!({
                "id": "weekly-sync",
                "name": "Weekly Team Sync",
                "kind": "webinar",
                "visibility": "open",
                "engine": "turn",
                "transportMode": "auto",
                "members": [bob_id],
            }),
        )
        .await
        .expect("create webinar room");
    let rid = room_res["room"]["id"].as_str().unwrap().to_string();
    assert_eq!(rid, "weekly-sync");

    let bob_update = client
        .update_room(&bob.session_token, &rid, json!({ "name": "Hijacked" }))
        .await;
    assert!(matches!(bob_update, Err(sezarmeet_core::net::NetError::Server { status: 403, .. })));
    let bob_add = client
        .add_room_member(&bob.session_token, &rid, json!({ "userId": carol_id }))
        .await;
    assert!(matches!(bob_add, Err(sezarmeet_core::net::NetError::Server { status: 403, .. })));

    // Alice (creator) can update and add/remove members
    client.update_room(&admin_tok, &rid, json!({ "name": "Weekly Sync Updated" })).await.expect("creator update");
    client.add_room_member(&admin_tok, &rid, json!({ "userId": carol_id })).await.expect("creator add member");
    client.remove_room_member(&admin_tok, &rid, &carol_id).await.expect("creator remove member");

    // 6. Direct audio call (video: false) + decline + simultaneous group call + cancel
    let ring = client
        .ring_user(&admin_tok, json!({ "calleeId": bob_id, "engine": "turn", "transportMode": "auto", "video": false }))
        .await
        .expect("ring bob audio");
    assert_eq!(ring["call"]["video"], false);
    let call_id = ring["call"]["id"].as_str().unwrap();
    client.decline_call(&bob.session_token, call_id).await.expect("bob declines");

    let gring = client
        .ring_group(&admin_tok, json!({ "calleeIds": [bob_id, carol_id], "groupName": "Core Eng", "engine": "turn", "transportMode": "auto", "video": true }))
        .await
        .expect("ring group");
    let first_gid = gring["calls"][0]["callId"].as_str().unwrap();
    client.cancel_call(&admin_tok, first_gid).await.expect("cancel group ring");

    // 7. Companion E2EE DM round-trip (AES-256-GCM)
    let (a_priv, a_pub) = sezarmeet_core::crypto::generate_identity_keypair();
    let (b_priv, b_pub) = sezarmeet_core::crypto::generate_identity_keypair();
    client.publish_dm_pubkey(&admin_tok, &a_pub).await.expect("alice pubkey");
    client.publish_dm_pubkey(&bob.session_token, &b_pub).await.expect("bob pubkey");
    let enc = sezarmeet_core::crypto::encrypt_direct_message(&a_priv, &b_pub, "سلام Bob!").unwrap();
    client
        .send_dm(
            &admin_tok,
            json!({ "to": bob_id, "ciphertext": enc.ciphertext, "iv": enc.iv, "senderPubJwk": a_pub }),
        )
        .await
        .expect("send encrypted dm");
    let inbox = client.fetch_dm_inbox(&bob.session_token, &admin.user.id, 0).await.expect("bob inbox");
    let msg = &inbox["messages"][0];
    let pt = sezarmeet_core::crypto::decrypt_direct_message(
        &b_priv,
        &a_pub,
        msg["ciphertext"].as_str().unwrap(),
        msg["iv"].as_str().unwrap(),
    )
    .unwrap();
    assert_eq!(pt, "سلام Bob!");
}
