CREATE TABLE IF NOT EXISTS advisor_accounts (
 id TEXT PRIMARY KEY,
 login_name TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL DEFAULT '导员',
 password_hash TEXT NOT NULL,
 must_change_password INTEGER NOT NULL DEFAULT 0 CHECK(must_change_password IN (0,1)),
 status TEXT NOT NULL DEFAULT 'enabled' CHECK(status IN ('enabled','disabled')),
 failed_attempts INTEGER NOT NULL DEFAULT 0,
 locked_until TEXT,
 last_login_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS advisor_classes (
 advisor_id TEXT NOT NULL REFERENCES advisor_accounts(id),
 class_number TEXT NOT NULL CHECK(class_number IN ('10002','10001')),
 PRIMARY KEY(advisor_id,class_number)
);
CREATE TABLE IF NOT EXISTS advisor_sessions (
 id TEXT PRIMARY KEY,
 advisor_id TEXT NOT NULL REFERENCES advisor_accounts(id),
 token_hash TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS advisor_audit_logs (
 id TEXT PRIMARY KEY,
 advisor_id TEXT NOT NULL REFERENCES advisor_accounts(id),
 action TEXT NOT NULL,
 operated_at TEXT NOT NULL
);
