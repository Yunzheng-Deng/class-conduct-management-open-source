import {absencePoints} from './attendance-time.js';

/**
 * 移动端「选择学生」触发条与底部抽屉联动，直接复用表单内的复选框容器以保持状态一致。
 */
export function bindStudentPicker(form, countEl) {
  const trigger = form?.querySelector('.mobile-student-trigger');
  const panel = form?.querySelector('.student-picker-panel');
  const card = panel?.parentElement;
  if (!trigger || !panel || !card) return;

  bindRegistrationSummary(form,panel,trigger);
  const panelAnchor=document.createComment("student picker");
  panel.before(panelAnchor);
  const triggerCount = trigger.querySelector('[data-picker-count]');
  const syncCount = () => {
    if (triggerCount && countEl) triggerCount.textContent = countEl.textContent;
  };
  syncCount();
  form.addEventListener('input', syncCount);
  form.addEventListener('change', syncCount);
  panel.addEventListener('input', () => queueMicrotask(syncCount));
  panel.addEventListener('change', () => queueMicrotask(syncCount));
  form.addEventListener('click', () => queueMicrotask(syncCount));

  trigger.onclick = () => {
    document.getElementById('student-picker-dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'student-picker-dialog';
    dialog.className = 'student-picker-sheet';
    dialog.setAttribute('aria-label', '选择学生');
    dialog.innerHTML = `<div class="sheet"><div class="handle"></div><div class="sheet-head"><h2>选择学生</h2><button type="button" class="primary sheet-done">完成</button></div><div class="sheet-body"></div></div>`;
    const body = dialog.querySelector('.sheet-body');
    body.append(panel);
    form.append(dialog);

    const restore = () => {
      if (panel.parentElement !== card) panelAnchor.after(panel);
      syncCount();
      dialog.remove();
    };
    dialog.addEventListener('close', restore, {once: true});
    dialog.querySelector('.sheet-done').onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    dialog.showModal();
  };
}
export function summaryRows(fields){
  const {date,reason,kind,timeText,lessonCount,deductionPoints,direction,amount}=fields;
  const rows=[['日期',date||'待填写']];
  if(!kind){
    const valid=Number(amount)>0&&Number(amount)<=10000&&Number.isInteger(Number(amount)*2);
    rows.push(['事由',reason?.trim()||'待填写'],['每人分值',valid?(direction==='minus'?'−':'+')+Number(amount).toFixed(1)+' 分':'待填写']);
  }else{
    rows.push(['类型',{leave:'请假',absent:'旷课',late:'迟到'}[kind]]);
    if(timeText?.trim())rows.push(['时间',timeText.trim()]);
    if(kind==='leave')rows.push(['原因',reason?.trim()||'待填写'],['每人扣分','不扣分']);
    if(kind==='absent'){
      const deduction=absencePoints(Number(lessonCount));
      rows.push(['小节数',deduction===null?'待填写':Number(lessonCount)+' 小节'],['每人扣分',deduction===null?'待填写':'−'+deduction+' 分']);
    }
    if(kind==='late'){
      const valid=deductionPoints!==''&&Number(deductionPoints)>=0&&Number(deductionPoints)<=10000&&Number.isInteger(Number(deductionPoints)*2);
      rows.push(['每人扣分',!valid?'待填写':Number(deductionPoints)?'−'+Number(deductionPoints).toFixed(1)+' 分':'不扣分']);
    }
  }
  return rows;
}

function bindRegistrationSummary(form,panel,trigger){
  const footer=form.querySelector('.form-footer');
  const submit=footer.querySelector('[type=submit]');
  const chips=document.createElement('div');
  chips.className='picked-names';
  trigger.after(chips);
  const summary=document.createElement('section');
  summary.className='registration-summary';
  summary.innerHTML='<h3>本次登记</h3><dl></dl>';
  footer.before(summary);
  const list=summary.querySelector('dl');
  const members=[...panel.querySelectorAll('input[name=members]')].map(box=>{
    const label=box.nextElementSibling;
    return {box,name:label.firstChild.textContent,number:label.querySelector('small').textContent};
  });
  const counts=new Map();
  for(const {name} of members)counts.set(name,(counts.get(name)||0)+1);
  for(const m of members)if(counts.get(m.name)>1)m.name+='（'+m.number+'）';
  let expanded=false,previous=null;
  function button(text,action){
    const el=document.createElement('button');
    el.type='button';
    el.textContent=text;
    el.onclick=action;
    chips.append(el);
    return el;
  }
  function update(){
    const selected=members.filter(m=>m.box.checked);
    const n=selected.length;
    if(n<=6)expanded=false;
    if(!submit.disabled)submit.textContent='确认登记（'+n+'人）';
    const key=JSON.stringify([expanded,...selected.map(m=>m.box.value)]);
    if(key!==previous){
      previous=key;
      chips.replaceChildren();
      for(const {name,box} of selected.slice(0,expanded?n:6)){
        const chip=button(name+' ×',()=>box.click());
        chip.setAttribute('aria-label','取消选择'+name);
      }
      if(n>6){
        const toggle=button(expanded?'收起':'展开全部（'+n+'人）',()=>{expanded=!expanded;update();});
        toggle.setAttribute('aria-expanded',String(expanded));
      }
    }
    const names=selected.slice(0,expanded?n:6).map(m=>m.name).join('、');
    const fields=Object.fromEntries(new FormData(form));
    const rows=[['学生',names||'请选择学生'],...summaryRows(fields)];
    list.replaceChildren();
    for(const [label,value] of rows){
      const term=document.createElement('dt'),description=document.createElement('dd');
      term.textContent=label;
      description.textContent=value;
      if(label==='学生'&&n>6){
        const more=document.createElement('button');
        more.type='button';
        more.textContent=expanded?'收起':'展开全部（'+n+'人）';
        more.setAttribute('aria-expanded',String(expanded));
        more.onclick=()=>{expanded=!expanded;update();};
        description.append(more);
      }
      list.append(term,description);
    }
  }
  // 批量选择、清空和保存完成后，原表单会直接改 checked 或恢复按钮文案。
  new MutationObserver(update).observe(submit,{attributes:true,attributeFilter:['disabled']});
  for(const event of ['input','change'])form.addEventListener(event,update);
  panel.addEventListener('click',event=>{if(event.target.closest('button'))queueMicrotask(update);});
  update();
}
