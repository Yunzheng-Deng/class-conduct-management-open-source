// 分身份 8 组 24 项独立权限目录与联动校验（前后端共用）

export const PERMISSION_CATALOG = Object.freeze([
  ['考勤登记', 'attendance.leave', '请假', [], 'cadre'],
  ['考勤登记', 'attendance.late', '迟到', [], 'cadre'],
  ['考勤登记', 'attendance.absent', '旷课', [], 'cadre'],
  ['考勤记录', 'attendance.view', '查看全班', [], 'cadre'],
  ['考勤记录', 'attendance.edit', '修改', ['attendance.view'], 'cadre'],
  ['考勤记录', 'attendance.void', '作废', ['attendance.view'], 'cadre'],
  ['考勤记录', 'attendance.restore', '恢复', ['attendance.view'], 'cadre'],
  ['操行分登记', 'score.plus', '加分', [], 'cadre'],
  ['操行分登记', 'score.minus', '扣分', [], 'cadre'],
  ['操行分记录', 'score.view', '查看全班', [], 'cadre'],
  ['操行分记录', 'score.edit', '修改', ['score.view'], 'cadre'],
  ['操行分记录', 'score.void', '作废', ['score.view'], 'cadre'],
  ['操行分记录', 'score.restore', '恢复', ['score.view'], 'cadre'],
  ['数据查询', 'summary.view', '班级汇总', [], 'cadre'],
  ['数据查询', 'student.detail', '学生详情', [], 'cadre'],
  ['班级管理', 'roster.view', '名单查看', [], 'deputy'],
  ['班级管理', 'cadre.manage', '班委管理', [], 'deputy'],
  ['班级反馈', 'feedback.view', '查看班级反馈', [], 'admin'],
  ['班级反馈', 'feedback.handle', '处理班级反馈', ['feedback.view'], 'admin'],
  ['DeepSeek', 'ai.register', 'AI 登记', [], 'cadre'],
  ['DeepSeek', 'ai.batch', 'AI 批量登记', ['ai.register'], 'cadre'],
  ['DeepSeek', 'ai.query', 'AI 查询', [], 'cadre'],
  ['DeepSeek', 'ai.analysis', 'AI 分析', [], 'student'],
  ['DeepSeek', 'ai.report', 'AI 报告', [], 'student']
].map(([group, key, label, requires, minRole]) => Object.freeze({
  group, key, label, requires: Object.freeze(requires), minRole
})));

export const PERMISSION_MAP = new Map(PERMISSION_CATALOG.map(item => [item.key, item]));

export function roleTier(user) {
  if (!user) return 'student';
  if (user.role === 'admin') return 'admin';
  if (user.role === 'advisor') return 'advisor';
  if (user.role === 'cadre') {
    const office = user.officeName || user.office_name || '';
    return office === '副班长' ? 'deputy' : 'cadre';
  }
  return 'student';
}

export function allowedCatalogForRole(tier) {
  if (tier === 'admin') return PERMISSION_CATALOG;
  if (tier === 'student') return PERMISSION_CATALOG.filter(c => c.minRole === 'student');
  if (tier === 'cadre') return PERMISSION_CATALOG.filter(c => c.minRole !== 'deputy' && c.minRole !== 'admin');
  if (tier === 'advisor') return PERMISSION_CATALOG.filter(c => c.group !== 'DeepSeek' && c.minRole !== 'admin');
  // deputy
  return PERMISSION_CATALOG.filter(c => c.minRole !== 'admin');
}

export function defaultPermissionsForRole(tier) {
  if (tier === 'admin') return PERMISSION_CATALOG.map(c => c.key);
  if (tier === 'advisor') {
    // 导员默认与原系统一致（可看/记/改、汇总详情、名单与班委管理；不含作废/恢复/AI/反馈）
    return [
      'attendance.leave', 'attendance.late', 'attendance.absent',
      'attendance.view', 'attendance.edit',
      'score.plus', 'score.minus',
      'score.view', 'score.edit',
      'summary.view', 'student.detail',
      'roster.view', 'cadre.manage'
    ];
  }
  return allowedCatalogForRole(tier).map(c => c.key);
}

export function normalizePermissions(tier, keys) {
  if (tier === 'admin') return PERMISSION_CATALOG.map(c => c.key);
  const allowed = new Set(allowedCatalogForRole(tier).map(c => c.key));
  const result = new Set();
  for (const raw of (Array.isArray(keys) ? keys : [])) {
    const k = String(raw || '').trim();
    if (!allowed.has(k)) continue;
    result.add(k);
    const meta = PERMISSION_MAP.get(k);
    if (meta) {
      for (const req of meta.requires) {
        if (allowed.has(req)) result.add(req);
      }
    }
  }
  return PERMISSION_CATALOG.filter(c => result.has(c.key)).map(c => c.key);
}
