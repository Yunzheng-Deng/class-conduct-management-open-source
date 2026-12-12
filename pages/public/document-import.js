import {noticeHeaders,openWorkbook} from './notice-workbook.js';
import {isDateLabel,recordDateFields,bindRecordDate} from './record-date.js';
import {newSubmissionId} from './submission-id.js';

const types={leave:'请假',late:'迟到',absent:'旷课',score:'操行分'};
const elements=(node,tag)=>Array.from(node?.getElementsByTagNameNS('*',tag)||[]);
const nodeText=node=>elements(node,'t').map(t=>t.textContent).join('');

async function readDocument(file){
  if(file.size>2*1024*1024)throw Error('请选择不超过 2 MB 的文件，或粘贴需要导入的文字');
  const extension=file.name.split('.').pop().toLowerCase();
  if(['txt','csv','tsv'].includes(extension)){
    const bytes=await file.arrayBuffer();
    if(new Uint8Array(bytes)[0]===255&&new Uint8Array(bytes)[1]===254)return new TextDecoder('utf-16le').decode(bytes);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch{return new TextDecoder('gb18030').decode(bytes);}
  }
  if(!['docx','xlsx'].includes(extension))throw Error('该格式请先复制可选中的文字，再粘贴到下方');
  const read=openWorkbook(await file.arrayBuffer());
  if(extension==='docx'){
    const doc=await read('word/document.xml');
    if(!doc)throw Error('Word 文件没有可读取的正文');
    const body=elements(doc,'body')[0];
    return Array.from(body.children).flatMap(node=>node.localName==='tbl'
      ?elements(node,'tr').map(row=>elements(row,'tc').map(nodeText).join('\t'))
      :nodeText(node)).join('\n');
  }
  const shared=elements(await read('xl/sharedStrings.xml'),'si').map(nodeText);
  const relationships=elements(await read('xl/_rels/workbook.xml.rels'),'Relationship');
  const sheets=[];
  for(const relation of relationships){
    const target=relation.getAttribute('Target')||'';
    const path=target.startsWith('/')?target.slice(1):'xl/'+target;
    if(relation.getAttribute('TargetMode')==='External'||!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path))continue;
    const grid=elements(await read(path),'row').map(row=>{
      const cells=[];
      for(const cell of elements(row,'c')){
        const column=/^([A-Z]{1,2})\d+$/.exec(cell.getAttribute('r'))?.[1];
        if(!column)continue;
        const index=[...column].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
        const value=elements(cell,'v')[0]?.textContent||'';
        const type=cell.getAttribute('t');
        const text=type==='s'?shared[Number(value)]||'':type==='inlineStr'?nodeText(cell):value;
        cells[index]=text.trim();
      }
      return cells;
    });
    const header=grid.findIndex(row=>noticeHeaders.every((label,i)=>(i===3?['旷课次数','旷课小节数','旷课小节次数'].includes(row[i]?.replace(/\s/g,'')):row[i]===label)));
    if(header===-1){sheets.push(...grid.map(row=>row.join('\t')));continue;}
    for(const row of grid.slice(header+1)){
      const [name]=row;
      if(!name||/^注[：:]|^合计$/.test(name))continue;
      for(const [column,type] of [[2,'请假'],[4,'旷课'],[6,'迟到'],[7,'加分'],[8,'扣分']]){
        const items=(row[column]||'').split(/[；;\n]+/).filter(Boolean);
        for(const item of items)sheets.push([name,type,item].join('\t'));
        if(column<7&&Number(row[column-1])>items.length)sheets.push([name,type,'次数与明细不一致，请查看原表'].join('\t'));
      }
      for(const [column,type,total] of [[7,'加分',10],[8,'扣分',9]]){
        if(!row[column]&&Number(row[total]))sheets.push([name,type,'只有累计分，请查看原表'].join('\t'));
      }
    }
  }
  return sheets.join('\n');
}

function dateFromText(text,semester){
  const dates=[...text.matchAll(/(?<![\d.+＋−－-])(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})(?:日|号)?(?![\d.])/g)];
  if(dates.length!==1){
    if(dates.length)return '';
    const prefix=/^((?:1[0-2]|[1-9])月(?!\d)|[^\s\d，,：:；;、<>]{1,28}?期间)/u.exec(text)?.[1];
    return prefix&&isDateLabel(prefix)?prefix:text.split(/[\s，,：:]+/).find(isDateLabel)||'';
  }
  const [,year,month,day]=dates[0];
  const candidates=(year?[year]:[...new Set([semester.start_date.slice(0,4),semester.end_date.slice(0,4)])]).map(y=>[y,month.padStart(2,'0'),day.padStart(2,'0')].join('-'));
  const valid=candidates.filter(d=>d>=semester.start_date&&d<=semester.end_date&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d);
  return valid.length===1?valid[0]:'';
}

