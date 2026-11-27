use crate::{
    auth::{self, Authenticated, User},
    config::Config,
    error::{ApiError, Result},
    game::{BotAction, BotLevel, Card, Game, GameView, Pace, Phase, now_ms},
};
use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, State,
        rejection::JsonRejection,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use std::{collections::HashMap, net::IpAddr, str::FromStr, sync::Arc, time::Duration};
use tokio::sync::{Mutex, watch};
use tower_http::{
    cors::CorsLayer,
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
    trace::TraceLayer,
};

pub struct AppContext {
    pub db: SqlitePool,
    pub config: Config,
    pub game: Mutex<Game>,
    pub changes: watch::Sender<u64>,
    pub auth_attempts: Mutex<HashMap<IpAddr, (i64, u32)>>,
    pub dummy_password_hash: String,
    pub bot_pump: Arc<Mutex<()>>,
}
pub type AppState = Arc<AppContext>;

pub async fn initialize(config: Config) -> Result<AppState> {
    let options = SqliteConnectOptions::from_str(&config.database_url)
        .map_err(ApiError::internal)?
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));
    let db = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;
    sqlx::migrate!("./migrations")
        .run(&db)
        .await
        .map_err(ApiError::internal)?;
    let empty = Game::default();
    sqlx::query("INSERT OR IGNORE INTO game_state(id,revision,state_json) VALUES(1,0,?)")
        .bind(serde_json::to_string(&empty).map_err(ApiError::internal)?)
        .execute(&db)
        .await?;
    let (json,): (String,) = sqlx::query_as("SELECT state_json FROM game_state WHERE id=1")
        .fetch_one(&db)
        .await?;
    let game: Game = serde_json::from_str(&json).map_err(ApiError::internal)?;
    let (changes, _) = watch::channel(game.revision);
    let dummy_password_hash = auth::hash_password(auth::random_token()).await?;
    let state = Arc::new(AppContext {
        db,
        config,
        game: Mutex::new(game),
        changes,
        auth_attempts: Mutex::new(HashMap::new()),
        dummy_password_hash,
        bot_pump: Arc::new(Mutex::new(())),
    });
    auth::bootstrap_admin(&state).await?;
    Ok(state)
}

pub fn router(state: AppState) -> Result<Router> {
    let origins: Vec<HeaderValue> = state
        .config
        .allowed_origins
        .iter()
        .map(|v| HeaderValue::from_str(v).map_err(ApiError::internal))
        .collect::<Result<_>>()?;
    let cors = CorsLayer::new()
        .allow_origin(origins)
        .allow_credentials(true)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([
            header::CONTENT_TYPE,
            header::HeaderName::from_static("x-csrf-token"),
        ]);
    let api = Router::new()
        .route("/health", get(health))
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/me", get(auth::me))
        .route("/auth/logout", post(auth::logout))
        .route("/users", get(auth::users))
        .route("/game", get(game_view))
        .route("/game/players", post(configure_players))
        .route("/game/bots", post(configure_bots))
        .route("/game/pace", post(configure_pace))
        .route("/game/tv", get(tv_status).post(unlock_tv))
        .route("/game/start", post(start))
        .route("/game/bid", post(bid))
        .route("/game/play", post(play))
        .route("/game/next-round", post(next_round))
        .route("/game/reset", post(reset))
        .route("/game/ws", get(websocket))
        .fallback(not_found)
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ));
    let mut app = Router::new().nest("/api", api);
    if let Some(dir) = &state.config.frontend_dir {
        app = app.fallback_service(
            ServeDir::new(dir).not_found_service(ServeFile::new(dir.join("index.html"))),
        );
    } else {
        app = app.fallback(not_found);
    }
    Ok(app
        .layer(cors)
        .layer(SetResponseHeaderLayer::overriding(
            header::HeaderName::from_static("x-content-type-options"),
            HeaderValue::from_static("nosniff"),
        ))
        .layer(TraceLayer::new_for_http())
        .with_state(state))
}

