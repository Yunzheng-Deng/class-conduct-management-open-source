// 班长端分身份 8 组 24 项独立权限管理页面
import { PERMISSION_CATALOG, PERMISSION_MAP, allowedCatalogForRole } from './permissions.js';

export function createPermissionsPage({ state, api, $, $$, esc, heading, busy, toast }) {
  return async function renderPermissions() {
    const root = $('#content');
    const data = await api('/permissions');
    if (state.view !== 'permissions' || !root.isConnected) return;
    const members = data.members || [];
    let roleFilter = 'all';
    let keyword = '';
    let editing = null;
    let draftPerms = new Set();

    function renderList() {
      const q = keyword.trim();
      const filtered = members.filter(m => {
        if (roleFilter === 'advisor' && m.roleTier !== 'advisor') return false;
        if (roleFilter === 'cadre' && m.roleTier !== 'cadre' && m.roleTier !== 'deputy') return false;
        if (roleFilter === 'student' && m.roleTier !== 'student') return false;
        return !q || m.name.includes(q) || String(m.studentNo || '').includes(q);
      });

      root.innerHTML = heading('权限管理', `软件技术 ${esc(data.classNumber)} 班 · 按身份独立控制权限开关，保存后立即生效。`) + `
        <section class="card">
          <input id="perm-search" type="search" placeholder="按姓名或学号查找成员…" value="${esc(keyword)}" style="margin-bottom:10px">
          <div class="ai-chips" style="margin-top:0">
            <button type="button" data-pfilter="all" class="${roleFilter === 'all' ? 'primary' : ''}">全部 (${members.length})</button>
            <button type="button" data-pfilter="advisor" class="${roleFilter === 'advisor' ? 'primary' : ''}">导员</button>
            <button type="button" data-pfilter="cadre" class="${roleFilter === 'cadre' ? 'primary' : ''}">班委</button>
            <button type="button" data-pfilter="student" class="${roleFilter === 'student' ? 'primary' : ''}">普通同学</button>
          </div>
          <div id="perm-member-list">
            ${filtered.map(m => {
              const avail = allowedCatalogForRole(m.roleTier);
              const onItems = avail.filter(c => m.permissions.includes(c.key));
              const groupsOn = [...new Set(onItems.map(c => c.group))];
              const pill = m.locked ? `${avail.length} / ${avail.length}（最高）` : `${onItems.length} / ${avail.length} 项`;
              return `<button type="button" class="perm-member-card" data-open-member="${esc(m.accountType + ':' + m.accountId)}">
                <div class="perm-member-head">
                  <div>
                    <strong>${esc(m.name)} · ${esc(m.roleTitle)}</strong>
                    <small class="muted">${m.roleTier === 'advisor' ? '导员账号 · 跨班授权' : '学号 ' + esc(m.studentNo)}</small>
                  </div>
                  <span class="ai-badge">${pill}</span>
                </div>
                <div class="perm-tags">
                  ${m.roleTier === 'student'
                    ? (onItems.length ? onItems.map(i => `<span class="perm-tag ai">${esc(i.label)}（仅本人）</span>`).join('') : '<span class="perm-tag">仅基础个人查看</span>')
                    : (groupsOn.length ? groupsOn.map(g => `<span class="perm-tag${g === 'DeepSeek' ? ' ai' : ''}">${esc(g)}</span>`).join('') : '<span class="perm-tag">未开通管理项</span>')}
                </div>
              </button>`;
            }).join('') || '<div class="empty">暂无匹配成员</div>'}
          </div>
        </section>
      `;

      $('#perm-search', root).oninput = e => { keyword = e.target.value; renderList(); };
      $$('[data-pfilter]', root).forEach(b => b.onclick = () => { roleFilter = b.dataset.pfilter; renderList(); });
      $$('[data-open-member]', root).forEach(b => b.onclick = () => {
        const [accountType, accountId] = b.dataset.openMember.split(':');
        editing = members.find(m => m.accountType === accountType && m.accountId === accountId);
        if (!editing) return;
        draftPerms = new Set(editing.permissions);
        renderEditor();
      });
    }

    function renderEditor() {
      const m = editing;
      const avail = allowedCatalogForRole(m.roleTier);
      const isLocked = Boolean(m.locked);
      const onCount = avail.filter(c => draftPerms.has(c.key)).length;

      const grouped = [];
      for (const item of avail) {
        let g = grouped.find(x => x.name === item.group);
        if (!g) { g = { name: item.group, items: [] }; grouped.push(g); }
        g.items.push(item);
      }

      const noticeText = m.roleTier === 'admin'
        ? '班长默认拥有全部 8 组 24 项最高权限（其中「班级反馈」仅班长可见），不可关闭。'
        : m.roleTier === 'advisor'
          ? '导员已隐藏 DeepSeek AI 与班级反馈，其余 6 组 17 项权限均可由班长按需自由开关。'
          : m.roleTier === 'student'
            ? '普通同学已隐藏全部班委管理项，仅显示「AI 分析」「AI 报告」2 项，且严格仅分析本人数据。本人操行分与考勤查看不受影响。'
            : m.roleTier === 'deputy'
              ? '副班长可配置 7 组 22 项权限（不含班级反馈）；「查看全班」仅控制全班记录，不影响看本人数据。'
              : '普通班委已隐藏「班级管理」与「班级反馈」，可配置 6 组 20 项；「查看全班」不影响看本人数据。';

      const presetsHtml = isLocked ? '' : (m.roleTier === 'student'
        ? `<div class="ai-chips"><button type="button" data-preset="all">全部开启 (2)</button><button type="button" data-preset="none">全部关闭</button></div>`
        : `<div class="ai-chips">
            <button type="button" data-preset="default">恢复默认</button>
            <button type="button" data-preset="attendance">仅考勤组</button>
            <button type="button" data-preset="score">仅操行分组</button>
            <button type="button" data-preset="all">全部开启</button>
            <button type="button" data-preset="none">全部清空</button>
          </div>`);

      root.innerHTML = heading(`${m.name} · ${m.roleTitle}`, `已开通 ${onCount} / ${avail.length} 项权限`, '<button type="button" id="perm-back-list" class="fast-feedback">‹ 成员列表</button>') + `
        <div class="notice">${noticeText}</div>
        ${presetsHtml}
        ${grouped.map((g, gi) => {
          const gOn = g.items.filter(i => draftPerms.has(i.key)).length;
          const allOn = gOn === g.items.length;
          return `<section class="card perm-group-card">
            <div class="table-title" style="margin-bottom:10px">
              <h2>${m.roleTier === 'student' ? 'DeepSeek（仅本人数据）' : `${gi + 1}. ${esc(g.name)}`} <span class="muted" style="font-size:13px;font-weight:400">(${gOn}/${g.items.length})</span></h2>
              ${isLocked ? '<span class="muted">已锁定</span>' : `<button type="button" data-group-toggle="${esc(g.name)}" data-enable="${allOn ? '0' : '1'}" style="width:auto;min-height:30px;padding:4px 10px;font-size:12px">${allOn ? '取消本组' : '全选本组'}</button>`}
            </div>
            <div class="perm-grid">
              ${g.items.map(item => {
                const on = draftPerms.has(item.key);
                const dep = m.roleTier === 'student'
                  ? '仅分析本人数据'
                  : (item.requires.length ? '需先开：' + item.requires.map(k => PERMISSION_MAP.get(k)?.label || k).join('、') : '独立权限');
                return `<button type="button" class="perm-item${on ? ' on' : ''}${isLocked ? ' locked' : ''}" data-perm-key="${esc(item.key)}" ${isLocked ? 'disabled' : ''}>
                  <span class="perm-item-text"><strong>${esc(item.label)}</strong><small>${esc(dep)}</small></span>
                  <span class="ai-toggle" aria-checked="${on ? 'true' : 'false'}"></span>
                </button>`;
              }).join('')}
            </div>
          </section>`;
        }).join('')}
        ${isLocked ? '' : `<div class="actions" style="margin-top:14px"><button type="button" id="perm-save-btn" class="primary">保存权限配置（已选 ${onCount} / ${avail.length} 项）</button></div>`}
      `;

      $('#perm-back-list', root).onclick = () => { editing = null; renderList(); };

      $$('[data-perm-key]', root).forEach(btn => btn.onclick = () => {
        if (isLocked) return;
        const key = btn.dataset.permKey;
        const meta = PERMISSION_MAP.get(key);
        if (draftPerms.has(key)) {
          draftPerms.delete(key);
          const removed = [];
          for (const c of avail) {
            if (c.requires.includes(key) && draftPerms.has(c.key)) {
              draftPerms.delete(c.key);
              removed.push(c.label);
            }
          }
          if (removed.length) toast(`已同步关闭依赖项：${removed.join('、')}`);
        } else {
          draftPerms.add(key);
          const added = [];
          for (const req of (meta?.requires || [])) {
            if (!draftPerms.has(req) && avail.some(c => c.key === req)) {
              draftPerms.add(req);
              added.push(PERMISSION_MAP.get(req)?.label || req);
            }
          }
          if (added.length) toast(`已自动勾选前置权限：${added.join('、')}`);
        }
        renderEditor();
      });

      $$('[data-group-toggle]', root).forEach(btn => btn.onclick = () => {
        if (isLocked) return;
        const groupName = btn.dataset.groupToggle;
        const enable = btn.dataset.enable === '1';
        for (const item of avail.filter(c => c.group === groupName)) {
          if (enable) {
            draftPerms.add(item.key);
            for (const req of item.requires) if (avail.some(c => c.key === req)) draftPerms.add(req);
          } else {
            draftPerms.delete(item.key);
            for (const c of avail) if (c.requires.includes(item.key)) draftPerms.delete(c.key);
          }
        }
        renderEditor();
      });

      $$('[data-preset]', root).forEach(btn => btn.onclick = () => {
        const type = btn.dataset.preset;
        if (type === 'none') draftPerms = new Set();
        else if (type === 'all') draftPerms = new Set(avail.map(c => c.key));
        else if (type === 'attendance') draftPerms = new Set(['attendance.leave','attendance.late','attendance.absent','attendance.view','attendance.edit','attendance.void','attendance.restore','summary.view','student.detail'].filter(k => avail.some(c => c.key === k)));
        else if (type === 'score') draftPerms = new Set(['score.plus','score.minus','score.view','score.edit','score.void','score.restore','summary.view','student.detail'].filter(k => avail.some(c => c.key === k)));
        else if (type === 'default') draftPerms = new Set(avail.map(c => c.key).filter(k => !(m.roleTier === 'advisor' && ['attendance.void','attendance.restore','score.void','score.restore'].includes(k))));
        renderEditor();
      });

      const saveBtn = $('#perm-save-btn', root);
      if (saveBtn) {
        saveBtn.onclick = () => busy(saveBtn, async () => {
          const res = await api('/permissions', {
            accountType: m.accountType,
            accountId: m.accountId,
            permissions: [...draftPerms]
          });
          m.permissions = res.permissions;
          draftPerms = new Set(res.permissions);
          toast(`已保存 ${m.name} 的 ${res.permissions.length} 项权限`);
          renderEditor();
        });
      }
    }

    renderList();
  };
}
