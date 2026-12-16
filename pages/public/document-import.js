import {noticeHeaders,openWorkbook} from './notice-workbook.js';
import {isDateLabel,recordDateFields,bindRecordDate} from './record-date.js';
import {absencePoints,POINTS_PER_LESSON} from './attendance-time.js';
import {newSubmissionId} from './submission-id.js';

const types={leave:'请假',late:'迟到',absent:'旷课',score:'操行分'};
const elements=(node,tag)=>Array.from(node?.getElementsByTagNameNS('*',tag)||[]);
const nodeText=node=>elements(node,'t').map(t=>t.textContent).join('');
const signedTenths=n=>(n>0?'+':'')+(Number(n)/10).toFixed(1);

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
  const workbook=await read('xl/workbook.xml');
  const date1904=/^(1|true)$/i.test(elements(workbook,'workbookPr')[0]?.getAttribute('date1904')||'');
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
        cells[index]=text.trim().replace(/[\r\n\t]+/g,' ');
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
  return {text:sheets.join('\n'),date1904};
}

function dateFromText(text,semester){
  const trimmed=String(text||'').trim();
  if(!trimmed)return '';
  const dates=[...trimmed.matchAll(/(?<![\d.+＋−－-])(?:(\d{4})[年/.-])?(\d{1,2})[月/.-](\d{1,2})(?:日|号)?(?![\d.])/g)];
  if(dates.length!==1){
    if(dates.length)return '';
    const prefix=/^((?:1[0-2]|[1-9])月(?!\d)|[^\s\d，,：:；;、<>]{1,28}?期间)/u.exec(trimmed)?.[1];
    return prefix&&isDateLabel(prefix)?prefix:trimmed.split(/[\s，,：:]+/).find(isDateLabel)||'';
  }
  const [,year,month,day]=dates[0];
  const candidates=(year?[year]:[...new Set([semester.start_date.slice(0,4),semester.end_date.slice(0,4)])]).map(y=>[y,month.padStart(2,'0'),day.padStart(2,'0')].join('-'));
  const valid=candidates.filter(d=>d>=semester.start_date&&d<=semester.end_date&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d);
  return valid.length===1?valid[0]:'';
}

function parsePointsCell(raw){
  const text=String(raw??'').trim();
  if(!text||/^[-—–/无]$/.test(text))return '';
  const normalized=text.replace(/[＋]/g,'+').replace(/[−－]/g,'-');
  const direct=/^([+-]?\d+(?:\.\d+)?)\s*分?$/.exec(normalized);
  if(direct){const n=Number(direct[1]);return Number.isFinite(n)?n:'';}
  const verbal=/^(加|扣)\s*(\d+(?:\.\d+)?)\s*分?$/.exec(normalized);
  if(verbal){const n=Number(verbal[2])*(verbal[1]==='扣'?-1:1);return Number.isFinite(n)?n:'';}
  return '';
}


