import {attendanceCountItems} from './attendance-counts.js';
import {verifyConsistencySnapshot} from './consistency.js';
import {recordEditor,recordOperator,recordWriter} from './record-operators.js';
import {createFeedbackRoutes} from './feedback.js';
import {canReadDeveloperFeedback,createDeveloperFeedbackRoutes} from './developer-feedback.js';
import {isAgentClass,createAgentRoutes} from './agent.js';
import {createAdvisorCadres} from './advisor-cadres.js';
import {createAdvisorAccess} from './advisor.js';
import {recordDateOrder} from './record-order.js';
import {createConductNotice} from './conduct-notice.js';
import defaults from '../reasons.json' with { type: 'json' };
import {createAttendanceHandlers} from './attendance.js';
import {createAiRoutes} from './ai.js';
import {createPermissionService} from './permissions.js';
import {OFFICES,roleTitle,canManageCadres} from '../public/roles.js';
import {isDateLabel} from '../public/record-date.js';

const encoder = new TextEncoder();
const MAX_BODY = 180000;
const now = () => new Date().toISOString();
const nextTime = (...prevs) => { const t = now(), floor = prevs.filter(Boolean).sort().at(-1); return floor && t <= floor ? new Date(Date.parse(floor) + 1).toISOString() : t; };
const uuid = () => crypto.randomUUID();
const hours = n => new Date(Date.now() + n * 3600000).toISOString();
export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
});
const clean = (value, label, max = 1000) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `${label}不能为空且不能超过${max}字`);
  return value.trim();
};
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function date(value) { if (!validDate(value)) fail(400, '日期格式无效'); return value; }
function recordDate(value){return isDateLabel(value)?value:date(value);}
function passwordPolicy(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 100 || !/[A-Za-z]/.test(value) || !/\d/.test(value))
    fail(400, '密码需要10至100位，同时包含字母和数字');
  return value;
}
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
const unhex = str => Uint8Array.from(str.match(/../g) || [], n => parseInt(n, 16));
const equal = (a, b) => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
};
export async function digest(text) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))); }
export async function hashPassword(value, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(value), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return `pbkdf2-sha256$100000$${hex(salt)}$${hex(new Uint8Array(bits))}`;
}
async function verifyPassword(value, encoded) {
  const parts = encoded.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256' || parts[1] !== '100000') return false;
  const check = await hashPassword(value, unhex(parts[2]));
  return equal(encoder.encode(check), encoder.encode(encoded));
}
// Class policy: all initial/reset passwords are fixed; each user must replace it before accessing data.
export const initialPassword = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const stmt = (db, sql, args = []) => db.prepare(sql).bind(...args);
const first = (db, sql, args) => stmt(db, sql, args).first();
const all = async (db, sql, args) => (await stmt(db, sql, args).all()).results;
function insertMany(db, table, columns, rows) {
  const result = [], size = Math.floor(90 / columns.length);
  for (let i = 0; i < rows.length; i += size) {
    const part = rows.slice(i, i + size);
    result.push(stmt(db, `INSERT INTO ${table} (${columns.join(',')}) VALUES ${part.map(() => '(' + columns.map(() => '?').join(',') + ')').join(',')}`, part.flat()));
  }
  return result;
}
function freeReason(db,user,name,points){
  name=clean(name,'事由',80);
  if(typeof points!=='number'||!Number.isFinite(points)||points===0||Math.abs(points)>10000||Math.abs(points*2-Math.round(points*2))>1e-8)fail(400,'分值须为0.5的倍数（非零），绝对值不超过10000');
  const reason={id:uuid(),reason_code:'free_'+uuid().replaceAll('-',''),name,score_tenths:Math.round(points*10)};
  return {reason,statement:stmt(db,'INSERT INTO reason_versions VALUES (?,?,?,?,?,?,?,?)',[reason.id,reason.reason_code,1,name,reason.score_tenths,1,user.id,now()])};
}
function optionalExplanation(value, fallback) {
  return value !== undefined && String(value).trim() ? clean(value, '操作原因', 500) : fallback;
}
function sourceNote(value){if(value===undefined)return '';if(typeof value!=='string'||value.length>1000)fail(400,'来源说明不能超过1000字');return value.trim();}
function audit(db, user, entity, id, action, before, after, reason, student = null, semester = null, operatedAt = now()) {
  return stmt(db, 'INSERT INTO audit_logs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [
    uuid(), entity, id, semester, student, action, before === null ? null : JSON.stringify(before),
    after === null ? null : JSON.stringify(after), user.id, user.name, reason, operatedAt, uuid()
  ]);
}
async function current(db, id) {
  const sem = await first(db, id ? 'SELECT * FROM semesters WHERE id=?' : "SELECT * FROM semesters WHERE status='current'", id ? [id] : []);
  if (!sem) fail(404, '未找到学期'); return sem;
}
function writeSemester(sem) { if (sem.status !== 'current') fail(409, '旧学期已归档，只能查看'); }
function staff(user) { if (!['admin', 'cadre'].includes(user.role)) fail(403, '没有操作权限'); }
function admin(user) { if (user.role !== 'admin') fail(403, '仅管理员可以操作'); }
async function body(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) fail(415, '请求需要JSON格式');
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) fail(413, '提交内容过大');
  const reader = request.body?.getReader(); if (!reader) fail(400, '缺少提交内容');
  let length = 0; const chunks = [];
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    length += value.length; if (length > MAX_BODY) { await reader.cancel(); fail(413, '提交内容过大'); }
    chunks.push(value);
  }
  const buffer = new Uint8Array(length); let offset = 0;
  for (const c of chunks) { buffer.set(c, offset); offset += c.length; }
  try { const value = JSON.parse(new TextDecoder().decode(buffer)); if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, '提交格式无效'); return value; }
  catch (e) { if (e instanceof HttpError) throw e; fail(400, '提交内容不是有效JSON'); }
}
function sessionCookie(token, request, expired = false) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `conduct_session=${expired ? '' : token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${expired ? 0 : 43200}${secure}`;
}
async function auth(request, db) {
  const token = /(?:^|;\s*)conduct_session=([^;]+)/.exec(request.headers.get('cookie') || '')?.[1];
  if (!token || token.length > 200) fail(401, '请先登录');
  const user = await first(db, `SELECT u.*,s.name,s.student_no,se.id AS session_id FROM sessions se
    JOIN users u ON u.id=se.user_id JOIN students s ON s.id=u.student_id
    WHERE se.token_hash=? AND se.revoked_at IS NULL AND se.expires_at>? AND u.status='enabled'`, [await digest(token), now()]);
  if (!user) fail(401, '登录已过期或账号已停用，请重新登录'); return user;
}
const classNumber = u => u.classNumber || '10001';
const publicUser = (u, env) => ({
  isDeveloper:canReadDeveloperFeedback(u,env),
  id:u.id,studentId:u.student_id,name:u.name,studentNo:u.student_no,role:u.role,
  officeName:u.office_name||'',roleTitle:roleTitle(u),mustChangePassword:!!u.must_change_password,
  classNumber:classNumber(u),agentAvailable:isAgentClass(classNumber(u))&&!u.must_change_password,
  ...(u.role==='advisor'?{classes:u.classes}: {})
});
const reasonQuery = `SELECT r.* FROM reason_versions r WHERE r.reason_code NOT GLOB 'common:*' AND r.version=(SELECT MAX(version) FROM reason_versions WHERE reason_code=r.reason_code) ORDER BY r.reason_code`;

async function setup(request, env, data) {
  const db = env.DB;
  if (!env.SETUP_KEY || env.SETUP_KEY.length < 20) fail(503, '请先配置至少20位的SETUP_KEY初始化密钥');
  if (!equal(encoder.encode(String(data.setupKey || '')), encoder.encode(env.SETUP_KEY))) fail(403, '初始化密钥不正确');
  if (await first(db, 'SELECT id FROM users LIMIT 1')) fail(409, '系统已初始化，不能重复创建管理员');
  const studentNo = clean(data.studentNo, '管理员学号', 30), name = clean(data.name, '管理员姓名', 30);
  if (!/^[A-Za-z0-9_-]+$/.test(studentNo)) fail(400, '学号只能包含数字、字母、短横线或下划线');
  const t = now(), sid = uuid(), uid = uuid(), semester = uuid(), member = uuid(), pw = initialPassword();
  const user = { id: uid, name };
  const statements = [
    stmt(db, 'INSERT INTO students VALUES (?,?,?,?,?,?)', [sid, studentNo, name, 1, t, t]),
    stmt(db, 'INSERT INTO users (id,student_id,role,password_hash,must_change_password,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', [uid, sid, 'admin', await hashPassword(pw), 1, 'enabled', t, t]),
    stmt(db, 'INSERT INTO semesters VALUES (?,?,?,?,?,?,?,?,?,?,?)', [semester, '2026-2027学年第1学期', '2026-09-07', '2027-01-24', 2900, 'current', '考试周和放假日期以教务处校历为准', uid, t, t, null]),
    stmt(db, 'INSERT INTO semester_students VALUES (?,?,?,?,?,?)', [member, semester, sid, studentNo, name, t]),
    ...insertMany(db, 'reason_versions', ['id','reason_code','version','name','score_tenths','enabled','published_by','published_at'], validateReasons(defaults).map(r => [uuid(), r.code, 1, r.name, Math.round(r.points * 10), r.enabled ? 1 : 0, uid, t])),
    audit(db, user, 'system', 'setup', 'setup', null, { admin: studentNo, semester }, '首次初始化', sid, semester)
  ];
  await db.batch(statements);
  return json({ studentNo, password: pw, message: '初始密码仅显示这一次，请立即保存并登录改密' }, 201);
}

async function login(request, env, data) {
  const no = clean(data.studentNo, '学号', 30), password = clean(data.password, '密码', 100);
  const lookup = db => first(db, 'SELECT u.*,s.name,s.student_no FROM users u JOIN students s ON s.id=u.student_id WHERE s.student_no=?', [no]);
  const [original, second] = await Promise.all([lookup(env.DB), env.DB_10002 && lookup(env.DB_10002)]);
  if (original && second) fail(409, '学号归属需要核对，请联系班长');
  const db = second ? env.DB_10002 : env.DB;
  const user = original || second;
  if (second) user.classNumber = '10002';
  if (user?.locked_until && user.locked_until > now()) fail(429, '登录失败次数过多，请15分钟后再试或联系管理员重置');
  // A dummy derivation gives unknown accounts the same password-check work.
  const valid = user ? await verifyPassword(password, user.password_hash) : (await hashPassword(password), false);
  if (!valid || user?.status !== 'enabled') {
    if (user) await stmt(db, `UPDATE users SET failed_attempts=CASE WHEN locked_until IS NOT NULL AND locked_until<=? THEN 1 ELSE failed_attempts+1 END,
      locked_until=CASE WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until<=? THEN 1 ELSE failed_attempts+1 END)>=5 THEN ? ELSE NULL END WHERE id=?`, [now(), now(), hours(0.25), user.id]).run();
    fail(401, '账号或密码错误，或账号已停用');
  }
  const token = (second ? '10002.' : '') + hex(crypto.getRandomValues(new Uint8Array(32))), t = now();
  await db.batch([
    stmt(db, 'DELETE FROM sessions WHERE expires_at<? OR revoked_at IS NOT NULL', [t]),
    stmt(db, 'INSERT INTO sessions VALUES (?,?,?,?,?,NULL)', [uuid(), user.id, await digest(token), t, hours(12)]),
    stmt(db, 'UPDATE users SET failed_attempts=0,locked_until=NULL,last_login_at=? WHERE id=?', [t, user.id])
  ]);
  return json({ user: publicUser(user,env) }, 200, { 'Set-Cookie': sessionCookie(token, request) });
}

