-- Password reset links. A link is spent by one DELETE ... RETURNING, so two requests
-- that present the same link cannot both win. Only the SHA-256 of the token is kept.
-- `user_id` is the primary key: one live link per account, a new request replaces the old.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	token_hash TEXT NOT NULL UNIQUE,
	expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires ON password_reset_tokens (expires_at);
