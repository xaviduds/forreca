use crate::{
    api::AppState,
    error::{ApiError, Result},
};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Json,
    extract::{ConnectInfo, FromRequestParts, State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use std::{
    net::{IpAddr, SocketAddr},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct User {
    pub id: String,
    pub username: String,
    pub role: String,
}

#[derive(FromRow)]
struct UserWithPassword {
    id: String,
    username: String,
    role: String,
    password_hash: String,
}

#[derive(Clone)]
pub struct Authenticated {
    pub user: User,
    pub session_hash: String,
    pub csrf_token: String,
}

pub struct PeerIp(pub IpAddr);
impl FromRequestParts<AppState> for PeerIp {
    type Rejection = std::convert::Infallible;
    async fn from_request_parts(
        parts: &mut Parts,
        _state: &AppState,
    ) -> std::result::Result<Self, Self::Rejection> {
        Ok(Self(
            parts
                .extensions
                .get::<ConnectInfo<SocketAddr>>()
                .map(|p| p.0.ip())
                .unwrap_or(IpAddr::from([127, 0, 0, 1])),
        ))
    }
}

impl Authenticated {
    pub fn require_admin(&self) -> Result<()> {
        if self.user.role != "admin" {
            return Err(ApiError::forbidden());
        }
        Ok(())
    }
    pub fn check_csrf(&self, headers: &HeaderMap) -> Result<()> {
        if headers.get("x-csrf-token").and_then(|v| v.to_str().ok())
            != Some(self.csrf_token.as_str())
        {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "csrf_required",
                "Atualize a sessão antes de continuar.",
            ));
        }
        Ok(())
    }
}

impl FromRequestParts<AppState> for Authenticated {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
        let token = parts
            .headers
            .get(header::COOKIE)
            .and_then(|h| h.to_str().ok())
            .and_then(|cookies| {
                cookies
                    .split(';')
                    .find_map(|p| p.trim().strip_prefix("forreca_session="))
            })
            .filter(|t| t.len() == 43)
            .ok_or_else(ApiError::unauthorized)?;
        let hash = token_hash(token);
        lookup_session(state, &hash)
            .await?
            .ok_or_else(ApiError::unauthorized)
    }
}

pub async fn lookup_session(state: &AppState, session_hash: &str) -> Result<Option<Authenticated>> {
    #[derive(FromRow)]
    struct Row {
        id: String,
        username: String,
        role: String,
        csrf_token: String,
    }
    let row=sqlx::query_as::<_,Row>("SELECT u.id,u.username,u.role,s.csrf_token FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
        .bind(session_hash).bind(now()).fetch_optional(&state.db).await?;
    Ok(row.map(|r| Authenticated {
        user: User {
            id: r.id,
            username: r.username,
            role: r.role,
        },
        session_hash: session_hash.to_owned(),
        csrf_token: r.csrf_token,
    }))
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}
fn token_hash(token: &str) -> String {
    format!("{:x}", Sha256::digest(token.as_bytes()))
}

pub fn validate_credentials(username: &str, password: &str) -> Result<()> {
    if !(3..=32).contains(&username.len())
        || !username
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        return Err(ApiError::bad(
            "invalid_username",
            "Use de 3 a 32 letras sem acentos, números, _ ou - no usuário.",
        ));
    }
    if !(12..=128).contains(&password.chars().count()) || password.len() > 512 {
        return Err(ApiError::bad(
            "invalid_password",
            "A senha deve ter de 12 a 128 caracteres.",
        ));
    }
    Ok(())
}

pub async fn hash_password(password: String) -> Result<String> {
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut argon2::password_hash::rand_core::OsRng);
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|h| h.to_string())
            .map_err(ApiError::internal)
    })
    .await
    .map_err(ApiError::internal)?
}

pub async fn bootstrap_admin(state: &AppState) -> Result<()> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE role='admin'")
        .fetch_one(&state.db)
        .await?;
    if count > 0 {
        return Ok(());
    }
    let password = state.config.admin_password.as_ref().ok_or_else(|| {
        ApiError::bad(
            "admin_password_required",
            "Set FORRECA_ADMIN_PASSWORD (at least 12 characters) before first launch.",
        )
    })?;
    validate_credentials(&state.config.admin_username, password)?;
    let hash = hash_password(password.clone()).await?;
    sqlx::query(
        "INSERT INTO users(id,username,password_hash,role,created_at) VALUES(?,?,?,'admin',?)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(&state.config.admin_username)
    .bind(hash)
    .bind(now())
    .execute(&state.db)
    .await?;
    tracing::info!(username=%state.config.admin_username,"administrator created");
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    pub username: String,
    pub password: String,
}

#[derive(Serialize)]
pub struct SessionView {
    pub user: User,
    pub csrf_token: String,
}

pub fn json_body<T>(input: std::result::Result<Json<T>, JsonRejection>) -> Result<T> {
    input
        .map(|Json(v)| v)
        .map_err(|_| ApiError::bad("invalid_json", "O corpo JSON da requisição é inválido."))
}

