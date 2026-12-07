-- Personal API credentials and expiring previews are local to each class database.
CREATE TABLE IF NOT EXISTS agent_tokens (
 id TEXT PRIMARY KEY,
 class_number TEXT NOT NULL CHECK(class_number IN ('10001','10002')),
 account_type TEXT NOT NULL CHECK(account_type IN ('class','advisor')),
 account_id TEXT NOT NULL,
 token_hash TEXT NOT NULL UNIQUE,
 password_fingerprint TEXT NOT NULL,
 label TEXT NOT NULL,
 scope TEXT NOT NULL CHECK(scope IN ('read','write')),
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_token_owner ON agent_tokens(class_number,account_type,account_id);

CREATE TABLE IF NOT EXISTS agent_previews (
 id TEXT PRIMARY KEY,
 token_id TEXT NOT NULL REFERENCES agent_tokens(id) ON DELETE CASCADE,
 expires_at TEXT NOT NULL,
 operations TEXT CHECK(operations IS NULL OR json_valid(operations)),
 fingerprint TEXT
);
CREATE INDEX IF NOT EXISTS agent_preview_token ON agent_previews(token_id);
CREATE INDEX IF NOT EXISTS agent_preview_expiry ON agent_previews(expires_at);
CREATE TABLE IF NOT EXISTS agent_receipts (
 preview_id TEXT PRIMARY KEY REFERENCES agent_previews(id) ON DELETE CASCADE,
 response TEXT NOT NULL CHECK(json_valid(response))
);
