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