async fn health(State(state): State<AppState>) -> Result<Json<serde_json::Value>> {
    sqlx::query("SELECT 1").execute(&state.db).await?;
    Ok(Json(
        serde_json::json!({"status":"ok","service":"forreca-backend"}),
    ))
}
async fn not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "not_found", "Rota não encontrada.")
}
async fn game_view(State(state): State<AppState>, auth: Authenticated) -> Json<GameView> {
    Json(state.game.lock().await.view(&auth.user.id))
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Revision {
    pub expected_revision: Option<u64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlayersRequest {
    pub player_ids: Vec<String>,
    pub max_cards: Option<u8>,
    pub expected_revision: Option<u64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BidRequest {
    pub bid: u8,
    pub expected_revision: Option<u64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlayRequest {
    pub card: Card,
    pub expected_revision: Option<u64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BotsRequest {
    pub bot_count: u8,
    pub expected_revision: Option<u64>,
    #[serde(default)]
    difficulty: BotDifficulty,
    #[serde(default)]
    pub joana: bool,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum BotDifficulty {
    Fixed(BotLevel),
    Random(RandomDifficulty),
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum RandomDifficulty {
    Random,
}

impl Default for BotDifficulty {
    fn default() -> Self {
        Self::Fixed(BotLevel::default())
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TvRequest {
    letters: String,
}

const JOANA_WINDOW_MS: i64 = 30_000;

async fn joana_deadline(state: &AppState, user_id: &str) -> Result<i64> {
    Ok(
        sqlx::query_scalar::<_, i64>("SELECT expires_at_ms FROM joana_unlocks WHERE user_id=?")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?
            .unwrap_or_default(),
    )
}

#[derive(Serialize)]
struct TvStatus {
    joana_unlocked: bool,
    expires_at_ms: i64,
    remaining_ms: i64,
}

impl TvStatus {
    fn from_deadline(expires_at_ms: i64) -> Self {
        let remaining_ms = (expires_at_ms - now_ms()).max(0);
        Self {
            joana_unlocked: remaining_ms > 0,
            expires_at_ms,
            remaining_ms,
        }
    }
}

async fn tv_status(State(state): State<AppState>, auth: Authenticated) -> Result<Json<TvStatus>> {
    Ok(Json(TvStatus::from_deadline(
        joana_deadline(&state, &auth.user.id).await?,
    )))
}

async fn unlock_tv(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<TvRequest>, JsonRejection>,
) -> Result<Json<TvStatus>> {
    authorize_write(&state, &auth, &headers, false)?;
    let input = auth::json_body(input)?;
    if !input.letters.eq_ignore_ascii_case("sci") {
        return Err(ApiError::bad(
            "invalid_letters",
            "A TV continua fora do ar.",
        ));
    }
    let now = now_ms();
    let deadline = sqlx::query_scalar::<_, i64>(
        "INSERT INTO joana_unlocks (user_id, expires_at_ms) VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET expires_at_ms =
             CASE WHEN joana_unlocks.expires_at_ms > ?
                  THEN joana_unlocks.expires_at_ms ELSE excluded.expires_at_ms END
         RETURNING expires_at_ms",
    )
    .bind(&auth.user.id)
    .bind(now + JOANA_WINDOW_MS)
    .bind(now)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(TvStatus::from_deadline(deadline)))
}

fn authorize_write(
    state: &AppState,
    auth: &Authenticated,
    headers: &HeaderMap,
    admin: bool,
) -> Result<()> {
    auth::check_origin(state, headers)?;
    if admin {
        auth.require_admin()?;
    }
    auth.check_csrf(headers)
}

async fn mutate<F>(
    state: &AppState,
    user_id: &str,
    expected: Option<u64>,
    change: F,
) -> Result<Json<GameView>>
where
    F: FnOnce(&mut Game) -> Result<()>,
{
    let mut current = state.game.lock().await;
    if expected.is_some_and(|r| r != current.revision) {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "stale_revision",
            "A partida mudou. Atualize a mesa antes de tentar novamente.",
        ));
    }
    let mut candidate = current.clone();
    change(&mut candidate)?;
    candidate.revision = current.revision + 1;
    let json = serde_json::to_string(&candidate).map_err(ApiError::internal)?;
    // Commit before broadcasting. Failed requests never partially mutate the game.
    let updated =
        sqlx::query("UPDATE game_state SET revision=?,state_json=? WHERE id=1 AND revision=?")
            .bind(candidate.revision as i64)
            .bind(json)
            .bind(current.revision as i64)
            .execute(&state.db)
            .await?;
    if updated.rows_affected() != 1 {
        let (json,): (String,) = sqlx::query_as("SELECT state_json FROM game_state WHERE id=1")
            .fetch_one(&state.db)
            .await?;
        *current = serde_json::from_str(&json).map_err(ApiError::internal)?;
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "stale_revision",
            "A partida foi alterada por outra instância. Atualize a mesa.",
        ));
    }
    *current = candidate;
    state.changes.send_replace(current.revision);
    Ok(Json(current.view(user_id)))
}

async fn configure_players(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<PlayersRequest>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, true)?;
    let input = auth::json_body(input)?;
    if !(2..=7).contains(&input.player_ids.len()) {
        return Err(ApiError::bad(
            "invalid_player_count",
            "Escolha de 2 a 7 jogadores, contando com você.",
        ));
    }
    if !input.player_ids.contains(&auth.user.id) {
        return Err(ApiError::bad(
            "admin_must_play",
            "Inclua você entre os jogadores.",
        ));
    }
    let mut players = Vec::new();
    for id in input.player_ids {
        let user = sqlx::query_as::<_, User>("SELECT id,username,role FROM users WHERE id=?")
            .bind(id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| {
                ApiError::bad("unknown_player", "Um dos jogadores não está cadastrado.")
            })?;
        players.push((user.id, user.username));
    }
    mutate(&state, &auth.user.id, input.expected_revision, move |g| {
        g.configure(players, input.max_cards)
    })
    .await
}

async fn configure_bots(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<BotsRequest>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, true)?;
    let input = auth::json_body(input)?;
    let level = match input.difficulty {
        BotDifficulty::Fixed(BotLevel::Joana) => {
            return Err(ApiError::bad(
                "invalid_difficulty",
                "Escolha um dos cinco níveis ou o modo aleatório.",
            ));
        }
        BotDifficulty::Fixed(level) => Some(level),
        BotDifficulty::Random(RandomDifficulty::Random) => None,
    };
    let deadline = if input.joana {
        joana_deadline(&state, &auth.user.id).await?
    } else {
        0
    };
    mutate(&state, &auth.user.id, input.expected_revision, |g| {
        if input.joana && deadline <= now_ms() {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "bot_locked",
                "Reative a Joana na TV para incluí-la.",
            ));
        }
        g.configure_bots(
            auth.user.id.clone(),
            auth.user.username.clone(),
            input.bot_count,
            level,
            input.joana,
        )
    })
    .await
}

