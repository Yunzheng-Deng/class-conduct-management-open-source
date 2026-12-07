-- Run once on the original class-10001 Workers schema only.
ALTER TABLE users ADD COLUMN office_name TEXT NOT NULL DEFAULT '' CHECK(office_name='' OR (role='cadre' AND office_name IN ('学习委员','劳动委员','生活委员','宣传委员','副班长','纪律委员','体育委员','心理委员')));
ALTER TABLE score_records ADD COLUMN original_text TEXT NOT NULL DEFAULT '' CHECK(length(original_text)<=3000);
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


DROP TRIGGER semester_date_guard;
DROP TRIGGER records_insert_guard;
DROP TRIGGER records_update_guard;
DROP TRIGGER records_insert_log;
DROP TRIGGER records_update_log;
CREATE TRIGGER semester_date_guard BEFORE UPDATE OF start_date,end_date ON semesters
WHEN EXISTS(SELECT 1 FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id
 WHERE m.semester_id=OLD.id AND (r.occurred_on GLOB '????-??-??' AND (r.occurred_on<NEW.start_date OR r.occurred_on>NEW.end_date)))
BEGIN SELECT RAISE(ABORT,'SEMESTER_OR_DATE'); END;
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
 SELECT CASE WHEN OLD.status='void' AND NOT (substr(NEW.submission_id,1,11)='attendance:' AND EXISTS(SELECT 1 FROM attendance_records a WHERE 'attendance:'||a.id=NEW.submission_id AND a.semester_student_id=NEW.semester_student_id AND a.status='valid' AND a.kind IN ('late','absent') AND a.deduction_tenths>0 AND NEW.score_tenths=-a.deduction_tenths AND NEW.occurred_on=a.occurred_on)) AND (NEW.status!='valid' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role='admin')) THEN RAISE(ABORT,'ADMIN_RESTORE_ONLY') END;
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
 SELECT CASE WHEN NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND r.periods=NEW.periods) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
 SELECT CASE WHEN NEW.created_by!=NEW.updated_by OR NEW.status!='valid' OR NEW.version!=1 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
END;
CREATE TRIGGER attendance_update_guard BEFORE UPDATE ON attendance_records BEGIN
 SELECT CASE WHEN NEW.kind='leave' AND NEW.deduction_tenths!=0 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN OLD.semester_student_id!=NEW.semester_student_id OR OLD.created_by!=NEW.created_by OR OLD.created_at!=NEW.created_at OR OLD.submission_id!=NEW.submission_id OR OLD.id!=NEW.id THEN RAISE(ABORT,'IDENTITY_FIXED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND (NEW.occurred_on BETWEEN s.start_date AND s.end_date OR (length(NEW.occurred_on) BETWEEN 3 AND 30 AND NEW.occurred_on GLOB '*期间') OR NEW.occurred_on GLOB '[1-9]月' OR NEW.occurred_on GLOB '1[0-2]月')) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN OLD.status='void' AND (NEW.status!='valid' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role='admin')) THEN RAISE(ABORT,'ADMIN_RESTORE_ONLY') END;
 SELECT CASE WHEN OLD.status='void' AND (NEW.kind!=OLD.kind OR NEW.occurred_on!=OLD.occurred_on OR NEW.periods!=OLD.periods OR NEW.reason_text!=OLD.reason_text) THEN RAISE(ABORT,'RESTORE_CONTENT_FIXED') END;
 SELECT CASE WHEN NEW.version!=OLD.version+1 THEN RAISE(ABORT,'STALE_ATTENDANCE') END;
 SELECT CASE WHEN NOT ((json_array_length(NEW.periods)=1 AND json_type(NEW.periods,'$[0]')='text' AND length(json_extract(NEW.periods,'$[0]'))<=300) OR (NOT EXISTS(SELECT 1 FROM json_each(NEW.periods) WHERE type!='integer' OR value<1 OR value>30) AND (SELECT COUNT(DISTINCT value) FROM json_each(NEW.periods))=json_array_length(NEW.periods))) THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NEW.status='valid' AND NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.id!=OLD.id AND r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND r.periods=NEW.periods) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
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
