import {attendanceKinds,attendanceReason,attendancePeriods} from './attendance.js';

const art='<svg class="art" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">'+Array.from({length:24},(_,i)=>'<path d="M-40 '+(256-i*3)+' C125 '+(206-i*2)+' 193 '+(260-i*10)+' 301 '+(91-i*1.4)+' S436 '+(30+i*5)+' 480 '+(96+i*3)+'" fill="none" stroke="#c2ffe9" stroke-width=".8" stroke-opacity=".22"/>').join('')+'<circle cx="366" cy="-6" r="100" fill="#bbfdec" opacity=".07"/></svg>';
function hero(title,number,unit,stats,badge){
  return `<section class="dash-hero">${art}<div class="dash-title">${title}${badge?`<small>${badge}</small>`:''}</div><div class="dash-value">${number}<small>${unit}</small></div><div class="dash-stats">${stats.map(([name,n])=>`<div>${name}<strong>${n}</strong></div>`).join('')}</div></section>`;
}

function chart(rows,score,base,{esc,points,term}){
  const groups=new Map();
  if(!score&&rows.length&&term?.start_date&&term.end_date){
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
    let label=score?day:day.replace(/^(\d{4}-\d\d)-\d\d$/,'$1');
    if(!score&&/^\d+月$/.test(label))label=[...groups.keys()].find(m=>Number(m.slice(5))===parseInt(day))||day;
    groups.set(label,(groups.get(label)||0)+(score?Number(row.score_tenths):1));
  }
  const title=score?'得分趋势':'每月考勤记录';
  let html=`<div class="dash-title"><h2>${title}</h2><span>本学期</span></div>`;
  if(!groups.size)return html+'<div class="empty">暂无记录</div>';
  if(!score){
    const max=Math.max(...groups.values());
    return html+[...groups].map(([month,n])=>`<div class="dash-bar"><span>${esc(month.replace(/^\d{4}-(\d\d)$/ ,(_,m)=>Number(m)+' 月'))}</span><i><b style="width:${n/max*100}%"></b></i><strong>${n}</strong></div>`).join('');
  }
  let total=base;
  const series=[['基础分',base],...[...groups].map(([date,n])=>[date,total+=n])];
  const values=series.map(item=>item[1]),min=Math.min(...values),max=Math.max(...values);
  const coords=values.map((n,i)=>[10+380*i/(values.length-1),110-96*(n-min)/(max-min||1)]);
  const line=coords.map(([x,y],i)=>{
    if(!i)return `M${x} ${y}`;
    const [a,b]=coords[i-1],mid=(a+x)/2;
    return `C${mid} ${b} ${mid} ${y} ${x} ${y}`;
  }).join('');
  const ticks=Array.from({length:Math.min(series.length,5)},(_,i)=>Math.round(i*(series.length-1)/Math.min(series.length-1,4)));
  const label=i=>esc(series[i][0])+' · '+points(values[i])+' 分';
  return html+`<svg class="dash-curve" role="img" aria-label="从基础分 ${points(base)} 到 ${points(total)} 分" viewBox="0 0 400 132">
    <defs><linearGradient id="trend-fill" x2="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <path d="M0 14H400 M0 62H400 M0 110H400" fill="none" stroke="currentColor" opacity=".18" stroke-dasharray="4"/>
    <path d="${line}V132H10Z" fill="url(#trend-fill)"/><path d="${line}" stroke="currentColor" stroke-width="3" fill="none"/>
    ${ticks.map(i=>`<circle cx="${coords[i][0]}" cy="${coords[i][1]}" r="4" stroke="currentColor" stroke-width="2" fill="white"><title>${label(i)}</title></circle>`).join('')}</svg>
    <div class="dash-labels">${ticks.map(i=>`<span title="${label(i)}">${esc(series[i][0].replace(/^\d{4}-/,'').replace('-','.'))}</span>`).join('')}</div>`;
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

export {hero,chart,details,bindDetails,recent,management};
