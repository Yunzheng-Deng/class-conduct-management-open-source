PRAGMA foreign_keys=ON;

CREATE TABLE students (
 id TEXT PRIMARY KEY, student_no TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE users (
 id TEXT PRIMARY KEY, student_id TEXT NOT NULL UNIQUE REFERENCES students(id),
 role TEXT NOT NULL CHECK(role IN ('admin','cadre','student')),
 password_hash TEXT NOT NULL, must_change_password INTEGER NOT NULL DEFAULT 1 CHECK(must_change_password IN (0,1)),
 status TEXT NOT NULL DEFAULT 'enabled' CHECK(status IN ('enabled','disabled')),
 failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
 last_login_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX one_admin ON users(role) WHERE role='admin';
CREATE TABLE semesters (
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
 base_score_tenths INTEGER NOT NULL DEFAULT 2900 CHECK(base_score_tenths=2900),
 status TEXT NOT NULL CHECK(status IN ('current','archived')),
 calendar_note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT,
 CHECK(start_date<=end_date)
);
CREATE UNIQUE INDEX one_current_semester ON semesters(status) WHERE status='current';
CREATE TABLE semester_students (
 id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id), student_id TEXT NOT NULL REFERENCES students(id),
 student_no_snapshot TEXT NOT NULL, name_snapshot TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(semester_id,student_id), UNIQUE(semester_id,student_no_snapshot)
);
CREATE TABLE reason_versions (
 id TEXT PRIMARY KEY, reason_code TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 name TEXT NOT NULL, score_tenths INTEGER NOT NULL CHECK(score_tenths!=0 AND score_tenths BETWEEN -100000 AND 100000),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 published_by TEXT NOT NULL REFERENCES users(id), published_at TEXT NOT NULL,
 UNIQUE(reason_code,version)
);
CREATE TABLE score_records (
 id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, semester_student_id TEXT NOT NULL REFERENCES semester_students(id),
 reason_version_id TEXT NOT NULL REFERENCES reason_versions(id), reason_code TEXT NOT NULL,
 score_tenths INTEGER NOT NULL, occurred_on TEXT NOT NULL, source_note TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('valid','void')), version INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL, voided_at TEXT,
 operation_reason TEXT NOT NULL, duplicate_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(duplicate_confirmed IN (0,1)),
 UNIQUE(submission_id,semester_student_id)
);
CREATE INDEX records_duplicate ON score_records(semester_student_id,occurred_on,reason_code,status);
CREATE INDEX records_date ON score_records(occurred_on);
CREATE TABLE audit_logs (
 id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
 semester_id TEXT REFERENCES semesters(id), student_id TEXT REFERENCES students(id),
 action TEXT NOT NULL, before_data TEXT CHECK(before_data IS NULL OR json_valid(before_data)),
 after_data TEXT CHECK(after_data IS NULL OR json_valid(after_data)),
 operator_id TEXT NOT NULL REFERENCES users(id), operator_name_snapshot TEXT NOT NULL,
 operation_reason TEXT NOT NULL, operated_at TEXT NOT NULL, request_id TEXT NOT NULL
);
CREATE INDEX audit_operator_time ON audit_logs(operator_id,operated_at);
CREATE INDEX audit_student_time ON audit_logs(student_id,operated_at);
CREATE TABLE sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), token_hash TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT
);
CREATE INDEX session_expiry ON sessions(expires_at);

-- TRIGGERS
CREATE TRIGGER student_number_fixed BEFORE UPDATE OF student_no ON students
WHEN NEW.student_no!=OLD.student_no BEGIN SELECT RAISE(ABORT,'STUDENT_NUMBER_FIXED'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER records_no_delete BEFORE DELETE ON score_records BEGIN SELECT RAISE(ABORT,'USE_VOID'); END;
CREATE TRIGGER standards_no_update BEFORE UPDATE ON reason_versions BEGIN SELECT RAISE(ABORT,'STANDARD_IMMUTABLE'); END;
CREATE TRIGGER standards_no_delete BEFORE DELETE ON reason_versions BEGIN SELECT RAISE(ABORT,'STANDARD_IMMUTABLE'); END;
CREATE TRIGGER archived_semester_lock BEFORE UPDATE ON semesters WHEN OLD.status='archived'
BEGIN SELECT RAISE(ABORT,'SEMESTER_ARCHIVED'); END;
CREATE TRIGGER semester_date_guard BEFORE UPDATE OF start_date,end_date ON semesters
WHEN EXISTS(SELECT 1 FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id
 WHERE m.semester_id=OLD.id AND (r.occurred_on<NEW.start_date OR r.occurred_on>NEW.end_date))
BEGIN SELECT RAISE(ABORT,'SEMESTER_OR_DATE'); END;
CREATE TRIGGER roster_capacity_guard BEFORE INSERT ON semester_students
WHEN (SELECT COUNT(*) FROM semester_students WHERE semester_id=NEW.semester_id)>=47
BEGIN SELECT RAISE(ABORT,'ROSTER_FULL'); END;
CREATE TRIGGER member_archive_update BEFORE UPDATE ON semester_students
WHEN EXISTS(SELECT 1 FROM semesters WHERE id=OLD.semester_id AND status='archived')
BEGIN SELECT RAISE(ABORT,'SEMESTER_ARCHIVED'); END;
CREATE TRIGGER member_archive_insert BEFORE INSERT ON semester_students
WHEN EXISTS(SELECT 1 FROM semesters WHERE id=NEW.semester_id AND status='archived')
BEGIN SELECT RAISE(ABORT,'SEMESTER_ARCHIVED'); END;

CREATE TRIGGER records_insert_guard BEFORE INSERT ON score_records BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND NEW.occurred_on BETWEEN s.start_date AND s.end_date) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM reason_versions r WHERE r.id=NEW.reason_version_id AND r.reason_code=NEW.reason_code AND r.score_tenths=NEW.score_tenths AND r.enabled=1 AND r.version=(SELECT MAX(version) FROM reason_versions WHERE reason_code=r.reason_code)) THEN RAISE(ABORT,'STANDARD_CHANGED') END;
 SELECT CASE WHEN NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM score_records WHERE semester_student_id=NEW.semester_student_id AND occurred_on=NEW.occurred_on AND reason_code=NEW.reason_code AND status='valid') THEN RAISE(ABORT,'DUPLICATE') END;
 SELECT CASE WHEN length(trim(NEW.source_note))=0 OR NEW.created_by!=NEW.updated_by OR NEW.status!='valid' OR NEW.version!=1 THEN RAISE(ABORT,'INVALID_RECORD') END;
