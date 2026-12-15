-- Personal API credentials, versioned local advisor grants, and expiring previews are local to each class database.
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

-- Backfill revocation for legacy tokens belonging to disabled/demoted or historically disabled/demoted class accounts.
UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
WHERE account_type='class' AND revoked_at IS NULL AND (
 NOT EXISTS(SELECT 1 FROM users u WHERE u.id=agent_tokens.account_id AND u.status='enabled' AND u.must_change_password=0)
 OR (scope='write' AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=agent_tokens.account_id AND u.role IN ('admin','cadre')))
 OR EXISTS(
  SELECT 1 FROM audit_logs l
  WHERE l.entity_type='user' AND l.entity_id=agent_tokens.account_id
   AND l.operated_at>=agent_tokens.created_at
   AND (
    l.action IN ('status','reset','password_change')
    OR (agent_tokens.scope='write' AND l.action='role' AND (
     json_extract(l.after_data,'$.role')='student' OR json_extract(l.before_data,'$.role')='student'
    ))
   )
 )
 OR (agent_tokens.scope='write' AND EXISTS(
  SELECT 1 FROM cadre_management_logs c
  WHERE c.operated_at>=agent_tokens.created_at
   AND (
    EXISTS(SELECT 1 FROM json_each(c.after_data) j WHERE json_extract(j.value,'$.id')=agent_tokens.account_id AND json_extract(j.value,'$.role')='student')
    OR EXISTS(SELECT 1 FROM json_each(c.before_data) j WHERE json_extract(j.value,'$.id')=agent_tokens.account_id AND json_extract(j.value,'$.role')='student')
   )
 ))
);

-- Revoke unversioned legacy advisor tokens when the local class database has no active versioned grant yet.
UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
WHERE account_type='advisor' AND revoked_at IS NULL AND NOT EXISTS(
 SELECT 1 FROM advisor_class_grants g
 WHERE g.class_number=agent_tokens.class_number AND g.advisor_id=agent_tokens.account_id AND g.active=1
);

-- Upgrade audit view and attendance dedup triggers idempotently for existing databases.
DROP VIEW IF EXISTS effective_audit_logs;
CREATE VIEW effective_audit_logs AS
 SELECT a.id,a.entity_type,a.entity_id,a.semester_id,a.student_id,a.action,a.before_data,a.after_data,
 COALESCE(o.advisor_id,CASE WHEN a.entity_type='agent_batch' AND json_valid(a.after_data) THEN json_extract(a.after_data,'$.operator.id') END,a.operator_id) AS operator_id,
 COALESCE(o.advisor_name,CASE WHEN a.entity_type='agent_batch' AND json_valid(a.after_data) THEN json_extract(a.after_data,'$.operator.name') END,a.operator_name_snapshot) AS operator_name_snapshot,
 a.operation_reason,a.operated_at,a.request_id
 FROM audit_logs a LEFT JOIN advisor_record_operators o
 ON o.entity_type=a.entity_type AND o.entity_id=a.entity_id
 AND o.version=json_extract(a.after_data,'$.version');

DROP TRIGGER IF EXISTS attendance_insert_guard;
CREATE TRIGGER attendance_insert_guard BEFORE INSERT ON attendance_records BEGIN
 SELECT CASE WHEN NEW.kind='leave' AND NEW.deduction_tenths!=0 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role IN ('admin','cadre') AND status='enabled' AND must_change_password=0) THEN RAISE(ABORT,'FORBIDDEN') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM semester_students m JOIN semesters s ON s.id=m.semester_id WHERE m.id=NEW.semester_student_id AND s.status='current' AND (NEW.occurred_on BETWEEN s.start_date AND s.end_date OR (length(NEW.occurred_on) BETWEEN 3 AND 30 AND NEW.occurred_on GLOB '*期间') OR NEW.occurred_on GLOB '[1-9]月' OR NEW.occurred_on GLOB '1[0-2]月')) THEN RAISE(ABORT,'SEMESTER_OR_DATE') END;
 SELECT CASE WHEN NOT ((json_array_length(NEW.periods)=1 AND json_type(NEW.periods,'$[0]')='text' AND length(json_extract(NEW.periods,'$[0]'))<=300) OR (NOT EXISTS(SELECT 1 FROM json_each(NEW.periods) WHERE type!='integer' OR value<1 OR value>30) AND (SELECT COUNT(DISTINCT value) FROM json_each(NEW.periods))=json_array_length(NEW.periods))) THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
 SELECT CASE WHEN NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND (r.periods=NEW.periods OR (CASE WHEN json_type(r.periods,'$[0]')='integer' THEN '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(r.periods) ORDER BY value))||'节' ELSE COALESCE((WITH RECURSIVE ws(c) AS (SELECT char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)), norm(s) AS (SELECT replace(replace(trim(json_extract(r.periods,'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')), body(inner_text) AS (SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws)) FROM norm WHERE s LIKE '第%节' AND length(s)>=3), parts(item,rest) AS (SELECT trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)), CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、' UNION ALL SELECT trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)), CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END FROM parts WHERE rest!='') SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节' WHERE EXISTS(SELECT 1 FROM parts) AND NOT EXISTS(SELECT 1 FROM parts WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30)), trim(json_extract(r.periods,'$[0]'),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) END)=(CASE WHEN json_type(NEW.periods,'$[0]')='integer' THEN '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(NEW.periods) ORDER BY value))||'节' ELSE COALESCE((WITH RECURSIVE ws(c) AS (SELECT char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)), norm(s) AS (SELECT replace(replace(trim(json_extract(NEW.periods,'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')), body(inner_text) AS (SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws)) FROM norm WHERE s LIKE '第%节' AND length(s)>=3), parts(item,rest) AS (SELECT trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)), CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、' UNION ALL SELECT trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)), CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END FROM parts WHERE rest!='') SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节' WHERE EXISTS(SELECT 1 FROM parts) AND NOT EXISTS(SELECT 1 FROM parts WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30)), trim(json_extract(NEW.periods,'$[0]'),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) END))) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
 SELECT CASE WHEN NEW.created_by!=NEW.updated_by OR NEW.status!='valid' OR NEW.version!=1 THEN RAISE(ABORT,'INVALID_ATTENDANCE') END;
END;

DROP TRIGGER IF EXISTS attendance_update_guard;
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
