import {noticeHeaders,legacyNoticeHeaders,readNoticeWorkbook} from './notice-workbook.js';
import {renderNoticeImage} from './notice-image.js';
export function createNoticePage({state,api,$,esc,heading,notice,busy,toast,dateTime,isAdmin,openDialog,closeDialog}){
  let sequence=0;
  const loading='<div class="notice-loading" role="status"><div class="notice-loading-message"><span class="notice-loading-spinner" aria-hidden="true"></span>正在加载公示…</div></div>';
  return async function renderNotice(showLoading=false){
    const root=$('#content'),semester=state.semester,seq=++sequence;
    if(showLoading)root.innerHTML=heading('操行分公示','')+loading;
    const {publications,nextNumber}=await api('/conduct-notice?'+new URLSearchParams({semester}));
    const active=()=>seq===sequence&&root.isConnected&&state.view==='notice'&&state.semester===semester;
    if(!active())return;
    const term=state.semesters.find(s=>s.id===semester),canManage=isAdmin()&&term?.status==='current';
    const title=item=>`第 ${item.number} 次公示`;
    const coverUrl=item=>'/api/conduct-notice?'+new URLSearchParams({semester,id:item.id,cover:'1',version:item.version||1,...(state.user.role==='advisor'?{class:state.user.classNumber}:{})});
    const cards=publications.map((item,i)=>`<article class="notice-publication" style="--notice-number:${Number(item.number)}"><button type="button" class="notice-tile" data-notice-item="${i}"><img src="${esc(coverUrl(item))}" alt="${title(item)}表格局部预览，点击查看完整表格" loading="lazy" decoding="async" draggable="false"><span class="notice-tile-caption"><strong>${title(item)}</strong><time datetime="${esc(item.date)}">${esc(item.date)}</time></span></button>${canManage?`<div class="notice-card-actions"><button type="button" data-notice-edit="${i}">修改</button><button type="button" class="danger" data-notice-delete="${i}">删除</button></div>`:''}</article>`).join('');
    root.innerHTML=heading('操行分公示','',canManage?'<button type="button" class="primary" id="notice-upload">新建公示</button>':'')+(canManage?'<div id="notice-preview"></div>':'')+(cards?'<div class="notice-grid">'+cards+'</div>':'<div class="empty">本学期暂无操行分公示</div>');
    root.querySelectorAll('[data-notice-item]').forEach(button=>button.onclick=()=>busy(null,async()=>{
      const item=publications[Number(button.dataset.noticeItem)];
      const data=await api('/conduct-notice?'+new URLSearchParams({semester,id:item.id}));if(!active())return;
      root.innerHTML=heading(title(item),esc(data.date||item.date),'<button type="button" id="notice-back">返回公示列表</button>')+`<section class="card notice-sheet-card notice-readonly">${sheet(data.rows,data.title,data.footer,data.headers)}</section>`;
      $('#notice-back',root).onclick=()=>renderNotice().catch(error=>toast(error.message));
    }));
    if(!canManage)return;
    const preview=$('#notice-preview',root);
    $('#notice-upload',root).onclick=()=>openEditor();
    root.querySelectorAll('[data-notice-edit]').forEach(button=>button.onclick=()=>busy(button,()=>openEditor(publications[Number(button.dataset.noticeEdit)])));
    root.querySelectorAll('[data-notice-delete]').forEach(button=>button.onclick=()=>confirmDelete(publications[Number(button.dataset.noticeDelete)]));
    function confirmDelete(item){
      openDialog(`<h2>删除${title(item)}</h2><p>公示日期：${esc(item.date)}</p><p>确认删除这次公示？删除后同学将无法查看，操作记录会保留。</p><div class="form-footer"><button type="button" id="notice-delete-cancel">取消</button><button type="button" class="danger" id="notice-delete-confirm">确认删除</button></div>`);
      $('#notice-delete-cancel').onclick=closeDialog;
      $('#notice-delete-confirm').onclick=event=>busy(event.currentTarget,async()=>{
        await api('/conduct-notice',{action:'void',semesterId:semester,id:item.id,version:item.version||1});closeDialog();toast('公示已删除');if(active())await renderNotice();
      });
    }
    async function openEditor(item){
      const previous=item?await api('/conduct-notice?'+new URLSearchParams({semester,id:item.id})):null;if(!active())return;
      const firstDate='2026-11-10',localToday=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
      const suggestedDate=(nextNumber||publications.length+1)===1&&term.start_date<=firstDate&&term.end_date>=firstDate?firstDate:localToday;
      const date=previous?.date||item?.date||suggestedDate,number=item?.number||nextNumber||publications.length+1;
      preview.innerHTML=`<form class="card notice-editor" id="notice-form"><h2>${item?'修改':'新建'}${title({number})}</h2><label for="notice-date">公示日期</label><input id="notice-date" type="date" name="date" min="${esc(term.start_date)}" max="${esc(term.end_date)}" value="${esc(date)}" required><label for="notice-file">${item?'替换 Excel 表格（不替换可留空）':'Excel 表格'}</label><input type="file" id="notice-file" name="workbook" accept=".xlsx" ${item?'':'required'}><p class="muted">上传 Excel 后自动生成完整表格预览，无需另传截图。</p><div class="form-footer"><button type="button" id="notice-cancel">取消</button><button type="submit" class="primary">预览公示</button></div></form>`;
      const form=$('#notice-form',preview);$('#notice-cancel',form).onclick=()=>preview.replaceChildren();form.scrollIntoView({block:'start',behavior:'smooth'});
      form.onsubmit=event=>{
        event.preventDefault();const data=new FormData(form);
        busy(event.submitter,async()=>{
          const file=data.get('workbook'),document=file?.size?await readNoticeWorkbook(file,{details:true}):previous;
          if(!document)throw Error('请选择要公示的 Excel 表格');
          if(!active()||!form.isConnected)return;
          const options={headers:document.headers||legacyNoticeHeaders,title:document.title||`软件技术${state.user.classNumber}班考勤操行分记录表`,...(document.footer?{footer:document.footer}:{})};
          const cover='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(renderNoticeImage(document.rows,options));
          preview.innerHTML=`<section class="card notice-sheet-card notice-editor"><div class="table-title"><h2>${item?'修改':'发布'}预览 · ${title({number})}</h2><span>${esc(data.get('date'))} · ${document.rows.length} 人</span></div><img class="notice-cover-preview notice-cover-full" src="${esc(cover)}" alt="包含全部学生及全部列的完整表格预览"><div class="form-footer"><button type="button" id="notice-cancel">返回修改</button><button type="button" class="primary" id="notice-publish">${item?'确认修改':'确认发布'}</button></div></section>`;
          $('#notice-cancel',preview).onclick=()=>{preview.replaceChildren(form);const submit=$('button[type="submit"]',form);submit.disabled=false;submit.textContent='预览公示';};
          $('#notice-publish',preview).onclick=event=>busy(event.currentTarget,async()=>{
            await api('/conduct-notice',{action:item?'update':'publish',semesterId:semester,...(item?{id:item.id,version:previous.version}:{}),rows:document.rows,headers:document.headers||legacyNoticeHeaders,date:data.get('date'),title:document.title||'',footer:document.footer||''});
            toast(item?'公示已修改':'操行分公示已发布');if(active())await renderNotice();
          });
        });
      };
    }
  };
  function sheet(rows,title,footer,headers=legacyNoticeHeaders){
    return `<div class="table-wrap" tabindex="0" aria-label="全班操行分和考勤公示表"><table class="notice-sheet"><colgroup>${headers.map(()=>'<col>').join('')}</colgroup><thead><tr><th colspan="12">${esc(title||`软件技术${state.user.classNumber}班考勤操行分记录表`)}</th></tr><tr>${headers.map(label=>`<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((cell,i)=>i===0?`<th scope="row">${esc(cell)}</th>`:`<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td colspan="12">${esc(footer||'注：基础分为290分；最终得分＝基础分＋累计加分－累计扣分')}</td></tr></tfoot></table></div>`;
  }
}