function studentFilter(where,args,user,studentIds){
  if(user.role==='student'){where.push('m.student_id=?');args.push(user.student_id);}
  if(studentIds) {
    where.push(studentIds.length?`m.student_id IN (${studentIds.map(()=>'?').join(',')})`:'0');
    args.push(...studentIds);
  }
}
function semesterRows(db) {
  return all(db,'SELECT * FROM semesters ORDER BY start_date DESC',[]);
}
function roster(db,user,sem) {
  const where=['m.semester_id=?'],args=[sem.id];
  studentFilter(where,args,user);
  return all(db,`SELECT m.id AS member_id,m.student_id,m.student_no_snapshot AS student_no,m.name_snapshot AS name
    FROM semester_students m WHERE ${where.join(' AND ')} ORDER BY m.student_no_snapshot COLLATE BINARY`,args);
}
async function summary(db, user, semesterId, selected, studentIds) {
  const sem = selected || await current(db, semesterId);
  const {results:rows}=await summaryStatement(db,user,sem,studentIds).all();
  return { semester: sem, rows };
}
function summaryStatement(db,user,sem,studentIds){
  const where=['m.semester_id=?'],args=[sem.base_score_tenths,sem.id,sem.id];
  studentFilter(where,args,user,studentIds);
  return stmt(db, `SELECT m.id AS member_id,m.student_id,m.student_no_snapshot AS student_no,m.name_snapshot AS name,
    COALESCE(SUM(CASE WHEN r.status='valid' AND r.score_tenths>0 THEN r.score_tenths ELSE 0 END),0) AS plus,
    COALESCE(SUM(CASE WHEN r.status='valid' AND r.score_tenths<0 THEN -r.score_tenths ELSE 0 END),0) AS minus,
    ?+COALESCE(SUM(CASE WHEN r.status='valid' THEN r.score_tenths ELSE 0 END),0) AS total,
    COALESCE(a.leave_count,0) AS leave_count,
    COALESCE(a.absent_count,0) AS absent_count,
    COALESCE(a.late_count,0) AS late_count
    FROM semester_students m LEFT JOIN score_records r ON r.semester_student_id=m.id
    LEFT JOIN (
      SELECT attendance.semester_student_id,
        SUM(CASE WHEN attendance.kind='leave' THEN attendance.count ELSE 0 END) AS leave_count,
        SUM(CASE WHEN attendance.kind='absent' THEN attendance.count ELSE 0 END) AS absent_count,
        SUM(CASE WHEN attendance.kind='late' THEN attendance.count ELSE 0 END) AS late_count
      FROM ${attendanceCountItems} attendance
      JOIN semester_students member ON member.id=attendance.semester_student_id
      WHERE member.semester_id=? AND attendance.status='valid'
      GROUP BY attendance.semester_student_id
    ) a ON a.semester_student_id=m.id
    WHERE ${where.join(' AND ')}
    GROUP BY m.id ORDER BY m.student_no_snapshot COLLATE BINARY`, args);
}
async function records(db, user, params, selected, studentIds) {
  const sem = selected || await current(db, params.get('semester'));
  const wheres = ['m.semester_id=?'], args = [sem.id];
  studentFilter(wheres,args,user,studentIds);
  if (!selected && params.get('student')) { wheres.push('m.student_id=?'); args.push(params.get('student')); }
  if (params.get('reason')) { wheres.push('r.reason_code=?'); args.push(params.get('reason')); }
  if (params.get('reasonText')) { wheres.push('INSTR(v.name,?)>0'); args.push(clean(params.get('reasonText'),'查询事由',80)); }
  if(params.get('from')||params.get('to'))wheres.push("r.occurred_on GLOB '????-??-??'");
  if (params.get('from')) { wheres.push('r.occurred_on>=?'); args.push(date(params.get('from'))); }
  if (params.get('to')) { wheres.push('r.occurred_on<=?'); args.push(date(params.get('to'))); }
  if (['valid','void'].includes(params.get('status'))) { wheres.push('r.status=?'); args.push(params.get('status')); }
  const page = Math.max(1, Math.min(100000, Number(params.get('page')) || 1));
  const base = `FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id
    JOIN users u ON u.id=r.updated_by JOIN students s ON s.id=u.student_id WHERE ${wheres.join(' AND ')}`;
  const [countResult,rowsResult]=await db.batch([
    stmt(db,'SELECT COUNT(*) AS n '+base,args),
    stmt(db, `SELECT r.*,m.student_id,m.student_no_snapshot AS student_no,m.name_snapshot AS name,m.semester_id,v.name AS reason_name,COALESCE((SELECT advisor_name FROM advisor_record_operators o WHERE o.entity_type='record' AND o.entity_id=r.id AND o.version=r.version),s.name) AS operator_name ${base}
    ORDER BY ${recordDateOrder} LIMIT 100 OFFSET ?`, [...args, sem.start_date, sem.start_date, (page - 1) * 100])
  ]);
  const count=countResult.results[0],rows=rowsResult.results;
  return { rows:user.role==='student'?rows.map(r=>Object.fromEntries(['id','student_id','student_no','name','semester_id','occurred_on','reason_name','score_tenths','status','original_text'].map(k=>[k,r[k]]))):rows, page, count: count.n, semester: sem };
}
export function normalizeReasonName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '')
    .replace(/[，、。；：！？（）【】《》“”‘’]/g, c => ({
      '，': ',', '、': ',', '。': '.', '；': ';', '：': ':',
      '！': '!', '？': '?', '（': '(', '）': ')', '【': '[', '】': ']',
      '《': '<', '》': '>', '“': '"', '”': '"', '‘': "'", '’': "'"
    }[c]))
    .toLowerCase();
}
async function checkScoreDuplicates(db, members, reason, date, excluded, data, agent) {
  // Manual entry (including multi-select) checks only the entered day.
  // Document imports and agent batches also compare other dates in this semester.
  const crossCheck = agent || data.documentImport === true;
  const where = "r.semester_student_id IN (SELECT value FROM json_each(?)) AND r.status='valid' AND r.id!=? AND " +
    (crossCheck ? "(r.occurred_on=? OR r.score_tenths=?)" : "r.occurred_on=?");
  const args = [JSON.stringify(members), excluded, date];
  if (crossCheck) args.push(reason.score_tenths);
  const candidates = await all(db, `SELECT r.id,r.version,r.reason_code,r.source_note,r.score_tenths,r.occurred_on,
    m.name_snapshot AS name,v.name AS reason_name
    FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id
    JOIN reason_versions v ON v.id=r.reason_version_id WHERE ${where} ORDER BY r.occurred_on DESC,r.id`, args);
  const normalized = normalizeReasonName(reason.name);
  const sameDay = [], crossDate = [];
  for (const row of candidates) {
    const sameName = normalized && normalizeReasonName(row.reason_name) === normalized;
    if (row.occurred_on === date && (sameName || row.reason_code === reason.reason_code)) sameDay.push(row);
    if (row.occurred_on !== date && sameName && row.score_tenths === reason.score_tenths) crossDate.push(row);
  }
  const matches = [...sameDay,...crossDate];
  if (matches.length) {
    const duplicateReview = await digest(JSON.stringify([members.slice().sort(),date,normalized,reason.score_tenths,excluded,matches.map(r=>[r.id,r.version])]));
    if (data.confirmDuplicate !== true || (!agent && data.duplicateReview !== duplicateReview)) {
      const message = sameDay.length
        ? '当天已有相同事项，请核对后确认是否继续。'
        : '本学期其他日期已有相同事由和分值，请核对后确认是否继续。';
      fail(409,message,{
        code:sameDay.length?'DUPLICATE':'CROSS_DATE_DUPLICATE',
        duplicates:matches,duplicateReview,enteredDate:date
      });
    }
  }
  // Abort the whole transaction if an unseen candidate appeared after the read.
  // SQLite raises integer overflow only in the failing branch.
  return stmt(db,`SELECT abs(CASE WHEN EXISTS (
    SELECT 1 FROM score_records r WHERE ${where}
    AND NOT EXISTS (SELECT 1 FROM json_each(?) seen
      WHERE json_extract(seen.value,'$[0]')=r.id AND json_extract(seen.value,'$[1]')=r.version)
  ) THEN CAST('-9223372036854775808' AS INTEGER) ELSE 0 END)`,
  [...args,JSON.stringify(candidates.map(r=>[r.id,r.version]))]);
}
async function saveScorePlan(db, prepare) {
  for(let attempt=0;attempt<3;attempt++){
    const plan=await prepare();
    if(plan.alreadySaved)return plan;
    try{
      plan.results=await db.batch(plan.statements);
      return plan;
    }catch(error){
      if(!String(error.message).includes('integer overflow'))throw error;
    }
  }
  fail(409,'记录正在被其他人更新，请重新提交核对。');
}
function scoreReason(db,id){
  return first(db,`SELECT r.*,r.enabled=1 AND r.version=(SELECT MAX(version) FROM reason_versions WHERE reason_code=r.reason_code) AS available
    FROM reason_versions r WHERE r.id=?`,[id]);
}
function scoreDate(semester, value){
  if (!isDateLabel(value) && (value<semester.start_date || value>semester.end_date))
    fail(409,'学期已归档或日期不在当前学期范围内');
}
function scoreSnapshot(date,reason,scoreTenths,source,status,version){
  return {date,reason,scoreTenths,source,status,version};
}
async function prepareAddRecords(db, user, data, selected) {
  user=await recordWriter(db,user,staff,fail);
  const sem = selected || await current(db, clean(data.semesterId, '学期ID', 80)); writeSemester(sem);
  if (!Array.isArray(data.memberIds)) fail(400, '请选择学生');
  const members = [...new Set(data.memberIds)];
  if (!members.length || members.length > 47 || members.some(x => typeof x !== 'string' || x.length > 80)) fail(400, '请选择1至47名学生');
  const submission = clean(data.submissionId, '提交编号', 80);
  if(submission.startsWith('attendance:'))fail(400,'提交编号为系统保留，请重新登记');
  const occurredOn = recordDate(data.date), source = sourceNote(data.source);
  const manual=Object.hasOwn(data,'reason')||Object.hasOwn(data,'points');
  const prepared=manual?freeReason(db,user,data.reason,data.points):null;
  const reason = prepared?.reason||await scoreReason(db,clean(data.reasonId,'事由',80));
  if (!reason) fail(400, '事由不存在');
  const existing = selected?[]:await all(db, `SELECT r.*,v.name AS reason_name,COALESCE(o.advisor_id,r.created_by) AS submitted_by
    FROM score_records r JOIN reason_versions v ON v.id=r.reason_version_id
    LEFT JOIN advisor_record_operators o ON o.entity_type='record' AND o.entity_id=r.id AND o.version=1
    WHERE r.submission_id=?`, [submission]);
  if (existing.length) {
    const submitter=user.advisorIdentity?.id??user.id;
    if (existing.length === members.length && existing.every(r => members.includes(r.semester_student_id) && r.submitted_by === submitter && (manual?r.reason_name===reason.name&&r.score_tenths===reason.score_tenths:r.reason_version_id===reason.id) && r.occurred_on === occurredOn && r.source_note === source))
      return {alreadySaved:existing.length};
    fail(409, '提交编号已经使用，请刷新后重新提交');
  }
  scoreDate(sem,occurredOn);
  if(!manual&&!reason.available)fail(409,'分值标准已更新，请刷新并重新选择事由');
  const validMembers = await all(db, `SELECT id FROM semester_students WHERE semester_id=? AND id IN (${members.map(() => '?').join(',')})`, [sem.id, ...members]);
  if (validMembers.length !== members.length) fail(400, '所选学生不属于本学期');
  const guard = await checkScoreDuplicates(db,members,reason,occurredOn,'',data,Boolean(selected));
  const t = now();
  const records=members.map(member=>({id:uuid(),member}));
  const attribution=records.flatMap(({id})=>recordOperator(db,user,'record',id,1,t));
  const statements=[...(selected?[]:[guard]),...(prepared?[prepared.statement]:[]),...attribution,...insertMany(db, 'score_records', [
    'id','submission_id','semester_student_id','reason_version_id','reason_code','score_tenths','occurred_on','source_note','status','version',
    'created_by','created_at','updated_by','updated_at','voided_at','operation_reason','duplicate_confirmed'
  ], records.map(({id,member}) => [id, submission, member, reason.id, reason.reason_code, reason.score_tenths, occurredOn, source, 'valid', 1,
    user.id, t, user.id, t, null, data.confirmDuplicate === true ? '新增记录；已确认重复录入' : '新增记录', data.confirmDuplicate === true ? 1 : 0]))];
  const changes=records.map(({id,member})=>({id,memberId:member,before:null,
    after:scoreSnapshot(occurredOn,reason.name,reason.score_tenths,source,'valid',1),deltaTenths:reason.score_tenths}));
  return {statements,changes,guards:selected?[guard]:[]};
}
async function prepareChangeRecord(db, user, id, data, selected) {
  user=await recordEditor(db,user,data,staff,fail);
  const old = await first(db, 'SELECT r.*,m.semester_id,v.name AS reason_name FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id WHERE r.id=?', [id]);
  if (!old) fail(404, '记录不存在');
  if(selected&&old.semester_id!==selected.id)fail(404,'该记录不属于所选学期');
  if(old.submission_id.startsWith('attendance:'))fail(409,'此扣分与考勤关联，请在考勤登记中修改、作废或恢复');
  const sem = selected || await current(db, old.semester_id); writeSemester(sem);
  if (!Number.isInteger(data.version) || data.version !== old.version) fail(409, '记录已被他人更新，请刷新后重试');
  const op = data.action;
  if (!['update','void','restore'].includes(op)) fail(400, '未知操作');
  if (op === 'restore') { staff(user); if (old.status !== 'void') fail(409, '记录已经有效'); }
  else if (old.status !== 'valid') fail(409, '作废记录请先恢复');
  let reason = { id: old.reason_version_id, reason_code: old.reason_code, score_tenths: old.score_tenths,name:old.reason_name },prepared=null;
  if(op==='update'&&(Object.hasOwn(data,'reason')||Object.hasOwn(data,'points'))){
    prepared=freeReason(db,user,data.reason,data.points);
    if(prepared.reason.name!==old.reason_name||prepared.reason.score_tenths!==old.score_tenths)reason=prepared.reason;else prepared=null;
  }else if (op === 'update' && data.reasonId && data.reasonId !== old.reason_version_id) {
    reason = await scoreReason(db,clean(data.reasonId,'事由',80));
    if (!reason) fail(400, '事由不存在');
    if(!reason.available)fail(409,'分值标准已更新，请刷新并重新选择事由');
  }
  const occurredOn = op === 'update' ? recordDate(data.date) : old.occurred_on;
  scoreDate(sem,occurredOn);
  const source = op === 'update' && data.source!==undefined ? sourceNote(data.source) : old.source_note;
  const explanation = optionalExplanation(data.explanation, { update: '修改记录', void: '作废记录', restore: '恢复记录' }[op]);
  const guards = op==='void' ? [] : [await checkScoreDuplicates(db,[old.semester_student_id],reason,occurredOn,id,data,Boolean(selected))];
  const t = now();
  const original=op==='update'&&(reason.name!==old.reason_name||reason.score_tenths!==old.score_tenths||occurredOn!==old.occurred_on||source!==old.source_note)?'':old.original_text;
  const status=op==='void'?'void':'valid',version=old.version+1;
  const statements=[...(selected?[]:guards),...recordOperator(db,user,'record',id,version,t),...(prepared?[prepared.statement]:[]),stmt(db, `UPDATE score_records SET reason_version_id=?,reason_code=?,score_tenths=?,occurred_on=?,source_note=?,status=?,version=?,
    updated_by=?,updated_at=?,voided_at=?,operation_reason=?,duplicate_confirmed=?,original_text=? WHERE id=?`, [reason.id, reason.reason_code, reason.score_tenths,
    occurredOn, source, status,version, user.id, t, op === 'void' ? t : null,
    explanation + (data.confirmDuplicate === true ? '；已确认重复录入' : ''), data.confirmDuplicate === true ? 1 : 0,original, id])];
  const changes=[{id,memberId:old.semester_student_id,
    before:scoreSnapshot(old.occurred_on,old.reason_name,old.score_tenths,old.source_note,old.status,old.version),
    after:scoreSnapshot(occurredOn,reason.name,reason.score_tenths,source,status,version),
    deltaTenths:(status==='valid'?reason.score_tenths:0)-(old.status==='valid'?old.score_tenths:0)}];
  return {statements,changes,guards:selected?guards:[]};
}

