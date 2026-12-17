import {attendanceKinds,attendanceReason,attendancePeriods} from './attendance.js';

const art='<svg class="art" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">'+Array.from({length:24},(_,i)=>'<path d="M-40 '+(256-i*3)+' C125 '+(206-i*2)+' 193 '+(260-i*10)+' 301 '+(91-i*1.4)+' S436 '+(30+i*5)+' 480 '+(96+i*3)+'" fill="none" stroke="#c2ffe9" stroke-width=".8" stroke-opacity=".22"/>').join('')+'<circle cx="366" cy="-6" r="100" fill="#bbfdec" opacity=".07"/></svg>';
function hero(title,number,unit,stats,badge){
  return `<section class="dash-hero">${art}<div class="dash-title">${title}${badge?`<small>${badge}</small>`:''}</div><div class="dash-value">${number}<small>${unit}</small></div><div class="dash-stats">${stats.map(([name,n])=>`<div>${name}<strong>${n}</strong></div>`).join('')}</div></section>`;
}

function attendanceChart(rows,{esc,term}){
  const groups=new Map();
  if(rows.length&&term?.start_date&&term.end_date){
    const from=new Date(term.start_date+'T00:00:00Z');
    from.setUTCDate(1);
    const to=[term.end_date,new Date(Date.now()+28800000).toISOString().slice(0,10)].sort()[0];
    while(Number.isFinite(+from)&&from.toISOString().slice(0,10)<=to&&groups.size<12){
      groups.set(from.toISOString().slice(0,7),0);
      from.setUTCMonth(from.getUTCMonth()+1);
    }
  }
  for(const row of [...rows].reverse()){
    const day=row.occurred_on;
    let label=day.replace(/^(\d{4}-\d\d)-\d\d$/,'$1');
    if(/^\d+月$/.test(label))label=[...groups.keys()].find(m=>Number(m.slice(5))===parseInt(day))||day;
    groups.set(label,(groups.get(label)||0)+1);
  }
  let html=`<div class="dash-title"><h2>每月考勤记录</h2><span>本学期</span></div>`;
  if(!groups.size)return html+'<div class="empty">暂无记录</div>';
  const max=Math.max(...groups.values());
  return html+[...groups].map(([month,n])=>`<div class="dash-bar"><span>${esc(month.replace(/^\d{4}-(\d\d)$/ ,(_,m)=>Number(m)+' 月'))}</span><i><b style="width:${n/max*100}%"></b></i><strong>${n}</strong></div>`).join('');
}

// 仅标注月份的记录按学期归年。无法确定月份的期间单独汇总。
export function scoreMonths(rows,term){
  const first=term?.start_date?.slice(0,7),last=term?.end_date?.slice(0,7);
  const groups=new Map();
  function monthKey(day){
    if(/^\d{4}-\d{2}-\d{2}$/.test(day))return day.slice(0,7);
    const match=/^(\d{1,2})月$/.exec(day);
    if(!match||!first||!last)return '';
    const mm=match[1].padStart(2,'0');
    const candidates=[...new Set([first.slice(0,4),last.slice(0,4)])]
      .map(year=>year+'-'+mm).filter(key=>key>=first&&key<=last);
    return candidates.length===1?candidates[0]:'';
  }
  for(const row of rows){
    const key=monthKey(row.occurred_on);
    if(!groups.has(key))groups.set(key,{key,plus:0,minus:0,rows:[]});
    const group=groups.get(key),value=Number(row.score_tenths);
    group.rows.push(row);
    if(value>0)group.plus+=value;
    else group.minus+=value;
  }
  return [...groups.values()].sort((a,b)=>b.key.localeCompare(a.key));
}

