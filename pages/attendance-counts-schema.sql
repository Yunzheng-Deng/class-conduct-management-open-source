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
