CREATE TABLE joana_unlocks (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
);
