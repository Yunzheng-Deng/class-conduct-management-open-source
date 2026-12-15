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
 last_login_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 office_name TEXT NOT NULL DEFAULT '' CHECK(office_name='' OR (role='cadre' AND office_name IN ('学习委员','劳动委员','生活委员','宣传委员','副班长','纪律委员','体育委员','心理委员')))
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
 original_text TEXT NOT NULL DEFAULT '' CHECK(length(original_text)<=3000),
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
CREATE INDEX IF NOT EXISTS audit_entity_action ON audit_logs(entity_type,entity_id,action);
CREATE TABLE sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), token_hash TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT
);
CREATE INDEX session_expiry ON sessions(expires_at);


CREATE TABLE attendance_records (
 id TEXT PRIMARY KEY, submission_id TEXT NOT NULL,
 semester_student_id TEXT NOT NULL REFERENCES semester_students(id),
 kind TEXT NOT NULL CHECK(kind IN ('leave','absent','late')),
 occurred_on TEXT NOT NULL,
 periods TEXT NOT NULL CHECK(json_valid(periods) AND json_type(periods)='array' AND json_array_length(periods) BETWEEN 1 AND 30),
 reason_text TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL CHECK(status IN ('valid','void')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL, voided_at TEXT,
 operation_reason TEXT NOT NULL CHECK(length(trim(operation_reason))>0),
 duplicate_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(duplicate_confirmed IN (0,1)),
 deduction_tenths INTEGER NOT NULL DEFAULT 0 CHECK(deduction_tenths BETWEEN 0 AND 100000),
 original_text TEXT NOT NULL DEFAULT '' CHECK(length(original_text)<=3000),
 CHECK((kind='leave' AND length(trim(reason_text)) BETWEEN 1 AND 300) OR (kind!='leave' AND reason_text='')),
 UNIQUE(submission_id,semester_student_id)
);
CREATE INDEX attendance_member_date ON attendance_records(semester_student_id,occurred_on,status);
CREATE INDEX attendance_date ON attendance_records(occurred_on);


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

CREATE TABLE IF NOT EXISTS cadre_management_logs (
 id TEXT PRIMARY KEY,
 advisor_id TEXT NOT NULL,
 advisor_name TEXT NOT NULL,
 class_number TEXT NOT NULL CHECK(class_number IN ('10002','10001')),
 target_id TEXT NOT NULL REFERENCES users(id),
 student_id TEXT NOT NULL REFERENCES students(id),
 request_hash TEXT NOT NULL,
 before_data TEXT NOT NULL CHECK(json_valid(before_data) AND json_type(before_data)='array'),
 after_data TEXT NOT NULL CHECK(json_valid(after_data) AND json_type(after_data)='array'),
 operation_reason TEXT NOT NULL,
 operated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS advisor_record_operators (
 entity_type TEXT NOT NULL CHECK(entity_type IN ('record','attendance')),
 entity_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>0),
 advisor_id TEXT NOT NULL,
 advisor_name TEXT NOT NULL,
 class_number TEXT NOT NULL CHECK(class_number IN ('10002','10001')),
 operated_at TEXT NOT NULL,
 PRIMARY KEY(entity_type,entity_id,version)
);
CREATE VIEW IF NOT EXISTS effective_audit_logs AS
 SELECT a.id,a.entity_type,a.entity_id,a.semester_id,a.student_id,a.action,a.before_data,a.after_data,
 COALESCE(o.advisor_id,CASE WHEN a.entity_type='agent_batch' AND json_valid(a.after_data) THEN json_extract(a.after_data,'$.operator.id') END,a.operator_id) AS operator_id,
 COALESCE(o.advisor_name,CASE WHEN a.entity_type='agent_batch' AND json_valid(a.after_data) THEN json_extract(a.after_data,'$.operator.name') END,a.operator_name_snapshot) AS operator_name_snapshot,
 a.operation_reason,a.operated_at,a.request_id
 FROM audit_logs a LEFT JOIN advisor_record_operators o
 ON o.entity_type=a.entity_type AND o.entity_id=a.entity_id
 AND o.version=json_extract(a.after_data,'$.version');

-- Source aggregates are separate from dated attendance events.
CREATE TABLE IF NOT EXISTS attendance_count_imports (
 id TEXT PRIMARY KEY,
 semester_student_id TEXT NOT NULL REFERENCES semester_students(id),
 kind TEXT NOT NULL CHECK(kind IN ('leave','absent','late')),
 count INTEGER NOT NULL CHECK(typeof(count)='integer' AND count>0 AND count<=100000),
 source_hash TEXT NOT NULL,
 source_name TEXT NOT NULL,
 imported_by_name TEXT NOT NULL,
 imported_at TEXT NOT NULL,
 UNIQUE(source_hash,semester_student_id,kind)
);
CREATE VIEW IF NOT EXISTS attendance_count_items AS
 SELECT semester_student_id,kind,1 AS count,occurred_on,status FROM attendance_records WHERE status='valid'
 UNION ALL SELECT semester_student_id,kind,count,NULL AS occurred_on,'valid' AS status FROM attendance_count_imports;

-- TRIGGERS

CREATE TRIGGER IF NOT EXISTS attendance_count_import_no_update BEFORE UPDATE ON attendance_count_imports
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS attendance_count_import_no_delete BEFORE DELETE ON attendance_count_imports
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;


CREATE TRIGGER IF NOT EXISTS advisor_record_operator_no_update BEFORE UPDATE ON advisor_record_operators
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS advisor_record_operator_no_delete BEFORE DELETE ON advisor_record_operators
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS cadre_management_precondition
BEFORE INSERT ON cadre_management_logs
WHEN EXISTS (
 SELECT 1 FROM json_each(NEW.before_data) old
 LEFT JOIN users u ON u.id=json_extract(old.value,'$.id')
 WHERE u.id IS NULL OR u.role!=json_extract(old.value,'$.role')
 OR u.office_name!=json_extract(old.value,'$.office_name')
 OR u.status!=json_extract(old.value,'$.status')
 OR u.updated_at!=json_extract(old.value,'$.updated_at')
)
BEGIN SELECT RAISE(ABORT,'STALE_CADRE'); END;
CREATE TRIGGER IF NOT EXISTS cadre_management_no_update
BEFORE UPDATE ON cadre_management_logs
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS cadre_management_no_delete
BEFORE DELETE ON cadre_management_logs
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;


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
 WHERE m.semester_id=OLD.id AND (r.occurred_on GLOB '????-??-??' AND (r.occurred_on<NEW.start_date OR r.occurred_on>NEW.end_date)))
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
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND (NEW.occurred_on BETWEEN s.start_date AND s.end_date OR (length(NEW.occurred_on) BETWEEN 3 AND 30 AND NEW.occurred_on GLOB '*期间') OR NEW.occurred_on GLOB '[1-9]月' OR NEW.occurred_on GLOB '1[0-2]月')) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM reason_versions r WHERE r.id=NEW.reason_version_id AND r.reason_code=NEW.reason_code AND r.score_tenths=NEW.score_tenths AND r.enabled=1 AND r.version=(SELECT MAX(version) FROM reason_versions WHERE reason_code=r.reason_code)) THEN RAISE(ABORT,'STANDARD_CHANGED') END;
 SELECT CASE WHEN NEW.duplicate_confirmed=0 AND NOT (substr(NEW.submission_id,1,11)='attendance:' AND EXISTS(SELECT 1 FROM attendance_records a WHERE 'attendance:'||a.id=NEW.submission_id AND a.semester_student_id=NEW.semester_student_id AND a.status='valid' AND a.kind IN ('late','absent') AND a.deduction_tenths>0 AND NEW.score_tenths=-a.deduction_tenths AND NEW.occurred_on=a.occurred_on)) AND EXISTS(SELECT 1 FROM score_records WHERE semester_student_id=NEW.semester_student_id AND occurred_on=NEW.occurred_on AND reason_version_id IN (SELECT id FROM reason_versions WHERE name=(SELECT name FROM reason_versions WHERE id=NEW.reason_version_id)) AND status='valid') THEN RAISE(ABORT,'DUPLICATE') END;
 SELECT CASE WHEN NEW.created_by!=NEW.updated_by OR NEW.status!='valid' OR NEW.version!=1 THEN RAISE(ABORT,'INVALID_RECORD') END;
