import {attendanceReason,attendancePeriods} from './attendance.js';

export function createPersonalPage({state,api,$,$$,esc,heading,points,signed,archivedNotice}) {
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
    const attendanceCounts=[['leave','请假次数',own?.leave_count??0],['absent','旷课小节次数',own?.absent_count??0],['late','迟到次数',own?.late_count??0]];
    const score=tab==='records';
    const tabs='<div class="switch-tabs"><button data-mine-tab="records" aria-pressed="'+score+'">操行分</button><button data-mine-tab="attendance" aria-pressed="'+!score+'">考勤</button></div>';
    const action='<button class="fast-feedback" data-nav="feedback" data-category="'+(score?'conduct':'attendance')+'">我要反馈</button>';
    const stats=score&&own?[['positive','累计加分','+'+points(own.plus)],['negative','累计扣分','−'+points(own.minus)],['','基础分',base]]:attendanceCounts;
    root.innerHTML=heading('我的','',tabs+action)+archivedNotice()+
      '<div class="personal-layout"><div class="personal-summary">'+
      (own?((score?'<section class="score-hero"><span>本学期最终得分</span><strong>'+points(own.total)+'</strong></section>':'')+
      '<div class="card personal-stats">'+stats.map(([kind,label,count])=>'<div><span>'+label+'</span><strong class="'+kind+'">'+count+'</strong></div>').join('')+'</div>'):'<div class="empty">本学期暂无本人的名单信息</div>')+
      '</div><section class="card personal-detail"><h2>'+(score?'操行分明细':'考勤记录')+'</h2>'+
      (data.rows.length?`<div class="table-wrap"><table><thead><tr><th>日期</th><th>事项</th><th>${tab==='records'?'分值':'扣分'}</th></tr></thead><tbody>${data.rows.map(r=>`<tr><td>${esc(r.occurred_on)}</td><td class="wrap">${esc(tab==='records'?r.reason_name:(r.original_text||[attendanceReason(r),attendancePeriods(r.periods)].filter(Boolean).join(' · ')))}</td><td class="${tab==='records'?(r.score_tenths>0?'positive':'negative'):r.kind==='leave'?'muted':'negative'}">${tab==='records'?signed(r.score_tenths):r.kind==='leave'?'—':'-'+points(r.deduction_tenths||0)}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">当前学期暂无本人的'+(tab==='records'?'操行分':'考勤')+'记录</div>')+
      `<div class="pagination"><span>共 ${data.count} 条 · 第 ${page} 页</span><button id="mine-previous" ${page<=1?'disabled':''}>上一页</button><button id="mine-next" ${page*100>=data.count?'disabled':''}>下一页</button></div></section></div>`;
    const refresh=()=>render().catch(e=>{if(root.isConnected&&state.view==='mine')root.innerHTML=`<div class="notice error">${esc(e.message)}</div>`;});
    $$('[data-mine-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.mineTab;page=1;refresh();});
    $('#mine-previous').onclick=()=>{page--;refresh();};$('#mine-next').onclick=()=>{page++;refresh();};
  }
  return render;
}
