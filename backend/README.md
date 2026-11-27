# Forreca Rust backend

Axum + Tokio service, SQLite persistence, Argon2id password hashes, opaque cookie sessions, CSRF checks, per-user WebSocket snapshots, and an authoritative game engine. No game result or role supplied by a client is trusted.

## Start

From this directory, run `cargo run`. The supplied local `.env` seeds `admin` with a generated 64-hex-character SHA-256 login key. The file is gitignored and readable only by its owner. On a fresh checkout, copy `.env.example` to `.env` and set a unique password of 12–128 characters. Never put credentials in frontend environment variables. Admin creation happens only when there is no admin in the database; changing the environment later does not rotate a stored password.

The default listener is `127.0.0.1:8080`. For the complete UI, build `../frontend` and set `FORRECA_FRONTEND_DIR=../frontend/dist`, or use `../run.sh`. For frontend development, Vite proxies `/api` to the server.

| Environment | Purpose |
| --- | --- |
| `FORRECA_BIND` | IP:port; default `127.0.0.1:8080` |
| `FORRECA_DATABASE_URL` | SQLite URL; default `sqlite://forreca.db` |
| `FORRECA_ADMIN_USERNAME` | Initial admin username; default `admin` |
| `FORRECA_ADMIN_PASSWORD` | Initial admin password; required on first launch |
| `FORRECA_COOKIE_SECURE` | `true` by default; local `.env` uses `false` for HTTP |
| `FORRECA_ALLOWED_ORIGINS` | Comma-separated exact browser origins for HTTP writes and WebSocket upgrades |
| `FORRECA_FRONTEND_DIR` | Optional built frontend directory |
| `RUST_LOG` | Logging filter |

For production, set secure cookies to true, use HTTPS, restrict allowed origins, keep the database and its WAL files on persistent storage, and run one authoritative server instance. The revision check prevents lost writes from another instance; WebSocket broadcasts and bot scheduling are process-local. There is one shared table in this version.

Users are case-insensitive by username. Usernames are 3–32 ASCII letters, digits, `_` or `-`. Registration always creates a regular player, never an admin. Sessions last 12 hours; logout revokes open sockets as well. Login/registration are limited to 30 attempts per minute per direct peer IP. Behind a reverse proxy the peer is the proxy; forwarded IP headers are deliberately not trusted.

SQLite persists users, hashed session tokens, and the private authoritative match state. Server restarts preserve hands, turns, bids, scores, and sessions, and resume any pending bot turn. A mutation is saved before it is broadcast. Other players’ hands and the undealt deck are absent from all HTTP/WebSocket views, including an admin’s view.

## API

JSON writes use `Content-Type: application/json`. Login and registration return `{ "user": { "id", "username", "role" }, "csrf_token" }` and set the `HttpOnly; SameSite=Strict` session cookie. Keep this cookie and send `X-CSRF-Token` for every subsequent authenticated POST, including logout. Browser clients should use credentials. WebSocket authentication uses the same cookie and validates the origin; the socket is read-only.

| Method | Path | Access / body |
| --- | --- | --- |
| GET | `/api/health` | Public readiness check, including SQLite |
| POST | `/api/auth/register` | `{ "username", "password" }`; creates and signs in a regular player |
| POST | `/api/auth/login` | `{ "username", "password" }` |
| GET | `/api/auth/me` | Current user and CSRF token |
| POST | `/api/auth/logout` | Signed in + CSRF; empty JSON body optional |
| GET | `/api/users` | Admin; returns `{ "users": [...] }` for seat selection |
| GET | `/api/game` | Signed in; personal game snapshot |
| GET | `/api/game/ws` | Signed in; WebSocket sends a snapshot on connection and each mutation |
| POST | `/api/game/players` | Admin; `{ "player_ids": ["...", "..."] }` in seat order; 2–7 accounts including the admin |
| POST | `/api/game/bots` | Admin. `bot_count` 1–6, `difficulty` one of `nutella`, `raiz`, `cuiudo` (default), `bagual`, `gaucho`, or `random`. The optional `joana` flag reserves her seat during an active TV unlock. Random levels are assigned at match start and can include Joana once when the unlock is active. |
| GET / POST | `/api/game/tv` | Signed in. Returns `joana_unlocked`, `expires_at_ms`, and `remaining_ms`. A correct `letters` string opens a 30-second window on the account. The server checks it when the match starts. |
| POST | `/api/game/start` | Admin; `{}`; starts configured lobby |
| POST | `/api/game/bid` | Current player; `{ "bid": 0 }` through the stage’s hand size |
| POST | `/api/game/play` | Manual play by the current human player. `{ "card": { "suit": "diamonds", "rank": 1 } }` |
| POST | `/api/game/next-round` | Compatibility endpoint for admins. The server advances every completed stage automatically after its timed pause. |
| POST | `/api/game/pace` | Admin. Saves `speed_percent`, `collect_pause_ms`, `next_trick_pause_ms`, `next_stage_pause_ms`, `bot_min_ms` and `bot_max_ms`. This delay range applies to bot bids and bot card plays. The speed applies to both animation durations and pauses. Use 0 for instant play. |
| POST | `/api/game/reset` | Admin; `{}`; keeps configured seats and bot flags, clears scores/history, returns to lobby |