async function batchVoidRecords(db, user, data) {
  staff(user);
  const explanation = optionalExplanation(data.explanation, '批量作废记录');
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 100) fail(400, '请选择 1 至 100 条记录进行批量作废');
  const versions = new Map();
  for (const item of data.items) {
    if (!item || typeof item !== 'object') fail(400, '批量作废参数无效');
    const id = clean(item.id, '记录ID', 80);
    if (!Number.isInteger(item.version) || item.version < 1) fail(400, '记录版本号无效');
    if (versions.has(id)) fail(400, '批量作废列表包含重复记录');
    versions.set(id, item.version);
  }
  const ids = [...versions.keys()];
  const rows = [];
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    rows.push(...await all(db, `SELECT r.id,r.submission_id,r.semester_student_id,r.score_tenths,r.occurred_on,r.status,r.version,
      m.semester_id,m.student_id,m.name_snapshot AS name,m.student_no_snapshot AS student_no,v.name AS reason_name
      FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id
      WHERE r.id IN (${part.map(() => '?').join(',')})`, part));
  }
  if (rows.length !== ids.length) fail(404, '部分记录不存在，请刷新后重试');
  const semesterIds = new Set(rows.map(r => r.semester_id));
  if (semesterIds.size !== 1) fail(400, '只能批量作废同一学期的记录');
  const sem = await current(db, [...semesterIds][0]); writeSemester(sem);
  if (rows.some(r => r.submission_id.startsWith('attendance:'))) fail(409, '所选记录包含考勤同步扣分，请取消勾选并在考勤登记中作废');
  if (rows.some(r => r.status !== 'valid' || r.version !== versions.get(r.id))) fail(409, '部分记录已被他人更新或已作废，请刷新后重试');
  const t = now(), batchId = uuid();
  const studentCount = new Set(rows.map(r => r.student_id)).size;
  const deltaTenths = rows.reduce((sum, r) => sum - r.score_tenths, 0);
  const statements = [
    ...rows.map(r => stmt(db, `UPDATE score_records SET status='void',version=?,updated_by=?,updated_at=?,voided_at=?,operation_reason=? WHERE id=?`,
      [r.version + 1, user.id, t, t, explanation, r.id])),
    audit(db, user, 'score_batch_void', batchId, 'void', null, {
      count: rows.length, studentCount, deltaTenths, ids: rows.map(r => r.id),
      items: rows.map(r => ({ id: r.id, name: r.name, studentNo: r.student_no, date: r.occurred_on, reason: r.reason_name, scoreTenths: r.score_tenths }))
    }, explanation, null, sem.id, t)
  ];
  await db.batch(statements);
  return json({ saved: rows.length, batchId, studentCount, deltaTenths });
}
async function parseBatchImportRows(db, sem, rawRows) {
  if (!Array.isArray(rawRows) || !rawRows.length || rawRows.length > 100) fail(400, '单次批量导入支持 1 至 100 条记录，请分批提交');
  const parsed = rawRows.map((raw, index) => {
    if (!raw || typeof raw !== 'object') fail(400, `第 ${index + 1} 行数据格式无效`);
    const memberId = clean(raw.memberId, `第 ${index + 1} 行学生`, 80);
    const occurredOn = recordDate(raw.date);
    scoreDate(sem, occurredOn);
    const reason = clean(raw.reason, `第 ${index + 1} 行事由`, 80);
    const points = Number(raw.points);
    if (!Number.isFinite(points) || points === 0 || Math.abs(points) > 10000 || Math.abs(points * 2 - Math.round(points * 2)) > 1e-8) {
      fail(400, `第 ${index + 1} 行分值须为0.5的倍数（非零），绝对值不超过10000`);
    }
    const source = sourceNote(raw.source);
    return {
      index, memberId, date: occurredOn, reason, reasonNorm: normalizeReasonName(reason),
      points, scoreTenths: Math.round(points * 10), source, review: raw.review, confirmDuplicate: raw.confirmDuplicate === true
    };
  });
  const memberIds = [...new Set(parsed.map(r => r.memberId))];
  const memberRows = [];
  for (let i = 0; i < memberIds.length; i += 80) {
    const part = memberIds.slice(i, i + 80);
    memberRows.push(...await all(db, `SELECT id,student_id,name_snapshot AS name,student_no_snapshot AS student_no
      FROM semester_students WHERE semester_id=? AND id IN (${part.map(() => '?').join(',')})`, [sem.id, ...part]));
  }
  const memberMap = new Map(memberRows.map(m => [m.id, m]));
  if (memberMap.size !== memberIds.length) fail(400, '部分所选学生不属于本学期');
  return { parsed, memberIds, memberMap };
}
async function evaluateBatchImportDuplicates(db, memberIds, parsed, batchId='') {
  // Bound the comparison to possible matches, using the same predicate inside the transaction.
  const filter = `r.semester_student_id IN (SELECT value FROM json_each(?)) AND r.status='valid'
    AND (r.occurred_on IN (SELECT value FROM json_each(?)) OR r.score_tenths IN (SELECT value FROM json_each(?)))`;
  const args = [JSON.stringify(memberIds), ...['date','scoreTenths'].map(key=>JSON.stringify([...new Set(parsed.map(r=>r[key]))]))];
  const candidates = await all(db, `SELECT r.id,r.version,r.semester_student_id,r.score_tenths,r.occurred_on,
    m.name_snapshot AS name,v.name AS reason_name
    FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id
    JOIN reason_versions v ON v.id=r.reason_version_id
    WHERE ${filter}
    ORDER BY r.occurred_on DESC,r.id`, args);
  const byMember = new Map();
  for (const c of candidates) {
    c._norm = normalizeReasonName(c.reason_name);
    if (!byMember.has(c.semester_student_id)) byMember.set(c.semester_student_id, []);
    byMember.get(c.semester_student_id).push(c);
  }
  const seenInBatch = [];
  const checks = parsed.map(row => {
    const existing = byMember.get(row.memberId) || [];
    const sameDay = [], crossDate = [];
    for (const c of existing) {
      const sameName = row.reasonNorm && c._norm === row.reasonNorm;
      if (c.occurred_on === row.date && sameName) sameDay.push(c);
      if (c.occurred_on !== row.date && sameName && c.score_tenths === row.scoreTenths) crossDate.push(c);
    }
    const batchHits = seenInBatch.filter(prev => prev.memberId === row.memberId && row.reasonNorm && prev.reasonNorm === row.reasonNorm && (prev.date === row.date || prev.scoreTenths === row.scoreTenths));
    seenInBatch.push(row);
    const duplicateKind = sameDay.length ? 'same_day' : crossDate.length ? 'cross_date' : batchHits.length ? 'in_batch' : null;
    const duplicates = [...sameDay, ...crossDate].map(({ _norm, ...rest }) => rest);
    return {
      index: row.index,
      duplicateKind,
      inBatchDuplicate: batchHits.length > 0,
      inBatchRows: batchHits.map(h => h.index + 1),
      duplicates,
      scoreTenths: row.scoreTenths
    };
  });
  // Row reviews survive a change of selection. A different historical match invalidates only that row.
  await Promise.all(checks.map(async (check,i)=>{
    const row=parsed[i];
    check.review=await digest(JSON.stringify([row.memberId,row.date,row.reason,row.scoreTenths,
      check.duplicates.map(d=>[d.id,d.version]),check.inBatchRows.map(n=>{
        const prev=parsed[n-1];
        return [prev.date,prev.reason,prev.scoreTenths];
      })]));
  }));
  const previewToken=await digest(JSON.stringify(checks.map(c=>c.review)));
  const guard=stmt(db,`SELECT abs(CASE WHEN
    EXISTS (SELECT 1 FROM audit_logs WHERE entity_type='score_batch_import' AND entity_id=?)
    OR (SELECT count(*) FROM score_records r WHERE ${filter})!=?
    OR EXISTS (SELECT 1 FROM json_each(?) seen
       LEFT JOIN score_records r ON r.id=json_extract(seen.value,'$[0]')
       WHERE r.id IS NULL OR r.status!='valid' OR r.version!=json_extract(seen.value,'$[1]'))
    THEN CAST('-9223372036854775808' AS INTEGER) ELSE 0 END)`,
    [batchId,...args,candidates.length,JSON.stringify(candidates.map(c=>[c.id,c.version]))]);
  return { checks, previewToken, guard };
}
async function previewBatchImport(db, user, data) {
  staff(user);
  const sem = await current(db, clean(data.semesterId, '学期ID', 80)); writeSemester(sem);
  const { parsed, memberIds } = await parseBatchImportRows(db, sem, data.rows);
  const { checks, previewToken } = await evaluateBatchImportDuplicates(db, memberIds, parsed);
  return json({ ok: true, previewToken, rows: checks });
}
async function batchImportRecords(db, user, data) {
  staff(user);
  const sem = await current(db, clean(data.semesterId, '学期ID', 80)); writeSemester(sem);
  const batchId = clean(data.batchId, '批次编号', 64);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(batchId)) fail(400, '批次编号格式无效');
  const note = data.explanation !== undefined && String(data.explanation).trim()
    ? clean(data.explanation, '导入说明', 500) : 'Excel 批量导入操行分';
  const { parsed, memberIds, memberMap } = await parseBatchImportRows(db, sem, data.rows);
  const fingerprint=await digest(JSON.stringify([note,parsed.map(r=>[r.memberId,r.date,r.reason,r.scoreTenths,r.source,r.confirmDuplicate])]));
  const plan = await saveScorePlan(db, async () => {
    const existing=await first(db,"SELECT * FROM audit_logs WHERE entity_type='score_batch_import' AND entity_id=?", [batchId]);
    if(existing){
      const meta=JSON.parse(existing.after_data);
      if(existing.semester_id!==sem.id||existing.operator_id!==user.id||meta.fingerprint!==fingerprint)
        fail(409,'该批次已经提交过其他内容，请核对原批次并重新预览',{code:'BATCH_MISMATCH'});
      return {alreadySaved:meta.count,meta};
    }
    const {checks,previewToken,guard}=await evaluateBatchImportDuplicates(db,memberIds,parsed,batchId);
    const tokenChanged=data.previewToken!==previewToken;
    const conflicts=checks.filter((c,i)=>c.duplicateKind &&
      (!parsed[i].confirmDuplicate || !data.previewToken || (tokenChanged && parsed[i].review!==c.review)));
    if (conflicts.length) {
      fail(409, tokenChanged ? '提交内容或相关记录有变化，请重新核对重复项' : '存在未确认的疑似重复记录，请核对后再提交', {
        code: 'IMPORT_CONFLICT', previewToken, conflicts
      });
    }
    const t = now();
    const reasonCache = new Map();
    const reasonRows = [];
    for (const row of parsed) {
      const key = row.reason + '\0' + row.scoreTenths;
      if (!reasonCache.has(key)) {
        const r = { id: uuid(), reason_code: 'free_' + uuid().replaceAll('-', ''), name: row.reason, score_tenths: row.scoreTenths };
        reasonCache.set(key, r);
        reasonRows.push([r.id, r.reason_code, 1, r.name, r.score_tenths, 1, user.id, t]);
      }
    }
    const recordValues = [];
    const items = [];
    const ids = [];
    for (const row of parsed) {
      const r = reasonCache.get(row.reason + '\0' + row.scoreTenths);
      const id = uuid();
      const member = memberMap.get(row.memberId);
      const opReason = row.confirmDuplicate ? `${note}；已确认重复录入` : note;
      ids.push(id);
      recordValues.push([
        id, `batch:${batchId}:${row.index + 1}`, row.memberId, r.id, r.reason_code, r.score_tenths,
        row.date, row.source, 'valid', 1, user.id, t, user.id, t, null, opReason, row.confirmDuplicate ? 1 : 0
      ]);
      items.push({ id, name: member.name, studentNo: member.student_no, date: row.date, reason: row.reason, scoreTenths: row.scoreTenths });
    }
    const studentCount = new Set(parsed.map(r => memberMap.get(r.memberId).student_id)).size;
    const deltaTenths = parsed.reduce((sum, r) => sum + r.scoreTenths, 0);
    const statements = [
      guard,
      ...insertMany(db, 'reason_versions', ['id','reason_code','version','name','score_tenths','enabled','published_by','published_at'], reasonRows),
      ...insertMany(db, 'score_records', [
        'id','submission_id','semester_student_id','reason_version_id','reason_code','score_tenths','occurred_on','source_note','status','version',
        'created_by','created_at','updated_by','updated_at','voided_at','operation_reason','duplicate_confirmed'
      ], recordValues),
      audit(db, user, 'score_batch_import', batchId, 'import', null, {
        count: parsed.length, studentCount, deltaTenths, ids, items, fingerprint
      }, note, null, sem.id, t)
    ];
    return { statements, count: parsed.length, studentCount, deltaTenths };
  });
  if (plan.alreadySaved) {
    return json({ saved: plan.alreadySaved, batchId, alreadySaved: true, studentCount: plan.meta.studentCount, deltaTenths: plan.meta.deltaTenths });
  }
  return json({ saved: plan.count, batchId, studentCount: plan.studentCount, deltaTenths: plan.deltaTenths }, 201);
}
async function undoBatchImport(db, user, batchId, data) {
  admin(user);
  const explanation = data ? optionalExplanation(data.explanation, '整批撤销导入') : null;
  const batch = await first(db, "SELECT * FROM audit_logs WHERE entity_type='score_batch_import' AND entity_id=?", [batchId]);
  if (!batch) fail(404, '批量导入记录不存在');
  const sem = await current(db, batch.semester_id); writeSemester(sem);
  const meta = JSON.parse(batch.after_data);
  const ids = Array.isArray(meta.ids) ? meta.ids : [];
  if (!ids.length) fail(409, '该批次没有可撤销的记录');
  const rows = [];
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    rows.push(...await all(db, `SELECT r.id,r.submission_id,r.semester_student_id,r.score_tenths,r.occurred_on,r.status,r.version,
      m.semester_id,m.student_id,m.name_snapshot AS name,m.student_no_snapshot AS student_no,v.name AS reason_name
      FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id
      WHERE r.id IN (${part.map(() => '?').join(',')})`, part));
  }
  if(rows.length!==ids.length)fail(409,'批次记录不完整，请核对日志');
  rows.sort((a,b)=>a.id.localeCompare(b.id));
  const review=await digest(JSON.stringify([batchId,rows.map(r=>[r.id,r.status,r.version])]));
  const conflicts=rows.filter(r=>r.status==='valid'&&r.version>1)
    .map(r=>({id:r.id,name:r.name,studentNo:r.student_no,date:r.occurred_on,reason:r.reason_name,scoreTenths:r.score_tenths,version:r.version}));
  const skippedVoid=rows.filter(r=>r.status==='void').length;
  const targets=rows.filter(r=>r.status==='valid'&&r.version===1);
  const studentCount=new Set(targets.map(r=>r.student_id)).size;
  const deltaTenths=targets.reduce((sum,r)=>sum-r.score_tenths,0);
  if(!data)return json({review,total:rows.length,skippedVoid,conflicts,studentCount,deltaTenths,
    items:targets.map(r=>({name:r.name,date:r.occurred_on,reason:r.reason_name,scoreTenths:r.score_tenths}))});
  if(conflicts.length)fail(409,'存在导入后修改过的记录，请先单独核对',{code:'BATCH_UNDO_CONFLICT',conflicts});
  if(!targets.length)fail(409,'该批次已全部作废');
  if(data.review!==review)fail(409,'记录状态已变化，请重新打开撤销预览');
  const t=now(),voidBatchId=uuid();
  const guard=stmt(db,`SELECT abs(CASE WHEN EXISTS (
    SELECT 1 FROM json_each(?) j LEFT JOIN score_records r ON r.id=json_extract(j.value,'$[0]')
    WHERE r.id IS NULL OR r.version!=json_extract(j.value,'$[1]') OR r.status!=json_extract(j.value,'$[2]')
  ) THEN CAST('-9223372036854775808' AS INTEGER) ELSE 0 END)`,[JSON.stringify(rows.map(r=>[r.id,r.version,r.status]))]);
  const statements = [
    guard,
    stmt(db,`UPDATE score_records SET status='void',version=version+1,updated_by=?,updated_at=?,voided_at=?,operation_reason=?
      WHERE id IN (SELECT value FROM json_each(?))`,[user.id,t,t,explanation,JSON.stringify(targets.map(r=>r.id))]),
    audit(db, user, 'score_batch_void', voidBatchId, 'void', null, {
      count: targets.length, studentCount, deltaTenths, undoBatchId: batchId, skippedVoid,
      ids: targets.map(r => r.id),
      items: targets.map(r => ({ id: r.id, name: r.name, studentNo: r.student_no, date: r.occurred_on, reason: r.reason_name, scoreTenths: r.score_tenths }))
    }, explanation, null, sem.id, t)
  ];
  try{await db.batch(statements);}
  catch(error){
    if(/integer overflow|STALE_RECORD/i.test(error.message))fail(409,'记录已发生变化，请重新打开撤销预览');
    throw error;
  }
  return json({ saved: targets.length, batchId: voidBatchId, undoBatchId: batchId, skippedVoid, studentCount, deltaTenths });
}
async function importRoster(db, user, data) {
  admin(user); const sem = await current(db); writeSemester(sem);
  if (!Array.isArray(data.rows) || data.rows.length < 1 || data.rows.length > 47) fail(400, '每次导入1至47人');
  const oldStudents = await all(db, 'SELECT * FROM students', []);
  const accounts = await all(db, 'SELECT student_id FROM users', []);
  const members = await all(db, 'SELECT student_id FROM semester_students WHERE semester_id=?', [sem.id]);
  const names = new Set(), t = now(), studentRows = [], userRows = [], memberRows = [], credentials = [], logs = [];
  for (const row of data.rows) {
    const no = clean(row.studentNo, '学号', 30), name = clean(row.name, '姓名', 30);
    if (!/^[A-Za-z0-9_-]+$/.test(no) || names.has(no)) fail(400, `学号无效或重复：${no}`);
    names.add(no);
    const existing = oldStudents.find(s => s.student_no === no);
    if (existing && existing.name !== name) fail(409, `${no}已登记为${existing.name}，请先在账号管理中核对并更正姓名`);
    const sid = existing?.id || uuid();
    if (!existing) studentRows.push([sid, no, name, 1, t, t]);
    if (!accounts.some(u => u.student_id === sid)) {
      const pw = initialPassword(); credentials.push({ studentNo: no, name, password: pw });
      userRows.push([uuid(), sid, 'student', await hashPassword(pw), 1, 'enabled', t, t]);
    }
    if (!members.some(m => m.student_id === sid)) {
      memberRows.push([uuid(), sem.id, sid, no, name, t]);
      logs.push([uuid(), 'roster', sid, sem.id, sid, 'import', null, JSON.stringify({ studentNo: no, name }), user.id, user.name, '批量导入名单', t, uuid()]);
    }
  }
  if (members.length + memberRows.length > 47) fail(400, '本学期名单超过47人，请先核对学号');
  const statements = [
    ...insertMany(db, 'students', ['id','student_no','name','active','created_at','updated_at'], studentRows),
    ...insertMany(db, 'users', ['id','student_id','role','password_hash','must_change_password','status','created_at','updated_at'], userRows),
    ...insertMany(db, 'semester_students', ['id','semester_id','student_id','student_no_snapshot','name_snapshot','created_at'], memberRows),
    ...insertMany(db, 'audit_logs', ['id','entity_type','entity_id','semester_id','student_id','action','before_data','after_data','operator_id','operator_name_snapshot','operation_reason','operated_at','request_id'], logs)
  ];
  if (statements.length) await db.batch(statements);
  return json({ added: memberRows.length, count: members.length + memberRows.length, credentials });
}
async function manageUser(db, actor, id, data) {
  if(data.action==='role'){await permissionService.requirePermission(db,actor,'cadre.manage','当前账号未开通班委管理权限');if(!canManageCadres(actor))fail(403,'仅班长或副班长可以管理班委');}else admin(actor);
  const target = await first(db, 'SELECT u.*,s.name,s.student_no FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=?', [id]);
  if (!target) fail(404, '账号不存在');
  if(actor.role!=='admin'&&(target.id===actor.id||target.role==='admin'||target.role==='cadre'&&target.office_name==='副班长'))fail(403,'班长和副班长职位由班长任免');
  const t = nextTime(target.updated_at);
  let explanation;
  if(data.action!=='role') explanation=clean(data.explanation,'操作原因',500);
  const statements = []; let result = { saved: true }, after;
  const before = { role: target.role,officeName:target.office_name||'', status: target.status, name: target.name };
  if (data.action === 'reset') {
    const pw = initialPassword();
    statements.push(stmt(db, 'UPDATE users SET password_hash=?,must_change_password=1,failed_attempts=0,locked_until=NULL,updated_at=? WHERE id=?', [await hashPassword(pw), t, id]));
    result.password = pw; after = { passwordReset: true, mustChangePassword: true };
  } else if (data.action === 'role') {
    if (!['cadre','student'].includes(data.role) || target.role === 'admin') fail(400, '管理员身份固定，只能设置班干部或学生');
    const officeName=data.role==='cadre'?(data.officeName??target.office_name):'';
    if(data.role==='cadre'&&!OFFICES.includes(officeName))fail(400,'请选择班委职位');
    if(actor.role!=='admin'&&officeName==='副班长')fail(403,'副班长职位由班长任免');
    explanation=data.role==='student'?'取消班委':target.role==='cadre'?'调整班委职位':'设置班委';
    statements.push(stmt(db, 'UPDATE users SET role=?,office_name=?,updated_at=? WHERE id=?', [data.role,officeName, t, id])); after = { role: data.role,officeName };
  } else if (data.action === 'status') {
    if (!['enabled','disabled'].includes(data.status) || target.role === 'admin') fail(400, '不能停用管理员账号');
    statements.push(stmt(db, 'UPDATE users SET status=?,updated_at=? WHERE id=?', [data.status, t, id])); after = { status: data.status };
  } else if (data.action === 'name') {
    const name = clean(data.name, '姓名', 30);
    statements.push(stmt(db, 'UPDATE students SET name=?,updated_at=? WHERE id=?', [name, t, target.student_id]));
    statements.push(stmt(db, "UPDATE semester_students SET name_snapshot=? WHERE student_id=? AND semester_id IN (SELECT id FROM semesters WHERE status='current')", [name, target.student_id]));
    after = { name };
  } else fail(400, '未知账号操作');
  if(data.action!=='role') statements.push(stmt(db,'UPDATE sessions SET revoked_at=? WHERE user_id=?',[t,id]));
  const revokeAllTokens=data.action==='reset'||data.action==='status';
  const revokeWriteTokens=data.action==='role'&&(data.role==='student'||target.role==='student');
  if((revokeAllTokens||revokeWriteTokens)&&await first(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_tokens'",[])){
    statements.push(stmt(db,revokeAllTokens
      ? "UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE account_type='class' AND account_id=? AND revoked_at IS NULL"
      : "UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE account_type='class' AND account_id=? AND scope='write' AND revoked_at IS NULL",[t,id]));
  }
  statements.push(audit(db,actor,'user',id,data.action,before,after,explanation,target.student_id,null,t));
  await db.batch(statements); return json(result);
}
export function validateReasons(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 50) fail(400, '配置须包含1至50个事由');
  const codes = new Set(), names = new Set();
  return rows.map(r => {
    const code = clean(r.code, '事由编号', 40), name = clean(r.name, '事由名称', 80);
    if (!/^[a-z][a-z0-9_]*$/.test(code) || codes.has(code) || names.has(name)) fail(400, '事由编号或名称无效、重复');
    codes.add(code); names.add(name);
    if (typeof r.points !== 'number' || !Number.isFinite(r.points) || r.points === 0 || Math.abs(r.points) > 10000 || Math.abs(r.points * 2 - Math.round(r.points * 2)) > 1e-8) fail(400, '分值须为0.5的倍数（非零），绝对值不超过10000');
    if (typeof r.enabled !== 'boolean') fail(400, 'enabled必须为true或false');
    return { code, name, points: r.points, enabled: r.enabled };
  });
}