pub fn check_origin(state: &AppState, headers: &HeaderMap) -> Result<()> {
    if let Some(origin) = headers.get(header::ORIGIN) {
        let value = origin.to_str().unwrap_or("");
        if !state.config.allowed_origins.iter().any(|o| o == value) {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "origin_not_allowed",
                "Origem não autorizada.",
            ));
        }
    }
    Ok(())
}

async fn limit_auth(state: &AppState, peer: PeerIp) -> Result<()> {
    let ip = peer.0;
    let timestamp = now();
    let mut attempts = state.auth_attempts.lock().await;
    attempts.retain(|_, (start, _)| timestamp - *start < 60);
    let (start, count) = attempts.entry(ip).or_insert((timestamp, 0));
    if timestamp - *start >= 60 {
        *start = timestamp;
        *count = 0;
    }
    if *count >= 30 {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
            "Muitas tentativas. Aguarde um minuto.",
        ));
    }
    *count += 1;
    Ok(())
}

async fn session_response(state: &AppState, user: User, status: StatusCode) -> Result<Response> {
    let token = random_token();
    let csrf_token = random_token();
    let expires = now() + state.config.session_seconds;
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM sessions WHERE expires_at<=?")
        .bind(now())
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,?)")
        .bind(token_hash(&token))
        .bind(&user.id)
        .bind(&csrf_token)
        .bind(expires)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let secure = if state.config.cookie_secure {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "forreca_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{secure}",
        state.config.session_seconds
    );
    let mut response = (status, Json(SessionView { user, csrf_token })).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie).map_err(ApiError::internal)?,
    );
    Ok(response)
}

pub async fn register(
    State(state): State<AppState>,
    peer: PeerIp,
    headers: HeaderMap,
    input: std::result::Result<Json<Credentials>, JsonRejection>,
) -> Result<Response> {
    check_origin(&state, &headers)?;
    limit_auth(&state, peer).await?;
    let input = json_body(input)?;
    validate_credentials(&input.username, &input.password)?;
    let hash = hash_password(input.password).await?;
    let user = User {
        id: uuid::Uuid::new_v4().to_string(),
        username: input.username,
        role: "player".into(),
    };
    let result = sqlx::query(
        "INSERT INTO users(id,username,password_hash,role,created_at) VALUES(?,?,?,'player',?)",
    )
    .bind(&user.id)
    .bind(&user.username)
    .bind(hash)
    .bind(now())
    .execute(&state.db)
    .await;
    if let Err(error) = result {
        if matches!(&error,sqlx::Error::Database(d) if d.is_unique_violation()) {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "username_taken",
                "Este nome de usuário já está em uso.",
            ));
        }
        return Err(error.into());
    }
    session_response(&state, user, StatusCode::CREATED).await
}

pub async fn login(
    State(state): State<AppState>,
    peer: PeerIp,
    headers: HeaderMap,
    input: std::result::Result<Json<Credentials>, JsonRejection>,
) -> Result<Response> {
    check_origin(&state, &headers)?;
    limit_auth(&state, peer).await?;
    let input = json_body(input)?;
    if input.username.len() > 32 || input.password.len() > 512 {
        return Err(ApiError::unauthorized());
    }
    let row = sqlx::query_as::<_, UserWithPassword>(
        "SELECT id,username,role,password_hash FROM users WHERE username=?",
    )
    .bind(&input.username)
    .fetch_optional(&state.db)
    .await?;
    let hash = row
        .as_ref()
        .map(|u| u.password_hash.clone())
        .unwrap_or_else(|| state.dummy_password_hash.clone());
    let valid = tokio::task::spawn_blocking(move || {
        PasswordHash::new(&hash).ok().is_some_and(|hash| {
            Argon2::default()
                .verify_password(input.password.as_bytes(), &hash)
                .is_ok()
        })
    })
    .await
    .map_err(ApiError::internal)?;
    if !valid || row.is_none() {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "Usuário ou senha incorretos.",
        ));
    }
    let u = row.expect("checked above");
    session_response(
        &state,
        User {
            id: u.id,
            username: u.username,
            role: u.role,
        },
        StatusCode::OK,
    )
    .await
}

pub async fn me(auth: Authenticated) -> Json<SessionView> {
    Json(SessionView {
        user: auth.user,
        csrf_token: auth.csrf_token,
    })
}

pub async fn logout(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
) -> Result<Response> {
    check_origin(&state, &headers)?;
    auth.check_csrf(&headers)?;
    sqlx::query("DELETE FROM sessions WHERE token_hash=?")
        .bind(&auth.session_hash)
        .execute(&state.db)
        .await?;
    let mut response = StatusCode::NO_CONTENT.into_response();
    let secure = if state.config.cookie_secure {
        "; Secure"
    } else {
        ""
    };
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&format!(
            "forreca_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0{secure}"
        ))
        .map_err(ApiError::internal)?,
    );
    // Wake open sockets so this session is revoked immediately.
    let revision = state.game.lock().await.revision;
    state.changes.send_replace(revision);
    Ok(response)
}

pub async fn users(
    State(state): State<AppState>,
    auth: Authenticated,
) -> Result<Json<serde_json::Value>> {
    auth.require_admin()?;
    let users = sqlx::query_as::<_, User>(
        "SELECT id,username,role FROM users ORDER BY username COLLATE NOCASE",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(serde_json::json!({"users":users})))
}
