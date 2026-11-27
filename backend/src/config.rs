use std::{net::SocketAddr, path::PathBuf};

#[derive(Clone)]
pub struct Config {
    pub bind: SocketAddr,
    pub database_url: String,
    pub admin_username: String,
    pub admin_password: Option<String>,
    pub cookie_secure: bool,
    pub allowed_origins: Vec<String>,
    pub frontend_dir: Option<PathBuf>,
    pub session_seconds: i64,
}

impl Config {
    pub fn from_env() -> std::result::Result<Self, String> {
        let var = |name: &str, fallback: &str| {
            std::env::var(name).unwrap_or_else(|_| fallback.to_owned())
        };
        let bind: SocketAddr = var("FORRECA_BIND", "127.0.0.1:8080")
            .parse()
            .map_err(|_| "FORRECA_BIND must be an IP:port".to_owned())?;
        let cookie_secure = match var("FORRECA_COOKIE_SECURE", "true").as_str() {
            "true" => true,
            "false" => false,
            _ => return Err("FORRECA_COOKIE_SECURE must be true or false".into()),
        };
        Ok(Self {
            bind,
            database_url: var("FORRECA_DATABASE_URL", "sqlite://forreca.db"),
            admin_username: var("FORRECA_ADMIN_USERNAME", "admin"),
            admin_password: std::env::var("FORRECA_ADMIN_PASSWORD").ok().filter(|s| !s.is_empty()),
            cookie_secure,
            allowed_origins: var("FORRECA_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080")
                .split(',').map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned).collect(),
            frontend_dir: std::env::var_os("FORRECA_FRONTEND_DIR").map(PathBuf::from),
            session_seconds: 12 * 60 * 60,
        })
    }
}