export function identifyImportRows(text,members,semester){
  return text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(original=>{
    const ids=members.filter(m=>new RegExp('(?:^|[^0-9A-Za-z])'+m.student_no.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:$|[^0-9A-Za-z])').test(original));
    const matches=ids.length?ids:members.filter(m=>original.includes(m.name));
    const student=matches.length===1?matches[0]:null;
    const content=student?original.replace(student.student_no,'').replace(student.name,'').trim():original;
    const explicit=/^(请假|迟到|旷课|加分|扣分)(?:\s|[,，:：])/.exec(content.replace(/^[,，\t ]+/,''))?.[1];
    const labels=Object.values(types).slice(0,3).filter(label=>content.includes(label));
    const label=explicit||(labels.length===1?labels[0]:'');
    const type=Object.keys(types).find(key=>types[key]===label)||'score';
    const eventText=content.replace(/^[,，\s]*(?:请假|迟到|旷课|加分|扣分)[\s,，:：]+/,'');
    const date=dateFromText(eventText,semester);
    const withoutDates=eventText.replace(/(?<![\d.+＋−－-])(?:(?:\d{4})[年/-])?\d{1,2}[月/-]\d{1,2}(?:日|号)?(?![\d.])/g,' ');
    const signed=[...withoutDates.matchAll(/(^|[^\d.])([+＋−－-]\d+(?:\.\d+)?)\s*(?:分|(?=[,，\t]|$))/g)];
    const verbal=[...withoutDates.matchAll(/(加|扣)\s*(\d+(?:\.\d+)?)\s*分/g)];
    const points=verbal.length===1?Number(verbal[0][2])*(verbal[0][1]==='扣'?-1:1)
      :signed.length===1?Number(signed[0][2].replace(/[＋]/g,'+').replace(/[−－]/g,'-')):'';
    const detail=(isDateLabel(date)?withoutDates.replace(date,'').replace(/^[,，:：\s]+/,''):withoutDates)
      .replace(/(?:加|扣)\s*\d+(?:\.\d+)?\s*分|[+＋−－-]\d+(?:\.\d+)?\s*(?:分|(?=[,，\t]|$))/g,'').replace(/^[,，\s]+|[,，\s]+$/g,'');
    return {original,memberId:student?.member_id||'',date,type,detail,points:type==='leave'?0:type==='score'?points:points<=0&&points!==''?-points:''};
  });
}

export function openDocumentImport({members,semester,api,openDialog,esc,withDuplicate,active,onSaved}){
  openDialog('<h2>导入文档</h2><label>选择文件（Excel、Word、TXT、CSV、TSV）<input id="import-file" type="file" accept=".xlsx,.docx,.txt,.csv,.tsv"></label><label>或粘贴文档文字<textarea id="import-text" rows="5" placeholder="例如：张三 11月12日 下午职业素养课迟到 扣2分"></textarea></label><div class="form-footer"><button id="import-analyze" class="primary">识别并预览</button></div><p id="import-status" role="status"></p><div id="import-preview"></div>');
  const root=document.getElementById('dialog-body'),dialog=root.closest('dialog');
  const find=selector=>root.querySelector(selector);
  const file=find('#import-file'),source=find('#import-text'),preview=find('#import-preview'),status=find('#import-status');
  const validContext=()=>dialog.open&&source.isConnected&&active();
  find('#import-analyze').onclick=async event=>{
    const analyze=event.currentTarget;
    analyze.disabled=true;
    try{
      const text=source.value.trim()||(file.files[0]?await readDocument(file.files[0]):'');
      if(!validContext())return;
      if(!text.trim())throw Error('没有可识别的文字');
      const records=identifyImportRows(text,members,semester);
      if(records.length>200)throw Error('一次最多预览 200 行，请分批导入');
      if(preview.dataset.started)throw Error('本批开始写入后，请在下方核对结果');
      status.textContent='识别到 '+records.length+' 行，请核对勾选的记录。迟到或旷课如已另列扣分，请把考勤扣分填 0。';
      preview.innerHTML='<form id="import-review" novalidate>'+records.map((r,i)=>{
        const options=members.map(m=>'<option value="'+esc(m.member_id)+'" '+(r.memberId===m.member_id?'selected':'')+'>'+esc(m.name)+' · '+esc(m.student_no)+'</option>').join('');
        const kinds=Object.entries(types).map(([key,label])=>'<option value="'+key+'" '+(key===r.type?'selected':'')+'>'+label+'</option>').join('');
        const possibleDouble=r.type!=='score'&&r.points>0&&records.some(other=>other.type==='score'&&other.points<0&&other.memberId===r.memberId&&other.date===r.date);
        const ready=!possibleDouble&&r.memberId&&r.date&&(r.type==='leave'||r.points!=='')&&(r.type==='late'||r.type==='absent'||r.detail);
        const warning=possibleDouble?'<p class="notice warn">同一学生同日另有扣分，请核对是否重复。</p>':'';
        const dateFields=recordDateFields('import-row-'+i,r.date,semester,esc,'',{allowBlank:true});
        return '<fieldset class="card"><legend>第 '+(i+1)+' 行</legend><p class="muted break">'+esc(r.original)+'</p>'+warning+'<label><input type="checkbox" name="include" style="width:auto;min-height:0" '+(ready?'checked':'')+'> 导入此条</label><div class="form-row"><label>学生<select name="memberId"><option value="">请选择学生</option>'+options+'</select></label><label>类型<select name="type">'+kinds+'</select></label></div><div class="form-row">'+dateFields+'<label>分值<input name="points" type="number" step="0.1" value="'+esc(r.points)+'" placeholder="加分为正，扣分为负"></label></div><label>事由或时间说明<input name="detail" value="'+esc(r.detail)+'"></label><small data-result role="status"></small></fieldset>';
      }).join('')+'<div class="form-footer"><button class="primary" type="submit">确认导入勾选记录</button></div></form>';
      const review=find('#import-review');
      const fields=Array.from(review.querySelectorAll('fieldset'));
      fields.forEach(bindRecordDate);
      const ids=records.map(()=>newSubmissionId());
      review.onsubmit=async e=>{
        e.preventDefault();
        if(!validContext())return;
        const pending=fields.flatMap((field,i)=>{
          const get=name=>field.querySelector('[name="'+name+'"]');
          if(field.disabled||!get('include').checked)return [];
          const dateInput=field.querySelector('[name="date"]:enabled'),pointsInput=get('points');
          const date=dateInput.value.trim(),mode=field.querySelector('[data-date-mode]').value;
          return [{field,i,memberId:get('memberId').value,type:get('type').value,date,detail:get('detail').value.trim(),rawPoints:pointsInput.value,dateValid:dateInput.validity.valid&&(mode==='day'||isDateLabel(date)),pointsValid:pointsInput.validity.valid}];
        });
        if(!pending.length){status.textContent='请勾选要导入的记录';return;}
        const bad=pending.find(r=>!r.memberId||!r.date||!r.dateValid||(['score','leave'].includes(r.type)&&!r.detail)||(r.type!=='leave'&&(!r.rawPoints||!r.pointsValid)));
        if(bad){status.textContent='第 '+(bad.i+1)+' 行资料缺失或格式有误，请核对后再导入。';return;}
        if(!confirm('确认导入 '+pending.length+' 条记录？'))return;
        preview.dataset.started='1';
        e.submitter.disabled=true;
        let saved=0,failed=0;
        try{
          for(const r of pending){
            if(!validContext())break;
            const message=r.field.querySelector('[data-result]');
            const data={semesterId:semester.id,memberIds:[r.memberId],date:r.date,submissionId:ids[r.i]};
            try{
              if(r.type==='score'){
                const result=await withDuplicate((confirmDuplicate,duplicateReview)=>validContext()?api('/records',{
                  ...data,reason:r.detail,points:Number(r.rawPoints),documentImport:true,confirmDuplicate,duplicateReview
                }):null);
                if(result===null){
                  message.textContent='已跳过疑似重复记录';
                  r.field.querySelector('[name="include"]').checked=false;
                  failed++;
                  status.textContent='本轮成功 '+saved+' 条，未写入 '+failed+' 条。';
                  continue;
                }
              }
              else await api('/attendance',{...data,kind:r.type,reason:r.detail,timeText:r.type==='leave'?'':r.detail,deductionPoints:Math.abs(Number(r.rawPoints))});
              r.field.disabled=true;
              message.textContent='已导入';
              saved++;
            }catch(error){
              message.textContent=error.message;
              if(error.status===409)r.field.querySelector('[name="include"]').checked=false;
              failed++;
            }
            status.textContent='本轮成功 '+saved+' 条，未写入 '+failed+' 条。';
          }
        }finally{e.submitter.disabled=false;if(saved&&typeof onSaved==='function')onSaved();}
      };
    }catch(error){status.textContent=error.message;}
    finally{analyze.disabled=false;}
  };
}
