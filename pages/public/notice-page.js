import {noticeHeaders,readNoticeWorkbook} from './notice-workbook.js';

export function createNoticePage({state,api,$,esc,heading,notice,busy,toast,dateTime,isAdmin}){
  let sequence=0;
  const loading='<div class="notice-loading" role="status"><div class="notice-loading-message"><span class="notice-loading-spinner" aria-hidden="true"></span>正在加载公示…</div></div>';
  return async function renderNotice(showLoading=false){
    const root=$('#content'),semester=state.semester,seq=++sequence;
    const query=new URLSearchParams({semester});
    if(showLoading)root.innerHTML=heading('操行分公示','')+loading;
    const {publications}=await api('/conduct-notice?'+query);
    const active=()=>seq===sequence&&root.isConnected&&state.view==='notice'&&state.semester===semester;
    if(!active())return;
    const term=state.semesters.find(s=>s.id===semester),canUpload=isAdmin()&&term?.status==='current';
    const title=item=>`第 ${item.number} 次公示`;
    const cards=publications.map((item,i)=>{
      const coverUrl=item.hasCover?'/api/conduct-notice?'+new URLSearchParams({semester,id:item.id,cover:'1',...(state.user.role==='advisor'?{class:state.user.classNumber}:{})}):item.cover;
      const cover=coverUrl?`<img src="${esc(coverUrl)}" alt="${title(item)}的 Excel 截图" loading="lazy" decoding="async" draggable="false">`:'<span class="notice-cover-placeholder">考勤与操行分记录表</span>';
      return `<button type="button" class="notice-tile" style="--notice-number:${Number(item.number)}" data-notice-item="${i}">${cover}<span class="notice-tile-caption"><strong>${title(item)}</strong><time datetime="${esc(item.date)}">${esc(item.date)}</time></span></button>`;
    }).join('');
    root.innerHTML=heading('操行分公示','',canUpload?'<button type="button" class="primary" id="notice-upload">新建公示</button>':'')+
      (canUpload?'<div id="notice-preview"></div>':'')+
      (cards?'<div class="notice-grid">'+cards+'</div>':'<div class="empty">本学期暂无操行分公示</div>');
    root.querySelectorAll('[data-notice-item]').forEach(button=>button.onclick=()=>busy(null,async()=>{
      const item=publications[Number(button.dataset.noticeItem)];
      const grid=button.closest('.notice-grid');
      grid.insertAdjacentHTML('afterend',loading);
      const indicator=grid.nextElementSibling;
      grid.remove();
      indicator.scrollIntoView({block:'center'});
      try{
        const {rows}=await api('/conduct-notice?'+new URLSearchParams({semester,id:item.id}));
        if(!active())return;
        root.innerHTML=heading(title(item),esc(item.date),'<button type="button" id="notice-back">返回公示列表</button>')+`<section class="card notice-sheet-card notice-readonly">${sheet(rows)}</section>`;
        $('#notice-back',root).onclick=()=>renderNotice().catch(error=>toast(error.message));
      }finally{
        if(active()&&indicator.isConnected)indicator.replaceWith(grid);
      }
    }));
    if(!canUpload)return;
    const preview=$('#notice-preview',root),upload=$('#notice-upload',root);
    upload.onclick=()=>{
      const firstDate='2026-11-10';
      const localToday=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
      const date=!publications.length&&term.start_date<=firstDate&&term.end_date>=firstDate?firstDate:localToday;
      preview.innerHTML=`<form class="card" id="notice-form"><h2>${title({number:publications.length+1})}</h2><label for="notice-date">公示日期</label><input id="notice-date" type="date" name="date" min="${esc(term.start_date)}" max="${esc(term.end_date)}" value="${esc(date)}" required><label for="notice-cover">Excel 截图</label><input id="notice-cover" type="file" name="cover" accept="image/png,image/jpeg,image/webp" required><label for="notice-file">Excel 表格</label><input type="file" id="notice-file" name="workbook" accept=".xlsx" required><div class="form-footer"><button type="button" id="notice-cancel">取消</button><button type="submit" class="primary">预览公示</button></div></form>`;
      const form=$('#notice-form',preview);
      $('#notice-cancel',form).onclick=()=>preview.replaceChildren();
      form.onsubmit=e=>{
        e.preventDefault();
        const data=new FormData(form);
        busy(e.submitter,async()=>{
          const [rows,cover]=await Promise.all([readNoticeWorkbook(data.get('workbook')),readCover(data.get('cover'))]);
          if(!active()||!form.isConnected)return;
          preview.innerHTML=`<section class="card notice-sheet-card"><div class="table-title"><h2>发布预览</h2><span>${esc(data.get('date'))} · ${rows.length} 人</span></div><img class="notice-cover-preview" src="${esc(cover)}" alt="公示截图预览">${sheet(rows)}<div class="form-footer"><button type="button" id="notice-cancel">返回修改</button><button type="button" class="primary" id="notice-publish">确认发布</button></div></section>`;
          $('#notice-cancel',preview).onclick=()=>preview.replaceChildren(form);
          $('#notice-publish',preview).onclick=event=>busy(event.currentTarget,async()=>{
            await api('/conduct-notice',{semesterId:semester,rows,date:data.get('date'),cover});
            toast('操行分公示已发布');
            if(active())await renderNotice();
          });
        });
      };
    };
  };

  function sheet(rows){
    return `<div class="table-wrap" tabindex="0" aria-label="全班操行分和考勤公示表"><table class="notice-sheet"><colgroup>${noticeHeaders.map(()=>'<col>').join('')}</colgroup><thead><tr><th colspan="12">软件技术${state.user.classNumber||'10001'}班考勤操行分记录表</th></tr><tr>${noticeHeaders.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((cell,i)=>i===0?`<th scope="row">${esc(cell)}</th>`:`<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td colspan="12">注：基础分为290分；最终得分＝基础分＋累计加分－累计扣分</td></tr></tfoot></table></div>`;
  }
}

async function readCover(file){
  if(!file.size||file.size>12*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请选择不超过 12 MB 的 PNG、JPEG 或 WebP 截图');
  let image;
  try{image=await createImageBitmap(file);}catch{throw Error('无法读取截图，请换一张图片');}
  try{
    const canvas=document.createElement('canvas');
    const context=canvas.getContext('2d');
    let scale=Math.min(1,1100/image.width,780/image.height);
    for(let attempt=0;attempt<8;attempt++){
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      context.fillStyle='#fff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',0.8);
      if(data.length<=96000)return data;
      scale*=0.8;
    }
    throw Error('截图太大，请裁剪后重试');
  }finally{image.close();}
}