async fn mutate_and_wake<F>(
    state: &AppState,
    user_id: &str,
    expected: Option<u64>,
    change: F,
) -> Result<Json<GameView>>
where
    F: FnOnce(&mut Game) -> Result<()>,
{
    let result = mutate(state, user_id, expected, change).await?;
    wake_bots(state.clone());
    Ok(result)
}

pub fn wake_bots(state: AppState) {
    tokio::spawn(async move {
        let _guard = state.bot_pump.lock().await;
        let mut changes = state.changes.subscribe();
        loop {
            changes.borrow_and_update();
            let (revision, deadline, advance_stage) = {
                let game = state.game.lock().await;
                let advance_stage = game.phase == Phase::RoundComplete;
                let delay = if advance_stage {
                    0
                } else if game.automatic_seat().is_some() {
                    let delay =
                        rand::thread_rng().gen_range(game.pace.bot_min_ms..=game.pace.bot_max_ms);
                    game.pace.scaled(delay)
                } else {
                    break;
                };
                (
                    game.revision,
                    game.ready_at_ms.max(now_ms()) + i64::from(delay),
                    advance_stage,
                )
            };
            tokio::select! {
                _ = changes.changed() => continue,
                _ = tokio::time::sleep(Duration::from_millis((deadline - now_ms()).max(0) as u64)) => {}
            }
            let result = mutate(&state, "", Some(revision), |game| {
                game.require_ready(now_ms())?;
                if advance_stage {
                    game.next_round()?;
                    game.schedule_deal(now_ms());
                } else if let Some((id, action)) = game.automatic_action() {
                    match action {
                        BotAction::Bid(bid) => game.bid(&id, bid)?,
                        BotAction::Play(card) => {
                            game.play(&id, card)?;
                            game.schedule_collection(now_ms());
                        }
                    }
                }
                Ok(())
            })
            .await;
            if let Err(error) = result {
                if matches!(error.code, "stale_revision" | "table_busy") {
                    continue;
                }
                tracing::error!(code = error.code, "bot action failed");
                break;
            }
        }
    });
}

