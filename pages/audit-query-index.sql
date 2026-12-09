-- Reduces repeated audit scans in attendance revision checks. Safe to rerun.
CREATE INDEX IF NOT EXISTS audit_entity_action ON audit_logs(entity_type,entity_id,action);