export function mountScoreMonths(panel,rows,ctx,now){
  const groups=scoreMonths(rows,ctx.term);
  const crossYear=new Set(groups.filter(g=>g.key).map(g=>g.key.slice(0,4))).size>1;
  const label=key=>!key?'其他期间':(crossYear?key.slice(0,4)+'年':'')+Number(key.slice(5))+' 月';
  const amount=n=>`<strong class="${n>0?'positive':n<0?'negative':''}">${ctx.signed(n)}</strong>`;
  const total=groups.reduce((sum,g)=>sum+g.plus+g.minus,0);
  function summary(){
    panel.innerHTML='<div class="dash-title"><h2>每月加扣分</h2><span>本学期</span></div>'+
      (groups.length?`<div class="month-grid month-head"><span>月份</span><span>加分</span><span>扣分</span><span>净变化</span></div>
        <div class="month-rows">${groups.map((g,i)=>`<button type="button" class="month-grid${g.key===now?' current-month':''}" data-month-index="${i}">
          <span>${label(g.key)}</span>${amount(g.plus)}${amount(g.minus)}${amount(g.plus+g.minus)}</button>`).join('')}</div>
        <div class="dash-title month-total"><span>本学期净变化</span>${amount(total)}</div>`:
        '<div class="empty">本学期暂无操行分记录</div>');
    panel.querySelectorAll('[data-month-index]').forEach((button,i)=>button.onclick=()=>{
      const group=groups[i],offset=panel.scrollTop;
      panel.innerHTML=`<div class="dash-title"><h2>${label(group.key)}明细</h2><button type="button" class="month-back">‹ 返回汇总</button></div>
        <div class="month-items">${details(group.rows,false,ctx)}</div>`;
      bindDetails(panel,group.rows,false,ctx);
      panel.scrollTop=0;
      const back=panel.querySelector('.month-back');
      back.focus({preventScroll:true});
      back.onclick=()=>{
        summary();
        panel.scrollTop=offset;
        panel.querySelector('[data-month-index="'+i+'"]').focus({preventScroll:true});
      };
    });
  }
  summary();
}

function details(rows,attendance,ctx,group=false){
  const {esc,signed,points}=ctx;
  if(!rows.length)return '<div class="empty">本学期暂无'+(attendance?'考勤':'操行分')+'记录</div>';
  return rows.map((r,i)=>{
    const title=attendance?attendanceKinds[r.kind]:r.reason_name;
    const value=attendance?(r.kind==='leave'?'1 次':`−${points(r.deduction_tenths||0)} 分`):signed(r.score_tenths);
    const info=attendance?attendancePeriods(r.periods):'';
    const up=!attendance&&r.score_tenths>0;
    return `<button type="button" class="dash-item ${attendance?'calendar':up?'gain':'loss'}" data-row="${i}">
      <i aria-hidden="true">${attendance?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4"/></svg>':up?'↗':'↘'}</i>
      <span><strong>${esc((group?r.name+' · ':'')+title)}</strong><small>${esc([r.occurred_on,info].filter(Boolean).join(' · '))}</small></span>
      <b>${esc(value)}</b><span aria-hidden="true">›</span></button>`;
  }).join('');
}

function bindDetails(container,rows,attendance,{esc,signed,points,openDialog}){
  container.querySelectorAll('[data-row]').forEach(button=>button.onclick=()=>{
    const r=rows[Number(button.dataset.row)];
    const title=attendance?attendanceKinds[r.kind]:r.reason_name;
    const reason=attendance?(r.original_text||[attendanceReason(r),attendancePeriods(r.periods)].filter(Boolean).join(' · ')):'';
    const value=attendance?(r.kind==='leave'?'不扣分':'扣 '+points(r.deduction_tenths||0)+' 分'):signed(r.score_tenths)+' 分';
    openDialog(`<h2 class="dash-long">${esc(title)}</h2><p>${esc([r.name,r.occurred_on].filter(Boolean).join(' · '))}</p><p class="dash-long">${esc(reason)}</p><strong>${esc(value)}</strong>`);
  });
}

async function recent(panel,attendance,ctx){
  const {state,api,esc}=ctx;
  try{
    const query=new URLSearchParams({semester:state.semester,status:'valid',page:1});
    const {rows}=await api('/'+(attendance?'attendance':'records')+'?'+query);
    if(!panel.isConnected)return;
    panel.innerHTML='<div class="dash-title"><h2>近期记录</h2><span>按发生日期倒序</span></div>'+details(rows.slice(0,5),attendance,ctx,true);
    bindDetails(panel,rows,attendance,ctx);
  }catch(e){if(panel.isConnected)panel.innerHTML='<p role="alert">'+esc(e.message)+'</p>';}
}

function management(root,user){
  const grid=root.querySelector('.hub-grid');
  const items=[...grid.querySelectorAll('.hub-link')];
  const account=items.find(el=>el.dataset.nav==='settings');
  const term=items.find(el=>el.dataset.nav==='termSwitch');
  const feedback=items.find(el=>el.dataset.nav==='feedback');
  const tools=items.filter(el=>el!==account&&el!==term&&el!==feedback);
  grid.innerHTML='<section class="card"><h2>个人与账号</h2></section><section class="card"><h2>'+(tools.length?(user.role==='advisor'?'班级数据':'班级管理'):'反馈')+'</h2></section>';
  account.querySelector('strong').textContent=user.name;
  feedback.querySelector('strong').textContent='反馈';
  grid.firstElementChild.append(account,term);
  if(tools.length)grid.firstElementChild.append(feedback);
  grid.lastElementChild.append(...(tools.length?tools:[feedback]));
}

export {hero,attendanceChart,details,bindDetails,recent,management};