END;
CREATE TRIGGER records_update_guard BEFORE UPDATE ON score_records BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN OLD.semester_student_id!=NEW.semester_student_id OR OLD.created_by!=NEW.created_by OR OLD.created_at!=NEW.created_at OR OLD.submission_id!=NEW.submission_id OR OLD.id!=NEW.id THEN RAISE(ABORT,'IDENTITY_FIXED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND (NEW.occurred_on BETWEEN s.start_date AND s.end_date OR (length(NEW.occurred_on) BETWEEN 3 AND 30 AND NEW.occurred_on GLOB '*期间') OR NEW.occurred_on GLOB '[1-9]月' OR NEW.occurred_on GLOB '1[0-2]月')) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN OLD.status='void' AND NOT (substr(NEW.submission_id,1,11)='attendance:' AND EXISTS(SELECT 1 FROM attendance_records a WHERE 'attendance:'||a.id=NEW.submission_id AND a.semester_student_id=NEW.semester_student_id AND a.status='valid' AND a.kind IN ('late','absent') AND a.deduction_tenths>0 AND NEW.score_tenths=-a.deduction_tenths AND NEW.occurred_on=a.occurred_on)) AND (NEW.status!='valid' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre'))) THEN RAISE(ABORT,'ADMIN_RESTORE_ONLY') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM reason_versions WHERE id=NEW.reason_version_id AND reason_code=NEW.reason_code AND score_tenths=NEW.score_tenths) THEN RAISE(ABORT,'INVALID_STANDARD') END;
 SELECT CASE WHEN NEW.reason_version_id!=OLD.reason_version_id AND NOT EXISTS(SELECT 1 FROM reason_versions r WHERE r.id=NEW.reason_version_id AND r.enabled=1 AND r.version=(SELECT MAX(version) FROM reason_versions WHERE reason_code=r.reason_code)) THEN RAISE(ABORT,'STANDARD_CHANGED') END;
 SELECT CASE WHEN NEW.status='valid' AND NEW.duplicate_confirmed=0 AND NOT (substr(NEW.submission_id,1,11)='attendance:' AND EXISTS(SELECT 1 FROM attendance_records a WHERE 'attendance:'||a.id=NEW.submission_id AND a.semester_student_id=NEW.semester_student_id AND a.status='valid' AND a.kind IN ('late','absent') AND a.deduction_tenths>0 AND NEW.score_tenths=-a.deduction_tenths AND NEW.occurred_on=a.occurred_on)) AND EXISTS(SELECT 1 FROM score_records WHERE id!=OLD.id AND semester_student_id=NEW.semester_student_id AND occurred_on=NEW.occurred_on AND reason_version_id IN (SELECT id FROM reason_versions WHERE name=(SELECT name FROM reason_versions WHERE id=NEW.reason_version_id)) AND status='valid') THEN RAISE(ABORT,'DUPLICATE') END;
 SELECT CASE WHEN NEW.version!=OLD.version+1 THEN RAISE(ABORT,'STALE_RECORD') END;
 SELECT CASE WHEN length(trim(NEW.operation_reason))=0 THEN RAISE(ABORT,'INVALID_RECORD') END;
 SELECT CASE WHEN OLD.status='void' AND substr(NEW.submission_id,1,11)!='attendance:' AND (NEW.reason_version_id!=OLD.reason_version_id OR NEW.occurred_on!=OLD.occurred_on OR NEW.source_note!=OLD.source_note) THEN RAISE(ABORT,'RESTORE_CONTENT_FIXED') END;
