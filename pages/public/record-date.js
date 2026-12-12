export const isCalendarDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value);
export function isDateLabel(value){return typeof value==='string'&&(/^(?:[1-9]|1[0-2])月$/.test(value)||/^[^\s<>\x00-\x1f](?:[^<>\x00-\x1f]{0,27})期间$/u.test(value) && !/^\d{4}-\d{2}-\d{2}/.test(value));}

export function recordDateFields(prefix,value,sem,esc,today,{allowBlank=false}={}){
  const mode=isCalendarDate(value)?'day':value?.endsWith('期间')?'period':value?'month':'day';
  const day=mode==='day'&&value?value:allowBlank?'':today>=sem.start_date&&today<=sem.end_date?today:sem.start_date;
  const modes=[['day','具体日期'],['month','月份'],['period','自定义期间']];
  return `<div class="form-row" data-date-fields><div><label for="${prefix}-date-mode">时间类型</label><select id="${prefix}-date-mode" data-date-mode>${modes.map(([id,label])=>`<option value="${id}" ${mode===id?'selected':''}>${label}</option>`).join('')}</select></div>
    <div data-date-group="day" ${mode==='day'?'':'hidden'}><label for="${prefix}-date">发生日期</label><input id="${prefix}-date" type="date" name="date" min="${esc(sem.start_date)}" max="${esc(sem.end_date)}" value="${esc(day)}"></div>
    <div data-date-group="month" ${mode==='month'?'':'hidden'}><label for="${prefix}-month">月份</label><select id="${prefix}-month" name="date">${allowBlank?'<option value="">请选择月份</option>':''}${Array.from({length:12},(_,i)=>`<option ${value===i+1+'月'?'selected':''}>${i+1}月</option>`).join('')}</select></div>
    <div data-date-group="period" ${mode==='period'?'':'hidden'}><label for="${prefix}-period-label">期间</label><input id="${prefix}-period-label" name="date" maxlength="30" value="${mode==='period'?esc(value):''}" placeholder="例如：运动会期间" pattern=".{1,28}期间" title="请输入以“期间”结尾的名称"></div></div>`;
}
export function bindRecordDate(form){
  const fields=form.querySelector('[data-date-fields]');
  if(!fields)return;
  const mode=fields.querySelector('[data-date-mode]');
  const sync=()=>{
    for(const group of fields.querySelectorAll('[data-date-group]')){
      const control=group.querySelector('[name="date"]');
      group.hidden=group.dataset.dateGroup!==mode.value;
      control.disabled=group.hidden;
      control.required=!group.hidden;
    }
  };
  mode.addEventListener('change',sync);
  sync();
}
