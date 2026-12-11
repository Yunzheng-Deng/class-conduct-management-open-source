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