END;
CREATE TRIGGER records_insert_log AFTER INSERT ON score_records BEGIN
 INSERT INTO audit_logs VALUES (
 lower(hex(randomblob(16))),'record',NEW.id,
 (SELECT semester_id FROM semester_students WHERE id=NEW.semester_student_id),
 (SELECT student_id FROM semester_students WHERE id=NEW.semester_student_id),'create',NULL,
 json_object('id',NEW.id,'member',NEW.semester_student_id,'reason',NEW.reason_code,'reasonVersion',NEW.reason_version_id,'reasonName',(SELECT name FROM reason_versions WHERE id=NEW.reason_version_id),'points',NEW.score_tenths/10.0,'date',NEW.occurred_on,'originalText',NEW.original_text,'source',NEW.source_note,'status',NEW.status,'version',NEW.version,'duplicateConfirmed',NEW.duplicate_confirmed),
 NEW.updated_by,(SELECT s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=NEW.updated_by),NEW.operation_reason,NEW.updated_at,NEW.submission_id);
END;
CREATE TRIGGER records_update_log AFTER UPDATE ON score_records BEGIN
 INSERT INTO audit_logs VALUES (
 lower(hex(randomblob(16))),'record',NEW.id,
 (SELECT semester_id FROM semester_students WHERE id=NEW.semester_student_id),
 (SELECT student_id FROM semester_students WHERE id=NEW.semester_student_id),
 CASE WHEN NEW.status='void' THEN 'void' WHEN OLD.status='void' THEN 'restore' ELSE 'update' END,
 json_object('id',OLD.id,'member',OLD.semester_student_id,'reason',OLD.reason_code,'reasonVersion',OLD.reason_version_id,'reasonName',(SELECT name FROM reason_versions WHERE id=OLD.reason_version_id),'points',OLD.score_tenths/10.0,'date',OLD.occurred_on,'originalText',OLD.original_text,'source',OLD.source_note,'status',OLD.status,'version',OLD.version,'duplicateConfirmed',OLD.duplicate_confirmed),
 json_object('id',NEW.id,'member',NEW.semester_student_id,'reason',NEW.reason_code,'reasonVersion',NEW.reason_version_id,'reasonName',(SELECT name FROM reason_versions WHERE id=NEW.reason_version_id),'points',NEW.score_tenths/10.0,'date',NEW.occurred_on,'originalText',NEW.original_text,'source',NEW.source_note,'status',NEW.status,'version',NEW.version,'duplicateConfirmed',NEW.duplicate_confirmed),
 NEW.updated_by,(SELECT s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=NEW.updated_by),NEW.operation_reason,NEW.updated_at,lower(hex(randomblob(16))));