// Each shortcut is a separate immutable version chain. Records still save literal manual scores.
const commonQuery=`SELECT r.reason_code AS id,r.version,r.name,
  CASE WHEN r.score_tenths>0 THEN 'plus' ELSE 'minus' END AS group_type,
  abs(r.score_tenths) AS default_tenths
  FROM reason_versions r
  WHERE r.reason_code GLOB 'common:*' AND r.enabled=1
  AND NOT EXISTS(SELECT 1 FROM reason_versions newer WHERE newer.reason_code=r.reason_code AND newer.version>r.version)
  ORDER BY r.score_tenths<0,r.published_at,r.id`;

async function saveCommonReason(db,user,data){
  admin(user);
  const {action}=data||{};
  if(!['create','update','delete'].includes(action))fail(400,'无效操作');
  const creating=action==='create',removed=action==='delete';
  const id=creating?'common:'+uuid().replaceAll('-',''):clean(data.id,'常用事由编号',40);
  const [list,counter]=await db.batch([
    stmt(db,commonQuery,[]),
    stmt(db,"SELECT COUNT(*) AS n FROM reason_versions WHERE reason_code GLOB 'common:*'",[])
  ]);
  const previous=list.results.find(item=>item.id===id);
  if(!creating&&(!previous||previous.version!==data.version))fail(409,'该事由已变更，请重新打开面板核对');
  const version=(previous?.version||0)+1;
  const name=removed?previous.name:clean(data.name,'事由名称',80);
  const group=removed?previous.group_type:data.groupType;
  if(!['plus','minus'].includes(group))fail(400,'请选择加分或扣分');
  const points=removed?previous.default_tenths/10:data.points;
  if(!removed&&(!Number.isFinite(points)||points<0.5||points>10000||Math.abs(points*2-Math.round(points*2))>1e-8))
    fail(400,'默认分值应为 0.5 至 10000，且为 0.5 的倍数');
  const normalized=normalizeReasonName(name);
  if(!normalized)fail(400,'请填写事由名称');
  if(!removed&&list.results.some(r=>r.id!==id&&r.group_type===group&&normalizeReasonName(r.name)===normalized))
    fail(409,'本组已有同名常用事由');
  const item={id,version,name,group_type:group,default_tenths:Math.round(points*10)};
  const t=now(),verb={create:'新增',update:'修改',delete:'删除'}[action];
  // Abort the transaction if another manager changed this class's list after validation.
  try{
    const result=await db.batch([
      stmt(db,`SELECT abs(CASE WHEN count(*)!=? THEN CAST('-9223372036854775808' AS INTEGER) ELSE 0 END)
        FROM reason_versions WHERE reason_code GLOB 'common:*'`,[counter.results[0].n]),
      stmt(db,'INSERT INTO reason_versions VALUES (?,?,?,?,?,?,?,?)',
        [uuid(),id,version,name,item.default_tenths*(group==='minus'?-1:1),removed?0:1,user.id,t]),
      audit(db,user,'common_reason',id,action,previous||null,removed?null:item,verb+'常用事由「'+name+'」',null,null,t),
      stmt(db,commonQuery,[])
    ]);
    return json({id,rows:result[3].results},creating?201:200);
  }catch(error){
    if(/integer overflow|UNIQUE constraint failed: reason_versions/i.test(error.message))fail(409,'列表已变更，请重新打开面板核对');
    throw error;
  }
}

