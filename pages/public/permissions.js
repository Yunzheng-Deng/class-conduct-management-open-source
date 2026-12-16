// 保留已存储的权限键，管理界面按业务合并。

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

// 旧配置可能仅启用了部分子项。只有明确切换时才修改这一组。
export function permissionGroups(tier) {
  const allowed = new Set(allowedCatalogForRole(tier).map(item => item.key));
  return [
    ['attendance','考勤登记','请假、迟到、旷课',['attendance.leave','attendance.late','attendance.absent']],
    ['score','操行分登记','加分、扣分',['score.plus','score.minus']],
    ['records','记录管理',tier==='advisor'?'修改考勤和操行分记录':'修改、作废、恢复考勤和操行分记录',
      ['attendance.edit','score.edit',...(tier==='advisor'?[]:['attendance.void','attendance.restore','score.void','score.restore'])]],
    ['view','数据查看','班级汇总、学生明细和历史记录',['summary.view','student.detail','attendance.view','score.view']],
    ['manage','班级管理','查看名单、管理班委',['roster.view','cadre.manage']],
    ['ai','AI 助手',tier==='student'?'仅分析本人数据和生成个人报告':'查询、分析、报告，AI 登记跟随登记权限',['ai.register','ai.batch','ai.query','ai.analysis','ai.report']]
  ].map(([id,label,description,keys])=>({id,label,description,keys:keys.filter(k=>allowed.has(k))}))
   .filter(group=>group.keys.length);
}

export function groupStatus(group, keys) {
  const n=group.keys.filter(k=>keys.has(k)).length;
  return n===0?'off':n===group.keys.length?'on':'mixed';
}

export function togglePermissionGroup(tier, keys, id) {
  const next=new Set(keys);
  const groups=permissionGroups(tier);
  const group=groups.find(g=>g.id===id);
  if (!group || tier==='admin') return next;
  const enable=groupStatus(group,next)!=='on';
  for (const key of group.keys) enable?next.add(key):next.delete(key);
  if (enable && id==='records') for (const key of groups.find(g=>g.id==='view').keys) next.add(key);
  if (!enable && id==='view') for (const key of groups.find(g=>g.id==='records').keys) next.delete(key);
  return new Set(normalizePermissions(tier,[...next]));
}

export function canRegisterAny(keys) {
  return ['score.plus','score.minus','attendance.leave','attendance.late','attendance.absent'].some(k=>keys.has(k));
}

export function canRegisterItem(keys,item) {
  if(item?.type==='score')return keys.has(item.scoreTenths>0?'score.plus':'score.minus');
  return item?.type==='attendance'&&['leave','late','absent'].includes(item.kind)&&keys.has('attendance.'+item.kind);
}