END;


CREATE TRIGGER attendance_no_delete BEFORE DELETE ON attendance_records
BEGIN SELECT RAISE(ABORT,'USE_VOID'); END;
CREATE TRIGGER attendance_semester_date_guard BEFORE UPDATE OF start_date,end_date ON semesters
WHEN EXISTS(SELECT 1 FROM attendance_records r JOIN semester_students m ON m.id=r.semester_student_id
 WHERE m.semester_id=OLD.id AND (r.occurred_on GLOB '????-??-??' AND (r.occurred_on<NEW.start_date OR r.occurred_on>NEW.end_date)))
BEGIN SELECT RAISE(ABORT,'SEMESTER_OR_DATE'); END;

CREATE TRIGGER attendance_insert_guard BEFORE INSERT ON attendance_records BEGIN
 SELECT CASE WHEN NEW.kind='leave' AND NEW.deduction_tenths!=0 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND (NEW.occurred_on BETWEEN s.start_date AND s.end_date OR (length(NEW.occurred_on) BETWEEN 3 AND 30 AND NEW.occurred_on GLOB '*期间') OR NEW.occurred_on GLOB '[1-9]月' OR NEW.occurred_on GLOB '1[0-2]月')) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN NOT ((json_array_length(NEW.periods)=1 AND json_type(NEW.periods,'$[0]')='text' AND length(json_extract(NEW.periods,'$[0]'))<=300) OR (NOT EXISTS(SELECT 1 FROM json_each(NEW.periods) WHERE type!='integer' OR value<1 OR value>30) AND (SELECT COUNT(DISTINCT value) FROM json_each(NEW.periods))=json_array_length(NEW.periods))) THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND (r.periods=NEW.periods OR (CASE WHEN json_type(r.periods,'$[0]')='integer' THEN '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(r.periods) ORDER BY value))||'节' ELSE COALESCE((WITH RECURSIVE ws(c) AS (SELECT char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)), norm(s) AS (SELECT replace(replace(trim(json_extract(r.periods,'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')), body(inner_text) AS (SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws)) FROM norm WHERE s LIKE '第%节' AND length(s)>=3), parts(item,rest) AS (SELECT trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)), CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、' UNION ALL SELECT trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)), CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END FROM parts WHERE rest!='') SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节' WHERE EXISTS(SELECT 1 FROM parts) AND NOT EXISTS(SELECT 1 FROM parts WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30)), trim(json_extract(r.periods,'$[0]'),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) END)=(CASE WHEN json_type(NEW.periods,'$[0]')='integer' THEN '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(NEW.periods) ORDER BY value))||'节' ELSE COALESCE((WITH RECURSIVE ws(c) AS (SELECT char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)), norm(s) AS (SELECT replace(replace(trim(json_extract(NEW.periods,'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')), body(inner_text) AS (SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws)) FROM norm WHERE s LIKE '第%节' AND length(s)>=3), parts(item,rest) AS (SELECT trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)), CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、' UNION ALL SELECT trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)), CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END FROM parts WHERE rest!='') SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节' WHERE EXISTS(SELECT 1 FROM parts) AND NOT EXISTS(SELECT 1 FROM parts WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30)), trim(json_extract(NEW.periods,'$[0]'),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) END))) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
 SELECT CASE WHEN NEW.created_by!=NEW.updated_by OR NEW.status!='valid' OR NEW.version!=1 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
