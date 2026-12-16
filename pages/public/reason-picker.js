let cache=new WeakMap();

export function clearCommonReasonsCache(){cache=new WeakMap();}

export function groupCommonReasons(rows){
  const list=Array.isArray(rows)?rows:[];
  return {
    plus:list.filter(r=>r.group_type==='plus'),
    minus:list.filter(r=>r.group_type==='minus')
  };
}

export function formatDefaultPoints(row){
  const val=(Number(row.default_tenths||0)/10).toFixed(1).replace(/\.0$/,'');
  return (row.group_type==='minus'?'-':'+')+val;
}

const svg=body=>`<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const plusIcon=svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>');
const minusIcon=svg('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>');
const titleIcon=svg('<path d="M4 6h16M4 12h10M4 18h7"/><path d="m16 15 2 2 4-4"/>');
const closeIcon=svg('<path d="M5 5l14 14M19 5 5 19"/>');

export function bindReasonPicker(form,prefix,{api,esc,toast,isAdmin,classKey}){
  const input=form.querySelector(`#${prefix}-reason`);
  const direction=form.querySelector(`#${prefix}-direction`);
  const amount=form.querySelector(`#${prefix}-amount`);
  const trigger=input?.nextElementSibling;
  if(!input||!trigger||!trigger.matches('.period-toggle'))return;

  const fillReason=item=>{
    if(!input.isConnected)return;
    input.value=item.name;
    if(direction){
      direction.value=item.group_type;
      direction.dispatchEvent(new Event('change',{bubbles:true}));
    }
    if(amount){
      amount.value=String(Number(item.default_tenths)/10);
      amount.dispatchEvent(new Event('input',{bubbles:true}));
      amount.dispatchEvent(new Event('change',{bubbles:true}));
    }
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));

  };

  const shortcuts=document.createElement('div');
  const showShortcuts=rows=>{
    shortcuts.replaceChildren();
    for(const item of rows.slice(0,4)){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=item.name+' '+formatDefaultPoints(item);
      button.onclick=()=>fillReason(item);
      shortcuts.append(button);
    }
  };
  if(prefix==='entry'){
    shortcuts.className='dash-chips';
    input.parentElement.after(shortcuts);
    const previous=cache.get(classKey);
    if(previous?.until>Date.now())showShortcuts(previous.rows);
    else api('/common-reasons').then(({rows})=>{
      if(!input.isConnected||cache.get(classKey)!==previous)return;
      cache.set(classKey,{rows,until:Date.now()+30000});
      showShortcuts(rows);
    }).catch(()=>{/* The full picker offers a retry. */});
  }
  trigger.onclick=async()=>{
    document.getElementById('reason-picker')?.remove();
    const dialog=document.createElement('dialog');
    dialog.id='reason-picker';
    dialog.setAttribute('aria-label','选择常用事由');
    document.body.append(dialog);

    const canManage=typeof isAdmin==='function'&&isAdmin();
    const key=classKey;
    const cached=cache.get(key);
    let managing=false,editingId='',loading=!cached||cached.until<Date.now(),loadError='',saving=false;
    let rows=cached?.rows||[];
    const remember=()=>{cache.set(key,{rows,until:Date.now()+30000});showShortcuts(rows);};
    const report=error=>{
      if(error.status===409)cache.delete(key);
      const status=dialog.querySelector('.reason-error');
      if(status){status.textContent=error.message;status.scrollIntoView({block:'nearest'});}
    };

    const position=()=>{
      if(innerWidth<=768){dialog.style.left=dialog.style.top='';return;}
      const box=input.getBoundingClientRect();
      dialog.style.left=Math.max(8,Math.min(innerWidth-dialog.offsetWidth-10,box.right-dialog.offsetWidth))+'px';
      dialog.style.top=Math.max(8,Math.min(innerHeight-dialog.offsetHeight-10,box.bottom+8))+'px';
    };

    const applyReason=item=>{fillReason(item);dialog.close();};

    const renderGroup=(type,label,iconHtml,items)=>{
      if(direction&&![...direction.options].some(o=>o.value===type))return '';
      if(!items.length){
        return `<div class="period ${type==='minus'?'is-minus':''}">${iconHtml}${label}</div><p class="reason-empty-group">暂无${label}</p>`;
      }
      const currentName=input.value.trim();
      const body=managing
        ? `<div class="reason-manage-list">${items.map(r=>`<div class="reason-manage-item"><div class="reason-manage-main"><strong>${esc(r.name)}</strong><span class="reason-pts ${r.group_type==='minus'?'negative':'positive'}">${esc(formatDefaultPoints(r))} 分</span></div><div class="reason-manage-ops"><button type="button" class="reason-mini" data-edit="${esc(r.id)}">修改</button><button type="button" class="reason-mini danger" data-del="${esc(r.id)}">删除</button></div></div>`).join('')}</div>`
        : `<div class="reason-grid">${items.map(r=>`<button type="button" class="reason-chip ${r.group_type==='minus'?'is-minus':''}" data-pick="${esc(r.id)}" aria-pressed="${currentName===r.name&&direction.value===r.group_type?'true':'false'}"><span class="reason-chip-name">${esc(r.name)}</span><span class="reason-pts ${r.group_type==='minus'?'negative':'positive'}">${esc(formatDefaultPoints(r))}</span></button>`).join('')}</div>`;
      return `<div class="period ${type==='minus'?'is-minus':''}">${iconHtml}${label}${type==='plus'&&!managing?'<small>选后仍可修改</small>':''}</div>${body}`;
    };

    const paint=()=>{
      const editing=editingId?rows.find(r=>r.id===editingId):null;
      const {plus,minus}=groupCommonReasons(rows);
      const manageBtn=canManage&&!loading&&!loadError?`<button type="button" class="reason-mode-btn" data-toggle-manage>${managing?'完成':'管理'}</button>`:'';
      let content='';
      if(loading){
        content='<p class="reason-empty-state">正在读取本班常用事由…</p>';
      }else if(loadError){
        content=`<p class="reason-empty-state">${esc(loadError)}</p><div class="reason-empty-actions"><button type="button" data-retry>重新读取</button></div>`;
      }else{
        const formHtml=managing?`<form class="reason-editor" id="reason-editor-form">
          <div class="reason-editor-row">
            <label>分组<select name="groupType"><option value="plus" ${editing?.group_type==='minus'?'':'selected'}>加分事由</option><option value="minus" ${editing?.group_type==='minus'?'selected':''}>扣分事由</option></select></label>
            <label>默认分值<input name="points" type="number" min="0.5" max="10000" step="0.5" required inputmode="decimal" placeholder="如 0.5、1、2" value="${editing?esc(String(editing.default_tenths/10)):''}"></label>
          </div>
          <label>事由名称<input name="name" required maxlength="80" placeholder="例如：志愿服务、早自习全勤、卫生值日" value="${editing?esc(editing.name):''}"></label>
          <div class="reason-editor-actions">
            ${editing?'<button type="button" data-cancel-edit>取消修改</button>':''}
            <button type="submit" class="ok">${editing?'保存修改':'新增常用事由'}</button>
          </div>
        </form>`:'';
        const emptyHint=!rows.length&&!managing
          ? `<p class="reason-empty-state">${canManage?'本班暂未设置常用事由，点击下方按钮添加，或直接在输入框自由填写。':'本班暂未设置常用事由，可直接手动填写事由与分值。'}</p>${canManage?'<div class="reason-empty-actions"><button type="button" class="ok" data-toggle-manage>添加常用事由</button></div>':''}`
          : renderGroup('plus','加分事由',plusIcon,plus)+renderGroup('minus','扣分事由',minusIcon,minus);
        content=formHtml+emptyHint;
      }
      dialog.innerHTML=`<div class="sheet"><div class="handle"></div>
        <div class="title"><i>${titleIcon}</i><h2>${managing?'管理常用事由':'选择常用事由'}</h2><div class="title-actions">${manageBtn}<button type="button" class="close" aria-label="关闭">${closeIcon}</button></div></div>
        <div class="reason-body"><div role="alert" class="reason-error"></div>${content}</div></div>`;

      const editor=dialog.querySelector('#reason-editor-form');
      if(editor){
        editor.onsubmit=async event=>{
          event.preventDefault();
          const submitBtn=editor.querySelector('button[type="submit"]');
          const fd=new FormData(editor);
          const groupType=String(fd.get('groupType')||'plus');
          const name=String(fd.get('name')||'').trim();
          const pts=Number(fd.get('points'));
          if(!name){toast('请填写常用事由名称');return;}
          if(!Number.isFinite(pts)||pts<0.5||Math.abs(pts*2-Math.round(pts*2))>1e-8){toast('默认分值须为 0.5 的倍数（至少 0.5）');return;}
          if(saving)return;
          saving=true;submitBtn.disabled=true;
          try{
            const res=await api('/common-reasons',{
              action:editingId?'update':'create',
              ...(editingId?{id:editingId,version:editing.version}:{}),
              groupType,name,points:pts
            });
            rows=res.rows||[];
            remember();
            toast(editingId?'常用事由已修改':'已新增常用事由');
            editingId='';
            paint();
            position();
          }catch(error){
            report(error);
          }finally{
            saving=false;
            if(submitBtn.isConnected)submitBtn.disabled=false;
          }
        };
      }
    };

    const loadRows=async()=>{
      loading=true;loadError='';paint();
      try{
        const res=await api('/common-reasons');
        rows=res.rows||[];
        remember();
      }catch(error){
        loadError=error.message||'读取常用事由失败';
      }finally{
        loading=false;
        if(dialog.open){paint();position();}
      }
    };

    dialog.onclick=async event=>{
      if(saving)return;
      const button=event.target.closest('button');
      if(!button){
        const box=dialog.getBoundingClientRect();
        if(event.clientX<box.left||event.clientY<box.top||event.clientX>box.right||event.clientY>box.bottom)dialog.close();
        return;
      }
      if(button.matches('.close'))return dialog.close();
      if(button.hasAttribute('data-retry'))return loadRows();
      if(button.hasAttribute('data-toggle-manage')){
        managing=!managing;editingId='';paint();position();return;
      }
      if(button.hasAttribute('data-cancel-edit')){
        editingId='';paint();position();return;
      }
      if(button.hasAttribute('data-pick')){
        const item=rows.find(r=>r.id===button.dataset.pick);
        if(item)applyReason(item);
        return;
      }
      if(button.hasAttribute('data-edit')){
        editingId=button.dataset.edit;paint();position();
        dialog.querySelector('#reason-editor-form input[name="name"]')?.focus();
        return;
      }
      if(button.hasAttribute('data-del')){
        const item=rows.find(r=>r.id===button.dataset.del);
        if(!item)return;
        if(!confirm(`确认删除常用事由“${item.name}”？\n删除后仅不再出现在快捷列表，不影响已有历史记录。`))return;
        saving=true;button.disabled=true;
        try{
          const res=await api('/common-reasons',{action:'delete',id:item.id,version:item.version});
          rows=res.rows||[];
          remember();
          if(editingId===item.id)editingId='';
          toast('常用事由已删除');
          paint();position();
        }catch(error){
          report(error);
          if(button.isConnected)button.disabled=false;
        }finally{saving=false;}
      }
    };

    dialog.oncancel=e=>{if(saving)e.preventDefault();};
    dialog.onclose=()=>{
      window.removeEventListener('resize',position);
      trigger.setAttribute('aria-expanded','false');
      dialog.remove();
    };

    paint();
    trigger.setAttribute('aria-expanded','true');
    dialog.showModal();
    position();
    window.addEventListener('resize',position);
    if(loading)await loadRows();
  };
}