function matchStudentCells([no,name],members){
  const fail=error=>({member:null,error});
  if(no){
    const found=members.filter(m=>m.student_no===no);
    if(found.length!==1)return fail('学号无法核对，请手动选择学生');
    if(name&&found[0].name!==name)return fail('学号与姓名不一致，请核实后手动选择');
    return {member:found[0],error:''};
  }
  const found=members.filter(m=>m.name===name);
  if(found.length===1)return {member:found[0],error:''};
  return fail(found.length?'存在同名学生，请手动选择':'未匹配到学生，请手动选择');
}
const SKIP_MATRIX_COL=/合计|总分|小计|累计|总计|统计|基础分|基本分|初始分|起始分|最终|排名|名次|次数|小节数|课时数|节数|天数|总成绩|平均分|详情|加分事项|扣分事项|^(序号|编号|班级|备注|说明|考勤|性别|学期)$/;
const STUDENT_NO_HEADER=/^(学号|学生学号)$/;
const STUDENT_NAME_HEADER=/^(姓名|学生姓名|学生|学号或姓名|学号\/姓名|姓名\/学号)$/;
const DATE_HEADER=/^(日期|发生日期|时间|月份|时间段)$/;
const REASON_HEADER=/^(事由|事项|项目|加减分事由|加分事由|扣分事由|原因|明细)$/;
const POINTS_HEADER=/^(分值|分数|加减分|操行分|得分|加分|扣分)$/;
const SOURCE_HEADER=/^(备注|来源|来源说明)$/;
function tableDate(raw,sem,date1904){
  if(!/^\d{1,5}(\.\d+)?$/.test(raw))return dateFromText(raw,sem);
  const n=Math.floor(Number(raw));
  if(!date1904&&n===60)return '';
  const epoch=date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,n<60?31:30);
  return dateFromText(new Date(epoch+n*86400000).toISOString().slice(0,10),sem);
}
// Excel quotes cells containing line breaks or tabs.
function tableGrid(text){
  const rows=[];
  let row=[],cell='',quoted=false;
  for(let i=0;i<=text.length;i++){
    const ch=text[i]??'\n';
    if(ch==='"'&&(quoted||!cell)){
      if(quoted&&text[i+1]==='"'){cell+='"';i++;}
      else quoted=!quoted;
    }else if(!quoted&&(ch==='\t'||ch==='\n')){
      row.push(cell.trim());cell='';
      if(ch==='\n'){if(row.some(Boolean))rows.push(row);row=[];}
    }else if(ch!=='\r')cell+=ch;
  }
  if(quoted)throw Error('表格引号未闭合，请核对原表');
  return rows;
}