async fn configure_pace(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<Pace>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, true)?;
    let pace = auth::json_body(input)?;
    pace.validate()?;
    mutate_and_wake(&state, &auth.user.id, None, |game| {
        game.pace = pace;
        Ok(())
    })
    .await
}

async fn start(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<Revision>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, true)?;
    let input = auth::json_body(input)?;
    let deadline = joana_deadline(&state, &auth.user.id).await?;
    mutate_and_wake(&state, &auth.user.id, input.expected_revision, |game| {
        game.start(deadline > now_ms())?;
        game.schedule_deal(now_ms());
        Ok(())
    })
    .await
}
async fn bid(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<BidRequest>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, false)?;
    let input = auth::json_body(input)?;
    mutate_and_wake(&state, &auth.user.id, input.expected_revision, |g| {
        g.require_ready(now_ms())?;
        g.bid(&auth.user.id, input.bid)
    })
    .await
}
async fn play(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<PlayRequest>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, false)?;
    let input = auth::json_body(input)?;
    mutate_and_wake(&state, &auth.user.id, input.expected_revision, |g| {
        g.require_ready(now_ms())?;
        g.play(&auth.user.id, input.card)?;
        g.schedule_collection(now_ms());
        Ok(())
    })
    .await
}
async fn next_round(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<Revision>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, true)?;
    let input = auth::json_body(input)?;
    mutate_and_wake(&state, &auth.user.id, input.expected_revision, |game| {
        game.require_ready(now_ms())?;
        game.next_round()?;
        game.schedule_deal(now_ms());
        Ok(())
    })
    .await
}
async fn reset(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    input: std::result::Result<Json<Revision>, JsonRejection>,
) -> Result<Json<GameView>> {
    authorize_write(&state, &auth, &headers, true)?;
    let input = auth::json_body(input)?;
    mutate(&state, &auth.user.id, input.expected_revision, |g| {
        g.reset();
        Ok(())
    })
    .await
}

async fn websocket(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response> {
    auth::check_origin(&state, &headers)?;
    Ok(ws
        .max_message_size(4096)
        .max_frame_size(4096)
        .on_upgrade(move |socket| connection(socket, state, auth))
        .into_response())
}

async fn send_snapshot(socket: &mut WebSocket, state: &AppState, session_hash: &str) -> bool {
    let Ok(Some(auth)) = auth::lookup_session(state, session_hash).await else {
        return false;
    };
    let view = state.game.lock().await.view(&auth.user.id);
    let Ok(json) = serde_json::to_string(&view) else {
        return false;
    };
    socket.send(Message::Text(json.into())).await.is_ok()
}

async fn connection(mut socket: WebSocket, state: AppState, auth: Authenticated) {
    let mut changes = state.changes.subscribe();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(15));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    if !send_snapshot(&mut socket, &state, &auth.session_hash).await {
        return;
    }
    loop {
        tokio::select! {
            changed=changes.changed()=>{
                if changed.is_err() || !send_snapshot(&mut socket,&state,&auth.session_hash).await {break;}
            }
            incoming=socket.recv()=>{
                match incoming {
                    Some(Ok(Message::Close(_)))|Some(Err(_))|None=>break,
                    _=>{}, // Actions use HTTP + CSRF; the socket is read-only.
                }
            }
            _=heartbeat.tick()=>{
                if !matches!(auth::lookup_session(&state,&auth.session_hash).await,Ok(Some(_))) {break;}
                if socket.send(Message::Ping(Vec::new().into())).await.is_err(){break;}
            }
        }
    }
    let _ = socket.send(Message::Close(None)).await;
}
