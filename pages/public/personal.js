import {hero,attendanceChart,mountScoreMonths,details,bindDetails} from './dashboard.js';

export function createPersonalPage({state,api,$,$$,esc,heading,points,signed,openDialog,archivedNotice}) {
  let student='',semester='',tab='records',page=1,sequence=0;
  async function render() {
    const seq=++sequence,root=$('#content');
    if(student!==state.user.studentId){student=state.user.studentId;tab='records';page=1;}
    if(semester!==state.semester){semester=state.semester;page=1;}
    const query=new URLSearchParams({semester:state.semester,student:state.user.studentId,status:'valid',page});
    const [summary,data]=await Promise.all([api('/summary?semester='+encodeURIComponent(state.semester)),api('/'+tab+'?'+query)]);
    if(seq!==sequence||!root.isConnected||state.view!=='mine')return;
    const own=summary.rows.find(r=>r.student_id===state.user.studentId);
    const base=points(summary.semester?.base_score_tenths??2900);
    const score=tab==='records';
    const tabs='<div class="switch-tabs"><button data-mine-tab="records" aria-pressed="'+score+'">操行分</button><button data-mine-tab="attendance" aria-pressed="'+!score+'">考勤</button></div>';
    const action='<button class="fast-feedback" data-nav="feedback" data-category="'+(score?'conduct':'attendance')+'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 16a9 9 0 1 1 4 4l-5 1zM8 10h8m-8 4h5"/></svg>反馈</button>';
    const ctx={esc,points,signed,openDialog,term:summary.semester};
    const rows=data.rows.slice();
    const history=async()=>{
      for(let i=1;i<=Math.ceil(data.count/100);i++){
        if(i===page)continue;
        const params=new URLSearchParams(query);
        params.set('page',i);
        const more=await api('/'+tab+'?'+params);
        if(seq!==sequence||!panel.isConnected)return;
        if(i<page)rows.splice((i-1)*100,0,...more.rows);
        else rows.push(...more.rows);
      }
      if(rows.length!==data.count)throw Error('记录发生变化，请刷新');
      const now=new Date(Date.now()+8*3600000).toISOString().slice(0,7);
      const current=rows.filter(r=>r.occurred_on.startsWith(now+'-'));
      if(current.length){
        const tag=document.createElement('small');
        tag.textContent=Number(now.slice(5))+' 月 '+(score?signed(current.reduce((sum,r)=>sum+r.score_tenths,0)):current.length+' 条');
        root.querySelector('.dash-hero .dash-title')?.append(tag);
      }
      if(score)mountScoreMonths(panel,rows,ctx,now);
      else panel.innerHTML=attendanceChart(rows,ctx);
    };
    const banner=score?hero('本学期操行分',points(own?.total),'分',[['基础分',base],['累计加分','+'+points(own?.plus)],['累计扣分','−'+points(own?.minus)]]):
      hero('本学期考勤记录',data.count,'条',[['请假',(own?.leave_count??0)+' 次'],['旷课',(own?.absent_count??0)+' 小节'],['迟到',(own?.late_count??0)+' 次']]);
    const aiMe=state.aiMe;
    const aiCard=aiMe?.canUse?`<button type="button" class="ai-entry-card" data-nav="aiChat"><span class="ai-orb" aria-hidden="true">AI</span><span class="ai-entry-meta"><strong>AI 数据助手 <span class="ai-badge">DeepSeek</span></strong><small>智能查询 · 趋势分析 · 周报/月报 · 剩余 ${Number(aiMe.remaining||0).toLocaleString()} Tokens</small></span><span aria-hidden="true" style="font-size:19px;color:var(--mint);font-weight:700">›</span></button>`:'';
    root.innerHTML=heading('我的','',tabs+action)+archivedNotice()+
      '<div class="dash-layout"><div class="dash-stack">'+(own?banner:'<div class="empty">本学期暂无本人的名单信息</div>')+aiCard+
      '<section class="card dash-chart">正在读取…</section></div><section class="card dash-detail"><div class="dash-title"><h2>'+
      (score?'操行分明细':'考勤记录')+'</h2><span>按日期倒序</span></div><div class="dash-list">'+details(data.rows,!score,ctx)+'</div>'+
      `<div class="pagination" ${data.count<=100?'hidden':''}><span>共 ${data.count} 条 · 第 ${page} 页</span><button id="mine-previous" ${page<=1?'disabled':''}>上一页</button><button id="mine-next" ${page*100>=data.count?'disabled':''}>下一页</button></div></section></div>`;
    const panel=root.querySelector('.dash-chart');
    bindDetails(root,data.rows,!score,ctx);
    history().catch(e=>{if(panel.isConnected)panel.textContent=e.message;});
    const refresh=()=>render().catch(e=>{if(root.isConnected&&state.view==='mine')root.innerHTML=`<div class="notice error">${esc(e.message)}</div>`;});
    $$('[data-mine-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.mineTab;page=1;refresh();});
    $('#mine-previous').onclick=()=>{page--;refresh();};$('#mine-next').onclick=()=>{page++;refresh();};
  }
  return render;
}
