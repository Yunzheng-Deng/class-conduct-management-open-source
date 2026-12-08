export function openAgentTokens({user,api,esc,dateTime,openDialog,busy,toast}){
  let canWrite=false;
  openDialog(`<h2>个人接入令牌</h2><p class="muted">软件技术 ${esc(user.classNumber)} 班</p>
    <form id="agent-token-form" autocomplete="off">
      <label for="agent-label">名称</label><input id="agent-label" name="label" required maxlength="60">
      <label for="agent-scope">权限</label><select id="agent-scope" name="scope"><option value="read">只读</option></select>
      <label for="agent-days">有效期</label><select id="agent-days" name="days"><option value="1">1 天</option><option value="7">7 天</option><option value="30">30 天</option></select>
      <button class="primary" type="submit">签发令牌</button>
    </form>
    <div id="agent-issued" hidden>
      <label for="agent-secret">新令牌（仅显示一次）</label>
      <input id="agent-secret" type="text" readonly autocomplete="off" spellcheck="false">
      <button type="button" id="agent-copy">复制令牌</button>
    </div>
    <h3>有效令牌</h3><div id="agent-token-list" aria-live="polite">正在读取…</div>`);
  const dialog=document.querySelector('#dialog');
  const form=dialog.querySelector('#agent-token-form'),issued=dialog.querySelector('#agent-issued');
  const secret=dialog.querySelector('#agent-secret'),list=dialog.querySelector('#agent-token-list');
  const isOpen=()=>dialog.open&&form.isConnected;
  dialog.addEventListener('close',()=>{secret.value='';issued.hidden=true;},{once:true});

  async function load(){
    const {rows,writeAllowed}=await api('/agent-tokens');
    canWrite=writeAllowed===true;
    if(!isOpen())return;
    const scope=form.elements.scope;
    if(canWrite&&!scope.querySelector('option[value="write"]'))scope.add(new Option('读写','write'));
    list.innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>名称</th><th>权限</th><th>到期时间</th><th>操作</th></tr></thead>
      <tbody>${rows.map(row=>`<tr><td>${esc(row.label)}</td><td>${row.scope==='write'?'读写':'只读'}</td><td>${esc(dateTime(row.expires_at))}</td>
        <td><button type="button" class="danger" data-revoke="${esc(row.id)}" aria-label="撤销 ${esc(row.label)}">撤销</button></td></tr>`).join('')}</tbody></table></div>`
      :'<p class="muted">暂无有效令牌。</p>';
  }
  list.onclick=event=>{
    const button=event.target.closest('button[data-revoke]');
    if(!button)return;
    busy(button,async()=>{
      await api('/agent-tokens',{action:'revoke',id:button.dataset.revoke});
      secret.value='';issued.hidden=true;
      await load();
      toast('令牌已撤销');
    });
  };
  form.onsubmit=event=>{
    event.preventDefault();
    const values=new FormData(form);
    busy(form.querySelector('button[type=submit]'),async()=>{
      const result=await api('/agent-tokens',{action:'issue',label:values.get('label'),scope:values.get('scope'),days:Number(values.get('days'))});
      if(!isOpen())return;
      secret.value=result.token;issued.hidden=false;
      secret.focus();secret.select();
      await load();
    });
  };
  dialog.querySelector('#agent-copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(secret.value);toast('令牌已复制');}
    catch{secret.focus();secret.select();toast('请复制所选令牌');}
  };
  load().catch(error=>{if(isOpen())list.textContent=error.message;});
}