END;
CREATE TRIGGER records_update_guard BEFORE UPDATE ON score_records BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN OLD.semester_student_id!=NEW.semester_student_id OR OLD.created_by!=NEW.created_by OR OLD.created_at!=NEW.created_at OR OLD.submission_id!=NEW.submission_id OR OLD.id!=NEW.id THEN RAISE(ABORT,'IDENTITY_FIXED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND NEW.occurred_on BETWEEN s.start_date AND s.end_date) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN OLD.status='void' AND (NEW.status!='valid' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role='admin')) THEN RAISE(ABORT,'ADMIN_RESTORE_ONLY') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM reason_versions WHERE id=NEW.reason_version_id AND reason_code=NEW.reason_code AND score_tenths=NEW.score_tenths) THEN RAISE(ABORT,'INVALID_STANDARD') END;
 SELECT CASE WHEN NEW.reason_version_id!=OLD.reason_version_id AND NOT EXISTS(SELECT 1 FROM reason_versions r WHERE r.id=NEW.reason_version_id AND r.enabled=1 AND r.version=(SELECT MAX(version) FROM reason_versions WHERE reason_code=r.reason_code)) THEN RAISE(ABORT,'STANDARD_CHANGED') END;
 SELECT CASE WHEN NEW.status='valid' AND NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM score_records WHERE id!=OLD.id AND semester_student_id=NEW.semester_student_id AND occurred_on=NEW.occurred_on AND reason_code=NEW.reason_code AND status='valid') THEN RAISE(ABORT,'DUPLICATE') END;
 SELECT CASE WHEN NEW.version!=OLD.version+1 OR length(trim(NEW.operation_reason))=0 OR length(trim(NEW.source_note))=0 THEN RAISE(ABORT,'INVALID_RECORD') END;
 SELECT CASE WHEN OLD.status='void' AND (NEW.reason_version_id!=OLD.reason_version_id OR NEW.occurred_on!=OLD.occurred_on OR NEW.source_note!=OLD.source_note) THEN RAISE(ABORT,'RESTORE_CONTENT_FIXED') END;
END;
CREATE TRIGGER records_insert_log AFTER INSERT ON score_records BEGIN
 INSERT INTO audit_logs VALUES (
 lower(hex(randomblob(16))),'record',NEW.id,
 (SELECT semester_id FROM semester_students WHERE id=NEW.semester_student_id),
 (SELECT student_id FROM semester_students WHERE id=NEW.semester_student_id),'create',NULL,
 json_object('id',NEW.id,'member',NEW.semester_student_id,'reason',NEW.reason_code,'reasonVersion',NEW.reason_version_id,'points',NEW.score_tenths/10.0,'date',NEW.occurred_on,'source',NEW.source_note,'status',NEW.status,'version',NEW.version,'duplicateConfirmed',NEW.duplicate_confirmed),
 NEW.updated_by,(SELECT s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=NEW.updated_by),NEW.operation_reason,NEW.updated_at,NEW.submission_id);
END;
CREATE TRIGGER records_update_log AFTER UPDATE ON score_records BEGIN
 INSERT INTO audit_logs VALUES (
 lower(hex(randomblob(16))),'record',NEW.id,
 (SELECT semester_id FROM semester_students WHERE id=NEW.semester_student_id),
 (SELECT student_id FROM semester_students WHERE id=NEW.semester_student_id),
 CASE WHEN NEW.status='void' THEN 'void' WHEN OLD.status='void' THEN 'restore' ELSE 'update' END,
 json_object('id',OLD.id,'member',OLD.semester_student_id,'reason',OLD.reason_code,'reasonVersion',OLD.reason_version_id,'points',OLD.score_tenths/10.0,'date',OLD.occurred_on,'source',OLD.source_note,'status',OLD.status,'version',OLD.version,'duplicateConfirmed',OLD.duplicate_confirmed),
 json_object('id',NEW.id,'member',NEW.semester_student_id,'reason',NEW.reason_code,'reasonVersion',NEW.reason_version_id,'points',NEW.score_tenths/10.0,'date',NEW.occurred_on,'source',NEW.source_note,'status',NEW.status,'version',NEW.version,'duplicateConfirmed',NEW.duplicate_confirmed),
 NEW.updated_by,(SELECT s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=NEW.updated_by),NEW.operation_reason,NEW.updated_at,lower(hex(randomblob(16))));
END;
