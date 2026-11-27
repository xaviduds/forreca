use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use forreca_backend::{
    api::{self, AppState},
    config::Config,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tempfile::TempDir;
use tower::ServiceExt;

const PASSWORD: &str = "Test-only-password-729!";
struct Harness {
    app: Router,
    state: AppState,
    config: Config,
    _dir: TempDir,
}
#[derive(Clone)]
struct Session {
    cookie: String,
    csrf: String,
    id: String,
}

async fn harness() -> Harness {
    let dir = tempfile::tempdir().unwrap();
    let config = Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        database_url: format!("sqlite://{}", dir.path().join("test.db").display()),
        admin_username: "admin".into(),
        admin_password: Some(PASSWORD.into()),
        cookie_secure: false,
        allowed_origins: vec!["http://localhost:5173".into()],
        frontend_dir: None,
        session_seconds: 3600,
    };
    let state = api::initialize(config.clone()).await.unwrap();
    state.game.lock().await.pace.speed_percent = 0;
    let app = api::router(state.clone()).unwrap();
    Harness {
        app,
        state,
        config,
        _dir: dir,
    }
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    session: Option<&Session>,
    body: Option<Value>,
    extra: &[(&str, &str)],
) -> (StatusCode, Value, Option<String>) {
    let mut req = Request::builder().method(method).uri(path);
    if let Some(s) = session {
        req = req
            .header(header::COOKIE, &s.cookie)
            .header("x-csrf-token", &s.csrf);
    }
    for (k, v) in extra {
        req = req.header(*k, *v);
    }
    let body = if let Some(value) = body {
        req = req.header(header::CONTENT_TYPE, "application/json");
        Body::from(value.to_string())
    } else {
        Body::empty()
    };
    let response = app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .map(|v| v.to_str().unwrap().to_owned());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| panic!("Non-JSON response: {}", String::from_utf8_lossy(&bytes)))
    };
    (status, json, cookie)
}

async fn account(app: &Router, name: &str, register: bool) -> Session {
    let path = if register {
        "/api/auth/register"
    } else {
        "/api/auth/login"
    };
    let (status, value, cookie) = call(
        app,
        "POST",
        path,
        None,
        Some(json!({"username":name,"password":PASSWORD})),
        &[],
    )
    .await;
    assert_eq!(
        status,
        if register {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        },
        "{value}"
    );
    Session {
        cookie: cookie.unwrap().split(';').next().unwrap().to_owned(),
        csrf: value["csrf_token"].as_str().unwrap().into(),
        id: value["user"]["id"].as_str().unwrap().into(),
    }
}