export function parseExcelTable(text,members,semester,{date1904=false}={}){
  if(!text.includes('\t'))return null;
  const grid=tableGrid(text);
  if(!grid.length)return null;
  const header=grid[0].map(h=>h.normalize('NFKC').replace(/[\s\u200B\uFEFF]/g,'').replace(/\(分\)$/,''));
  const no=header.findIndex(h=>STUDENT_NO_HEADER.test(h));
  const name=header.findIndex(h=>STUDENT_NAME_HEADER.test(h));
  const date=header.findIndex(h=>DATE_HEADER.test(h));
  const reason=header.findIndex(h=>REASON_HEADER.test(h));
  const source=header.findIndex(h=>SOURCE_HEADER.test(h));
  const combined=name>=0&&/学号|^学生$/.test(header[name]);
  const rows=[];
  function add(row,detail,col,identity,rawDate,direction='',matrix=false){
    const {member,error}=matchStudentCells(identity,members);
    const raw=row[col]||'';
    const value=parsePointsCell(raw);
    if(matrix&&(!raw||value===0))return;
    const points=value===''||value===0?'':direction==='扣分'?-Math.abs(value):value;
    const parsed=tableDate(rawDate,semester,date1904);
    rows.push({original:matrix?[...identity,detail,raw].filter(Boolean).join(' · '):row.filter(Boolean).join(' · '),
      memberId:member?.member_id||'',matchError:error,date:parsed,dateError:Boolean(rawDate&&!parsed),
      type:'score',detail,points,direction,source:source>=0?row[source]||'':'',column:col});
  }
  if(no<0&&name<0){
    if(!grid.every(row=>row.length===4)||!grid.some(row=>parsePointsCell(row[3])!==''))return null;
    for(const row of grid){
      const isNo=members.some(m=>m.student_no===row[0]);
      add(row,row[2],3,isNo?[row[0],'']:['',row[0]],row[1]);
    }
    return {mode:'detail',label:'无表头明细表',rows};
  }
  const columns=[];
  for(let col=0;col<header.length;col++){
    const h=header[col];
    if([no,name,date,reason,source].includes(col)||!h||SKIP_MATRIX_COL.test(h))continue;
    if(reason>=0&&!POINTS_HEADER.test(h))continue;
    if(reason<0&&POINTS_HEADER.test(h))continue;
    columns.push({col,title:grid[0][col],direction:/^(加分|扣分)$/.test(h)?h:''});
  }
  if(!columns.length)throw Error('未找到可导入的事项列，请检查表头，统计列不会计分');
  for(const row of grid.slice(1)){
    let id=row[no]||'',person=row[name]||'';
    if(/^(注[：:]|合计$|总计$)/.test(id||person))continue;
    if(combined&&!id&&members.some(m=>m.student_no===person)){id=person;person='';}
    for(const {col,title,direction} of columns){
      if(columns.length>1&&!row[col])continue;
      const rawDate=row[date]||(reason<0?dateFromText(title,semester):'');
      add(row,reason<0?title:row[reason]||'',col,[id,person],rawDate,direction,reason<0);
    }
  }
  return {mode:reason<0?'matrix':'detail',label:reason<0?'二维表':'明细表',rows,columns};
}
export function identifyImportRows(text,members,semester){
  const table=parseExcelTable(text,members,semester);
  if(table)return table.rows;
  return text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(original=>{
    const ids=members.filter(m=>new RegExp('(?:^|[^0-9A-Za-z])'+m.student_no.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:$|[^0-9A-Za-z])').test(original));
    const matches=ids.length?ids:members.filter(m=>original.includes(m.name));
    const tokens=original.split(/[\s,，:：]+/);
    const candidate=matches.length===1?matches[0]:null;
    const conflict=ids.length?members.some(m=>m.name!==candidate?.name&&tokens.includes(m.name)):tokens.some(t=>/^\d{6,}$/.test(t));
    const student=candidate&&!conflict&&tokens.includes(ids.length?candidate.student_no:candidate.name)?candidate:null;
    const matchError=student?'':matches.length>1?`匹配到多名学生（${matches.map(m=>m.name).join('、')}），请手动选择`:'未匹配到学生，请手动选择';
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
    return {original,memberId:student?.member_id||'',matchError,date,type,detail,points:type==='leave'?0:type==='score'?points:points<=0&&points!==''?-points:'',source:''};
  });
}

function duplicateNoticeHtml(check,esc){
  if(!check||!check.duplicateKind)return '';
  const items=(check.duplicates||[]).slice(0,5).map(d=>`${d.occurred_on} · ${d.reason_name} · ${signedTenths(d.score_tenths)}分`).join('；');
  const tail=(check.duplicates||[]).length>5?` 等共 ${check.duplicates.length} 条`:'';
  if(check.duplicateKind==='same_day'){
    return `<p class="notice warn">【同日重复】已有记录：${esc(items)}${esc(tail)}。默认未勾选，核对后勾选即确认继续写入。</p>`;
  }
  if(check.duplicateKind==='cross_date'){
    return `<p class="notice warn">【跨日期疑似重复】本学期历史记录：${esc(items)}${esc(tail)}。默认未勾选，核对确认非重录后再勾选。</p>`;
  }
  if(check.duplicateKind==='in_batch'){
    return `<p class="notice warn">【批内疑似重复】与本批第 ${esc((check.inBatchRows||[]).join('、'))} 行相同。默认未勾选，核对后再勾选。</p>`;
  }
  return '';
}

export function openDocumentImport({members,semester,api,openDialog,esc,active,onSaved,hasPermission=()=>true}){
  const allowed=r=>hasPermission(r.type==='score'?(Number(r.points)>0?'score.plus':'score.minus'):'attendance.'+r.type);
  openDialog('<h2>批量导入文档 / Excel</h2><p class="muted">支持直接从 Excel 复制粘贴「学号/姓名、日期、事由、分值」明细表或「首行事由、首列学生、格子填分值」二维表，也支持上传文件或粘贴文字。导入前自动执行跨日期查重。</p><label>选择文件（Excel、Word、TXT、CSV、TSV）<input id="import-file" type="file" accept=".xlsx,.docx,.txt,.csv,.tsv"></label><label>或粘贴 Excel 表格 / 文档文字<textarea id="import-text" rows="6" placeholder="示例1（明细表，直接从 Excel 复制）：&#10;学号&#9;日期&#9;事由&#9;分值&#10;2026001&#9;2026-11-12&#9;志愿服务&#9;+2&#10;&#10;示例2（二维表，直接从 Excel 复制）：&#10;姓名&#9;志愿服务&#9;早自习全勤&#10;张三&#9;+2&#9;+1"></textarea></label><div class="form-footer"><button id="import-analyze" class="primary">识别并查重预览</button></div><p id="import-status" role="status"></p><div id="import-preview"></div>');
  const root=document.getElementById('dialog-body'),dialog=root.closest('dialog');
  const find=selector=>root.querySelector(selector);
  const file=find('#import-file'),source=find('#import-text'),preview=find('#import-preview'),status=find('#import-status');
  const validContext=()=>dialog.open&&source.isConnected&&active();

  find('#import-analyze').onclick=async event=>{
    const analyze=event.currentTarget;
    analyze.disabled=true;
    try{
      if(preview.dataset.started)throw Error('本批已经开始写入，请先核对结果');
      preview.replaceChildren();
      const input=source.value.trim()?source.value:(file.files[0]?await readDocument(file.files[0]):'');
      const text=typeof input==='string'?input:input.text;
      if(!validContext())return;
      if(!text.trim())throw Error('没有可识别的文字或表格内容');
      const tableInfo=parseExcelTable(text,members,semester,{date1904:input.date1904});
      let records=tableInfo?tableInfo.rows:identifyImportRows(text,members,semester);
      if(!records.length)throw Error('未解析出任何可导入的记录，请检查表头或分值列');

      if(tableInfo?.mode==='matrix'||tableInfo?.columns?.length>1){
        status.textContent='请选择要计分的列。汇总列已排除，未勾选的列不会导入。';
        preview.innerHTML='<fieldset class="card import-columns"><legend>选择事项列</legend>'+
          tableInfo.columns.map(c=>'<label><input type="checkbox" value="'+c.col+'"> 第 '+(c.col+1)+' 列 · '+esc(c.title)+'</label>').join('')+
          '<button type="button" class="primary">确认列并预览</button></fieldset>';
        preview.querySelector('button').onclick=async e=>{
          const selected=new Set([...preview.querySelectorAll('input:checked')].map(el=>Number(el.value)));
          records=tableInfo.rows.filter(row=>selected.has(row.column));
          if(!records.length){status.textContent='请选择含有效记录的列';return;}
          analyze.disabled=true;
          const button=e.currentTarget;
          button.disabled=true;
          try{await startReview();}catch(error){status.textContent=error.message;}
          finally{button.disabled=false;analyze.disabled=false;}
        };
      }else await startReview();

      async function startReview(){
        if(records.length>200)throw Error('一次最多预览 200 行，请分批导入');
        const scoreCount=records.filter(r=>r.type==='score').length;
        if(scoreCount>100)throw Error(`单次批量导入操行分最多 100 条（当前识别到 ${scoreCount} 条），请分批粘贴`);

        let previewToken='';
        const checkMap=new Map();

        const runServerPreview=async(list)=>{
          const validScores=[];
          list.forEach((r,idx)=>{
            const pts=Number(r.points);
            const dateOk=r.date&&(isDateLabel(r.date)||(r.date>=semester.start_date&&r.date<=semester.end_date));
            if(!r.saved&&allowed(r)&&r.type==='score'&&r.memberId&&dateOk&&r.detail&&r.detail.length<=80&&Number.isFinite(pts)&&Math.abs(pts)<=10000&&Math.abs(pts*2-Math.round(pts*2))<1e-8&&pts!==0){
              validScores.push({rowIndex:idx,memberId:r.memberId,date:r.date,reason:r.detail,points:pts,source:r.source||''});
            }
          });
          if(!validScores.length){checkMap.clear();previewToken='';return;}
          const res=await api('/records/batch-import/preview',{
            semesterId:semester.id,
            rows:validScores.map(({memberId,date,reason,points,source})=>({memberId,date,reason,points,source}))
          });
          checkMap.clear();
          previewToken=res.previewToken||'';
          (res.rows||[]).forEach((c,k)=>{
            checkMap.set(validScores[k].rowIndex,c);
          });
        };

        status.textContent='正在识别并执行跨日期查重预检…';
        await runServerPreview(records);
        if(!validContext())return;

        // Only an exact retry in this dialog reuses the same batch ID.
        const attempts=new Map();
        const completed=new Set();
        const attIds=records.map(()=>newSubmissionId());

        const renderPreview=(currentRecords)=>{
          let okCount=0,warnCount=0,errCount=0;
          const cardsHtml=currentRecords.map((r,i)=>{
            if(completed.has(i))return '<fieldset class="card" disabled><legend>第 '+(i+1)+' 行 · 已导入</legend>'+esc(r.original)+'</fieldset>';
            const options=members.map(m=>'<option value="'+esc(m.member_id)+'" '+(r.memberId===m.member_id?'selected':'')+'>'+esc(m.name)+' · '+esc(m.student_no)+'</option>').join('');
            const kinds=Object.entries(types).map(([key,label])=>'<option value="'+key+'" '+(key===r.type?'selected':'')+'>'+label+'</option>').join('');
            const possibleDouble=r.type!=='score'&&r.points>0&&currentRecords.some(other=>other.type==='score'&&other.points<0&&other.memberId===r.memberId&&other.date===r.date);
            const check=checkMap.get(i);
            const hasDup=Boolean(check?.duplicateKind)||possibleDouble;
            const wrongSign=r.type==='score'&&r.direction==='加分'&&Number(r.points)<0;
            const invalidPoints=r.type==='absent'?absencePoints(Number(r.points)/POINTS_PER_LESSON)===null:r.type!=='leave'&&(r.points===''||!Number.isFinite(Number(r.points))||Math.abs(r.points)>10000||
              Math.abs(r.points*2-Math.round(r.points*2))>1e-8||(r.type==='score'&&Number(r.points)===0));
            const missing=!allowed(r)||!r.memberId||!r.date||invalidPoints||wrongSign||(['score','leave'].includes(r.type)&&!r.detail);
            const tone=missing?'err':hasDup?'warn':'ok';
            if(tone==='err')errCount++;else if(tone==='warn')warnCount++;else okCount++;
            const badge=tone==='err'?'需修正':tone==='warn'?'疑似重复':'可导入';
            const ready=tone==='ok'&&r.selected!==false;
            const errNotice=!allowed(r)?'<p class="notice danger">未开通该类登记权限，此行不会自动勾选。</p>':missing?`<p class="notice danger">${esc((!r.memberId&&r.matchError)||(wrongSign?'加分列出现负值，请核对后手动勾选':r.dateError&&!r.date?'原日期无效或超出学期，请手动更正':'')||(!r.date?'缺少发生日期（可在上方统一补填或手动选择）':r.type==='absent'?'请核对旷课小节数，每小节扣2分':!r.detail?'缺少事由说明':'分值须为0.5的倍数（非零）'))}</p>`:'';
            const warnNotice=possibleDouble?'<p class="notice warn">同一学生同日另有扣分，请核对是否重复。</p>':duplicateNoticeHtml(check,esc);
            const dateFields=recordDateFields('import-row-'+i,r.date,semester,esc,'',{allowBlank:true});
            return `<fieldset class="card import-row-${tone}" data-row-index="${i}" data-has-dup="${hasDup?'1':'0'}"><legend>第 ${i+1} 行 <span class="import-badge import-badge-${tone}">${badge}</span></legend><p class="muted break">${esc(r.original)}</p>${errNotice}${warnNotice}<label><input type="checkbox" name="include" style="width:auto;min-height:0" ${ready?'checked':''}> ${hasDup?'我已核对，确认仍要导入此条':'导入此条'}</label><div class="form-row"><label>学生<select name="memberId"><option value="">请选择学生</option>${options}</select></label><label>类型<select name="type">${kinds}</select></label></div><div class="form-row">${dateFields}<label><span data-unit>分值</span><input name="points" type="number" step="0.5" value="${esc(r.points)}"><small data-cost></small></label></div><label>事由或时间说明<input name="detail" value="${esc(r.detail)}"></label><small data-result role="status"></small></fieldset>`;
          }).join('');

          const modeText=tableInfo?`（已识别为${tableInfo.label}）`:'';
          status.textContent=`共识别 ${currentRecords.length} 条${modeText}，已导入 ${completed.size} 条。可直接导入 ${okCount} 条，疑似重复 ${warnCount} 条（默认未勾选），需修正 ${errCount} 条。`;

          const uniformDateBar=`<div class="import-summary"><span class="import-badge import-badge-ok">通过 ${okCount}</span><span class="import-badge import-badge-warn">疑似重复 ${warnCount}</span><span class="import-badge import-badge-err">需修正 ${errCount}</span></div><div class="card" style="margin-bottom:12px"><label>统一日期（仅补填空白日期，不覆盖已有日期）<input id="import-uniform-date" placeholder="例如：2026-11-12、9月 或 军训期间"></label><div class="import-date-actions"><button type="button" id="import-fill-date">补填空白日期</button><button type="button" id="import-recheck">重新查重</button></div></div>`;

          preview.innerHTML=uniformDateBar+'<form id="import-review" novalidate>'+cardsHtml+'<div class="form-footer"><button class="primary" type="submit">一键导入已勾选记录</button></div></form>';

          const review=find('#import-review');
          const fields=Array.from(review.querySelectorAll('fieldset'));
          fields.forEach((field,i)=>{
            if(completed.has(i))return;
            bindRecordDate(field);
            const amount=field.querySelector('[name="points"]'),kind=field.querySelector('[name="type"]');
            const hint=()=>{
              const cost=absencePoints(Number(amount.value));
              field.querySelector('[data-cost]').textContent=kind.value==='absent'?(cost===null?'请填写正整数小节数':'自动扣 '+cost+' 分'):'';
            };
            const setUnit=()=>{
              const absent=kind.value==='absent';
              field.querySelector('[data-unit]').textContent=absent?'旷课小节数':'分值';
              amount.step=absent?'1':'0.5';
              amount.min=absent?'1':'-10000';
              amount.max=absent?'5000':'10000';
              amount.placeholder=absent?'每小节扣 2 分':'加分为正，扣分为负（0.5的倍数）';
              hint();
            };
            if(kind.value==='absent'&&amount.value!=='')amount.value=Number(amount.value)/POINTS_PER_LESSON;
            setUnit();
            amount.addEventListener('input',hint);
            let previousKind=kind.value;
            kind.addEventListener('change',()=>{
              if(previousKind==='absent'||kind.value==='absent')amount.value='';
              previousKind=kind.value;
              setUnit();
            });
            field.addEventListener('change',event=>{
              if(event.target.name==='include')return;
              if(kind.value==='score'&&currentRecords[i].direction==='扣分'&&event.target.name==='points'&&event.target.value!=='')event.target.value=-Math.abs(Number(event.target.value));
              field.dataset.hasDup='0';
              checkMap.delete(i);
              field.querySelector('[name="include"]').checked=false;
              field.querySelector('[data-result]').textContent='内容已变更，请重新查重或核对后勾选';
            });
          });

          const snapshotFromDom=()=>fields.map((field,idx)=>{
            if(completed.has(idx))return {...currentRecords[idx],saved:true};
            const get=name=>field.querySelector('[name="'+name+'"]');
            const dateInput=field.querySelector('[name="date"]:enabled');
            return {
              ...currentRecords[idx],selected:get('include').checked,
              memberId:get('memberId').value,
              type:get('type').value,
              date:dateInput?dateInput.value.trim():'',
              points:get('type').value==='absent'&&get('points').value!==''?Number(get('points').value)*POINTS_PER_LESSON:currentRecords[idx].direction==='扣分'&&get('points').value!==''?-Math.abs(Number(get('points').value)):get('points').value.trim(),
              detail:get('detail').value.trim()
            };
          });

          const refresh=async updated=>{
            if(preview.inert)return;
            preview.inert=true;
            analyze.disabled=true;
            try{
              await runServerPreview(updated);
              if(validContext())renderPreview(updated);
            }catch(err){status.textContent=err.message;}
            finally{preview.inert=false;analyze.disabled=false;}
          };
          find('#import-fill-date').onclick=async()=>{
            const rawDate=find('#import-uniform-date').value.trim();
            const parsedDate=dateFromText(rawDate,semester);
            if(!parsedDate){status.textContent='统一日期无效或不在当前学期范围内（支持 YYYY-MM-DD、9月、军训期间）';return;}
            const updated=snapshotFromDom().map(r=>r.saved||r.date||r.dateError?r:{...r,date:parsedDate,selected:undefined});
            status.textContent='正在补填空白日期并重新执行跨日期查重…';
            await refresh(updated);
          };

          find('#import-recheck').onclick=async()=>{
            const updated=snapshotFromDom();
            status.textContent='正在重新执行跨日期查重…';
            await refresh(updated);
          };

          review.onsubmit=async e=>{
            e.preventDefault();
            if(!validContext()||preview.inert)return;
            const pending=fields.flatMap((field,i)=>{
              const get=name=>field.querySelector('[name="'+name+'"]');
              if(field.disabled||!get('include').checked)return [];
              const dateInput=field.querySelector('[name="date"]:enabled'),pointsInput=get('points');
              const date=dateInput.value.trim(),mode=field.querySelector('[data-date-mode]').value;
              return [{
                field,i,memberId:get('memberId').value,type:get('type').value,date,
                detail:get('detail').value.trim(),rawPoints:pointsInput.value,
                points:currentRecords[i].direction==='扣分'?-Math.abs(Number(pointsInput.value)):Number(pointsInput.value),
                source:currentRecords[i].source||'',
                confirmDuplicate:field.dataset.hasDup==='1',
                dateValid:dateInput.validity.valid&&(mode==='day'||isDateLabel(date)),
                pointsValid:pointsInput.validity.valid
              }];
            });
            if(!pending.length){status.textContent='请勾选要导入的记录';return;}
            const bad=pending.find(r=>!r.memberId||!r.date||!r.dateValid||(['score','leave'].includes(r.type)&&!r.detail)||(r.type!=='leave'&&(!r.rawPoints||!r.pointsValid||(r.type==='score'&&Number(r.rawPoints)===0))));
            if(bad){status.textContent='第 '+(bad.i+1)+' 行资料缺失或格式有误，请核对后再导入。';return;}
            const denied=pending.find(r=>!allowed(r));
            if(denied){status.textContent='第 '+(denied.i+1)+' 行未开通对应登记权限，请取消勾选。';return;}
            const scoreRows=pending.filter(r=>r.type==='score');
            const attRows=pending.filter(r=>r.type!=='score');
            if(scoreRows.length>100){status.textContent='单次批量导入操行分最多 100 条，请取消部分勾选后分批导入。';return;}
            const dupChecked=scoreRows.filter(r=>r.confirmDuplicate).length;
            const confirmMsg=`确认导入 ${pending.length} 条记录？`+(scoreRows.length?`\n其中操行分 ${scoreRows.length} 条将作为一个整批原子写入`+(dupChecked?`（含 ${dupChecked} 条已核对的疑似重复项）`:''):'');
            const negatives=scoreRows.filter(r=>currentRecords[r.i].direction==='加分'&&r.points<0);
            if(!confirm(confirmMsg+(negatives.length?'\n加分列第 '+negatives.map(r=>r.i+1).join('、')+' 行是负数，确认按扣分处理？':'')))return;

            if(preview.inert)return;
            e.submitter.disabled=true;
            analyze.disabled=true;
            preview.inert=true;
            let saved=0,failed=0;
            try{
              if(scoreRows.length){
                try{
                  const rows=scoreRows.map(r=>({memberId:r.memberId,date:r.date,reason:r.detail,points:r.points,source:r.source,confirmDuplicate:r.confirmDuplicate,review:checkMap.get(r.i)?.review}));
                  const key=JSON.stringify(scoreRows.map(r=>[r.i,r.memberId,r.date,r.detail,r.points,r.source,r.confirmDuplicate]));
                  if(!attempts.has(key))attempts.set(key,newSubmissionId());
                  const batchId=attempts.get(key);
                  const res=await api('/records/batch-import',{
                    semesterId:semester.id,
                    batchId,
                    previewToken,
                    rows
                  });
                  if(res.batchId!==batchId||res.saved!==rows.length)throw Error('服务器回执与提交数量不符，请先核对明细');
                  preview.dataset.started='1';
                  for(const r of scoreRows){
                    completed.add(r.i);
                    r.field.disabled=true;
                    r.field.querySelector('[data-result]').textContent=`已整批导入（批次 ${res.batchId.slice(0,8)}）`;
                  }
                  saved+=scoreRows.length;
                  status.textContent=`操行分整批导入成功：共 ${res.saved} 条（${res.studentCount} 人，合计 ${signedTenths(res.deltaTenths)} 分，批次 ${res.batchId.slice(0,8)}）`+(res.alreadySaved?'，本次未重复入账':'');
                }catch(error){
                  if(error.code==='IMPORT_CONFLICT'&&Array.isArray(error.conflicts)){
                    previewToken=error.previewToken||previewToken;
                    for(const c of error.conflicts){
                      const target=scoreRows[c.index];
                      if(!target)continue;
                      checkMap.set(target.i,c);
                      target.field.classList.remove('import-row-ok');
                      target.field.classList.add('import-row-warn');
                      target.field.dataset.hasDup='1';
                      target.field.querySelector('[name="include"]').checked=false;
                      const dText=(c.duplicates||[]).slice(0,3).map(d=>`${d.occurred_on} ${d.reason_name}`).join('、');
                      target.field.querySelector('[data-result]').textContent='发现新增冲突记录'+(dText?'：'+dText:'')+'，请核对后重新勾选提交';
                    }
                    status.textContent=error.message+'（已取消勾选冲突行，整批未入账，考勤未提交）';
                    return;
                  }
                  throw error;
                }
              }
              for(const r of attRows){
                if(!validContext())break;
                const message=r.field.querySelector('[data-result]');
                const data={semesterId:semester.id,memberIds:[r.memberId],date:r.date,submissionId:attIds[r.i]};
                try{
                  await api('/attendance',{...data,kind:r.type,reason:r.detail,timeText:r.type==='leave'?'':r.detail,...(r.type==='absent'?{lessonCount:Number(r.rawPoints)}:{deductionPoints:Math.abs(Number(r.rawPoints))})});
                  preview.dataset.started='1';
                  completed.add(r.i);
                  r.field.disabled=true;
                  message.textContent='已导入';
                  saved++;
                }catch(error){
                  message.textContent=error.message;
                  if(error.status===409)r.field.querySelector('[name="include"]').checked=false;
                  failed++;
                }
              }
              if(attRows.length){
                status.textContent=`本轮成功 ${saved} 条，失败或待核对 ${failed} 条，未尝试 ${pending.length-saved-failed} 条。`;
              }
            }catch(error){
              status.textContent=error.message+'。请核对操行分明细，本轮未提交考勤 '+attRows.length+' 条。';
            }finally{
              preview.inert=false;analyze.disabled=false;
              e.submitter.disabled=false;
              if(saved&&typeof onSaved==='function')onSaved();
            }
          };
        };

        renderPreview(records);
      }
    }catch(error){status.textContent=error.message;}
    finally{analyze.disabled=false;}
  };
}