async function publishReasons(db, user, data) {
  admin(user); const rows = validateReasons(data.reasons), explanation = clean(data.explanation, '发布原因', 500);
  const old = await all(db, reasonQuery, []), t = now(), changes = [];
  for (const previous of old) if (!rows.some(r => r.code === previous.reason_code)) fail(400, `请保留编号${previous.reason_code}，停用时将enabled改为false`);
  for (const r of rows) {
    const prev = old.find(p => p.reason_code === r.code);
    if (prev && prev.name === r.name && prev.score_tenths === Math.round(r.points * 10) && !!prev.enabled === r.enabled) continue;
    changes.push([uuid(), r.code, (prev?.version || 0) + 1, r.name, Math.round(r.points * 10), r.enabled ? 1 : 0, user.id, t]);
  }
  if (!changes.length) return json({ saved: 0 });
  await db.batch([...insertMany(db, 'reason_versions', ['id','reason_code','version','name','score_tenths','enabled','published_by','published_at'], changes),
    audit(db, user, 'standards', 'reasons', 'publish', old.map(r => ({ code: r.reason_code, name: r.name, points: r.score_tenths / 10, enabled: !!r.enabled })), rows, explanation)]);
  return json({ saved: changes.length });
}
async function saveReason(db, user, data) {
  admin(user);
  const code=clean(data.code,'事由编号',40),explanation=clean(data.explanation,'调整说明',500);
  const currentRows=await all(db,reasonQuery,[]),previous=currentRows.find(r=>r.reason_code===code);
  if(!Number.isInteger(data.version)||data.version!==(previous?.version||0)) fail(409,'这条标准已经更新，请刷新后再编辑');
  const value={code,name:data.name,points:data.points,enabled:data.enabled};
  validateReasons([...currentRows.filter(r=>r.reason_code!==code).map(r=>({code:r.reason_code,name:r.name,points:r.score_tenths/10,enabled:!!r.enabled})),value]);
  const checked=validateReasons([value])[0],score=Math.round(checked.points*10);
  if(previous&&previous.name===checked.name&&previous.score_tenths===score&&!!previous.enabled===checked.enabled)return json({saved:0});
  const id=uuid(),version=(previous?.version||0)+1,t=now();
  await db.batch([
    stmt(db,'INSERT INTO reason_versions VALUES (?,?,?,?,?,?,?,?)',[id,code,version,checked.name,score,checked.enabled?1:0,user.id,t]),
    audit(db,user,'standards',code,'publish',previous?{code,name:previous.name,points:previous.score_tenths/10,enabled:!!previous.enabled,version:previous.version}:null,{...checked,version},explanation)
  ]);
  return json({saved:1,id,version},previous?200:201);
}
async function semesterAction(db, user, data) {
  admin(user); const old = await current(db), explanation = clean(data.explanation, '操作原因', 500), t = now();
  const start = date(data.startDate), end = date(data.endDate), name = clean(data.name, '学期名称', 80);
  if (start > end) fail(400, '开始日期不能晚于结束日期');
  if (data.action === 'update') {
    const bounds = await first(db, `SELECT MIN(r.occurred_on) AS minDate,MAX(r.occurred_on) AS maxDate FROM score_records r
      JOIN semester_students m ON m.id=r.semester_student_id WHERE m.semester_id=?`, [old.id]);
    if ((bounds.minDate && start > bounds.minDate) || (bounds.maxDate && end < bounds.maxDate)) fail(409, '新日期范围不能排除已经存在的记录，包括作废记录');
    const after = { name, start_date: start, end_date: end, calendar_note: String(data.note || '').slice(0, 1000) };
    await db.batch([stmt(db, "UPDATE semesters SET name=?,start_date=?,end_date=?,calendar_note=?,updated_at=? WHERE id=? AND status='current'", [name, start, end, after.calendar_note, t, old.id]),
      audit(db, user, 'semester', old.id, 'update', old, after, explanation, null, old.id)]);
    return json({ saved: true });
  }
  if (data.action !== 'switch') fail(400, '未知学期操作');
  if (start <= old.end_date) fail(400, '新学期开始日期须晚于当前学期结束日期');
  const id = uuid();
  await db.batch([
    stmt(db, "UPDATE semesters SET status='archived',archived_at=?,updated_at=? WHERE id=? AND status='current'", [t, t, old.id]),
    stmt(db, 'INSERT INTO semesters VALUES (?,?,?,?,?,?,?,?,?,?,?)', [id, name, start, end, 2900, 'current', String(data.note || '').slice(0, 1000), user.id, t, t, null]),
    stmt(db, `INSERT INTO semester_students SELECT lower(hex(randomblob(16))),?,s.id,s.student_no,s.name,? FROM students s WHERE active=1`, [id, t]),
    audit(db, user, 'semester', old.id, 'archive', old, { status: 'archived' }, explanation, null, old.id),
    audit(db, user, 'semester', id, 'create', null, { name, start, end }, explanation, null, id)
  ]);
  return json({ saved: true, semesterId: id });
}
async function batchVoidLogDetails(db,user,batchId) {
  admin(user);
  const batch=await first(db,"SELECT * FROM audit_logs WHERE entity_type='score_batch_void' AND entity_id=?",[batchId]);
  if(!batch)fail(404,'批量作废日志不存在');
  const rows=await all(db,`SELECT a.*, r.status='void' AND r.version=json_extract(a.after_data,'$.version')
    AND substr(r.submission_id,1,11)!='attendance:' AS can_restore
    FROM json_each(?,'$.ids') item
    JOIN audit_logs a ON a.entity_type='record' AND a.entity_id=item.value AND a.action='void'
    LEFT JOIN score_records r ON r.id=a.entity_id
    WHERE a.operated_at=? AND a.operator_id=? AND a.operation_reason=? AND a.semester_id=?
    ORDER BY item.key`,[batch.after_data,batch.operated_at,batch.operator_id,batch.operation_reason,batch.semester_id]);
  return json({rows});
}
async function batchImportLogDetails(db,user,batchId) {
  admin(user);
  const batch=await first(db,"SELECT * FROM audit_logs WHERE entity_type='score_batch_import' AND entity_id=?",[batchId]);
  if(!batch)fail(404,'批量导入日志不存在');
  const rows=await all(db,`SELECT a.*, r.status AS current_status, r.version AS current_version, 0 AS can_restore
    FROM json_each(?,'$.ids') item
    JOIN audit_logs a ON a.entity_type='record' AND a.entity_id=item.value AND a.action='create'
    LEFT JOIN score_records r ON r.id=a.entity_id
    WHERE a.operated_at=? AND a.operator_id=? AND a.semester_id=?
    ORDER BY item.key`,[batch.after_data,batch.operated_at,batch.operator_id,batch.semester_id]);
  const summary={
    total:rows.length,
    validCount:rows.filter(r=>r.current_status==='valid'&&r.current_version===1).length,
    modifiedCount:rows.filter(r=>r.current_status==='valid'&&r.current_version>1).length,
    voidCount:rows.filter(r=>r.current_status==='void').length
  };
  return json({rows,summary});
}