async fn play_for(app: &Router, player: &Session) -> Value {
    let (_, snapshot, _) = call(app, "GET", "/api/game", Some(player), None, &[]).await;
    let (status, result, _) = call(
        app,
        "POST",
        "/api/game/play",
        Some(player),
        Some(json!({"card":snapshot["legal_cards"][0],"expected_revision":snapshot["revision"]})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    result
}

async fn wait_for_game(app: &Router, viewer: &Session, ready: impl Fn(&Value) -> bool) -> Value {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let (status, game, _) = call(app, "GET", "/api/game", Some(viewer), None, &[]).await;
            assert_eq!(status, StatusCode::OK);
            if ready(&game) {
                return game;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("table did not reach the expected state")
}

#[tokio::test]
async fn authentication_admin_roles_csrf_and_revocation() {
    let h = harness().await;
    assert_eq!(
        call(&h.app, "GET", "/api/game", None, None, &[]).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (status, _, _) = call(
        &h.app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({"username":"alice","password":PASSWORD,"role":"admin"})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let alice = account(&h.app, "alice", true).await;
    let (_, me, _) = call(&h.app, "GET", "/api/auth/me", Some(&alice), None, &[]).await;
    assert_eq!(me["user"]["role"], "player");
    assert_eq!(
        call(&h.app, "GET", "/api/users", Some(&alice), None, &[])
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/players",
            Some(&alice),
            Some(json!({"player_ids":[alice.id]})),
            &[]
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/bots",
            Some(&alice),
            Some(json!({"bot_count":2})),
            &[]
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let admin = account(&h.app, "ADMIN", false).await;
    let mut missing_csrf = admin.clone();
    missing_csrf.csrf.clear();
    let (status, error, _) = call(
        &h.app,
        "POST",
        "/api/game/reset",
        Some(&missing_csrf),
        Some(json!({})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(error["error"]["code"], "csrf_required");
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/reset",
            Some(&admin),
            Some(json!({})),
            &[("origin", "https://evil.example")]
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/auth/login",
            None,
            Some(json!({"username":"admin","password":"Wrong password long enough"})),
            &[]
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE role='admin'")
        .fetch_one(&h.state.db)
        .await
        .unwrap();
    assert!(hash.starts_with("$argon2id$"));
    assert_ne!(hash, PASSWORD);
    let stored: String = sqlx::query_scalar("SELECT token_hash FROM sessions WHERE user_id=?")
        .bind(&admin.id)
        .fetch_one(&h.state.db)
        .await
        .unwrap();
    assert_eq!(stored.len(), 64);
    assert!(!admin.cookie.ends_with(&stored));
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/auth/logout",
            Some(&admin),
            Some(json!({})),
            &[]
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&h.app, "GET", "/api/auth/me", Some(&admin), None, &[])
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn configuration_validates_seats_and_never_accepts_client_scores() {
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let mut ids = vec![admin.id.clone()];
    for i in 0..7 {
        ids.push(account(&h.app, &format!("player{i}"), true).await.id);
    }
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/players",
            Some(&admin),
            Some(json!({"player_ids":ids})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/players",
            Some(&admin),
            Some(json!({"player_ids":[admin.id,admin.id]})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/players",
            Some(&admin),
            Some(json!({"player_ids":[ids[1],ids[2]]})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/players",
            Some(&admin),
            Some(json!({"player_ids":[admin.id,"does-not-exist"]})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (status, game, _) = call(
        &h.app,
        "POST",
        "/api/game/players",
        Some(&admin),
        Some(json!({"player_ids":&ids[..7]})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{game}");
    assert_eq!(game["players"].as_array().unwrap().len(), 7);
    assert_eq!(game["max_cards"], 7);
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/start",
            Some(&admin),
            Some(json!({"score":9999})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/start",
            Some(&admin),
            Some(json!({})),
            &[]
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/players",
            Some(&admin),
            Some(json!({"player_ids":&ids[..2]})),
            &[]
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn full_match_api_persistence_private_hands_and_stale_revision() {
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let alice = account(&h.app, "alice", true).await;
    let (status, _, _) = call(
        &h.app,
        "POST",
        "/api/game/players",
        Some(&admin),
        Some(json!({"player_ids":[admin.id,alice.id]})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, mut game, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert_eq!(game["own_hand"].as_array().unwrap().len(), 1);
    assert!(game["players"][1].get("hand").is_none());
    assert!(game.get("deck").is_none());
    let (status, error, _) = call(
        &h.app,
        "POST",
        "/api/game/bid",
        Some(&alice),
        Some(json!({"bid":0,"expected_revision":0})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "stale_revision");
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/bid",
            Some(&admin),
            Some(json!({"bid":0})),
            &[]
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/bid",
            Some(&alice),
            Some(json!({"bid":2})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    // Concurrent actions with the same revision: exactly one can be committed.
    let request = json!({"bid":0,"expected_revision":game["revision"]});
    let (a, b) = tokio::join!(
        call(
            &h.app,
            "POST",
            "/api/game/bid",
            Some(&alice),
            Some(request.clone()),
            &[]
        ),
        call(
            &h.app,
            "POST",
            "/api/game/bid",
            Some(&alice),
            Some(request),
            &[]
        )
    );
    assert_eq!(
        [a.0, b.0]
            .into_iter()
            .filter(|s| *s == StatusCode::OK)
            .count(),
        1
    );
    assert_eq!(
        [a.0, b.0]
            .into_iter()
            .filter(|s| *s == StatusCode::CONFLICT)
            .count(),
        1
    );
    // Reload a new application state from SQLite without supplying bootstrap credentials.
    let mut config = h.config.clone();
    config.admin_password = None;
    let restarted = api::initialize(config).await.unwrap();
    let app = api::router(restarted).unwrap();
    let (_, restored, _) = call(&app, "GET", "/api/game", Some(&admin), None, &[]).await;
    assert_eq!(restored["own_hand"], game["own_hand"]);
    game = restored;
    let sessions = [admin.clone(), alice];
    loop {
        if game["phase"] == "finished" {
            break;
        }
        if game["phase"] == "bidding" {
            let bidder = sessions
                .iter()
                .find(|s| game["turn_player_id"] == s.id)
                .unwrap();
            let (status, next, _) = call(
                &app,
                "POST",
                "/api/game/bid",
                Some(bidder),
                Some(json!({"bid":0, "expected_revision":game["revision"]})),
                &[],
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{next}");
            game = next;
        } else if game["phase"] == "playing" {
            let player = sessions
                .iter()
                .find(|s| game["turn_player_id"] == s.id)
                .unwrap();
            game = play_for(&app, player).await;
        } else {
            game = wait_for_game(&app, &admin, |g| {
                g["phase"] == "bidding" || g["phase"] == "finished"
            })
            .await;
        }
    }
    let hand_sizes: Vec<_> = game["history"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["cards_per_player"].as_u64().unwrap())
        .collect();
    assert_eq!(hand_sizes, vec![1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1]);
    assert_eq!(game["history"].as_array().unwrap().len(), 13);
    assert!(!game["winners"].as_array().unwrap().is_empty());
    for player in game["players"].as_array().unwrap() {
        let sum: i64 = game["history"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|r| r["results"].as_array().unwrap())
            .filter(|r| r["player_id"] == player["id"])
            .map(|r| r["points"].as_i64().unwrap())
            .sum();
        assert_eq!(player["score"].as_i64().unwrap(), sum);
    }
}

#[tokio::test]
async fn websocket_auth_private_views_updates_and_logout_revocation() {
    use futures_util::StreamExt;
    use tokio_tungstenite::{
        connect_async,
        tungstenite::{Message, client::IntoClientRequest},
    };
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let alice = account(&h.app, "alice", true).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = h.app.clone();
    let task = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let url = format!("ws://{addr}/api/game/ws");
    let mut forbidden = url.clone().into_client_request().unwrap();
    forbidden
        .headers_mut()
        .insert(header::COOKIE, admin.cookie.parse().unwrap());
    forbidden
        .headers_mut()
        .insert(header::ORIGIN, "https://evil.example".parse().unwrap());
    assert!(connect_async(forbidden).await.is_err());
    assert!(connect_async(url.clone()).await.is_err());
    let mut request = url.into_client_request().unwrap();
    request
        .headers_mut()
        .insert(header::COOKIE, alice.cookie.parse().unwrap());
    let (mut socket, _) = connect_async(request).await.unwrap();
    let initial = socket.next().await.unwrap().unwrap();
    assert!(initial.is_text());
    let initial: Value = serde_json::from_str(initial.to_text().unwrap()).unwrap();
    assert_eq!(initial["phase"], "lobby");
    call(
        &h.app,
        "POST",
        "/api/game/players",
        Some(&admin),
        Some(json!({"player_ids":[admin.id,alice.id]})),
        &[],
    )
    .await;
    let (_, started, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    let view = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        loop {
            let message = socket.next().await.unwrap().unwrap();
            if message.is_text() {
                let value: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
                if value["phase"] == "bidding" {
                    break value;
                }
            }
        }
    })
    .await
    .unwrap();
    assert_eq!(view["own_hand"].as_array().unwrap().len(), 1);
    assert_ne!(view["own_hand"], started["own_hand"]);
    assert!(view["players"][0].get("hand").is_none());
    call(
        &h.app,
        "POST",
        "/api/auth/logout",
        Some(&alice),
        Some(json!({})),
        &[],
    )
    .await;
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        while let Some(message) = socket.next().await {
            if matches!(message, Ok(Message::Close(_)) | Err(_)) {
                break;
            }
        }
    })
    .await
    .unwrap();
    let _ = socket.close(None).await;
    task.abort();
}

#[tokio::test]
async fn bot_match_waits_for_human_bids_and_cards() {
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    assert_eq!(
        call(
            &h.app,
            "POST",
            "/api/game/bots",
            Some(&admin),
            Some(json!({"bot_count":7})),
            &[]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (status, configured, _) = call(
        &h.app,
        "POST",
        "/api/game/bots",
        Some(&admin),
        Some(json!({"bot_count":2})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(configured["mode"], "bots");
    assert_eq!(configured["players"].as_array().unwrap().len(), 3);
    call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    for round in 1..=2 {
        let waiting = wait_for_game(&h.app, &admin, |g| {
            g["round"] == round && g["phase"] == "bidding" && g["turn_player_id"] == admin.id
        })
        .await;
        tokio::time::sleep(std::time::Duration::from_millis(70)).await;
        let (_, still_waiting, _) = call(&h.app, "GET", "/api/game", Some(&admin), None, &[]).await;
        assert_eq!(still_waiting["revision"], waiting["revision"]);
        assert!(waiting["players"][0]["bid"].is_null());
        if round == 1 {
            let (status, _, _) = call(
                &h.app,
                "POST",
                "/api/game/bid",
                Some(&admin),
                Some(json!({"bid":0})),
                &[],
            )
            .await;
            assert_eq!(status, StatusCode::OK);
            let turn = wait_for_game(&h.app, &admin, |g| {
                g["phase"] == "playing" && g["turn_player_id"] == admin.id
            })
            .await;
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            let (_, still, _) = call(&h.app, "GET", "/api/game", Some(&admin), None, &[]).await;
            assert_eq!(still["revision"], turn["revision"]);
            assert_eq!(still["own_hand"], turn["own_hand"]);
            play_for(&h.app, &admin).await;
        } else {
            assert_eq!(
                waiting["history"][0]["results"].as_array().unwrap().len(),
                3
            );
        }
    }
}

#[tokio::test]
async fn tv_unlock_is_account_specific_and_joana_uses_one_bot_seat() {
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let player = account(&h.app, "viewer", true).await;
    let request = json!({"bot_count": 6, "difficulty": "gaucho", "joana": true});
    let (status, error, _) = call(
        &h.app,
        "POST",
        "/api/game/bots",
        Some(&admin),
        Some(request.clone()),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(error["error"]["code"], "bot_locked");
    let (status, _, _) = call(
        &h.app,
        "POST",
        "/api/game/tv",
        Some(&admin),
        Some(json!({"letters": "sic"})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, unlocked, _) = call(
        &h.app,
        "POST",
        "/api/game/tv",
        Some(&admin),
        Some(json!({"letters": "SCI"})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(matches!(
        unlocked["remaining_ms"].as_i64(),
        Some(29_000..=30_000)
    ));
    let (_, repeated, _) = call(
        &h.app,
        "POST",
        "/api/game/tv",
        Some(&admin),
        Some(json!({"letters": "sci"})),
        &[],
    )
    .await;
    assert_eq!(repeated["expires_at_ms"], unlocked["expires_at_ms"]);
    let (_, state, _) = call(&h.app, "GET", "/api/game/tv", Some(&player), None, &[]).await;
    assert_eq!(state["joana_unlocked"], false);
    let (status, state, _) = call(
        &h.app,
        "POST",
        "/api/game/bots",
        Some(&admin),
        Some(request),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let players = state["players"].as_array().unwrap();
    assert_eq!(players.len(), 7);
    assert_eq!(
        players.iter().filter(|p| p["bot_level"] == "joana").count(),
        1
    );
    assert_eq!(
        players
            .iter()
            .filter(|p| p["bot_level"] == "gaucho")
            .count(),
        5
    );
    sqlx::query("UPDATE joana_unlocks SET expires_at_ms = 0 WHERE user_id = ?")
        .bind(&admin.id)
        .execute(&h.state.db)
        .await
        .unwrap();
    let (status, expired, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(expired["error"]["code"], "bot_locked");
    let (_, renewed, _) = call(
        &h.app,
        "POST",
        "/api/game/tv",
        Some(&admin),
        Some(json!({"letters": "sci"})),
        &[],
    )
    .await;
    assert_eq!(renewed["joana_unlocked"], true);
    let (_, started, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert!(started["match_seed"].is_u64());
    let (_, reset, _) = call(
        &h.app,
        "POST",
        "/api/game/reset",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert!(reset["match_seed"].is_null());
    assert_eq!(reset["players"][6]["bot_level"], "joana");
    let (_, restarted, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert_ne!(started["match_seed"], restarted["match_seed"]);
}

#[tokio::test]
async fn random_bot_levels_are_assigned_at_start_without_locked_joana() {
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let (status, lobby, _) = call(
        &h.app,
        "POST",
        "/api/game/bots",
        Some(&admin),
        Some(json!({"bot_count": 6, "difficulty": "random"})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        lobby["players"].as_array().unwrap()[1..]
            .iter()
            .all(|p| p["bot_level"].is_null())
    );
    let (status, game, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let players = game["players"].as_array().unwrap();
    assert_eq!(players.len(), 7);
    assert!(players[1..].iter().all(|p| matches!(
        p["bot_level"].as_str(),
        Some("nutella" | "raiz" | "cuiudo" | "bagual" | "gaucho")
    )));
    let (_, lobby, _) = call(
        &h.app,
        "POST",
        "/api/game/reset",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert!(
        lobby["players"].as_array().unwrap()[1..]
            .iter()
            .all(|p| p["bot_level"].is_null())
    );
}

#[tokio::test]
async fn seat_migration_keeps_an_unfinished_trick_in_play_order() {
    use forreca_backend::game::Game;

    let h = harness().await;
    let mut game = Game::default();
    game.configure(
        (1..=4).map(|n| (n.to_string(), format!("P{n}"))).collect(),
        None,
    )
    .unwrap();
    game.start(false).unwrap();
    for id in ["2", "3", "4", "1"] {
        game.bid(id, 0).unwrap();
    }
    game.play("2", game.view("2").legal_cards[0]).unwrap();

    // The old clockwise ring was [1, 4, 3, 2]. Seat 2 led, seat 3 is up.
    let mut old = serde_json::to_value(&game).unwrap();
    old["players"].as_array_mut().unwrap()[1..].reverse();
    old["trick_starter_index"] = json!(3);
    sqlx::query("UPDATE game_state SET state_json=?, revision=0 WHERE id=1")
        .bind(old.to_string())
        .execute(&h.state.db)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!(
        "../migrations/0004_counterclockwise_seats.sql"
    ))
    .execute(&h.state.db)
    .await
    .unwrap();
    let saved: String = sqlx::query_scalar("SELECT state_json FROM game_state WHERE id=1")
        .fetch_one(&h.state.db)
        .await
        .unwrap();
    let mut restored: Game = serde_json::from_str(&saved).unwrap();
    game.revision = 1;
    assert_eq!(
        serde_json::to_value(&restored).unwrap(),
        serde_json::to_value(game).unwrap()
    );
    for id in ["3", "4", "1"] {
        restored.play(id, restored.view(id).legal_cards[0]).unwrap();
    }
    assert_eq!(restored.history.len(), 1);
}

#[tokio::test]
async fn a_saved_manual_stage_resumes_after_restart() {
    use forreca_backend::game::Game;

    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let mut saved = Game::default();
    saved
        .configure(
            vec![
                (admin.id.clone(), "Admin".into()),
                ("friend".into(), "Friend".into()),
            ],
            None,
        )
        .unwrap();
    saved.pace.speed_percent = 0;
    saved.start(false).unwrap();
    for id in ["friend", admin.id.as_str()] {
        saved.bid(id, 0).unwrap();
    }
    for id in ["friend", admin.id.as_str()] {
        saved.play(id, saved.view(id).legal_cards[0]).unwrap();
    }
    let mut legacy = serde_json::to_value(saved).unwrap();
    legacy["pace"]["auto_next_stage"] = json!(false);
    legacy.as_object_mut().unwrap().remove("ready_at_ms");
    sqlx::query("UPDATE game_state SET state_json=? WHERE id=1")
        .bind(legacy.to_string())
        .execute(&h.state.db)
        .await
        .unwrap();

    let restored = api::initialize(h.config.clone()).await.unwrap();
    let app = api::router(restored.clone()).unwrap();
    api::wake_bots(restored);
    let next = wait_for_game(&app, &admin, |g| g["round"] == 2).await;
    assert_eq!(next["phase"], "bidding");
    assert_eq!(next["history"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn admin_pace_gates_actions_and_automatically_passes_the_deal() {
    let h = harness().await;
    let admin = account(&h.app, "admin", false).await;
    let other = account(&h.app, "timed_player", true).await;
    let pace = json!({
        "speed_percent": 300, "collect_pause_ms": 450, "next_trick_pause_ms": 90,
        "next_stage_pause_ms": 210, "bot_min_ms": 600, "bot_max_ms": 900,
    });
    let (status, _, _) = call(
        &h.app,
        "POST",
        "/api/game/pace",
        Some(&other),
        Some(pace.clone()),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let mut invalid = pace.clone();
    invalid["bot_min_ms"] = json!(901);
    let (status, _, _) = call(
        &h.app,
        "POST",
        "/api/game/pace",
        Some(&admin),
        Some(invalid),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, settings, _) = call(
        &h.app,
        "POST",
        "/api/game/pace",
        Some(&admin),
        Some(pace.clone()),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(settings["pace"], pace);
    let (_, _, _) = call(
        &h.app,
        "POST",
        "/api/game/players",
        Some(&admin),
        Some(json!({"player_ids":[admin.id,other.id]})),
        &[],
    )
    .await;
    let (_, started, _) = call(
        &h.app,
        "POST",
        "/api/game/start",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert_eq!(started["turn_player_id"], other.id);
    assert_eq!(started["dealer_index"], 0);
    let (status, result, _) = call(
        &h.app,
        "POST",
        "/api/game/bid",
        Some(&other),
        Some(json!({"bid":0})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(result["error"]["code"], "table_busy");
    let wait =
        started["ready_at_ms"].as_i64().unwrap() - started["server_now_ms"].as_i64().unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(wait.max(0) as u64 + 15)).await;
    for player in [&other, &admin] {
        let (status, _, _) = call(
            &h.app,
            "POST",
            "/api/game/bid",
            Some(player),
            Some(json!({"bid":0})),
            &[],
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
    play_for(&h.app, &other).await;
    let completed = play_for(&h.app, &admin).await;
    assert_eq!(completed["phase"], "round_complete");
    assert_eq!(
        completed["won_tricks"][0]["cards"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let collect_at = completed["last_trick"]["collect_at_ms"].as_i64().unwrap();
    let ready_at = completed["ready_at_ms"].as_i64().unwrap();
    assert!(ready_at > collect_at + completed["last_trick"]["sweep_ms"].as_i64().unwrap());
    let (status, _, _) = call(
        &h.app,
        "POST",
        "/api/game/next-round",
        Some(&admin),
        Some(json!({})),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let next = wait_for_game(&h.app, &admin, |g| g["round"] == 2).await;
    assert_eq!(next["turn_player_id"], admin.id);
    assert_eq!(next["dealer_index"], 1);
    assert_eq!(next["pace"], pace);
}
