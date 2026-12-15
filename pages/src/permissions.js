// 后端细粒度权限持久化、查询、班长配置接口与实时权限校验
import {
  PERMISSION_CATALOG,
  roleTier,
  allowedCatalogForRole,
  defaultPermissionsForRole,
  normalizePermissions
} from '../public/permissions.js';

const ensuredDbs = new WeakSet();

const CREATE_PERM_TABLE = `CREATE TABLE IF NOT EXISTS member_permissions (
  account_type TEXT NOT NULL CHECK(account_type IN ('class','advisor')),
  account_id TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_type, account_id)
)`;

export function createPermissionService({ stmt, first, all, fail, json, body, now, admin, classNumber }) {
  async function ensureTable(db) {
    if (ensuredDbs.has(db)) return;
    await stmt(db, CREATE_PERM_TABLE, []).run();
    ensuredDbs.add(db);
  }

  async function resolvePermissions(db, user) {
    const tier = roleTier(user);
    if (tier === 'admin') return new Set(PERMISSION_CATALOG.map(c => c.key));
    await ensureTable(db);
    const accountType = user.role === 'advisor' ? 'advisor' : 'class';
    const row = await first(db, 'SELECT permissions_json FROM member_permissions WHERE account_type=? AND account_id=?', [accountType, user.id]);
    if (!row) return new Set(defaultPermissionsForRole(tier));
    let parsed = [];
    try { parsed = JSON.parse(row.permissions_json); } catch {}
    // 严格按当前身份上限裁剪（如班委降级为学生后自动回收所有班委权限）
    return new Set(normalizePermissions(tier, parsed));
  }

  async function requirePermission(db, user, permKey, message = '当前账号无此操作权限，请联系班长') {
    const perms = await resolvePermissions(db, user);
    if (!perms.has(permKey)) fail(403, message);
  }

  async function route({ request, env, db, user, path }) {
    await ensureTable(db);
    const method = request.method;

    if (path === '/api/permissions/me' && method === 'GET') {
      const tier = roleTier(user);
      const perms = [...await resolvePermissions(db, user)];
      return json({
        roleTier: tier,
        permissions: perms,
        allowedCount: allowedCatalogForRole(tier).length
      });
    }

    if (path === '/api/permissions' && method === 'GET') {
      admin(user);
      const cls = classNumber(user);
      const [classUsers, storedRows] = await Promise.all([
        all(db, `SELECT u.id, u.role, u.office_name, s.student_no, s.name
          FROM users u JOIN students s ON s.id = u.student_id
          WHERE u.status = 'enabled'
          ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'cadre' THEN 1 ELSE 2 END, s.student_no`, []),
        all(db, 'SELECT account_type, account_id, permissions_json FROM member_permissions', [])
      ]);

      const storedMap = new Map();
      for (const r of storedRows) {
        try { storedMap.set(`${r.account_type}:${r.account_id}`, JSON.parse(r.permissions_json)); } catch {}
      }

      // 读取已授权到本班的导员账号（由班长在本班独立控制其 6 组 17 项权限）
      const advisorDb = env.ADVISOR_DB || env.DB;
      let advisors = [];
      if (advisorDb) {
        const hasAdv = await first(advisorDb, "SELECT name FROM sqlite_master WHERE type='table' AND name='advisor_accounts'", []);
        if (hasAdv) {
          advisors = await all(advisorDb, `SELECT a.id, a.name, a.login_name
            FROM advisor_accounts a JOIN advisor_classes c ON c.advisor_id = a.id
            WHERE c.class_number = ? AND a.status = 'enabled'
            ORDER BY a.name`, [cls]);
        }
      }

      const members = [];
      for (const adv of advisors) {
        const key = `advisor:${adv.id}`;
        const perms = storedMap.has(key)
          ? normalizePermissions('advisor', storedMap.get(key))
          : defaultPermissionsForRole('advisor');
        members.push({
          accountType: 'advisor',
          accountId: adv.id,
          name: adv.name,
          studentNo: adv.login_name,
          roleTier: 'advisor',
          roleTitle: '导员（辅导员）',
          locked: false,
          permissions: perms,
          allowedCount: allowedCatalogForRole('advisor').length
        });
      }

      for (const u of classUsers) {
        const tier = roleTier(u);
        const key = `class:${u.id}`;
        const perms = tier === 'admin'
          ? defaultPermissionsForRole('admin')
          : (storedMap.has(key) ? normalizePermissions(tier, storedMap.get(key)) : defaultPermissionsForRole(tier));
        members.push({
          accountType: 'class',
          accountId: u.id,
          name: u.name,
          studentNo: u.student_no,
          roleTier: tier,
          roleTitle: tier === 'admin' ? '班长（团支书）' : tier === 'deputy' ? '副班长' : tier === 'cadre' ? (u.office_name || '班委') : '普通同学',
          locked: tier === 'admin',
          permissions: perms,
          allowedCount: allowedCatalogForRole(tier).length
        });
      }

      return json({ classNumber: cls, members });
    }

    if (path === '/api/permissions' && method === 'POST') {
      admin(user);
      const data = await body(request);
      const accountType = data.accountType === 'advisor' ? 'advisor' : 'class';
      const accountId = String(data.accountId || '').trim();
      if (!accountId) fail(400, '缺少目标账号 ID');

      let tier = 'student';
      if (accountType === 'advisor') {
        const advisorDb = env.ADVISOR_DB || env.DB;
        const adv = advisorDb ? await first(advisorDb, `SELECT a.id FROM advisor_accounts a
          JOIN advisor_classes c ON c.advisor_id = a.id
          WHERE a.id=? AND c.class_number=? AND a.status='enabled'`, [accountId, classNumber(user)]) : null;
        if (!adv) fail(404, '未找到已授权到本班的导员账号');
        tier = 'advisor';
      } else {
        const target = await first(db, "SELECT id, role, office_name FROM users WHERE id=? AND status='enabled'", [accountId]);
        if (!target) fail(404, '未找到该班级成员');
        tier = roleTier(target);
        if (tier === 'admin') fail(403, '班长默认拥有全部 24 项最高权限，不可修改或关闭');
      }

      const normalized = normalizePermissions(tier, data.permissions);
      const t = now();
      await stmt(db, `INSERT INTO member_permissions (account_type, account_id, permissions_json, updated_by, updated_at)
        VALUES (?,?,?,?,?)
        ON CONFLICT(account_type, account_id) DO UPDATE SET
          permissions_json=excluded.permissions_json,
          updated_by=excluded.updated_by,
          updated_at=excluded.updated_at`, [accountType, accountId, JSON.stringify(normalized), user.id, t]).run();

      return json({
        saved: true,
        accountType,
        accountId,
        roleTier: tier,
        permissions: normalized
      });
    }

    fail(404, '未找到权限接口');
  }

  return { resolvePermissions, requirePermission, route };
}
