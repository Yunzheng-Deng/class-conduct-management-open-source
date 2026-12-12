export function createFeedbackPage({state,api,$,esc,heading,busy,toast,dateTime,isAdmin,openDialog,closeDialog,newSubmissionId}){
  const options={attendance:'考勤问题',conduct:'操行分问题'};
  const kinds={issue:'使用问题',suggestion:'功能建议',other:'其他反馈',...options},labels={open:'待处理',processing:'处理中',resolved:'已处理'};
  return async function renderFeedback(){
    const root=$('#content'),manager=isAdmin();let page=1,scope=manager?'all':'mine',status='all',submissionId=newSubmissionId(),listSequence=0;
    const active=()=>root.isConnected&&state.view==='feedback';
    root.innerHTML=heading('考勤操行分反馈','')+`<section class="card feedback-compose"><h2>提交反馈</h2><p class="muted">请描述你遇到的考勤或操行分问题。反馈和回复仅本人及班长可查看。</p><form id="feedback-form"><label for="feedback-category">反馈类型</label><select id="feedback-category" name="category">${Object.entries(options).map(([value,label])=>`<option value="${value}" ${state.feedbackCategory===value?"selected":""}>${label}</option>`).join('')}</select><label for="feedback-message">具体内容</label><textarea id="feedback-message" name="message" required maxlength="2000" rows="5" placeholder="例如：哪一天的考勤或哪笔操行分记录需要核对"></textarea><div class="form-footer"><button class="primary" type="submit">提交反馈</button></div><p id="feedback-form-error" class="feedback-error" role="alert" hidden></p></form></section><section class="feedback-history" aria-labelledby="feedback-history-heading"><div class="feedback-toolbar"><h2 id="feedback-history-heading">${manager?'反馈记录':'我的反馈'}</h2><div class="feedback-filters">${manager?'<label class="sr-only" for="feedback-scope">查看范围</label><select id="feedback-scope"><option value="all">全部反馈</option><option value="mine">我的反馈</option></select>':''}<label class="sr-only" for="feedback-status">处理状态</label><select id="feedback-status"><option value="all">全部状态</option>${Object.entries(labels).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select><button id="feedback-refresh" type="button">刷新</button></div></div><div id="feedback-list" aria-live="polite"></div></section>`;
    if(manager)root.insertBefore($('.feedback-history',root),$('.feedback-compose',root));
    const form=$('#feedback-form',root),formError=$('#feedback-form-error',root);
    form.onsubmit=event=>{
      event.preventDefault();if(event.submitter?.disabled)return;
      const values=Object.fromEntries(new FormData(form));formError.hidden=true;
      if(!values.message.trim()){formError.textContent='请填写具体内容。';formError.hidden=false;return;}
      const controls=[...form.querySelectorAll('input,textarea,select')];controls.forEach(field=>field.disabled=true);
      busy(event.submitter,async()=>{
        try{
          await api('/feedback',{...values,submissionId});if(!active())return;
          form.reset();submissionId=newSubmissionId();toast('反馈已提交');page=1;await loadList();
        }catch(error){if(active()){formError.textContent=error.message;formError.hidden=false;}}
        finally{controls.forEach(field=>field.disabled=false);}
      });
    };
    $('#feedback-status',root).onchange=event=>{status=event.target.value;page=1;loadList();};
    const scopePicker=$('#feedback-scope',root);if(scopePicker)scopePicker.onchange=event=>{scope=event.target.value;page=1;loadList();};
    $('#feedback-refresh',root).onclick=()=>loadList();
    await loadList();
    async function loadList(){
      const sequence=++listSequence,list=$('#feedback-list',root);list.innerHTML='<div class="loading">正在读取反馈…</div>';
      try{
        const data=await api('/feedback?'+new URLSearchParams({scope,status,page}));if(!active()||sequence!==listSequence)return;
        const totalPages=Math.max(1,Math.ceil(data.count/20));
        if(page>totalPages){page=totalPages;return loadList();}
        list.innerHTML=data.rows.length?data.rows.map((row,index)=>`<article class="card feedback-item"><header class="feedback-item-head"><div><span class="feedback-category">${esc(kinds[row.topic || row.category])}</span>${row.title?.trim() ? `<h3>${esc(row.title)}</h3>` : ''}</div><span class="feedback-state feedback-state-${esc(row.status)}">${esc(labels[row.status])}</span></header><p class="feedback-meta">${manager?esc(row.author_name)+' · '+esc(row.author_number)+' · ':''}<time datetime="${esc(row.created_at)}">${esc(dateTime(row.created_at))}</time></p><p class="feedback-message">${esc(row.message)}</p>${row.reply?`<div class="feedback-reply"><strong>班长回复</strong><p>${esc(row.reply)}</p><small class="muted">${esc(dateTime(row.updated_at))}</small></div>`:''}${manager?`<div class="feedback-item-actions"><button type="button" data-feedback-reply="${index}">处理 / 回复</button></div>`:''}</article>`).join(''):'<div class="card empty">'+(status==='all'?'暂无反馈，欢迎提出问题或建议':'该状态下暂无反馈')+'</div>';
        if(data.count>20)list.insertAdjacentHTML('beforeend',`<div class="feedback-pagination"><button type="button" id="feedback-prev" ${page<=1?'disabled':''}>上一页</button><span>${page} / ${totalPages} 页 · ${data.count} 条</span><button type="button" id="feedback-next" ${page>=totalPages?'disabled':''}>下一页</button></div>`);
        list.querySelectorAll('[data-feedback-reply]').forEach(button=>button.onclick=()=>replyDialog(data.rows[Number(button.dataset.feedbackReply)]));
        const prev=$('#feedback-prev',root),next=$('#feedback-next',root);if(prev)prev.onclick=()=>{page--;loadList();};if(next)next.onclick=()=>{page++;loadList();};
      }catch(error){if(!active()||sequence!==listSequence)return;list.innerHTML=`<div class="notice error">${esc(error.message)}</div><button type="button" id="feedback-retry">重新读取</button>`;$('#feedback-retry',list).onclick=loadList;}
    }
    function replyDialog(row){
      openDialog(`<h2>处理反馈</h2>${row.title?.trim() ? `<h3>${esc(row.title)}</h3>` : ''}<p class="feedback-message">${esc(row.message)}</p><form id="feedback-reply-form"><label for="feedback-reply-status">处理状态</label><select id="feedback-reply-status" name="status">${Object.entries(labels).map(([value,label])=>`<option value="${value}" ${row.status===value?'selected':''}>${label}</option>`).join('')}</select><label for="feedback-reply-message">回复内容</label><textarea id="feedback-reply-message" name="reply" maxlength="2000" rows="5" placeholder="向反馈人说明处理结果或补充信息">${esc(row.reply)}</textarea><div class="form-footer"><button class="primary" type="submit">保存处理结果</button></div><p id="feedback-reply-error" class="feedback-error" role="alert" hidden></p></form>`);
      const form=$('#feedback-reply-form');form.onsubmit=event=>{
        event.preventDefault();busy(event.submitter,async()=>{
          try{await api('/feedback/'+encodeURIComponent(row.id),{...Object.fromEntries(new FormData(form)),version:row.version});closeDialog();toast('处理结果已保存');if(active())await loadList();}
          catch(error){const box=$('#feedback-reply-error',form);box.textContent=error.message;box.hidden=false;}
        });
      };
    }
  };
}
