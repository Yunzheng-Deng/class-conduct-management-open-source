import {permissionGroups, groupStatus, togglePermissionGroup, defaultPermissionsForRole} from './permissions.js';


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

      root.innerHTML = heading('权限管理', `软件技术 ${esc(data.classNumber)} 班 · 按身份独立控制权限开关，保存后刷新成员页面即可更新。`) + `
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
              const avail = permissionGroups(m.roleTier);
              const keys = new Set(m.permissions);
              const onItems = avail.filter(c => groupStatus(c,keys)!=="off");
              const groupsOn = [...new Set(onItems.map(c => c.label+(groupStatus(c,keys)==='mixed'?'（部分）':'')))];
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
                    : (groupsOn.length ? groupsOn.map(g => `<span class="perm-tag${g === 'AI 助手' ? ' ai' : ''}">${esc(g)}</span>`).join('') : '<span class="perm-tag">未开通管理项</span>')}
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
      const avail = permissionGroups(m.roleTier);
      const isLocked = Boolean(m.locked);

      const count = avail.filter(g=>groupStatus(g,draftPerms)!=='off').length;
      const hint = isLocked ? '班长拥有全部权限，班级反馈由班长处理。'
        : m.roleTier==='student' ? '普通同学只能查看本人数据。'
        : '开启记录管理会同时开启数据查看。关闭数据查看会同时关闭记录管理。';
      root.innerHTML = heading(esc(m.name)+' · '+esc(m.roleTitle), '已开启 '+count+' / '+avail.length+' 项',
        '<button type="button" id="perm-back-list" class="fast-feedback">‹ 成员列表</button>')+
        '<div class="notice">'+hint+'</div>'+
        '<section class="card perm-group-card"><div class="perm-grid">'+avail.map(g=>{
          const status=groupStatus(g,draftPerms);
          return `<button type="button" class="perm-item${status==='on'?' on':''}" data-perm-key="${g.id}"
            role="checkbox" aria-checked="${status==='mixed'?'mixed':status==='on'}" ${isLocked?'disabled':''}>
            <span class="perm-item-text"><strong>${g.label}${status==='mixed'?'（部分开启，点击全开）':''}</strong>
            <small>${g.description}</small></span><span class="ai-toggle" aria-checked="${status==='on'}"></span></button>`;
        }).join('')+'</div></section>'+
        (isLocked?'':'<div class="actions"><button id="perm-default">恢复默认</button><button id="perm-clear">全部关闭</button><button id="perm-save-btn" class="primary">保存权限</button></div>');
      $('#perm-back-list',root).onclick=()=>{ editing=null; renderList(); };
      if (isLocked) return;
      $('#perm-default',root).onclick=()=>{ draftPerms=new Set(defaultPermissionsForRole(m.roleTier)); renderEditor(); };
      $('#perm-clear',root).onclick=()=>{ draftPerms=new Set(); renderEditor(); };
      $$('[data-perm-key]',root).forEach(btn=>btn.onclick=()=>{
        draftPerms=togglePermissionGroup(m.roleTier,draftPerms,btn.dataset.permKey);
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
          toast(`已保存 ${m.name} 的权限`);
          renderEditor();
        });
      }
    }

    renderList();
  };
}
