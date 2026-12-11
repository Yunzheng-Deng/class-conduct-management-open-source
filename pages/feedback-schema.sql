CREATE TABLE IF NOT EXISTS feedback (
 id TEXT PRIMARY KEY,
 submission_id TEXT NOT NULL,
 account_type TEXT NOT NULL CHECK(account_type IN ('class','advisor')),
 account_id TEXT NOT NULL,
 author_name TEXT NOT NULL,
 author_number TEXT NOT NULL,
 category TEXT NOT NULL CHECK(category IN ('issue','suggestion','other')),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
 message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 2000),
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','processing','resolved')),
 reply TEXT NOT NULL DEFAULT '' CHECK(length(reply)<=2000),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 replied_by TEXT,
 replied_name TEXT,
 topic TEXT CHECK(topic IN ('attendance','conduct')),
 UNIQUE(account_type,account_id,submission_id)
);
CREATE INDEX IF NOT EXISTS feedback_owner ON feedback(account_type,account_id,created_at DESC);
CREATE INDEX IF NOT EXISTS feedback_status ON feedback(status,created_at DESC);
CREATE TABLE IF NOT EXISTS feedback_events (
 id TEXT PRIMARY KEY,
 feedback_id TEXT NOT NULL REFERENCES feedback(id),
 version INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('open','processing','resolved')),
 reply TEXT NOT NULL,
 operator_id TEXT NOT NULL,
 operator_name TEXT NOT NULL,
 created_at TEXT NOT NULL,
 UNIQUE(feedback_id,version)
);

CREATE TABLE IF NOT EXISTS developer_feedback (
 id TEXT PRIMARY KEY,
 submission_id TEXT NOT NULL,
 account_type TEXT NOT NULL CHECK(account_type IN ('class','advisor')),
 account_id TEXT NOT NULL,
 author_name TEXT NOT NULL,
 author_number TEXT NOT NULL,
 class_number TEXT NOT NULL CHECK(class_number IN ('10001','10002')),
 category TEXT NOT NULL CHECK(category IN ('issue','suggestion')),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
 message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 2000),
 created_at TEXT NOT NULL,
 UNIQUE(account_type,account_id,submission_id)
);
CREATE INDEX IF NOT EXISTS developer_feedback_created ON developer_feedback(created_at DESC,id DESC);