END;
CREATE TRIGGER attendance_update_guard BEFORE UPDATE ON attendance_records BEGIN
 SELECT CASE WHEN NEW.kind='leave' AND NEW.deduction_tenths!=0 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN OLD.semester_student_id!=NEW.semester_student_id OR OLD.created_by!=NEW.created_by OR OLD.created_at!=NEW.created_at OR OLD.submission_id!=NEW.submission_id OR OLD.id!=NEW.id THEN RAISE(ABORT,'IDENTITY_FIXED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND (NEW.occurred_on BETWEEN s.start_date AND s.end_date OR (length(NEW.occurred_on) BETWEEN 3 AND 30 AND NEW.occurred_on GLOB '*期间') OR NEW.occurred_on GLOB '[1-9]月' OR NEW.occurred_on GLOB '1[0-2]月')) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN OLD.status='void' AND (NEW.status!='valid' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre'))) THEN RAISE(ABORT,'ADMIN_RESTORE_ONLY') END;
 SELECT CASE WHEN OLD.status='void' AND (NEW.kind!=OLD.kind OR NEW.occurred_on!=OLD.occurred_on OR NEW.periods!=OLD.periods OR NEW.reason_text!=OLD.reason_text) THEN RAISE(ABORT,'RESTORE_CONTENT_FIXED') END;
 SELECT CASE WHEN NEW.version!=OLD.version+1 THEN RAISE(ABORT,'STALE_ATTENDANCE') END;
 SELECT CASE WHEN NOT ((json_array_length(NEW.periods)=1 AND json_type(NEW.periods,'$[0]')='text' AND length(json_extract(NEW.periods,'$[0]'))<=300) OR (NOT EXISTS(SELECT 1 FROM json_each(NEW.periods) WHERE type!='integer' OR value<1 OR value>30) AND (SELECT COUNT(DISTINCT value) FROM json_each(NEW.periods))=json_array_length(NEW.periods))) THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NEW.status='valid' AND NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.id!=OLD.id AND r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND (r.periods=NEW.periods OR (CASE WHEN json_type(r.periods,'$[0]')='integer' THEN '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(r.periods) ORDER BY value))||'节' ELSE COALESCE((WITH RECURSIVE ws(c) AS (SELECT char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)), norm(s) AS (SELECT replace(replace(trim(json_extract(r.periods,'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')), body(inner_text) AS (SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws)) FROM norm WHERE s LIKE '第%节' AND length(s)>=3), parts(item,rest) AS (SELECT trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)), CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、' UNION ALL SELECT trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)), CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END FROM parts WHERE rest!='') SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节' WHERE EXISTS(SELECT 1 FROM parts) AND NOT EXISTS(SELECT 1 FROM parts WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30)), trim(json_extract(r.periods,'$[0]'),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) END)=(CASE WHEN json_type(NEW.periods,'$[0]')='integer' THEN '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(NEW.periods) ORDER BY value))||'节' ELSE COALESCE((WITH RECURSIVE ws(c) AS (SELECT char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)), norm(s) AS (SELECT replace(replace(trim(json_extract(NEW.periods,'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')), body(inner_text) AS (SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws)) FROM norm WHERE s LIKE '第%节' AND length(s)>=3), parts(item,rest) AS (SELECT trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)), CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、' UNION ALL SELECT trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)), CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END FROM parts WHERE rest!='') SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节' WHERE EXISTS(SELECT 1 FROM parts) AND NOT EXISTS(SELECT 1 FROM parts WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30)), trim(json_extract(NEW.periods,'$[0]'),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) END))) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
