import {canRegisterAny,canRegisterItem} from '../public/permissions.js';
// DeepSeek AI 服务：各班班长独立接入、按人自定义 Token 额度、智能登记预览与人工确认、数据分析及 7 天对话历史。

const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
const ALLOWED_MODELS = new Set(['deepseek-chat', 'deepseek-reasoner']);
const HISTORY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const AI_TABLE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS ai_config (
    id TEXT PRIMARY KEY CHECK(id='default'),
    provider TEXT NOT NULL DEFAULT 'deepseek',
    api_key_enc TEXT NOT NULL DEFAULT '',
    api_key_mask TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT 'deepseek-chat',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_user_quotas (
    user_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    token_limit INTEGER NOT NULL DEFAULT 0,
    tokens_used INTEGER NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_usage_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_user_time ON ai_usage_logs(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_time ON ai_usage_logs(created_at)`,
  `CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_conv_user_updated ON ai_conversations(user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS ai_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('user','assistant')),
    content TEXT NOT NULL,
    tokens INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_msg_conv_time ON ai_messages(conversation_id, created_at)`
];

const ensuredDbs = new WeakSet();

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function fromBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveAesKey(secretSeed) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secretSeed));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptApiKey(plain, seed) {
  const key = await deriveAesKey(seed);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
  return `v1:${toBase64(iv)}:${toBase64(ct)}`;
}

async function decryptApiKey(enc, seed) {
  if (!enc || !enc.startsWith('v1:')) return '';
  const [, ivB64, ctB64] = enc.split(':');
  const key = await deriveAesKey(seed);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(ivB64) }, key, fromBase64(ctB64));
  return new TextDecoder().decode(plain);
}

function maskApiKey(key) {
  const trimmed = String(key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••' + trimmed.slice(-2);
  return trimmed.slice(0, 3) + '••••••••••••' + trimmed.slice(-4);
}

function todayBeijing() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function roundHalfPoints(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return null;
  const tenths = Math.round(num * 10);
  if (tenths % 5 !== 0) return Math.round(tenths / 5) * 5;
  return tenths;
}

export function createAiRoutes({
  stmt, first, all, fail, json, clean, body, now, uuid,
  admin, staff, current, writeSemester, summary, classNumber,
  commitScoreItem, commitAttendanceItem, resolvePermissions, requirePermission
}) {
  async function ensureTables(db) {
    if (ensuredDbs.has(db)) return;
    await db.batch(AI_TABLE_STATEMENTS.map(sql => stmt(db, sql, [])));
    ensuredDbs.add(db);
  }

  function keySeed(env, user) {
    return `${env.AI_KEY_SECRET || env.SESSION_SECRET || 'yunbanji-ai-secret-v1'}:${classNumber(user)}`;
  }

  async function pruneExpiredHistory(db) {
    const cutoff = new Date(Date.now() - HISTORY_RETENTION_MS).toISOString();
    await db.batch([
      stmt(db, 'DELETE FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE updated_at < ?)', [cutoff]),
      stmt(db, 'DELETE FROM ai_conversations WHERE updated_at < ?', [cutoff])
    ]);
  }

  async function loadConfig(db) {
    return first(db, "SELECT * FROM ai_config WHERE id='default'", []);
  }

  async function loadQuota(db, userId) {
    const row = await first(db, 'SELECT * FROM ai_user_quotas WHERE user_id=?', [userId]);
    if (!row) return { enabled: 0, token_limit: 0, tokens_used: 0, request_count: 0 };
    return row;
  }

  async function requireAiAccess(env, db, user, { needWrite = false } = {}) {
    if (user.role === 'advisor') fail(403, '导员账号不支持使用 AI 功能');
    if (needWrite) staff(user);
    const cfg = await loadConfig(db);
    if (!cfg || !cfg.api_key_enc || !cfg.enabled) {
      fail(403, '本班尚未接入或已暂停 DeepSeek AI 服务，请联系班长配置');
    }
    const quota = await loadQuota(db, user.id);
    if (!quota.enabled) {
      fail(403, '你的账号暂未开通 AI 使用权限，请联系班长开启');
    }
    const remaining = Math.max(0, Number(quota.token_limit || 0) - Number(quota.tokens_used || 0));
    if (remaining <= 0) {
      fail(403, '你的 AI Token 额度已用完，请联系班长增加额度');
    }
    const apiKey = await decryptApiKey(cfg.api_key_enc, keySeed(env, user));
    if (!apiKey) fail(500, 'AI 密钥解析失败，请班长重新保存 API Key');
    return { cfg, quota, remaining, apiKey };
  }

  async function callDeepSeek(env, { apiKey, model, messages, jsonMode = false, maxTokens = 1600, temperature = 0.3 }) {
    const fetcher = env.AI_FETCH || fetch;
    const payload = {
      model: ALLOWED_MODELS.has(model) ? model : 'deepseek-chat',
      messages,
      max_tokens: maxTokens,
      temperature
    };
    if (jsonMode && payload.model === 'deepseek-chat') {
      payload.response_format = { type: 'json_object' };
    }
    const response = await fetcher(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!response.ok) {
      const detail = data?.error?.message || text.slice(0, 120) || `HTTP ${response.status}`;
      fail(502, `DeepSeek 服务调用失败：${detail}`);
    }
    const content = data?.choices?.[0]?.message?.content || '';
    const usage = data?.usage || {};
    const promptTokens = Number(usage.prompt_tokens) || 0;
    const completionTokens = Number(usage.completion_tokens) || 0;
    const totalTokens = Number(usage.total_tokens) || (promptTokens + completionTokens) || Math.max(1, Math.ceil((content.length + 100) / 2));
    return { content, promptTokens, completionTokens, totalTokens, model: payload.model };
  }

  async function recordUsage(db, userId, mode, result) {
    const t = now();
    await db.batch([
      stmt(db, `INSERT INTO ai_user_quotas (user_id,enabled,token_limit,tokens_used,request_count,updated_by,updated_at)
        VALUES (?,1,0,?,1,?,?)
        ON CONFLICT(user_id) DO UPDATE SET
          tokens_used = tokens_used + excluded.tokens_used,
          request_count = request_count + 1,
          updated_at = excluded.updated_at`, [userId, result.totalTokens, userId, t]),
      stmt(db, 'INSERT INTO ai_usage_logs VALUES (?,?,?,?,?,?,?,?)', [
        uuid(), userId, mode, result.model, result.promptTokens, result.completionTokens, result.totalTokens, t
      ])
    ]);
  }

  async function route({ request, env, db, user, path, url }) {
    await ensureTables(db);
    const method = request.method;

    // 1. 当前用户 AI 状态与剩余额度
    if (path === '/api/ai/me' && method === 'GET') {
      if (user.role === 'advisor') {
        return json({ configured: false, enabled: false, canUse: false, canParse: false, canBatch: false, tokenLimit: 0, tokensUsed: 0, remaining: 0, requestCount: 0, historyRetentionDays: 7 });
      }
      const cfg = await loadConfig(db);
      const configured = Boolean(cfg && cfg.api_key_enc && cfg.enabled);
      const quota = await loadQuota(db, user.id);
      const perms = resolvePermissions ? await resolvePermissions(db, user) : new Set(['ai.register', 'ai.batch', 'ai.query', 'ai.analysis', 'ai.report']);
      const tokenLimit = Number(quota.token_limit || 0);
      const tokensUsed = Number(quota.tokens_used || 0);
      const remaining = Math.max(0, tokenLimit - tokensUsed);
      const enabled = Boolean(quota.enabled);
      const hasChatPerm = perms.has('ai.query') || perms.has('ai.analysis') || perms.has('ai.report');
      const canUse = configured && enabled && hasChatPerm;
      const canParse = configured && enabled && ['admin', 'cadre'].includes(user.role) && perms.has('ai.register') && canRegisterAny(perms);
      const canBatch = canParse && perms.has('ai.batch');
      return json({
        configured,
        enabled,
        canUse,
        canParse,
        canBatch,
        model: cfg?.model || 'deepseek-chat',
        tokenLimit,
        tokensUsed,
        remaining,
        requestCount: Number(quota.request_count || 0),
        historyRetentionDays: 7
      });
    }

    // 2. 班长：读取本班 DeepSeek 配置与统计
    if (path === '/api/ai/config' && method === 'GET') {
      admin(user);
      const cfg = await loadConfig(db);
      const monthStart = todayBeijing().slice(0, 7) + '-01T00:00:00.000Z';
      const [userStats, totalStats, monthStats] = await Promise.all([
        first(db, `SELECT
          (SELECT COUNT(*) FROM users WHERE status='enabled') AS total_users,
          (SELECT COUNT(*) FROM ai_user_quotas q JOIN users u ON u.id=q.user_id WHERE u.status='enabled' AND q.enabled=1) AS enabled_users`, []),
        first(db, 'SELECT COUNT(*) AS requests, COALESCE(SUM(total_tokens),0) AS tokens FROM ai_usage_logs', []),
        first(db, 'SELECT COUNT(*) AS requests, COALESCE(SUM(total_tokens),0) AS tokens FROM ai_usage_logs WHERE created_at>=?', [monthStart])
      ]);
      return json({
        provider: 'deepseek',
        classNumber: classNumber(user),
        configured: Boolean(cfg?.api_key_enc),
        enabled: cfg ? Boolean(cfg.enabled) : true,
        model: cfg?.model || 'deepseek-chat',
        apiKeyMask: cfg?.api_key_mask || '',
        updatedAt: cfg?.updated_at || null,
        stats: {
          totalUsers: Number(userStats?.total_users || 0),
          enabledUsers: Number(userStats?.enabled_users || 0),
          totalRequests: Number(totalStats?.requests || 0),
          totalTokensUsed: Number(totalStats?.tokens || 0),
          monthRequests: Number(monthStats?.requests || 0),
          monthTokensUsed: Number(monthStats?.tokens || 0)
        }
      });
    }

    // 3. 班长：保存本班 DeepSeek 独立配置
    if (path === '/api/ai/config' && method === 'POST') {
      admin(user);
      const data = await body(request);
      const existing = await loadConfig(db);
      const rawKey = typeof data.apiKey === 'string' ? data.apiKey.trim() : '';
      const model = ALLOWED_MODELS.has(data.model) ? data.model : (existing?.model || 'deepseek-chat');
      const enabled = data.enabled === undefined ? (existing ? Number(existing.enabled) : 1) : (data.enabled ? 1 : 0);
      let apiKeyEnc = existing?.api_key_enc || '';
      let apiKeyMask = existing?.api_key_mask || '';
      if (rawKey) {
        if (rawKey.length < 8 || rawKey.length > 200) fail(400, 'DeepSeek API Key 格式无效');
        apiKeyEnc = await encryptApiKey(rawKey, keySeed(env, user));
        apiKeyMask = maskApiKey(rawKey);
      }
      if (!apiKeyEnc && !data.clearKey) fail(400, '请填写本班的 DeepSeek API Key');
      if (data.clearKey) { apiKeyEnc = ''; apiKeyMask = ''; }
      const t = now();
      const statements = [
        stmt(db, `INSERT INTO ai_config (id,provider,api_key_enc,api_key_mask,model,enabled,updated_by,updated_at)
          VALUES ('default','deepseek',?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET
            api_key_enc=excluded.api_key_enc,
            api_key_mask=excluded.api_key_mask,
            model=excluded.model,
            enabled=excluded.enabled,
            updated_by=excluded.updated_by,
            updated_at=excluded.updated_at`, [apiKeyEnc, apiKeyMask, model, enabled, user.id, t])
      ];
      // 首次接入时自动为班长本人开通默认额度，后续可自由修改
      if (apiKeyEnc) {
        const ownQuota = await first(db, 'SELECT user_id FROM ai_user_quotas WHERE user_id=?', [user.id]);
        if (!ownQuota) {
          statements.push(stmt(db, 'INSERT INTO ai_user_quotas VALUES (?,1,500000,0,0,?,?)', [user.id, user.id, t]));
        }
      }
      await db.batch(statements);
      return json({ saved: true, configured: Boolean(apiKeyEnc), apiKeyMask, model, enabled: Boolean(enabled) });
    }

    // 4. 班长：测试 DeepSeek 连通性
    if (path === '/api/ai/config/test' && method === 'POST') {
      admin(user);
      const data = await body(request);
      const existing = await loadConfig(db);
      let apiKey = typeof data.apiKey === 'string' && data.apiKey.trim() ? data.apiKey.trim() : '';
      if (!apiKey && existing?.api_key_enc) apiKey = await decryptApiKey(existing.api_key_enc, keySeed(env, user));
      if (!apiKey) fail(400, '请先输入或保存 DeepSeek API Key');
      const model = ALLOWED_MODELS.has(data.model) ? data.model : (existing?.model || 'deepseek-chat');
      const started = Date.now();
      const res = await callDeepSeek(env, {
        apiKey,
        model,
        messages: [{ role: 'user', content: '回复OK' }],
        maxTokens: 8,
        temperature: 0
      });
      return json({ ok: true, model: res.model, latencyMs: Date.now() - started });
    }

    // 5. 班长：获取本班成员 AI 开关、自由分配额度及用量统计
    if (path === '/api/ai/quotas' && method === 'GET') {
      admin(user);
      const rows = await all(db, `SELECT u.id AS user_id, u.role, u.office_name, s.student_no, s.name,
        COALESCE(q.enabled, 0) AS enabled,
        COALESCE(q.token_limit, 0) AS token_limit,
        COALESCE(q.tokens_used, 0) AS tokens_used,
        COALESCE(q.request_count, 0) AS request_count
        FROM users u
        JOIN students s ON s.id = u.student_id
        LEFT JOIN ai_user_quotas q ON q.user_id = u.id
        WHERE u.status = 'enabled'
        ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'cadre' THEN 1 ELSE 2 END, s.student_no`, []);
      return json({
        rows: rows.map(r => ({
          userId: r.user_id,
          studentNo: r.student_no,
          name: r.name,
          role: r.role,
          officeName: r.office_name || '',
          enabled: Boolean(r.enabled),
          tokenLimit: Number(r.token_limit || 0),
          tokensUsed: Number(r.tokens_used || 0),
          remaining: Math.max(0, Number(r.token_limit || 0) - Number(r.tokens_used || 0)),
          requestCount: Number(r.request_count || 0)
        }))
      });
    }

    // 6. 班长：个人开关、自定义 Token 额度与批量管理
    if (path === '/api/ai/quotas' && method === 'POST') {
      admin(user);
      const data = await body(request);
      const ids = Array.isArray(data.userIds)
        ? [...new Set(data.userIds.map(v => String(v || '').trim()).filter(Boolean))]
        : (data.userId ? [String(data.userId).trim()] : []);
      if (!ids.length) fail(400, '请选择至少一名班级成员');
      if (ids.length > 200) fail(400, '单次批量操作不能超过 200 人');

      const hasEnabled = data.enabled !== undefined;
      const hasLimit = data.tokenLimit !== undefined && data.tokenLimit !== '';
      const resetUsed = Boolean(data.resetUsed);
      if (!hasEnabled && !hasLimit && !resetUsed) fail(400, '请指定要调整的开关或 Token 额度');

      let limitVal = null;
      if (hasLimit) {
        limitVal = Math.floor(Number(data.tokenLimit));
        if (!Number.isFinite(limitVal) || limitVal < 0 || limitVal > 100000000) {
          fail(400, 'Token 额度必须为 0 至 100,000,000 之间的整数');
        }
      }
      const enabledVal = hasEnabled ? (data.enabled ? 1 : 0) : null;
      const t = now();

      // 校验目标用户均属于本班
      const existingUsers = await all(db, `SELECT id FROM users WHERE status='enabled' AND id IN (${ids.map(() => '?').join(',')})`, ids);
      const validIds = new Set(existingUsers.map(r => r.id));
      const targets = ids.filter(id => validIds.has(id));
      if (!targets.length) fail(404, '未找到有效的班级成员');

      const statements = [];
      for (const targetId of targets) {
        const cur = await loadQuota(db, targetId);
        const nextEnabled = enabledVal === null ? Number(cur.enabled || 0) : enabledVal;
        const nextLimit = limitVal === null ? Number(cur.token_limit || 0) : limitVal;
        const nextUsed = resetUsed ? 0 : Number(cur.tokens_used || 0);
        const nextCount = resetUsed ? 0 : Number(cur.request_count || 0);
        statements.push(stmt(db, `INSERT INTO ai_user_quotas (user_id,enabled,token_limit,tokens_used,request_count,updated_by,updated_at)
          VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET
            enabled=excluded.enabled,
            token_limit=excluded.token_limit,
            tokens_used=excluded.tokens_used,
            request_count=excluded.request_count,
            updated_by=excluded.updated_by,
            updated_at=excluded.updated_at`, [targetId, nextEnabled, nextLimit, nextUsed, nextCount, user.id, t]));
      }
      await db.batch(statements);
      return json({ saved: true, updated: targets.length });
    }

    // 7. AI 智能登记：自然语言解析（仅返回预览，绝不自动入库）
    if (path === '/api/ai/parse-entry' && method === 'POST') {
      if (requirePermission) await requirePermission(db, user, 'ai.register', '当前账号未开通 AI 登记权限');
      if(resolvePermissions&&!canRegisterAny(await resolvePermissions(db,user)))fail(403,'请先开通考勤或操行分登记权限');
      const { cfg, quota, apiKey } = await requireAiAccess(env, db, user, { needWrite: true });
      const data = await body(request);
      const text = clean(data.text, '登记描述', 2000);
      const semester = await current(db, data.semesterId ? clean(data.semesterId, '学期ID', 80) : null);
      writeSemester(semester);

      const [members, commonReasons] = await Promise.all([
        all(db, 'SELECT id AS semester_student_id, student_id, student_no_snapshot AS student_no, name_snapshot AS name FROM semester_students WHERE semester_id=? ORDER BY student_no_snapshot', [semester.id]),
        all(db, "SELECT name, score_tenths FROM reason_versions WHERE enabled=1 AND reason_code GLOB 'common:*' ORDER BY name", [])
      ]);
      const today = todayBeijing();
      const systemPrompt = [
        '你是高校班级考勤与操行分系统的结构化解析助手。',
        `今天日期是 ${today}。请把用户输入解析为 JSON 对象：{"items": [...]}。`,
        '每条 item 只能是考勤(type="attendance")或操行分(type="score")：',
        '- 考勤字段：{ "type": "attendance", "studentName": "姓名", "studentNo": "学号(可选)", "date": "YYYY-MM-DD", "kind": "leave"|"absent"|"late", "periods": [1,2] 或 "晚自习", "reason": "事由" }',
        '- 操行分字段：{ "type": "score", "studentName": "姓名", "studentNo": "学号(可选)", "date": "YYYY-MM-DD", "reason": "事由", "points": 0.5的倍数(加分为正、扣分为负) }',
        '规则：',
        '1. 如果一句话提到多人，拆成多条 item，每人一条。',
        '2. 旷课按每小节自动扣2分，periods 优先用整数数组如 [3,4]，晚自习用 ["晚自习"] 或 "晚自习"。',
        '3. 操行分分值必须是 0.5 的倍数。',
        '4. 只返回合法 JSON，不要附加任何解释或 Markdown 代码块。',
        '本班学生名单：' + members.map(m => `${m.name}(${m.student_no})`).join('、'),
        commonReasons.length ? ('常用事由参考：' + commonReasons.map(r => `${r.name}(${(r.score_tenths / 10).toFixed(1)}分)`).join('、')) : ''
      ].filter(Boolean).join('\n');

      const aiResult = await callDeepSeek(env, {
        apiKey,
        model: cfg.model || 'deepseek-chat',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: text }
        ],
        jsonMode: true,
        maxTokens: 1600,
        temperature: 0.1
      });
      await recordUsage(db, user.id, 'parse', aiResult);

      // 解析并严格校验每一项
      let parsedObj = null;
      const rawContent = aiResult.content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      try { parsedObj = JSON.parse(rawContent); } catch {
        const match = rawContent.match(/\{[\s\S]*\}/);
        if (match) { try { parsedObj = JSON.parse(match[0]); } catch {} }
      }
      const rawItems = Array.isArray(parsedObj?.items) ? parsedObj.items : [];
      const byNo = new Map(members.map(m => [m.student_no, m]));
      const byName = new Map();
      for (const m of members) {
        if (!byName.has(m.name)) byName.set(m.name, []);
        byName.get(m.name).push(m);
      }

      const items = rawItems.slice(0, 50).map((raw, idx) => {
        const warnings = [];
        let matched = null;
        if (raw.studentNo && byNo.has(String(raw.studentNo).trim())) {
          matched = byNo.get(String(raw.studentNo).trim());
        } else if (raw.studentName) {
          const candidates = byName.get(String(raw.studentName).trim()) || [];
          if (candidates.length === 1) matched = candidates[0];
          else if (candidates.length > 1) warnings.push(`存在 ${candidates.length} 名同名学生，请手动确认学号`);
          else warnings.push(`未在本班名单中找到「${String(raw.studentName).trim()}」`);
        } else {
          warnings.push('缺少学生姓名');
        }
        const occurredOn = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || '')) ? String(raw.date) : today;
        if (raw.type === 'attendance') {
          const kind = ['leave', 'absent', 'late'].includes(raw.kind) ? raw.kind : 'leave';
          let periods = [];
          if (Array.isArray(raw.periods)) {
            periods = raw.periods.map(p => String(p).trim()).filter(Boolean);
          } else if (typeof raw.periods === 'string' && raw.periods.trim()) {
            periods = raw.periods.split(/[,，、\s]+/).filter(Boolean);
          }
          if (!periods.length) periods = ['1'];
          const numericPeriods = periods.map(p => Number(p)).filter(n => Number.isInteger(n) && n >= 1 && n <= 12);
          const deductionTenths = kind === 'absent' ? (Math.max(1, numericPeriods.length || periods.length) * 20) : (kind === 'late' ? 10 : 0);
          return {
            index: idx,
            type: 'attendance',
            memberId: matched?.semester_student_id || '',
            studentId: matched?.student_id || '',
            studentNo: matched?.student_no || '',
            studentName: matched?.name || String(raw.studentName || ''),
            date: occurredOn,
            kind,
            periods: numericPeriods.length ? numericPeriods : periods,
            reason: String(raw.reason || (kind === 'leave' ? '请假' : kind === 'absent' ? '旷课' : '迟到')).slice(0, 80),
            deductionTenths,
            warnings,
            checked: warnings.length === 0
          };
        }
        const tenths = roundHalfPoints(raw.points);
        if (tenths === null) warnings.push('分值无效或为 0，已跳过默认勾选');
        return {
          index: idx,
          type: 'score',
          memberId: matched?.semester_student_id || '',
          studentId: matched?.student_id || '',
          studentNo: matched?.student_no || '',
          studentName: matched?.name || String(raw.studentName || ''),
          date: occurredOn,
          reason: String(raw.reason || '日常表现').slice(0, 80),
          scoreTenths: tenths ?? 5,
          warnings,
          checked: warnings.length === 0
        };
      });

      const nextUsed = Number(quota.tokens_used || 0) + aiResult.totalTokens;
      return json({
        semesterId: semester.id,
        items,
        tokensUsed: aiResult.totalTokens,
        remaining: Math.max(0, Number(quota.token_limit || 0) - nextUsed)
      });
    }

    // 8. AI 智能登记：人工核对确认后正式提交入库
    if (path === '/api/ai/commit-entry' && method === 'POST') {
      if (user.role === 'advisor') fail(403, '导员账号不支持使用 AI 功能');
      staff(user);
      if (requirePermission) await requirePermission(db, user, 'ai.register', '当前账号未开通 AI 登记权限');
      const data = await body(request);
      const semester = await current(db, data.semesterId ? clean(data.semesterId, '学期ID', 80) : null);
      writeSemester(semester);
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length) fail(400, '请至少勾选一条需要提交的记录');
      if (items.length > 50) fail(400, '单次确认提交不能超过 50 条');
      if(resolvePermissions){
        const grants=await resolvePermissions(db,user);
        if(items.some(item=>!canRegisterItem(grants,item)))fail(403,'存在未开通权限的登记项目，请重新核对');
      }
      if (items.length > 1 && requirePermission) await requirePermission(db, user, 'ai.batch', '当前账号未开通 AI 批量登记权限');

      let savedCount = 0;
      const errors = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        try {
          if (item.type === 'attendance') {
            await commitAttendanceItem({ db, user, semester, item });
            savedCount++;
          } else if (item.type === 'score') {
            await commitScoreItem({ db, user, semester, item });
            savedCount++;
          } else {
            errors.push(`第 ${i + 1} 条类型无效`);
          }
        } catch (err) {
          errors.push(`第 ${i + 1} 条（${item.studentName || '未知'}）：${err.message || '提交失败'}`);
        }
      }
      if (!savedCount && errors.length) fail(400, errors[0], { errors });
      return json({ saved: savedCount, errors });
    }

    // 9. 7 天对话历史：列表 / 详情 / 删除
    if (path === '/api/ai/conversations' && method === 'GET') {
      await pruneExpiredHistory(db);
      const rows = await all(db, 'SELECT id, title, created_at, updated_at FROM ai_conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 30', [user.id]);
      return json({ rows, retentionDays: 7 });
    }
    const convMatch = path.match(/^\/api\/ai\/conversations\/([^/]+)$/);
    if (convMatch) {
      await pruneExpiredHistory(db);
      const convId = decodeURIComponent(convMatch[1]);
      const conv = await first(db, 'SELECT * FROM ai_conversations WHERE id=? AND user_id=?', [convId, user.id]);
      if (!conv) fail(404, '对话不存在或已超过 7 天自动清理');
      if (method === 'GET') {
        const messages = await all(db, 'SELECT id, role, content, tokens, created_at FROM ai_messages WHERE conversation_id=? ORDER BY created_at, rowid', [convId]);
        return json({ conversation: conv, messages });
      }
      if (method === 'POST' && url.searchParams.get('action') === 'delete') {
        await db.batch([
          stmt(db, 'DELETE FROM ai_messages WHERE conversation_id=?', [convId]),
          stmt(db, 'DELETE FROM ai_conversations WHERE id=? AND user_id=?', [convId, user.id])
        ]);
        return json({ deleted: true });
      }
    }

    // 10. AI 数据分析 / 周报 / 月报 / 自定义报告对话
    if (path === '/api/ai/chat' && method === 'POST') {
      const { cfg, quota, apiKey } = await requireAiAccess(env, db, user);
      await pruneExpiredHistory(db);
      const data = await body(request);
      const userMessage = clean(data.message, '提问内容', 2000);
      const reportType = ['weekly', 'monthly', 'custom', 'chat'].includes(data.reportType) ? data.reportType : 'chat';
      if (resolvePermissions) {
        const perms = await resolvePermissions(db, user);
        if (['weekly', 'monthly', 'custom'].includes(reportType)) {
          if (!perms.has('ai.report')) fail(403, '当前账号未开通 AI 报告权限');
        } else if (user.role === 'student') {
          if (!perms.has('ai.analysis')) fail(403, '当前账号未开通 AI 分析权限');
        } else if (!perms.has('ai.query') && !perms.has('ai.analysis')) {
          fail(403, '当前账号未开通 AI 查询或分析权限');
        }
      }
      const semester = await current(db, data.semesterId ? clean(data.semesterId, '学期ID', 80) : null);

      // 按角色准备真实业务数据上下文（学生仅限本人，班委/班长/导员可看本班）
      const summaryData = await summary(db, user, semester.id, semester);
      const personalOnly=user.role==='student'||(resolvePermissions&&!(await resolvePermissions(db,user)).has('summary.view'));
      const rows = personalOnly ? summaryData.rows.filter(r=>r.student_id===user.student_id) : summaryData.rows;
      const baseTenths = Number(semester.base_score_tenths || 2900);
      let contextText = '';
      if (personalOnly) {
        const own = rows.find(r => r.student_id === user.student_id) || rows[0];
        const recentScores = await all(db, `SELECT r.occurred_on, r.score_tenths, v.name AS reason_name
          FROM score_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id
          WHERE m.semester_id=? AND m.student_id=? AND r.status='valid' ORDER BY r.occurred_on DESC LIMIT 25`, [semester.id, user.student_id]);
        contextText = [
          `角色：学生本人（${user.name}），班级：软件技术 ${classNumber(user)} 班，学期：${semester.name}，基础分：${(baseTenths / 10).toFixed(1)}`,
          own ? `本人汇总：最终得分 ${(own.total / 10).toFixed(1)}，加分 +${(own.plus / 10).toFixed(1)}，扣分 -${(own.minus / 10).toFixed(1)}，请假 ${own.leave_count} 次，旷课 ${own.absent_count} 小节，迟到 ${own.late_count} 次` : '暂无本人汇总数据',
          '近期操行分明细：' + (recentScores.map(s => `${s.occurred_on} ${s.reason_name} ${(s.score_tenths > 0 ? '+' : '') + (s.score_tenths / 10).toFixed(1)}`).join('；') || '暂无')
        ].join('\n');
      } else {
        const totalStudents = rows.length;
        const avg = totalStudents ? (rows.reduce((a, r) => a + Number(r.total), 0) / totalStudents / 10).toFixed(1) : '0.0';
        const totalPlus = (rows.reduce((a, r) => a + Number(r.plus), 0) / 10).toFixed(1);
        const totalMinus = (rows.reduce((a, r) => a + Number(r.minus), 0) / 10).toFixed(1);
        const totalLeave = rows.reduce((a, r) => a + Number(r.leave_count || 0), 0);
        const totalAbsent = rows.reduce((a, r) => a + Number(r.absent_count || 0), 0);
        const totalLate = rows.reduce((a, r) => a + Number(r.late_count || 0), 0);
        const below = rows.filter(r => Number(r.total) < baseTenths).slice(0, 15);
        const top = [...rows].sort((a, b) => Number(b.total) - Number(a.total)).slice(0, 5);
        contextText = [
          `班级：软件技术 ${classNumber(user)} 班，学期：${semester.name}（今天 ${todayBeijing()}），基础分：${(baseTenths / 10).toFixed(1)}`,
          `全班概览：共 ${totalStudents} 人，平均分 ${avg}，累计加分 +${totalPlus}，累计扣分 -${totalMinus}，请假 ${totalLeave} 次，旷课 ${totalAbsent} 小节，迟到 ${totalLate} 次。`,
          `低于基础分（${below.length}人）：` + (below.map(r => `${r.name}(${(r.total / 10).toFixed(1)}分, 旷课${r.absent_count}节, 迟到${r.late_count}次)`).join('、') || '无'),
          `得分前5：` + (top.map(r => `${r.name}(${(r.total / 10).toFixed(1)}分)`).join('、') || '无')
        ].join('\n');
      }

      const modeHint = reportType === 'weekly'
        ? '请按标准班级周报结构输出（本周概览、考勤情况、亮点与预警、下周建议），简洁清晰。'
        : reportType === 'monthly'
          ? '请按标准班级月报结构输出（本月数据总览、考勤与操行分趋势、重点关注名单、改进建议），简洁清晰。'
          : reportType === 'custom'
            ? '请按用户要求定制化输出结构化分析报告。'
            : '请结合真实数据直接回答用户问题，条理清晰、不编造不存在的数据。';

      // 读取或新建会话（最近 6 条历史上下文）
      let convId = typeof data.conversationId === 'string' && data.conversationId.trim() ? data.conversationId.trim() : '';
      let historyMsgs = [];
      let convTitle = '';
      if (convId) {
        const existingConv = await first(db, 'SELECT * FROM ai_conversations WHERE id=? AND user_id=?', [convId, user.id]);
        if (existingConv) {
          convTitle = existingConv.title;
          historyMsgs = await all(db, 'SELECT role, content FROM ai_messages WHERE conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT 6', [convId]);
          historyMsgs.reverse();
        } else {
          convId = '';
        }
      }
      if (!convId) {
        convId = uuid();
        convTitle = userMessage.slice(0, 26);
      }

      const messages = [
        { role: 'system', content: `你是「云班记」班级考勤操行分系统的 AI 数据分析助手。严禁编造数据。\n${modeHint}\n\n【当前真实数据】\n${contextText}` },
        ...historyMsgs.map(m => ({ role: m.role, content: m.content })),
        { role: 'user', content: userMessage }
      ];

      const aiResult = await callDeepSeek(env, {
        apiKey,
        model: cfg.model || 'deepseek-chat',
        messages,
        maxTokens: 1800,
        temperature: 0.4
      });
      await recordUsage(db, user.id, reportType === 'chat' ? 'chat' : 'report', aiResult);

      const t = now();
      const t2 = new Date(Date.parse(t) + 1).toISOString();
      await db.batch([
        stmt(db, `INSERT INTO ai_conversations (id,user_id,title,created_at,updated_at) VALUES (?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at`, [convId, user.id, convTitle, t, t2]),
        stmt(db, 'INSERT INTO ai_messages VALUES (?,?,?,?,?,?)', [uuid(), convId, 'user', userMessage, aiResult.promptTokens, t]),
        stmt(db, 'INSERT INTO ai_messages VALUES (?,?,?,?,?,?)', [uuid(), convId, 'assistant', aiResult.content, aiResult.completionTokens, t2])
      ]);

      const nextUsed = Number(quota.tokens_used || 0) + aiResult.totalTokens;
      return json({
        conversationId: convId,
        title: convTitle,
        reply: aiResult.content,
        model: aiResult.model,
        tokensUsed: aiResult.totalTokens,
        remaining: Math.max(0, Number(quota.token_limit || 0) - nextUsed)
      });
    }

    fail(404, '未找到 AI 接口');
  }

  return { route };
}
