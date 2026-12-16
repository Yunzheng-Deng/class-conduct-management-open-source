import {bindPeriodPicker,parsePeriods} from './period-picker.js';
import {newSubmissionId} from './submission-id.js';
import {recordDateFields,bindRecordDate} from './record-date.js';
import {attendanceTimeText,absencePoints,POINTS_PER_LESSON} from './attendance-time.js';
import {bindStudentPicker,confirmRegistration} from './student-picker.js';
export function lessonCountFor(text){
  const value=text.trim();
  const selected=parsePeriods(value);
  if(selected?.size&&[...selected].every(key=>/^[1-8]$/.test(key)))return selected.size;
  const count=value.match(/^(?:(?:上午|下午|全天|晚自习)[，,\s]*)?([1-9]\d*)\s*小节$/);
  if(count&&absencePoints(Number(count[1]))!==null)return Number(count[1]);
  const legacy=value.match(/^第(\d+(?:、\d+)*)节$/);
  if(legacy&&legacy[1].split('、').every(n=>Number(n)>0&&Number(n)<=30))return new Set(legacy[1].split('、').map(Number)).size;
  return null;
}

export const attendanceKinds={leave:'请假',absent:'旷课',late:'迟到'};
export const attendanceReason=row=>row.kind==='leave'?`因${row.reason_text}请假`:attendanceKinds[row.kind];
export const attendancePeriods=attendanceTimeText;
export function createAttendancePage({hasPermission,canImportDocuments,bindRegistrationTabs,state,api,$,$$,esc,heading,notice,selectedSemester,isStaff,isAdmin,canEditRecords=isStaff,openDialog,closeDialog,busy,toast,today,dateTime,download,xlsx,pdf,stamp,exportTemplateReport,importDocuments,detail}){
  let page=1,filters={},semester='',sequence=0;
  const kindOptions=selected=>Object.entries(attendanceKinds).map(([id,name])=>`<option value="${id}" ${selected===id?'selected':''}>${name}</option>`).join('');
  const query=p=>new URLSearchParams({semester:state.semester,...filters,status:'valid',page:p});
  async function withOverlap(task){
    try{return await task(false);}catch(e){
      if(e.code!=='ATTENDANCE_DUPLICATE')throw e;
      const details=(e.duplicates||[]).slice(0,8).map(r=>`${r.name} · ${r.occurred_on} · ${attendanceKinds[r.kind]} · ${attendancePeriods(JSON.parse(r.periods))}`).join('\n');
      if(!confirm(`${e.message}\n\n${details}\n\n确认后会保留重复录入的操作记录，是否继续？`))return null;
      return task(true);
    }
  }
  function fields(row={},prefix='attendance'){
    const count=row.kind==='absent'?row.deduction_tenths/(10*POINTS_PER_LESSON):null;
    const legacy=row.kind==='absent'&&absencePoints(count)===null;
    const sem=selectedSemester();return `<div><label for="${prefix}-kind">考勤类型</label><select id="${prefix}-kind" name="kind">${kindOptions(row.kind||'leave')}</select></div>${recordDateFields(prefix,row.occurred_on,sem,esc,today())}<label for="${prefix}-periods">时间／课节说明（选填）</label><div class="period-field"><input id="${prefix}-periods" name="timeText" maxlength="300" value="${esc(attendancePeriods(row.periods))}" placeholder="请选择或直接输入" autocomplete="off"><button type="button" class="period-toggle" aria-label="选择时间与课节" aria-haspopup="dialog" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div><div id="${prefix}-reason-field"><label for="${prefix}-reason">请假原因</label><textarea id="${prefix}-reason" name="reason" required maxlength="300" placeholder="例如：身体不适，只需填写原因">${esc(row.reason_text||'')}</textarea></div><input type="hidden" name="lessonCount" id="${prefix}-lessons" value="${absencePoints(count)?count:''}" disabled><p id="${prefix}-lesson-hint" class="muted attendance-field-hint" hidden>${legacy?'原记录扣 '+row.deduction_tenths/10+' 分，请核对后选择具体课节或填写小节数。':'请选择具体课节，或输入“2小节”“上午4小节”等。'}</p><div id="${prefix}-deduction-field"><label for="${prefix}-deduction">本次扣分（每人）</label><input id="${prefix}-deduction" name="deductionPoints" type="number" min="0" max="10000" step="0.5" inputmode="decimal" value="${row.kind==='late'?(row.deduction_tenths||0)/10:''}" placeholder="须为0.5的倍数，0表示不扣分"></div><div id="${prefix}-preview" class="attendance-preview" aria-live="polite"></div>`;
  }
  function bindFields(form,prefix='attendance'){
    bindRecordDate(form);
    const kind=$('#'+prefix+'-kind',form),reason=$('#'+prefix+'-reason',form),periods=$('#'+prefix+'-periods',form);
    bindPeriodPicker(periods);
    const originalCount=$('#'+prefix+'-lessons',form).value;
    const originalText=periods.value;
    const update=()=>{
      const leave=kind.value==='leave',deduction=$('#'+prefix+'-deduction',form);
      const absent=kind.value==='absent',late=kind.value==='late',lessons=$('#'+prefix+'-lessons',form);
      const unchanged=prefix==='attendance-edit'&&originalCount&&periods.value===originalText;
      lessons.disabled=!absent;
      lessons.value=absent?(unchanged?originalCount:lessonCountFor(periods.value)??''):'';
      periods.required=absent&&!unchanged;
      periods.setCustomValidity(absent&&!lessons.value?'请选择具体课节，或填写小节数，例如“上午4小节”。':'');
      periods.placeholder=absent?'选择课节或输入小节数，如 2小节':'请选择或直接输入';
      form.querySelector('label[for="'+prefix+'-periods"]').textContent=absent?'时间／课节说明':'时间／课节说明（选填）';
      $('#'+prefix+'-lesson-hint',form).hidden=!absent||Boolean(lessons.value);
      $('#'+prefix+'-deduction-field',form).hidden=!late;
      deduction.disabled=!late;deduction.required=late;
      const points=absencePoints(Number(lessons.value));
      $('#'+prefix+'-reason-field',form).hidden=!leave;reason.disabled=!leave;
      const preview=$('#'+prefix+'-preview',form);
      if(prefix==='attendance'){
        preview.hidden=!absent||points===null;
        preview.textContent=points===null?'请填写正整数小节数':lessons.value+' 小节 · 每人扣 '+points+' 分';
        return;
      }
      const periodText=periods.value;
      const reasonText=leave?`因${reason.value.trim()||'……'}请假`:attendanceKinds[kind.value];
      $('#'+prefix+'-preview',form).textContent=`记录预览：${reasonText}${periodText?' · '+periodText:''}${absent?(points===null?' · 请填写正整数小节数':' · '+Number(lessons.value)+' 小节 · 每人扣 '+points+' 分'):leave?' · 不扣分':' · 本次扣 '+(deduction.value||'待填写')+' 分'}`;
    };
    form.addEventListener('input',update);form.addEventListener('change',update);update();
  }
  function values(form){
    const data=Object.fromEntries(new FormData(form));return {kind:data.kind,date:data.date,timeText:data.timeText||'',reason:data.kind==='leave'?data.reason.trim():'',...(data.kind==='absent'?{lessonCount:Number(data.lessonCount)}:{deductionPoints:data.kind==='leave'?0:Number(data.deductionPoints)})};
  }
  function entryHtml(){
    return '<form id="attendance-entry-form"><div class="two-col attendance-entry-layout"><section class="card"><h2>1. 选择学生</h2><button type="button" class="mobile-student-trigger"><span class="trigger-main"><strong>选择学生</strong><small data-picker-count>已选 0 人</small></span><span class="trigger-action">点击选择 ›</span></button><div class="student-picker-panel"><input id="attendance-student-search" type="search" placeholder="搜索姓名或学号" aria-label="搜索待登记学生"><div class="selection" style="margin-top:12px"><span id="attendance-selected">已选 0 人</span><div><button type="button" id="attendance-select-visible">选择搜索结果</button> <button type="button" id="attendance-clear-students">清空</button></div></div><div class="students">'+state.members.map(r=>'<label class="student-check" data-attendance-student="'+esc(r.student_no+' '+r.name)+'"><input type="checkbox" name="members" value="'+esc(r.member_id)+'"><span>'+esc(r.name)+'<small>'+esc(r.student_no)+'</small></span></label>').join('')+'</div></div></section><section class="card"><h2>2. 填写事项</h2>'+fields()+'<div class="form-footer"><button type="submit" class="primary">确认登记</button></div></section></div></form>';
  }
  function bindEntry(){
    const students=state.members,entryUser=state.user,entrySemester=state.semester;
    let submissionId=newSubmissionId();
    const form=$('#attendance-entry-form'),checked=()=>$$('input[name="members"]:checked',form);
    const entryActive=()=>form.isConnected&&state.user===entryUser&&state.semester===entrySemester;
    const update=()=>{$('#attendance-selected').textContent='已选 '+checked().length+' 人';};
    $('#attendance-student-search').oninput=e=>$$('[data-attendance-student]').forEach(r=>r.hidden=!r.dataset.attendanceStudent.includes(e.target.value.trim()));
    $('#attendance-select-visible').onclick=()=>{$$('[data-attendance-student]:not([hidden]) input').forEach(i=>i.checked=true);update();submissionId=newSubmissionId();};
    $('#attendance-clear-students').onclick=()=>{checked().forEach(i=>i.checked=false);update();submissionId=newSubmissionId();};
    form.addEventListener('input',()=>{update();submissionId=newSubmissionId();});bindFields(form);bindStudentPicker(form,$('#attendance-selected',form));
    form.onsubmit=e=>{e.preventDefault();busy($('button[type="submit"]',form),async()=>{
      if(!entryActive())return;
      const memberIds=checked().map(i=>i.value);if(!memberIds.length)throw Error('请至少选择一名学生');
      const data=values(form);
      const requestId=submissionId;
      if(!await confirmRegistration(form)||!entryActive())return;
      const result=await withOverlap(confirmDuplicate=>entryActive()?api('/attendance',{...data,semesterId:entrySemester,memberIds,submissionId:requestId,confirmDuplicate}):null);
      if(result&&entryActive()){page=1;await render();toast('已保存 '+result.saved+' 条考勤'+(data.kind==='leave'?'':'，操行分已同步'));}
    });};
  }
  function actions(row){
    if(!canEditRecords()||selectedSemester().status!=='current')return '';
    const button=(op,label)=>`<button type="button" ${op==='void'?'class="danger void-action"':''} data-attendance-action="${op}" data-id="${esc(row.id)}">${label}</button>`;
    const buttons=row.status==='valid'
      ? (hasPermission('attendance.edit')?button('update','修改'):'')+(isStaff()&&hasPermission('attendance.void')?button('void','作废'):'')
      : isStaff()&&hasPermission('attendance.restore')?button('restore','恢复'):'';
    return buttons?`<div class="actions record-actions">${buttons}</div>`:'';
  }
  function revise(row,action){
    const title={update:'修改考勤',void:'作废考勤',restore:'恢复考勤'}[action];
    openDialog(`<div class="attendance-dialog"><h2>${title}</h2><p class="muted">${esc(row.name)} · ${esc(row.student_no)}</p><form id="attendance-revise-form">${action==='update'?fields(row,'attendance-edit'):notice(`${row.occurred_on} · ${attendanceKinds[row.kind]} · ${attendancePeriods(row.periods)}\n${action==='void'?'作废后保留记录和历史，不再计入有效考勤。'+(row.kind==='leave'?'':'关联扣分同时撤销。'):'恢复后重新计入有效考勤。'+(row.kind==='leave'?'':'关联扣分同时恢复。')}`)}<div class="form-footer"><button type="button" id="attendance-cancel">取消</button><button type="submit" class="${action==='void'?'danger':'primary'}">确认${title}</button></div></form></div>`);
    const form=$('#attendance-revise-form');if(action==='update')bindFields(form,'attendance-edit');$('#attendance-cancel').onclick=closeDialog;
    form.onsubmit=e=>{e.preventDefault();busy($('button[type="submit"]',form),async()=>{
      const data=action==='update'?values(form):{};const result=await withOverlap(confirmDuplicate=>api('/attendance/'+row.id,{...data,action,version:row.version,confirmDuplicate}));
      if(result){closeDialog();await render();toast(`${title}已保存，操作历史已记录`);}
    });};
  }
  function snapshot(raw){
    if(!raw)return '无';const r=JSON.parse(raw);const deduction=r.kind==='leave'?'':' · 扣分'+(r.deductionPoints||0)+'分';if(r.originalText)return r.originalText+deduction;return `${attendanceKinds[r.kind]} · ${r.date} · ${attendancePeriods(r.periods)}${r.kind==='leave'?' · 因'+r.reason+'请假':''}${deduction}`;
  }
  async function history(details){
    if(!details.open||details.dataset.loaded)return;const target=$('.attendance-history-content',details);target.textContent='正在读取修订历史…';
    try{const data=await api('/attendance/'+details.dataset.historyId+'/history');if(!details.isConnected)return;target.innerHTML=data.rows.map(l=>`<article class="attendance-history-item"><strong>${esc(({create:'新增',update:'修改',void:'作废',restore:'恢复'})[l.action]||l.action)} · ${esc(l.operator_name_snapshot)}</strong><time>${esc(dateTime(l.operated_at))}</time><p>${esc(l.operation_reason)}</p>${l.before_data?`<p><span>原值：</span>${esc(snapshot(l.before_data))}</p>`:''}<p><span>新值：</span>${esc(snapshot(l.after_data))}</p></article>`).join('')||'<p>暂无修订历史</p>';details.dataset.loaded='true';}catch(e){target.textContent=e.message;}
  }
  async function render(initialFilters,members){
    const root=$('#content'),seq=++sequence,currentSemester=state.semester;
    if(semester!==currentSemester){semester=currentSemester;page=1;filters={};}
    if(initialFilters){page=1;filters=Object.fromEntries(Object.entries(initialFilters).filter(([,value])=>value));}
    const canView=hasPermission('attendance.view');
    const [data,roster]=await Promise.all([canView?api('/attendance?'+query(page)):null,members]);
    if(seq!==sequence||!root.isConnected||currentSemester!==state.semester||!(detail?detail.active():state.view==='attendance'))return;
    if(roster)state.members=roster;
    const sem=selectedSemester();if(data&&page>1&&!data.rows.length){page=Math.max(1,Math.ceil(data.count/100));return render();}
    const canRegister=!detail&&Object.keys(attendanceKinds).some(k=>hasPermission('attendance.'+k))&&canEditRecords()&&sem.status==='current';
    root.innerHTML=(detail?detail.header():heading(canEditRecords()?'考勤登记':'我的考勤','',canImportDocuments()&&sem.status==='current'?'<button type="button" id="import-attendance-documents">导入文档</button>':''))+
      (sem.status==='archived'?notice('本学期已归档，考勤只读。','warn'):'')+
      (canRegister?entryHtml():'')+
      (!canView?'':`<div class="attendance-metrics">${Object.entries(attendanceKinds).map(([id,name])=>{const t=data.totals.find(t=>t.kind===id);return `<section class="metric attendance-metric ${id}"><span>${id==='absent'?'旷课小节次数':name}</span><strong>${t?.records||0}<small>${id==='absent'?'小节':'次'}</small></strong></section>`;}).join('')}</div><section class="card attendance-list"><div class="table-title"><h2>考勤记录</h2>${!detail&&isAdmin()?'<div class="export-choice"><button id="attendance-xlsx">导出 Excel</button><button id="attendance-pdf">导出 PDF</button></div>':''}</div><form id="attendance-filter" class="toolbar"><div><label for="attendance-filter-student">学生</label>${state.user.role!=='student'?`<select id="attendance-filter-student" name="student"><option value="">全部学生</option>${state.members.map(r=>`<option value="${esc(r.student_id)}" ${filters.student===r.student_id?'selected':''}>${esc(r.name)} · ${esc(r.student_no)}</option>`).join('')}</select>`:`<input id="attendance-filter-student" value="${esc(state.user.name)}" disabled>`}</div><div><label for="attendance-filter-kind">类型</label><select id="attendance-filter-kind" name="kind"><option value="">全部类型</option>${kindOptions(filters.kind)}</select></div><div><label for="attendance-filter-from">开始日期</label><input id="attendance-filter-from" name="from" type="date" value="${esc(filters.from||'')}"></div><div><label for="attendance-filter-to">结束日期</label><input id="attendance-filter-to" name="to" type="date" value="${esc(filters.to||'')}"></div><button type="submit" class="primary">查询</button><button type="button" id="attendance-filter-clear">清空</button></form><div class="attendance-records">${data.rows.length?data.rows.map(r=>`<article class="attendance-record"><div class="attendance-record-main"><div class="attendance-student"><strong>${esc(r.name)}</strong><small>${esc(r.student_no)}</small></div><div class="attendance-record-detail"><div class="attendance-tags"><span class="attendance-kind ${r.kind}">${attendanceKinds[r.kind]}</span><span class="muted">${esc(r.occurred_on)}</span>${!r.original_text&&attendancePeriods(r.periods)?`<strong class="attendance-time-text">${esc(attendancePeriods(r.periods))}</strong>`:''}${r.kind==='leave'?'':`<span class="badge badge-deduct">扣 ${(r.deduction_tenths||0)/10} 分</span>`}${canEditRecords()&&r.revised?'<span class="badge">已修订</span>':''}</div>${r.original_text||r.kind==='leave'?`<p class="attendance-reason-text">${esc(r.original_text||attendanceReason(r))}</p>`:''}${canEditRecords()?`<p class="muted">最近操作：${esc(r.operator_name)} · ${esc(dateTime(r.updated_at))}</p>`:''}</div>${actions(r)}</div>${canEditRecords()?`<details class="attendance-history" data-history-id="${esc(r.id)}"><summary>查看修订历史</summary><div class="attendance-history-content"></div></details>`:''}</article>`).join(''):'<div class="empty"><strong>暂无考勤记录</strong><p>当前学期或筛选条件下没有记录。' +(canRegister?'可在上方选择学生并填写考勤事项。':'')+'</p></div>'}</div><div class="pagination"><span>共 ${data.count} 条 · 第 ${page} 页</span><button id="attendance-previous" ${page<=1?'disabled':''}>上一页</button><button id="attendance-next" ${page*100>=data.count?'disabled':''}>下一页</button></div></section>`);
    if($('#import-attendance-documents'))$('#import-attendance-documents').onclick=()=>importDocuments(()=>render());
    detail?.bind();
    if($('#attendance-entry-form')){
      for(const option of $$('#attendance-entry-form select[name="kind"] option')){
        if(!hasPermission('attendance.'+option.value))option.remove();
      }
      bindEntry();bindRegistrationTabs(root,'考勤',$('#attendance-entry-form'),$('.attendance-list',root),$('#import-attendance-documents'));}
    if(!canView)return;
    $('#attendance-filter').onsubmit=e=>{e.preventDefault();const next=Object.fromEntries(new FormData(e.target));if(next.from&&next.to&&next.from>next.to){toast('开始日期不能晚于结束日期');return;}filters=next;detail?.onFilter(filters);page=1;render().catch(e=>toast(e.message));};
    $('#attendance-filter-clear').onclick=()=>{filters={};detail?.onFilter(filters);page=1;render().catch(e=>toast(e.message));};
    $('#attendance-previous').onclick=()=>{page--;render().catch(e=>toast(e.message));};$('#attendance-next').onclick=()=>{page++;render().catch(e=>toast(e.message));};
    $$('[data-attendance-action]').forEach(b=>b.onclick=()=>revise(data.rows.find(r=>r.id===b.dataset.id),b.dataset.attendanceAction));
    $$('.attendance-history').forEach(d=>d.ontoggle=()=>history(d));
    if(!detail&&isAdmin()){
      for(const format of ['xlsx','pdf'])$('#attendance-'+format).onclick=e=>exportTemplateReport(format,e.currentTarget);
    }
  }
  return render;
}