END;
CREATE TRIGGER attendance_insert_log AFTER INSERT ON attendance_records BEGIN
 INSERT INTO audit_logs VALUES (
 lower(hex(randomblob(16))),'attendance',NEW.id,
 (SELECT semester_id FROM semester_students WHERE id=NEW.semester_student_id),
 (SELECT student_id FROM semester_students WHERE id=NEW.semester_student_id),'create',NULL,
 json_object('id',NEW.id,'kind',NEW.kind,'date',NEW.occurred_on,'originalText',NEW.original_text,'periods',json(NEW.periods),'deductionPoints',NEW.deduction_tenths/10.0,'reason',NEW.reason_text,'status',NEW.status,'version',NEW.version,'duplicateConfirmed',NEW.duplicate_confirmed),
 NEW.updated_by,(SELECT s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=NEW.updated_by),NEW.operation_reason,NEW.updated_at,NEW.submission_id);
END;
CREATE TRIGGER attendance_update_log AFTER UPDATE ON attendance_records BEGIN
 INSERT INTO audit_logs VALUES (
 lower(hex(randomblob(16))),'attendance',NEW.id,
 (SELECT semester_id FROM semester_students WHERE id=NEW.semester_student_id),
 (SELECT student_id FROM semester_students WHERE id=NEW.semester_student_id),
 CASE WHEN NEW.status='void' THEN 'void' WHEN OLD.status='void' THEN 'restore' ELSE 'update' END,
 json_object('id',OLD.id,'kind',OLD.kind,'date',OLD.occurred_on,'originalText',OLD.original_text,'periods',json(OLD.periods),'deductionPoints',OLD.deduction_tenths/10.0,'reason',OLD.reason_text,'status',OLD.status,'version',OLD.version,'duplicateConfirmed',OLD.duplicate_confirmed),
 json_object('id',NEW.id,'kind',NEW.kind,'date',NEW.occurred_on,'originalText',NEW.original_text,'periods',json(NEW.periods),'deductionPoints',NEW.deduction_tenths/10.0,'reason',NEW.reason_text,'status',NEW.status,'version',NEW.version,'duplicateConfirmed',NEW.duplicate_confirmed),
 NEW.updated_by,(SELECT s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=NEW.updated_by),NEW.operation_reason,NEW.updated_at,lower(hex(randomblob(16))));
END;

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
CREATE TABLE IF NOT EXISTS advisor_class_grants (
 class_number TEXT NOT NULL CHECK(class_number IN ('10001','10002')),
 advisor_id TEXT NOT NULL,
 grant_version TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(class_number,advisor_id)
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
