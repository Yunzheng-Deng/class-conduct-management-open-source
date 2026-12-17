import {entryPeriods,entryTime,entryLessons} from './entry-periods.js';
import {bindPeriodPicker} from './period-picker.js';
import {canRegisterItem} from './permissions.js';
// DeepSeek AI 前端界面：AI 智能登记（解析预览+人工确认）、AI 数据助手（分析/报告/7天历史）、班长端接入与额度管理。
import {attendanceKinds} from './attendance.js';

function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 10000) return (num / 1000).toFixed(1) + 'k';
  return String(num);
}

export function createAiPages({ state, api, $, $$, esc, heading, busy, toast, points, signed, archivedNotice, refreshAiMe }) {
  // 1. AI 智能登记页（单人/批量解析 + 人工勾选核对确认提交）
  async function renderAiEntry() {
    const root = $('#content');
    let previewItems = [], members = [];
    const me = await refreshAiMe();
    if (state.view !== 'aiEntry' || !root.isConnected) return;

    const pct = me.tokenLimit > 0 ? Math.min(100, Math.round((me.remaining / me.tokenLimit) * 100)) : 0;
    root.innerHTML = heading('AI 智能登记', '一句话描述单人或批量考勤/操行分，AI 解析后须人工核对确认提交。') + archivedNotice() + `
      <div class="ai-quota-bar">
        <div class="ai-quota-head">
          <span>DeepSeek 智能解析 · 个人剩余额度</span>
          <strong id="ai-entry-quota">${me.remaining.toLocaleString()} / ${me.tokenLimit.toLocaleString()} Tokens</strong>
        </div>
        <div class="ai-bar-track"><div class="ai-bar-fill" id="ai-entry-bar" style="width:${pct}%"></div></div>
      </div>
      <section class="card">
        <h2>描述要登记的内容</h2>
        <textarea id="ai-entry-input" rows="4" maxlength="2000" placeholder="例如：今天张三第一节大课请假，李四第二节大课第一小节旷课；今天团日活动王五和赵六各加2分"></textarea>
        <div class="ai-chips">
          <button type="button" data-ai-demo="1">示例：混合批量登记</button>
          <button type="button" data-ai-demo="2">示例：批量操行分加分</button>
        </div>
        <div class="form-footer">
          <button type="button" id="ai-parse-btn" class="primary">AI 解析生成预览清单</button>
        </div>
      </section>
      <section class="card" id="ai-preview-card" hidden>
        <div class="table-title"><h2>人工核对预览</h2><span class="muted" id="ai-preview-count"></span></div>
        <div id="ai-preview-list"></div>
        <div class="form-footer" style="margin-top:12px">
          <button type="button" id="ai-commit-btn" class="primary">人工核对无误，确认提交</button>
        </div>
      </section>
    `;

    $$('[data-ai-demo]', root).forEach(btn => btn.onclick = () => {
      const box = $('#ai-entry-input', root);
      box.value = btn.dataset.aiDemo === '1'
        ? '今天上午第1-2节早课，张三迟到，李四旷课第3-4节；团日活动值日王五加1.5分'
        : '今天校运会志愿者服务，给班级参与同学每人加2.0分';
      box.focus();
    });

    function editPreview(idx) {
      const item=previewItems[idx];
      const form=document.createElement('form');
      form.className='ai-edit';
      form.innerHTML=`
        <label>学生<select name="member" required><option value="">请选择学生</option>${members.map(m=>`<option value="${esc(m.memberId)}" ${m.memberId===item.memberId?'selected':''}>${esc(m.studentName)} · ${esc(m.studentNo)}</option>`).join('')}</select></label>
        <label>日期<input name="date" type="date" required value="${esc(item.date)}"></label>
        <label>登记类型<select name="kind">${Object.entries({...attendanceKinds,score:'操行分'}).map(([k,v])=>`<option value="${k}" ${k===(item.kind||item.type)?'selected':''}>${v}</option>`).join('')}</select></label>
        <div data-time><input name="time" type="hidden"><button type="button" data-pick></button></div>
        <label data-score>分值（扣分填负数）<input name="amount" type="number" step="0.5" required></label>
        <label>事由<input name="reason" maxlength="80" value="${esc(item.reason||'')}"></label>
        <div class="actions"><button type="button" data-cancel>取消</button><button class="primary" type="submit">保存修改</button></div>`;
      const f=form.elements;
      f.time.value=entryTime(item.periods||[]);
      f.amount.value=item.type==='score'?item.scoreTenths/10:'';
      bindPeriodPicker(f.time);
      const update=()=>{
        const score=f.kind.value==='score';
        $('[data-time]',form).hidden=score;
        $('[data-score]',form).hidden=!score;
        f.amount.disabled=!score;
        $('[data-pick]',form).textContent=f.time.value||'选择时间与课节';
      };
      f.time.onchange=f.kind.onchange=update;
      update();
      const list=$('#ai-preview-list',root);
      const row=list.children[idx];
      row.replaceWith(form);
      const lock=value=>{
        for(const btn of $$('[data-edit],#ai-commit-btn,#ai-parse-btn',root))btn.disabled=value;
      };
      lock(true);
      $('[data-cancel]',form).onclick=()=>{form.replaceWith(row);lock(false);};
      form.onsubmit=e=>{
        e.preventDefault();
        const kind=f.kind.value, reason=f.reason.value.trim();
        const m=members.find(m=>m.memberId===f.member.value);
        if(!m)return toast('请选择学生');
        const next={...m,date:f.date.value,reason,index:item.index,checked:item.checked||!!item.warnings?.length,warnings:[]};
        if(kind==='score'){
          if(!Number(f.amount.value)||!reason)return toast('请填写非零分值和事由');
          Object.assign(next,{type:'score',scoreTenths:Math.round(Number(f.amount.value)*10)});
        }else{
          const periods=entryPeriods(f.time.value);
          if(!periods.length)return toast('请选择时间与课节');
          if(kind==='leave'&&!reason)return toast('请填写请假事由');
          Object.assign(next,{type:'attendance',kind,periods,deductionTenths:kind==='absent'?entryLessons(periods)*20:kind==='late'?10:0});
        }
        if(!canRegisterItem(state.permissions,next))return toast('未开通对应登记权限');
        previewItems[idx]=next;
        lock(false);
        renderPreview();
      };
    }

    function renderPreview() {
      const card = $('#ai-preview-card', root);
      const list = $('#ai-preview-list', root);
      const countEl = $('#ai-preview-count', root);
      if (!previewItems.length) { card.hidden = true; return; }
      card.hidden = false;
      const checkedCount = previewItems.filter(i => !i.blocked && i.checked && i.memberId).length;
      countEl.textContent = `共解析 ${previewItems.length} 条 · 已勾选 ${checkedCount} 条`;
      list.innerHTML = previewItems.map((item, idx) => {
        const isAtt = item.type === 'attendance';
        const hasWarn = item.warnings?.length > 0 || !item.memberId;
        const valText = isAtt
          ? (item.kind === 'leave' ? '不扣分' : `−${points(item.deductionTenths || 0)} 分`)
          : `${signed(item.scoreTenths)} 分`;
        const detailText = isAtt
          ? `${esc(item.date)} · ${esc(entryTime(item.periods)||'待选课节')} · ${esc(item.reason)}`
          : `${esc(item.date)} · ${esc(item.reason)}`;
        return `<div class="ai-preview-item${hasWarn ? ' has-warn' : ''}">
          <input type="checkbox" data-preview-check="${idx}" ${item.checked && item.memberId ? 'checked' : ''} ${item.blocked || !item.memberId || (isAtt&&!item.periods.length) ? 'disabled' : ''}>
          <div class="ai-preview-body">
            <div>
              <span class="ai-tag ${isAtt ? 'att' : 'sco'}">${isAtt ? '考勤 · ' + (attendanceKinds[item.kind] || item.kind) : '操行分'}</span>
              <strong>${esc(item.studentName || '未识别姓名')}</strong>
              <span class="muted">${esc(item.studentNo || '')}</span>
              <strong style="float:right" class="${isAtt ? (item.kind === 'leave' ? 'muted' : 'negative') : (item.scoreTenths > 0 ? 'positive' : 'negative')}">${esc(valText)}</strong>
            </div>
            <div class="muted" style="margin-top:4px">${detailText}</div>
            <button type="button" data-edit="${idx}">修改</button>
            ${hasWarn ? `<div class="ai-warn-text">⚠ ${esc((item.warnings || ['未能匹配学生学号']).join('；'))}</div>` : ''}
          </div>
        </div>`;
      }).join('');
      $$('[data-edit]',list).forEach(btn=>btn.onclick=()=>editPreview(Number(btn.dataset.edit)));
      $$('[data-preview-check]', list).forEach(cb => cb.onchange = () => {
        previewItems[Number(cb.dataset.previewCheck)].checked = cb.checked;
        const c = previewItems.filter(i => !i.blocked && i.checked && i.memberId).length;
        countEl.textContent = `共解析 ${previewItems.length} 条 · 已勾选 ${c} 条`;
        $('#ai-commit-btn', root).textContent = `人工核对无误，确认提交（${c} 条）`;
      });
      $('#ai-commit-btn', root).textContent = `人工核对无误，确认提交（${checkedCount} 条）`;
    }

    $('#ai-parse-btn', root).onclick = e => busy(e.currentTarget, async () => {
      const text = $('#ai-entry-input', root).value.trim();
      if (!text) { toast('请先输入要登记的内容'); return; }
      const res = await api('/ai/parse-entry', { text, semesterId: state.semester });
      members = res.members || [];
      previewItems = (res.items || []).map(item=>canRegisterItem(state.permissions,item)?item:
        {...item,checked:false,blocked:true,warnings:['未开通对应登记权限']});
      if (!previewItems.length) { toast('未解析出有效记录，请补充姓名和事项重试'); }
      else toast(`已解析 ${previewItems.length} 条（消耗 ${res.tokensUsed} Tokens），请人工核对`);
      const nextMe = await refreshAiMe();
      const qEl = $('#ai-entry-quota', root);
      const bEl = $('#ai-entry-bar', root);
      if (qEl) qEl.textContent = `${nextMe.remaining.toLocaleString()} / ${nextMe.tokenLimit.toLocaleString()} Tokens`;
      if (bEl) bEl.style.width = `${nextMe.tokenLimit > 0 ? Math.min(100, Math.round((nextMe.remaining / nextMe.tokenLimit) * 100)) : 0}%`;
      renderPreview();
    });

    $('#ai-commit-btn', root).onclick = e => busy(e.currentTarget, async () => {
      const selected = previewItems.filter(i => !i.blocked && i.checked && i.memberId);
      if (!selected.length) { toast('请至少勾选一条有效记录'); return; }
      const res = await api('/ai/commit-entry', { semesterId: state.semester, items: selected });
      toast(`已正式提交 ${res.saved} 条记录` + (res.errors?.length ? `（${res.errors.length} 条跳过）` : ''));
      previewItems = [];
      $('#ai-entry-input', root).value = '';
      renderPreview();
    });
  }

  // 2. AI 数据助手页（查询、分析、周报、月报、自定义报告 + 7 天历史）
  async function renderAiChat() {
    const root = $('#content');
    let conversationId = '';
    let messages = [];
    const me = await refreshAiMe();
    if (state.view !== 'aiChat' || !root.isConnected) return;

    const pct = me.tokenLimit > 0 ? Math.min(100, Math.round((me.remaining / me.tokenLimit) * 100)) : 0;
    const isStaffUser = state.user.role !== 'student';
    root.innerHTML = heading('AI 数据助手', '', '<button type="button" id="ai-history-toggle" class="fast-feedback">7天历史</button>') + `
      <div class="ai-quota-bar">
        <div class="ai-quota-head">
          <span>个人剩余额度（由班长分配 · 对话保留 7 天）</span>
          <strong id="ai-chat-quota">${me.remaining.toLocaleString()} / ${me.tokenLimit.toLocaleString()} Tokens</strong>
        </div>
        <div class="ai-bar-track"><div class="ai-bar-fill" id="ai-chat-bar" style="width:${pct}%"></div></div>
      </div>
      <section class="card" id="ai-history-panel" hidden>
        <div class="table-title"><h2>最近 7 天对话历史</h2><button type="button" id="ai-new-chat" style="width:auto;min-height:32px;padding:4px 12px;font-size:12px">开启新对话</button></div>
        <div id="ai-history-list" class="ai-history-list"><div class="muted">加载中…</div></div>
      </section>
      <div class="ai-chips">
        ${isStaffUser
          ? '<button type="button" data-report="weekly" data-prompt="请根据本班当前数据生成一份结构清晰的本周考勤与操行分周报。">生成周报</button><button type="button" data-report="monthly" data-prompt="请根据本班当前数据生成一份本月考勤与操行分分析月报，重点总结趋势与关注名单。">生成月报</button><button type="button" data-report="custom" data-prompt="请重点分析当前低于基础分的同学情况，并给出班委跟进建议。">低于基础分分析</button><button type="button" data-report="custom" data-prompt="请生成一份面向导员汇报的自定义班级阶段总结报告。">自定义报告</button>'
          : '<button type="button" data-report="weekly" data-prompt="请帮我总结本学期目前的操行分和考勤情况，给出改进建议。">个人总结</button><button type="button" data-report="custom" data-prompt="帮我分析我的主要加分项和需要注意的扣分/考勤点。">个人趋势分析</button>'
        }
      </div>
      <section class="card">
        <div id="ai-chat-box" class="ai-chat-box">
          <div class="ai-bubble assistant">你好，我是 DeepSeek 数据分析助手。你可以点击上方快捷按钮生成周报、月报或自定义报告，也可以直接输入问题查询和分析数据。</div>
        </div>
        <div class="ai-composer">
          <textarea id="ai-chat-input" rows="2" maxlength="2000" placeholder="输入你想分析的问题，如：对比请假和旷课情况…"></textarea>
          <button type="button" id="ai-send-btn" class="primary">发送</button>
        </div>
      </section>
    `;

    function renderMessages() {
      const box = $('#ai-chat-box', root);
      if (!messages.length) {
        box.innerHTML = '<div class="ai-bubble assistant">你好，我是 DeepSeek 数据分析助手。你可以点击上方快捷按钮生成周报、月报或自定义报告，也可以直接输入问题查询和分析数据。</div>';
        return;
      }
      box.innerHTML = messages.map((m, idx) => `
        <div class="ai-bubble ${m.role === 'user' ? 'user' : 'assistant'}">${esc(m.content)}${m.role === 'assistant' ? `<div class="ai-bubble-foot"><span>${m.tokens ? `消耗 ${m.tokens} Tokens` : 'DeepSeek'}</span><button type="button" data-copy-msg="${idx}">复制内容</button></div>` : ''}</div>
      `).join('');
      $$('[data-copy-msg]', box).forEach(btn => btn.onclick = async () => {
        const text = messages[Number(btn.dataset.copyMsg)]?.content || '';
        try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); }
        catch { toast('复制失败，请手动长按复制'); }
      });
    }

    async function loadHistoryList() {
      const listEl = $('#ai-history-list', root);
      try {
        const data = await api('/ai/conversations');
        if (!listEl.isConnected) return;
        if (!data.rows.length) { listEl.innerHTML = '<div class="muted">最近 7 天暂无历史对话</div>'; return; }
        listEl.innerHTML = data.rows.map(c => `
          <div class="ai-history-row">
            <button type="button" class="ai-hist-open" data-open-conv="${esc(c.id)}">${esc(c.title)} <span class="muted" style="font-weight:400;font-size:11px;display:block">${esc(c.updated_at.slice(0, 16).replace('T', ' '))}</span></button>
            <button type="button" class="danger ai-hist-del" data-del-conv="${esc(c.id)}">删除</button>
          </div>
        `).join('');
        $$('[data-open-conv]', listEl).forEach(b => b.onclick = async () => {
          const detail = await api('/ai/conversations/' + encodeURIComponent(b.dataset.openConv));
          conversationId = detail.conversation.id;
          messages = detail.messages || [];
          renderMessages();
          $('#ai-history-panel', root).hidden = true;
        });
        $$('[data-del-conv]', listEl).forEach(b => b.onclick = async () => {
          const id = b.dataset.delConv;
          await api('/ai/conversations/' + encodeURIComponent(id) + '?action=delete', {});
          if (conversationId === id) { conversationId = ''; messages = []; renderMessages(); }
          toast('已删除该条对话');
          loadHistoryList();
        });
      } catch (err) {
        if (listEl.isConnected) listEl.innerHTML = `<div class="muted">${esc(err.message)}</div>`;
      }
    }

    $('#ai-history-toggle', root).onclick = () => {
      const panel = $('#ai-history-panel', root);
      panel.hidden = !panel.hidden;
      if (!panel.hidden) loadHistoryList();
    };
    $('#ai-new-chat', root).onclick = () => {
      conversationId = '';
      messages = [];
      renderMessages();
      $('#ai-history-panel', root).hidden = true;
    };

    async function send(messageText, reportType = 'chat', triggerBtn = null) {
      const text = String(messageText || '').trim();
      if (!text) return;
      await busy(triggerBtn || $('#ai-send-btn', root), async () => {
        messages.push({ role: 'user', content: text });
        renderMessages();
        const res = await api('/ai/chat', {
          conversationId: conversationId || undefined,
          message: text,
          reportType,
          semesterId: state.semester
        });
        conversationId = res.conversationId;
        messages.push({ role: 'assistant', content: res.reply, tokens: res.tokensUsed });
        renderMessages();
        const nextMe = await refreshAiMe();
        const qEl = $('#ai-chat-quota', root);
        const bEl = $('#ai-chat-bar', root);
        if (qEl) qEl.textContent = `${nextMe.remaining.toLocaleString()} / ${nextMe.tokenLimit.toLocaleString()} Tokens`;
        if (bEl) bEl.style.width = `${nextMe.tokenLimit > 0 ? Math.min(100, Math.round((nextMe.remaining / nextMe.tokenLimit) * 100)) : 0}%`;
      });
    }

    $$('[data-report]', root).forEach(btn => btn.onclick = () => send(btn.dataset.prompt, btn.dataset.report, btn));
    $('#ai-send-btn', root).onclick = () => {
      const box = $('#ai-chat-input', root);
      const val = box.value.trim();
      if (!val) { toast('请输入提问内容'); return; }
      box.value = '';
      send(val, 'chat', $('#ai-send-btn', root));
    };
  }

  // 3. 班长端：DeepSeek V4.1 Flash + 成员开关、自定义 Token 额度与批量管理
  async function renderAiAdmin() {
    const root = $('#content');
    const [cfg, quotaData] = await Promise.all([api('/ai/config'), api('/ai/quotas')]);
    if (state.view !== 'aiAdmin' || !root.isConnected) return;
    const rows = quotaData.rows || [];

    root.innerHTML = heading('AI 接入与额度管理', `软件技术 ${esc(cfg.classNumber)} 班独立 DeepSeek 接入配置与成员 Token 分配。`) + `
      <section class="card">
        <div class="table-title"><h2>DeepSeek V4.1 Flash</h2><span class="ai-badge">${cfg.configured ? '已接入' : '未配置'}</span></div>
        <form id="ai-config-form">
          <label for="ai-api-key">DeepSeek API Key ${cfg.apiKeyMask ? `<span class="muted">（当前已保存：${esc(cfg.apiKeyMask)}，留空则不修改）</span>` : ''}</label>
          <input id="ai-api-key" name="apiKey" type="password" autocomplete="off" placeholder="${cfg.configured ? '留空保持原 Key，或粘贴新 Key 覆盖' : '粘贴本班的 DeepSeek API Key (sk-...)'}">

          <label style="display:flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer">
            <input type="checkbox" id="ai-service-enabled" ${cfg.enabled ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--mint)">
            <span>开启本班 AI 服务总开关</span>
          </label>
          <div class="actions" style="margin-top:12px">
            <button type="submit" class="primary">保存接入配置</button>
            <button type="button" id="ai-test-btn">测试连通性</button>
          </div>
        </form>
      </section>

      <section class="card">
        <h2>班级用量统计</h2>
        <div class="ai-stats-grid">
          <div class="ai-stat-cell"><span>已启用成员</span><strong>${cfg.stats.enabledUsers} / ${cfg.stats.totalUsers}</strong></div>
          <div class="ai-stat-cell"><span>本月调用次数</span><strong>${cfg.stats.monthRequests} 次</strong></div>
          <div class="ai-stat-cell"><span>累计消耗 Token</span><strong>${formatTokens(cfg.stats.totalTokensUsed)}</strong></div>
        </div>
      </section>

      <section class="card">
        <div class="table-title"><h2>成员开关与 Token 额度分配</h2><span class="muted">按人自由分配，实时生效</span></div>
        <div class="ai-batch-bar">
          <label style="display:flex;align-items:center;gap:6px;margin:0;font-size:13px"><input type="checkbox" id="ai-select-all" style="width:16px;height:16px;accent-color:var(--mint)">全选</label>
          <button type="button" id="ai-batch-on">批量开启</button>
          <button type="button" id="ai-batch-off">批量关闭</button>
          <input type="number" id="ai-batch-limit" min="0" step="1000" placeholder="批量额度">
          <button type="button" id="ai-batch-set" class="primary">批量设额度</button>
        </div>
        <div id="ai-member-list">
          ${rows.map(r => `
            <div class="ai-member-row" data-user-row="${esc(r.userId)}">
              <input type="checkbox" class="ai-member-check" value="${esc(r.userId)}">
              <div class="ai-member-info">
                <strong>${esc(r.name)} <span class="muted" style="font-weight:400">${esc(r.officeName || (r.role === 'admin' ? '班长' : '学生'))}</span></strong>
                <small>学号 ${esc(r.studentNo)} · 已用 ${r.tokensUsed.toLocaleString()} / 剩 <span data-remaining>${r.remaining.toLocaleString()}</span>（${r.requestCount}次）</small>
              </div>
              <div class="ai-member-controls">
                <input type="number" class="ai-quota-input" min="0" step="1000" value="${r.tokenLimit}" aria-label="${esc(r.name)}的Token额度">
                <button type="button" data-save-quota="${esc(r.userId)}">保存额度</button>
                <button type="button" class="ai-toggle" role="switch" aria-label="${esc(r.name)}的 AI 权限" aria-checked="${r.enabled ? 'true' : 'false'}" data-toggle-ai="${esc(r.userId)}" title="${r.enabled ? '已开启' : '已关闭'}"></button>
              </div>
            </div>
          `).join('')}
        </div>
      </section>
    `;

    $('#ai-config-form', root).onsubmit = e => {
      e.preventDefault();
      busy(e.submitter, async () => {
        const apiKey = $('#ai-api-key', root).value.trim();
        const enabled = $('#ai-service-enabled', root).checked;
        await api('/ai/config', { apiKey, enabled });
        await refreshAiMe();
        toast('DeepSeek 接入配置已保存');
        await renderAiAdmin();
      });
    };

    $('#ai-test-btn', root).onclick = e => busy(e.currentTarget, async () => {
      const apiKey = $('#ai-api-key', root).value.trim();
      const res = await api('/ai/config/test', { apiKey });
      toast(`DeepSeek 连通成功（${res.model} · ${res.latencyMs}ms）`);
    });

    const getSelectedIds = () => $$('.ai-member-check:checked', root).map(c => c.value);
    $('#ai-select-all', root).onchange = e => {
      $$('.ai-member-check', root).forEach(c => { c.checked = e.target.checked; });
    };

    const list = $('#ai-member-list', root);
    const members = new Map(rows.map((r,i) => [r.userId, {r, el:list.children[i]}]));
    function showSwitch(el, enabled) {
      const toggle = $('.ai-toggle', el);
      toggle.setAttribute('aria-checked', String(enabled));
      toggle.title = enabled ? '已开启' : '已关闭';
    }

    async function saveMembers(ids, payload, btn, message) {
      if (!ids.length) return toast('请先勾选需要操作的成员');
      const targets = ids.map(id => members.get(id));
      if (targets.some(m => m.saving)) return toast('所选成员正在保存，请稍候');
      const switching = payload.enabled !== undefined;
      await busy(btn, async () => {
        for (const m of targets) {
          m.saving = true;
          $('.ai-toggle', m.el).disabled = true;
          if (switching) showSwitch(m.el, payload.enabled);
          else $('.ai-quota-input', m.el).disabled = true;
        }
        try {
          const res = await api('/ai/quotas', { userIds:ids, ...payload });
          if (!list.isConnected) return;
          if (res.updated !== ids.length) {
            toast('成员名单有变化，正在重新加载');
            return renderAiAdmin();
          }
          for (const {r,el} of targets) {
            if (switching) r.enabled = payload.enabled;
            else {
              r.tokenLimit = Math.floor(payload.tokenLimit);
              $('.ai-quota-input', el).value = r.tokenLimit;
              $('[data-remaining]', el).textContent = Math.max(0,r.tokenLimit-r.tokensUsed).toLocaleString();
            }
          }
          if (switching) $('.ai-stat-cell strong', root).textContent =
            rows.filter(r => r.enabled).length + ' / ' + cfg.stats.totalUsers;
          if (ids.includes(state.user.id)) void refreshAiMe();
          toast(message);
        } finally {
          for (const m of targets) {
            m.saving = false;
            showSwitch(m.el, m.r.enabled);
            $('.ai-toggle', m.el).disabled = false;
            $('.ai-quota-input', m.el).disabled = false;
          }
        }
      });
    }

    function batchUpdate(payload, btn, msg) {
      const ids = getSelectedIds();
      return saveMembers(ids, payload, btn, msg + '（共 ' + ids.length + ' 人）');
    }

    $('#ai-batch-on', root).onclick = e => batchUpdate({ enabled: true }, e.currentTarget, '已批量开启 AI 权限');
    $('#ai-batch-off', root).onclick = e => batchUpdate({ enabled: false }, e.currentTarget, '已批量关闭 AI 权限');
    $('#ai-batch-set', root).onclick = e => {
      const val = $('#ai-batch-limit', root).value.trim();
      if (val === '') { toast('请输入要批量设置的 Token 额度'); return; }
      batchUpdate({ tokenLimit: Number(val) }, e.currentTarget, `已批量设置额度为 ${Number(val).toLocaleString()} Tokens`);
    };

    list.onclick = e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.closest('[data-user-row]').dataset.userRow;
      const {r,el} = members.get(id);
      if (btn.hasAttribute('data-toggle-ai')) {
        saveMembers([id], {enabled:!r.enabled}, null, r.enabled ? '已关闭该成员 AI 权限' : '已开启该成员 AI 权限');
      } else {
        const value = $('.ai-quota-input', el).value;
        if (!value) return toast('请输入额度');
        saveMembers([id], {tokenLimit:Number(value)}, btn, '个人额度已更新');
      }
    };
  }

  return { renderAiEntry, renderAiChat, renderAiAdmin };
}
