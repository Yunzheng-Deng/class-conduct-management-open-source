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
 COALESCE(o.advisor_id,a.operator_id) AS operator_id,
 COALESCE(o.advisor_name,a.operator_name_snapshot) AS operator_name_snapshot,
 a.operation_reason,a.operated_at,a.request_id
 FROM audit_logs a LEFT JOIN advisor_record_operators o
 ON o.entity_type=a.entity_type AND o.entity_id=a.entity_id
 AND o.version=json_extract(a.after_data,'$.version');
-- TRIGGERS
CREATE TRIGGER IF NOT EXISTS advisor_record_operator_no_update BEFORE UPDATE ON advisor_record_operators
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS advisor_record_operator_no_delete BEFORE DELETE ON advisor_record_operators
BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