Every game POST accepts optional `expected_revision`. A stale revision returns HTTP 409 and changes nothing. Unknown request fields are rejected. Setup is permitted only in the lobby; reset first if replacing players mid-match. `max_cards`, if supplied to player setup for compatibility, must be 7. The API field `round` identifies the cycle (*ciclo*). Each trick (*rodada*) contains one card from every seat. Seats are indexed counterclockwise, with seat 1 at array index 0. The first deal goes from seat 1 to seat 2, and the deal moves one seat to the right for each new cycle.

Errors use `{ "error": { "code": "not_your_turn", "message": "..." } }`. Common statuses are 400 for invalid JSON/rules, 401 for login required, 403 for permissions/CSRF/turn/origin failures, 409 for stale revision or unavailable game phase, and 429 for authentication rate limiting.

### Snapshot

```json
{
  "revision": 0,
  "mode": "multiplayer",
  "phase": "lobby",
  "players": [],
  "round": 0,
  "cards_per_player": 0,
  "max_cards": 7,
  "dealer_index": 0,
  "turn_player_id": null,
  "lead_suit": null,
  "current_trick": [],
  "last_trick": null,
  "own_hand": [],
  "legal_cards": [],
  "history": [],
  "cards_seen": [],
  "card_probabilities": [],
  "winners": []
}
```

`card_probabilities` actually contains all 52 card estimates, including zero estimates in an empty lobby; the example omits them for brevity. `players` contains `id`, `name`, `score`, `bid`, `tricks`, `hand_count`, and `is_bot`. Phases are `lobby`, `bidding`, `playing`, `round_complete`, and `finished`. `last_trick` contains played `cards` and `winner_id`. `history` contains stage number, hand size, and per-player bid/tricks/points/total. `winners` lists every tied highest-scoring player after stage 13.

Suits are `clubs`, `diamonds` (ouro/trump), `hearts`, and `spades`. Ranks are 1–13, with 1=A, 11=J, 12=Q, 13=K. Public `cards_seen` resets at each stage. Each probability entry is `{ "card": {...}, "probability": 0.12, "opponents": [{ "player_id": "...", "probability": 0.02 }] }`. The main estimate is the chance of the card being in any opponent’s remaining hand under a uniform-unknown-deck model; per-opponent chances sum to it. The model uses the observer’s hand, publicly played cards, and remaining hand counts, never hidden card identities. It does not condition on inferred void suits. `legal_cards` is nonempty only during the authenticated player’s own playing turn.

See `../README.md` for the house rules. The `match_seed` snapshot field changes at each start and keeps player appearances consistent across clients throughout a match. The five bot levels range from random legal actions to comparing scores across sampled deals. Joana searches more sampled deals and weighs the score gap and final-stage win chances. Bots use their own hand, public plays and scores, and other players' visible hand counts. They use the same rules as humans and their actions are broadcast individually.

## Tests

```bash
cargo test
cargo fmt --check
```

The engine suite includes a full seven-player, 13-stage simulation. API tests use isolated temporary databases and cover normal accounts, admin controls, CSRF/origin rejection, private hands, concurrent revisions, a complete match, SQLite recovery, live socket updates, logout revocation, and asynchronous bots.