async function logs(db, user, params) {
  admin(user); const wheres = [], args = [];
  for (const [key, column] of [['operator','operator_id'],['student','student_id'],['semester','semester_id']]) {
    if (params.get(key)) { wheres.push(key==='student'&&params.get('groupBatches')==='1'?'(student_id=? OR id IN (SELECT batch_log_id FROM batch_children WHERE student_id=?))':key==='semester'?'(semester_id=? OR semester_id IS NULL)':column+'=?'); args.push(params.get(key)); if(key==='student'&&params.get('groupBatches')==='1')args.push(params.get(key)); }
  }
  if (params.get('from')) { wheres.push('operated_at>=?'); args.push(date(params.get('from')) + 'T00:00:00+08:00'); args[args.length-1] = new Date(args.at(-1)).toISOString(); }
  if (params.get('to')) { const end = new Date(date(params.get('to')) + 'T00:00:00+08:00'); end.setUTCDate(end.getUTCDate()+1); wheres.push('operated_at<?'); args.push(end.toISOString()); }
  const grouped = params.get('groupBatches')==='1';
  const grouping = grouped ? `WITH batch_children AS (
    SELECT a.id, b.id AS batch_log_id, a.student_id FROM audit_logs b
    JOIN json_each(b.after_data,'$.ids') item
    JOIN audit_logs a ON a.entity_type='record' AND a.entity_id=item.value AND a.action='void'
      AND a.operated_at=b.operated_at AND a.operator_id=b.operator_id
      AND a.operation_reason=b.operation_reason AND a.semester_id=b.semester_id
    WHERE b.entity_type='score_batch_void'
    UNION ALL
    SELECT a.id, b.id AS batch_log_id, a.student_id FROM audit_logs b
    JOIN json_each(b.after_data,'$.ids') item
    JOIN audit_logs a ON a.entity_type='record' AND a.entity_id=item.value AND a.action='create'
      AND a.operated_at=b.operated_at AND a.operator_id=b.operator_id
      AND a.semester_id=b.semester_id
    WHERE b.entity_type='score_batch_import'
  ) ` : '';
  if(grouped)wheres.push('id NOT IN (SELECT id FROM batch_children)');
  const where = wheres.length ? ' WHERE ' + wheres.join(' AND ') : '';
  const page = Math.max(1, Math.min(100000, Number(params.get('page')) || 1));
  const logSource=`(SELECT id,entity_type,entity_id,semester_id,student_id,action,before_data,after_data,
      CASE WHEN entity_type='agent_batch' AND json_valid(after_data) AND json_extract(after_data,'$.operator.id') IS NOT NULL
        THEN json_extract(after_data,'$.operator.id') ELSE operator_id END AS operator_id,
      CASE WHEN entity_type='agent_batch' AND json_valid(after_data) AND json_extract(after_data,'$.operator.name') IS NOT NULL
        THEN json_extract(after_data,'$.operator.name') ELSE operator_name_snapshot END AS operator_name_snapshot,
      operation_reason,operated_at,request_id
    FROM effective_audit_logs UNION ALL
    SELECT id,'user' AS entity_type,target_id AS entity_id,NULL AS semester_id,
      student_id,'role' AS action,before_data,after_data,advisor_id AS operator_id,
      advisor_name AS operator_name_snapshot,operation_reason,operated_at,id AS request_id
    FROM cadre_management_logs) AS audit_logs`;
  const count = await first(db, grouping+'SELECT COUNT(*) AS n FROM '+logSource + where, args);
  const rows = await all(db, grouping+`SELECT audit_logs.*,
    CASE WHEN action='void' AND json_valid(after_data) THEN CASE
      WHEN entity_type='attendance' THEN EXISTS (
        SELECT 1 FROM attendance_records r WHERE r.id=audit_logs.entity_id
          AND r.status='void' AND r.version=json_extract(audit_logs.after_data,'$.version')
      )
      WHEN entity_type='record' THEN EXISTS (
        SELECT 1 FROM score_records r WHERE r.id=audit_logs.entity_id
          AND r.status='void' AND r.version=json_extract(audit_logs.after_data,'$.version')
          AND substr(r.submission_id,1,11)!='attendance:'
      )
      ELSE 0 END ELSE 0 END AS can_restore,
    CASE WHEN entity_type='score_batch_import' AND json_valid(after_data) THEN EXISTS (
      SELECT 1 FROM json_each(audit_logs.after_data,'$.ids') item
      JOIN score_records r ON r.id=item.value
      WHERE r.status='valid'
    ) ELSE 0 END AS can_undo
    FROM ${logSource}` + where + ' ORDER BY operated_at DESC,id LIMIT 100 OFFSET ?', [...args, (page - 1) * 100]);
  return { rows, count: count.n, page };
}

const feedbackRoutes=createFeedbackRoutes({stmt,first,fail,json,clean,body,now,uuid});
const developerFeedbackRoutes=createDeveloperFeedbackRoutes({stmt,first,fail,json,clean,body,now,uuid});
const advisorCadres=createAdvisorCadres({first,all,stmt,fail,json,body,clean,digest,now,offices:OFFICES});
const advisorAccess=createAdvisorAccess({first,all,stmt,fail,json,clean,hashPassword,verifyPassword,digest,sessionCookie,publicUser,passwordPolicy,body,now,hours,uuid,hex});
async function signTicket(secret, payloadText) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadText));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function verifyTicket(secret, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expected = await signTicket(secret, payloadB64);
  if (!equal(encoder.encode(sigB64), encoder.encode(expected))) return null;
  const jsonText = new TextDecoder().decode(Uint8Array.from(atob(payloadB64.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
  return JSON.parse(jsonText);
}
async function buildClassReportResponse(env, db, user, semesterId, format, { auditMode = 'direct' } = {}) {
  if (user.role === 'advisor') {
    if (format !== 'xlsx') fail(403, '导员账号仅可导出Excel表格');
  } else admin(user);
  if (!['xlsx', 'pdf'].includes(format)) fail(400, '请选择Excel或PDF');
  if (!env.CLASS_REPORT) fail(503, '当前服务未配置原表模板导出');
  const semester = await current(db, clean(semesterId, '学期ID', 80));
  const snapshot = await db.batch([
    stmt(db, 'SELECT student_id,student_no_snapshot AS student_no,name_snapshot AS name FROM semester_students WHERE semester_id=? ORDER BY student_no_snapshot', [semester.id]),
    stmt(db, "SELECT r.*,m.student_id FROM attendance_records r JOIN semester_students m ON m.id=r.semester_student_id WHERE m.semester_id=? AND r.status='valid' ORDER BY r.occurred_on,r.created_at,r.id", [semester.id]),
    stmt(db, "SELECT r.*,m.student_id,v.name AS reason_name FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id WHERE m.semester_id=? AND r.status='valid' ORDER BY r.occurred_on,r.created_at,r.id", [semester.id]),
    stmt(db, 'SELECT c.*,m.student_id FROM attendance_count_imports c JOIN semester_students m ON m.id=c.semester_student_id WHERE m.semester_id=?', [semester.id]),
    // 汇总与导出明细必须在同一事务内读取，避免并发记分造成误报。
    summaryStatement(db, user, semester)
  ]);
  const check = verifyConsistencySnapshot({
    students: snapshot[0].results,
    attendance: snapshot[1].results,
    scores: snapshot[2].results,
    attendanceCounts: snapshot[3].results,
    summaryRows: snapshot[4].results,
    baseTenths: semester.base_score_tenths
  });
  if (!check.ok) {
    console.error('CONSISTENCY_CHECK_FAILED', JSON.stringify({ semesterId: semester.id, issues: check.issues.slice(0, 10) }));
    fail(409, '检测到考勤与操行分统计存在不一致，已暂停导出，请管理员核对修订日志', { code: 'CONSISTENCY_ERROR', issues: check.issues.slice(0, 10) });
  }
  let bytes;
  try {
    bytes = await env.CLASS_REPORT({ format, classNumber: classNumber(user), semester, students: snapshot[0].results, attendance: snapshot[1].results, scores: snapshot[2].results, attendanceCounts: snapshot[3].results });
  } catch (error) {
    fail(503, error.message || '原表导出未完成，请重试');
  }
  if (auditMode === 'direct') {
    if (user.role === 'advisor') await advisorAccess.recordExport(env, user, semester.id, 'export_xlsx');
    else await audit(db, user, 'export', uuid(), 'export', null, { kind: 'original-template', format, classNumber: classNumber(user), semester: semester.id }, '按原表导出考勤操行分记录', null, semester.id).run();
  } else if (auditMode === 'link-download') {
    if (user.role === 'advisor') await advisorAccess.recordExport(env, user, semester.id, 'export_xlsx_link_downloaded');
    else await audit(db, user, 'export', uuid(), 'export_link_downloaded', null, { kind: 'original-template-link', format, classNumber: classNumber(user), semester: semester.id, actorRole: user.role }, '通过临时下载链接按原表导出考勤操行分记录', null, semester.id).run();
  }
  const name = encodeURIComponent(`软件技术${classNumber(user)}班考勤操行分记录表-${semester.name}.${format}`);
  return new Response(bytes, { headers: { 'Content-Type': format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${name}`, 'Cache-Control': 'no-store' } });
}

const permissionService=createPermissionService({stmt,first,all,fail,json,body,now,admin,classNumber});
const attendanceRoutes=createAttendanceHandlers({stmt,first,all,fail,json,current,writeSemester,staff,admin,clean,date:recordDate,body,freeReason,studentFilter,requirePermission:permissionService.requirePermission});
const aiRoutes=createAiRoutes({
  stmt,first,all,fail,json,clean,body,now,uuid,
  admin,staff,current,writeSemester,summary,classNumber,
  resolvePermissions:permissionService.resolvePermissions,
  requirePermission:permissionService.requirePermission,
  commitScoreItem:async({db,user,semester,item})=>{
    const pts=Number(item.scoreTenths)/10;
    return saveScorePlan(db,()=>prepareAddRecords(db,user,{
      semesterId:semester.id,memberIds:[item.memberId],date:item.date,
      reason:item.reason,points:pts,submissionId:'ai-'+uuid(),source:'AI智能登记',confirmDuplicate:true
    },semester));
  },
  commitAttendanceItem:async({db,user,semester,item})=>{
    const rawPeriods=Array.isArray(item.periods)?item.periods:[];
    const allInts=rawPeriods.length>0&&rawPeriods.every(n=>Number.isInteger(n)&&n>=1&&n<=30);
    const payload={
      semesterId:semester.id,memberIds:[item.memberId],date:item.date,
      kind:item.kind,
      ...(allInts?{periods:rawPeriods}:{timeText:rawPeriods.join('、')||String(item.periods||'')}),
      reason:item.reason||(item.kind==='leave'?'请假':''),
      ...(item.kind==='absent'?{lessonCount:Math.max(1,rawPeriods.length||1)}:{}),
      ...(item.kind==='late'?{deductionPoints:Number(item.deductionTenths||10)/10}:{}),
      submissionId:'ai-'+uuid(),confirmDuplicate:true
    };
    const plan=await attendanceRoutes.prepareAdd(db,user,payload,semester);
    if(plan.statements?.length)await db.batch(plan.statements);
    return plan;
  }
});
const conductNotice=createConductNotice({stmt,first,all,fail,json,body,current,writeSemester,admin,audit,validDate,now,uuid});
const agent=createAgentRoutes({
  stmt,first,all,fail,json,clean,date,body,digest,now,hours,uuid,hex,current,
  publicUser,semesterRows,roster,summary,records,attendance:attendanceRoutes,advisorAccount:advisorAccess.agentAccount,
  prepareAddRecords,prepareChangeRecord,recordWriter,staff,writeSemester,audit
});
async function route(request, env, identity) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
  if (!env.DB) fail(503, '尚未绑定D1数据库DB');
  if(path==='/api/agent/v1'||path.startsWith('/api/agent/v1/'))return agent.api(request,env,url);
  if (!['GET','POST'].includes(method)) fail(405, '不支持此请求方式');
  if (method === 'POST') {
    const origin = request.headers.get('origin');
    if (origin !== url.origin || request.headers.get('x-conduct-request') !== '1') fail(403, '请求来源校验失败，请从系统页面操作');
  }
  if (path === '/api/status' && method === 'GET') return json({ initialized: !!(await first(env.DB, 'SELECT id FROM users LIMIT 1')) });
  if (path === '/api/setup' && method === 'POST') return setup(request, env, await body(request));
  if(path==='/api/login'&&method==='POST'){
    const data=await body(request);
    return await advisorAccess.login(request,env,data)||login(request,env,data);
  }
  if (path === '/api/class-report-link' && method === 'GET') {
    const rawToken = String(url.searchParams.get('token') || '');
    const parts = rawToken.split('.');
    if (parts.length !== 2) fail(403, '下载链接已过期或无效，请重新生成');
    let parsed;
    try { parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); } catch { parsed = null; }
    if (!parsed || !parsed.exp || Date.now() > parsed.exp || parsed.format !== 'xlsx' || !parsed.sid || !['10002', '10001'].includes(parsed.classNumber)) fail(403, '下载链接已过期或无效，请重新生成');
    const targetDb = parsed.classNumber === '10002' ? env.DB_10002 : env.DB;
    if (!targetDb) fail(503, '所选班级的数据尚未配置');
    let tokenHash = '', targetUser = null;
    if (parsed.role === 'advisor') {
      const verified = await advisorAccess.authorizeReportLink(env, { sessionId: parsed.sid, userId: parsed.userId, classNumber: parsed.classNumber });
      if (!verified) fail(403, '账号状态或班级授权已变更，请重新生成下载链接');
      tokenHash = verified.tokenHash;
      targetUser = verified.user;
    } else {
      const sessionRow = await first(targetDb, 'SELECT token_hash,revoked_at,expires_at FROM sessions WHERE id=?', [parsed.sid]);
      if (!sessionRow || sessionRow.revoked_at || sessionRow.expires_at <= now()) fail(403, '下载链接已失效，请重新生成');
      tokenHash = sessionRow.token_hash;
      targetUser = await first(targetDb, "SELECT u.id,s.name,u.role,u.office_name,u.status FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=? AND u.status='enabled' AND u.role='admin'", [parsed.userId]);
      if (!targetUser) fail(403, '账号状态已变更，请重新生成下载链接');
      targetUser.classNumber = parsed.classNumber;
    }
    let payload;
    try { payload = await verifyTicket(tokenHash, rawToken); } catch { payload = null; }
    if (!payload || payload.role !== parsed.role || payload.userId !== parsed.userId || payload.classNumber !== parsed.classNumber || payload.format !== 'xlsx' || !payload.semesterId) fail(403, '下载链接校验失败，请重新生成');
    return buildClassReportResponse(env, targetDb, targetUser, payload.semesterId, 'xlsx', { auditMode: 'link-download' });
  }
  const isSecondClass = /(?:^|;\s*)conduct_session=10002\./.test(request.headers.get('cookie') || '');
  let db = isSecondClass ? env.DB_10002 : env.DB;
  const authenticate = async () => {
    const context=await advisorAccess.authenticate(request,env,url);
    if(context){db=context.db;identity.user=context.user;return context.user;}
    if (!db) fail(401, '请先登录');
    const user = await auth(request, db);
    identity.user={...user, classNumber: isSecondClass ? '10002' : '10001'};
    return identity.user;
  };
  if(path==='/api/bootstrap'&&method==='GET'){
    let user;
    try{user=await authenticate();}
    catch(error){
      if(!(error instanceof HttpError)||error.status!==401)throw error;
      return json({initialized:!!(await first(env.DB,'SELECT id FROM users LIMIT 1')),user:null});
    }
    if(user.must_change_password)return json({initialized:true,user:publicUser(user,env)});
    const semesters=await semesterRows(db);
    const semester=semesters.find(s=>s.id===url.searchParams.get('semester'))||semesters.find(s=>s.status==='current')||semesters[0];
    const initial=semester?await summary(db,user,semester.id,semester):null;
    if(initial&&user.role!=='student'&&!(await permissionService.resolvePermissions(db,user)).has('summary.view')){
      initial.rows=initial.rows.filter(row=>user.student_id&&row.student_id===user.student_id);
    }
    return json({initialized:true,user:publicUser(user,env),semesters,initial});
  }
  const user = await authenticate();
  if(user.role==='advisor'&&method==='POST'&&['/api/logout','/api/password'].includes(path)){
    return advisorAccess.ownAction(request,env,user,path);
  }
  if (path === '/api/me' && method === 'GET') return json({ user: publicUser(user,env) });
  if (path === '/api/logout' && method === 'POST') {
    await stmt(db, 'UPDATE sessions SET revoked_at=? WHERE id=?', [now(), user.session_id]).run();
    return json({ saved: true }, 200, { 'Set-Cookie': sessionCookie('', request, true) });
  }
  if (path === '/api/password' && method === 'POST') {
    const data = await body(request), password = passwordPolicy(data.newPassword);
    if (!(await verifyPassword(String(data.oldPassword || ''), user.password_hash))) fail(400, '原密码不正确');
    if (await verifyPassword(password, user.password_hash)) fail(400, '新密码不能与原密码相同');
    const token=(isSecondClass?'10002.':'')+hex(crypto.getRandomValues(new Uint8Array(32))),t=nextTime(user.updated_at);
    const statements=[
      stmt(db, 'UPDATE users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?', [await hashPassword(password), t, user.id]),
      stmt(db, 'UPDATE sessions SET revoked_at=? WHERE user_id=?', [t, user.id]),
      stmt(db, 'INSERT INTO sessions VALUES (?,?,?,?,?,NULL)', [uuid(),user.id,await digest(token),t,hours(12)]),
      audit(db, user, 'user', user.id, 'password_change', null, { passwordChanged: true }, '本人修改密码', user.student_id, null, t)
    ];
    if(await first(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_tokens'",[])){
      statements.push(stmt(db,"UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE account_type='class' AND account_id=? AND revoked_at IS NULL",[t,user.id]));
    }
    await db.batch(statements);
    return json({ saved: true, user: publicUser({...user,must_change_password:0},env) }, 200, { 'Set-Cookie': sessionCookie(token, request) });
  }
  if (user.must_change_password) fail(403, '请先修改初始密码', { code: 'MUST_CHANGE_PASSWORD' });
  if(path==='/api/agent-tokens')return agent.manageTokens(request,env,db,user,url);
  advisorAccess.authorize(request,user,path);
  if(path==='/api/permissions'||path.startsWith('/api/permissions/'))return permissionService.route({request,env,db,user,path});
  if(path==='/api/ai'||path.startsWith('/api/ai/'))return aiRoutes.route({request,env,db,user,path,url});
  if(path==='/api/feedback'||path.startsWith('/api/feedback/'))return feedbackRoutes(request,db,user,url);
  if(path==='/api/developer-feedback')return developerFeedbackRoutes(request,db,user,url,env);
  if(path==='/api/cadres'||path==='/api/cadres/history'||path==='/api/cadres/manage'){
    await permissionService.requirePermission(db,user,'cadre.manage','当前账号未开通班委管理权限');
  }
  if(user.role==='advisor'&&['/api/class-report','/api/class-report-link'].includes(path)){
    await permissionService.requirePermission(db,user,'summary.view','当前账号未开通数据查看权限');
  }
  if(path==='/api/cadres/manage'||path==='/api/cadres/history'||user.role==='advisor'&&path==='/api/cadres'){
    return advisorCadres({request,db,user,path,url});
  }
  if(path==='/api/conduct-notice')return conductNotice(request,db,user,url);
  if(path==='/api/cadres'&&method==='GET'){
    if(!canManageCadres(user))fail(403,'仅班长或副班长可以管理班委');
    return json({rows:await all(db,'SELECT u.id,u.student_id,u.role,u.office_name,u.status,s.student_no,s.name FROM users u JOIN students s ON s.id=u.student_id ORDER BY s.student_no',[])});
  }
  if (path === '/api/class-report-link' && method === 'POST') {
    const data = await body(request);
    if (user.role !== 'advisor') admin(user);
    const format = data.format === 'xlsx' ? 'xlsx' : fail(400, '链接下载仅支持 Excel 表格');
    const cls = classNumber(user);
    let tokenHash = '';
    if (user.role === 'advisor') {
      const verified = await advisorAccess.authorizeReportLink(env, { sessionId: user.session_id, userId: user.id, classNumber: cls });
      if (!verified) fail(403, '账号状态或班级授权已变更，请重新登录');
      tokenHash = verified.tokenHash;
    } else {
      const sessionRow = await first(db, 'SELECT token_hash FROM sessions WHERE id=? AND revoked_at IS NULL AND expires_at>?', [user.session_id, now()]);
      if (!sessionRow?.token_hash) fail(401, '登录状态已失效，请重新登录');
      tokenHash = sessionRow.token_hash;
    }
    const semester = await current(db, clean(data.semesterId, '学期ID', 80));
    const payloadJson = JSON.stringify({ sid: user.session_id, userId: user.id, role: user.role, classNumber: cls, semesterId: semester.id, format, exp: Date.now() + 300000 });
    const payloadB64 = btoa(unescape(encodeURIComponent(payloadJson))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const sig = await signTicket(tokenHash, payloadB64);
    const downloadUrl = `${url.origin}/api/class-report-link?token=${encodeURIComponent(payloadB64 + '.' + sig)}`;
    if (user.role === 'advisor') await advisorAccess.recordExport(env, user, semester.id, 'export_xlsx_link_issued');
    else await audit(db, user, 'export', uuid(), 'export_link_issued', null, { kind: 'original-template-link', format, classNumber: cls, semester: semester.id, actorRole: user.role }, '生成按原表导出临时下载链接', null, semester.id).run();
    return json({ url: downloadUrl, filename: `软件技术${cls}班考勤操行分记录表-${semester.name}.xlsx`, expiresInSeconds: 300 });
  }
  if(path==='/api/class-report'&&method==='POST'){
    const data=await body(request);
    return buildClassReportResponse(env, db, user, data.semesterId, data.format, { auditMode: 'direct' });
  }
  if (path==='/api/attendance'||path.startsWith('/api/attendance/'))return attendanceRoutes.route({request,db,user,path,url});
  if (path === '/api/semesters' && method === 'GET') return json({ rows: await semesterRows(db) });
  if(path==='/api/common-reasons'){
    staff(user);
    if(method==='GET')return json({rows:await all(db,commonQuery,[])});
    if(method==='POST')return saveCommonReason(db,user,await body(request));
  }
  if (path === '/api/reasons' && method === 'GET') {
    if (url.searchParams.get('history')==='1') { admin(user); return json({ rows: await all(db, "SELECT * FROM reason_versions WHERE reason_code NOT GLOB 'common:*' ORDER BY reason_code,version DESC", []) }); }
    return json({ rows: await all(db, reasonQuery, []) });
  }
  if (path === '/api/summary' && method === 'GET') {
    const data = await summary(db, user, url.searchParams.get('semester'));
    if (user.role !== 'student') {
      const perms = await permissionService.resolvePermissions(db, user);
      if (!perms.has('summary.view')) {
        data.rows = user.student_id ? data.rows.filter(r => r.student_id === user.student_id) : [];
      }
    }
    return json(data);
  }
  if (path === '/api/records' && method === 'GET') {
    const targetStudent = url.searchParams.get('student') || '';
    if (user.role !== 'student' && (!user.student_id || targetStudent !== user.student_id)) {
      await permissionService.requirePermission(db, user, 'score.view', '当前账号未开通查看全班操行分记录权限');
    }
    return json(await records(db, user, url.searchParams));
  }
  if (path === '/api/records' && method === 'POST') {
    const data=await body(request);
    let scoreTenths=null;
    if(Object.hasOwn(data,'points')&&Number.isFinite(Number(data.points)))scoreTenths=Math.round(Number(data.points)*10);
    else if(data.reasonId){const r=await scoreReason(db,String(data.reasonId));if(r)scoreTenths=r.score_tenths;}
    if(scoreTenths!==null&&scoreTenths!==0){
      await permissionService.requirePermission(db,user,scoreTenths>0?'score.plus':'score.minus',scoreTenths>0?'当前账号未开通操行分加分权限':'当前账号未开通操行分扣分权限');
    }
    const plan=await saveScorePlan(db,()=>prepareAddRecords(db,user,data));
    if(plan.alreadySaved)return json({saved:plan.alreadySaved,alreadySaved:true});
    return json({saved:plan.changes.length},201);
  }
  if (['/api/records/batch-import/preview','/api/records/batch-import'].includes(path)&&method==='POST'){
    const data=await body(request);
    const keys=await permissionService.resolvePermissions(db,user);
    if(Array.isArray(data.rows)&&data.rows.some(row=>!keys.has(Number(row?.points)>0?'score.plus':'score.minus'))){
      fail(403,'未开通对应的操行分登记权限');
    }
    return path.endsWith('/preview')?previewBatchImport(db,user,data):batchImportRecords(db,user,data);
  }
  const undoBatchMatch = /^\/api\/records\/batch-import\/([^/]+)\/undo$/.exec(path);
  if(undoBatchMatch||path==='/api/records/batch-void')await permissionService.requirePermission(db,user,'score.void','当前账号未开通作废权限');
  if (undoBatchMatch && method === 'GET') return undoBatchImport(db,user,clean(undoBatchMatch[1],'批次编号',64),null);
  if (undoBatchMatch && method === 'POST') return undoBatchImport(db, user, clean(undoBatchMatch[1], '批次编号', 64), (await body(request))??{});
  if (path === '/api/records/batch-void' && method === 'POST') return batchVoidRecords(db, user, await body(request));
  if (path.startsWith('/api/records/') && method === 'POST') {
    const data=await body(request);
    const permMap={update:'score.edit',void:'score.void',restore:'score.restore'};
    if(permMap[data.action])await permissionService.requirePermission(db,user,permMap[data.action],'当前账号未开通该操行分操作权限');
    const plan=await saveScorePlan(db,()=>prepareChangeRecord(db,user,path.split('/')[3],data));
    const result=plan.results.at(-1);
    if(!result.meta.changes)fail(409,'记录已被他人更新，请刷新后重试');
    return json({saved:true});
  }
  if (path === '/api/roster' && method === 'POST') return importRoster(db, user, await body(request));
  if (path === '/api/users' && method === 'GET') {
    admin(user); return json({ rows: await all(db, 'SELECT u.id,u.student_id,u.role,u.office_name,u.status,u.must_change_password,u.last_login_at,s.student_no,s.name FROM users u JOIN students s ON s.id=u.student_id ORDER BY s.student_no', []) });
  }
  if (path.startsWith('/api/users/') && method === 'POST') return manageUser(db, user, path.split('/')[3], await body(request));
  if (path === '/api/reasons' && method === 'POST') return publishReasons(db, user, await body(request));
  if (path === '/api/reasons/item' && method === 'POST') return saveReason(db, user, await body(request));
  if (path === '/api/semesters' && method === 'POST') return semesterAction(db, user, await body(request));
  if (path.startsWith('/api/logs/batch-void/') && method==='GET') return batchVoidLogDetails(db,user,clean(path.split('/')[4],'批次编号',80));
  if (path.startsWith('/api/logs/batch-import/') && method==='GET') return batchImportLogDetails(db,user,clean(path.split('/')[4],'批次编号',80));
  if (path === '/api/logs' && method === 'GET') return json(await logs(db, user, url.searchParams));
  if (path === '/api/export-log' && method === 'POST') {
    admin(user); const data = await body(request);
    await audit(db, user, 'export', uuid(), 'export', null, { kind: clean(data.kind, '导出类型', 30), filters: data.filters || {} }, '管理员导出').run(); return json({ saved: true });
  }
  if (path === '/api/backup' && method === 'POST') {
    admin(user);
    const tables = ['students','users','semesters','semester_students','reason_versions','score_records','attendance_records','audit_logs'];
    const hasCadreLogs=await first(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='cadre_management_logs'",[]);
    const includeCadreLogs=hasCadreLogs&&await first(db,'SELECT id FROM cadre_management_logs LIMIT 1',[]);
    const includeRecordOperators=await first(db,'SELECT entity_id FROM advisor_record_operators LIMIT 1',[]);
    const includeCountImports=await first(db,'SELECT id FROM attendance_count_imports LIMIT 1',[]);
    const includeFeedback=await first(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='feedback'",[]);
    const version=includeFeedback?11:includeCountImports?10:includeRecordOperators?9:includeCadreLogs?8:6;
    if(includeCadreLogs)tables.push('cadre_management_logs');
    if(includeRecordOperators)tables.push('advisor_record_operators');
    if(includeCountImports)tables.push('attendance_count_imports');
    if(includeFeedback)tables.push('feedback','feedback_events');
    await audit(db,user,'backup',uuid(),'backup',null,{version},'下载班级备份').run();
    // Only the listed class tables are included in the browser backup.
    const results = await db.batch(tables.map(name => stmt(db, 'SELECT * FROM '+name)));
    const payload = { format: 'class-10001-backup', version, exportedAt: now(), tables: Object.fromEntries(tables.map((name,i) => [name, results[i].results])) };
    const serialized = JSON.stringify(payload);
    return json({ ...payload, sha256: await digest(serialized) });
  }
  fail(404, '接口不存在');
}

function security(response, request, identity) {
  const headers = new Headers(response.headers);
  if(identity?.user){const u=identity.user;headers.set('X-Conduct-Role',encodeURIComponent(JSON.stringify({id:u.id,classNumber:classNumber(u),role:u.role,officeName:u.office_name||'',version:u.updated_at})));}
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (new URL(request.url).protocol === 'https:') headers.set('Strict-Transport-Security', 'max-age=31536000');
  if (new URL(request.url).pathname.startsWith('/api/')) headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, headers });
}
export default {
  async fetch(request, env) {
    let response;const identity={};
    try { response = await route(request, env, identity); }
    catch (e) {
      if (e instanceof HttpError) response = json({ error: e.message, ...e.extra }, e.status);
      else {
        const text = String(e?.message || e);
        console.error('SERVER_DIAGNOSTIC',JSON.stringify({method:request.method,path:new URL(request.url).pathname,errorName:e?.name||'Error',message:text.replace(/conduct_v1_[A-Za-z0-9_.-]+/g,'[REDACTED]').slice(0,500)}));
        const known = [
          ["free tier daily row read limit",503,'云端数据库今日免费读取额度已用完，每天北京时间08:00重置，请稍后再试。',{code:'D1_READ_LIMIT'}],
          ["free tier daily row write limit",503,'云端数据库今日免费写入额度已用完，每天北京时间08:00重置，请稍后再试。',{code:'D1_WRITE_LIMIT'}],
          ['STALE_CADRE',409,'班干职位已被更新，请刷新后重新设置',{}],
          ['STALE_ATTENDANCE',409,'考勤已被他人修改，请刷新后重试',{}],
          ['integer overflow',409,'记分记录已变化，请重新预览或提交核对',{}],
          ['STALE_RECORD',409,'记录已被他人修改，请刷新后重试',{}],
          ['ATTENDANCE_DUPLICATE',409,'同一学生当天已有相同类型和时间说明的考勤，请核对是否继续。',{code:'ATTENDANCE_DUPLICATE'}],
          ['attendance_records.duplicate_confirmed',409,'同一学生当天已有相同类型和时间说明的考勤，请核对是否继续。',{code:'ATTENDANCE_DUPLICATE'}],
          ['INVALID_ATTENDANCE',400,'考勤内容或时间说明无效，请检查后重试',{}],
          ['DUPLICATE',409,'已有相同事项，请核对后确认继续', {code:'DUPLICATE'}],
          ['STANDARD_CHANGED',409,'分值标准已更新，请刷新并重新选择事由',{}],
          ['SEMESTER_OR_DATE',409,'学期已归档或日期不在当前学期范围内',{}],
          ['SEMESTER_ARCHIVED',409,'旧学期已归档，只能查看',{}],
          ['FORBIDDEN',403,'账号权限已变更，请重新登录',{}],
          ['ROSTER_FULL',409,'本学期名单已经达到47人，请刷新核对',{}],
          ['UNIQUE constraint',409,'数据已被其他操作更新或已存在，请刷新后重试',{}],
          ['no such table: agent_',503,'接入令牌功能需要先执行 agent-api-schema.sql',{}],
          ['no such table',503,'数据库尚未初始化，请先执行schema.sql',{}]
        ].find(([key]) => text.includes(key));
        response = known ? json({ error: known[2], ...known[3] }, known[1],known[3]?.code?.startsWith('D1_')?{'Retry-After':String(Math.ceil((new Date().setUTCHours(24,0,0,0)-Date.now())/1000))}:{}) : json({ error: '保存或读取失败，数据未确认保存，请稍后重试', code:'SERVER_ERROR' }, 500);
      }
    }
    return security(response, request, identity);
  }
};
